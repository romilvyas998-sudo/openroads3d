import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/app/AppState';
import { computeSpeedBlurAmount } from '@/rendering/NeonBloomPipeline';

describe('Speed Effects (Motion Blur, FOV, Shake & Headlight Bloom)', () => {
  it('defaults speedEffects master switch to true for full sensation of speed', () => {
    expect(DEFAULT_SETTINGS.speedEffects).toBe(true);
  });

  it('scales radial motion blur smoothly with speed and zeroes it when disabled', () => {
    expect(computeSpeedBlurAmount(0, true)).toBe(0);
    expect(computeSpeedBlurAmount(10, true)).toBe(0); // below 45 km/h stays completely sharp
    const mid = computeSpeedBlurAmount(32, true); // ~115 km/h
    const high = computeSpeedBlurAmount(55, true); // ~198 km/h
    expect(mid).toBeGreaterThan(0.2);
    expect(high).toBeGreaterThan(mid);
    expect(high).toBeLessThanOrEqual(1.0);

    // Single switch turns motion blur completely off at any speed
    expect(computeSpeedBlurAmount(65, false)).toBe(0);
  });
});
