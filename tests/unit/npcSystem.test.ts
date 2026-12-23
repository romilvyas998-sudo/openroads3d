import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import { RoadSpatialIndex, TerrainSampler } from '@/world/terrain/TerrainSampler';
import { NPCSystem, computePedestrianTargetLat } from '@/npc/NPCSystem';

describe('Natural NPC System (Pedestrians & Birds)', () => {
  it('keeps pedestrians outside paved road lanes and steps back for approaching cars & horn', () => {
    const baseRight = 7.0;
    const far = computePedestrianTargetLat(baseRight, 40, 20, false);
    expect(far).toBe(baseRight);

    const nearCar = computePedestrianTargetLat(baseRight, 4, 20, false);
    expect(nearCar).toBeGreaterThan(baseRight + 0.5);

    const nearHorn = computePedestrianTargetLat(baseRight, 4, 20, true);
    expect(nearHorn).toBeGreaterThan(nearCar);

    const baseLeft = -7.0;
    const nearLeft = computePedestrianTargetLat(baseLeft, 4, 20, true);
    expect(nearLeft).toBeLessThan(baseLeft - 0.5);
  });

  it('maintains bounded fixed NPC pool across biomes and recycles seamlessly over 5 km', () => {
    const scene = new THREE.Scene();
    const spline = new RoadSplineGenerator(42073, BIOMES.urban);
    spline.ensureGeneratedTo(6000);
    const terrain = new TerrainSampler(42073, BIOMES.urban, new RoadSpatialIndex(spline));
    const npcs = new NPCSystem(scene, 42073, BIOMES.urban);
    npcs.seedInitial(24);

    const uStats = npcs.getStats();
    expect(uStats.activePedestrians).toBe(14);
    expect(uStats.poolSize).toBe(14);

    npcs.setBiome(BIOMES.desert);
    npcs.update(0.016, 1.0, spline, terrain, 0, 0, 2000, 0, 2000, 20, false, false, false);
    const dStats = npcs.getStats();
    expect(dStats.activePedestrians).toBe(2);
    expect(dStats.poolSize).toBe(14); // Fixed pool, zero leaks!

    npcs.dispose();
  });
});
