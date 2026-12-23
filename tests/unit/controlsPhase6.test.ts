import { describe, expect, it } from 'vitest';
import {
  applyAxisCurve,
  classifyPlatform,
  mapGyroTiltToSteer,
} from '@/input/PlatformDetector';

describe('Phase 6: Cross-Platform Controls & Input Math', () => {
  it('classifies Windows Desktop, Android phones, iOS, and tablets accurately', () => {
    const win = classifyPlatform(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0',
      false,
      0,
      1920,
      1080,
    );
    expect(win.platform).toBe('desktop');
    expect(win.isTouch).toBe(false);
    expect(win.isLandscape).toBe(true);

    const androidCompact = classifyPlatform(
      'Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 Mobile Chrome/130.0',
      true,
      5,
      360,
      780,
    );
    expect(androidCompact.platform).toBe('android');
    expect(androidCompact.isMobile).toBe(true);
    expect(androidCompact.isAndroid).toBe(true);
    expect(androidCompact.isLandscape).toBe(false);
    expect(androidCompact.controlScale).toBeLessThan(0.9);

    const androidLandscape = classifyPlatform(
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) Mobile Chrome/130.0',
      true,
      5,
      915,
      412,
    );
    expect(androidLandscape.platform).toBe('android');
    expect(androidLandscape.isLandscape).toBe(true);
    expect(androidLandscape.controlScale).toBe(0.92);

    const tablet = classifyPlatform(
      'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 Chrome/130.0',
      true,
      10,
      1280,
      800,
    );
    expect(tablet.platform).toBe('tablet');
    expect(tablet.controlScale).toBeGreaterThan(1.0);
  });

  it('applies gamepad deadzone, exponential curve, and sensitivity cleanly', () => {
    expect(applyAxisCurve(0.05, 0.08, 1.35, 1.0)).toBe(0);
    expect(applyAxisCurve(-0.07, 0.08, 1.35, 1.0)).toBe(0);
    expect(applyAxisCurve(1.0, 0.08, 1.35, 1.0)).toBeCloseTo(1.0, 5);
    expect(applyAxisCurve(-1.0, 0.08, 1.35, 1.0)).toBeCloseTo(-1.0, 5);

    const mid = applyAxisCurve(0.5, 0.08, 1.35, 1.0);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.5);

    const boosted = applyAxisCurve(0.6, 0.08, 1.35, 1.5);
    expect(boosted).toBeGreaterThan(applyAxisCurve(0.6, 0.08, 1.35, 1.0));
  });

  it('maps calibrated gyroscope tilt angle smoothly with deadzone and clamping', () => {
    expect(mapGyroTiltToSteer(5, 5, 2.0, 1.25)).toBe(0);
    expect(mapGyroTiltToSteer(6.5, 5, 2.0, 1.25)).toBe(0);
    const right = mapGyroTiltToSteer(16, 5, 2.0, 1.25);
    const left = mapGyroTiltToSteer(-6, 5, 2.0, 1.25);
    expect(right).toBeGreaterThan(0.25);
    expect(left).toBeCloseTo(-right, 4);
    expect(mapGyroTiltToSteer(60, 0, 2.0, 2.0)).toBe(1);
    expect(mapGyroTiltToSteer(-60, 0, 2.0, 2.0)).toBe(-1);
  });

  it('scales touch control sizes proportionally across compact phones, standard phones, and tablets', () => {
    const compact = classifyPlatform('Android', true, 5, 720, 340);
    const standard = classifyPlatform('Android', true, 5, 900, 420);
    const tablet = classifyPlatform('Android', true, 10, 1280, 800);
    expect(compact.controlScale).toBeLessThan(standard.controlScale);
    expect(standard.controlScale).toBeLessThan(tablet.controlScale);
  });
});
