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
 * - High-resolution procedural asphalt albedo, Sobel normal, and tire-rut roughness maps
 * - Dynamic Rain Wetness: darkens asphalt & opens mirror-like organic world-space puddles
 * - Animated puddle micro-ripples & sky/horizon Fresnel reflection inside puddles
 * - Dynamic Snow / Frost dusting: lightly covers road edges while leaving clearer tire ruts
 */
export function createDetailedRoadMaterial(
  textures: ProceduralTextureSet,
): DetailedRoadMaterialResult {
  const uniforms: RoadMaterialUniforms = {
    uTime: { value: 0 },
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uReflectionsEnabled: { value: 1 },
    uSkyReflectColor: { value: new THREE.Color(0xaec6da) },
  };

  const material = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    roughnessMap: textures.asphaltRoughnessMap,
    normalMap: textures.asphaltNormalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.88,
    metalness: 0.08,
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
        varying vec3 vRoadWorldPos;
        varying vec2 vRoadUv;
      `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vec4 rWp = modelMatrix * vec4(transformed, 1.0);
        vRoadWorldPos = rWp.xyz;
        vRoadUv = uv;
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
      `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float edgeDist = abs(vRoadUv.x - 0.5) * 2.0; // 0 = center, 1 = shoulder edge
        float puddleNoise = roadNoise(vRoadWorldPos.xz * 0.09) * 0.65 + roadNoise(vRoadWorldPos.xz * 0.23) * 0.35;
        float puddleMask = smoothstep(0.46, 0.66, puddleNoise) * uWetness * (1.0 - smoothstep(0.86, 1.0, edgeDist));

        // Wet asphalt visibly darkens as pores fill with water
        diffuseColor.rgb *= mix(1.0, 0.56, uWetness * 0.85);
        diffuseColor.rgb *= mix(1.0, 0.72, puddleMask);

        // Snow & frost accumulation (heavier near shoulders, clearer in tire tracks)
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
        float rPuddleN = roadNoise(vRoadWorldPos.xz * 0.09) * 0.65 + roadNoise(vRoadWorldPos.xz * 0.23) * 0.35;
        float rPuddle = smoothstep(0.46, 0.66, rPuddleN) * uWetness;
        roughnessFactor = mix(roughnessFactor, 0.28, uWetness * 0.75);
        roughnessFactor = mix(roughnessFactor, 0.05, rPuddle * uReflectionsEnabled);
        if (uSnowCover > 0.01) {
          roughnessFactor = mix(roughnessFactor, 0.76, uSnowCover * 0.55);
        }
      `,
      )
      .replace(
        '#include <dithering_fragment>',
        /* glsl */ `
        if (uWetness > 0.05 && uReflectionsEnabled > 0.5) {
          float refN = roadNoise(vRoadWorldPos.xz * 0.09) * 0.65 + roadNoise(vRoadWorldPos.xz * 0.23) * 0.35;
          float refPuddle = smoothstep(0.46, 0.66, refN) * uWetness;
          vec3 viewDir = normalize(cameraPosition - vRoadWorldPos);
          // Subtle animated raindrop ripple wobble in puddles
          float ripple = sin(vRoadWorldPos.x * 14.0 + uTime * 9.0) * sin(vRoadWorldPos.z * 14.0 - uTime * 7.5) * 0.03;
          vec3 pNorm = normalize(vec3(ripple, 1.0, ripple));
          float fresnel = pow(1.0 - max(dot(viewDir, pNorm), 0.0), 3.6);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyReflectColor, clamp(fresnel * (0.28 * uWetness + 0.62 * refPuddle), 0.0, 0.72));
        }
        #include <dithering_fragment>
      `,
      );
  };

  return { material, uniforms };
}
