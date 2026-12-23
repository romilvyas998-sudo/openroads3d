import * as THREE from 'three';

/**
 * Keeps the directional shadow frustum tightly centered on the vehicle
 * and snapped to world shadow texels to completely eliminate shadow shimmering/swimming.
 */
export class ShadowRig {
  private readonly light: THREE.DirectionalLight;
  private rangeM = 86;
  private mapSize = 1024;
  private readonly tempTarget = new THREE.Vector3();

  constructor(sunLight: THREE.DirectionalLight) {
    this.light = sunLight;
    this.configure(1024, 86);
  }

  public configure(mapSize: number, rangeM: number): void {
    this.mapSize = mapSize;
    this.rangeM = rangeM;

    if (mapSize <= 0) {
      this.light.castShadow = false;
      return;
    }

    this.light.castShadow = true;
    this.light.shadow.mapSize.set(mapSize, mapSize);
    const cam = this.light.shadow.camera;
    cam.left = -rangeM;
    cam.right = rangeM;
    cam.top = rangeM;
    cam.bottom = -rangeM;
    cam.near = 20;
    cam.far = 420;
    cam.updateProjectionMatrix();

    // Force shadow map reallocation if size changed
    if (this.light.shadow.map) {
      this.light.shadow.map.dispose();
      this.light.shadow.map = null;
    }
  }

  public update(focusX: number, focusY: number, focusZ: number, sunDir: THREE.Vector3): void {
    if (this.mapSize <= 0) return;

    // Snap focus target to shadow texel grid so shadows stay rock-solid while driving
    const texelSize = (this.rangeM * 2) / this.mapSize;
    const snapX = Math.floor(focusX / texelSize) * texelSize;
    const snapZ = Math.floor(focusZ / texelSize) * texelSize;

    // Flip light to moon above horizon when sun dips below horizon
    const dirY = Math.max(0.22, Math.abs(sunDir.y));
    const sx = sunDir.y >= -0.04 ? sunDir.x : -sunDir.x;
    const sz = sunDir.y >= -0.04 ? sunDir.z : -sunDir.z;

    this.tempTarget.set(snapX, focusY, snapZ);
    this.light.target.position.copy(this.tempTarget);
    this.light.position.set(
      snapX + sx * 190,
      focusY + dirY * 190,
      snapZ + sz * 190,
    );
    this.light.target.updateMatrixWorld();
  }
}
