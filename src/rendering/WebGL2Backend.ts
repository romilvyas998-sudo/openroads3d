import * as THREE from 'three';
import type { IRendererBackend, RendererCapabilitiesInfo } from './IRendererBackend';
import { NeonBloomPipeline } from './NeonBloomPipeline';

export async function probeWebGPUSupport(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
  try {
    const gpu = (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

/**
 * Reliable WebGL 2 baseline renderer implementing IRendererBackend.
 * Configured with ACES Filmic tone mapping, soft PCF shadows, and context-loss recovery hooks.
 */
export class WebGL2Backend implements IRendererBackend {
  public readonly name = 'WebGL 2' as const;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly capabilities: RendererCapabilitiesInfo;
  private readonly canvas: HTMLCanvasElement;
  private readonly neonBloom: NeonBloomPipeline;
  private lastWidth = 1280;
  private lastHeight = 720;
  private lastPixelRatio = 1;

  constructor(canvas: HTMLCanvasElement, antialias: boolean, maxAnisoHint: number) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias,
      powerPreference: 'high-performance',
      alpha: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.72;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = true;
    this.neonBloom = new NeonBloomPipeline(this.renderer);

    const gl = this.renderer.getContext();
    const maxAnisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), maxAnisoHint);

    this.capabilities = {
      backendName: this.name,
      supportsWebGPU: false,
      maxAnisotropy,
      glContext: gl,
    };

    void probeWebGPUSupport().then((ok) => {
      this.capabilities.supportsWebGPU = ok;
    });
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    this.lastWidth = width;
    this.lastHeight = height;
    this.lastPixelRatio = pixelRatio;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.neonBloom.resize(width, height, pixelRatio);
  }

  public setNeonBloomEnabled(enabled: boolean): void {
    this.neonBloom.enabled = enabled;
    if (enabled) {
      this.neonBloom.resize(this.lastWidth, this.lastHeight, this.lastPixelRatio);
    }
  }

  public setSpeedEffects(enabled: boolean, speedMs: number): void {
    this.neonBloom.speedEffectsEnabled = enabled;
    this.neonBloom.currentSpeedMs = speedMs;
  }

  public setShadowQuality(mapSize: number): void {
    this.renderer.shadowMap.enabled = mapSize > 0;
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.neonBloom.render(scene, camera);
  }

  public compile(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.compile(scene, camera);
  }

  public getRenderInfo(): {
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
  } {
    const mainStats = this.neonBloom.getLastRenderStats();
    return {
      drawCalls: mainStats.drawCalls > 0 ? mainStats.drawCalls : this.renderer.info.render.calls,
      triangles: mainStats.triangles > 0 ? mainStats.triangles : this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
    };
  }

  public onContextLost(cb: () => void): void {
    this.canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        cb();
      },
      false,
    );
  }

  public onContextRestored(cb: () => void): void {
    this.canvas.addEventListener(
      'webglcontextrestored',
      () => {
        cb();
      },
      false,
    );
  }

  public dispose(): void {
    this.neonBloom.dispose();
    this.renderer.dispose();
  }
}
