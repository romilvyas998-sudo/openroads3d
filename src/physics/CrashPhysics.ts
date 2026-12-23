import * as THREE from 'three';
import { clamp } from '@/core/math/mathUtils';

export type ImpactZone = 'front' | 'rear' | 'left' | 'right';

export interface DamageState {
  health: number; // 100 = pristine, 0 = wrecked
  front: number; // 0..1
  rear: number; // 0..1
  left: number; // 0..1
  right: number; // 0..1
  frontBrokenLights: boolean;
  rearBrokenLights: boolean;
  smokeIntensity: number; // 0..1
}

export interface CrashEvent {
  severity: number; // 0..1
  impactSpeedMs: number;
  zone: ImpactZone;
  worldX: number;
  worldY: number;
  worldZ: number;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface SmokeParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

/**
 * Pure directional impact detector returning local hit zone & normalized severity.
 */
export function classifyCrashImpact(
  dvX: number,
  dvY: number,
  dvZ: number,
  fwdX: number,
  fwdZ: number,
  rightX: number,
  rightZ: number,
): { severity: number; speedDelta: number; zone: ImpactZone } {
  const speedDelta = Math.hypot(dvX, dvY * 0.5, dvZ);
  // Ignore mild road bumps, normal braking & gentle steering
  if (speedDelta < 3.2) {
    return { severity: 0, speedDelta, zone: 'front' };
  }
  const severity = clamp((speedDelta - 3.2) / 20.0, 0.08, 1.0);
  // Project delta-v opposite direction to identify impacted side
  const dotFwd = (-dvX * fwdX + -dvZ * fwdZ);
  const dotRight = (-dvX * rightX + -dvZ * rightZ); // +X is driver's LEFT

  let zone: ImpactZone = 'front';
  if (Math.abs(dotFwd) >= Math.abs(dotRight)) {
    zone = dotFwd >= 0 ? 'front' : 'rear';
  } else {
    zone = dotRight >= 0 ? 'left' : 'right';
  }
  return { severity, speedDelta, zone };
}

/**
 * Real Crash & Damage Physics System:
 * - Tracks per-zone structural damage (front, rear, left, right) & overall integrity
 * - Spawns pooled GPU spark bursts on metal/guardrail/vehicle impacts
 * - Emits continuous rising hood steam/smoke when front/engine damage accumulates
 * - Zero leaks, fixed particle pools, clean repair/reset support
 */
export class CrashPhysics {
  public readonly damage: DamageState = {
    health: 100,
    front: 0,
    rear: 0,
    left: 0,
    right: 0,
    frontBrokenLights: false,
    rearBrokenLights: false,
    smokeIntensity: 0,
  };

  public readonly sparkPoints: THREE.Points;
  public readonly smokePoints: THREE.Points;

  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly sparkMat: THREE.PointsMaterial;
  private readonly smokeGeo: THREE.BufferGeometry;
  private readonly smokeMat: THREE.PointsMaterial;

  private readonly sparkPool: SparkParticle[] = [];
  private readonly smokePool: SmokeParticle[] = [];
  private readonly sparkPositions: Float32Array;
  private readonly smokePositions: Float32Array;
  private readonly maxSparks = 90;
  private readonly maxSmoke = 60;

  private prevVx = 0;
  private prevVy = 0;
  private prevVz = 0;
  private hasPrevVel = false;
  private cooldown = 0;
  private smokeSpawnAccum = 0;

  constructor(scene: THREE.Scene) {
    this.sparkPositions = new Float32Array(this.maxSparks * 3);
    this.smokePositions = new Float32Array(this.maxSmoke * 3);

    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 });
      this.sparkPositions[i * 3 + 1] = -999;
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.6 });
      this.smokePositions[i * 3 + 1] = -999;
    }

    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    this.sparkMat = new THREE.PointsMaterial({
      color: 0xffb84d,
      size: 0.24,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPoints.frustumCulled = false;
    scene.add(this.sparkPoints);

    this.smokeGeo = new THREE.BufferGeometry();
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.smokePositions, 3));
    this.smokeMat = new THREE.PointsMaterial({
      color: 0xd8dde4,
      size: 1.25,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePoints.frustumCulled = false;
    scene.add(this.smokePoints);
  }

  public syncVelocityBaseline(vx: number, vy: number, vz: number): void {
    this.prevVx = vx;
    this.prevVy = vy;
    this.prevVz = vz;
    this.hasPrevVel = true;
  }

  public resetDamage(): void {
    this.damage.health = 100;
    this.damage.front = 0;
    this.damage.rear = 0;
    this.damage.left = 0;
    this.damage.right = 0;
    this.damage.frontBrokenLights = false;
    this.damage.rearBrokenLights = false;
    this.damage.smokeIntensity = 0;
    this.hasPrevVel = false;
    this.smokeMat.color.setHex(0xd8dde4);
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool[i].life = 0;
      this.sparkPositions[i * 3 + 1] = -999;
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool[i].life = 0;
      this.smokePositions[i * 3 + 1] = -999;
    }
    (this.sparkGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  public applyCrash(
    severity: number,
    impactSpeedMs: number,
    zone: ImpactZone,
    hitX: number,
    hitY: number,
    hitZ: number,
  ): CrashEvent {
    const s = clamp(severity, 0.08, 1.0);
    const dmgAmt = s * 0.48;

    this.damage[zone] = clamp(this.damage[zone] + dmgAmt, 0, 1);
    this.damage.health = clamp(this.damage.health - s * 28, 0, 100);
    if (this.damage.front > 0.55) this.damage.frontBrokenLights = true;
    if (this.damage.rear > 0.55) this.damage.rearBrokenLights = true;
    this.damage.smokeIntensity = clamp((this.damage.front - 0.25) / 0.65 + (1 - this.damage.health / 100) * 0.35, 0, 1);

    // Darken smoke color from light radiator steam to heavy engine smoke at high damage
    const dark = clamp(this.damage.smokeIntensity, 0, 1);
    this.smokeMat.color.setRGB(0.84 - dark * 0.52, 0.86 - dark * 0.54, 0.89 - dark * 0.55);

    this.spawnSparks(hitX, hitY, hitZ, Math.round(14 + s * 36), s);
    return { severity: s, impactSpeedMs, zone, worldX: hitX, worldY: hitY, worldZ: hitZ };
  }

  public sampleImpact(
    dt: number,
    vx: number,
    vy: number,
    vz: number,
    posX: number,
    posY: number,
    posZ: number,
    fwdX: number,
    fwdZ: number,
    rightX: number,
    rightZ: number,
  ): CrashEvent | null {
    if (this.cooldown > 0) this.cooldown -= dt;

    let event: CrashEvent | null = null;
    if (this.hasPrevVel && this.cooldown <= 0) {
      const dvX = vx - this.prevVx;
      const dvY = vy - this.prevVy;
      const dvZ = vz - this.prevVz;
      const res = classifyCrashImpact(dvX, dvY, dvZ, fwdX, fwdZ, rightX, rightZ);
      if (res.severity > 0) {
        const hitX = posX + (res.zone === 'front' ? fwdX * 1.9 : res.zone === 'rear' ? -fwdX * 1.9 : res.zone === 'left' ? rightX * 0.95 : -rightX * 0.95);
        const hitZ = posZ + (res.zone === 'front' ? fwdZ * 1.9 : res.zone === 'rear' ? -fwdZ * 1.9 : res.zone === 'left' ? rightZ * 0.95 : -rightZ * 0.95);
        event = this.applyCrash(res.severity, res.speedDelta, res.zone, hitX, posY + 0.35, hitZ);
        this.cooldown = 0.16;
      }
    }

    this.prevVx = vx;
    this.prevVy = vy;
    this.prevVz = vz;
    this.hasPrevVel = true;
    return event;
  }

  private spawnSparks(x: number, y: number, z: number, count: number, severity: number): void {
    let spawned = 0;
    for (let i = 0; i < this.maxSparks && spawned < count; i++) {
      const p = this.sparkPool[i];
      if (p.life > 0) continue;
      p.x = x + (Math.random() - 0.5) * 0.5;
      p.y = y + (Math.random() - 0.5) * 0.3;
      p.z = z + (Math.random() - 0.5) * 0.5;
      const speed = 3 + Math.random() * (9 + severity * 10);
      const ang = Math.random() * Math.PI * 2;
      p.vx = Math.cos(ang) * speed;
      p.vy = 2.2 + Math.random() * 5.8;
      p.vz = Math.sin(ang) * speed;
      p.maxLife = 0.25 + Math.random() * 0.35;
      p.life = p.maxLife;
      spawned++;
    }
  }

  public updateParticles(dt: number, hoodX: number, hoodY: number, hoodZ: number): void {
    // Emit engine smoke wisps when damaged
    if (this.damage.smokeIntensity > 0.08) {
      this.smokeSpawnAccum += dt * (4 + this.damage.smokeIntensity * 14);
      while (this.smokeSpawnAccum >= 1) {
        this.smokeSpawnAccum -= 1;
        for (let i = 0; i < this.maxSmoke; i++) {
          const sm = this.smokePool[i];
          if (sm.life > 0) continue;
          sm.x = hoodX + (Math.random() - 0.5) * 0.55;
          sm.y = hoodY;
          sm.z = hoodZ + (Math.random() - 0.5) * 0.55;
          sm.vx = (Math.random() - 0.5) * 0.65;
          sm.vy = 1.6 + Math.random() * 1.4;
          sm.vz = (Math.random() - 0.5) * 0.65;
          sm.maxLife = 1.0 + Math.random() * 0.85;
          sm.life = sm.maxLife;
          break;
        }
      }
    }

    // Update sparks
    let sparkDirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const p = this.sparkPool[i];
      if (p.life <= 0) continue;
      sparkDirty = true;
      p.life -= dt;
      if (p.life <= 0) {
        this.sparkPositions[i * 3 + 1] = -999;
        continue;
      }
      p.vy -= 18 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      this.sparkPositions[i * 3] = p.x;
      this.sparkPositions[i * 3 + 1] = p.y;
      this.sparkPositions[i * 3 + 2] = p.z;
    }
    if (sparkDirty) {
      (this.sparkGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update smoke
    let smokeDirty = false;
    for (let i = 0; i < this.maxSmoke; i++) {
      const sm = this.smokePool[i];
      if (sm.life <= 0) continue;
      smokeDirty = true;
      sm.life -= dt;
      if (sm.life <= 0) {
        this.smokePositions[i * 3 + 1] = -999;
        continue;
      }
      sm.x += sm.vx * dt;
      sm.y += sm.vy * dt;
      sm.z += sm.vz * dt;
      this.smokePositions[i * 3] = sm.x;
      this.smokePositions[i * 3 + 1] = sm.y;
      this.smokePositions[i * 3 + 2] = sm.z;
    }
    if (smokeDirty) {
      (this.smokeGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    for (let i = 0; i < this.maxSparks; i++) {
      if (this.sparkPool[i].life > 0) {
        this.sparkPool[i].x -= shiftX;
        this.sparkPool[i].z -= shiftZ;
      }
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      if (this.smokePool[i].life > 0) {
        this.smokePool[i].x -= shiftX;
        this.smokePool[i].z -= shiftZ;
      }
    }
  }

  public dispose(): void {
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.sparkPoints.parent?.remove(this.sparkPoints);
    this.smokePoints.parent?.remove(this.smokePoints);
  }
}
