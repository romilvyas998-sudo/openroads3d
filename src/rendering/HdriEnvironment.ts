import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { clamp, lerp, smoothstep } from '@/core/math/mathUtils';

/**
 * ╔════════════════════════════════════════════════════════════════════════╗
 * ║  CUSTOM .HDR / .EXR FILE DROP-IN LOCATION                              ║
 * ║                                                                        ║
 * ║  To use your own night or late-evening HDRI:                           ║
 * ║   1. Copy your .hdr or .exr file into:  public/hdri/your-night-sky.hdr ║
 * ║      (Recommended: 1K or 2K .hdr for fast PC & Android loading —       ║
 * ║       free night HDRIs: https://polyhaven.com/hdris/night)             ║
 * ║   2. Set CUSTOM_HDRI_PATH below to:  '/hdri/your-night-sky.hdr'        ║
 * ║      (or '.exr' — EXRLoader is automatically selected by extension!)     ║
 * ║                                                                        ║
 * ║  While set to null (or if the file fails to load), OpenRoads3D         ║
 * ║  generates a high-dynamic-range procedural late-evening/night HDRI     ║
 * ║  automatically so reflections & sky work 100% offline out of the box.  ║
 * ╚════════════════════════════════════════════════════════════════════════╝
 */
export const CUSTOM_HDRI_PATH: string | null = '/hdri/aarfontein_night_2k.hdr';
/** Daytime / sunrise HDRI equirectangular environment (neon lights turn OFF automatically in Day mode). */
export const CUSTOM_DAY_HDRI_PATH: string | null = '/hdri/spruit_sunrise_2k.hdr';

/**
 * Pure HDRI equirectangular pixel generator producing a rich late-evening / night sky
 * with deep indigo zenith, twilight horizon glow, warm sunset ember band, moonlight halo,
 * subtle distant city light-pollution domes, and pinpoint HDR stars for crisp car reflections.
 *
 * Works identically in browser WebGL 2 and headless Node/Vitest tests.
 */
export function generateNightHdriPixels(width = 512, height = 256): Float32Array {
  const data = new Float32Array(width * height * 4);

  // Moon positioned high-right slightly ahead for striking hood & roof speculars
  const moonDir = new THREE.Vector3(0.46, 0.34, 0.82).normalize();
  // Fading late-evening twilight ember glow near opposite horizon
  const duskDir = new THREE.Vector3(-0.62, 0.04, 0.78).normalize();

  const hash2 = (x: number, y: number): number => {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return h - Math.floor(h);
  };

  for (let y = 0; y < height; y++) {
    // v = 0 (bottom / ground) .. 1 (top / zenith) in Three.js DataTexture layout
    const v = (y + 0.5) / height;
    const phi = (v - 0.5) * Math.PI; // -pi/2 .. +pi/2
    const cosPhi = Math.cos(phi);
    const dy = Math.sin(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const dx = Math.cos(theta) * cosPhi;
      const dz = Math.sin(theta) * cosPhi;

      const idx = (y * width + x) * 4;

      let r = 0;
      let g = 0;
      let b = 0;

      if (dy >= 0) {
        // 1. Deep night-to-twilight vertical sky gradient
        const grad = Math.pow(dy, 0.45);
        // Zenith: deep midnight navy-indigo
        const zr = 0.018;
        const zg = 0.032;
        const zb = 0.088;
        // Horizon: cool late-evening slate blue-violet
        const hr = 0.14;
        const hg = 0.17;
        const hb = 0.30;
        r = lerp(hr, zr, grad);
        g = lerp(hg, zg, grad);
        b = lerp(hb, zb, grad);

        // 2. Late-evening warm ember band tucked low on the horizon
        const duskDot = Math.max(0, dx * duskDir.x + dy * duskDir.y + dz * duskDir.z);
        const horizonBand = Math.exp(-dy * 8.5);
        const duskGlow = horizonBand * Math.pow(duskDot, 2.2);
        r += duskGlow * 1.45;
        g += duskGlow * 0.56;
        b += duskGlow * 0.28;

        // Secondary soft violet-magenta twilight band ringing the horizon
        const twilightRing = Math.exp(-dy * 12.0) * 0.26;
        r += twilightRing * 0.55;
        g += twilightRing * 0.36;
        b += twilightRing * 0.72;

        // 3. Soft distant amber city light domes reflected nicely on car fenders
        const cityAz = Math.max(0, Math.sin(theta * 3.0 + 0.8) * 0.5 + 0.5);
        const cityGlow = Math.exp(-dy * 18.0) * Math.pow(cityAz, 3.0) * 0.42;
        r += cityGlow * 1.15;
        g += cityGlow * 0.68;
        b += cityGlow * 0.34;

        // 4. HDR Moon disc & crisp atmospheric scattering halo
        const moonDot = Math.max(0, dx * moonDir.x + dy * moonDir.y + dz * moonDir.z);
        const moonHalo = Math.pow(moonDot, 16.0) * 0.42 + Math.pow(moonDot, 96.0) * 0.95;
        const moonDisc = smoothstep(0.9978, 0.9991, moonDot) * 9.0;
        r += (moonHalo + moonDisc) * 0.82;
        g += (moonHalo + moonDisc) * 0.91;
        b += (moonHalo + moonDisc) * 1.12;

        // 5. High-altitude wispy evening clouds lit subtly from below
        if (dy > 0.03) {
          const cx = dx / (dy + 0.18);
          const cz = dz / (dy + 0.18);
          const wave =
            Math.sin(cx * 3.4 + cz * 1.9) * Math.cos(cz * 2.8 - cx * 1.1) * 0.5 +
            Math.sin(cx * 7.2 - cz * 4.5) * 0.25;
          const cloudMask = smoothstep(0.18, 0.65, wave) * smoothstep(0.03, 0.2, dy) * (1 - dy * 0.45);
          const cCol = 0.06 + duskGlow * 0.32 + moonHalo * 0.22;
          r += cloudMask * cCol * 1.05;
          g += cloudMask * cCol * 0.92;
          b += cloudMask * cCol * 1.25;
        }

        // 6. HDR pinpoint stars above the horizon haze
        if (dy > 0.12) {
          const sh = hash2(x, y);
          if (sh > 0.9968) {
            const starMag = (sh - 0.9968) / (1 - 0.9968);
            const boost = (1.6 + starMag * 4.5) * smoothstep(0.12, 0.42, dy);
            r += boost * 0.88;
            g += boost * 0.94;
            b += boost * 1.12;
          }
        }
      } else {
        // Below horizon: dark asphalt/terrain bounce with subtle warm horizon rim
        const gGrad = clamp(-dy / 0.35, 0, 1);
        r = lerp(0.09, 0.015, gGrad);
        g = lerp(0.09, 0.018, gGrad);
        b = lerp(0.14, 0.032, gGrad);
      }

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  return data;
}

/** Builds a ready-to-use Three.js equirectangular HDR DataTexture from our procedural generator. */
export function createProceduralNightHdriTexture(width = 512, height = 256): THREE.DataTexture {
  const pixels = generateNightHdriPixels(width, height);
  const tex = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export interface HdriLoadResult {
  backgroundTexture: THREE.Texture;
  environmentRenderTarget: THREE.WebGLRenderTarget;
  source: 'custom' | 'procedural';
}

/**
 * Loads either the user's custom `.hdr` (RGBELoader) or `.exr` (EXRLoader) equirectangular
 * file, or falls back cleanly to the built-in procedural HDR late-evening/night sky.
 */
export async function loadHdriEnvironment(
  renderer: THREE.WebGLRenderer,
  customPath: string | null = CUSTOM_HDRI_PATH,
): Promise<HdriLoadResult> {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  if (customPath) {
    try {
      const isExr = customPath.toLowerCase().split('?')[0].endsWith('.exr');
      const loader = isExr ? new EXRLoader() : new RGBELoader();
      const hdrTex = await loader.loadAsync(customPath);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      hdrTex.needsUpdate = true;
      const envRT = pmrem.fromEquirectangular(hdrTex);
      pmrem.dispose();
      return {
        backgroundTexture: hdrTex,
        environmentRenderTarget: envRT,
        source: 'custom',
      };
    } catch (err) {
      console.warn(
        `[OpenRoads3D] Could not load custom HDRI at "${customPath}". Falling back to procedural night HDRI.`,
        err,
      );
    }
  }

  const procTex = createProceduralNightHdriTexture(512, 256);
  const envRT = pmrem.fromEquirectangular(procTex);
  pmrem.dispose();
  return {
    backgroundTexture: procTex,
    environmentRenderTarget: envRT,
    source: 'procedural',
  };
}
