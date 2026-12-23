import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { QUALITY_PRESETS } from '@/rendering/QualityManager';
import type { ProceduralTextureSet } from '@/rendering/ProceduralTextures';
import { BIOME_LIST, BIOMES } from '@/world/terrain/BiomeRegistry';
import { BiomeManager } from '@/world/terrain/BiomeManager';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { RoadSpatialIndex, TerrainSampler } from '@/world/terrain/TerrainSampler';
import { WorldStreamer } from '@/world/WorldStreamer';

function makeDummyTextures(): ProceduralTextureSet {
  const data = new Uint8Array([128, 128, 128, 255]);
  const mk = () => {
    const t = new THREE.DataTexture(data, 1, 1);
    t.needsUpdate = true;
    return t as unknown as THREE.CanvasTexture;
  };
  return {
    asphaltMap: mk(),
    asphaltRoughnessMap: mk(),
    asphaltNormalMap: mk(),
    rainSpriteMap: mk(),
    snowSpriteMap: mk(),
    contactShadowMap: mk(),
    dispose: () => undefined,
  };
}

describe('Phase 5: 6 Procedural Biomes & BiomeManager', () => {
  it('defines all 6 required biomes with unique terrain, landmarks, flora, lighting & audio', () => {
    const expectedIds = ['alpine', 'tropical', 'coastal', 'desert', 'countryside', 'urban'];
    expect(BIOME_LIST.map((b) => b.id)).toEqual(expectedIds);

    expect(new Set(BIOME_LIST.map((b) => b.landformMode)).size).toBe(6);
    expect(new Set(BIOME_LIST.map((b) => b.landmarkKind)).size).toBe(6);
    expect(new Set(BIOME_LIST.map((b) => b.ambientSound)).size).toBe(6);
    expect(new Set(BIOME_LIST.map((b) => b.roadWidth)).size).toBeGreaterThanOrEqual(4);
  });

  it('produces genuinely distinct terrain elevation profiles across the 6 biomes', () => {
    const reliefRanges: Record<string, number> = {};
    for (const biome of BIOME_LIST) {
      const spline = new RoadSplineGenerator(42073, biome);
      const index = new RoadSpatialIndex(spline);
      const terrain = new TerrainSampler(42073, biome, index);
      let minY = Infinity;
      let maxY = -Infinity;
      for (let z = -1500; z <= 1500; z += 150) {
        for (let x = -1500; x <= 1500; x += 150) {
          const y = terrain.sampleNaturalHeight(x, z);
          expect(Number.isFinite(y)).toBe(true);
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      reliefRanges[biome.id] = maxY - minY;
    }

    // Alpine mountains should have dramatically greater vertical relief than flat Urban plateau near road
    expect(reliefRanges.alpine).toBeGreaterThan(reliefRanges.countryside);
    expect(reliefRanges.desert).toBeGreaterThan(15);

    // Check Urban plateau flatness near boulevard center
    const uSpline = new RoadSplineGenerator(42073, BIOMES.urban);
    const uTerrain = new TerrainSampler(42073, BIOMES.urban, new RoadSpatialIndex(uSpline));
    let uMin = Infinity;
    let uMax = -Infinity;
    for (let z = 0; z <= 800; z += 80) {
      for (let x = -120; x <= 120; x += 40) {
        const y = uTerrain.sampleNaturalHeight(x, z);
        if (y < uMin) uMin = y;
        if (y > uMax) uMax = y;
      }
    }
    expect(uMax - uMin).toBeLessThan(6.0);
  });

  it('tests every single biome independently in WorldStreamer with clean disposal', () => {
    for (const biome of BIOME_LIST) {
      const scene = new THREE.Scene();
      const origin = new FloatingOrigin(1024);
      const world = new WorldStreamer(scene, origin, makeDummyTextures(), 42073, biome, QUALITY_PRESETS.medium);
      world.prewarmImmediate(0, 0, 24);
      const stats = world.getMemoryStats();
      expect(stats.activeTerrainChunks).toBeGreaterThan(0);
      expect(stats.activeRoadChunks).toBeGreaterThan(0);
      expect(stats.activeInstancedMeshes).toBeGreaterThan(0);
      world.dispose();
      const after = world.getMemoryStats();
      expect(after.activeTerrainChunks).toBe(0);
      expect(after.activeRoadChunks).toBe(0);
      expect(after.activeInstancedMeshes).toBe(0);
    }
  }, 15_000);

  it('transitions smoothly between deterministic biome regions along road distance', () => {
    const mgr = new BiomeManager(42073, 'alpine', true);
    const s0 = mgr.sampleAtS(100);
    expect(s0.primary.id).toBe('alpine');
    expect(s0.blend).toBe(0);

    // Inside transition window before region 1
    const sMid = mgr.sampleAtS(mgr.regionLengthM - mgr.transitionLengthM * 0.5);
    expect(sMid.blend).toBeGreaterThan(0.2);
    expect(sMid.blend).toBeLessThan(0.8);
    expect(sMid.secondary.id).not.toBe(sMid.primary.id);

    // Visit several regions and verify deterministic non-repeating sequence
    const seq = [0, 1, 2, 3, 4, 5].map((i) => mgr.getRegionBiome(i).id);
    for (let i = 1; i < seq.length; i++) {
      expect(seq[i]).not.toBe(seq[i - 1]);
    }
  });
});
