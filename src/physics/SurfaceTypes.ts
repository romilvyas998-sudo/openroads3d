export type SurfaceId = 'asphalt' | 'wet_asphalt' | 'gravel' | 'grass' | 'snow' | 'rock';

export interface SurfaceProperties {
  id: SurfaceId;
  name: string;
  grip: number;
  rollingResistance: number;
  bumpiness: number;
  tireSoundLevel: number;
  gravelNoiseLevel: number;
}

export const SURFACES: Record<SurfaceId, SurfaceProperties> = {
  asphalt: {
    id: 'asphalt',
    name: 'Asphalt',
    grip: 1.0,
    rollingResistance: 0.015,
    bumpiness: 0.0,
    tireSoundLevel: 0.65,
    gravelNoiseLevel: 0.05,
  },
  wet_asphalt: {
    id: 'wet_asphalt',
    name: 'Wet Asphalt',
    grip: 0.78,
    rollingResistance: 0.019,
    bumpiness: 0.0,
    tireSoundLevel: 0.85,
    gravelNoiseLevel: 0.12,
  },
  gravel: {
    id: 'gravel',
    name: 'Gravel Shoulder',
    grip: 0.68,
    rollingResistance: 0.038,
    bumpiness: 0.03,
    tireSoundLevel: 0.35,
    gravelNoiseLevel: 0.9,
  },
  grass: {
    id: 'grass',
    name: 'Grass / Dirt',
    grip: 0.56,
    rollingResistance: 0.062,
    bumpiness: 0.05,
    tireSoundLevel: 0.25,
    gravelNoiseLevel: 0.65,
  },
  snow: {
    id: 'snow',
    name: 'Snow',
    grip: 0.48,
    rollingResistance: 0.055,
    bumpiness: 0.035,
    tireSoundLevel: 0.2,
    gravelNoiseLevel: 0.5,
  },
  rock: {
    id: 'rock',
    name: 'Rock',
    grip: 0.75,
    rollingResistance: 0.032,
    bumpiness: 0.04,
    tireSoundLevel: 0.5,
    gravelNoiseLevel: 0.45,
  },
};
