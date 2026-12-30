import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { clamp } from '@/core/math/mathUtils';
import { NEON_BLOOM_LAYER } from './NeonUnderglow';

/** Pure helper mapping vehicle speed (m/s) to normalized radial motion blur amount (0..1). */
export function computeSpeedBlurAmount(speedMs: number, enabled: boolean): number {
  if (!enabled) return 0;
  // Crisp below 45 km/h (12.5 m/s), dramatic radial rush at 180–240 km/h (50–67 m/s)
  return clamp((Math.abs(speedMs) - 12.5) / 48.0, 0, 1);
}

const COMPOSITE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D uSceneMap;
  uniform sampler2D uBloomMap;
  uniform float uBlurAmount;
  uniform float uBloomEnabled;
  uniform float uExposure;
  varying vec2 vUv;

  vec3 acesToneMap(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec4 baseSample = texture2D(uSceneMap, vUv);
    vec3 col = baseSample.rgb;

    if (uBlurAmount > 0.005) {
      // Radial direction streaming outward from car vanishing point slightly below center
      vec2 center = vec2(0.5, 0.50);
      vec2 dir = vUv - center;
      float dist = length(dir);

      // Keep player's car in the center 100% RAZOR SHARP AND keep upper sky stars crisp!
      vec2 carDelta = (vUv - vec2(0.5, 0.34)) * vec2(1.0, 1.25);
      float carSharpMask = smoothstep(0.16, 0.42, length(carDelta));
      float skySharpMask = 1.0 - smoothstep(0.46, 0.72, vUv.y);

      float edgeMask = carSharpMask * skySharpMask * clamp(dist * 2.1, 0.0, 1.0);
      float strength = uBlurAmount * edgeMask * 0.036;

      if (strength > 0.0005) {
        vec3 acc = col;
        float total = 1.0;
        for (int i = 1; i <= 7; i++) {
          float t = float(i) / 7.0;
          vec2 sampleUv = clamp(vUv - dir * (strength * t), vec2(0.001), vec2(0.999));
          float w = 1.0 - t * 0.45;
          acc += texture2D(uSceneMap, sampleUv).rgb * w;
          total += w;
        }
        col = mix(col, acc / total, clamp(carSharpMask * (0.45 + 0.55 * uBlurAmount), 0.0, 1.0));
      }

      // Subtle high-speed tunnel vignette framing the rushing road
      float vig = 1.0 - smoothstep(0.45, 0.95, dist) * (uBlurAmount * 0.22);
      col *= vig;
    }

    if (uBloomEnabled > 0.5) {
      // Soft clamped bloom sampled strictly from thin LED neon tubes & headlight lens halos
      vec3 bloom = min(texture2D(uBloomMap, vUv).rgb, vec3(1.1));
      col += bloom * 0.44;
    }

    // Apply renderer ACES filmic tone mapping + cinematic contrast & gentle vignette grade
    col = acesToneMap(col * uExposure);
    // Subtle rich saturation boost (+12%) & crisp shadow contrast
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(luma), col, 1.12);
    col = clamp((col - 0.5) * 1.05 + 0.5, vec3(0.0), vec3(1.0));
    float cinemaVig = 1.0 - smoothstep(0.55, 1.05, length(vUv - vec2(0.5))) * 0.14;
    col *= cinemaVig;
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Unified Selective Neon/Headlight Bloom + Speed-Scaled Radial Motion Blur Pipeline.
 * - Road, guardrails, trees & street lamps streak backward at high speed
 * - Player car stays 100% razor sharp via smooth center mask
 * - Selective UnrealBloomPass blooms ONLY NEON_BLOOM_LAYER (neon underglow + headlight halos)
 * - Zero overhead when speed effects are disabled via the single Settings toggle!
 */
export class NeonBloomPipeline {
  public enabled = true;
  public speedEffectsEnabled = true;
  public currentSpeedMs = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private sceneRT: THREE.WebGLRenderTarget | null = null;
  private lastMainDraws = 0;
  private lastMainTris = 0;

  private readonly compositeScene = new THREE.Scene();
  private readonly compositeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly compositeQuad: THREE.Mesh;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly blackColor = new THREE.Color(0x000000);

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: COMPOSITE_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        uSceneMap: { value: null },
        uBloomMap: { value: null },
        uBlurAmount: { value: 0 },
        uBloomEnabled: { value: 1 },
        uExposure: { value: 0.72 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.compositeQuad = new THREE.Mesh(quadGeo, this.compositeMat);
    this.compositeScene.add(this.compositeQuad);
  }

  private ensureTargets(scene: THREE.Scene, camera: THREE.Camera): void {
    const size = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(size);
    const fw = Math.max(128, Math.floor(size.x));
    const fh = Math.max(128, Math.floor(size.y));

    if (!this.sceneRT) {
      this.sceneRT = new THREE.WebGLRenderTarget(fw, fh, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    }

    if (this.composer && this.renderPass) {
      this.renderPass.scene = scene;
      this.renderPass.camera = camera;
      return;
    }

    const bw = Math.max(128, Math.floor(fw * 0.5));
    const bh = Math.max(128, Math.floor(fh * 0.5));
    const bloomRT = new THREE.WebGLRenderTarget(bw, bh, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.composer = new EffectComposer(this.renderer, bloomRT);
    this.composer.renderToScreen = false;

    this.renderPass = new RenderPass(scene, camera);
    // Soft, restrained photographic bloom threshold so neon never floods the screen
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(bw, bh), 0.32, 0.36, 0.45);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    const fw = Math.max(128, Math.floor(width * pixelRatio));
    const fh = Math.max(128, Math.floor(height * pixelRatio));
    if (this.sceneRT) {
      this.sceneRT.setSize(fw, fh);
    }
    if (this.composer && this.bloomPass) {
      const bw = Math.max(128, Math.floor(fw * 0.5));
      const bh = Math.max(128, Math.floor(fh * 0.5));
      this.composer.setSize(bw, bh);
      this.bloomPass.setSize(bw, bh);
    }
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    const blurAmt = computeSpeedBlurAmount(this.currentSpeedMs, this.speedEffectsEnabled);
    const needBloom = this.enabled;
    const needMotionBlur = this.speedEffectsEnabled && blurAmt > 0.005;

    // Fast direct path when neither bloom nor motion blur is needed
    if (!needBloom && !needMotionBlur) {
      this.renderer.render(scene, camera);
      this.lastMainDraws = this.renderer.info.render.calls;
      this.lastMainTris = this.renderer.info.render.triangles;
      return;
    }

    this.ensureTargets(scene, camera);
    if (!this.sceneRT) {
      this.renderer.render(scene, camera);
      return;
    }

    // 1. Render selective bloom layer (neon underglow + headlight bloom halos) over pure black
    if (needBloom && this.composer) {
      const prevBg = scene.background;
      const prevFog = scene.fog;
      const prevMask = camera.layers.mask;
      const prevExposure = this.renderer.toneMappingExposure;

      scene.background = this.blackColor;
      scene.fog = null;
      camera.layers.set(NEON_BLOOM_LAYER);
      this.renderer.toneMappingExposure = 1.0;

      this.composer.render();
      this.compositeMat.uniforms.uBloomMap.value = this.composer.readBuffer.texture;

      scene.background = prevBg;
      scene.fog = prevFog;
      camera.layers.mask = prevMask;
      this.renderer.toneMappingExposure = prevExposure;
    }

    // 2. Render crisp main scene into offscreen RT (capture REAL main-pass stats before 1-quad composite!)
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.autoClear = true;
    this.renderer.render(scene, camera);
    this.lastMainDraws = this.renderer.info.render.calls;
    this.lastMainTris = this.renderer.info.render.triangles;

    // 3. Single fullscreen composite pass: sharp-car radial motion blur + additive selective bloom
    this.compositeMat.uniforms.uSceneMap.value = this.sceneRT.texture;
    this.compositeMat.uniforms.uBlurAmount.value = blurAmt;
    this.compositeMat.uniforms.uBloomEnabled.value = needBloom ? 1 : 0;
    this.compositeMat.uniforms.uExposure.value = this.renderer.toneMappingExposure;

    this.renderer.setRenderTarget(null);
    this.renderer.autoClear = true;
    this.renderer.render(this.compositeScene, this.compositeCam);
    this.renderer.autoClear = prevAutoClear;
  }

  public getLastRenderStats(): { drawCalls: number; triangles: number } {
    return { drawCalls: this.lastMainDraws, triangles: this.lastMainTris };
  }

  public dispose(): void {
    this.compositeQuad.geometry.dispose();
    this.compositeMat.dispose();
    this.sceneRT?.dispose();
    this.sceneRT = null;
    this.bloomPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.renderPass = null;
  }
}
