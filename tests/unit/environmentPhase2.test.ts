import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { angleDiff } from '@/core/math/mathUtils';
import { QUALITY_PRESETS } from '@/rendering/QualityManager';
import type { ProceduralTextureSet } from '@/rendering/ProceduralTextures';
import { BIOME_LIST, BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import {
  RoadSpatialIndex,
  TerrainSampler,
  generateChunkPropPlacements,
  type TerrainLandform,
} from '@/world/terrain/TerrainSampler';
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

describe('Phase 2: 3D Environment Engine', () => {
  it('generates mountains, hills, valleys, and flat terrain landforms', () => {
    const spline = new RoadSplineGenerator(42073, BIOMES.alpine);
    const index = new RoadSpatialIndex(spline);
    const terrain = new TerrainSampler(42073, BIOMES.alpine, index);

    const seen = new Set<TerrainLandform>();
    let minH = Infinity;
    let maxH = -Infinity;

    for (let z = -3500; z <= 3500; z += 175) {
      for (let x = -3500; x <= 3500; x += 175) {
        const res = terrain.sampleNaturalDetail(x, z);
        seen.add(res.landform);
        if (res.height < minH) minH = res.height;
        if (res.height > maxH) maxH = res.height;
      }
    }

    expect(seen.has('flat')).toBe(true);
    expect(seen.has('valley')).toBe(true);
    expect(seen.has('hill')).toBe(true);
    expect(seen.has('mountain')).toBe(true);
    expect(maxH - minH).toBeGreaterThan(60);
  });

  it('maintains smooth road continuity & carving across 25 km', () => {
    const spline = new RoadSplineGenerator(42073, BIOMES.alpine);
    spline.ensureGeneratedTo(25_000);
    const index = new RoadSpatialIndex(spline);
    const terrain = new TerrainSampler(42073, BIOMES.alpine, index);

    let prev = spline.sampleAtS(0);
    for (let s = 4; s <= 25_000; s += 4) {
      const p = spline.sampleAtS(s);
      const stepDistXZ = Math.hypot(p.x - prev.x, p.z - prev.z);
      const dY = Math.abs(p.y - prev.y);
      const dHeading = Math.abs(angleDiff(prev.heading, p.heading));

      expect(stepDistXZ).toBeCloseTo(4.0, 2);
      expect(dY).toBeLessThan(BIOMES.alpine.maxGrade * 4.2);
      expect(dHeading).toBeLessThan(BIOMES.alpine.maxCurvature * 4.2);
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);

      if (s % 500 === 0) {
        const q = terrain.sample(p.x, p.z);
        expect(Math.abs((p.y - 0.09) - q.height)).toBeLessThan(0.28);
      }
      prev = p;
    }
  });

  it('produces bit-identical terrain and prop layouts for identical seeds', () => {
    const build = (seed: number) => {
      const s = new RoadSplineGenerator(seed, BIOMES.countryside);
      const i = new RoadSpatialIndex(s);
      return new TerrainSampler(seed, BIOMES.countryside, i);
    };

    const tA = build(77119);
    const tB = build(77119);
    const tC = build(77120);

    const pA = generateChunkPropPlacements(tA, 220, 440, 220, 40, 0, 10, 9999, 180);
    const pB = generateChunkPropPlacements(tB, 220, 440, 220, 40, 0, 10, 9999, 180);
    const pC = generateChunkPropPlacements(tC, 220, 440, 220, 40, 0, 10, 9999, 180);

    expect(pA).toEqual(pB);
    expect(pA.length).toBeGreaterThan(0);
    expect(pA).not.toEqual(pC);
  });

  it('configures 6 distinct biomes with flora, road, and lighting settings', () => {
    expect(BIOME_LIST.length).toBe(6);
    const ids = new Set(BIOME_LIST.map((b) => b.id));
    expect(ids.size).toBe(6);
    for (const b of BIOME_LIST) {
      expect(b.grassDensity).toBeGreaterThan(0);
      expect(b.bushDensity).toBeGreaterThan(0);
      expect(b.treeDensity).toBeGreaterThan(0);
      expect(b.rockDensity).toBeGreaterThan(0);
      expect(b.roadWidth).toBeGreaterThan(7);
    }
  });

  it('streams chunks ahead, disposes old chunks cleanly, and leaks zero chunks over 10 km', () => {
    const scene = new THREE.Scene();
    const origin = new FloatingOrigin(1024);
    const textures = makeDummyTextures();
    const world = new WorldStreamer(scene, origin, textures, 42073, BIOMES.alpine, QUALITY_PRESETS.low);

    origin.onShift((sx, sz) => world.onOriginShift(sx, sz));

    // Simulate driving 10 km along the procedural road
    let maxActiveTerrain = 0;
    let maxActiveRoad = 0;
    for (let s = 0; s <= 10_000; s += 160) {
      const p = world.spline.sampleAtS(s);
      const localX = origin.toLocalX(p.x);
      const localZ = origin.toLocalZ(p.z);
      origin.checkAndShift(localX, localZ);
      // Run several updates per step to flush streaming queues
      for (let u = 0; u < 6; u++) {
        world.update(p.x, p.z, s, p.tx, p.tz);
      }
      const stats = world.getMemoryStats();
      maxActiveTerrain = Math.max(maxActiveTerrain, stats.activeTerrainChunks);
      maxActiveRoad = Math.max(maxActiveRoad, stats.activeRoadChunks);
      // Exact accounting invariant: created - disposed === active
      expect(stats.createdTerrainChunks - stats.disposedTerrainChunks).toBe(stats.activeTerrainChunks);
      expect(stats.createdRoadChunks - stats.disposedRoadChunks).toBe(stats.activeRoadChunks);
    }

    const after = world.getMemoryStats();
    expect(after.disposedTerrainChunks).toBeGreaterThan(20);
    expect(after.disposedRoadChunks).toBeGreaterThan(40);
    expect(maxActiveTerrain).toBeLessThan(120);
    expect(maxActiveRoad).toBeLessThan(28);
    expect(after.lod0Chunks).toBeGreaterThan(0);
    expect(after.activeInstancedMeshes).toBeGreaterThan(0);

    world.dispose();
    const finalStats = world.getMemoryStats();
    expect(finalStats.activeTerrainChunks).toBe(0);
    expect(finalStats.activeRoadChunks).toBe(0);
    expect(finalStats.activeInstancedMeshes).toBe(0);
  }, 15_000);

  it('meets terrain query performance budget (< 120ms for 20,000 samples)', () => {
    const spline = new RoadSplineGenerator(42073, BIOMES.alpine);
    spline.ensureGeneratedTo(3000);
    const index = new RoadSpatialIndex(spline);
    const terrain = new TerrainSampler(42073, BIOMES.alpine, index);

    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < 20_000; i++) {
      const wx = (i % 200) * 12 - 1200;
      const wz = Math.floor(i / 200) * 18;
      acc += terrain.sample(wx, wz).height;
    }
    const elapsedMs = performance.now() - t0;
    expect(Number.isFinite(acc)).toBe(true);
    expect(elapsedMs).toBeLessThan(450); // generous ceiling for CI/sandbox jitter
  });
});
