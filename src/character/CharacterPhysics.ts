import type RAPIER from '@dimforge/rapier3d-compat';
import { DEG2RAD } from '@/core/math/mathUtils';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';

/**
 * Rapier 3D capsule-based Kinematic Character Controller.
 * Provides solid collisions against roads, terrain, guardrails, vehicles, and building obstacles,
 * smooth autostep over curbs/shoulders, ground snapping, and obstacle clearance checks for safe vehicle exits.
 */
export class CharacterPhysics {
  public readonly physics: PhysicsWorld;
  public readonly radius = 0.3;
  public readonly halfHeight = 0.56; // Total standing capsule height = 2*(0.56 + 0.30) = 1.72 m
  public readonly centerOffsetY = 0.86;

  public body!: RAPIER.RigidBody;
  public collider!: RAPIER.Collider;
  public controller!: RAPIER.KinematicCharacterController;

  public grounded = false;
  private activeInWorld = true;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
    this.init(0, 10, 0);
  }

  private init(x: number, y: number, z: number): void {
    const R = this.physics.RAPIER;
    this.controller = this.physics.world.createCharacterController(0.025);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.enableAutostep(0.42, 0.25, true);
    this.controller.enableSnapToGround(0.38);
    this.controller.setMaxSlopeClimbAngle(50 * DEG2RAD);
    this.controller.setMinSlopeSlideAngle(58 * DEG2RAD);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(78);

    const bodyDesc = R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + this.centerOffsetY, z);
    this.body = this.physics.world.createRigidBody(bodyDesc);

    const colDesc = R.ColliderDesc.capsule(this.halfHeight, this.radius)
      .setFriction(0.6)
      .setRestitution(0.0);
    this.collider = this.physics.world.createCollider(colDesc, this.body);
    this.activeInWorld = true;
  }

  public setEnabled(enabled: boolean): void {
    if (this.activeInWorld === enabled) return;
    this.activeInWorld = enabled;
    this.collider.setEnabled(enabled);
  }

  public isEnabled(): boolean {
    return this.activeInWorld;
  }

  /** Moves character feet position directly (e.g., exiting vehicle / respawn). */
  public setFeetPosition(x: number, feetY: number, z: number): void {
    const target = { x, y: feetY + this.centerOffsetY, z };
    this.body.setTranslation(target, true);
    this.body.setNextKinematicTranslation(target);
  }

  public getFeetPosition(out?: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const t = this.body.translation();
    const res = out ?? { x: 0, y: 0, z: 0 };
    res.x = t.x;
    res.y = t.y - this.centerOffsetY;
    res.z = t.z;
    return res;
  }

  /**
   * Computes collision-resolved movement using Rapier's KinematicCharacterController.
   * Returns new feet position and grounded status.
   */
  public moveAndSlide(
    dx: number,
    dy: number,
    dz: number,
    excludeBody?: RAPIER.RigidBody,
    out?: { x: number; y: number; z: number },
  ): { x: number; y: number; z: number; grounded: boolean } {
    if (!this.activeInWorld) {
      const f = this.getFeetPosition(out);
      return { x: f.x, y: f.y, z: f.z, grounded: false };
    }

    const desired = { x: dx, y: dy, z: dz };
    this.controller.computeColliderMovement(
      this.collider,
      desired,
      undefined,
      undefined,
      excludeBody ? (col) => col.parent()?.handle !== excludeBody.handle : undefined,
    );

    const corrected = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();

    const cur = this.body.translation();
    const nx = cur.x + corrected.x;
    const ny = cur.y + corrected.y;
    const nz = cur.z + corrected.z;
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.body.setTranslation({ x: nx, y: ny, z: nz }, true);

    const res = out ?? { x: 0, y: 0, z: 0 };
    res.x = nx;
    res.y = ny - this.centerOffsetY;
    res.z = nz;
    return { x: res.x, y: res.y, z: res.z, grounded: this.grounded };
  }

  /**
   * Checks whether a standing human capsule fits at (x, feetY, z) without overlapping
   * guardrails, cliffs, buildings, or the vehicle body.
   */
  public isPositionClear(
    x: number,
    feetY: number,
    z: number,
    excludeBody?: RAPIER.RigidBody,
  ): boolean {
    const R = this.physics.RAPIER;
    this.physics.world.propagateModifiedBodyPositionsToColliders();
    const shape = new R.Capsule(this.halfHeight * 0.85, this.radius * 0.92);
    const hit = this.physics.world.intersectionWithShape(
      { x, y: feetY + this.centerOffsetY + 0.14, z },
      { x: 0, y: 0, z: 0, w: 1 },
      shape,
      undefined,
      undefined,
      this.collider,
      excludeBody,
      (col) => !excludeBody || col.parent()?.handle !== excludeBody.handle,
    );
    return hit === null;
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    const t = this.body.translation();
    const nt = { x: t.x - shiftX, y: t.y, z: t.z - shiftZ };
    this.body.setTranslation(nt, false);
    this.body.setNextKinematicTranslation(nt);
  }

  public dispose(): void {
    this.physics.world.removeCharacterController(this.controller);
    this.physics.world.removeRigidBody(this.body);
  }
}
