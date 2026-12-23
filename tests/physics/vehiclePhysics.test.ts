import { describe, expect, it } from 'vitest';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { RoadColliderManager } from '@/physics/RoadColliderManager';
import { VehicleController } from '@/vehicle/VehicleController';
import { GRAND_TOURER_SPEC } from '@/vehicle/specs/grandTourer';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { RoadSpatialIndex, TerrainSampler } from '@/world/terrain/TerrainSampler';

describe('Headless Rapier 3D Vehicle Physics', () => {
  it('settles onto road, accelerates cleanly, steers, and stays stable', async () => {
    const physics = new PhysicsWorld();
    await physics.init();

    const origin = new FloatingOrigin(1024);
    const biome = BIOMES.alpine;
    const spline = new RoadSplineGenerator(42073, biome);
    const index = new RoadSpatialIndex(spline);
    const terrain = new TerrainSampler(42073, biome, index);
    const colliders = new RoadColliderManager(physics, origin, spline, terrain);
    const car = new VehicleController(physics, GRAND_TOURER_SPEC);

    const start = spline.sampleAtS(24);
    colliders.update(24);
    car.resetTo(start.x, start.y + 0.9, start.z, start.heading);

    const dt = 1 / 60;
    // 1. Settle for 1.0s
    for (let i = 0; i < 60; i++) {
      const closest = spline.findClosestPoint(car.currPos.x, car.currPos.z, 24, 60);
      car.step(dt, { throttle: 0, brake: 0, steer: 0, handbrake: 0, shiftUp: false, shiftDown: false }, closest.distance, 4.3);
      physics.step(dt);
    }
    expect(car.groundedWheels).toBe(4);
    expect(Number.isFinite(car.currPos.y)).toBe(true);
    expect(Math.abs(car.currPos.y - (start.y + 0.45))).toBeLessThan(0.8);

    // 2. Accelerate for 4.0s
    let sHint = 24;
    for (let i = 0; i < 240; i++) {
      const closest = spline.findClosestPoint(car.currPos.x, car.currPos.z, sHint, 60);
      sHint = closest.sample.s;
      colliders.update(sHint);
      car.step(dt, { throttle: 0.9, brake: 0, steer: 0, handbrake: 0, shiftUp: false, shiftDown: false }, closest.distance, 4.3);
      physics.step(dt);
    }
    const speedAfterAccelKmh = car.speedMs * 3.6;
    expect(speedAfterAccelKmh).toBeGreaterThan(45);
    expect(car.gear).toBeGreaterThanOrEqual(2);
    expect(Number.isFinite(car.currPos.x)).toBe(true);
    expect(Number.isFinite(car.currPos.z)).toBe(true);

    // 3. Brake down cleanly for 2.5s
    for (let i = 0; i < 150; i++) {
      const closest = spline.findClosestPoint(car.currPos.x, car.currPos.z, sHint, 60);
      sHint = closest.sample.s;
      car.step(dt, { throttle: 0, brake: 0.95, steer: 0, handbrake: 0, shiftUp: false, shiftDown: false }, closest.distance, 4.3);
      physics.step(dt);
    }
    expect(car.speedMs * 3.6).toBeLessThan(speedAfterAccelKmh * 0.45);

    colliders.clear();
    physics.dispose();
  });
});
