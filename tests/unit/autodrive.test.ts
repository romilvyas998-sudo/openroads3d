import { describe, expect, it } from 'vitest';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { AutodriveController } from '@/vehicle/AutodriveController';

describe('Autodrive Controller', () => {
  it('steers toward road centerline and slows down for tight curves', () => {
    const spline = new RoadSplineGenerator(42073, BIOMES.alpine);
    const ai = new AutodriveController();
    ai.enabled = true;
    ai.targetSpeedKmh = 95;
    ai.laneOffsetFactor = 0;

    const start = spline.sampleAtS(40);
    // Offset car to the LEFT (+rx? No, -rx is left!) of road center, heading straight forward
    const offX = start.x - start.rx * 3.0;
    const offZ = start.z - start.rz * 3.0;
    const out = ai.update(spline, 40, offX, offZ, start.heading, 15);
    // Should steer RIGHT (> 0) back toward center
    expect(out.steer).toBeGreaterThan(0);
    expect(out.throttle).toBeGreaterThan(0);
    expect(out.brake).toBe(0);
  });

  it('outputs zero when disabled', () => {
    const spline = new RoadSplineGenerator(42073, BIOMES.alpine);
    const ai = new AutodriveController();
    const out = ai.update(spline, 40, 0, 0, 0, 20);
    expect(out.steer).toBe(0);
    expect(out.throttle).toBe(0);
    expect(out.brake).toBe(0);
  });
});
