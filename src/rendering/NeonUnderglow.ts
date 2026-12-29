import * as THREE from 'three';

/** Dedicated Three.js render layer sampled exclusively by the selective neon bloom pass. */
export const NEON_BLOOM_LAYER = 1;

/** Max radius outward from chassis edges over which the underglow falls off to zero (metres). */
export const NEON_FADE_RADIUS_M = 2.0;

/** Maps each glossy car paint finish to a vivid matching neon underglow color. */
export function resolveNeonColor(paintHex: number): number {
  switch (paintHex) {
    case 0xc2342d: // Player Veloce GT-S / Corvette Stingray
    case 0xc81e2b: // Traffic Crimson Rosso
      return 0xff1e42;
    case 0x3b6ca8: // Player Volta E-Tourer / Toyota Supra
      return 0x00e5ff;
    case 0x1d4ed8: // Traffic Electric Cobalt
      return 0x2979ff;
    case 0x325d4c: // Player TerraX Overland / Jeep Willys
      return 0x10f5a0;
    case 0xd97706: // Traffic Solar Amber
      return 0xffaa00;
    case 0x0d9488: // Traffic Emerald Jade
      return 0x00f5d4;
    default: {
      // Boost saturation & luminance of any arbitrary paint color
      const c = new THREE.Color(paintHex);
      const hsl = { h: 0, s: 0, l: 0 };
      c.getHSL(hsl);
      c.setHSL(hsl.h, Math.min(1, Math.max(0.85, hsl.s)), 0.56);
      return c.getHex();
    }
  }
}

const UNDERGLOW_VERT = /* glsl */ `
  varying vec2 vLocalPos;
  varying vec3 vWorldPos;
  void main() {
    vLocalPos = position.xz;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const UNDERGLOW_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec2 uHalfCar;
  uniform float uFadeDist;
  uniform float uWetness;
  uniform float uIntensity;
  varying vec2 vLocalPos;
  varying vec3 vWorldPos;

  float ugHash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float ugNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(ugHash(i), ugHash(i + vec2(1.0, 0.0)), f.x),
      mix(ugHash(i + vec2(0.0, 1.0)), ugHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    // Signed distance outside the car footprint rectangle (0 inside/at edge, >0 outward)
    vec2 q = abs(vLocalPos) - uHalfCar;
    float outsideDist = length(max(q, 0.0));
    if (outsideDist >= uFadeDist) discard;

    // Strong crisp glow right next to the car, fading cleanly to 0 within 2.0 metres
    float t = clamp(outsideDist / uFadeDist, 0.0, 1.0);
    float falloff = (1.0 - t) * (1.0 - t);
    float underCore = smoothstep(0.32, -0.18, max(q.x, q.y)) * 0.16;

    // Subtle neon reflection boost inside the same world-space wet patches as RoadMaterial
    float wn = ugNoise(vWorldPos.xz * 0.062) * 0.65 + ugNoise(vWorldPos.xz * 0.19) * 0.35;
    float wetPatch = max(smoothstep(0.54, 0.72, wn) * 0.8, smoothstep(0.36, 0.58, wn) * uWetness);
    float wetBoost = 1.0 + wetPatch * 0.55;

    float alpha = clamp((falloff * 0.34 + underCore) * uIntensity * wetBoost, 0.0, 0.52);
    gl_FragColor = vec4(uColor * alpha, alpha);
  }
`;

export interface NeonUnderglowRig {
  group: THREE.Group;
  colorHex: number;
  light: THREE.PointLight | null;
  poolMat: THREE.ShaderMaterial;
  tubeMat: THREE.MeshBasicMaterial;
  setWetness(wetness: number): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

/**
 * Builds a complete car-matched neon underglow kit:
 * - 4 glowing LED underbody tubes tagged on NEON_BLOOM_LAYER (selective soft bloom!)
 * - Rounded-rectangle GLSL road spill fading sharply to 0 within 2.0 m & boosting inside wet patches
 * - Optional dedicated real THREE.PointLight so asphalt normal relief & wet patches catch real color
 */
export function createNeonUnderglowRig(
  colorHex: number,
  bodyWidth: number,
  bodyLength: number,
  groundOffsetY: number,
  withPointLight: boolean,
): NeonUnderglowRig {
  const group = new THREE.Group();
  const color = new THREE.Color(colorHex);

  const halfW = bodyWidth * 0.44;
  const halfL = bodyLength * 0.41;

  // Invisible-to-main-pass black chassis occluder ONLY on NEON_BLOOM_LAYER so hidden neon tubes
  // never bleed X-ray lines through the car roof, rear glass, or fenders during the bloom pass!
  const occluderGeo = new THREE.BoxGeometry(bodyWidth * 0.92, 0.92, bodyLength * 0.88);
  const occluderMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const occluderMesh = new THREE.Mesh(occluderGeo, occluderMat);
  occluderMesh.position.y = groundOffsetY + 0.54;
  occluderMesh.layers.set(NEON_BLOOM_LAYER);
  group.add(occluderMesh);

  // 1. Slim glowing LED neon tube strips tucked under side skirts, front splitter & rear diffuser
  const tubeMat = new THREE.MeshBasicMaterial({
    color: color.clone().multiplyScalar(1.08),
    transparent: true,
    opacity: 0.92,
  });

  const sideGeo = new THREE.BoxGeometry(0.055, 0.04, bodyLength * 0.54);
  const frontRearGeo = new THREE.BoxGeometry(bodyWidth * 0.62, 0.04, 0.055);
  const tubeY = groundOffsetY + 0.14;

  const tubeL = new THREE.Mesh(sideGeo, tubeMat);
  tubeL.position.set(halfW * 0.9, tubeY, 0);
  const tubeR = new THREE.Mesh(sideGeo, tubeMat);
  tubeR.position.set(-halfW * 0.9, tubeY, 0);
  const tubeF = new THREE.Mesh(frontRearGeo, tubeMat);
  tubeF.position.set(0, tubeY, halfL * 0.9);
  const tubeB = new THREE.Mesh(frontRearGeo, tubeMat);
  tubeB.position.set(0, tubeY, -halfL * 0.9);

  for (const t of [tubeL, tubeR, tubeF, tubeB]) {
    t.layers.enable(NEON_BLOOM_LAYER);
    group.add(t);
  }

  // 2. Road spill plane extending strictly 2.0 m outward around the car footprint
  const poolW = bodyWidth + NEON_FADE_RADIUS_M * 2.0;
  const poolL = bodyLength + NEON_FADE_RADIUS_M * 2.0;
  const poolGeo = new THREE.PlaneGeometry(poolW, poolL, 1, 1);
  poolGeo.rotateX(-Math.PI / 2);

  const poolMat = new THREE.ShaderMaterial({
    vertexShader: UNDERGLOW_VERT,
    fragmentShader: UNDERGLOW_FRAG,
    uniforms: {
      uColor: { value: color.clone() },
      uHalfCar: { value: new THREE.Vector2(halfW, halfL) },
      uFadeDist: { value: NEON_FADE_RADIUS_M },
      uWetness: { value: 0 },
      uIntensity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const poolMesh = new THREE.Mesh(poolGeo, poolMat);
  poolMesh.position.y = groundOffsetY + 0.045;
  // Keep large road spill on normal layer 0 ONLY so bloom stays crisp on the thin LED tubes (zero fog cloud!)
  group.add(poolMesh);

  // 3. Optional real PointLight illuminating cracked asphalt normals & wet-patch speculars
  let light: THREE.PointLight | null = null;
  if (withPointLight) {
    light = new THREE.PointLight(colorHex, 8.5, halfL + NEON_FADE_RADIUS_M + 1.0, 2.2);
    light.position.set(0, groundOffsetY + 0.32, 0);
    light.castShadow = false;
    group.add(light);
  }

  return {
    group,
    colorHex,
    light,
    poolMat,
    tubeMat,
    setWetness(wetness: number): void {
      poolMat.uniforms.uWetness.value = Math.max(0, Math.min(1, wetness));
    },
    setEnabled(enabled: boolean): void {
      group.visible = enabled;
      if (light) light.intensity = enabled ? 8.5 : 0;
    },
    dispose(): void {
      occluderGeo.dispose();
      occluderMat.dispose();
      sideGeo.dispose();
      frontRearGeo.dispose();
      poolGeo.dispose();
      tubeMat.dispose();
      poolMat.dispose();
      group.parent?.remove(group);
    },
  };
}
