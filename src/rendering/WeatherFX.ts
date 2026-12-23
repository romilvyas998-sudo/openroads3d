import * as THREE from 'three';
import type { WeatherId } from '@/app/AppState';
import type { ProceduralTextureSet } from './ProceduralTextures';

/**
 * High-realism single-draw-call precipitation system:
 * - Rain: velocity-slanted motion-streaked LineSegments (much more realistic than square dots!)
 * - Snow: soft radial alpha-blended circular flakes drifting gently with wind
 */
export class WeatherFX {
  public readonly snowPoints: THREE.Points;
  public readonly rainLines: THREE.LineSegments;

  private readonly snowGeo: THREE.BufferGeometry;
  private readonly snowMat: THREE.PointsMaterial;
  private readonly rainGeo: THREE.BufferGeometry;
  private readonly rainMat: THREE.LineBasicMaterial;

  private readonly maxCount = 4000;
  private readonly snowPos: Float32Array;
  private readonly rainVerts: Float32Array; // 2 vertices per raindrop streak
  private readonly rainCenters: Float32Array;
  private readonly speeds: Float32Array;

  private activeCount = 0;
  private weather: WeatherId = 'clear';
  private enabled = true;
  private readonly boxSize = 54;
  private readonly boxHeight = 26;

  constructor(scene: THREE.Scene, textures: ProceduralTextureSet) {
    this.snowPos = new Float32Array(this.maxCount * 3);
    this.rainCenters = new Float32Array(this.maxCount * 3);
    this.rainVerts = new Float32Array(this.maxCount * 6);
    this.speeds = new Float32Array(this.maxCount);

    let s = 918273;
    const rand = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };

    for (let i = 0; i < this.maxCount; i++) {
      const rx = (rand() - 0.5) * this.boxSize;
      const ry = rand() * this.boxHeight;
      const rz = (rand() - 0.5) * this.boxSize;
      this.snowPos[i * 3] = this.rainCenters[i * 3] = rx;
      this.snowPos[i * 3 + 1] = this.rainCenters[i * 3 + 1] = ry;
      this.snowPos[i * 3 + 2] = this.rainCenters[i * 3 + 2] = rz;
      this.speeds[i] = 0.78 + rand() * 0.52;
    }

    // Snowflakes
    this.snowGeo = new THREE.BufferGeometry();
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    this.snowGeo.setDrawRange(0, 0);
    this.snowMat = new THREE.PointsMaterial({
      color: 0xf4f8fc,
      map: textures.snowSpriteMap,
      size: 0.34,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.snowPoints = new THREE.Points(this.snowGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    scene.add(this.snowPoints);

    // Raindrop motion streaks
    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainVerts, 3));
    this.rainGeo.setDrawRange(0, 0);
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xd4e6f8,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    scene.add(this.rainLines);
  }

  public configure(weather: WeatherId, qualityMaxParticles: number, enabled = true): void {
    this.weather = weather;
    this.enabled = enabled;

    if (!enabled || qualityMaxParticles <= 0 || (weather !== 'rain' && weather !== 'snow')) {
      this.activeCount = 0;
      this.snowPoints.visible = false;
      this.rainLines.visible = false;
      return;
    }

    this.activeCount = Math.min(this.maxCount, qualityMaxParticles);
    if (weather === 'rain') {
      this.snowPoints.visible = false;
      this.rainLines.visible = true;
      this.rainGeo.setDrawRange(0, this.activeCount * 2);
    } else {
      this.rainLines.visible = false;
      this.snowPoints.visible = true;
      this.snowGeo.setDrawRange(0, this.activeCount);
    }
  }

  public update(dt: number, camPos: THREE.Vector3, forwardSpeedMs: number, elapsedTime: number): void {
    if (!this.enabled || this.activeCount === 0) return;
    const half = this.boxSize * 0.5;

    if (this.weather === 'rain') {
      const fallSpeed = 24;
      const streakLenY = 0.95 + Math.min(0.65, forwardSpeedMs * 0.015);
      const slantZ = -Math.min(0.85, forwardSpeedMs * 0.022);
      const attr = this.rainGeo.getAttribute('position') as THREE.BufferAttribute;

      for (let i = 0; i < this.activeCount; i++) {
        const ci = i * 3;
        let px = this.rainCenters[ci];
        let py = this.rainCenters[ci + 1] - fallSpeed * this.speeds[i] * dt;
        let pz = this.rainCenters[ci + 2];

        while (px - camPos.x > half) px -= this.boxSize;
        while (px - camPos.x < -half) px += this.boxSize;
        while (pz - camPos.z > half) pz -= this.boxSize;
        while (pz - camPos.z < -half) pz += this.boxSize;
        if (py < camPos.y - 5) py = camPos.y + this.boxHeight - 5;
        if (py > camPos.y + this.boxHeight - 3) py = camPos.y - 3;

        this.rainCenters[ci] = px;
        this.rainCenters[ci + 1] = py;
        this.rainCenters[ci + 2] = pz;

        const vi = i * 6;
        this.rainVerts[vi] = px;
        this.rainVerts[vi + 1] = py;
        this.rainVerts[vi + 2] = pz;
        this.rainVerts[vi + 3] = px;
        this.rainVerts[vi + 4] = py + streakLenY;
        this.rainVerts[vi + 5] = pz + slantZ;
      }
      attr.needsUpdate = true;
    } else if (this.weather === 'snow') {
      const fallSpeed = 2.4;
      const attr = this.snowGeo.getAttribute('position') as THREE.BufferAttribute;

      for (let i = 0; i < this.activeCount; i++) {
        const ci = i * 3;
        let px = this.snowPos[ci] + Math.sin(elapsedTime * 1.15 + i * 0.35) * 0.85 * dt;
        let py = this.snowPos[ci + 1] - fallSpeed * this.speeds[i] * dt;
        let pz = this.snowPos[ci + 2] + forwardSpeedMs * 0.06 * dt;

        while (px - camPos.x > half) px -= this.boxSize;
        while (px - camPos.x < -half) px += this.boxSize;
        while (pz - camPos.z > half) pz -= this.boxSize;
        while (pz - camPos.z < -half) pz += this.boxSize;
        if (py < camPos.y - 5) py = camPos.y + this.boxHeight - 5;
        if (py > camPos.y + this.boxHeight - 3) py = camPos.y - 3;

        this.snowPos[ci] = px;
        this.snowPos[ci + 1] = py;
        this.snowPos[ci + 2] = pz;
      }
      attr.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.snowGeo.dispose();
    this.snowMat.dispose();
    this.rainGeo.dispose();
    this.rainMat.dispose();
  }
}
