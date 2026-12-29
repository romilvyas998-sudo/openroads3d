import type { VehicleId } from '@/vehicle/VehicleRegistry';

export type QualityTierId = 'auto' | 'ultra-low' | 'low' | 'medium' | 'high' | 'ultra';
export type ResolvedQualityTier = Exclude<QualityTierId, 'auto'>;
export type ShadowQualityId = 'preset' | 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type TextureQualityId = 'preset' | 'standard' | 'high';

export type BiomeId = 'alpine' | 'tropical' | 'coastal' | 'desert' | 'countryside' | 'urban';
export type WeatherId = 'clear' | 'overcast' | 'fog' | 'rain' | 'snow';
export type CameraMode = 'chase' | 'hood' | 'bumper' | 'cockpit' | 'orbit';
export type TouchSteerMode = 'buttons' | 'wheel' | 'gyro';
export type HandlingPresetId = 'comfort' | 'balanced' | 'sport' | 'drift';
export type GearboxMode = 'auto' | 'manual';
export type RendererPreference = 'webgl2' | 'webgpu-experimental';

export interface GameSettings {
  seed: number;
  biome: BiomeId;
  autoBiomeTransitions: boolean;
  trafficEnabled: boolean;
  vehicleId: VehicleId;
  weather: WeatherId;
  timeOfDay: number; // 0..24 hours
  cycleTime: boolean;
  timeScale: number; // game minutes per real second
  qualityTier: QualityTierId;
  rendererPreference: RendererPreference;
  batterySaver30Fps: boolean;
  dynamicResolution: boolean;
  resolutionScaleOverride: number; // 0 = use preset, otherwise 0.55..1.0
  shadowQuality: ShadowQualityId;
  drawDistanceOverride: number; // 0 = use preset, otherwise 800..3000
  textureQuality: TextureQualityId;
  fxClouds: boolean;
  fxWetReflections: boolean;
  fxPrecipitation: boolean;
  fxAO: boolean;
  fxHeadlightBeams: boolean;
  speedEffects: boolean; // Master toggle: motion blur, FOV widening, high-speed shake & headlight bloom
  gearboxMode: GearboxMode;
  handlingPreset: HandlingPresetId;
  absEnabled: boolean;
  tcEnabled: boolean;
  autodriveSpeedKmh: number;
  autodriveLaneOffset: number; // -1 (left) .. 1 (right)
  cameraMode: CameraMode;
  speedUnits: 'kmh' | 'mph';
  volume: number; // 0..1 master
  engineVolume: number; // 0..1
  ambienceVolume: number; // 0..1
  muted: boolean;
  touchSteerMode: TouchSteerMode;
  gyroSensitivity: number; // 0.5..2.5
  gyroNeutralGamma: number;
  steerSensitivity: number; // 0.5..1.8
  gamepadDeadzone: number; // 0.02..0.25
  showDebug: boolean;
  reducedMotion: boolean;
  totalOdometerKm: number;
  favoriteSeeds: Array<{ seed: number; biome: BiomeId; label: string }>;
}

export const DEFAULT_SETTINGS: GameSettings = {
  seed: 42073,
  biome: 'alpine',
  autoBiomeTransitions: true,
  trafficEnabled: true,
  vehicleId: 'gt_coupe',
  weather: 'clear',
  timeOfDay: 20.4, // Late-evening / night HDRI lighting default
  cycleTime: false,
  timeScale: 0.25,
  qualityTier: 'auto',
  rendererPreference: 'webgl2',
  batterySaver30Fps: false,
  dynamicResolution: true,
  resolutionScaleOverride: 0,
  shadowQuality: 'preset',
  drawDistanceOverride: 0,
  textureQuality: 'preset',
  fxClouds: true,
  fxWetReflections: true,
  fxPrecipitation: true,
  fxAO: true,
  fxHeadlightBeams: true,
  speedEffects: true,
  gearboxMode: 'auto',
  handlingPreset: 'balanced',
  absEnabled: true,
  tcEnabled: true,
  autodriveSpeedKmh: 85,
  autodriveLaneOffset: 0.35,
  cameraMode: 'chase',
  speedUnits: 'kmh',
  volume: 0.65,
  engineVolume: 0.85,
  ambienceVolume: 0.75,
  muted: false,
  touchSteerMode: 'buttons',
  gyroSensitivity: 1.25,
  gyroNeutralGamma: 0,
  steerSensitivity: 1.0,
  gamepadDeadzone: 0.08,
  showDebug: false,
  reducedMotion: false,
  totalOdometerKm: 0,
  favoriteSeeds: [
    { seed: 42073, biome: 'alpine', label: 'Glacial Pass' },
    { seed: 33107, biome: 'tropical', label: 'Emerald Canopy' },
    { seed: 19041, biome: 'coastal', label: 'Azure Cliffs' },
    { seed: 55208, biome: 'desert', label: 'Golden Dunes' },
    { seed: 77119, biome: 'countryside', label: 'Windmill Lane' },
    { seed: 88301, biome: 'urban', label: 'Neon Skyline' },
  ],
};

export interface VehicleTelemetry {
  speedMs: number;
  speedKmh: number;
  rpm: number;
  maxRpm: number;
  gear: number; // -1 = R, 0 = N, 1..6 = forward
  throttle: number;
  brake: number;
  steerAngle: number;
  absActive: boolean;
  tcActive: boolean;
  handbrakeActive: boolean;
  headlightsMode: 0 | 1 | 2;
  autodrive: boolean;
  surfaceName: string;
  tripMeters: number;
  headingDeg: number;
  elevationM: number;
  distanceAlongRoadM: number;
  worldX: number;
  worldZ: number;
  localX: number;
  localZ: number;
  groundedWheels: number;
  offRoad: boolean;
}

export interface PerfSnapshot {
  fps: number;
  frameMs: number;
  avgFrameMs: number;
  p95FrameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  activeChunks: number;
  activeColliders: number;
  disposedChunks: number;
  instancedMeshes: number;
  lodBreakdown: string;
  renderScale: number;
  resolvedTier: ResolvedQualityTier;
  backendName: string;
  originShifts: number;
  heapMb: number;
}

export interface GameEvents {
  settingsChanged: Partial<GameSettings>;
  telemetry: VehicleTelemetry;
  perf: PerfSnapshot;
  toast: { message: string; durationMs?: number };
  worldRebuilding: boolean;
  pausedChanged: boolean;
  contextLost: boolean;
}
