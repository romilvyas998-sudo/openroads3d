import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CrashPhysics, classifyCrashImpact } from '@/physics/CrashPhysics';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { TrafficSystem } from '@/traffic/TrafficSystem';

describe('Real Crash & Damage Physics System', () => {
  it('ignores normal braking and mild bumps below the crash threshold', () => {
    const res = classifyCrashImpact(0, 0, -2.5, 0, 1, 1, 0);
    expect(res.severity).toBe(0);
  });

  it('classifies front, rear, left, and right impact zones accurately', () => {
    // Facing +Z, local +X is driver's left
    expect(classifyCrashImpact(0, 0, -14, 0, 1, 1, 0).zone).toBe('front');
    expect(classifyCrashImpact(0, 0, 14, 0, 1, 1, 0).zone).toBe('rear');
    expect(classifyCrashImpact(-14, 0, 0, 0, 1, 1, 0).zone).toBe('left');
    expect(classifyCrashImpact(14, 0, 0, 0, 1, 1, 0).zone).toBe('right');
  });

  it('accumulates structural damage, breaks lights, enables smoke, and repairs cleanly on reset', () => {
    const scene = new THREE.Scene();
    const crash = new CrashPhysics(scene);

    expect(crash.damage.health).toBe(100);
    expect(crash.damage.frontBrokenLights).toBe(false);
    expect(crash.damage.smokeIntensity).toBe(0);

    // Two severe frontal impacts should smash headlights and emit hood smoke
    const ev1 = crash.applyCrash(0.75, 18, 'front', 0, 0.5, 2);
    expect(ev1.severity).toBeCloseTo(0.75, 5);
    expect(crash.damage.health).toBeLessThan(85);
    expect(crash.damage.front).toBeGreaterThan(0.3);

    crash.applyCrash(0.9, 22, 'front', 0, 0.5, 2);
    expect(crash.damage.frontBrokenLights).toBe(true);
    expect(crash.damage.smokeIntensity).toBeGreaterThan(0.5);

    // Stepping particles updates smoke positions without throwing
    crash.updateParticles(0.12, 0, 0.6, 1.4);

    // Reset restores pristine integrity & clears lights/smoke
    crash.resetDamage();
    expect(crash.damage.health).toBe(100);
    expect(crash.damage.front).toBe(0);
    expect(crash.damage.rear).toBe(0);
    expect(crash.damage.left).toBe(0);
    expect(crash.damage.right).toBe(0);
    expect(crash.damage.frontBrokenLights).toBe(false);
    expect(crash.damage.rearBrokenLights).toBe(false);
    expect(crash.damage.smokeIntensity).toBe(0);

    crash.dispose();
  });

  it('detects sudden velocity drop in sampleImpact and respects crash cooldown', () => {
    const scene = new THREE.Scene();
    const crash = new CrashPhysics(scene);

    // Establish fast forward velocity (+24 m/s along +Z)
    expect(crash.sampleImpact(1 / 60, 0, 0, 24, 0, 0.5, 0, 0, 1, 1, 0)).toBeNull();

    // Instant guardrail/wall stop -> front crash event
    const hit = crash.sampleImpact(1 / 60, 0, 0, 2, 0, 0.5, 0, 0, 1, 1, 0);
    expect(hit).not.toBeNull();
    expect(hit?.zone).toBe('front');
    expect(hit?.severity).toBeGreaterThan(0.8);

    // Immediate next frame inside cooldown should not double-trigger
    expect(crash.sampleImpact(1 / 60, 0, 0, -10, 0, 0.5, 0, 0, 1, 1, 0)).toBeNull();

    crash.dispose();
  });

  it('knocks back and spins traffic vehicles physically on collision, then recycles cleanly', async () => {
    const physics = new PhysicsWorld();
    await physics.init();
    const scene = new THREE.Scene();
    const spline = new RoadSplineGenerator(42073, BIOMES.urban);
    spline.ensureGeneratedTo(2000);

    const traffic = new TrafficSystem(scene, 42073, BIOMES.urban, physics);
    traffic.seedInitial(24);
    traffic.update(1 / 60, spline, 0, 0, 24, 22, 2.2, true);

    const targetBefore = traffic.getCarState(1);
    expect(targetBefore).not.toBeNull();
    expect(targetBefore!.crashed).toBe(false);

    // Place player right behind car #1 moving much faster so collision fires cleanly
    const hit = traffic.checkPlayerCollision(
      targetBefore!.x,
      targetBefore!.y,
      targetBefore!.z - 2.0,
      0,
      36,
      0,
      1,
      1,
      0,
      0.95,
      2.25,
    );
    expect(hit).not.toBeNull();
    expect(hit!.hit).toBe(true);
    expect(hit!.severity).toBeGreaterThan(0.14);
    expect(hit!.recoilVz).toBeLessThan(0);

    // Car should now be marked crashed and displace/spin over subsequent updates
    for (let i = 0; i < 30; i++) {
      traffic.update(1 / 60, spline, 0, 0, 24, 0, 2.2, true);
    }
    const afterHalfSec = traffic.getCarState(hit!.carIndex)!;
    expect(afterHalfSec.crashed).toBe(true);
    const disp = Math.hypot(afterHalfSec.x - targetBefore!.x, afterHalfSec.z - targetBefore!.z);
    expect(disp).toBeGreaterThan(2.0);
    expect(traffic.getStats().crashedCars).toBeGreaterThanOrEqual(1);

    // After >12 s crash timer expires, traffic car recycles cleanly to normal driving
    for (let i = 0; i < 750; i++) {
      traffic.update(1 / 60, spline, 0, 0, 24, 0, 2.2, true);
    }
    expect(traffic.getStats().crashedCars).toBe(0);

    traffic.dispose();
    physics.dispose();
  });
});
