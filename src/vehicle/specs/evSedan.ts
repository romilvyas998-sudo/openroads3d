import { DEG2RAD } from '@/core/math/mathUtils';
import type { VehicleSpec } from '../VehicleSpec';

/**
 * Volta E-Tourer — Sleek Electric Grand Sedan with heavy low-CoM battery floor,
 * instant linear torque curve, single-speed direct drive, and whisper-smooth poise.
 */
export const EV_SEDAN_SPEC: VehicleSpec = {
  id: 'ev_sedan',
  name: 'Volta E-Tourer',
  massKg: 1860,
  chassisHalfExtents: { x: 0.94, y: 0.4, z: 2.32 },
  centerOfMassOffsetY: -0.34, // Ultra-low battery pack center of gravity
  suspensionRestLength: 0.46,
  suspensionMaxCompression: 0.25,
  suspensionStiffness: 43000,
  suspensionBumpDamping: 4700,
  suspensionReboundDamping: 5700,
  antiRollStiffness: 17000,
  maxSteerAngleRad: 30 * DEG2RAD,
  highSpeedSteerFactor: 0.34,
  tireGripPeak: 1.22,
  tireLongitudinalStiffness: 10.2,
  tireLateralStiffness: 11.4,
  maxEngineTorqueNm: 620,
  idleRpm: 0,
  redlineRpm: 12000,
  gearRatios: [1.0], // Direct-drive single-speed EV reduction
  reverseRatio: 1.0,
  finalDrive: 9.2,
  maxBrakeTorqueNm: 4100,
  brakeFrontBias: 0.64,
  handbrakeTorqueNm: 4300,
  dragCoeffArea: 0.34,
  downforceCoeff: 0.55,
  bodyColor: 0x3b6ca8, // Arctic cobalt metallic
  accentColor: 0x111827,
  wheels: [
    { id: 'FL', x: 0.88, y: -0.1, z: 1.46, radius: 0.35, width: 0.26, isFront: true, isSteerable: true, isDriven: true, driveBias: 0.22 },
    { id: 'FR', x: -0.88, y: -0.1, z: 1.46, radius: 0.35, width: 0.26, isFront: true, isSteerable: true, isDriven: true, driveBias: 0.22 },
    { id: 'RL', x: 0.89, y: -0.1, z: -1.42, radius: 0.35, width: 0.28, isFront: false, isSteerable: false, isDriven: true, driveBias: 0.28 },
    { id: 'RR', x: -0.89, y: -0.1, z: -1.42, radius: 0.35, width: 0.28, isFront: false, isSteerable: false, isDriven: true, driveBias: 0.28 },
  ],
};
