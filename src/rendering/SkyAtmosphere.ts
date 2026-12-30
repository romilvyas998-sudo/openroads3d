import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '@/core/math/mathUtils';
import type { WeatherId } from '@/app/AppState';
import type { BiomeConfig } from '@/world/terrain/BiomeRegistry';
import {
  CUSTOM_DAY_HDRI_PATH,
  CUSTOM_HDRI_PATH,
  createProceduralNightHdriTexture,
  loadHdriEnvironment,
} from './HdriEnvironment';

/** Returns true when timeOfDayHours falls in bright daytime / sunrise mode. */
export function isDaytimeHours(timeOfDayHours: number): boolean {
  const h = ((timeOfDayHours % 24) + 24) % 24;
  return h >= 6.4 && h <= 18.8;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uGroundColor;
  uniform float uStarIntensity;
  uniform float uHazeStrength;
  uniform float uCloudCoverage;
  uniform float uCloudDetail;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.12);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbmCloud(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vWorldDir);
    vec3 sunD = normalize(uSunDir);
    float up = clamp(d.y, 0.0, 1.0);

    // Rayleigh atmospheric vertical gradient + ozone warmth near sunset
    float grad = pow(up, 0.42);
    vec3 col = mix(uHorizonColor, uZenithColor, grad);

    float cosTheta = max(dot(d, sunD), 0.0);
    float sunsetMask = exp(-pow((sunD.y - 0.05) / 0.18, 2.0));
    float horizonBand = exp(-abs(d.y) * 5.8);
    col += uSunColor * horizonBand * (0.28 * pow(cosTheta, 2.0) + 0.14 * sunsetMask + 0.06 * uHazeStrength);

    // Henyey-Greenstein inspired Mie forward scattering + crisp sun disc
    float g = 0.78;
    float hg = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * cosTheta, 1.5));
    float mie = clamp(hg * 0.28, 0.0, 0.85) + pow(cosTheta, 90.0) * 0.75;
    float disc = smoothstep(0.9991, 0.99965, cosTheta) * 3.4;
    col += uSunColor * (mie + disc) * smoothstep(-0.08, 0.12, sunD.y);

    // Moon disc & soft cool halo at twilight/night
    float moonDot = max(dot(d, -sunD), 0.0);
    float moonHalo = pow(moonDot, 42.0) * 0.26;
    float moonDisc = smoothstep(0.99925, 0.99965, moonDot) * 1.55;
    col += vec3(0.76, 0.86, 1.0) * (moonHalo + moonDisc) * smoothstep(-0.02, -0.22, sunD.y);

    // Animated multi-octave clouds with sunlit silver linings (gated by uCloudDetail)
    if (uCloudDetail > 0.5 && d.y > 0.025) {
      vec2 uv = d.xz / (d.y + 0.16) * 1.25 + vec2(uTime * 0.014, uTime * 0.005);
      float c = uCloudDetail > 1.5
        ? fbmCloud(uv)
        : (vnoise(uv) * 0.65 + vnoise(uv * 2.15 + vec2(uTime * 0.008)) * 0.35);

      float thresh = mix(0.62, 0.22, uCloudCoverage);
      float density = smoothstep(thresh, thresh + 0.34, c);
      float cloudFade = smoothstep(0.025, 0.22, d.y) * (1.0 - smoothstep(0.88, 1.0, d.y) * 0.2);

      // Sunlit cloud top vs shadowed cloud belly
      float cLit = vnoise(uv + sunD.xz * 0.22);
      float shade = clamp(0.45 + (c - cLit) * 2.2, 0.25, 1.0);
      vec3 litBase = mix(uHorizonColor * 0.88, vec3(1.0) * (0.48 + 0.52 * max(sunD.y, 0.0)), 0.72);
      vec3 cloudCol = mix(litBase * 0.58, litBase, shade);
      // Warm sunset underside + bright forward silver lining
      cloudCol += uSunColor * (pow(cosTheta, 6.0) * 0.38 + sunsetMask * 0.24 * (1.0 - shade));
      col = mix(col, cloudCol, density * cloudFade * clamp(0.32 + uCloudCoverage * 0.62, 0.0, 0.92));
    }

    // Crisp night starfield
    if (uStarIntensity > 0.01 && d.y > 0.03) {
      vec3 sp = floor(d * 240.0);
      float st = hash31(sp);
      if (st > 0.994) {
        float twinkle = 0.7 + 0.3 * sin(uTime * 2.5 + st * 900.0);
        col += vec3(0.9, 0.95, 1.0) * uStarIntensity * twinkle * smoothstep(0.03, 0.35, d.y);
      }
    }

    // Ground bounce below horizon
    if (d.y < 0.0) {
      col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, d.y));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Dynamic atmospheric sky with Rayleigh/Mie scattering, animated FBM clouds,
 * sun/moon lighting, golden-hour & night eye adaptation, aerial fog, and throttled PMREM baking.
 */
export class SkyAtmosphere {
  public readonly skyMesh: THREE.Mesh;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;
  public readonly sunDir = new THREE.Vector3(0.4, 0.6, 0.5).normalize();
  public readonly horizonColor = new THREE.Color(0x1d2840);
  public hdriMode = true;
  public hdriSource: 'custom' | 'procedural' | 'none' = 'none';
  public readonly exposureNight = 0.78;
  public readonly exposureDay = 0.90;

  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly skyScene = new THREE.Scene();
  private readonly pmremSkyMesh: THREE.Mesh;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly sceneRef: THREE.Scene;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private hdriBgTex: THREE.Texture | null = null;
  private hdriEnvRT: THREE.WebGLRenderTarget | null = null;
  private dayHdriBgTex: THREE.Texture | null = null;
  private dayHdriEnvRT: THREE.WebGLRenderTarget | null = null;
  private activeHdriSlot: 'day' | 'night' | 'none' = 'none';
  private lastPmremKey = '';

  private readonly zenithDay = new THREE.Color();
  private readonly horizonDay = new THREE.Color();
  private readonly zenithSunset = new THREE.Color(0x283a70);
  private readonly horizonSunset = new THREE.Color(0xf29659);
  private readonly zenithNight = new THREE.Color(0x050914);
  private readonly horizonNight = new THREE.Color(0x131d36);
  private readonly overcastGray = new THREE.Color(0x9aa4b0);
  private readonly tmpZenith = new THREE.Color();
  private readonly tmpHorizon = new THREE.Color();
  private readonly tmpSunCol = new THREE.Color();
  // Pre-allocated tint colors (ZERO per-frame heap allocations!)
  private readonly sunsetSunTint = new THREE.Color(0xff9248);
  private readonly rainZenithTint = new THREE.Color(0x4e5c6c);
  private readonly rainHorizonTint = new THREE.Color(0x74828f);
  private readonly snowZenithTint = new THREE.Color(0xb8c6d4);
  private readonly snowHorizonTint = new THREE.Color(0xd2dde6);

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, biome: BiomeConfig) {
    this.renderer = renderer;
    this.sceneRef = scene;
    this.uniforms = {
      uSunDir: { value: this.sunDir.clone() },
      uZenithColor: { value: new THREE.Color(biome.skyZenithDay) },
      uHorizonColor: { value: new THREE.Color(biome.skyHorizonDay) },
      uSunColor: { value: new THREE.Color(0xfff4d6) },
      uGroundColor: { value: new THREE.Color(0x2a2f35) },
      uStarIntensity: { value: 0 },
      uHazeStrength: { value: 0.45 },
      uCloudCoverage: { value: 0.38 },
      uCloudDetail: { value: 1 },
      uTime: { value: 0 },
    };

    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    const geo = new THREE.SphereGeometry(3200, 32, 20);
    this.skyMesh = new THREE.Mesh(geo, mat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -100;
    scene.add(this.skyMesh);

    this.pmremSkyMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 16, 12), mat);
    this.skyScene.add(this.pmremSkyMesh);
    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();

    this.sunLight = new THREE.DirectionalLight(0xfff3d8, 2.8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.bias = -0.00042;
    this.sunLight.shadow.normalBias = 0.04;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xbdd5ea, 0x3b4135, 0.9);
    scene.add(this.hemiLight);

    this.fog = new THREE.FogExp2(0x1b253a, 0.00095);
    scene.fog = this.fog;

    // Immediately build procedural late-evening/night HDRI so frame 1 has true reflections & sky
    this.installProceduralHdri();
    this.setBiome(biome);
  }

  private installProceduralHdri(): void {
    const tex = createProceduralNightHdriTexture(512, 256);
    const rt = this.pmremGenerator.fromEquirectangular(tex);
    if (this.hdriBgTex) this.hdriBgTex.dispose();
    if (this.hdriEnvRT) this.hdriEnvRT.dispose();
    this.hdriBgTex = tex;
    this.hdriEnvRT = rt;
    this.hdriSource = 'procedural';
    this.applyHdriToScene();
  }

  private applyHdriSlot(slot: 'day' | 'night'): void {
    if (!this.hdriMode) return;
    if (slot === 'day' && this.dayHdriBgTex && this.dayHdriEnvRT) {
      if (this.activeHdriSlot !== 'day') {
        this.activeHdriSlot = 'day';
        this.skyMesh.visible = false;
        this.sceneRef.background = this.dayHdriBgTex;
        this.sceneRef.environment = this.dayHdriEnvRT.texture;
      }
      this.sceneRef.backgroundIntensity = 1.0;
      this.sceneRef.environmentIntensity = 1.15;
      this.renderer.toneMappingExposure = this.exposureDay;
      return;
    }
    if (this.hdriBgTex && this.hdriEnvRT) {
      if (this.activeHdriSlot !== 'night') {
        this.activeHdriSlot = 'night';
        this.skyMesh.visible = false;
        this.sceneRef.background = this.hdriBgTex;
        this.sceneRef.environment = this.hdriEnvRT.texture;
      }
      this.sceneRef.backgroundIntensity = 0.9;
      this.sceneRef.environmentIntensity = 1.15;
      this.renderer.toneMappingExposure = this.exposureNight;
    }
  }

  private applyHdriToScene(): void {
    this.applyHdriSlot('night');
  }

  /** Loads the daytime/sunrise `.hdr` file (Spruit Sunrise 2K) for crisp Day Mode reflections & sky. */
  public async loadDayHdri(path: string | null = CUSTOM_DAY_HDRI_PATH): Promise<'custom' | 'none'> {
    if (!path) return 'none';
    const result = await loadHdriEnvironment(this.renderer, path);
    if (result.source === 'custom') {
      if (this.dayHdriBgTex) this.dayHdriBgTex.dispose();
      if (this.dayHdriEnvRT) this.dayHdriEnvRT.dispose();
      this.dayHdriBgTex = result.backgroundTexture;
      this.dayHdriEnvRT = result.environmentRenderTarget;
      this.activeHdriSlot = 'none'; // force clean rebind on next frame if currently daytime
      return 'custom';
    }
    result.backgroundTexture.dispose();
    result.environmentRenderTarget.dispose();
    return 'none';
  }

  /**
   * Loads a custom `.hdr` equirectangular file (set `CUSTOM_HDRI_PATH` in HdriEnvironment.ts)
   * as BOTH `scene.background` and `scene.environment`, keeping the procedural night HDRI
   * active if null or if loading fails.
   */
  public async loadCustomHdri(path: string | null = CUSTOM_HDRI_PATH): Promise<'custom' | 'procedural'> {
    if (!path) return this.hdriSource === 'custom' ? 'custom' : 'procedural';
    const result = await loadHdriEnvironment(this.renderer, path);
    if (result.source === 'custom') {
      if (this.hdriBgTex) this.hdriBgTex.dispose();
      if (this.hdriEnvRT) this.hdriEnvRT.dispose();
      this.hdriBgTex = result.backgroundTexture;
      this.hdriEnvRT = result.environmentRenderTarget;
      this.hdriSource = 'custom';
      this.applyHdriToScene();
    } else {
      result.backgroundTexture.dispose();
      result.environmentRenderTarget.dispose();
    }
    return result.source;
  }

  public setBiome(biome: BiomeConfig): void {
    this.zenithDay.setHex(biome.skyZenithDay);
    this.horizonDay.setHex(biome.skyHorizonDay);
    (this.uniforms.uGroundColor.value as THREE.Color).setHex(biome.grassColor).multiplyScalar(0.45);
    this.lastPmremKey = '';
  }

  public setCloudDetail(detail: number): void {
    this.uniforms.uCloudDetail.value = detail;
  }

  public update(
    scene: THREE.Scene,
    timeOfDayHours: number,
    weather: WeatherId,
    elapsedTime: number,
    cameraPos: THREE.Vector3,
    forcePmrem = false,
  ): { isDark: boolean; sunElevation: number } {
    this.skyMesh.position.copy(cameraPos);
    this.uniforms.uTime.value = elapsedTime;

    // Dual HDRI Environment Mode: Spruit Sunrise 2K (Day Mode) <-> Aarfontein Night 2K (Night Mode)
    if (this.hdriMode && (this.hdriBgTex || this.dayHdriBgTex)) {
      const wantDay = isDaytimeHours(timeOfDayHours);
      if (wantDay && this.dayHdriBgTex && this.dayHdriEnvRT) {
        this.applyHdriSlot('day');
        // Low golden-hour key sunlight for crisp directional shadows & dramatic depth contrast!
        this.sunDir.set(0.62, 0.36, 0.7).normalize();
        this.sunLight.color.setHex(0xffe8be);
        this.sunLight.intensity = weather === 'rain' ? 1.25 : weather === 'fog' ? 1.15 : weather === 'overcast' ? 1.45 : 3.15;
        this.hemiLight.color.setHex(0xaec8ea);
        this.hemiLight.groundColor.setHex(0x3a3730);
        this.hemiLight.intensity = weather === 'snow' ? 0.78 : 0.54;

        let fogColorHex = 0xd4cfc7;
        let fogDensity = 0.00042;
        let exposure = this.exposureDay;
        if (weather === 'overcast') {
          fogColorHex = 0xb6c0cb;
          fogDensity = 0.00085;
          exposure = 0.96;
        } else if (weather === 'fog') {
          fogColorHex = 0xc8d2dc;
          fogDensity = 0.0026;
          exposure = 0.95;
        } else if (weather === 'rain') {
          fogColorHex = 0x8d9aa8;
          fogDensity = 0.00135;
          exposure = 0.9;
        } else if (weather === 'snow') {
          fogColorHex = 0xdbe4ee;
          fogDensity = 0.0014;
          exposure = 1.05;
        }
        this.horizonColor.setHex(fogColorHex);
        this.fog.color.setHex(fogColorHex);
        this.fog.density = fogDensity;
        this.renderer.toneMappingExposure = exposure;

        return { isDark: false, sunElevation: 0.52 };
      }

      if (this.hdriBgTex && this.hdriEnvRT) {
        this.applyHdriSlot('night');
        this.sunDir.set(0.46, 0.34, 0.82).normalize();
        this.sunLight.color.setHex(0x9ab8f0);
        this.sunLight.intensity = weather === 'rain' ? 0.38 : weather === 'fog' ? 0.32 : 0.62;
        this.hemiLight.color.setHex(0x2d3f68);
        this.hemiLight.groundColor.setHex(0x14161f);
        this.hemiLight.intensity = weather === 'snow' ? 0.56 : 0.44;

        // Soft atmospheric horizon fog tailored to night/evening HDRI
        let fogColorHex = 0x1b253a;
        let fogDensity = 0.00095;
        let exposure = this.exposureNight;
        if (weather === 'overcast') {
          fogColorHex = 0x1c2332;
          fogDensity = 0.00125;
          exposure = 0.68;
        } else if (weather === 'fog') {
          fogColorHex = 0x263147;
          fogDensity = 0.00285;
          exposure = 0.66;
        } else if (weather === 'rain') {
          fogColorHex = 0x161f30;
          fogDensity = 0.00165;
          exposure = 0.68;
        } else if (weather === 'snow') {
          fogColorHex = 0x2c374f;
          fogDensity = 0.00155;
          exposure = 0.78;
        }
        this.horizonColor.setHex(fogColorHex);
        this.fog.color.setHex(fogColorHex);
        this.fog.density = fogDensity;
        this.renderer.toneMappingExposure = exposure;

        return { isDark: true, sunElevation: -0.22 };
      }
    }

    this.skyMesh.visible = true;
    const angle = ((timeOfDayHours - 6) / 24) * Math.PI * 2;
    const sunElev = Math.sin(angle);
    const sunAzim = Math.cos(angle);
    this.sunDir.set(sunAzim * 0.78, sunElev, 0.42).normalize();
    (this.uniforms.uSunDir.value as THREE.Vector3).copy(this.sunDir);

    const dayFactor = smoothstep(-0.08, 0.25, sunElev);
    const sunsetFactor = Math.exp(-Math.pow((sunElev - 0.05) / 0.16, 2));
    const nightFactor = 1 - smoothstep(-0.18, 0.02, sunElev);

    this.tmpZenith.copy(this.zenithNight).lerp(this.zenithDay, dayFactor).lerp(this.zenithSunset, sunsetFactor * 0.58);
    this.tmpHorizon.copy(this.horizonNight).lerp(this.horizonDay, dayFactor).lerp(this.horizonSunset, sunsetFactor * 0.82);

    this.tmpSunCol.setHex(0xfff5e4).lerp(this.sunsetSunTint, clamp(sunsetFactor * 0.92, 0, 1));
    if (sunElev < -0.05) {
      this.tmpSunCol.setHex(0x88a8dd);
    }

    let fogDensity = 0.00052;
    let hazeStrength = 0.42;
    let cloudCoverage = 0.34;
    let sunIntensityMult = 1.0;

    if (weather === 'overcast') {
      this.tmpZenith.lerp(this.overcastGray, 0.64 * dayFactor + 0.1);
      this.tmpHorizon.lerp(this.overcastGray, 0.6 * dayFactor + 0.1);
      fogDensity = 0.00088;
      hazeStrength = 0.92;
      cloudCoverage = 0.84;
      sunIntensityMult = 0.42;
    } else if (weather === 'fog') {
      this.tmpZenith.lerp(this.overcastGray, 0.78 * dayFactor + 0.12);
      this.tmpHorizon.lerp(this.overcastGray, 0.72 * dayFactor + 0.12);
      fogDensity = 0.0029;
      hazeStrength = 1.0;
      cloudCoverage = 0.76;
      sunIntensityMult = 0.3;
    } else if (weather === 'rain') {
      this.tmpZenith.lerp(this.rainZenithTint, 0.76 * dayFactor + 0.25);
      this.tmpHorizon.lerp(this.rainHorizonTint, 0.74 * dayFactor + 0.2);
      fogDensity = 0.00148;
      hazeStrength = 0.98;
      cloudCoverage = 0.92;
      sunIntensityMult = 0.32;
    } else if (weather === 'snow') {
      this.tmpZenith.lerp(this.snowZenithTint, 0.7 * dayFactor + 0.15);
      this.tmpHorizon.lerp(this.snowHorizonTint, 0.74 * dayFactor + 0.15);
      fogDensity = 0.00168;
      hazeStrength = 0.92;
      cloudCoverage = 0.86;
      sunIntensityMult = 0.48;
    }

    (this.uniforms.uZenithColor.value as THREE.Color).copy(this.tmpZenith);
    (this.uniforms.uHorizonColor.value as THREE.Color).copy(this.tmpHorizon);
    (this.uniforms.uSunColor.value as THREE.Color).copy(this.tmpSunCol);
    this.horizonColor.copy(this.tmpHorizon);
    this.uniforms.uStarIntensity.value = nightFactor * (weather === 'clear' ? 0.95 : 0.08);
    this.uniforms.uHazeStrength.value = hazeStrength;
    this.uniforms.uCloudCoverage.value = cloudCoverage;

    const lightIntensity =
      sunElev > -0.04
        ? lerp(0.55, 2.95, dayFactor) * sunIntensityMult
        : 0.46 * (weather === 'clear' ? 1.0 : 0.55);
    this.sunLight.color.copy(this.tmpSunCol);
    this.sunLight.intensity = lightIntensity;

    // Subtle exposure eye-adaptation: crisper noon, softly lifted dusk/night
    this.renderer.toneMappingExposure = lerp(1.18, 1.0, dayFactor);

    this.hemiLight.color.copy(this.tmpHorizon);
    this.hemiLight.intensity = lerp(0.32, 1.08, dayFactor) * (weather === 'overcast' || weather === 'rain' ? 1.15 : 1.0);

    this.fog.color.copy(this.tmpHorizon);
    this.fog.density = fogDensity;

    const pmremKey = `${Math.round(timeOfDayHours * 4)}|${weather}`;
    if (forcePmrem || pmremKey !== this.lastPmremKey) {
      this.lastPmremKey = pmremKey;
      const prev = this.envRT;
      this.envRT = this.pmremGenerator.fromScene(this.skyScene, 0.03);
      scene.environment = this.envRT.texture;
      if (prev) prev.dispose();
    }

    return {
      isDark: sunElev < 0.08 || weather === 'fog' || weather === 'rain',
      sunElevation: sunElev,
    };
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.pmremSkyMesh.geometry.dispose();
    if (this.envRT) this.envRT.dispose();
    if (this.hdriBgTex) this.hdriBgTex.dispose();
    if (this.hdriEnvRT) this.hdriEnvRT.dispose();
    if (this.dayHdriBgTex) this.dayHdriBgTex.dispose();
    if (this.dayHdriEnvRT) this.dayHdriEnvRT.dispose();
    this.pmremGenerator.dispose();
  }
}
