import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_DAY_HDRI_PATH,
  CUSTOM_HDRI_PATH,
  createProceduralNightHdriTexture,
  generateNightHdriPixels,
} from '@/rendering/HdriEnvironment';
import { isDaytimeHours } from '@/rendering/SkyAtmosphere';
import { BIOME_LIST } from '@/world/terrain/BiomeRegistry';

describe('HDRI Night / Evening Environment Lighting', () => {
  it('exposes CUSTOM_HDRI_PATH and CUSTOM_DAY_HDRI_PATH pointing to the bundled 2K HDRIs', () => {
    expect(CUSTOM_HDRI_PATH).toBe('/hdri/aarfontein_night_2k.hdr');
    expect(CUSTOM_DAY_HDRI_PATH).toBe('/hdri/spruit_sunrise_2k.hdr');
  });

  it('classifies daytime vs night hours cleanly for automatic HDRI and neon switching', () => {
    expect(isDaytimeHours(12.5)).toBe(true);
    expect(isDaytimeHours(7.0)).toBe(true);
    expect(isDaytimeHours(18.0)).toBe(true);
    expect(isDaytimeHours(20.4)).toBe(false);
    expect(isDaytimeHours(2.0)).toBe(false);
  });

  it('generates valid HDR floating-point equirectangular pixels with bright moon highlights & dark zenith', () => {
    const w = 64;
    const h = 32;
    const px = generateNightHdriPixels(w, h);
    expect(px.length).toBe(w * h * 4);

    let maxVal = 0;
    let minSkyLuma = Infinity;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = px[idx];
        const g = px[idx + 1];
        const b = px[idx + 2];
        expect(Number.isFinite(r)).toBe(true);
        expect(Number.isFinite(g)).toBe(true);
        expect(Number.isFinite(b)).toBe(true);
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (Math.max(r, g, b) > maxVal) maxVal = Math.max(r, g, b);
        if (y > h * 0.8 && luma < minSkyLuma) minSkyLuma = luma;
      }
    }

    // True HDR range: bright moon/star highlights (> 1.0) against a dark midnight zenith (< 0.15)
    expect(maxVal).toBeGreaterThan(1.0);
    expect(minSkyLuma).toBeLessThan(0.15);
  });

  it('creates an equirectangular FloatType DataTexture usable for background and PMREM', () => {
    const tex = createProceduralNightHdriTexture(32, 16);
    expect(tex.mapping).toBe(THREE.EquirectangularReflectionMapping);
    expect(tex.type).toBe(THREE.FloatType);
    expect(tex.format).toBe(THREE.RGBAFormat);
    tex.dispose();
  });

  it('enables highway street lamps across all 6 biomes', () => {
    for (const biome of BIOME_LIST) {
      expect(biome.hasStreetlights).toBe(true);
    }
  });
});
