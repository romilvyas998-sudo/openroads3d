import type { ResolvedQualityTier } from '@/app/AppState';

export interface QualityPreset {
  id: ResolvedQualityTier;
  label: string;
  targetFps: number;
  maxDpr: number;
  baseRenderScale: number;
  minRenderScale: number;
  antialias: boolean;
  drawDistanceM: number;
  terrainSegments: number;
  shadowMapSize: number; // 0 = disabled
  shadowRangeM: number;
  anisotropy: number;
  treeDensityScale: number;
  grassEnabled: boolean;
  weatherParticleCount: number;
  pmremResolution: number;
  maxPhysicsSubsteps: number;
  cloudDetail: number;
  highResTextures: boolean;
  wetReflections: boolean;
  ambientOcclusion: boolean;
  headlightBeams: boolean;
}

export const QUALITY_PRESETS: Record<ResolvedQualityTier, QualityPreset> = {
  'ultra-low': {
    id: 'ultra-low',
    label: 'Ultra-Low',
    targetFps: 30,
    maxDpr: 1.0,
    baseRenderScale: 0.68,
    minRenderScale: 0.55,
    antialias: false,
    drawDistanceM: 880,
    terrainSegments: 16,
    shadowMapSize: 0,
    shadowRangeM: 40,
    anisotropy: 1,
    treeDensityScale: 0.3,
    grassEnabled: false,
    weatherParticleCount: 0,
    pmremResolution: 64,
    maxPhysicsSubsteps: 2,
    cloudDetail: 0,
    highResTextures: false,
    wetReflections: false,
    ambientOcclusion: false,
    headlightBeams: false,
  },
  low: {
    id: 'low',
    label: 'LOW',
    targetFps: 30,
    maxDpr: 1.25,
    baseRenderScale: 0.8,
    minRenderScale: 0.6,
    antialias: false,
    drawDistanceM: 1200,
    terrainSegments: 24,
    shadowMapSize: 512,
    shadowRangeM: 52,
    anisotropy: 2,
    treeDensityScale: 0.55,
    grassEnabled: false,
    weatherParticleCount: 280,
    pmremResolution: 128,
    maxPhysicsSubsteps: 2,
    cloudDetail: 0,
    highResTextures: false,
    wetReflections: false,
    ambientOcclusion: false,
    headlightBeams: false,
  },
  medium: {
    id: 'medium',
    label: 'MEDIUM',
    targetFps: 60,
    maxDpr: 1.5,
    baseRenderScale: 0.92,
    minRenderScale: 0.65,
    antialias: true,
    drawDistanceM: 1600,
    terrainSegments: 32,
    shadowMapSize: 1024,
    shadowRangeM: 86,
    anisotropy: 4,
    treeDensityScale: 0.85,
    grassEnabled: true,
    weatherParticleCount: 950,
    pmremResolution: 128,
    maxPhysicsSubsteps: 3,
    cloudDetail: 1,
    highResTextures: true,
    wetReflections: true,
    ambientOcclusion: true,
    headlightBeams: true,
  },
  high: {
    id: 'high',
    label: 'HIGH',
    targetFps: 60,
    maxDpr: 2.0,
    baseRenderScale: 1.0,
    minRenderScale: 0.72,
    antialias: true,
    drawDistanceM: 2200,
    terrainSegments: 40,
    shadowMapSize: 2048,
    shadowRangeM: 130,
    anisotropy: 8,
    treeDensityScale: 1.15,
    grassEnabled: true,
    weatherParticleCount: 2200,
    pmremResolution: 256,
    maxPhysicsSubsteps: 4,
    cloudDetail: 2,
    highResTextures: true,
    wetReflections: true,
    ambientOcclusion: true,
    headlightBeams: true,
  },
  ultra: {
    id: 'ultra',
    label: 'ULTRA',
    targetFps: 60,
    maxDpr: 2.5,
    baseRenderScale: 1.0,
    minRenderScale: 0.8,
    antialias: true,
    drawDistanceM: 2800,
    terrainSegments: 48,
    shadowMapSize: 4096,
    shadowRangeM: 180,
    anisotropy: 16,
    treeDensityScale: 1.45,
    grassEnabled: true,
    weatherParticleCount: 4000,
    pmremResolution: 256,
    maxPhysicsSubsteps: 4,
    cloudDetail: 2,
    highResTextures: true,
    wetReflections: true,
    ambientOcclusion: true,
    headlightBeams: true,
  },
};

export function detectBestQualityTier(gl?: WebGL2RenderingContext | WebGLRenderingContext | null): ResolvedQualityTier {
  const isTouch =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches);
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const mem =
    typeof navigator !== 'undefined' ? ((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4) : 4;

  let gpuHint = '';
  if (gl) {
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        gpuHint = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
      }
    } catch {
      gpuHint = '';
    }
  }

  const isLowGpu =
    gpuHint.includes('mali-g52') ||
    gpuHint.includes('mali-g57') ||
    gpuHint.includes('adreno 61') ||
    gpuHint.includes('adreno (tm) 61') ||
    gpuHint.includes('adreno 5') ||
    gpuHint.includes('powervr') ||
    gpuHint.includes('swiftshader') ||
    gpuHint.includes('intel(r) uhd') ||
    gpuHint.includes('intel(r) hd');

  const isStrongMobileGpu =
    gpuHint.includes('adreno 7') ||
    gpuHint.includes('adreno (tm) 7') ||
    gpuHint.includes('adreno 8') ||
    gpuHint.includes('adreno (tm) 8') ||
    gpuHint.includes('adreno 65') ||
    gpuHint.includes('adreno 66') ||
    gpuHint.includes('adreno (tm) 65') ||
    gpuHint.includes('adreno (tm) 66') ||
    gpuHint.includes('mali-g7') ||
    gpuHint.includes('immortalis') ||
    gpuHint.includes('xclipse');

  const isHighGpu =
    gpuHint.includes('rtx') ||
    gpuHint.includes('gtx 16') ||
    gpuHint.includes('gtx 10') ||
    gpuHint.includes('rx 6') ||
    gpuHint.includes('rx 7') ||
    gpuHint.includes('radeon pro') ||
    gpuHint.includes('apple m') ||
    isStrongMobileGpu;

  if (isTouch) {
    if (isStrongMobileGpu || (mem >= 8 && cores >= 8 && !isLowGpu)) return 'high';
    if (mem >= 6 && cores >= 6 && !isLowGpu) return 'medium';
    if (mem <= 3 || cores <= 4 || isLowGpu) return 'low';
    return 'medium';
  }

  if (isHighGpu) return 'high';
  if (isLowGpu || mem <= 4) return 'medium';
  return cores >= 8 ? 'high' : 'medium';
}

/**
 * Hysteresis-driven Dynamic Resolution Scaler.
 * Smoothly adapts render scale to sustain target FPS without oscillating.
 */
export class DynamicResolutionScaler {
  public enabled = true;
  public currentScale = 1.0;
  private emaFrameMs = 16.67;
  private overBudgetSeconds = 0;
  private underBudgetSeconds = 0;
  private cooldownSeconds = 3.0;

  public reset(preset: QualityPreset): void {
    this.currentScale = preset.baseRenderScale;
    this.emaFrameMs = 1000 / preset.targetFps;
    this.overBudgetSeconds = 0;
    this.underBudgetSeconds = 0;
    this.cooldownSeconds = 3.0;
  }

  public update(frameDt: number, frameMs: number, preset: QualityPreset): number | null {
    if (!this.enabled) return null;
    if (frameMs > 0 && frameMs < 250) {
      this.emaFrameMs = this.emaFrameMs * 0.92 + frameMs * 0.08;
    }

    if (this.cooldownSeconds > 0) {
      this.cooldownSeconds -= frameDt;
      return null;
    }

    const targetMs = 1000 / preset.targetFps;
    if (this.emaFrameMs > targetMs * 1.18) {
      this.overBudgetSeconds += frameDt;
      this.underBudgetSeconds = 0;
      if (this.overBudgetSeconds >= 2.0 && this.currentScale > preset.minRenderScale + 0.01) {
        this.currentScale = Math.max(preset.minRenderScale, +(this.currentScale - 0.1).toFixed(2));
        this.overBudgetSeconds = 0;
        this.cooldownSeconds = 5.0;
        return this.currentScale;
      }
    } else if (this.emaFrameMs < targetMs * 0.72) {
      this.underBudgetSeconds += frameDt;
      this.overBudgetSeconds = 0;
      if (this.underBudgetSeconds >= 6.0 && this.currentScale < preset.baseRenderScale - 0.01) {
        this.currentScale = Math.min(preset.baseRenderScale, +(this.currentScale + 0.05).toFixed(2));
        this.underBudgetSeconds = 0;
        this.cooldownSeconds = 5.0;
        return this.currentScale;
      }
    } else {
      this.overBudgetSeconds = Math.max(0, this.overBudgetSeconds - frameDt * 0.5);
      this.underBudgetSeconds = Math.max(0, this.underBudgetSeconds - frameDt * 0.5);
    }

    return null;
  }
}
