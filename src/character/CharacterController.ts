import type RAPIER from '@dimforge/rapier3d-compat';
import { angleDiff, clamp, damp } from '@/core/math/mathUtils';
import type { CharacterPhysics } from './CharacterPhysics';
import type { CharacterAnimation } from './CharacterAnimation';

export interface CharacterInputState {
  moveX: number; // -1 (left) .. +1 (right)
  moveZ: number; // -1 (back) .. +1 (forward)
  sprint: boolean;
  jump: boolean;
}

/**
 * Third-person camera-relative character movement controller.
 * Drives Rapier capsule physics (walk, run, sprint, jump, gravity, slope handling)
 * and updates procedural CharacterAnimation state smoothly.
 */
export class CharacterController {
  public readonly physics: CharacterPhysics;
  public readonly anim: CharacterAnimation;

  public yaw = 0; // Facing direction in radians (atan2(fwdX, fwdZ))
  public verticalVel = 0;
  public horizontalSpeed = 0;
  public grounded = false;

  public readonly walkSpeed = 3.2;
  public readonly runSpeed = 5.4;
  public readonly sprintSpeed = 7.9;
  public readonly jumpSpeed = 7.6;
  public readonly gravity = -20.5;

  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private readonly posScratch = { x: 0, y: 0, z: 0 };

  constructor(physics: CharacterPhysics, anim: CharacterAnimation) {
    this.physics = physics;
    this.anim = anim;
  }

  public setPose(x: number, feetY: number, z: number, yawRad: number): void {
    this.physics.setFeetPosition(x, feetY, z);
    this.yaw = yawRad;
    this.verticalVel = 0;
    this.horizontalSpeed = 0;
    this.syncVisual(0.016);
  }

  public getPosition(): { x: number; y: number; z: number } {
    return this.physics.getFeetPosition(this.posScratch);
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.physics.onOriginShift(shiftX, shiftZ);
    this.anim.root.position.x -= shiftX;
    this.anim.root.position.z -= shiftZ;
  }

  public step(
    dt: number,
    input: CharacterInputState,
    cameraYawRad: number,
    excludeBody?: RAPIER.RigidBody,
  ): void {
    // Camera-relative ground movement basis
    const sinC = Math.sin(cameraYawRad);
    const cosC = Math.cos(cameraYawRad);
    // Forward = (sinC, cosC); Right = (-cosC, sinC) in right-handed Y-up world
    let worldMoveX = sinC * input.moveZ - cosC * input.moveX;
    let worldMoveZ = cosC * input.moveZ + sinC * input.moveX;

    const inputMag = Math.min(1, Math.hypot(worldMoveX, worldMoveZ));
    if (inputMag > 0.001) {
      const inv = 1 / Math.hypot(worldMoveX, worldMoveZ);
      worldMoveX *= inv;
      worldMoveZ *= inv;
    }

    const targetSpeed =
      inputMag < 0.05
        ? 0
        : input.sprint
          ? this.sprintSpeed * inputMag
          : inputMag > 0.7
            ? this.runSpeed * inputMag
            : this.walkSpeed * inputMag;

    this.horizontalSpeed = damp(this.horizontalSpeed, targetSpeed, inputMag > 0.05 ? 11 : 14, dt);

    // Smoothly rotate character toward movement direction
    if (inputMag > 0.08) {
      const desiredYaw = Math.atan2(worldMoveX, worldMoveZ);
      const diff = angleDiff(this.yaw, desiredYaw);
      this.yaw += diff * (1 - Math.exp(-12 * dt));
    }

    // Coyote time & jump buffering for crisp platforming feel
    if (this.grounded) this.coyoteTimer = 0.12;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    if (input.jump) this.jumpBufferTimer = 0.12;
    else this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.verticalVel = this.jumpSpeed;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    this.verticalVel = clamp(this.verticalVel + this.gravity * dt, -36, 18);

    const dx = Math.sin(this.yaw) * this.horizontalSpeed * dt;
    const dz = Math.cos(this.yaw) * this.horizontalSpeed * dt;
    const dy = this.verticalVel * dt;

    const moved = this.physics.moveAndSlide(dx, dy, dz, excludeBody, this.posScratch);
    this.grounded = moved.grounded;
    if (this.grounded && this.verticalVel < 0) {
      this.verticalVel = -1.5; // Keeps capsule snapped reliably onto downward slopes
    }

    // Select smooth animation state
    if (!this.grounded) this.anim.setState('jump');
    else if (this.horizontalSpeed > 6.2) this.anim.setState('sprint');
    else if (this.horizontalSpeed > 3.6) this.anim.setState('run');
    else if (this.horizontalSpeed > 0.25) this.anim.setState('walk');
    else this.anim.setState('idle');

    this.syncVisual(dt);
  }

  public syncVisual(dt: number, transitionT = 0): void {
    const p = this.physics.getFeetPosition(this.posScratch);
    this.anim.root.position.set(p.x, p.y, p.z);
    this.anim.root.rotation.set(0, this.yaw, 0);
    this.anim.update(dt, this.horizontalSpeed, this.grounded, transitionT);
  }
}
