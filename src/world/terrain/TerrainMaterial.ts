import * as THREE from 'three';

/**
 * Water surface shader for coastal cliffs & alpine lakes.
 * Uses animated multi-directional wave normals, Fresnel sky reflection, and deep/shallow tint.
 */
export function createWaterMaterial(
  shallowColorHex: number,
  deepColorHex: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uShallowColor: { value: new THREE.Color(shallowColorHex) },
      uDeepColor: { value: new THREE.Color(deepColorHex) },
      uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.5).normalize() },
      uSunColor: { value: new THREE.Color(0xfff4d6) },
      uFogColor: { value: new THREE.Color(0xc3e0ed) },
      uFogDensity: { value: 0.00055 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz * 0.055;
        float w1 = sin(p.x * 1.4 + uTime * 1.1) * cos(p.y * 1.1 - uTime * 0.8);
        float w2 = sin(p.x * 3.1 - p.y * 2.4 + uTime * 1.7) * 0.45;
        vec3 n = normalize(vec3((w1 + w2) * 0.09, 1.0, (w1 - w2) * 0.09));

        vec3 v = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(v, n), 0.0), 4.0);

        vec3 col = mix(uDeepColor, uShallowColor, fresnel * 0.85 + 0.12);
        vec3 h = normalize(uSunDir + v);
        float spec = pow(max(dot(n, h), 0.0), 160.0) * 1.6;
        col += uSunColor * spec;
        col = mix(col, uFogColor, fresnel * 0.42);

        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 0.94);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
}
