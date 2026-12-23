import { describe, expect, it } from 'vitest';
import { BIOME_LIST, BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { RoadSpatialIndex, TerrainSampler } from '@/world/terrain/TerrainSampler';

describe('Road Spine & Terrain Carving', () => {
  it('generates valid bounded endless road geometry for all 6 biomes', () => {
    for (const biome of BIOME_LIST) {
      const spline = new RoadSplineGenerator(42073, biome);
      spline.ensureGeneratedTo(12_000);
      expect(spline.getMaxS()).toBeGreaterThanOrEqual(12_000);

      for (let s = 0; s <= 12_000; s += 200) {
        const p = spline.sampleAtS(s);
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
        expect(Number.isFinite(p.z)).toBe(true);
        expect(Math.abs(p.curvature)).toBeLessThanOrEqual(biome.maxCurvature + 1e-4);
        expect(Math.abs(p.grade)).toBeLessThanOrEqual(biome.maxGrade + 1e-3);
        expect(Math.abs(p.bank)).toBeLessThanOrEqual(0.08);
      }
    }
  });

  it('produces identical world splines for identical seeds', () => {
    const a = new RoadSplineGenerator(99123, BIOMES.alpine);
    const b = new RoadSplineGenerator(99123, BIOMES.alpine);
    for (const s of [0, 250, 1000, 1550]) {
      const pa = a.sampleAtS(s);
      const pb = b.sampleAtS(s);
      expect(pa.x).toBe(pb.x);
      expect(pa.y).toBe(pb.y);
      expect(pa.z).toBe(pb.z);
    }
  });

  it('carves terrain cleanly under road centerline without clipping or floating', () => {
    const biome = BIOMES.alpine;
    const spline = new RoadSplineGenerator(42073, biome);
    spline.ensureGeneratedTo(3000);
    const index = new RoadSpatialIndex(spline);
    const terrain = new TerrainSampler(42073, biome, index);

    for (let s = 0; s <= 2500; s += 100) {
      const p = spline.sampleAtS(s);
      const q = terrain.sample(p.x, p.z);
      // Terrain bed sits ~0.09m below tarmac ribbon so road never z-fights or clips
      expect(Math.abs((p.y - 0.09) - q.height)).toBeLessThan(0.25);
    }
  });
});
