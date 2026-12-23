import type { BiomeId } from '@/app/AppState';
import { smoothstep } from '@/core/math/mathUtils';
import { hashInt } from '@/core/noise/SeededRandom';
import { BIOME_LIST, BIOMES, type BiomeConfig } from './BiomeRegistry';

export interface BiomeBlendSample {
  primary: BiomeConfig;
  secondary: BiomeConfig;
  /** 0 = pure primary, 1 = pure secondary. */
  blend: number;
  regionIndex: number;
  regionStartS: number;
}

/**
 * Manages the 6 procedural biomes and computes smooth regional transitions
 * along endless road distance s when "Endless Journey" auto-transition is enabled.
 */
export class BiomeManager {
  public readonly seed: number;
  public selectedBiomeId: BiomeId;
  public autoTransition: boolean;
  public readonly regionLengthM = 1800;
  public readonly transitionLengthM = 420;

  constructor(seed: number, initialBiome: BiomeId, autoTransition = false) {
    this.seed = seed >>> 0;
    this.selectedBiomeId = initialBiome;
    this.autoTransition = autoTransition;
  }

  public selectBiome(id: BiomeId): BiomeConfig {
    this.selectedBiomeId = id;
    return BIOMES[id];
  }

  public getBiomeById(id: BiomeId): BiomeConfig {
    return BIOMES[id];
  }

  /** Deterministic non-repeating biome sequence for endless journeys. */
  public getRegionBiome(regionIndex: number): BiomeConfig {
    if (!this.autoTransition || regionIndex <= 0) {
      return BIOMES[this.selectedBiomeId];
    }
    const order = this.getSequenceIndex(regionIndex);
    return BIOME_LIST[order];
  }

  private getSequenceIndex(regionIndex: number): number {
    const startIdx = BIOME_LIST.findIndex((b) => b.id === this.selectedBiomeId);
    if (regionIndex === 0) return Math.max(0, startIdx);
    // Deterministic shuffled permutation seeded by world seed so player visits all 6 biomes smoothly
    const prev = this.getSequenceIndex(regionIndex - 1);
    const step = 1 + (hashInt(regionIndex, 17, this.seed) % (BIOME_LIST.length - 1));
    return (prev + step) % BIOME_LIST.length;
  }

  /**
   * Evaluates smooth transition state at arbitrary road arc length s >= 0.
   * Transitions smoothly over the last `transitionLengthM` meters of each region.
   */
  public sampleAtS(s: number): BiomeBlendSample {
    const clampedS = Math.max(0, s);
    if (!this.autoTransition) {
      const b = BIOMES[this.selectedBiomeId];
      return { primary: b, secondary: b, blend: 0, regionIndex: 0, regionStartS: 0 };
    }

    const regionIndex = Math.floor(clampedS / this.regionLengthM);
    const regionStartS = regionIndex * this.regionLengthM;
    const localS = clampedS - regionStartS;

    const primary = this.getRegionBiome(regionIndex);
    const next = this.getRegionBiome(regionIndex + 1);

    const transStart = this.regionLengthM - this.transitionLengthM;
    if (localS <= transStart) {
      return { primary, secondary: next, blend: 0, regionIndex, regionStartS };
    }

    const t = smoothstep(transStart, this.regionLengthM, localS);
    return { primary, secondary: next, blend: t, regionIndex, regionStartS };
  }

  /** Helper returning the dominant biome at s (for discrete landmark/sound cues). */
  public getDominantAtS(s: number): BiomeConfig {
    const sample = this.sampleAtS(s);
    return sample.blend >= 0.5 ? sample.secondary : sample.primary;
  }

  public getAllBiomes(): BiomeConfig[] {
    return BIOME_LIST;
  }
}
