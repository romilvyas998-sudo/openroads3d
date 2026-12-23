import type { BiomeId, WeatherId } from '@/app/AppState';

export type AmbientSoundProfile =
  | 'alpine_wind'
  | 'tropical_jungle'
  | 'coastal_surf'
  | 'desert_breeze'
  | 'countryside_meadow'
  | 'urban_hum';

export type LandformMode =
  | 'alpine'
  | 'tropical'
  | 'coastal'
  | 'desert'
  | 'countryside'
  | 'urban';

export type LandmarkKind =
  | 'chalet'
  | 'jungle_arch'
  | 'lighthouse'
  | 'mesa_arch'
  | 'windmill'
  | 'skyscraper';

export interface BiomeConfig {
  id: BiomeId;
  name: string;
  description: string;
  landformMode: LandformMode;
  landmarkKind: LandmarkKind;
  ambientSound: AmbientSoundProfile;
  defaultTimeOfDay: number;
  defaultWeather: WeatherId;
  weatherPool: WeatherId[];
  // Terrain elevation parameters
  baseHeight: number;
  hillAmp: number;
  hillFreq: number;
  mountainAmp: number;
  mountainFreq: number;
  ridgeWeight: number;
  flatnessFactor: number;
  valleyDepth: number;
  // Road curvature & grade
  roadWidth: number;
  shoulderWidth: number;
  maxCurvature: number;
  maxGrade: number;
  // Color palette
  grassColor: number;
  meadowColor: number;
  rockColor: number;
  cliffColor: number;
  snowColor: number;
  shoulderColor: number;
  roadColor: number;
  laneLineColor: number;
  centerLineColor: number;
  fogColorDay: number;
  waterEnabled: boolean;
  waterLevel: number;
  waterColor: number;
  waterDeepColor: number;
  // Atmosphere
  turbidity: number;
  skyZenithDay: number;
  skyHorizonDay: number;
  sunWarmth: number; // 0 = neutral crisp, 1 = golden warm
  fogDensityScale: number;
  snowLine: number;
  rockSlopeStart: number;
  // Foliage style & colors
  treeStyle: 'pine' | 'palm' | 'broadleaf' | 'desert' | 'cypress' | 'street';
  treeDensity: number;
  rockDensity: number;
  bushDensity: number;
  grassDensity: number;
  landmarkDensity: number;
  treePrimaryColor: number;
  treeSecondaryColor: number;
  bushColor: number;
  grassBladeColor: number;
  trunkColor: number;
  // Surface grip & road furniture
  roadGrip: number;
  offRoadGrip: number;
  hasGuardrails: boolean;
  hasStreetlights: boolean;
}

export const BIOMES: Record<BiomeId, BiomeConfig> = {
  alpine: {
    id: 'alpine',
    name: 'Alpine Mountains',
    description: 'Glacial peaks, tight mountain switchbacks, evergreen pines, and crisp high-altitude air.',
    landformMode: 'alpine',
    landmarkKind: 'chalet',
    ambientSound: 'alpine_wind',
    defaultTimeOfDay: 15.2,
    defaultWeather: 'clear',
    weatherPool: ['clear', 'overcast', 'fog', 'snow'],
    baseHeight: 16,
    hillAmp: 24,
    hillFreq: 0.0022,
    mountainAmp: 148,
    mountainFreq: 0.00095,
    ridgeWeight: 0.78,
    flatnessFactor: 0.28,
    valleyDepth: 22,
    roadWidth: 8.6,
    shoulderWidth: 2.2,
    maxCurvature: 0.0125,
    maxGrade: 0.078,
    grassColor: 0x3b6132,
    meadowColor: 0x5c7d3e,
    rockColor: 0x6b6a68,
    cliffColor: 0x4f4e4c,
    snowColor: 0xeef3f8,
    shoulderColor: 0x7c7468,
    roadColor: 0x2f3338,
    laneLineColor: 0xe6e8eb,
    centerLineColor: 0xe5b13a,
    fogColorDay: 0xbed6eb,
    waterEnabled: true,
    waterLevel: -8,
    waterColor: 0x2b718a,
    waterDeepColor: 0x0f3247,
    turbidity: 1.9,
    skyZenithDay: 0x2364b8,
    skyHorizonDay: 0xc4dbef,
    sunWarmth: 0.12,
    fogDensityScale: 1.0,
    snowLine: 98,
    rockSlopeStart: 0.56,
    treeStyle: 'pine',
    treeDensity: 0.88,
    rockDensity: 0.62,
    bushDensity: 0.66,
    grassDensity: 0.9,
    landmarkDensity: 0.55,
    treePrimaryColor: 0x244229,
    treeSecondaryColor: 0x345931,
    bushColor: 0x38572d,
    grassBladeColor: 0x527538,
    trunkColor: 0x4a382b,
    roadGrip: 0.96,
    offRoadGrip: 0.64,
    hasGuardrails: true,
    hasStreetlights: false,
  },
  tropical: {
    id: 'tropical',
    name: 'Tropical Forest',
    description: 'Dense emerald rainforest canopies, towering palms, misty ravines, and humid sunbeams.',
    landformMode: 'tropical',
    landmarkKind: 'jungle_arch',
    ambientSound: 'tropical_jungle',
    defaultTimeOfDay: 11.4,
    defaultWeather: 'rain',
    weatherPool: ['clear', 'overcast', 'fog', 'rain'],
    baseHeight: 10,
    hillAmp: 22,
    hillFreq: 0.0029,
    mountainAmp: 76,
    mountainFreq: 0.0014,
    ridgeWeight: 0.58,
    flatnessFactor: 0.25,
    valleyDepth: 16,
    roadWidth: 8.2,
    shoulderWidth: 1.8,
    maxCurvature: 0.0135,
    maxGrade: 0.072,
    grassColor: 0x295927,
    meadowColor: 0x3d7330,
    rockColor: 0x585c51,
    cliffColor: 0x40473c,
    snowColor: 0x597d4a,
    shoulderColor: 0x6b5a42,
    roadColor: 0x2a2f32,
    laneLineColor: 0xe3e8e2,
    centerLineColor: 0xe2b838,
    fogColorDay: 0xb2d4c8,
    waterEnabled: true,
    waterLevel: -2,
    waterColor: 0x1d7c75,
    waterDeepColor: 0x0b3d3b,
    turbidity: 3.1,
    skyZenithDay: 0x237ca8,
    skyHorizonDay: 0xb7dacb,
    sunWarmth: 0.35,
    fogDensityScale: 1.48,
    snowLine: 450,
    rockSlopeStart: 0.52,
    treeStyle: 'palm',
    treeDensity: 1.35,
    rockDensity: 0.45,
    bushDensity: 1.25,
    grassDensity: 1.25,
    landmarkDensity: 0.42,
    treePrimaryColor: 0x22612b,
    treeSecondaryColor: 0x428735,
    bushColor: 0x2d6e2e,
    grassBladeColor: 0x3f8434,
    trunkColor: 0x594230,
    roadGrip: 0.92,
    offRoadGrip: 0.58,
    hasGuardrails: false,
    hasStreetlights: false,
  },
  coastal: {
    id: 'coastal',
    name: 'Coastal Highway',
    description: 'Sweeping ocean cliffs, sandy golden beaches, turquoise surf, and distant lighthouses.',
    landformMode: 'coastal',
    landmarkKind: 'lighthouse',
    ambientSound: 'coastal_surf',
    defaultTimeOfDay: 16.8,
    defaultWeather: 'clear',
    weatherPool: ['clear', 'overcast', 'fog'],
    baseHeight: 14,
    hillAmp: 18,
    hillFreq: 0.0026,
    mountainAmp: 60,
    mountainFreq: 0.0012,
    ridgeWeight: 0.36,
    flatnessFactor: 0.45,
    valleyDepth: 8,
    roadWidth: 8.6,
    shoulderWidth: 2.2,
    maxCurvature: 0.0115,
    maxGrade: 0.058,
    grassColor: 0x627c42,
    meadowColor: 0xcbb688, // Warm beach sand transition
    rockColor: 0x9b8c76,
    cliffColor: 0x7b6b56,
    snowColor: 0xdfd6c5,
    shoulderColor: 0xc6b083,
    roadColor: 0x34383d,
    laneLineColor: 0xf4f5f7,
    centerLineColor: 0xf0be44,
    fogColorDay: 0xc1e2f0,
    waterEnabled: true,
    waterLevel: -2.0,
    waterColor: 0x1890ad,
    waterDeepColor: 0x0a3d5a,
    turbidity: 2.3,
    skyZenithDay: 0x186cc9,
    skyHorizonDay: 0xc4e7f5,
    sunWarmth: 0.28,
    fogDensityScale: 0.92,
    snowLine: 280,
    rockSlopeStart: 0.5,
    treeStyle: 'palm',
    treeDensity: 0.6,
    rockDensity: 0.68,
    bushDensity: 0.78,
    grassDensity: 0.75,
    landmarkDensity: 0.48,
    treePrimaryColor: 0x376632,
    treeSecondaryColor: 0x56823c,
    bushColor: 0x55703b,
    grassBladeColor: 0x7b8a47,
    trunkColor: 0x614a37,
    roadGrip: 1.0,
    offRoadGrip: 0.6,
    hasGuardrails: true,
    hasStreetlights: false,
  },
  desert: {
    id: 'desert',
    name: 'Desert Dunes',
    description: 'Endless open highway across golden wind-sculpted dunes, red mesas, and sunlit sandstone arches.',
    landformMode: 'desert',
    landmarkKind: 'mesa_arch',
    ambientSound: 'desert_breeze',
    defaultTimeOfDay: 17.5,
    defaultWeather: 'clear',
    weatherPool: ['clear', 'overcast', 'fog'],
    baseHeight: 8,
    hillAmp: 20,
    hillFreq: 0.0024,
    mountainAmp: 98,
    mountainFreq: 0.001,
    ridgeWeight: 0.82,
    flatnessFactor: 0.55,
    valleyDepth: 10,
    roadWidth: 9.4,
    shoulderWidth: 3.0,
    maxCurvature: 0.0065,
    maxGrade: 0.048,
    grassColor: 0xc89967,
    meadowColor: 0xd9b07e,
    rockColor: 0xa45838,
    cliffColor: 0x803f27,
    snowColor: 0xe0ba8d,
    shoulderColor: 0xb98556,
    roadColor: 0x343130,
    laneLineColor: 0xf0e8d8,
    centerLineColor: 0xf2aa2e,
    fogColorDay: 0xebd0ad,
    waterEnabled: false,
    waterLevel: -999,
    waterColor: 0x426872,
    waterDeepColor: 0x203b42,
    turbidity: 3.6,
    skyZenithDay: 0x2a69b8,
    skyHorizonDay: 0xedcea6,
    sunWarmth: 0.72,
    fogDensityScale: 1.05,
    snowLine: 450,
    rockSlopeStart: 0.42,
    treeStyle: 'desert',
    treeDensity: 0.34,
    rockDensity: 0.92,
    bushDensity: 0.42,
    grassDensity: 0.25,
    landmarkDensity: 0.52,
    treePrimaryColor: 0x5c703b,
    treeSecondaryColor: 0x76894e,
    bushColor: 0x7c7443,
    grassBladeColor: 0xc29e63,
    trunkColor: 0x624c38,
    roadGrip: 1.02,
    offRoadGrip: 0.66,
    hasGuardrails: false,
    hasStreetlights: false,
  },
  countryside: {
    id: 'countryside',
    name: 'European Countryside',
    description: 'Rolling golden hills, cypress lanes, pastoral stone windmills, and warm sunlit meadows.',
    landformMode: 'countryside',
    landmarkKind: 'windmill',
    ambientSound: 'countryside_meadow',
    defaultTimeOfDay: 14.5,
    defaultWeather: 'clear',
    weatherPool: ['clear', 'overcast', 'fog', 'rain'],
    baseHeight: 10,
    hillAmp: 22,
    hillFreq: 0.0021,
    mountainAmp: 36,
    mountainFreq: 0.0009,
    ridgeWeight: 0.28,
    flatnessFactor: 0.48,
    valleyDepth: 11,
    roadWidth: 8.2,
    shoulderWidth: 2.0,
    maxCurvature: 0.01,
    maxGrade: 0.056,
    grassColor: 0x4f7836,
    meadowColor: 0x9fa043, // Sunlit wheat & meadow patchwork
    rockColor: 0x7b756a,
    cliffColor: 0x625c53,
    snowColor: 0xd8d3c8,
    shoulderColor: 0x938268,
    roadColor: 0x313438,
    laneLineColor: 0xebebea,
    centerLineColor: 0xe6d496,
    fogColorDay: 0xd3e0d8,
    waterEnabled: true,
    waterLevel: -9,
    waterColor: 0x3b7685,
    waterDeepColor: 0x1a3e4c,
    turbidity: 2.5,
    skyZenithDay: 0x3370b5,
    skyHorizonDay: 0xd8e3db,
    sunWarmth: 0.42,
    fogDensityScale: 0.95,
    snowLine: 260,
    rockSlopeStart: 0.62,
    treeStyle: 'cypress',
    treeDensity: 0.72,
    rockDensity: 0.35,
    bushDensity: 0.85,
    grassDensity: 1.15,
    landmarkDensity: 0.58,
    treePrimaryColor: 0x2f5a2e,
    treeSecondaryColor: 0x5c7d36,
    bushColor: 0x4b6e32,
    grassBladeColor: 0x6f8c3d,
    trunkColor: 0x543e2d,
    roadGrip: 0.99,
    offRoadGrip: 0.68,
    hasGuardrails: false,
    hasStreetlights: false,
  },
  urban: {
    id: 'urban',
    name: 'Modern Urban',
    description: 'Wide multi-lane boulevards flanked by glass skyscrapers, streetlamps, and trimmed city trees.',
    landformMode: 'urban',
    landmarkKind: 'skyscraper',
    ambientSound: 'urban_hum',
    defaultTimeOfDay: 19.2, // Dramatic twilight city glow!
    defaultWeather: 'clear',
    weatherPool: ['clear', 'overcast', 'fog', 'rain'],
    baseHeight: 4,
    hillAmp: 2.5,
    hillFreq: 0.0014,
    mountainAmp: 12,
    mountainFreq: 0.0008,
    ridgeWeight: 0.12,
    flatnessFactor: 0.92,
    valleyDepth: 2,
    roadWidth: 10.6,
    shoulderWidth: 2.6,
    maxCurvature: 0.0052,
    maxGrade: 0.025,
    grassColor: 0x465249,
    meadowColor: 0x5a6168, // Urban concrete plaza tone
    rockColor: 0x626973,
    cliffColor: 0x484e57,
    snowColor: 0xd0d8e0,
    shoulderColor: 0x6c737c,
    roadColor: 0x262a30,
    laneLineColor: 0xf4f6f8,
    centerLineColor: 0xf5b738,
    fogColorDay: 0xbac7d6,
    waterEnabled: false,
    waterLevel: -999,
    waterColor: 0x38586e,
    waterDeepColor: 0x182b3a,
    turbidity: 2.9,
    skyZenithDay: 0x325e94,
    skyHorizonDay: 0xc2cfdd,
    sunWarmth: 0.3,
    fogDensityScale: 1.15,
    snowLine: 450,
    rockSlopeStart: 0.65,
    treeStyle: 'street',
    treeDensity: 0.42,
    rockDensity: 0.12,
    bushDensity: 0.38,
    grassDensity: 0.25,
    landmarkDensity: 1.35,
    treePrimaryColor: 0x375f39,
    treeSecondaryColor: 0x4f7848,
    bushColor: 0x3e5e3d,
    grassBladeColor: 0x4f6d43,
    trunkColor: 0x4a4038,
    roadGrip: 1.04,
    offRoadGrip: 0.78,
    hasGuardrails: true,
    hasStreetlights: true,
  },
};

export const BIOME_LIST: BiomeConfig[] = [
  BIOMES.alpine,
  BIOMES.tropical,
  BIOMES.coastal,
  BIOMES.desert,
  BIOMES.countryside,
  BIOMES.urban,
];
