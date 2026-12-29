import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { clamp, damp } from '@/core/math/mathUtils';
import { SeededRandom } from '@/core/noise/SeededRandom';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { BiomeConfig } from '@/world/terrain/BiomeRegistry';
import type { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { classifyCrashImpact, type ImpactZone } from '@/physics/CrashPhysics';

type TrafficKind = 'sedan' | 'suv' | 'coupe';

export interface TrafficCollisionResult {
  hit: boolean;
  severity: number;
  zone: ImpactZone;
  hitX: number;
  hitY: number;
  hitZ: number;
  recoilVx: number;
  recoilVz: number;
  recoilYawVel: number;
  carIndex: number;
}

interface TrafficCar {
  root: THREE.Group;
  wheels: THREE.Mesh[];
  headlightMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  body: RAPIER.RigidBody | null;
  kind: TrafficKind;
  laneDir: 1 | -1; // +1 = same direction (right lane), -1 = oncoming (left lane)
  s: number;
  cruiseSpeedMs: number;
  currentSpeedMs: number;
  spinAngle: number;
  halfW: number;
  halfLen: number;
  active: boolean;
  braking: boolean;
  // Crash & knockback physics state
  crashed: boolean;
  crashTimer: number;
  hitCooldown: number;
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  lastVx: number;
  lastVz: number;
  yaw: number;
  pitch: number;
  roll: number;
  yawVel: number;
}

const TRAFFIC_COLORS = [
  0xcbd5e1, // Metallic silver
  0x243b5a, // Deep navy
  0xeef2f6, // Pearl white
  0x3b424c, // Graphite slate
  0x7c2d36, // Burgundy
  0x2e4f42, // Forest green
  0x8b6e4e, // Warm bronze
  0x1e242c, // Obsidian
];

/** Pure lane offset helper: +1 (right lane, same direction), -1 (left lane, oncoming). */
export function computeTrafficLaneOffset(roadWidth: number, laneDir: 1 | -1): number {
  return laneDir * (roadWidth * 0.25);
}

/** Pure following-speed helper preventing same-direction cars from ramming the player. */
export function computeTrafficTargetSpeed(
  cruiseSpeedMs: number,
  laneDir: 1 | -1,
  carS: number,
  playerS: number,
  playerSpeedMs: number,
  playerLatOffset: number,
  carLatOffset: number,
): { targetSpeed: number; braking: boolean } {
  const sameLane = Math.abs(playerLatOffset - carLatOffset) < 2.2;
  if (laneDir === 1 && sameLane) {
    const gap = playerS - carS; // >0 means player is ahead of this car
    if (gap > 0 && gap < 14) {
      return { targetSpeed: Math.max(0, playerSpeedMs - 4), braking: true };
    }
    if (gap > 0 && gap < 28) {
      return { targetSpeed: Math.min(cruiseSpeedMs, Math.max(0, playerSpeedMs)), braking: playerSpeedMs < cruiseSpeedMs - 2 };
    }
  }
  return { targetSpeed: cruiseSpeedMs, braking: false };
}

/**
 * Modular, zero-leak 2-Way Highway Traffic System:
 * - Same-direction right lane (+s) with gentle headway speed matching behind the player
 * - Oncoming left lane (-s) with glowing headlights at dusk/night/fog/rain
 * - Solid kinematic Rapier 3D chassis colliders so collisions feel physical & real
 * - Fixed bounded pool recycled endlessly along the road spine with floating-origin support
 */
export class TrafficSystem {
  public readonly root = new THREE.Group();
  public enabled = true;

  private readonly cars: TrafficCar[] = [];
  private readonly maxCars = 10;
  private readonly physics: PhysicsWorld | null;
  private readonly rng: SeededRandom;
  private biome: BiomeConfig;

  private readonly trackedGeos: THREE.BufferGeometry[] = [];
  private readonly trackedMats: THREE.Material[] = [];
  private readonly paintMats: THREE.MeshStandardMaterial[] = [];
  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly wheelMat: THREE.MeshStandardMaterial;
  private readonly trimMat: THREE.MeshStandardMaterial;
  private readonly wheelGeo: THREE.BufferGeometry;

  private readonly eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly quatScratch = new THREE.Quaternion();

  constructor(
    scene: THREE.Scene,
    seed: number,
    biome: BiomeConfig,
    physics: PhysicsWorld | null = null,
  ) {
    this.physics = physics;
    this.rng = new SeededRandom((seed ^ 0x517cc1b7) >>> 0);
    this.biome = biome;

    this.glassMat = this.trackM(
      new THREE.MeshStandardMaterial({
        color: 0x101824,
        roughness: 0.08,
        metalness: 0.65,
        envMapIntensity: 1.55,
      }),
    );
    this.wheelMat = this.trackM(new THREE.MeshStandardMaterial({ color: 0x17191e, roughness: 0.88 }));
    this.trimMat = this.trackM(new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.55 }));
    this.wheelGeo = this.trackG(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 12));
    this.wheelGeo.rotateZ(Math.PI / 2);

    for (const hex of TRAFFIC_COLORS) {
      this.paintMats.push(
        this.trackM(
          new THREE.MeshStandardMaterial({
            color: hex,
            metalness: 0.6,
            roughness: 0.22,
            envMapIntensity: 1.4,
          }),
        ),
      );
    }

    this.buildPool();
    scene.add(this.root);
  }

  private trackG<T extends THREE.BufferGeometry>(g: T): T {
    this.trackedGeos.push(g);
    return g;
  }

  private trackM<T extends THREE.Material>(m: T): T {
    this.trackedMats.push(m);
    return m;
  }

  private buildPool(): void {
    const kinds: TrafficKind[] = ['sedan', 'suv', 'coupe'];
    for (let i = 0; i < this.maxCars; i++) {
      const kind = kinds[i % kinds.length];
      const laneDir: 1 | -1 = i % 2 === 0 ? -1 : 1; // Alternate oncoming & same-direction
      const paint = this.paintMats[i % this.paintMats.length];

      const isSuv = kind === 'suv';
      const isCoupe = kind === 'coupe';
      const w = isSuv ? 1.92 : 1.82;
      const len = isSuv ? 4.55 : isCoupe ? 4.15 : 4.4;
      const bodyH = isSuv ? 0.68 : 0.54;
      const cabH = isSuv ? 0.62 : 0.44;
      const cabL = isSuv ? 2.8 : isCoupe ? 1.75 : 2.15;

      const root = new THREE.Group();

      const lower = new THREE.Mesh(this.trackG(new THREE.BoxGeometry(w, bodyH, len)), paint);
      lower.position.y = isSuv ? 0.64 : 0.54;
      lower.castShadow = true;
      lower.receiveShadow = true;
      root.add(lower);

      const cabin = new THREE.Mesh(this.trackG(new THREE.BoxGeometry(w * 0.84, cabH, cabL)), this.glassMat);
      cabin.position.set(0, lower.position.y + bodyH * 0.5 + cabH * 0.46, isSuv ? -0.25 : -0.15);
      cabin.castShadow = true;
      root.add(cabin);

      const roof = new THREE.Mesh(this.trackG(new THREE.BoxGeometry(w * 0.8, 0.08, cabL * 0.85)), paint);
      roof.position.set(0, cabin.position.y + cabH * 0.5, cabin.position.z);
      root.add(roof);

      const bumperF = new THREE.Mesh(this.trackG(new THREE.BoxGeometry(w * 0.98, 0.16, 0.14)), this.trimMat);
      bumperF.position.set(0, 0.36, len * 0.5);
      const bumperR = bumperF.clone();
      bumperR.position.z = -len * 0.5;
      root.add(bumperF, bumperR);

      const headlightMat = this.trackM(
        new THREE.MeshStandardMaterial({
          color: 0xf8fbff,
          emissive: 0xfff0cc,
          emissiveIntensity: 0.4,
          roughness: 0.2,
        }),
      );
      const tailLightMat = this.trackM(
        new THREE.MeshStandardMaterial({
          color: 0x701116,
          emissive: 0xff2228,
          emissiveIntensity: 0.4,
          roughness: 0.25,
        }),
      );

      for (const side of [-1, 1]) {
        const hl = new THREE.Mesh(this.trackG(new THREE.BoxGeometry(0.36, 0.12, 0.08)), headlightMat);
        hl.position.set(side * (w * 0.34), lower.position.y + 0.08, len * 0.5 + 0.02);
        root.add(hl);

        const tl = new THREE.Mesh(this.trackG(new THREE.BoxGeometry(0.42, 0.11, 0.08)), tailLightMat);
        tl.position.set(side * (w * 0.32), lower.position.y + 0.08, -len * 0.5 - 0.02);
        root.add(tl);
      }

      const wheels: THREE.Mesh[] = [];
      const wx = w * 0.48;
      const wzF = len * 0.32;
      const wzR = -len * 0.32;
      for (const [x, z] of [
        [wx, wzF],
        [-wx, wzF],
        [wx, wzR],
        [-wx, wzR],
      ]) {
        const wm = new THREE.Mesh(this.wheelGeo, this.wheelMat);
        wm.position.set(x, 0.32, z);
        root.add(wm);
        wheels.push(wm);
      }

      let body: RAPIER.RigidBody | null = null;
      if (this.physics?.isInitialized()) {
        const R = this.physics.RAPIER;
        const bDesc = R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, 0);
        body = this.physics.world.createRigidBody(bDesc);
        const cDesc = R.ColliderDesc.cuboid(w * 0.48, 0.65, len * 0.48)
          .setTranslation(0, 0.72, 0)
          .setFriction(0.3)
          .setRestitution(0.18);
        this.physics.world.createCollider(cDesc, body);
      }

      root.visible = false;
      this.root.add(root);

      this.cars.push({
        root,
        wheels,
        headlightMat,
        tailLightMat,
        body,
        kind,
        laneDir,
        s: 0,
        cruiseSpeedMs: this.rng.range(16, 24),
        currentSpeedMs: 18,
        spinAngle: 0,
        halfW: w * 0.5,
        halfLen: len * 0.5,
        active: false,
        braking: false,
        crashed: false,
        crashTimer: 0,
        hitCooldown: 0,
        posX: 0,
        posY: 0,
        posZ: 0,
        velX: 0,
        velY: 0,
        velZ: 0,
        lastVx: 0,
        lastVz: 0,
        yaw: 0,
        pitch: 0,
        roll: 0,
        yawVel: 0,
      });
    }
  }

  public setBiome(biome: BiomeConfig): void {
    this.biome = biome;
  }

  public getTargetActiveCars(): number {
    if (!this.enabled) return 0;
    switch (this.biome.id) {
      case 'urban':
        return 10;
      case 'coastal':
        return 8;
      case 'countryside':
        return 6;
      case 'desert':
        return 5;
      case 'tropical':
        return 4;
      case 'alpine':
      default:
        return 4;
    }
  }

  private respawnCar(c: TrafficCar, playerS: number, slotIndex: number, initial: boolean): void {
    if (initial) {
      // Spread cars nicely ahead along the highway so traffic feels naturally spaced from frame 1
      const baseGap = c.laneDir === -1 ? 95 + slotIndex * 62 : 70 + slotIndex * 74;
      c.s = Math.max(20, playerS + baseGap);
    } else if (c.laneDir === -1) {
      // Oncoming cars spawn far ahead heading toward the player
      c.s = Math.max(20, playerS + this.rng.range(280, 440));
    } else {
      // Same-direction cars respawn either ahead or far behind
      c.s = Math.max(20, playerS + (this.rng.chance(0.75) ? this.rng.range(170, 380) : -this.rng.range(55, 85)));
    }
    const maxCruise = this.biome.id === 'urban' ? 19 : this.biome.id === 'desert' ? 27 : 22;
    c.cruiseSpeedMs = this.rng.range(maxCruise - 5, maxCruise + 3);
    c.currentSpeedMs = c.cruiseSpeedMs;
    c.crashed = false;
    c.crashTimer = 0;
    c.hitCooldown = 0;
    c.velX = 0;
    c.velY = 0;
    c.velZ = 0;
    c.lastVx = 0;
    c.lastVz = 0;
    c.yawVel = 0;
    c.pitch = 0;
    c.roll = 0;
    c.braking = false;
    c.headlightMat.emissiveIntensity = 0.4;
    c.tailLightMat.emissiveIntensity = 0.4;
    c.active = true;
    c.root.visible = true;
  }

  public seedInitial(playerS: number): void {
    const target = this.getTargetActiveCars();
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (i < target) {
        this.respawnCar(c, playerS, i, true);
      } else {
        c.active = false;
        c.root.visible = false;
        if (c.body) {
          c.body.setTranslation({ x: 0, y: -120, z: 0 }, false);
          c.body.setNextKinematicTranslation({ x: 0, y: -120, z: 0 });
        }
      }
    }
  }

  public update(
    dt: number,
    spline: RoadSplineGenerator,
    originX: number,
    originZ: number,
    playerS: number,
    playerSpeedMs: number,
    playerLatOffset: number,
    lightsOn: boolean,
  ): void {
    const target = this.getTargetActiveCars();

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (i >= target) {
        c.active = false;
        c.root.visible = false;
        if (c.body) {
          c.body.setTranslation({ x: 0, y: -120, z: 0 }, false);
          c.body.setNextKinematicTranslation({ x: 0, y: -120, z: 0 });
        }
        continue;
      }

      if (!c.active || c.s < playerS - 95 || c.s > playerS + 470) {
        this.respawnCar(c, playerS, i, false);
      }
      if (c.hitCooldown > 0) c.hitCooldown = Math.max(0, c.hitCooldown - dt);

      // Crashed vehicles tumble/coast with real drag, gravity, spin, and flashing hazard lights
      if (c.crashed) {
        c.crashTimer += dt;
        if (c.crashTimer > 12) {
          this.respawnCar(c, playerS, i, false);
          continue;
        }
        const drag = Math.exp(-2.8 * dt);
        const yawDrag = Math.exp(-2.4 * dt);
        c.velX *= drag;
        c.velZ *= drag;
        c.velY -= 22 * dt;
        c.yawVel *= yawDrag;

        c.posX += c.velX * dt;
        c.posY += c.velY * dt;
        c.posZ += c.velZ * dt;
        c.yaw += c.yawVel * dt;
        c.pitch = damp(c.pitch, 0, 6.0, dt);
        c.roll = damp(c.roll, 0, 6.0, dt);

        const groundSample = spline.sampleAtS(c.s);
        const groundY = groundSample.y + 0.02;
        if (c.posY < groundY) {
          c.posY = groundY;
          c.velY = c.velY < -2.0 ? -c.velY * 0.22 : 0;
        }
        c.lastVx = c.velX;
        c.lastVz = c.velZ;

        this.eulerScratch.set(c.pitch, c.yaw, c.roll);
        this.quatScratch.setFromEuler(this.eulerScratch);
        c.root.position.set(c.posX, c.posY, c.posZ);
        c.root.quaternion.copy(this.quatScratch);

        if (c.body) {
          c.body.setNextKinematicTranslation({ x: c.posX, y: c.posY, z: c.posZ });
          c.body.setNextKinematicRotation({
            x: this.quatScratch.x,
            y: this.quatScratch.y,
            z: this.quatScratch.z,
            w: this.quatScratch.w,
          });
        }

        const speedHoriz = Math.hypot(c.velX, c.velZ);
        c.spinAngle += (speedHoriz / 0.32) * dt;
        for (let w = 0; w < c.wheels.length; w++) {
          c.wheels[w].rotation.x = c.spinAngle;
        }

        // Smashed headlights + blinking amber/red hazards
        c.headlightMat.emissiveIntensity = 0.04;
        const hazardBlink = Math.floor(c.crashTimer * 3.2) % 2 === 0;
        c.tailLightMat.emissiveIntensity = hazardBlink ? 3.2 : 0.12;
        continue;
      }

      const latOffset = computeTrafficLaneOffset(this.biome.roadWidth, c.laneDir);
      const speedCtrl = computeTrafficTargetSpeed(
        c.cruiseSpeedMs,
        c.laneDir,
        c.s,
        playerS,
        playerSpeedMs,
        playerLatOffset,
        latOffset,
      );
      c.braking = speedCtrl.braking;
      c.currentSpeedMs = damp(c.currentSpeedMs, speedCtrl.targetSpeed, c.braking ? 6.5 : 2.5, dt);

      c.s += c.laneDir * c.currentSpeedMs * dt;
      if (c.s < 8) {
        this.respawnCar(c, playerS, i, false);
      }

      // Sample spline and position cleanly on proper lane surface with pitch & bank
      const p = spline.sampleAtS(c.s);
      const laneLat = computeTrafficLaneOffset(p.width, c.laneDir);
      const wx = p.x + p.rx * laneLat;
      const wz = p.z + p.rz * laneLat;
      const wy = p.y + laneLat * Math.tan(p.bank) + 0.02;
      const lx = wx - originX;
      const lz = wz - originZ;

      const yaw = c.laneDir === 1 ? p.heading : p.heading + Math.PI;
      const pitch = c.laneDir === 1 ? -Math.atan(p.grade) : Math.atan(p.grade);
      const roll = c.laneDir === 1 ? p.bank : -p.bank;

      c.posX = lx;
      c.posY = wy;
      c.posZ = lz;
      c.yaw = yaw;
      c.pitch = pitch;
      c.roll = roll;
      c.lastVx = Math.sin(yaw) * c.currentSpeedMs;
      c.lastVz = Math.cos(yaw) * c.currentSpeedMs;

      this.eulerScratch.set(pitch, yaw, roll);
      this.quatScratch.setFromEuler(this.eulerScratch);

      c.root.position.set(lx, wy, lz);
      c.root.quaternion.copy(this.quatScratch);

      // Sync kinematic Rapier chassis collider
      if (c.body) {
        c.body.setNextKinematicTranslation({ x: lx, y: wy, z: lz });
        c.body.setNextKinematicRotation({
          x: this.quatScratch.x,
          y: this.quatScratch.y,
          z: this.quatScratch.z,
          w: this.quatScratch.w,
        });
      }

      // Spin all 4 wheels
      c.spinAngle += (c.currentSpeedMs / 0.32) * dt;
      for (let w = 0; w < c.wheels.length; w++) {
        c.wheels[w].rotation.x = c.spinAngle;
      }

      // Reactive headlights & brake lights
      c.headlightMat.emissiveIntensity = lightsOn ? 2.6 : 0.35;
      c.tailLightMat.emissiveIntensity = c.braking ? 3.2 : lightsOn ? 1.15 : 0.3;
    }
  }

  /**
   * Detects real player-to-traffic collisions, physically knocks and spins the AI car off course,
   * and returns the impact info + recoil impulse to apply back to the player's chassis.
   */
  public checkPlayerCollision(
    playerX: number,
    playerY: number,
    playerZ: number,
    playerVx: number,
    playerVz: number,
    fwdX: number,
    fwdZ: number,
    rightX: number,
    rightZ: number,
    playerHalfW = 0.95,
    playerHalfL = 2.25,
  ): TrafficCollisionResult | null {
    if (!this.enabled) return null;

    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (!c.active || !c.root.visible || c.hitCooldown > 0) continue;

      const dx = c.root.position.x - playerX;
      const dz = c.root.position.z - playerZ;
      const dy = Math.abs(c.root.position.y - playerY);
      if (dy > 2.2) continue;

      const maxReach = playerHalfL + c.halfLen + 0.4;
      if (dx * dx + dz * dz > maxReach * maxReach) continue;

      // Oriented projection onto player local forward & right axes
      const projFwd = dx * fwdX + dz * fwdZ;
      const projRight = dx * rightX + dz * rightZ;
      const cFwdX = Math.sin(c.yaw);
      const cFwdZ = Math.cos(c.yaw);
      const cRightX = Math.cos(c.yaw);
      const cRightZ = -Math.sin(c.yaw);

      const extFwd =
        playerHalfL +
        Math.abs(cFwdX * fwdX + cFwdZ * fwdZ) * c.halfLen +
        Math.abs(cRightX * fwdX + cRightZ * fwdZ) * c.halfW;
      const extRight =
        playerHalfW +
        Math.abs(cFwdX * rightX + cFwdZ * rightZ) * c.halfLen +
        Math.abs(cRightX * rightX + cRightZ * rightZ) * c.halfW;

      if (Math.abs(projFwd) > extFwd || Math.abs(projRight) > extRight) continue;

      const dist = Math.max(0.01, Math.hypot(dx, dz));
      const nx = dx / dist;
      const nz = dz / dist;

      const relVx = playerVx - c.lastVx;
      const relVz = playerVz - c.lastVz;
      const relSpeed = Math.hypot(relVx, relVz);
      const closing = Math.max(0, relVx * nx + relVz * nz);
      const effImpact = Math.max(closing, relSpeed * 0.65);
      const severity = clamp((effImpact - 2.0) / 22.0, 0.14, 1.0);

      // Physical knockback & rotational spin on the hit traffic car
      const wasCrashed = c.crashed;
      c.crashed = true;
      c.crashTimer = 0;
      c.hitCooldown = 0.34;
      c.posX = c.root.position.x;
      c.posY = c.root.position.y;
      c.posZ = c.root.position.z;

      const pushSpeed = 4.2 + effImpact * 0.78;
      c.velX = (wasCrashed ? c.velX * 0.5 : c.lastVx * 0.35) + nx * pushSpeed + playerVx * 0.28;
      c.velZ = (wasCrashed ? c.velZ * 0.5 : c.lastVz * 0.35) + nz * pushSpeed + playerVz * 0.28;
      c.velY = clamp(severity * 3.4, 0.45, 3.8);

      // Torque from off-center lateral impact spins the car dramatically
      const lateralOffset = dx * cRightX + dz * cRightZ;
      const hitCross = nx * cFwdZ - nz * cFwdX;
      c.yawVel = clamp(c.yawVel + (hitCross * 5.2 + lateralOffset * 1.4) * (0.55 + severity * 0.9), -6.5, 6.5);
      c.pitch = -severity * 0.14;
      c.roll = clamp(-hitCross * severity * 0.18, -0.22, 0.22);
      c.lastVx = c.velX;
      c.lastVz = c.velZ;

      // Classify player impact zone from collision normal
      const zoneRes = classifyCrashImpact(-nx * Math.max(4, effImpact), 0, -nz * Math.max(4, effImpact), fwdX, fwdZ, rightX, rightZ);
      const recoilStrength = 2.6 + effImpact * 0.42;
      const playerCross = nx * fwdZ - nz * fwdX;

      return {
        hit: true,
        severity,
        zone: zoneRes.zone,
        hitX: playerX + nx * 1.45,
        hitY: playerY + 0.42,
        hitZ: playerZ + nz * 1.45,
        recoilVx: -nx * recoilStrength,
        recoilVz: -nz * recoilStrength,
        recoilYawVel: clamp(-playerCross * severity * 2.2, -3.2, 3.2),
        carIndex: i,
      };
    }
    return null;
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    for (const c of this.cars) {
      c.posX -= shiftX;
      c.posZ -= shiftZ;
      c.root.position.x -= shiftX;
      c.root.position.z -= shiftZ;
      if (c.body) {
        const t = c.body.translation();
        const nt = { x: t.x - shiftX, y: t.y, z: t.z - shiftZ };
        c.body.setTranslation(nt, false);
        c.body.setNextKinematicTranslation(nt);
      }
    }
  }

  public getStats(): {
    activeCars: number;
    oncomingCars: number;
    sameDirCars: number;
    crashedCars: number;
    poolSize: number;
  } {
    let activeCars = 0;
    let oncomingCars = 0;
    let sameDirCars = 0;
    let crashedCars = 0;
    for (const c of this.cars) {
      if (c.active && c.root.visible) {
        activeCars++;
        if (c.laneDir === -1) oncomingCars++;
        else sameDirCars++;
        if (c.crashed) crashedCars++;
      }
    }
    return { activeCars, oncomingCars, sameDirCars, crashedCars, poolSize: this.cars.length };
  }

  public getCarState(index: number): { x: number; y: number; z: number; yaw: number; crashed: boolean; speedMs: number } | null {
    const c = this.cars[index];
    if (!c) return null;
    return {
      x: c.root.position.x,
      y: c.root.position.y,
      z: c.root.position.z,
      yaw: c.yaw,
      crashed: c.crashed,
      speedMs: c.crashed ? Math.hypot(c.velX, c.velZ) : c.currentSpeedMs,
    };
  }

  public dispose(): void {
    for (const c of this.cars) {
      if (c.body && this.physics?.isInitialized()) {
        this.physics.world.removeRigidBody(c.body);
        c.body = null;
      }
    }
    for (const g of this.trackedGeos) g.dispose();
    for (const m of this.trackedMats) m.dispose();
    this.root.parent?.remove(this.root);
  }
}
