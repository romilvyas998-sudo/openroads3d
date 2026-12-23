import * as THREE from 'three';
import { clamp, damp } from '@/core/math/mathUtils';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';

/**
 * Third-person over-shoulder follow camera for walking/running/jumping.
 * Features orbit yaw/pitch, terrain/building raycast collision pullback,
 * and smooth transition blending into/out of the vehicle camera.
 */
export class CharacterCamera {
  public yaw = 0; // Direction camera is looking FROM behind character toward +fwd
  public pitch = 0.22;
  public distance = 4.2;
  public heightOffset = 1.62;

  private readonly currentPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private initialized = false;

  public addOrbitDelta(dx: number, dy: number): void {
    this.yaw -= dx * 0.006;
    this.pitch = clamp(this.pitch + dy * 0.005, -0.18, 1.05);
  }

  public snapBehind(targetX: number, targetY: number, targetZ: number, facingYaw: number): void {
    this.yaw = facingYaw;
    this.currentLook.set(targetX, targetY + this.heightOffset, targetZ);
    this.currentPos.set(
      targetX - Math.sin(this.yaw) * this.distance,
      targetY + this.heightOffset + Math.sin(this.pitch) * this.distance,
      targetZ - Math.cos(this.yaw) * this.distance,
    );
    this.initialized = true;
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.currentPos.x -= shiftX;
    this.currentPos.z -= shiftZ;
    this.currentLook.x -= shiftX;
    this.currentLook.z -= shiftZ;
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    feetX: number,
    feetY: number,
    feetZ: number,
    physics?: PhysicsWorld,
  ): void {
    const lookX = feetX;
    const lookY = feetY + this.heightOffset;
    const lookZ = feetZ;
    this.targetLook.set(lookX, lookY, lookZ);

    const horiz = Math.cos(this.pitch) * this.distance;
    const vert = Math.sin(this.pitch) * this.distance;
    const dirX = -Math.sin(this.yaw) * horiz;
    const dirY = vert;
    const dirZ = -Math.cos(this.yaw) * horiz;

    // Pull camera forward if a wall/cliff/building sits between camera and character
    let actualScale = 1.0;
    if (physics) {
      const len = Math.hypot(dirX, dirY, dirZ);
      const hit = physics.castRay(lookX, lookY, lookZ, dirX / len, dirY / len, dirZ / len, len);
      if (hit && hit.toi < len - 0.35) {
        actualScale = clamp((hit.toi - 0.35) / len, 0.25, 1.0);
      }
    }

    this.targetPos.set(lookX + dirX * actualScale, lookY + dirY * actualScale, lookZ + dirZ * actualScale);

    if (!this.initialized) {
      this.currentPos.copy(this.targetPos);
      this.currentLook.copy(this.targetLook);
      this.initialized = true;
    } else {
      this.currentPos.x = damp(this.currentPos.x, this.targetPos.x, 10, dt);
      this.currentPos.y = damp(this.currentPos.y, this.targetPos.y, 10, dt);
      this.currentPos.z = damp(this.currentPos.z, this.targetPos.z, 10, dt);
      this.currentLook.x = damp(this.currentLook.x, this.targetLook.x, 14, dt);
      this.currentLook.y = damp(this.currentLook.y, this.targetLook.y, 14, dt);
      this.currentLook.z = damp(this.currentLook.z, this.targetLook.z, 14, dt);
    }

    camera.fov = damp(camera.fov, 60, 6, dt);
    camera.updateProjectionMatrix();
    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
  }
}
