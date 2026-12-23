import type * as THREE from 'three';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { CharacterAnimation } from './CharacterAnimation';
import { CharacterController, type CharacterInputState } from './CharacterController';
import { CharacterPhysics } from './CharacterPhysics';

/**
 * Coordinates the active third-person human character (physics capsule,
 * articulated procedural rig, animation state machine, and movement controller).
 */
export class CharacterManager {
  public readonly physics: CharacterPhysics;
  public readonly animation: CharacterAnimation;
  public readonly controller: CharacterController;

  constructor(scene: THREE.Scene, physicsWorld: PhysicsWorld, contactShadowMap?: THREE.Texture) {
    this.physics = new CharacterPhysics(physicsWorld);
    this.animation = new CharacterAnimation(scene, contactShadowMap);
    this.controller = new CharacterController(this.physics, this.animation);
    this.setActive(false);
  }

  public setActive(active: boolean): void {
    this.physics.setEnabled(active);
    this.animation.setVisible(active);
  }

  public setPose(x: number, feetY: number, z: number, yawRad: number): void {
    this.controller.setPose(x, feetY, z, yawRad);
  }

  public getPosition(): { x: number; y: number; z: number } {
    return this.controller.getPosition();
  }

  public step(dt: number, input: CharacterInputState, cameraYawRad: number): void {
    this.controller.step(dt, input, cameraYawRad);
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    this.controller.onOriginShift(shiftX, shiftZ);
  }

  public dispose(): void {
    this.animation.dispose();
    this.physics.dispose();
  }
}
