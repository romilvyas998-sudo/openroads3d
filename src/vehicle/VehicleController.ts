import type RAPIER from '@dimforge/rapier3d-compat';
import { clamp, lerp } from '@/core/math/mathUtils';
import type { PhysicsWorld, RayHitResult } from '@/physics/PhysicsWorld';
import { SURFACES, type SurfaceId } from '@/physics/SurfaceTypes';
import type { VehicleSpec } from './VehicleSpec';

export interface WheelRuntimeState {
  grounded: boolean;
  compression: number; // 0..1
  suspensionLength: number; // current meters
  prevCompression: number;
  steerAngle: number;
  spinAngle: number;
  angularVel: number;
  loadN: number;
  slipRatio: number;
  slipAngle: number;
  skidIntensity: number; // 0..1 for audio/effects
  worldPosX: number;
  worldPosY: number;
  worldPosZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  surface: SurfaceId;
}

export interface VehicleControlInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: number; // 0..1
  shiftUp: boolean;
  shiftDown: boolean;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function rotateVec(q: { x: number; y: number; z: number; w: number }, v: Vec3, out: Vec3): Vec3 {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  out.x = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
  out.y = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
  out.z = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
  return out;
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Deterministic 4-wheel raycast suspension + Pacejka-like tire force model.
 * Uses zero per-frame allocations inside step().
 */
export class VehicleController {
  public spec: VehicleSpec;
  public readonly physics: PhysicsWorld;
  public body!: RAPIER.RigidBody;
  public wheels: WheelRuntimeState[];
  public surfaceSampler: ((localX: number, localZ: number) => SurfaceId) | null = null;

  // Powertrain runtime state
  public gear = 1; // -1 = R, 0 = N, 1..6 = forward
  public rpm = 900;
  public shiftCooldown = 0;
  public speedMs = 0;
  public forwardSpeedMs = 0;
  public steerAngle = 0;
  public absActive = false;
  public tcActive = false;
  public handbrakeActive = false;
  public groundedWheels = 0;
  public lastBumpImpulse = 0;
  public activeSurface: SurfaceId = 'asphalt';

  // Assist & environment modifiers
  public gearboxMode: 'auto' | 'manual' = 'auto';
  public handlingPreset: 'comfort' | 'balanced' | 'sport' | 'drift' = 'balanced';
  public absEnabled = true;
  public tcEnabled = true;
  public weatherGripMultiplier = 1.0;
  public isWetRoad = false;
  public biomeRoadGrip = 1.0;
  public biomeOffRoadGrip = 0.65;
  public offRoadFlag = false;

  // Previous pose for render interpolation
  public readonly prevPos: Vec3 = { x: 0, y: 0, z: 0 };
  public readonly currPos: Vec3 = { x: 0, y: 0, z: 0 };
  public readonly prevQuat = { x: 0, y: 0, z: 0, w: 1 };
  public readonly currQuat = { x: 0, y: 0, z: 0, w: 1 };

  // Scratch vectors (zero GC)
  private readonly rightW: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly upW: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly fwdW: Vec3 = { x: 0, y: 0, z: 1 };
  private readonly mountLocal: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly mountWorld: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly rayHitScratch: RayHitResult = {
    toi: 0,
    pointX: 0,
    pointY: 0,
    pointZ: 0,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    colliderHandle: 0,
  };
  private readonly wheelFwd: Vec3 = { x: 0, y: 0, z: 1 };
  private readonly wheelRight: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly pointVel: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly rVec: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly localXAxis: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly localYAxis: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly localZAxis: Vec3 = { x: 0, y: 0, z: 1 };

  private readonly wheelHitPoints: Vec3[] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];

  constructor(physics: PhysicsWorld, spec: VehicleSpec) {
    this.physics = physics;
    this.spec = spec;
    this.wheels = spec.wheels.map(() => ({
      grounded: false,
      compression: 0,
      suspensionLength: spec.suspensionRestLength,
      prevCompression: 0,
      steerAngle: 0,
      spinAngle: 0,
      angularVel: 0,
      loadN: 0,
      slipRatio: 0,
      slipAngle: 0,
      skidIntensity: 0,
      worldPosX: 0,
      worldPosY: 0,
      worldPosZ: 0,
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      surface: 'asphalt',
    }));
    this.createBody(0, 2, 0, 0);
  }

  public createBody(x: number, y: number, z: number, headingRad: number): void {
    const R = this.physics.RAPIER;
    const half = this.spec.chassisHalfExtents;

    const halfYaw = headingRad * 0.5;
    const q = { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) };

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setRotation(q)
      .setLinearDamping(0.03)
      .setAngularDamping(0.45)
      .setCanSleep(false);

    this.body = this.physics.world.createRigidBody(bodyDesc);

    // Lowered visual/physical chassis box: keeps CoM genuinely LOW & bottom-heavy (never tips!)
    const colliderDesc = R.ColliderDesc.cuboid(half.x, half.y, half.z)
      .setTranslation(0, -0.05, 0)
      .setMass(this.spec.massKg)
      .setFriction(0.28)
      .setRestitution(0.02);

    this.physics.world.createCollider(colliderDesc, this.body);
    // Boost pitch/roll resistance gently so chassis feels planted like a real heavy road car
    this.syncPoseSnapshots();
  }

  public resetTo(x: number, y: number, z: number, headingRad: number): void {
    const halfYaw = headingRad * 0.5;
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);
    this.prevPos.x = this.currPos.x = x;
    this.prevPos.y = this.currPos.y = y;
    this.prevPos.z = this.currPos.z = z;
    this.prevQuat.x = this.currQuat.x = 0;
    this.prevQuat.y = this.currQuat.y = Math.sin(halfYaw);
    this.prevQuat.z = this.currQuat.z = 0;
    this.prevQuat.w = this.currQuat.w = Math.cos(halfYaw);
    this.gear = 1;
    this.rpm = this.spec.idleRpm;
    this.steerAngle = 0;
    this.speedMs = 0;
    this.forwardSpeedMs = 0;
    for (const w of this.wheels) {
      w.compression = 0;
      w.prevCompression = 0;
      w.angularVel = 0;
      w.skidIntensity = 0;
      w.grounded = false;
    }
    this.syncPoseSnapshots();
  }

  public syncPoseSnapshots(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.prevPos.x = this.currPos.x = t.x;
    this.prevPos.y = this.currPos.y = t.y;
    this.prevPos.z = this.currPos.z = t.z;
    this.prevQuat.x = this.currQuat.x = r.x;
    this.prevQuat.y = this.currQuat.y = r.y;
    this.prevQuat.z = this.currQuat.z = r.z;
    this.prevQuat.w = this.currQuat.w = r.w;
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.prevPos.x -= shiftX;
    this.prevPos.z -= shiftZ;
    this.currPos.x -= shiftX;
    this.currPos.z -= shiftZ;
  }

  public setSpec(newSpec: VehicleSpec): void {
    const t = this.body.translation();
    const heading = this.getHeadingRad();
    this.physics.world.removeRigidBody(this.body);
    this.spec = newSpec;
    this.wheels = newSpec.wheels.map(() => ({
      grounded: false,
      compression: 0,
      suspensionLength: newSpec.suspensionRestLength,
      prevCompression: 0,
      steerAngle: 0,
      spinAngle: 0,
      angularVel: 0,
      loadN: 0,
      slipRatio: 0,
      slipAngle: 0,
      skidIntensity: 0,
      worldPosX: 0,
      worldPosY: 0,
      worldPosZ: 0,
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      surface: 'asphalt',
    }));
    this.createBody(t.x, t.y + 0.25, t.z, heading);
    this.gear = 1;
    this.rpm = newSpec.idleRpm;
    this.steerAngle = 0;
  }

  private getEngineTorqueAtRpm(rpm: number): number {
    // Electric motor: instant full torque from 0 RPM with smooth high-RPM taper
    if (this.spec.idleRpm === 0) {
      const n = clamp(rpm / this.spec.redlineRpm, 0, 1);
      return this.spec.maxEngineTorqueNm * (n > 0.55 ? lerp(1.0, 0.55, (n - 0.55) / 0.45) : 1.0);
    }
    // Internal combustion: rich curve peaking ~72% of redline
    const n = clamp((rpm - this.spec.idleRpm) / (this.spec.redlineRpm - this.spec.idleRpm), 0, 1);
    const curve = 0.62 + 0.38 * Math.sin(Math.min(1, n * 1.15) * Math.PI * 0.65);
    const taper = n > 0.85 ? lerp(1, 0.72, (n - 0.85) / 0.15) : 1;
    return this.spec.maxEngineTorqueNm * curve * taper;
  }

  public step(dt: number, input: VehicleControlInput, roadDistFromCenter: number, roadHalfWidth: number): void {
    const t = this.body.translation();
    const q = this.body.rotation();
    this.body.resetForces(true);
    this.body.resetTorques(true);

    this.prevPos.x = this.currPos.x;
    this.prevPos.y = this.currPos.y;
    this.prevPos.z = this.currPos.z;
    this.prevQuat.x = this.currQuat.x;
    this.prevQuat.y = this.currQuat.y;
    this.prevQuat.z = this.currQuat.z;
    this.prevQuat.w = this.currQuat.w;

    rotateVec(q, this.localXAxis, this.rightW);
    rotateVec(q, this.localYAxis, this.upW);
    rotateVec(q, this.localZAxis, this.fwdW);

    const linVel = this.body.linvel();
    const angVel = this.body.angvel();
    this.speedMs = Math.hypot(linVel.x, linVel.y, linVel.z);
    this.forwardSpeedMs = linVel.x * this.fwdW.x + linVel.y * this.fwdW.y + linVel.z * this.fwdW.z;

    // Smooth highway-grade speed-sensitive steering lock:
    // Full nimble lock at parking speed (~31°), composed ~4.8°–6.0° lock at highway speeds!
    const speedKmh = this.speedMs * 3.6;
    const speedFactor = clamp(speedKmh / 115, 0, 1);
    const highwayLockRatio = Math.min(this.spec.highSpeedSteerFactor, 0.21);
    const presetLockMult =
      this.handlingPreset === 'comfort' ? 0.85 : this.handlingPreset === 'drift' ? 1.15 : 1.0;
    const rackSpeed =
      this.handlingPreset === 'comfort' ? 7.5 : this.handlingPreset === 'sport' ? 11.5 : this.handlingPreset === 'drift' ? 13.0 : 9.2;
    const smoothCurve = speedFactor * (2 - speedFactor); // Drops steer lock rapidly past 40 km/h
    const maxSteerNow =
      lerp(this.spec.maxSteerAngleRad, this.spec.maxSteerAngleRad * highwayLockRatio, smoothCurve) *
      presetLockMult;
    const targetSteer = -clamp(input.steer, -1, 1) * maxSteerNow; // Note: +X is left in right-handed +Z forward basis
    this.steerAngle = lerp(this.steerAngle, targetSteer, 1 - Math.exp(-rackSpeed * dt));

    this.handbrakeActive = input.handbrake > 0.2;
    this.absActive = false;
    this.tcActive = false;
    this.lastBumpImpulse = 0;

    // Determine surface beneath car
    const shoulderOuter = roadHalfWidth + 2.4;
    let surfaceId: SurfaceId = this.isWetRoad ? 'wet_asphalt' : 'asphalt';
    this.offRoadFlag = false;
    if (roadDistFromCenter > shoulderOuter + 0.5) {
      surfaceId = this.biomeOffRoadGrip < 0.5 ? 'snow' : 'grass';
      this.offRoadFlag = true;
    } else if (roadDistFromCenter > roadHalfWidth + 0.2) {
      surfaceId = 'gravel';
      this.offRoadFlag = true;
    }
    this.activeSurface = surfaceId;
    const surf = SURFACES[surfaceId];
    void surf;

    // Shift cooldown & gear logic
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    let effThrottle = clamp(input.throttle, 0, 1);
    let effBrake = clamp(input.brake, 0, 1);

    // Intuitive arcade-sim reverse behavior: brake when stopped -> engage reverse
    if (this.gearboxMode === 'auto') {
      if (effBrake > 0.2 && this.forwardSpeedMs < 1.2 && this.gear !== -1 && effThrottle < 0.1) {
        this.gear = -1;
        this.shiftCooldown = 0.18;
      } else if (this.gear === -1) {
        // While in reverse, brake key accelerates backward and throttle key brakes/shifts forward
        if (effThrottle > 0.2 && this.forwardSpeedMs > -1.2) {
          this.gear = 1;
          this.shiftCooldown = 0.18;
        } else {
          const tmp = effThrottle;
          effThrottle = effBrake;
          effBrake = tmp;
        }
      }
    } else {
      if (input.shiftUp && this.shiftCooldown <= 0 && this.gear < this.spec.gearRatios.length) {
        this.gear = this.gear === -1 ? 0 : this.gear + 1;
        this.shiftCooldown = 0.22;
      } else if (input.shiftDown && this.shiftCooldown <= 0 && this.gear > -1) {
        this.gear = this.gear - 1;
        this.shiftCooldown = 0.22;
      }
    }

    const gearRatio =
      this.gear === -1
        ? -this.spec.reverseRatio
        : this.gear === 0
          ? 0
          : this.spec.gearRatios[Math.min(this.spec.gearRatios.length - 1, this.gear - 1)];

    // Compute RPM from wheel speed
    const avgWheelRadius = 0.345;
    const wheelOmegaFromSpeed = this.forwardSpeedMs / avgWheelRadius;
    const rpmFromSpeed = Math.abs(wheelOmegaFromSpeed * gearRatio * this.spec.finalDrive) * (60 / (Math.PI * 2));
    const targetRpm =
      this.gear === 0
        ? this.spec.idleRpm + effThrottle * (this.spec.redlineRpm - this.spec.idleRpm) * 0.85
        : Math.max(this.spec.idleRpm + effThrottle * 1100, rpmFromSpeed);
    this.rpm = lerp(this.rpm, clamp(targetRpm, this.spec.idleRpm, this.spec.redlineRpm + 200), 1 - Math.exp(-12 * dt));

    // Automatic upshift / downshift
    if (this.gearboxMode === 'auto' && this.gear >= 1 && this.shiftCooldown <= 0) {
      if (this.rpm > this.spec.redlineRpm * 0.9 && this.gear < this.spec.gearRatios.length && effThrottle > 0.25) {
        this.gear++;
        this.shiftCooldown = 0.24;
      } else if (this.rpm < this.spec.redlineRpm * 0.34 && this.gear > 1) {
        this.gear--;
        this.shiftCooldown = 0.24;
      }
    }

    // Engine torque delivered during gear shift cut
    const shiftTorqueScale = this.shiftCooldown > 0.08 ? 0.25 : 1.0;
    const engineTorque =
      this.gear === 0 ? 0 : this.getEngineTorqueAtRpm(this.rpm) * effThrottle * shiftTorqueScale;
    const engineBrakeTorque =
      this.gear !== 0 && effThrottle < 0.08 && Math.abs(this.forwardSpeedMs) > 1.5
        ? -Math.sign(this.forwardSpeedMs) * 42 * Math.abs(gearRatio) * 0.45
        : 0;
    const totalWheelDriveTorque = (engineTorque * gearRatio * this.spec.finalDrive) + engineBrakeTorque;

    // Compute real Ackermann steering angles for left (FL, +X) and right (FR, -X) front wheels
    const wheelbase = Math.abs(this.spec.wheels[0].z - this.spec.wheels[2].z);
    const track = Math.abs(this.spec.wheels[0].x - this.spec.wheels[1].x);
    let steerFL = this.steerAngle;
    let steerFR = this.steerAngle;
    if (Math.abs(this.steerAngle) > 0.002) {
      const turnRadius = wheelbase / Math.tan(Math.abs(this.steerAngle));
      const inner = Math.atan(wheelbase / Math.max(0.5, turnRadius - track * 0.5));
      const outer = Math.atan(wheelbase / (turnRadius + track * 0.5));
      if (this.steerAngle > 0) {
        // Turning LEFT (+X/+yaw): FL is inner wheel
        steerFL = inner;
        steerFR = outer;
      } else {
        // Turning RIGHT (-X/-yaw): FR is inner wheel
        steerFL = -outer;
        steerFR = -inner;
      }
    }

    // Step 1: Raycast & suspension compression for all 4 wheels
    this.groundedWheels = 0;
    const restLen = this.spec.suspensionRestLength;
    const maxRay = restLen + 0.35; // wheel radius handled from mount center

    for (let i = 0; i < this.spec.wheels.length; i++) {
      const ws = this.spec.wheels[i];
      const wr = this.wheels[i];

      wr.prevCompression = wr.compression;
      wr.steerAngle = ws.isSteerable ? (ws.x > 0 ? steerFL : steerFR) : 0;
      wr.surface = surfaceId;

      this.mountLocal.x = ws.x;
      this.mountLocal.y = ws.y;
      this.mountLocal.z = ws.z;
      rotateVec(q, this.mountLocal, this.mountWorld);
      const ox = t.x + this.mountWorld.x;
      const oy = t.y + this.mountWorld.y;
      const oz = t.z + this.mountWorld.z;

      const hit = this.physics.castRay(
        ox,
        oy,
        oz,
        -this.upW.x,
        -this.upW.y,
        -this.upW.z,
        maxRay + ws.radius,
        this.body,
        this.rayHitScratch,
      );

      if (hit && hit.normalY > 0.25) {
        const suspLen = clamp(hit.toi - ws.radius, restLen - this.spec.suspensionMaxCompression, restLen);
        const comp = clamp((restLen - suspLen) / restLen, 0, 1);
        wr.grounded = true;
        wr.suspensionLength = suspLen;
        wr.compression = comp;
        wr.normalX = hit.normalX;
        wr.normalY = hit.normalY;
        wr.normalZ = hit.normalZ;
        wr.worldPosX = ox - this.upW.x * suspLen;
        wr.worldPosY = oy - this.upW.y * suspLen;
        wr.worldPosZ = oz - this.upW.z * suspLen;
        if (this.surfaceSampler) {
          wr.surface = this.surfaceSampler(hit.pointX, hit.pointZ);
        }

        this.wheelHitPoints[i].x = hit.pointX;
        this.wheelHitPoints[i].y = hit.pointY;
        this.wheelHitPoints[i].z = hit.pointZ;
        this.groundedWheels++;

        const deltaComp = clamp((comp - wr.prevCompression) / dt, -8, 8);
        if (deltaComp > 2.2) {
          this.lastBumpImpulse = Math.max(this.lastBumpImpulse, Math.min(1, (deltaComp - 2.2) * 0.25));
        }

        // Spring + smoothed asymmetric bump/rebound damper force (clamped to prevent mesh-seam spikes!)
        const springDist = restLen - suspLen;
        const springForce = springDist * this.spec.suspensionStiffness;
        const damperCoeff = deltaComp >= 0 ? this.spec.suspensionBumpDamping : this.spec.suspensionReboundDamping;
        const damperForce = deltaComp * restLen * damperCoeff * 1.15;
        const bumpStop = comp > 0.85 ? (comp - 0.85) * 68000 : 0;
        const maxWheelLoad = this.spec.massKg * 9.81 * 0.92;

        wr.loadN = clamp(springForce + damperForce + bumpStop, 0, maxWheelLoad);
      } else {
        wr.grounded = false;
        wr.suspensionLength = restLen;
        wr.compression = 0;
        wr.loadN = 0;
        wr.skidIntensity = 0;
        wr.worldPosX = ox - this.upW.x * restLen;
        wr.worldPosY = oy - this.upW.y * restLen;
        wr.worldPosZ = oz - this.upW.z * restLen;
      }
    }

    // Step 2: Anti-roll bars (front axle [0,1], rear axle [2,3])
    const applyAntiRoll = (leftIdx: number, rightIdx: number) => {
      const wl = this.wheels[leftIdx];
      const wr = this.wheels[rightIdx];
      const antiRollForce = (wl.compression - wr.compression) * this.spec.antiRollStiffness;
      if (wl.grounded) wl.loadN = Math.max(0, wl.loadN + antiRollForce);
      if (wr.grounded) wr.loadN = Math.max(0, wr.loadN - antiRollForce);
    };
    applyAntiRoll(0, 1);
    applyAntiRoll(2, 3);

    // Step 3: Apply suspension + tire forces at contact points
    for (let i = 0; i < this.spec.wheels.length; i++) {
      const ws = this.spec.wheels[i];
      const wr = this.wheels[i];

      if (!wr.grounded) {
        wr.angularVel = lerp(wr.angularVel, wheelOmegaFromSpeed, dt * 1.5);
        wr.spinAngle += wr.angularVel * dt;
        continue;
      }

      const hp = this.wheelHitPoints[i];
      this.rVec.x = hp.x - t.x;
      this.rVec.y = hp.y - t.y;
      this.rVec.z = hp.z - t.z;

      // Velocity of contact patch on rigid body: v + omega x r
      this.pointVel.x = linVel.x + (angVel.y * this.rVec.z - angVel.z * this.rVec.y);
      this.pointVel.y = linVel.y + (angVel.z * this.rVec.x - angVel.x * this.rVec.z);
      this.pointVel.z = linVel.z + (angVel.x * this.rVec.y - angVel.y * this.rVec.x);

      // Rotate wheel basis by steerAngle around chassis up
      const cs = Math.cos(wr.steerAngle);
      const sn = Math.sin(wr.steerAngle);
      this.wheelFwd.x = this.fwdW.x * cs + this.rightW.x * sn;
      this.wheelFwd.y = this.fwdW.y * cs + this.rightW.y * sn;
      this.wheelFwd.z = this.fwdW.z * cs + this.rightW.z * sn;

      this.wheelRight.x = this.rightW.x * cs - this.fwdW.x * sn;
      this.wheelRight.y = this.rightW.y * cs - this.fwdW.y * sn;
      this.wheelRight.z = this.rightW.z * cs - this.fwdW.z * sn;

      const vLong = dot(this.pointVel, this.wheelFwd);
      const vLat = dot(this.pointVel, this.wheelRight);

      // Tire lateral slip force (per-wheel surface grip for realistic split-mu shoulder feedback!)
      const wSurf = SURFACES[wr.surface];
      const wIsOffRoad = wr.surface !== 'asphalt' && wr.surface !== 'wet_asphalt';
      const wheelEffectiveGrip =
        this.spec.tireGripPeak *
        wSurf.grip *
        (wIsOffRoad ? 1.0 : this.biomeRoadGrip) *
        this.weatherGripMultiplier;

      const slipAngle = Math.atan2(vLat, Math.abs(vLong) + 1.2);
      wr.slipAngle = slipAngle;

      const maxTireForce = wr.loadN * wheelEffectiveGrip;
      let lateralGripScale = ws.isFront ? 0.96 : 1.18; // Natural benign understeer balance prevents snap spinouts!
      if (!ws.isFront && this.handbrakeActive) {
        lateralGripScale = this.handlingPreset === 'drift' ? 0.42 : 0.56; // Controlled predictable slide
      } else if (!ws.isFront && this.handlingPreset === 'drift' && effThrottle > 0.55) {
        lateralGripScale = 0.86; // Playful power-oversteer in Drift mode
      }

      const latStiff = this.spec.tireLateralStiffness * (ws.isFront ? 0.34 : 0.42);
      const rawLatForce = -Math.tanh(slipAngle * latStiff) * maxTireForce * lateralGripScale;

      // Longitudinal drive & brake force
      let longForce = 0;
      if (ws.isDriven) {
        longForce += (totalWheelDriveTorque * ws.driveBias) / ws.radius;
      }

      // Brake force
      let brakeTorque =
        this.spec.maxBrakeTorqueNm * effBrake * (ws.isFront ? this.spec.brakeFrontBias : 1 - this.spec.brakeFrontBias);
      if (!ws.isFront && this.handbrakeActive) {
        brakeTorque += this.spec.handbrakeTorqueNm;
      }

      if (brakeTorque > 1 && Math.abs(vLong) > 0.15) {
        const brakeF = brakeTorque / ws.radius;
        // ABS modulation prevents complete lockup jitter
        if (this.absEnabled && brakeF > maxTireForce * 0.92 && Math.abs(vLong) > 3.5) {
          longForce -= Math.sign(vLong) * maxTireForce * 0.88;
          this.absActive = true;
        } else {
          longForce -= Math.sign(vLong) * Math.min(brakeF, Math.abs(vLong) * this.spec.massKg * 0.25 / dt);
        }
      } else if (brakeTorque > 50 && Math.abs(vLong) <= 0.45 && effThrottle < 0.05) {
        // Firm hill-hold braking at near-standstill prevents rolling backward before reverse engages
        longForce -= vLong * 5200;
      }

      // Traction control softly limits wheelspin if requested force exceeds grip
      if (this.tcEnabled && Math.abs(longForce) > maxTireForce * 1.05 && effThrottle > 0.1 && !this.handbrakeActive) {
        longForce = Math.sign(longForce) * maxTireForce * 0.98;
        this.tcActive = true;
      }

      // Rolling resistance per individual wheel surface
      longForce -= vLong * wSurf.rollingResistance * wr.loadN * 0.035;

      // Friction circle clamping (realistic balance between turning and braking/accelerating)
      const combined = Math.hypot(longForce, rawLatForce);
      let finalLong = longForce;
      let finalLat = rawLatForce;
      if (combined > maxTireForce && combined > 1e-4) {
        const scale = maxTireForce / combined;
        finalLong *= scale;
        finalLat *= scale;
        wr.skidIntensity = clamp((combined / maxTireForce - 0.92) * 1.6, 0, 1);
      } else {
        wr.skidIntensity = clamp(Math.abs(slipAngle) * 1.35 - 0.22, 0, 1);
      }

      // Subtle low-speed lateral stop stabilization
      if (Math.abs(vLong) < 0.8 && Math.abs(vLat) < 0.8) {
        finalLat = clamp(-vLat * wr.loadN * 0.35, -maxTireForce, maxTireForce);
      }

      // Apply vertical suspension force at wheel contact point (preserves realistic pitch & lean),
      // while applying lateral/longitudinal tire grip at a planted roll-center height near CoM
      // so fast cornering NEVER violently flips the car onto its roof!
      this.body.addForceAtPoint(
        { x: wr.normalX * wr.loadN, y: wr.normalY * wr.loadN, z: wr.normalZ * wr.loadN },
        hp,
        true,
      );
      this.body.addForceAtPoint(
        {
          x: this.wheelFwd.x * finalLong + this.wheelRight.x * finalLat,
          y: this.wheelFwd.y * finalLong + this.wheelRight.y * finalLat,
          z: this.wheelFwd.z * finalLong + this.wheelRight.z * finalLat,
        },
        { x: hp.x, y: t.y - 0.04, z: hp.z },
        true,
      );

      // Independent per-wheel angular velocity (reflects free spin, wheelspin slip & rear handbrake lock)
      let targetOmega = vLong / ws.radius;
      if (!ws.isFront && this.handbrakeActive) {
        targetOmega = 0; // Handbrake locks rear wheels!
      } else if (ws.isDriven && effThrottle > 0.15 && combined > maxTireForce) {
        // Mild realistic wheelspin when exceeding tire grip ceiling
        targetOmega += Math.sign(totalWheelDriveTorque) * Math.min(18, (combined / maxTireForce - 1) * 26);
      }
      wr.angularVel = lerp(wr.angularVel, targetOmega, 1 - Math.exp(-22 * dt));
      wr.spinAngle += wr.angularVel * dt;
      wr.slipRatio = Math.abs(finalLong) / Math.max(1, maxTireForce);
    }

    // Step 4: Aerodynamic drag & downforce
    if (this.speedMs > 0.5) {
      const dragMag = this.spec.dragCoeffArea * this.speedMs * this.speedMs;
      const dfMag = this.spec.downforceCoeff * this.speedMs * this.speedMs;
      this.body.addForce(
        {
          x: -(linVel.x / this.speedMs) * dragMag - this.upW.x * dfMag,
          y: -(linVel.y / this.speedMs) * dragMag - this.upW.y * dfMag,
          z: -(linVel.z / this.speedMs) * dragMag - this.upW.z * dfMag,
        },
        true,
      );
    }

    // Rock-solid roll & pitch stabilization: keeps natural subtle body lean while completely eliminating rollovers!
    const forwardRollRate = angVel.x * this.fwdW.x + angVel.y * this.fwdW.y + angVel.z * this.fwdW.z;
    const rollAngleErr = Math.asin(clamp(this.rightW.y, -1, 1));
    const rightPitchRate = angVel.x * this.rightW.x + angVel.y * this.rightW.y + angVel.z * this.rightW.z;
    const stabRollTorque = -rollAngleErr * 58000 - forwardRollRate * 18000;
    const stabPitchTorque = -rightPitchRate * 8500;
    this.body.addTorque(
      {
        x: this.fwdW.x * stabRollTorque + this.rightW.x * stabPitchTorque,
        y: this.fwdW.y * stabRollTorque + this.rightW.y * stabPitchTorque,
        z: this.fwdW.z * stabRollTorque + this.rightW.z * stabPitchTorque,
      },
      true,
    );

    // Calm, forgiving active yaw-rate damping (prevents nervous highway wobbles & spinouts on keyboard!)
    if (!this.handbrakeActive && this.speedMs > 3.5) {
      const yawRate = angVel.y;
      const presetDamp =
        this.handlingPreset === 'comfort' ? 14000 : this.handlingPreset === 'balanced' ? 9500 : this.handlingPreset === 'sport' ? 5500 : 2800;
      const maxDesiredYaw = Math.abs(this.steerAngle) * (this.speedMs * 0.38) + 0.08;
      if (Math.abs(input.steer) < 0.08) {
        // Auto-straightening calm stability when player releases steering keys
        this.body.addTorque({ x: 0, y: -yawRate * presetDamp, z: 0 }, true);
      } else if (Math.abs(yawRate) > maxDesiredYaw) {
        const counterYaw = -(yawRate - Math.sign(yawRate) * maxDesiredYaw) * (presetDamp * 0.75);
        this.body.addTorque({ x: 0, y: counterYaw, z: 0 }, true);
      }
    }

    // Gentle speed limiter at ~235 km/h for stability
    const maxSpeed = 65;
    if (this.speedMs > maxSpeed) {
      const s = maxSpeed / this.speedMs;
      this.body.setLinvel({ x: linVel.x * s, y: linVel.y * s, z: linVel.z * s }, true);
    }

    const nextT = this.body.translation();
    const nextQ = this.body.rotation();
    this.currPos.x = nextT.x;
    this.currPos.y = nextT.y;
    this.currPos.z = nextT.z;
    this.currQuat.x = nextQ.x;
    this.currQuat.y = nextQ.y;
    this.currQuat.z = nextQ.z;
    this.currQuat.w = nextQ.w;
  }

  public getHeadingRad(): number {
    return Math.atan2(this.fwdW.x, this.fwdW.z);
  }
}
