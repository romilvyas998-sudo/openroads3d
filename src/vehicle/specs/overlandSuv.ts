import { DEG2RAD } from '@/core/math/mathUtils';
import type { VehicleSpec } from '../VehicleSpec';

/**
 * TerraX Overland — All-Road SUV with long-travel soft suspension,
 * balanced 50/50 AWD traction, higher stance, and composed gravel handling.
 */
export const OVERLAND_SUV_SPEC: VehicleSpec = {
  id: 'overland_suv',
  name: 'TerraX Overland',
  massKg: 2140,
  chassisHalfExtents: { x: 0.98, y: 0.48, z: 2.34 },
  centerOfMassOffsetY: -0.22,
  suspensionRestLength: 0.56,
  suspensionMaxCompression: 0.3,
  suspensionStiffness: 42000,
  suspensionBumpDamping: 4600,
  suspensionReboundDamping: 5600,
  antiRollStiffness: 11500,
  maxSteerAngleRad: 33 * DEG2RAD,
  highSpeedSteerFactor: 0.38,
  tireGripPeak: 1.06,
  tireLongitudinalStiffness: 8.6,
  tireLateralStiffness: 9.2,
  maxEngineTorqueNm: 470,
  idleRpm: 750,
  redlineRpm: 6200,
  gearRatios: [3.85, 2.52, 1.82, 1.38, 1.08, 0.88, 0.72],
  reverseRatio: 3.4,
  finalDrive: 3.85,
  maxBrakeTorqueNm: 4300,
  brakeFrontBias: 0.6,
  handbrakeTorqueNm: 4600,
  dragCoeffArea: 0.62,
  downforceCoeff: 0.28,
  bodyColor: 0x325d4c, // Forest alpine metallic green
  accentColor: 0x1c2126,
  wheels: [
    { id: 'FL', x: 0.92, y: -0.14, z: 1.48, radius: 0.41, width: 0.28, isFront: true, isSteerable: true, isDriven: true, driveBias: 0.25 },
    { id: 'FR', x: -0.92, y: -0.14, z: 1.48, radius: 0.41, width: 0.28, isFront: true, isSteerable: true, isDriven: true, driveBias: 0.25 },
    { id: 'RL', x: 0.92, y: -0.14, z: -1.42, radius: 0.41, width: 0.28, isFront: false, isSteerable: false, isDriven: true, driveBias: 0.25 },
    { id: 'RR', x: -0.92, y: -0.14, z: -1.42, radius: 0.41, width: 0.28, isFront: false, isSteerable: false, isDriven: true, driveBias: 0.25 },
  ],
};
