import * as THREE from 'three';

export interface TerrainShaderUniforms {
  uWetness: { value: number };
  uSnowCover: { value: number };
  uAOStrength: { value: number };
}

export interface DetailedTerrainMaterialResult {
  material: THREE.MeshStandardMaterial;
  uniforms: TerrainShaderUniforms;
}

/**
 * Advanced PBR Terrain Material featuring:
 * - World-space multi-scale anti-tiling micro-detail noise
 * - Sedimentary cliff strata bands on steep rock faces
 * - Zero-cost analytical cavity / slope Ambient Occlusion
 * - Dynamic Rain Wetness darkening & slight wet sheen
 * - Dynamic Snow / Frost accumulation with subtle crystal glints on upward surfaces
 */
export function createDetailedTerrainMaterial(): DetailedTerrainMaterialResult {
  const uniforms: TerrainShaderUniforms = {
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uAOStrength: { value: 1.0 },
  };

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uSnowCover = uniforms.uSnowCover;
    shader.uniforms.uAOStrength = uniforms.uAOStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
      `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vec4 tWp = modelMatrix * vec4(transformed, 1.0);
        vTerrainWorldPos = tWp.xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
      `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uWetness;
        uniform float uSnowCover;
        uniform float uAOStrength;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;

        float terrainHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float terrainNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = terrainHash(i);
          float b = terrainHash(i + vec2(1.0, 0.0));
          float c = terrainHash(i + vec2(0.0, 1.0));
          float d = terrainHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
      `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        // Multi-scale world-space micro-detail breaks up flat terrain & urban concrete slabs
        float n1 = terrainNoise(vTerrainWorldPos.xz * 0.14);
        float n2 = terrainNoise(vTerrainWorldPos.xz * 0.62);
        float n3 = terrainNoise(vTerrainWorldPos.xz * 1.9);
        float macro = terrainNoise(vTerrainWorldPos.xz * 0.018);
        float micro = (n1 * 0.45 + n2 * 0.35 + n3 * 0.2 - 0.5) * 0.26;

        // High-contrast architectural stone/concrete pavers on flat city plazas (reads crisply from chase camera!)
        vec2 tileId = floor(vTerrainWorldPos.xz * 0.28);
        vec2 tileUv = fract(vTerrainWorldPos.xz * 0.28);
        float tileEdge = min(min(tileUv.x, 1.0 - tileUv.x), min(tileUv.y, 1.0 - tileUv.y));
        float tileJoint = smoothstep(0.0, 0.055, tileEdge);
        float tileTone = mix(0.9, 1.1, terrainHash(tileId));
        float flatGround = 1.0 - smoothstep(0.03, 0.14, 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0));
        float tileMod = mix(1.0, tileTone * mix(0.66, 1.0, tileJoint), flatGround * 0.78);

        // Horizontal sedimentary rock strata bands on steep cliffs
        float slope = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
        float strata = sin(vTerrainWorldPos.y * 0.88 + n1 * 3.2) * 0.095 * smoothstep(0.2, 0.56, slope);

        // Analytical cavity/slope Ambient Occlusion (zero SSAO frame cost!)
        float ao = mix(1.0, 1.0 - smoothstep(0.16, 0.66, slope) * 0.32 - (1.0 - macro) * 0.16, uAOStrength);
        diffuseColor.rgb *= (1.0 + micro + strata) * ao * tileMod;

        // Dynamic rain wetness darkening
        diffuseColor.rgb *= mix(1.0, 0.68, uWetness * 0.85);

        // Dynamic snow & frost dusting on upward-facing terrain surfaces
        if (uSnowCover > 0.01) {
          float upMask = smoothstep(0.45, 0.82, vTerrainWorldNormal.y);
          float snowAmt = clamp(uSnowCover * upMask * (0.72 + n1 * 0.45), 0.0, 0.96);
          float frostGlint = smoothstep(0.95, 0.992, terrainHash(floor(vTerrainWorldPos.xz * 8.0))) * 0.16;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.91, 0.94, 0.98) + vec3(frostGlint), snowAmt);
        }
      `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.58, uWetness * 0.72);
      `,
      );
  };

  return { material, uniforms };
}
