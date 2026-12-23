import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DynamicResolutionScaler,
  QUALITY_PRESETS,
} from '@/rendering/QualityManager';
import { createDetailedRoadMaterial } from '@/rendering/RoadMaterial';
import { createDetailedTerrainMaterial } from '@/world/terrain/TerrainShader';
import type { ProceduralTextureSet } from '@/rendering/ProceduralTextures';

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

describe('Phase 4: Advanced Graphics & Quality Profiles', () => {
  it('defines LOW, MEDIUM, HIGH, and ULTRA profiles with monotonic visual scaling', () => {
    const low = QUALITY_PRESETS.low;
    const med = QUALITY_PRESETS.medium;
    const high = QUALITY_PRESETS.high;
    const ultra = QUALITY_PRESETS.ultra;

    expect(low.label).toBe('LOW');
    expect(med.label).toBe('MEDIUM');
    expect(high.label).toBe('HIGH');
    expect(ultra.label).toBe('ULTRA');

    expect(low.shadowMapSize).toBeLessThan(med.shadowMapSize);
    expect(med.shadowMapSize).toBeLessThan(high.shadowMapSize);
    expect(high.shadowMapSize).toBeLessThan(ultra.shadowMapSize);

    expect(low.drawDistanceM).toBeLessThan(med.drawDistanceM);
    expect(med.drawDistanceM).toBeLessThan(high.drawDistanceM);
    expect(high.drawDistanceM).toBeLessThan(ultra.drawDistanceM);

    expect(low.weatherParticleCount).toBeLessThan(med.weatherParticleCount);
    expect(med.weatherParticleCount).toBeLessThan(high.weatherParticleCount);
    expect(high.weatherParticleCount).toBeLessThan(ultra.weatherParticleCount);
  });

  it('keeps expensive effects disabled on mobile LOW profile by default', () => {
    const low = QUALITY_PRESETS.low;
    expect(low.wetReflections).toBe(false);
    expect(low.headlightBeams).toBe(false);
    expect(low.ambientOcclusion).toBe(false);
    expect(low.highResTextures).toBe(false);
    expect(low.grassEnabled).toBe(false);
    expect(low.cloudDetail).toBe(0);
    expect(low.shadowMapSize).toBeLessThanOrEqual(512);
    expect(low.targetFps).toBe(30);
  });

  it('exposes live weather, snow, AO, and reflection uniforms on road & terrain materials', () => {
    const road = createDetailedRoadMaterial(makeDummyTextures());
    expect(road.uniforms.uWetness).toBeDefined();
    expect(road.uniforms.uSnowCover).toBeDefined();
    expect(road.uniforms.uReflectionsEnabled).toBeDefined();
    expect(road.uniforms.uSkyReflectColor).toBeDefined();
    road.material.dispose();

    const terrain = createDetailedTerrainMaterial();
    expect(terrain.uniforms.uWetness).toBeDefined();
    expect(terrain.uniforms.uSnowCover).toBeDefined();
    expect(terrain.uniforms.uAOStrength).toBeDefined();
    terrain.material.dispose();
  });

  it('scales resolution smoothly with hysteresis when frame time exceeds budget', () => {
    const drs = new DynamicResolutionScaler();
    const preset = QUALITY_PRESETS.high;
    drs.reset(preset);

    // Wait out initial cooldown
    for (let i = 0; i < 4; i++) drs.update(1.0, 16.0, preset);
    expect(drs.currentScale).toBe(1.0);

    // Sustained slow frames trigger gentle step-down
    let steppedDown = false;
    for (let i = 0; i < 10; i++) {
      const res = drs.update(0.5, 28.0, preset);
      if (res !== null) steppedDown = true;
    }
    expect(steppedDown).toBe(true);
    expect(drs.currentScale).toBeLessThan(1.0);
    expect(drs.currentScale).toBeGreaterThanOrEqual(preset.minRenderScale);
  });
});
