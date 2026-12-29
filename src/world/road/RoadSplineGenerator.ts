import { clamp, lerp, smoothstep, wrapAngle } from '@/core/math/mathUtils';
import { fbm2D } from '@/core/noise/SeededRandom';
import type { BiomeConfig } from '@/world/terrain/BiomeRegistry';
import { computeHighwaySection } from './RoadNetwork';

export interface RoadSample {
  /** Arc-length distance along road in meters (always >= 0). */
  s: number;
  /** World double-precision coordinates. */
  x: number;
  y: number;
  z: number;
  /** Forward unit tangent vector (normalized in XZ). */
  tx: number;
  ty: number;
  tz: number;
  /** Right-hand unit vector perpendicular to tangent in XZ plane. */
  rx: number;
  rz: number;
  /** Heading yaw angle in radians (atan2(tx, tz)). */
  heading: number;
  /** Signed curvature (rad/m) used for banking & autodrive speed planning. */
  curvature: number;
  /** Bank/superelevation roll angle in radians. */
  bank: number;
  /** Slope dy/ds. */
  grade: number;
  /** Width of paved surface at this station. */
  width: number;
  /** Width of gravel shoulder on each side. */
  shoulderWidth: number;
}

/**
 * Pure deterministic endless Road Spine generator parameterized by arc length s.
 * Generates smooth winding roads with bounded curvature, banking, and elevation.
 * Runs identically in main thread, Web Workers, and Vitest unit tests.
 */
export class RoadSplineGenerator {
  public readonly stepM = 4.0;
  public readonly seed: number;
  public readonly biome: BiomeConfig;

  private readonly samples: RoadSample[] = [];
  private headingState = 0;
  private xState = 0;
  private yState = 0;
  private zState = 0;
  private curvatureState = 0;
  private targetCurvature = 0;
  private curveTimer = 0;

  constructor(seed: number, biome: BiomeConfig) {
    this.seed = seed >>> 0;
    this.biome = biome;
    this.initOrigin();
  }

  private initOrigin(): void {
    this.samples.length = 0;
    this.headingState = 0;
    this.xState = 0;
    this.zState = 0;
    this.curvatureState = 0;
    this.targetCurvature = 0;
    this.curveTimer = 140; // Start with a welcoming straight/gentle curve
    this.yState = this.computeTargetElevation(0, 0, 0);

    const first: RoadSample = {
      s: 0,
      x: 0,
      y: this.yState,
      z: 0,
      tx: 0,
      ty: 0,
      tz: 1,
      rx: -1,
      rz: 0,
      heading: 0,
      curvature: 0,
      bank: 0,
      grade: 0,
      width: computeHighwaySection(0, this.biome).widthM,
      shoulderWidth: this.biome.shoulderWidth,
    };
    this.samples.push(first);
    this.ensureGeneratedTo(1600);
  }

  /**
   * Computes smooth macro elevation for the road corridor based on world coords.
   * Keeps coastal roads gracefully above the water plane.
   */
  public computeTargetElevation(wx: number, wz: number, s: number): number {
    const b = this.biome;
    const macro = fbm2D(wx * 0.00055, wz * 0.00055, this.seed + 71, 3, 2.0, 0.5);
    const wave = Math.sin(s * 0.0014 + (this.seed & 255) * 0.1) * (b.hillAmp * 0.38);
    let h = b.baseHeight + macro * (b.hillAmp * 1.15) + wave;

    if (b.id === 'coastal') {
      // Gentle cliff elevation above the ocean
      h = Math.max(b.waterLevel + 10, Math.min(b.waterLevel + 42, h + 10));
    } else if (b.id === 'alpine') {
      h = Math.max(4, h + 6);
    } else if (b.id === 'desert') {
      h = Math.max(2, h * 0.72 + 6);
    } else if (b.id === 'urban') {
      // Smoothly level city boulevard
      h = b.baseHeight + Math.sin(s * 0.0008) * 1.4;
    } else if (b.id === 'tropical') {
      h = Math.max(b.waterLevel + 5, h + 2);
    }
    return h;
  }

  public ensureGeneratedTo(maxS: number): void {
    while (this.getMaxS() < maxS) {
      this.appendNextSample();
    }
  }

  public getMaxS(): number {
    return this.samples.length > 0 ? this.samples[this.samples.length - 1].s : 0;
  }

  public getSampleCount(): number {
    return this.samples.length;
  }

  public getSampleAtIndex(i: number): RoadSample {
    return this.samples[i];
  }

  private appendNextSample(): void {
    const prev = this.samples[this.samples.length - 1];
    const s = prev.s + this.stepM;

    // Deterministic macro steering wave + pseudo-random corner sections
    this.curveTimer -= this.stepM;
    if (this.curveTimer <= 0) {
      const segIdx = Math.floor(s / 18);
      const r1 = fbm2D(segIdx * 0.37, 1.3, this.seed + 901, 2);
      const r2 = fbm2D(segIdx * 0.19, 4.7, this.seed + 1303, 2);

      // Gentle straights mixed with sweeping bends
      const bendStrength = Math.abs(r2) < 0.16 ? 0 : Math.sign(r1) * Math.pow(Math.abs(r1), 0.8);
      // Slight gentle pull so road never spirals tightly back over itself too often
      const driftCorrection = clamp(-wrapAngle(this.headingState) * 0.0045, -0.003, 0.003);
      this.targetCurvature = clamp(
        bendStrength * this.biome.maxCurvature + driftCorrection,
        -this.biome.maxCurvature,
        this.biome.maxCurvature,
      );
      this.curveTimer = 56 + Math.abs(r2) * 140;
    }

    // Smooth clothoid-like curvature ramp
    const curveAlpha = 1 - Math.exp(-this.stepM / 34);
    this.curvatureState = lerp(this.curvatureState, this.targetCurvature, curveAlpha);

    // Keep global heading roughly flowing +Z (±65 deg) so road never self-intersects
    if (this.headingState > 1.05 && this.curvatureState > 0) {
      this.targetCurvature = -this.biome.maxCurvature * 0.65;
    } else if (this.headingState < -1.05 && this.curvatureState < 0) {
      this.targetCurvature = this.biome.maxCurvature * 0.65;
    }

    this.headingState += this.curvatureState * this.stepM;

    const tx = Math.sin(this.headingState);
    const tz = Math.cos(this.headingState);

    this.xState += tx * this.stepM;
    this.zState += tz * this.stepM;

    // Elevation with grade clamping
    const targetY = this.computeTargetElevation(this.xState, this.zState, s);
    const rawGrade = (targetY - this.yState) / 28;
    const clampedGrade = clamp(rawGrade, -this.biome.maxGrade, this.biome.maxGrade);
    const smoothGrade = lerp(prev.grade, clampedGrade, 0.14);
    this.yState += smoothGrade * this.stepM;

    // Update previous tangent vertical slope cleanly
    const rx = -tz;
    const rz = tx;
    const invLen = 1 / Math.hypot(1, smoothGrade);
    const ty = smoothGrade * invLen;

    // Realistic gentle superelevation banking on faster curves
    const bank = clamp(this.curvatureState * 9.0, -0.075, 0.075);

    this.samples.push({
      s,
      x: this.xState,
      y: this.yState,
      z: this.zState,
      tx: tx * invLen,
      ty,
      tz: tz * invLen,
      rx,
      rz,
      heading: this.headingState,
      curvature: this.curvatureState,
      bank,
      grade: smoothGrade,
      width: computeHighwaySection(s, this.biome).widthM,
      shoulderWidth: this.biome.shoulderWidth,
    });
  }

  /** Interpolated road sample at arbitrary arc length s >= 0. */
  public sampleAtS(s: number, out?: RoadSample): RoadSample {
    const clampedS = Math.max(0, s);
    if (clampedS + 20 > this.getMaxS()) {
      this.ensureGeneratedTo(clampedS + 400);
    }

    const fIdx = clampedS / this.stepM;
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(this.samples.length - 1, i0 + 1);
    const t = clamp(fIdx - i0, 0, 1);

    const a = this.samples[i0];
    const b = this.samples[i1];

    const res: RoadSample = out ?? {
      s: 0,
      x: 0,
      y: 0,
      z: 0,
      tx: 0,
      ty: 0,
      tz: 1,
      rx: -1,
      rz: 0,
      heading: 0,
      curvature: 0,
      bank: 0,
      grade: 0,
      width: computeHighwaySection(0, this.biome).widthM,
      shoulderWidth: this.biome.shoulderWidth,
    };

    res.s = lerp(a.s, b.s, t);
    res.x = lerp(a.x, b.x, t);
    res.y = lerp(a.y, b.y, t);
    res.z = lerp(a.z, b.z, t);
    res.heading = lerp(a.heading, b.heading, t);
    res.curvature = lerp(a.curvature, b.curvature, t);
    res.bank = lerp(a.bank, b.bank, t);
    res.grade = lerp(a.grade, b.grade, t);
    res.width = lerp(a.width, b.width, t);
    res.shoulderWidth = lerp(a.shoulderWidth, b.shoulderWidth, t);

    const sinH = Math.sin(res.heading);
    const cosH = Math.cos(res.heading);
    const invLen = 1 / Math.hypot(1, res.grade);
    res.tx = sinH * invLen;
    res.ty = res.grade * invLen;
    res.tz = cosH * invLen;
    res.rx = -cosH;
    res.rz = sinH;
    return res;
  }

  /**
   * Computes exact closest road station near a known world XZ coordinate.
   * Uses a fast coarse scan followed by local refinement.
   */
  public findClosestPoint(
    wx: number,
    wz: number,
    hintS?: number,
    searchRadiusSamples = 120,
  ): {
    sample: RoadSample;
    lateralOffset: number; // signed meters (+right, -left)
    distanceSq: number;
    distance: number;
    surfaceY: number;
  } {
    let startIdx = 0;
    let endIdx = this.samples.length - 1;
    if (hintS !== undefined) {
      const center = Math.round(hintS / this.stepM);
      startIdx = Math.max(0, center - searchRadiusSamples);
      endIdx = Math.min(this.samples.length - 1, center + searchRadiusSamples);
    }

    let bestIdx = startIdx;
    let bestDistSq = Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
      const p = this.samples[i];
      const dx = wx - p.x;
      const dz = wz - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    // Sub-segment projection refinement
    const p0 = this.samples[Math.max(0, bestIdx - 1)];
    const p1 = this.samples[bestIdx];
    const p2 = this.samples[Math.min(this.samples.length - 1, bestIdx + 1)];

    let bestS = p1.s;
    const checkSeg = (a: RoadSample, b: RoadSample) => {
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 1e-6) return;
      const t = clamp(((wx - a.x) * abx + (wz - a.z) * abz) / lenSq, 0, 1);
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dSq = (wx - px) * (wx - px) + (wz - pz) * (wz - pz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestS = lerp(a.s, b.s, t);
      }
    };
    checkSeg(p0, p1);
    checkSeg(p1, p2);

    const sample = this.sampleAtS(bestS);
    const dx = wx - sample.x;
    const dz = wz - sample.z;
    const lateralOffset = dx * sample.rx + dz * sample.rz;
    const halfWidth = sample.width * 0.5 + sample.shoulderWidth;
    const clampedLat = clamp(lateralOffset, -halfWidth, halfWidth);
    const surfaceY = sample.y + clampedLat * Math.tan(sample.bank);

    return {
      sample,
      lateralOffset,
      distanceSq: bestDistSq,
      distance: Math.sqrt(bestDistSq),
      surfaceY,
    };
  }

  /** Helper returning road surface blend factor for terrain carving. */
  public getRoadBlend(lateralDistAbs: number, innerWidth: number, falloff: number): number {
    return 1 - smoothstep(innerWidth, innerWidth + falloff, lateralDistAbs);
  }
}
