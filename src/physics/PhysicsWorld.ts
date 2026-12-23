import RAPIER from '@dimforge/rapier3d-compat';

export interface RayHitResult {
  toi: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  colliderHandle: number;
}

/**
 * Thin wrapper around Rapier 3D WASM world.
 * Handles initialization, fixed-timestep simulation, raycasting, and floating-origin shifts.
 */
export class PhysicsWorld {
  public RAPIER!: typeof RAPIER;
  public world!: RAPIER.World;
  private initialized = false;
  private readonly gravity = { x: 0, y: -9.81, z: 0 };

  public async init(): Promise<void> {
    if (this.initialized) return;
    await RAPIER.init();
    this.RAPIER = RAPIER;
    this.world = new RAPIER.World(this.gravity);
    this.world.timestep = 1 / 60;
    this.initialized = true;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public step(dt: number): void {
    this.world.timestep = dt;
    this.world.step();
  }

  public castRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxToi: number,
    excludeBody?: RAPIER.RigidBody,
    out?: RayHitResult,
  ): RayHitResult | null {
    const ray = new this.RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxToi,
      true,
      undefined,
      undefined,
      undefined,
      excludeBody,
    );
    if (!hit) return null;
    const res: RayHitResult = out ?? {
      toi: 0,
      pointX: 0,
      pointY: 0,
      pointZ: 0,
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      colliderHandle: 0,
    };
    res.toi = hit.timeOfImpact;
    res.pointX = ox + dx * hit.timeOfImpact;
    res.pointY = oy + dy * hit.timeOfImpact;
    res.pointZ = oz + dz * hit.timeOfImpact;
    res.normalX = hit.normal.x;
    res.normalY = hit.normal.y;
    res.normalZ = hit.normal.z;
    res.colliderHandle = hit.collider.handle;
    return res;
  }

  /**
   * Shifts all dynamic and kinematic bodies atomically during a Floating Origin recenter.
   * Static road/terrain colliders are shifted by their owning manager or updated translation.
   */
  public shiftAllBodies(shiftX: number, shiftZ: number): void {
    this.world.forEachRigidBody((body) => {
      const t = body.translation();
      body.setTranslation({ x: t.x - shiftX, y: t.y, z: t.z - shiftZ }, false);
    });
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  public dispose(): void {
    if (this.initialized) {
      this.world.free();
      this.initialized = false;
    }
  }
}
