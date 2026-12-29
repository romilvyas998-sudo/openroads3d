import { describe, expect, it } from 'vitest';
import {
  BUILDING_KIND_LIST,
  BUILDING_MODEL_SPECS,
  BUILDING_PALETTE_URLS,
  isWindowSwatchPixel,
  loadBuildingPack,
} from '@/world/foliage/BuildingPackLoader';

describe('BuildingPackLoader', () => {
  it('defines all 10 uploaded city/village building models with valid URLs and scales', () => {
    expect(BUILDING_KIND_LIST).toHaveLength(10);
    for (const kind of BUILDING_KIND_LIST) {
      const spec = BUILDING_MODEL_SPECS[kind];
      expect(spec.objUrl).toMatch(/^\/models\/buildings\/.+\.obj$/);
      expect(spec.scale).toBeGreaterThan(0);
      expect(spec.footprintRadius).toBeGreaterThan(0);
      expect(spec.palettes.length).toBeGreaterThan(0);
    }
  });

  it('references all 6 crisp palette textures under /models/buildings/textures', () => {
    const urls = Object.values(BUILDING_PALETTE_URLS);
    expect(urls).toHaveLength(6);
    for (const url of urls) {
      expect(url).toMatch(/^\/models\/buildings\/textures\/.+\.png$/);
    }
  });

  it('detects the pale cyan window swatch (#CCF7F8) for night-time emissive lighting', () => {
    expect(isWindowSwatchPixel(0xcc, 0xf7, 0xf8)).toBe(true);
    expect(isWindowSwatchPixel(0xef, 0xef, 0xef)).toBe(false); // white wall
    expect(isWindowSwatchPixel(0xde, 0x55, 0x31)).toBe(false); // coral roof / red cross
    expect(isWindowSwatchPixel(0x3f, 0x3f, 0x3f)).toBe(false); // dark trim
  });

  it('returns null gracefully in headless Node without crashing', async () => {
    const res = await loadBuildingPack();
    expect(res).toBeNull();
  });
});
