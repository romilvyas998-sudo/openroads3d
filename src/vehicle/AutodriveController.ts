import { angleDiff, clamp } from '@/core/math/mathUtils';
import type { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';

export interface AutodriveOutput {
  steer: number;
  throttle: number;
  brake: number;
}

/**
 * Pure-pursuit lookahead road-following cruise controller with curvature speed planning.
 * Inspired by relaxing endless cruising; cancels immediately on manual steering or braking.
 */
export class AutodriveController {
  public enabled = false;
  public targetSpeedKmh = 85;
  public laneOffsetFactor = 0.38; // -1 (left lane) .. +1 (right lane)

  public update(
    spline: RoadSplineGenerator,
    currentS: number,
    worldX: number,
    worldZ: number,
    headingRad: number,
    speedMs: number,
  ): AutodriveOutput {
    if (!this.enabled) {
      return { steer: 0, throttle: 0, brake: 0 };
    }

    const lookaheadM = clamp(12 + speedMs * 0.85, 14, 42);
    const farLookaheadM = lookaheadM * 1.9;

    const target = spline.sampleAtS(currentS + lookaheadM);
    const farTarget = spline.sampleAtS(currentS + farLookaheadM);

    const laneMeters = this.laneOffsetFactor * (target.width * 0.28);
    const tx = target.x + target.rx * laneMeters;
    const tz = target.z + target.rz * laneMeters;

    const desiredHeading = Math.atan2(tx - worldX, tz - worldZ);
    const headingErr = angleDiff(headingRad, desiredHeading);

    // Note: in our VehicleController steer=-1 turns left (+X/+yaw), steer=+1 turns right (-yaw)
    const steer = clamp(-headingErr * 2.4, -1, 1);

    // Slow down gracefully ahead of tighter curves
    const maxCurv = Math.max(Math.abs(target.curvature), Math.abs(farTarget.curvature));
    const curveSpeedLimitMs = Math.sqrt(5.2 / Math.max(0.002, maxCurv));
    const targetSpeedMs = Math.min(this.targetSpeedKmh / 3.6, curveSpeedLimitMs);

    const speedErr = targetSpeedMs - speedMs;
    const throttle = speedErr > 0 ? clamp(speedErr * 0.22 + 0.12, 0, 0.92) : 0;
    const brake = speedErr < -2.2 ? clamp((-speedErr - 2.2) * 0.18, 0, 0.65) : 0;

    return { steer, throttle, brake };
  }
}
