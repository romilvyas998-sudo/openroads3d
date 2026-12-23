import { describe, expect, it } from 'vitest';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { SeededRandom, fbm2D, hashStringToSeed, ridged2D } from '@/core/noise/SeededRandom';
import { angleDiff, damp, wrapAngle } from '@/core/math/mathUtils';

describe('Core Math, PRNG & Floating Origin', () => {
  it('produces deterministic random sequences for identical seeds', () => {
    const a = new SeededRandom(hashStringToSeed('openroads-42'));
    const b = new SeededRandom(hashStringToSeed('openroads-42'));
    for (let i = 0; i < 50; i++) {
      expect(a.next()).toBe(b.next());
    }
  });

  it('evaluates finite, bounded procedural noise at huge world distances', () => {
    const farX = 250_000.5;
    const farZ = -180_000.25;
    const f = fbm2D(farX * 0.001, farZ * 0.001, 42073, 4);
    const r = ridged2D(farX * 0.001, farZ * 0.001, 42073, 4);
    expect(Number.isFinite(f)).toBe(true);
    expect(Math.abs(f)).toBeLessThanOrEqual(1.2);
    expect(Number.isFinite(r)).toBe(true);
    expect(r).toBeGreaterThanOrEqual(0);
    expect(r).toBeLessThanOrEqual(1.1);
  });

  it('preserves world coordinates across hundreds of floating-origin recenters', () => {
    const origin = new FloatingOrigin(1024);
    let localX = 0;
    let localZ = 0;
    let expectedWorldX = 0;
    let expectedWorldZ = 0;

    origin.onShift((sx, sz) => {
      localX -= sx;
      localZ -= sz;
    });

    for (let step = 0; step < 500; step++) {
      localX += 312.75;
      localZ += 487.25;
      expectedWorldX += 312.75;
      expectedWorldZ += 487.25;
      origin.checkAndShift(localX, localZ);
      expect(origin.toWorldX(localX)).toBeCloseTo(expectedWorldX, 6);
      expect(origin.toWorldZ(localZ)).toBeCloseTo(expectedWorldZ, 6);
      expect(Math.abs(localX)).toBeLessThanOrEqual(1024);
      expect(Math.abs(localZ)).toBeLessThanOrEqual(1024);
    }
    expect(origin.recenterCount).toBeGreaterThan(50);
  });

  it('wraps angles and computes signed diffs accurately', () => {
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 6);
    expect(angleDiff(0.1, -0.1)).toBeCloseTo(-0.2, 6);
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 6);
    expect(damp(0, 10, 5, 1)).toBeGreaterThan(9.5);
  });
});
