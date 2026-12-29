import * as THREE from 'three';
import type { CameraMode } from '@/app/AppState';
import { clamp, damp, lerp } from '@/core/math/mathUtils';

/**
 * Multi-mode smooth camera rig supporting:
 * - Chase (velocity-aware spring follow + speed FOV punch)
 * - Hood (low bonnet driving perspective)
 * - Bumper (sense-of-speed road level)
 * - Cockpit (driver's seat over rotating wheel)
 * - Orbit (free-look photo camera around vehicle)
 */
export class VehicleCamera {
  public readonly camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'chase';
  public lookBehind = false;
  public orbitYaw = 0.55;
  public orbitPitch = 0.24;
  public orbitDistance = 7.4;
  public reducedMotion = false;
  public speedEffectsEnabled = true;

  private readonly currentPos = new THREE.Vector3(0, 4, -8);
  private readonly currentLook = new THREE.Vector3(0, 1, 4);
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private readonly localOffset = new THREE.Vector3();
  private readonly lookOffset = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private currentFov = 62;
  private initialized = false;
  private shakeTrauma = 0;
  private shakePhase = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.15, 3800);
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  public cycleMode(): CameraMode {
    const order: CameraMode[] = ['chase', 'hood', 'bumper', 'cockpit', 'orbit'];
    const idx = order.indexOf(this.mode);
    this.mode = order[(idx + 1) % order.length];
    return this.mode;
  }

  public addOrbitDelta(dx: number, dy: number): void {
    this.orbitYaw -= dx * 0.0065;
    this.orbitPitch = clamp(this.orbitPitch + dy * 0.0055, 0.04, 1.15);
  }

  /** Adds damped impact camera shake trauma (0..1). Respects reduced-motion setting. */
  public addShake(intensity: number): void {
    if (this.reducedMotion) return;
    this.shakeTrauma = clamp(this.shakeTrauma + intensity * 0.78, 0, 1.0);
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.currentPos.x -= shiftX;
    this.currentPos.z -= shiftZ;
    this.currentLook.x -= shiftX;
    this.currentLook.z -= shiftZ;
    this.camera.position.x -= shiftX;
    this.camera.position.z -= shiftZ;
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  public update(
    dt: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    speedMs: number,
    steerInput: number,
  ): void {
    this.fwd.set(0, 0, 1).applyQuaternion(carQuat);
    const speedRatio = clamp(speedMs / 50, 0, 1);

    let desiredFov = 62;

    if (this.lookBehind) {
      this.localOffset.set(0, 2.25, 6.2).applyQuaternion(carQuat);
      this.targetPos.copy(carPos).add(this.localOffset);
      this.lookOffset.set(0, 0.95, -8.0).applyQuaternion(carQuat);
      this.targetLook.copy(carPos).add(this.lookOffset);
      desiredFov = 64;
    } else if (this.mode === 'chase') {
      const fxOn = this.speedEffectsEnabled && !this.reducedMotion;
      const pullBack = fxOn ? speedRatio * 1.4 : 0;
      this.localOffset.set(steerInput * -0.45, 2.38 + (fxOn ? speedRatio * 0.18 : 0), -6.4 - pullBack);
      this.localOffset.applyQuaternion(carQuat);
      this.targetPos.copy(carPos).add(this.localOffset);
      // Keep camera comfortably above terrain/ground line even on steep crests
      this.targetPos.y = Math.max(this.targetPos.y, carPos.y + 1.1);

      this.lookOffset.set(0, 0.92, 6.2).applyQuaternion(carQuat);
      this.targetLook.copy(carPos).add(this.lookOffset);
      desiredFov = fxOn ? lerp(60, 82, speedRatio) : 60;
    } else if (this.mode === 'hood') {
      const fxOn = this.speedEffectsEnabled && !this.reducedMotion;
      this.localOffset.set(0, 1.16, 0.35).applyQuaternion(carQuat);
      this.targetPos.copy(carPos).add(this.localOffset);
      this.lookOffset.set(0, 0.88, 18.0).applyQuaternion(carQuat);
      this.targetLook.copy(carPos).add(this.lookOffset);
      desiredFov = fxOn ? lerp(62, 83, speedRatio) : 62;
    } else if (this.mode === 'bumper') {
      const fxOn = this.speedEffectsEnabled && !this.reducedMotion;
      this.localOffset.set(0, 0.48, 2.25).applyQuaternion(carQuat);
      this.targetPos.copy(carPos).add(this.localOffset);
      this.lookOffset.set(0, 0.42, 22.0).applyQuaternion(carQuat);
      this.targetLook.copy(carPos).add(this.lookOffset);
      desiredFov = fxOn ? lerp(66, 86, speedRatio) : 66;
    } else if (this.mode === 'cockpit') {
      const fxOn = this.speedEffectsEnabled && !this.reducedMotion;
      this.localOffset.set(0.36, 0.92, -0.32).applyQuaternion(carQuat);
      this.targetPos.copy(carPos).add(this.localOffset);
      this.lookOffset.set(0.28, 0.78, 14.0).applyQuaternion(carQuat);
      this.targetLook.copy(carPos).add(this.lookOffset);
      desiredFov = fxOn ? lerp(68, 76, speedRatio) : 68;
    } else {
      // Orbit free-look around car
      const horiz = Math.cos(this.orbitPitch) * this.orbitDistance;
      const vert = Math.sin(this.orbitPitch) * this.orbitDistance;
      const baseYaw = Math.atan2(this.fwd.x, this.fwd.z) + this.orbitYaw;
      this.targetPos.set(
        carPos.x - Math.sin(baseYaw) * horiz,
        carPos.y + 1.0 + vert,
        carPos.z - Math.cos(baseYaw) * horiz,
      );
      this.targetLook.set(carPos.x, carPos.y + 0.65, carPos.z);
      desiredFov = 58;
    }

    if (!this.initialized || this.mode === 'hood' || this.mode === 'bumper' || this.mode === 'cockpit') {
      this.currentPos.copy(this.targetPos);
      this.currentLook.copy(this.targetLook);
      this.initialized = true;
    } else {
      const posLambda = this.mode === 'chase' ? 8.5 : 10.0;
      const lookLambda = this.mode === 'chase' ? 12.0 : 12.0;
      this.currentPos.x = damp(this.currentPos.x, this.targetPos.x, posLambda, dt);
      this.currentPos.y = damp(this.currentPos.y, this.targetPos.y, posLambda * 0.8, dt);
      this.currentPos.z = damp(this.currentPos.z, this.targetPos.z, posLambda, dt);
      this.currentLook.x = damp(this.currentLook.x, this.targetLook.x, lookLambda, dt);
      this.currentLook.y = damp(this.currentLook.y, this.targetLook.y, lookLambda, dt);
      this.currentLook.z = damp(this.currentLook.z, this.targetLook.z, lookLambda, dt);
    }

    this.currentFov = damp(this.currentFov, desiredFov, 5.0, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.up.copy(this.up);
    this.camera.position.copy(this.currentPos);

    // Very small organic micro camera shake at high speed (gated by speedEffects switch!)
    const speedShake =
      this.speedEffectsEnabled && !this.reducedMotion && this.mode !== 'orbit'
        ? clamp((speedMs - 22) / 36, 0, 1) * 0.018
        : 0;
    if (this.shakeTrauma > 0.005 || speedShake > 0.0005) {
      this.shakePhase += dt * 52;
      if (this.shakeTrauma > 0.005) {
        this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.9);
      } else {
        this.shakeTrauma = 0;
      }
      const impactShake = this.shakeTrauma * this.shakeTrauma;
      const sx = Math.sin(this.shakePhase * 1.37) * (impactShake * 0.28 + speedShake);
      const sy = Math.cos(this.shakePhase * 1.91) * (impactShake * 0.22 + speedShake * 0.78);
      const sz = Math.sin(this.shakePhase * 2.13) * (impactShake * 0.14);
      this.camera.position.x += sx;
      this.camera.position.y += sy;
      this.camera.position.z += sz;
      this.camera.up.set(sx * 0.14, 1, 0).normalize();
      this.camera.lookAt(
        this.currentLook.x + sx * 0.5,
        this.currentLook.y + sy * 0.5,
        this.currentLook.z,
      );
    } else {
      this.shakeTrauma = 0;
      this.camera.lookAt(this.currentLook);
    }
  }
}
