import { clamp, lerp } from '@/core/math/mathUtils';
import type { BiomeConfig } from '@/world/terrain/BiomeRegistry';

/** Standard highway lane width in metres. */
export const LANE_WIDTH_M = 3.6;
/** 4-lane divided highway paved width (2 lanes each way + center divider). */
export const ROAD_4_LANE_WIDTH_M = 14.8;
/** 8-lane express freeway paved width (4 lanes each way + median strip). */
export const ROAD_8_LANE_WIDTH_M = 28.4;
/** Length of smooth cosine taper transitioning between 4-lane and 8-lane sections. */
export const WIDTH_TAPER_LEN_M = 120;
/** Spacing between connected 4-lane cross-road intersections along the main highway. */
export const INTERSECTION_SPACING_M = 360;
/** First intersection distance ahead of origin so the player spots a junction right away. */
export const FIRST_INTERSECTION_S = 220;
/** Half-width of guardrail gap at each connected intersection so players can turn onto cross-roads. */
export const INTERSECTION_OPENING_HALF_M = 11.5;
/** Length of each connected 4-lane cross-road wing extending left AND right of the main highway. */
export const CROSS_ROAD_HALF_LEN_M = 220;

export interface HighwaySectionInfo {
  widthM: number;
  laneCount: 4 | 8;
  taperBlend: number; // 0 = 4-lane, 1 = 8-lane
}

/** Smooth cosine easing for road widening/narrowing tapers. */
function easeCos(t: number): number {
  const c = clamp(t, 0, 1);
  return 0.5 - 0.5 * Math.cos(c * Math.PI);
}

/**
 * Computes the real-world paved width & lane count along the endless main highway.
 * Smoothly alternates between 4-Lane Highways (14.8 m) and 8-Lane Express Freeways (28.4 m)!
 * - Modern Urban starts on an 8-Lane Express Freeway right away.
 * - Other biomes start on a 4-Lane Highway and widen smoothly into an 8-Lane Freeway ahead.
 */
export function computeHighwaySection(s: number, biome: BiomeConfig): HighwaySectionInfo {
  const cycleLen = 1280;
  // Offset Modern Urban so it launches directly on the massive 8-lane expressway!
  const phaseOffset = biome.id === 'urban' ? 460 : 0;
  const u = ((Math.max(0, s) + phaseOffset) % cycleLen + cycleLen) % cycleLen;

  let blend = 0;
  if (u < 300) {
    blend = 0; // 4-Lane Highway
  } else if (u < 300 + WIDTH_TAPER_LEN_M) {
    blend = easeCos((u - 300) / WIDTH_TAPER_LEN_M); // Smooth widen 4 -> 8 lanes
  } else if (u < 940) {
    blend = 1; // 8-Lane Express Freeway
  } else if (u < 940 + WIDTH_TAPER_LEN_M) {
    blend = 1 - easeCos((u - 940) / WIDTH_TAPER_LEN_M); // Smooth merge 8 -> 4 lanes
  } else {
    blend = 0; // 4-Lane Highway
  }

  return {
    widthM: lerp(ROAD_4_LANE_WIDTH_M, ROAD_8_LANE_WIDTH_M, blend),
    laneCount: blend >= 0.5 ? 8 : 4,
    taperBlend: blend,
  };
}

/** Returns the road arc-length station s of the i-th connected 4-lane cross-road intersection. */
export function getIntersectionStationS(index: number): number {
  return FIRST_INTERSECTION_S + Math.max(0, index) * INTERSECTION_SPACING_M;
}

/** Returns all intersection stations falling within [startS, endS]. */
export function getIntersectionsInRange(startS: number, endS: number): number[] {
  const out: number[] = [];
  const firstIdx = Math.max(0, Math.floor((startS - FIRST_INTERSECTION_S) / INTERSECTION_SPACING_M));
  for (let i = firstIdx; ; i++) {
    const is = getIntersectionStationS(i);
    if (is > endS) break;
    if (is >= startS) out.push(is);
  }
  return out;
}

/** Returns true when arc-length station s lies inside an open intersection apron (guardrail gap). */
export function isInsideIntersectionOpening(s: number, extraMarginM = 0): boolean {
  if (s < FIRST_INTERSECTION_S - INTERSECTION_OPENING_HALF_M - extraMarginM) return false;
  const rel = s - FIRST_INTERSECTION_S;
  const nearestIdx = Math.round(rel / INTERSECTION_SPACING_M);
  const nearestS = FIRST_INTERSECTION_S + Math.max(0, nearestIdx) * INTERSECTION_SPACING_M;
  return Math.abs(s - nearestS) <= INTERSECTION_OPENING_HALF_M + extraMarginM;
}

/**
 * Checks whether world point (wx, wz) lies on (or within margin of) any connected
 * 4-lane cross-road wing extending left/right from the main highway intersections.
 */
export function isPointInsideCrossRoad(
  wx: number,
  wz: number,
  sampleAtS: (s: number) => { x: number; z: number; tx: number; tz: number; rx: number; rz: number },
  approxS: number,
  widthMarginM = 0,
  lengthMarginM = 0,
): boolean {
  const halfCrossW = ROAD_4_LANE_WIDTH_M * 0.5 + widthMarginM;
  const halfCrossLen = CROSS_ROAD_HALF_LEN_M + lengthMarginM;
  const baseIdx = Math.max(0, Math.round((approxS - FIRST_INTERSECTION_S) / INTERSECTION_SPACING_M));

  for (let d = -1; d <= 1; d++) {
    const idx = baseIdx + d;
    if (idx < 0) continue;
    const ip = sampleAtS(getIntersectionStationS(idx));
    const dx = wx - ip.x;
    const dz = wz - ip.z;
    // Distance along main highway tangent = distance perpendicular to the cross-road
    const alongMain = Math.abs(dx * ip.tx + dz * ip.tz);
    if (alongMain > halfCrossW) continue;
    // Distance along cross-road direction
    const alongCross = Math.abs(dx * ip.rx + dz * ip.rz);
    if (alongCross <= halfCrossLen) return true;
  }
  return false;
}

/**
 * Returns valid lane-center lateral offsets (in metres, signed from road center)
 * for multi-lane 4-lane or 8-lane traffic flowing in `laneDir` (+1 same-dir, -1 oncoming).
 */
export function getMultiLaneOffsets(roadWidthM: number, laneDir: 1 | -1): number[] {
  if (roadWidthM >= 23.0) {
    // 8-lane express freeway: 4 lanes each way around a 0.8 m median
    return [1.9, 5.5, 9.1, 12.7].map((d) => d * laneDir);
  }
  if (roadWidthM >= 13.0) {
    // 4-lane divided highway: 2 lanes each way around a 0.4 m center divider
    return [1.9, 5.5].map((d) => d * laneDir);
  }
  // Fallback for narrow unit-test widths
  return [laneDir * (roadWidthM * 0.25)];
}
