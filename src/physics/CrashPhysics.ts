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

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

/** Creates a soft radial smoke puff texture so Points never render as flat gray squares. */
function createSmokeSpriteTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.38, 'rgba(235,238,242,0.52)');
  grad.addColorStop(0.72, 'rgba(200,206,214,0.14)');
  grad.addColorStop(1, 'rgba(180,188,198,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Creates a crisp hot radial glow dot for collision sparks. */
function createSparkSpriteTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,255,235,1.0)');
  grad.addColorStop(0.3, 'rgba(255,204,96,0.9)');
  grad.addColorStop(0.7, 'rgba(255,118,24,0.28)');
  grad.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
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
  const dotFwd = -dvX * fwdX + -dvZ * fwdZ;
  const dotRight = -dvX * rightX + -dvZ * rightZ; // +X is driver's LEFT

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
 * - Spawns pooled soft radial spark bursts on metal/guardrail/vehicle impacts
 * - Spawns pooled bouncing dark metallic debris shards on medium/severe impacts
 * - Emits soft, billowy rising hood steam/smoke (never flat squares!) with airflow drift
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
  public readonly debrisPoints: THREE.Points;

  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly sparkMat: THREE.PointsMaterial;
  private readonly smokeGeo: THREE.BufferGeometry;
  private readonly smokeMat: THREE.PointsMaterial;
  private readonly debrisGeo: THREE.BufferGeometry;
  private readonly debrisMat: THREE.PointsMaterial;
  private readonly smokeTex: THREE.Texture | null;
  private readonly sparkTex: THREE.Texture | null;

  private readonly sparkPool: Particle[] = [];
  private readonly smokePool: Particle[] = [];
  private readonly debrisPool: Particle[] = [];
  private readonly sparkPositions: Float32Array;
  private readonly smokePositions: Float32Array;
  private readonly debrisPositions: Float32Array;
  private readonly maxSparks = 96;
  private readonly maxSmoke = 48;
  private readonly maxDebris = 48;

  private prevVx = 0;
  private prevVy = 0;
  private prevVz = 0;
  private hasPrevVel = false;
  private cooldown = 0;
  private smokeSpawnAccum = 0;

  constructor(scene: THREE.Scene) {
    this.sparkPositions = new Float32Array(this.maxSparks * 3);
    this.smokePositions = new Float32Array(this.maxSmoke * 3);
    this.debrisPositions = new Float32Array(this.maxDebris * 3);

    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 });
      this.sparkPositions[i * 3 + 1] = -999;
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.4 });
      this.smokePositions[i * 3 + 1] = -999;
    }
    for (let i = 0; i < this.maxDebris; i++) {
      this.debrisPool.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.2 });
      this.debrisPositions[i * 3 + 1] = -999;
    }

    this.sparkTex = createSparkSpriteTexture();
    this.smokeTex = createSmokeSpriteTexture();

    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    this.sparkMat = new THREE.PointsMaterial({
      color: 0xffc864,
      ...(this.sparkTex ? { map: this.sparkTex } : {}),
      size: 0.34,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeo, this.sparkMat);
    this.sparkPoints.frustumCulled = false;
    scene.add(this.sparkPoints);

    this.smokeGeo = new THREE.BufferGeometry();
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.smokePositions, 3));
    this.smokeMat = new THREE.PointsMaterial({
      color: 0xcbd2db,
      ...(this.smokeTex ? { map: this.smokeTex } : {}),
      size: 0.78,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePoints.frustumCulled = false;
    scene.add(this.smokePoints);

    this.debrisGeo = new THREE.BufferGeometry();
    this.debrisGeo.setAttribute('position', new THREE.BufferAttribute(this.debrisPositions, 3));
    this.debrisMat = new THREE.PointsMaterial({
      color: 0x262a31,
      size: 0.14,
      transparent: true,
      opacity: 0.92,
      depthWrite: true,
    });
    this.debrisPoints = new THREE.Points(this.debrisGeo, this.debrisMat);
    this.debrisPoints.frustumCulled = false;
    scene.add(this.debrisPoints);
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
    this.smokeSpawnAccum = 0;
    this.smokeMat.color.setHex(0xcbd2db);
    this.smokeMat.opacity = 0.24;
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool[i].life = 0;
      this.sparkPositions[i * 3 + 1] = -999;
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool[i].life = 0;
      this.smokePositions[i * 3 + 1] = -999;
    }
    for (let i = 0; i < this.maxDebris; i++) {
      this.debrisPool[i].life = 0;
      this.debrisPositions[i * 3 + 1] = -999;
    }
    (this.sparkGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.debrisGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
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
    const dmgAmt = s * 0.46;

    this.damage[zone] = clamp(this.damage[zone] + dmgAmt, 0, 1);
    this.damage.health = clamp(this.damage.health - s * 26, 0, 100);
    if (this.damage.front > 0.55) this.damage.frontBrokenLights = true;
    if (this.damage.rear > 0.55) this.damage.rearBrokenLights = true;
    this.damage.smokeIntensity = clamp(
      (this.damage.front - 0.22) / 0.68 + (1 - this.damage.health / 100) * 0.38,
      0,
      1,
    );

    // Darken smoke gracefully from light radiator steam to heavy engine smoke at high damage
    const dark = clamp(this.damage.smokeIntensity, 0, 1);
    this.smokeMat.color.setRGB(0.8 - dark * 0.52, 0.82 - dark * 0.54, 0.86 - dark * 0.55);
    this.smokeMat.opacity = 0.2 + dark * 0.14;

    this.spawnSparks(hitX, hitY, hitZ, Math.round(16 + s * 40), s);
    if (s >= 0.26) {
      this.spawnDebris(hitX, hitY, hitZ, Math.round(6 + s * 18), s);
    }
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
        const hitX =
          posX +
          (res.zone === 'front'
            ? fwdX * 1.9
            : res.zone === 'rear'
              ? -fwdX * 1.9
              : res.zone === 'left'
                ? rightX * 0.95
                : -rightX * 0.95);
        const hitZ =
          posZ +
          (res.zone === 'front'
            ? fwdZ * 1.9
            : res.zone === 'rear'
              ? -fwdZ * 1.9
              : res.zone === 'left'
                ? rightZ * 0.95
                : -rightZ * 0.95);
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

  /** Public burst hook used by traffic-to-traffic chain crashes & guardrail scrapes. */
  public spawnImpactBurst(x: number, y: number, z: number, severity: number): void {
    const s = clamp(severity, 0.1, 1.0);
    this.spawnSparks(x, y, z, Math.round(10 + s * 22), s);
    if (s >= 0.32) {
      this.spawnDebris(x, y, z, Math.round(4 + s * 10), s);
    }
  }

  private spawnSparks(x: number, y: number, z: number, count: number, severity: number): void {
    let spawned = 0;
    for (let i = 0; i < this.maxSparks && spawned < count; i++) {
      const p = this.sparkPool[i];
      if (p.life > 0) continue;
      p.x = x + (Math.random() - 0.5) * 0.5;
      p.y = y + (Math.random() - 0.5) * 0.25;
      p.z = z + (Math.random() - 0.5) * 0.5;
      const speed = 3.5 + Math.random() * (9 + severity * 12);
      const ang = Math.random() * Math.PI * 2;
      p.vx = Math.cos(ang) * speed;
      p.vy = 2.4 + Math.random() * (5.2 + severity * 3.5);
      p.vz = Math.sin(ang) * speed;
      p.maxLife = 0.22 + Math.random() * 0.32;
      p.life = p.maxLife;
      spawned++;
    }
  }

  private spawnDebris(x: number, y: number, z: number, count: number, severity: number): void {
    let spawned = 0;
    for (let i = 0; i < this.maxDebris && spawned < count; i++) {
      const d = this.debrisPool[i];
      if (d.life > 0) continue;
      d.x = x + (Math.random() - 0.5) * 0.6;
      d.y = y + 0.15 + Math.random() * 0.35;
      d.z = z + (Math.random() - 0.5) * 0.6;
      const speed = 3.0 + Math.random() * (7 + severity * 8);
      const ang = Math.random() * Math.PI * 2;
      d.vx = Math.cos(ang) * speed;
      d.vy = 2.8 + Math.random() * (4.5 + severity * 3.0);
      d.vz = Math.sin(ang) * speed;
      d.maxLife = 0.9 + Math.random() * 0.7;
      d.life = d.maxLife;
      spawned++;
    }
  }

  public updateParticles(
    dt: number,
    hoodX: number,
    hoodY: number,
    hoodZ: number,
    carVx = 0,
    carVz = 0,
    groundY = hoodY - 0.62,
  ): void {
    // Emit soft billowy engine smoke wisps drifting cleanly with airflow
    if (this.damage.smokeIntensity > 0.1) {
      this.smokeSpawnAccum += dt * (4 + this.damage.smokeIntensity * 10);
      while (this.smokeSpawnAccum >= 1) {
        this.smokeSpawnAccum -= 1;
        for (let i = 0; i < this.maxSmoke; i++) {
          const sm = this.smokePool[i];
          if (sm.life > 0) continue;
          sm.x = hoodX + (Math.random() - 0.5) * 0.42;
          sm.y = hoodY;
          sm.z = hoodZ + (Math.random() - 0.5) * 0.42;
          // Retain a fraction of car speed so smoke trails upward gracefully instead of blocking camera
          sm.vx = carVx * 0.25 + (Math.random() - 0.5) * 0.55;
          sm.vy = 1.85 + Math.random() * 1.45;
          sm.vz = carVz * 0.25 + (Math.random() - 0.5) * 0.55;
          sm.maxLife = 0.75 + Math.random() * 0.6;
          sm.life = sm.maxLife;
          break;
        }
      }
    }

    // Update sparks (with bounce off road surface!)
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
      p.vy -= 19 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < groundY + 0.04) {
        p.y = groundY + 0.04;
        p.vy = Math.abs(p.vy) * 0.35;
        p.vx *= 0.72;
        p.vz *= 0.72;
      }
      this.sparkPositions[i * 3] = p.x;
      this.sparkPositions[i * 3 + 1] = p.y;
      this.sparkPositions[i * 3 + 2] = p.z;
    }
    if (sparkDirty) {
      (this.sparkGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update bouncing metallic debris shards
    let debrisDirty = false;
    for (let i = 0; i < this.maxDebris; i++) {
      const d = this.debrisPool[i];
      if (d.life <= 0) continue;
      debrisDirty = true;
      d.life -= dt;
      if (d.life <= 0) {
        this.debrisPositions[i * 3 + 1] = -999;
        continue;
      }
      d.vy -= 21 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.y < groundY + 0.05) {
        d.y = groundY + 0.05;
        d.vy = Math.abs(d.vy) * 0.38;
        d.vx *= 0.65;
        d.vz *= 0.65;
      }
      this.debrisPositions[i * 3] = d.x;
      this.debrisPositions[i * 3 + 1] = d.y;
      this.debrisPositions[i * 3 + 2] = d.z;
    }
    if (debrisDirty) {
      (this.debrisGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update soft smoke wisps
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
      sm.vx *= Math.exp(-1.8 * dt);
      sm.vz *= Math.exp(-1.8 * dt);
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
    for (let i = 0; i < this.maxDebris; i++) {
      if (this.debrisPool[i].life > 0) {
        this.debrisPool[i].x -= shiftX;
        this.debrisPool[i].z -= shiftZ;
      }
    }
  }

  public dispose(): void {
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.smokeTex?.dispose();
    this.sparkTex?.dispose();
    this.sparkPoints.parent?.remove(this.sparkPoints);
    this.smokePoints.parent?.remove(this.smokePoints);
    this.debrisPoints.parent?.remove(this.debrisPoints);
  }
}
