import * as THREE from 'three';
import type { ProceduralTextureSet } from './ProceduralTextures';

export interface RoadMaterialUniforms {
  uTime: { value: number };
  uWetness: { value: number };
  uSnowCover: { value: number };
  uReflectionsEnabled: { value: number };
  uSkyReflectColor: { value: THREE.Color };
}

export interface DetailedRoadMaterialResult {
  material: THREE.MeshStandardMaterial;
  uniforms: RoadMaterialUniforms;
}

/**
 * Advanced PBR Road Surface Material with:
 * - High-relief Sobel normal-mapped asphalt depth (stone chips, cracks, worn ruts)
 * - World-space anti-repetition FBM breakup (color, repaved strips, non-periodic cracks, tyre streaks & worn paint)
 * - Always-present scattered damp/wet patches (roughness -> 0.05–0.09) so street lamps, headlights,
 *   and the night HDRI sky visibly reflect even on dry evenings!
 * - Smooth mirror flattening inside wet patches (normal blended toward geometric surface normal)
 * - Dynamic Rain expansion with animated micro-ripples & Fresnel sky reflection
 * - Dynamic Snow / Frost dusting near road edges
 */
export function createDetailedRoadMaterial(
  textures: ProceduralTextureSet,
): DetailedRoadMaterialResult {
  const uniforms: RoadMaterialUniforms = {
    uTime: { value: 0 },
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uReflectionsEnabled: { value: 1 },
    uSkyReflectColor: { value: new THREE.Color(0x1e2c44) },
  };

  const material = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    roughnessMap: textures.asphaltRoughnessMap,
    normalMap: textures.asphaltNormalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 1.0, // Let roughnessMap + world shader drive full 0.06..0.96 range
    metalness: 0.14,
    envMapIntensity: 1.5,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uSnowCover = uniforms.uSnowCover;
    shader.uniforms.uReflectionsEnabled = uniforms.uReflectionsEnabled;
    shader.uniforms.uSkyReflectColor = uniforms.uSkyReflectColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute float aRoadWidth;
        varying vec3 vRoadWorldPos;
        varying vec2 vRoadUv;
        varying float vRoadWidth;
      `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vec4 rWp = modelMatrix * vec4(transformed, 1.0);
        vRoadWorldPos = rWp.xyz;
        vRoadUv = uv;
        vRoadWidth = aRoadWidth > 1.0 ? aRoadWidth : 10.0;
      `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uWetness;
        uniform float uSnowCover;
        uniform float uReflectionsEnabled;
        uniform vec3 uSkyReflectColor;
        varying vec3 vRoadWorldPos;
        varying vec2 vRoadUv;
        varying float vRoadWidth;

        float roadHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float roadNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), f.x),
            mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        float roadFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            v += a * roadNoise(p);
            p = rot * p * 2.07;
            a *= 0.5;
          }
          return v;
        }

        // Shared wet patch mask: scattered glossy damp patches even when uWetness=0,
        // expanding seamlessly into full rain puddles when uWetness->1
        float roadWetPatchMask(vec2 wp, float uvX, float wetness) {
          float edgeDist = abs(uvX - 0.5) * 2.0;
          float n = roadFbm(wp * 0.062) * 0.62 + roadNoise(wp * 0.19) * 0.38;
          // Subtle glossy damp patches on clear evenings (never milky stickers in Day Mode!)
          float dryNightPatches = smoothstep(0.60, 0.78, n) * 0.62;
          // Full rain puddles cover much wider area
          float rainPatches = smoothstep(0.36, 0.58, n) * wetness;
          float edgeFade = 1.0 - smoothstep(0.84, 1.0, edgeDist);
          return clamp(max(dryNightPatches, rainPatches) * edgeFade, 0.0, 1.0);
        }

        // Subtle non-repeating world-space tar crack network to hide texture tiling
        float roadWorldCrack(vec2 wp) {
          float r1 = abs(roadFbm(wp * 0.28 + vec2(3.1, 7.4)) - 0.5);
          float r2 = abs(roadNoise(wp * 0.72 + vec2(-5.2, 2.7)) - 0.5);
          float c1 = 1.0 - smoothstep(0.0, 0.018, r1);
          float c2 = 1.0 - smoothstep(0.0, 0.024, r2);
          float patchGate = smoothstep(0.45, 0.72, roadNoise(wp * 0.05 + vec2(11.3, 4.1)));
          return clamp((c1 * 0.75 + c2 * 0.45) * patchGate, 0.0, 1.0);
        }
      `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float edgeDist = abs(vRoadUv.x - 0.5) * 2.0; // 0 = center, 1 = shoulder edge
        float wetPatch = roadWetPatchMask(vRoadWorldPos.xz, vRoadUv.x, uWetness);

        // 1. World-space anti-repetition macro variation (breaks identical tiling completely!)
        float macroLight = roadFbm(vRoadWorldPos.xz * 0.024);
        float microTint = roadNoise(vRoadWorldPos.xz * 0.42);
        // Distinct darker/lighter aged asphalt patches & subtle mineral color shift
        diffuseColor.rgb *= mix(0.80, 1.24, macroLight);
        diffuseColor.rgb += vec3(0.012, 0.011, 0.014) * (microTint - 0.5);

        // 2. Non-periodic world-space dark tyre marks in both lanes' wheel paths
        float laneTrack =
          exp(-pow((vRoadUv.x - 0.16) / 0.055, 2.0)) +
          exp(-pow((vRoadUv.x - 0.34) / 0.055, 2.0)) +
          exp(-pow((vRoadUv.x - 0.66) / 0.055, 2.0)) +
          exp(-pow((vRoadUv.x - 0.84) / 0.055, 2.0));
        float tyreVar = roadFbm(vec2(vRoadWorldPos.x * 0.09, vRoadWorldPos.z * 0.035));
        float tyreStreak = clamp(laneTrack, 0.0, 1.0) * smoothstep(0.32, 0.78, tyreVar);
        diffuseColor.rgb *= mix(1.0, 0.68, tyreStreak * 0.72);

        // 3. Extra world-space weathered tar cracks breaking tile periodicity
        float wCrack = roadWorldCrack(vRoadWorldPos.xz);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.028, 0.030, 0.035), wCrack * 0.78);

        // 4. Multi-lane 4-lane / 8-lane highway markings (exact 3.6 m lane spacing + double yellow/median!)
        float absLatM = abs(vRoadUv.x - 0.5) * vRoadWidth;
        float halfRoadM = vRoadWidth * 0.5;
        float baseLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));

        // On multi-lane highways, suppress the faint baked 2-lane lines in asphaltMap so only real 4/8-lane paint shows
        if (vRoadWidth > 12.0 && baseLuma > 0.28) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.115, 0.125), 0.92);
        } else if (vRoadWidth <= 12.0 && baseLuma > 0.32) {
          float paintWear = smoothstep(0.24, 0.72, roadFbm(vRoadWorldPos.xz * 0.32));
          diffuseColor.rgb = mix(vec3(0.09, 0.095, 0.105), diffuseColor.rgb, mix(0.45, 1.0, paintWear));
        }

        if (vRoadWidth > 12.0) {
          float dashOn = step(0.42, fract(vRoadUv.y * 0.62)); // Realistic dashed highway lane stripes
          float paintWearM = smoothstep(0.2, 0.78, roadFbm(vRoadWorldPos.xz * 0.28));
          float paintAlpha = mix(0.62, 1.0, paintWearM);
          vec3 whitePaint = vec3(0.86, 0.88, 0.90);
          vec3 yellowPaint = vec3(0.92, 0.70, 0.18);

          // Wide concrete/painted median strip on 8-lane expressway (> 20 m wide)
          float isWide = smoothstep(18.5, 22.0, vRoadWidth);
          float medianStrip = isWide * (1.0 - smoothstep(0.36, 0.44, absLatM));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.26, 0.27, 0.29), medianStrip * 0.85);

          // Double solid amber-yellow center divider (shifts wider around 8-lane median)
          float centerLineOffset = mix(0.18, 0.48, isWide);
          float centerYellow = 1.0 - smoothstep(0.06, 0.11, abs(absLatM - centerLineOffset));
          diffuseColor.rgb = mix(diffuseColor.rgb, yellowPaint, centerYellow * paintAlpha);

          // Solid white outer shoulder edge lines
          float outerWhite = 1.0 - smoothstep(0.08, 0.13, abs(absLatM - (halfRoadM - 0.38)));
          diffuseColor.rgb = mix(diffuseColor.rgb, whitePaint, outerWhite * paintAlpha);

          // Dashed white lane dividers every 3.6 m (4-lane: 3.7 m | 8-lane: 3.7 m, 7.3 m, 10.9 m)
          float laneFade1 = smoothstep(4.9, 5.8, halfRoadM);
          float lane1 = (1.0 - smoothstep(0.055, 0.095, abs(absLatM - 3.75))) * dashOn * laneFade1;
          float laneFade2 = smoothstep(8.5, 9.6, halfRoadM);
          float lane2 = (1.0 - smoothstep(0.055, 0.095, abs(absLatM - 7.35))) * dashOn * laneFade2;
          float laneFade3 = smoothstep(12.1, 13.2, halfRoadM);
          float lane3 = (1.0 - smoothstep(0.055, 0.095, abs(absLatM - 10.95))) * dashOn * laneFade3;
          float laneMask = clamp(max(max(lane1, lane2), lane3), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, whitePaint, laneMask * paintAlpha * 0.94);
        }

        // 5. Darken asphalt inside wet patches & rain wetness
        diffuseColor.rgb *= mix(1.0, 0.58, uWetness * 0.8);
        diffuseColor.rgb *= mix(1.0, 0.56, wetPatch);

        // 6. Snow & frost accumulation (heavier near shoulders, clearer in tire tracks)
        if (uSnowCover > 0.01) {
          float tireClear = exp(-pow((abs(vRoadUv.x - 0.5) - 0.24) / 0.11, 2.0));
          float snowN = roadNoise(vRoadWorldPos.xz * 0.22);
          float snowAmt = uSnowCover * clamp(smoothstep(0.32, 0.92, edgeDist) + snowN * 0.55 - tireClear * 0.55, 0.0, 0.92);
          float sparkle = smoothstep(0.95, 0.99, roadHash(floor(vRoadWorldPos.xz * 12.0))) * 0.14;
          vec3 frostCol = vec3(0.88, 0.92, 0.96) + vec3(sparkle);
          diffuseColor.rgb = mix(diffuseColor.rgb, frostCol, snowAmt);
        }
      `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        float rWetPatch = roadWetPatchMask(vRoadWorldPos.xz, vRoadUv.x, uWetness);
        float rCrack = roadWorldCrack(vRoadWorldPos.xz);
        // Subtle world-space roughness breakup hides repeating polish stripes
        float rMacro = roadFbm(vRoadWorldPos.xz * 0.045);
        roughnessFactor = clamp(roughnessFactor * mix(0.84, 1.12, rMacro), 0.12, 0.98);
        // Glossy tar-sealed cracks catch street lights
        roughnessFactor = mix(roughnessFactor, 0.22, rCrack * 0.85);
        // Rain dampens entire road; scattered wet patches become crisp mirror reflectors!
        roughnessFactor = mix(roughnessFactor, 0.26, uWetness * 0.72);
        roughnessFactor = mix(roughnessFactor, 0.055, rWetPatch * uReflectionsEnabled);
        if (uSnowCover > 0.01) {
          roughnessFactor = mix(roughnessFactor, 0.78, uSnowCover * 0.55);
        }
      `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        // Smooth water film inside wet patches so street lamps & headlights form crisp mirror streaks
        float nWetPatch = roadWetPatchMask(vRoadWorldPos.xz, vRoadUv.x, uWetness);
        float nFilm = clamp(nWetPatch * 0.85 + uWetness * 0.25, 0.0, 0.92);
        normal = normalize(mix(normal, nonPerturbedNormal, nFilm * uReflectionsEnabled));
        // Subtle rotated world-space micro-grain break-up on dry stone
        float g1 = roadNoise(vRoadWorldPos.xz * 2.35 + vec2(1.7, 3.2));
        float g2 = roadNoise(vRoadWorldPos.xz * 5.15 - vec2(4.1, 0.8));
        vec3 antiTilePerturb = vec3((g1 - 0.5) * 0.09, (g2 - 0.5) * 0.09, 0.0);
        normal = normalize(normal + antiTilePerturb * (1.0 - nFilm));
      `,
      )
      .replace(
        '#include <dithering_fragment>',
        /* glsl */ `
        if (uReflectionsEnabled > 0.5) {
          float refPatch = roadWetPatchMask(vRoadWorldPos.xz, vRoadUv.x, uWetness);
          if (refPatch > 0.02 || uWetness > 0.05) {
            vec3 viewDir = normalize(cameraPosition - vRoadWorldPos);
            // Animated micro-ripple only when actively raining
            float ripple = uWetness > 0.05
              ? sin(vRoadWorldPos.x * 14.0 + uTime * 9.0) * sin(vRoadWorldPos.z * 14.0 - uTime * 7.5) * 0.025 * uWetness
              : 0.0;
            vec3 pNorm = normalize(vec3(ripple, 1.0, ripple));
            float fresnel = pow(1.0 - max(dot(viewDir, pNorm), 0.0), 4.2);
            // Restrained grazing sheen (no flat milky white blotches on daylight asphalt!)
            float refStrength = clamp(fresnel * (0.34 * uWetness + 0.22 * refPatch), 0.0, 0.42);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyReflectColor * 0.85, refStrength);
          }
        }
        #include <dithering_fragment>
      `,
      );
  };

  return { material, uniforms };
}
