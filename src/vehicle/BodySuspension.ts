import { clamp } from '@/core/math/mathUtils';

export interface BodySuspensionState {
  roll: number; // rad (local +Z rotation: <0 leans LEFT in right turn, >0 leans RIGHT in left turn)
  rollVel: number;
  pitch: number; // rad (local +X rotation: >0 dips nose DOWN on brake, <0 lifts nose UP on accel)
  pitchVel: number;
  heave: number; // m vertical bounce offset relative to chassis center
  heaveVel: number;
  bouncePhase: number;
  prevForwardSpeed: number;
  hasPrevSpeed: boolean;
}

export function createBodySuspensionState(): BodySuspensionState {
  return {
    roll: 0,
    rollVel: 0,
    pitch: 0,
    pitchVel: 0,
    heave: 0,
    heaveVel: 0,
    bouncePhase: 0,
    prevForwardSpeed: 0,
    hasPrevSpeed: false,
  };
}

/**
 * Pure second-order spring-damper body suspension solver.
 * Wheels stay grounded on the road while the sprung body:
 * - Leans outward in turns (speed-weighted roll)
 * - Dips at the front when braking (dive)
 * - Lifts slightly at the front when accelerating (squat)
 * - Adds a subtle harmonic bounce at high speed
 */
export function stepBodySuspension(
  state: BodySuspensionState,
  dt: number,
  forwardSpeedMs: number,
  steerAngleRad: number,
  throttle: number,
  brake: number,
  isBraking: boolean,
  isSuv = false,
): { roll: number; pitch: number; heave: number } {
  const safeDt = clamp(dt, 0.001, 0.05);

  let longAccel = 0;
  if (state.hasPrevSpeed) {
    longAccel = clamp((forwardSpeedMs - state.prevForwardSpeed) / safeDt, -18, 16);
  }
  state.prevForwardSpeed = forwardSpeedMs;
  state.hasPrevSpeed = true;

  const speedAbs = Math.abs(forwardSpeedMs);
  const softScale = isSuv ? 1.32 : 1.0;

  // 1. Body roll target: in RHR (+Z fwd, +X left), steerAngle < 0 is RIGHT turn -> leans LEFT (roll < 0)
  const latFactor = clamp((steerAngleRad * speedAbs) / 6.2, -1.2, 1.2);
  const targetRoll = clamp(latFactor * 0.068 * softScale, -0.095, 0.095);

  // 2. Body pitch target: braking dips nose (+X rot > 0), acceleration lifts nose (+X rot < 0)
  const brakeDive = isBraking ? clamp(brake * 0.052 + 0.014, 0, 0.068) : 0;
  const accelLift = throttle > 0.05 && !isBraking ? -clamp(throttle * 0.036, 0, 0.042) : 0;
  const dynamicPitch = clamp(-longAccel * 0.0028, -0.035, 0.045);
  const targetPitch = clamp((brakeDive + accelLift + dynamicPitch) * softScale, -0.058, 0.078);

  // 3. Tiny high-speed harmonic bounce (ramps softly above 55 km/h)
  state.bouncePhase += safeDt * (9.5 + Math.min(speedAbs, 55) * 0.22);
  const highSpeedFactor = clamp((speedAbs - 15) / 30, 0, 1);
  const roadRipple =
    (Math.sin(state.bouncePhase) * 0.62 +
      Math.sin(state.bouncePhase * 1.73 + 1.1) * 0.38) *
    0.022 *
    highSpeedFactor *
    softScale;
  // Subtle squat settle when accelerating hard or diving hard
  const targetHeave = clamp(roadRipple + (isBraking ? -0.012 : 0), -0.048, 0.048);

  // Spring-damper integration (semi-implicit Euler for unconditional stability)
  const kRoll = isSuv ? 42 : 58;
  const dRoll = isSuv ? 8.2 : 10.2;
  const kPitch = isSuv ? 38 : 54;
  const dPitch = isSuv ? 8.0 : 9.8;
  const kHeave = isSuv ? 70 : 96;
  const dHeave = isSuv ? 10.5 : 13.5;

  state.rollVel += ((targetRoll - state.roll) * kRoll - state.rollVel * dRoll) * safeDt;
  state.roll = clamp(state.roll + state.rollVel * safeDt, -0.11, 0.11);

  state.pitchVel += ((targetPitch - state.pitch) * kPitch - state.pitchVel * dPitch) * safeDt;
  state.pitch = clamp(state.pitch + state.pitchVel * safeDt, -0.072, 0.092);

  state.heaveVel += ((targetHeave - state.heave) * kHeave - state.heaveVel * dHeave) * safeDt;
  state.heave = clamp(state.heave + state.heaveVel * safeDt, -0.055, 0.055);

  return { roll: state.roll, pitch: state.pitch, heave: state.heave };
}
