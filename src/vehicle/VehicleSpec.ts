export interface WheelMountSpec {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  /** Attachment point relative to vehicle chassis origin (local +Z forward, +Y up, +X right). */
  x: number;
  y: number;
  z: number;
  radius: number;
  width: number;
  isFront: boolean;
  isSteerable: boolean;
  isDriven: boolean;
  driveBias: number; // fraction of drive torque
}

export interface VehicleSpec {
  id: string;
  name: string;
  massKg: number;
  /** Half-extents of chassis collision box (m). */
  chassisHalfExtents: { x: number; y: number; z: number };
  /** Lowered center of mass offset Y (negative improves stability against flipping). */
  centerOfMassOffsetY: number;
  /** Suspension parameters (Hooke + asymmetric bump/rebound damper). */
  suspensionRestLength: number;
  suspensionMaxCompression: number;
  suspensionStiffness: number; // N/m per wheel
  suspensionBumpDamping: number; // N*s/m
  suspensionReboundDamping: number; // N*s/m
  antiRollStiffness: number; // N/m per axle
  /** Steering & tire feel. */
  maxSteerAngleRad: number;
  highSpeedSteerFactor: number; // steer lock ratio at high speed
  tireGripPeak: number;
  tireLongitudinalStiffness: number;
  tireLateralStiffness: number;
  /** Powertrain. */
  maxEngineTorqueNm: number;
  idleRpm: number;
  redlineRpm: number;
  gearRatios: number[]; // index 0 = 1st gear
  reverseRatio: number;
  finalDrive: number;
  maxBrakeTorqueNm: number;
  brakeFrontBias: number;
  handbrakeTorqueNm: number;
  /** Aerodynamics. */
  dragCoeffArea: number; // 0.5 * rho * Cd * A combined constant factor
  downforceCoeff: number;
  /** Visual colors. */
  bodyColor: number;
  accentColor: number;
  wheels: WheelMountSpec[];
}
