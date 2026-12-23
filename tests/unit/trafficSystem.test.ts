import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import {
  TrafficSystem,
  computeTrafficLaneOffset,
  computeTrafficTargetSpeed,
} from '@/traffic/TrafficSystem';

describe('Two-Way Highway Traffic System', () => {
  it('places oncoming and same-direction vehicles cleanly on opposite lanes', () => {
    const rightLane = computeTrafficLaneOffset(8.6, 1);
    const leftLane = computeTrafficLaneOffset(8.6, -1);
    expect(rightLane).toBeGreaterThan(1.5);
    expect(leftLane).toBeLessThan(-1.5);
    expect(leftLane).toBeCloseTo(-rightLane, 5);
  });

  it('slows same-direction vehicles behind the player to avoid rear-ending', () => {
    const close = computeTrafficTargetSpeed(22, 1, 100, 110, 10, 2.1, 2.1);
    expect(close.braking).toBe(true);
    expect(close.targetSpeed).toBeLessThan(10);

    const oncoming = computeTrafficTargetSpeed(22, -1, 100, 110, 10, 2.1, -2.1);
    expect(oncoming.braking).toBe(false);
    expect(oncoming.targetSpeed).toBe(22);
  });

  it('spawns balanced 2-way traffic with solid Rapier colliders and cleans up cleanly', async () => {
    const physics = new PhysicsWorld();
    await physics.init();
    const scene = new THREE.Scene();
    const spline = new RoadSplineGenerator(42073, BIOMES.urban);
    spline.ensureGeneratedTo(2000);

    const traffic = new TrafficSystem(scene, 42073, BIOMES.urban, physics);
    traffic.seedInitial(24);
    traffic.update(1 / 60, spline, 0, 0, 24, 15, 2.2, true);

    const stats = traffic.getStats();
    expect(stats.activeCars).toBe(10);
    expect(stats.oncomingCars).toBe(5);
    expect(stats.sameDirCars).toBe(5);
    expect(stats.poolSize).toBe(10);

    // Turning traffic off hides all cars without leaking pool slots
    traffic.enabled = false;
    traffic.update(1 / 60, spline, 0, 0, 24, 15, 2.2, true);
    expect(traffic.getStats().activeCars).toBe(0);

    traffic.dispose();
    physics.dispose();
  });
});
