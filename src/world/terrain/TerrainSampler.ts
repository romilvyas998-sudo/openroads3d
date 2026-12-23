import { clamp, lerp, smoothstep } from '@/core/math/mathUtils';
import { fbm2D, hash2D, ridged2D } from '@/core/noise/SeededRandom';
import type { BiomeConfig } from './BiomeRegistry';
import type { RoadSample, RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';

export type TerrainLandform = 'flat' | 'valley' | 'hill' | 'mountain';

export interface TerrainQueryResult {
  height: number;
  roadDist: number;
  lateralOffset: number;
  roadY: number;
  roadBlend: number;
  landform: TerrainLandform;
}

/**
 * Spatial cell cache of road sample indices for O(1) distance-to-road queries.
 */
export class RoadSpatialIndex {
  private readonly cellSize: number;
  private readonly cells = new Map<string, number[]>();
  private readonly spline: RoadSplineGenerator;
  private indexedUpTo = 0;

  constructor(spline: RoadSplineGenerator, cellSize = 48) {
    this.spline = spline;
    this.cellSize = cellSize;
    this.sync();
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public sync(): void {
    const total = this.spline.getSampleCount();
    while (this.indexedUpTo < total) {
      const s = this.spline.getSampleAtIndex(this.indexedUpTo);
      const cx = Math.floor(s.x / this.cellSize);
      const cz = Math.floor(s.z / this.cellSize);
      const k = this.key(cx, cz);
      let list = this.cells.get(k);
      if (!list) {
        list = [];
        this.cells.set(k, list);
      }
      list.push(this.indexedUpTo);
      this.indexedUpTo++;
    }
  }

  public queryNearest(
    wx: number,
    wz: number,
  ): {
    sample: RoadSample;
    distance: number;
    lateralOffset: number;
    surfaceY: number;
  } | null {
    const cx = Math.floor(wx / this.cellSize);
    const cz = Math.floor(wz / this.cellSize);

    let bestIdx = -1;
    let bestDistSq = Infinity;

    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const list = this.cells.get(this.key(cx + dx, cz + dz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          const p = this.spline.getSampleAtIndex(idx);
          const ox = wx - p.x;
          const oz = wz - p.z;
          const dSq = ox * ox + oz * oz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = idx;
          }
        }
      }
    }

    if (bestIdx === -1) return null;

    const maxIdx = this.spline.getSampleCount() - 1;
    const p0 = this.spline.getSampleAtIndex(Math.max(0, bestIdx - 1));
    const p1 = this.spline.getSampleAtIndex(bestIdx);
    const p2 = this.spline.getSampleAtIndex(Math.min(maxIdx, bestIdx + 1));

    let bestS = p1.s;
    const refine = (a: RoadSample, b: RoadSample) => {
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 1e-6) return;
      const t = clamp(((wx - a.x) * abx + (wz - a.z) * abz) / lenSq, 0, 1);
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dSq = (wx - px) * (wx - px) + (wz - pz) * (wz - pz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestS = lerp(a.s, b.s, t);
      }
    };
    refine(p0, p1);
    refine(p1, p2);

    const sample = this.spline.sampleAtS(bestS);
    const rx = wx - sample.x;
    const rz = wz - sample.z;
    const lateralOffset = rx * sample.rx + rz * sample.rz;
    const halfTotal = sample.width * 0.5 + sample.shoulderWidth;
    const clampedLat = clamp(lateralOffset, -halfTotal, halfTotal);
    const surfaceY = sample.y + clampedLat * Math.tan(sample.bank);

    return {
      sample,
      distance: Math.sqrt(bestDistSq),
      lateralOffset,
      surfaceY,
    };
  }
}

/**
 * Deterministic multi-biome terrain sampler producing genuinely different terrain shapes:
 * - Alpine: sharp glacial peaks + U-shaped valleys + rolling foothills + flats
 * - Tropical: misty jungle ravines + dense stepped basins + volcanic ridges
 * - Coastal: dramatic ocean drop-off & sandy beach shelves + coastal bluffs
 * - Desert: sweeping wind-sculpted sand dunes + terraced sandstone mesas
 * - Countryside: gentle rolling patchwork pastoral hills & flat valley meadows
 * - Urban: engineered flat city grid plateau with subtle surrounding hills
 */
export class TerrainSampler {
  public readonly seed: number;
  public readonly biome: BiomeConfig;
  public readonly roadIndex: RoadSpatialIndex;

  constructor(seed: number, biome: BiomeConfig, roadIndex: RoadSpatialIndex) {
    this.seed = seed >>> 0;
    this.biome = biome;
    this.roadIndex = roadIndex;
  }

  public sampleNaturalDetail(wx: number, wz: number): { height: number; landform: TerrainLandform } {
    const b = this.biome;

    const warpX = fbm2D(wx * 0.00055, wz * 0.00055, this.seed + 1901, 2) * 140;
    const warpZ = fbm2D(wx * 0.00055, wz * 0.00055, this.seed + 2411, 2) * 140;
    const qx = wx + warpX;
    const qz = wz + warpZ;

    const macro = fbm2D(qx * 0.00038, qz * 0.00038, this.seed + 3001, 3, 2.0, 0.5);
    const plainThreshold = lerp(-0.25, 0.12, b.flatnessFactor);
    const mountainMask = smoothstep(plainThreshold, 0.58, macro);
    const hillMask = smoothstep(-0.35, 0.25, macro);
    const valleyMask = 1 - smoothstep(-0.48, -0.05, macro);

    const hills = fbm2D(qx * b.hillFreq, qz * b.hillFreq, this.seed + 17, 4, 2.04, 0.5);
    const ridged = ridged2D(qx * b.mountainFreq, qz * b.mountainFreq, this.seed + 523, 4, 2.08, 0.5);
    const detail = fbm2D(wx * 0.014, wz * 0.014, this.seed + 881, 2, 2.1, 0.45) * lerp(0.35, 1.5, hillMask);

    let height: number;
    let landform: TerrainLandform = 'flat';

    switch (b.landformMode) {
      case 'desert': {
        // Sweeping wind-carved sharp-crested sand dunes + occasional terraced sandstone mesas
        const duneWave = 1 - Math.abs(Math.sin(qx * 0.011 + Math.sin(qz * 0.004) * 2.2));
        const dunes = Math.pow(duneWave, 1.65) * 16;
        const mesaRaw = Math.pow(ridged, 1.35) * b.mountainAmp * mountainMask;
        const strata = mesaRaw / 16;
        const frac = strata - Math.floor(strata);
        const mesa = (Math.floor(strata) + smoothstep(0.18, 0.66, frac)) * 16;
        height = b.baseHeight + dunes + mesa * b.ridgeWeight - valleyMask * b.valleyDepth + detail * 0.5;
        if (mesa > 24) landform = 'mountain';
        else if (dunes > 9) landform = 'hill';
        else if (valleyMask > 0.45) landform = 'valley';
        break;
      }

      case 'urban': {
        // Engineered flat city plateau so buildings & boulevards sit cleanly level
        const distantHills = smoothstep(260, 620, Math.abs(wx)) * (Math.abs(hills) * 24 + ridged * 18);
        height = b.baseHeight + hills * 1.4 + distantHills;
        landform = distantHills > 14 ? 'hill' : 'flat';
        break;
      }

      case 'countryside': {
        // Gentle pastoral rolling hills & wide flat valley meadows
        const rolling = hills * b.hillAmp * 0.85 + Math.sin(qx * 0.0016) * Math.cos(qz * 0.0013) * 8;
        const gentleRise = Math.pow(ridged, 1.8) * b.mountainAmp * mountainMask;
        height = b.baseHeight + rolling + gentleRise - valleyMask * b.valleyDepth + detail * 0.6;
        if (gentleRise > 18) landform = 'mountain';
        else if (valleyMask > 0.45) landform = 'valley';
        else if (Math.abs(rolling) > 8) landform = 'hill';
        break;
      }

      case 'tropical': {
        // Misty rainforest jungle basins, steep river valleys & jagged volcanic ridges
        const ravine = Math.pow(Math.max(0, -hills), 1.3) * 26;
        const peaks = Math.pow(ridged, 1.25) * b.mountainAmp * mountainMask;
        height = b.baseHeight + hills * b.hillAmp + peaks * b.ridgeWeight - ravine + detail * 1.2;
        if (peaks > 28) landform = 'mountain';
        else if (ravine > 9) landform = 'valley';
        else if (Math.abs(hills) > 0.2) landform = 'hill';
        break;
      }

      case 'coastal': {
        // Sandy beach shelf & turquoise ocean drop-off on one side, sunlit cliffs on the other
        const coastWave = fbm2D(wx * 0.0005, wz * 0.0005, this.seed + 1451, 2) * 180;
        const rawLand =
          b.baseHeight +
          hills * b.hillAmp * lerp(0.25, 1.0, hillMask) +
          Math.pow(ridged, 1.35) * b.mountainAmp * mountainMask * b.ridgeWeight -
          valleyMask * b.valleyDepth +
          detail;
        const beachShelf = smoothstep(32, 96, wx - coastWave);
        const oceanDrop = smoothstep(92, 210, wx - coastWave);
        const sandy = lerp(rawLand, b.waterLevel + 1.8, beachShelf * 0.8);
        const seaFloor = b.waterLevel - 14 - Math.abs(hills) * 5;
        height = lerp(sandy, seaFloor, oceanDrop);
        if (oceanDrop > 0.5) landform = 'valley';
        else if (rawLand > 38) landform = 'mountain';
        else if (Math.abs(hills) > 0.25) landform = 'hill';
        break;
      }

      case 'alpine':
      default: {
        // Dramatic alpine peaks, glacial U-shaped valleys, rolling foothills & flat basins
        const mountain = Math.pow(ridged, 1.32) * b.mountainAmp * mountainMask;
        const valleyCarve = valleyMask * b.valleyDepth * (0.55 + 0.45 * Math.abs(hills));
        const hillContrib = hills * b.hillAmp * lerp(0.18, 1.0, hillMask);
        height = b.baseHeight + hillContrib + mountain * b.ridgeWeight - valleyCarve + detail;
        if (mountainMask > 0.45 && ridged > 0.42) landform = 'mountain';
        else if (valleyMask > 0.45) landform = 'valley';
        else if (hillMask > 0.35 && Math.abs(hills) > 0.2) landform = 'hill';
        break;
      }
    }

    return { height, landform };
  }

  public sampleNaturalHeight(wx: number, wz: number): number {
    return this.sampleNaturalDetail(wx, wz).height;
  }

  public sample(wx: number, wz: number): TerrainQueryResult {
    const nat = this.sampleNaturalDetail(wx, wz);
    const natural = nat.height;
    const near = this.roadIndex.queryNearest(wx, wz);

    if (!near) {
      return {
        height: natural,
        roadDist: 999,
        lateralOffset: 999,
        roadY: natural,
        roadBlend: 0,
        landform: nat.landform,
      };
    }

    const halfRoad = near.sample.width * 0.5;
    const shoulderOuter = halfRoad + near.sample.shoulderWidth;
    const d = near.distance;

    const roadSubsurfaceOffset = 0.09;
    const roadBedY = near.surfaceY - roadSubsurfaceOffset;

    const heightDelta = Math.abs(natural - roadBedY);
    const embankmentWidth = clamp(16 + heightDelta * 1.1, 16, 52);
    const blend = 1 - smoothstep(shoulderOuter, shoulderOuter + embankmentWidth, d);

    let targetY = roadBedY;
    if (this.biome.landformMode !== 'urban' && d > shoulderOuter && d < shoulderOuter + 5.5) {
      const ditchT = (d - shoulderOuter) / 5.5;
      targetY -= Math.sin(ditchT * Math.PI) * 0.24;
    }

    const finalHeight = lerp(natural, targetY, blend);
    const roadLock = 1 - smoothstep(shoulderOuter - 0.3, shoulderOuter + 0.6, d);
    const height = lerp(finalHeight, roadBedY, roadLock);

    return {
      height,
      roadDist: d,
      lateralOffset: near.lateralOffset,
      roadY: near.surfaceY,
      roadBlend: clamp(1 - smoothstep(halfRoad, shoulderOuter + 10, d), 0, 1),
      landform: nat.landform,
    };
  }
}

export interface PropPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
}

export function generateChunkPropPlacements(
  terrain: TerrainSampler,
  startX: number,
  startZ: number,
  chunkSize: number,
  count: number,
  salt: number,
  minRoadClearance: number,
  maxRoadClearance: number,
  maxElevation: number,
): PropPlacement[] {
  const out: PropPlacement[] = [];
  const b = terrain.biome;
  const waterMargin = b.waterEnabled ? b.waterLevel + 1.2 : -9999;

  for (let i = 0; i < count; i++) {
    const rx = hash2D(startX + i * 17 + salt, startZ + i * 31 - salt, terrain.seed + 41 + salt);
    const rz = hash2D(startX + i * 53 - salt, startZ + i * 11 + salt, terrain.seed + 83 + salt);
    const lx = rx * chunkSize;
    const lz = rz * chunkSize;
    const wx = startX + lx;
    const wz = startZ + lz;
    const q = terrain.sample(wx, wz);

    if (q.roadDist < minRoadClearance || q.roadDist > maxRoadClearance) continue;
    if (q.height < waterMargin || q.height > maxElevation) continue;

    const sc = 0.72 + hash2D(startX + i * 7 + salt, startZ + i * 13, terrain.seed + 211 + salt) * 0.92;
    const yaw = hash2D(i * 19 + salt, startX + startZ, terrain.seed + 307 + salt) * Math.PI * 2;
    out.push({ x: lx, y: q.height, z: lz, scale: sc, yaw });
  }
  return out;
}
