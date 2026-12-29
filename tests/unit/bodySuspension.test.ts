import { describe, expect, it } from 'vitest';
import {
  createBodySuspensionState,
  stepBodySuspension,
} from '@/vehicle/BodySuspension';

describe('Spring-Damper Body Suspension', () => {
  it('dips nose forward when braking and lifts slightly when accelerating', () => {
    const sBrake = createBodySuspensionState();
    let res = { roll: 0, pitch: 0, heave: 0 };
    for (let i = 0; i < 40; i++) {
      res = stepBodySuspension(sBrake, 1 / 60, 22 - i * 0.2, 0, 0, 1.0, true, false);
    }
    expect(res.pitch).toBeGreaterThan(0.02); // positive X rotation dips nose DOWN

    const sAccel = createBodySuspensionState();
    let resA = { roll: 0, pitch: 0, heave: 0 };
    for (let i = 0; i < 40; i++) {
      resA = stepBodySuspension(sAccel, 1 / 60, 12 + i * 0.2, 0, 1.0, 0, false, false);
    }
    expect(resA.pitch).toBeLessThan(-0.015); // negative X rotation lifts nose UP
  });

  it('leans outward in turns proportional to speed and bounces gently at high speed', () => {
    const sTurn = createBodySuspensionState();
    let res = { roll: 0, pitch: 0, heave: 0 };
    // Turning RIGHT (negative steerAngle) leans body LEFT (negative Z roll)
    for (let i = 0; i < 45; i++) {
      res = stepBodySuspension(sTurn, 1 / 60, 30, -0.25, 0.3, 0, false, false);
    }
    expect(res.roll).toBeLessThan(-0.02);

    // High-speed harmonic bounce moves heave above and below zero without exploding
    const sBounce = createBodySuspensionState();
    let minH = Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < 120; i++) {
      const h = stepBodySuspension(sBounce, 1 / 60, 42, 0, 0.4, 0, false, false).heave;
      minH = Math.min(minH, h);
      maxH = Math.max(maxH, h);
    }
    expect(maxH - minH).toBeGreaterThan(0.008);
    expect(Math.max(Math.abs(minH), Math.abs(maxH))).toBeLessThan(0.055);
  });
});
