import { describe, expect, it } from 'vitest';
import { BIOMES } from '@/world/terrain/BiomeRegistry';
import {
  FIRST_INTERSECTION_S,
  INTERSECTION_SPACING_M,
  ROAD_4_LANE_WIDTH_M,
  ROAD_8_LANE_WIDTH_M,
  computeHighwaySection,
  getIntersectionsInRange,
  getMultiLaneOffsets,
  isInsideIntersectionOpening,
  isPointInsideCrossRoad,
} from '@/world/road/RoadNetwork';

describe('RoadNetwork (4-Lane & 8-Lane Connected Highways)', () => {
  it('transitions smoothly between 4-lane highways and 8-lane express freeways', () => {
    const startAlpine = computeHighwaySection(0, BIOMES.alpine);
    expect(startAlpine.laneCount).toBe(4);
    expect(startAlpine.widthM).toBeCloseTo(ROAD_4_LANE_WIDTH_M, 2);

    const wideAlpine = computeHighwaySection(600, BIOMES.alpine);
    expect(wideAlpine.laneCount).toBe(8);
    expect(wideAlpine.widthM).toBeCloseTo(ROAD_8_LANE_WIDTH_M, 2);

    // Mid-taper should be strictly between 4-lane and 8-lane widths (smooth widening!)
    const taper = computeHighwaySection(360, BIOMES.alpine);
    expect(taper.widthM).toBeGreaterThan(ROAD_4_LANE_WIDTH_M);
    expect(taper.widthM).toBeLessThan(ROAD_8_LANE_WIDTH_M);

    // Modern Urban launches directly on the massive 8-lane express freeway
    const startUrban = computeHighwaySection(0, BIOMES.urban);
    expect(startUrban.laneCount).toBe(8);
    expect(startUrban.widthM).toBeCloseTo(ROAD_8_LANE_WIDTH_M, 2);
  });

  it('places connected 4-lane cross-road intersections with guardrail openings', () => {
    const list = getIntersectionsInRange(0, 1000);
    expect(list).toEqual([
      FIRST_INTERSECTION_S,
      FIRST_INTERSECTION_S + INTERSECTION_SPACING_M,
      FIRST_INTERSECTION_S + INTERSECTION_SPACING_M * 2,
    ]);

    expect(isInsideIntersectionOpening(FIRST_INTERSECTION_S)).toBe(true);
    expect(isInsideIntersectionOpening(FIRST_INTERSECTION_S + 8)).toBe(true);
    expect(isInsideIntersectionOpening(FIRST_INTERSECTION_S + 140)).toBe(false);
  });

  it('computes proper lane-center offsets for 4-lane (2/dir) and 8-lane (4/dir) traffic', () => {
    const lanes4R = getMultiLaneOffsets(ROAD_4_LANE_WIDTH_M, 1);
    const lanes4L = getMultiLaneOffsets(ROAD_4_LANE_WIDTH_M, -1);
    expect(lanes4R).toHaveLength(2);
    expect(lanes4L).toHaveLength(2);
    expect(lanes4R.every((x) => x > 0)).toBe(true);
    expect(lanes4L.every((x) => x < 0)).toBe(true);

    const lanes8R = getMultiLaneOffsets(ROAD_8_LANE_WIDTH_M, 1);
    const lanes8L = getMultiLaneOffsets(ROAD_8_LANE_WIDTH_M, -1);
    expect(lanes8R).toHaveLength(4);
    expect(lanes8L).toHaveLength(4);
    expect(Math.max(...lanes8R)).toBeLessThan(ROAD_8_LANE_WIDTH_M * 0.5);
  });

  it('detects world coordinates inside connected 4-lane cross-road corridors', () => {
    const mockSample = (s: number) => ({ x: 0, z: s, tx: 0, tz: 1, rx: -1, rz: 0 });
    expect(isPointInsideCrossRoad(100, FIRST_INTERSECTION_S, mockSample, FIRST_INTERSECTION_S)).toBe(true);
    expect(isPointInsideCrossRoad(-180, FIRST_INTERSECTION_S + 4, mockSample, FIRST_INTERSECTION_S)).toBe(true);
    expect(isPointInsideCrossRoad(100, FIRST_INTERSECTION_S + 45, mockSample, FIRST_INTERSECTION_S)).toBe(false);
    expect(isPointInsideCrossRoad(260, FIRST_INTERSECTION_S, mockSample, FIRST_INTERSECTION_S)).toBe(false);
  });
});
