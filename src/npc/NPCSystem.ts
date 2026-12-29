import * as THREE from 'three';
import { clamp, damp, lerp } from '@/core/math/mathUtils';
import { SeededRandom } from '@/core/noise/SeededRandom';
import type { BiomeConfig } from '@/world/terrain/BiomeRegistry';
import type { RoadSplineGenerator } from '@/world/road/RoadSplineGenerator';
import type { TerrainSampler } from '@/world/terrain/TerrainSampler';

interface NPCPedestrian {
  root: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  head: THREE.Group;
  s: number;
  baseLat: number; // signed offset outside asphalt edge
  currentLat: number;
  walkDir: 1 | -1;
  walkSpeed: number;
  phase: number;
  idleTimer: number;
  lookAtFactor: number;
  active: boolean;
}

interface AmbientBird {
  root: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  orbitAngle: number;
  orbitRadius: number;
  orbitSpeed: number;
  heightOffset: number;
  flapPhase: number;
  anchorOffsetX: number;
  anchorOffsetZ: number;
}

const OUTFITS: Record<BiomeConfig['id'], number[]> = {
  alpine: [0xb44c2e, 0x2f5a3e, 0xc88f28, 0x3f546b, 0x6b4f3d],
  tropical: [0x2b7a78, 0xd4a24e, 0x3c6e47, 0xb85c38, 0xe8e0d0],
  coastal: [0x3b8ea5, 0xe2d9c5, 0xd16b5a, 0x4f7c8a, 0xf2f0ea],
  desert: [0xb88f64, 0x8c5539, 0xd9c2a3, 0x5c6b54, 0x736357],
  countryside: [0x4c6b42, 0x8c6244, 0x55687a, 0xb8965c, 0x7d4c4c],
  urban: [0x243447, 0x3c4048, 0x6e2d35, 0x2f4d43, 0x8c7f70, 0x1c2026],
};

const SKIN_TONES = [0xe0b596, 0xc99672, 0xa87452, 0x7d5137, 0xf0c9ab];

/** Pure helper determining pedestrian shoulder offset & reaction to approaching car. */
export function computePedestrianTargetLat(
  baseLat: number,
  distToVehicleM: number,
  vehicleSpeedMs: number,
  hornActive: boolean,
): number {
  const threatRange = hornActive ? 22 : vehicleSpeedMs > 4 ? 14 : 7;
  if (distToVehicleM < threatRange) {
    const push = (1 - distToVehicleM / threatRange) * (hornActive ? 1.85 : 1.05);
    return baseLat + Math.sign(baseLat) * push;
  }
  return baseLat;
}

/**
 * Lightweight, zero-leak natural NPC ecosystem:
 * - Roadside pedestrians / hikers / strollers walking smoothly along road shoulders & sidewalks
 * - Natural reactions to passing cars & horn (step back slightly + turn head toward car!)
 * - Ambient gliding birds circling overhead during clear/cloudy daytime
 * - Strictly fixed pooled counts recycled endlessly along the road spine
 */
export class NPCSystem {
  public readonly root = new THREE.Group();
  private readonly pedestrians: NPCPedestrian[] = [];
  private readonly birds: AmbientBird[] = [];
  private readonly trackedGeos: THREE.BufferGeometry[] = [];
  private readonly trackedMats: THREE.Material[] = [];

  private readonly maxPedestrians = 14;
  private readonly maxBirds = 10;
  private readonly rng: SeededRandom;
  private biome: BiomeConfig;

  private readonly torsoGeo: THREE.BufferGeometry;
  private readonly headGeo: THREE.BufferGeometry;
  private readonly limbGeo: THREE.BufferGeometry;
  private readonly wingGeo: THREE.BufferGeometry;

  private readonly jacketMats: THREE.MeshStandardMaterial[] = [];
  private readonly pantsMat: THREE.MeshStandardMaterial;
  private readonly skinMats: THREE.MeshStandardMaterial[] = [];
  private readonly birdMat: THREE.MeshStandardMaterial;

  private readonly tmpPos = { x: 0, y: 0, z: 0 };

  constructor(scene: THREE.Scene, seed: number, biome: BiomeConfig) {
    this.rng = new SeededRandom((seed ^ 0x9e3779b9) >>> 0);
    this.biome = biome;

    this.torsoGeo = this.trackG(new THREE.BoxGeometry(0.34, 0.56, 0.2));
    this.torsoGeo.translate(0, 0.28, 0);
    this.headGeo = this.trackG(new THREE.SphereGeometry(0.115, 8, 7));
    this.headGeo.translate(0, 0.12, 0);
    this.limbGeo = this.trackG(new THREE.BoxGeometry(0.11, 0.68, 0.11));
    this.limbGeo.translate(0, -0.34, 0);
    this.wingGeo = this.trackG(new THREE.BoxGeometry(0.62, 0.04, 0.22));
    this.wingGeo.translate(0.31, 0, 0);

    this.pantsMat = this.trackM(new THREE.MeshStandardMaterial({ color: 0x262a33, roughness: 0.88 }));
    this.birdMat = this.trackM(new THREE.MeshStandardMaterial({ color: 0x2d333b, roughness: 0.78 }));

    for (const hex of SKIN_TONES) {
      this.skinMats.push(this.trackM(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72 })));
    }
    for (let i = 0; i < 6; i++) {
      this.jacketMats.push(this.trackM(new THREE.MeshStandardMaterial({ color: 0x3f546b, roughness: 0.78 })));
    }

    this.buildPedestrianPool();
    this.buildBirdPool();
    this.applyBiomePalette(biome);
    scene.add(this.root);
  }

  private trackG<T extends THREE.BufferGeometry>(g: T): T {
    this.trackedGeos.push(g);
    return g;
  }

  private trackM<T extends THREE.Material>(m: T): T {
    this.trackedMats.push(m);
    return m;
  }

  private buildPedestrianPool(): void {
    for (let i = 0; i < this.maxPedestrians; i++) {
      const root = new THREE.Group();
      const torsoMat = this.jacketMats[i % this.jacketMats.length];
      const skinMat = this.skinMats[i % this.skinMats.length];

      const torso = new THREE.Mesh(this.torsoGeo, torsoMat);
      torso.position.y = 0.74;
      torso.castShadow = true;
      root.add(torso);

      const head = new THREE.Group();
      head.position.y = 1.32;
      const headMesh = new THREE.Mesh(this.headGeo, skinMat);
      headMesh.castShadow = true;
      head.add(headMesh);
      root.add(head);

      const leftLeg = new THREE.Group();
      leftLeg.position.set(0.095, 0.74, 0);
      leftLeg.add(new THREE.Mesh(this.limbGeo, this.pantsMat));
      root.add(leftLeg);

      const rightLeg = new THREE.Group();
      rightLeg.position.set(-0.095, 0.74, 0);
      rightLeg.add(new THREE.Mesh(this.limbGeo, this.pantsMat));
      root.add(rightLeg);

      const leftArm = new THREE.Group();
      leftArm.position.set(0.22, 1.24, 0);
      const lArmMesh = new THREE.Mesh(this.limbGeo, torsoMat);
      lArmMesh.scale.set(0.8, 0.78, 0.8);
      leftArm.add(lArmMesh);
      root.add(leftArm);

      const rightArm = new THREE.Group();
      rightArm.position.set(-0.22, 1.24, 0);
      const rArmMesh = new THREE.Mesh(this.limbGeo, torsoMat);
      rArmMesh.scale.set(0.8, 0.78, 0.8);
      rightArm.add(rArmMesh);
      root.add(rightArm);

      const scaleH = this.rng.range(0.92, 1.07);
      root.scale.set(scaleH, scaleH, scaleH);
      root.visible = false;
      this.root.add(root);

      this.pedestrians.push({
        root,
        leftLeg,
        rightLeg,
        leftArm,
        rightArm,
        head,
        s: 0,
        baseLat: 6.5,
        currentLat: 6.5,
        walkDir: 1,
        walkSpeed: 1.35,
        phase: this.rng.range(0, Math.PI * 2),
        idleTimer: 0,
        lookAtFactor: 0,
        active: false,
      });
    }
  }

  private buildBirdPool(): void {
    for (let i = 0; i < this.maxBirds; i++) {
      const root = new THREE.Group();
      const body = new THREE.Mesh(this.headGeo, this.birdMat);
      body.scale.set(0.6, 0.45, 1.4);
      root.add(body);

      const leftWing = new THREE.Mesh(this.wingGeo, this.birdMat);
      leftWing.position.set(0.05, 0.05, 0);
      root.add(leftWing);

      const rightWing = new THREE.Mesh(this.wingGeo, this.birdMat);
      rightWing.rotation.y = Math.PI;
      rightWing.position.set(-0.05, 0.05, 0);
      root.add(rightWing);

      this.root.add(root);
      this.birds.push({
        root,
        leftWing,
        rightWing,
        orbitAngle: this.rng.range(0, Math.PI * 2),
        orbitRadius: this.rng.range(24, 68),
        orbitSpeed: this.rng.range(0.22, 0.44) * (i % 2 === 0 ? 1 : -1),
        heightOffset: this.rng.range(22, 54),
        flapPhase: this.rng.range(0, Math.PI * 2),
        anchorOffsetX: this.rng.range(-45, 45),
        anchorOffsetZ: this.rng.range(20, 120),
      });
    }
  }

  public setBiome(biome: BiomeConfig): void {
    this.biome = biome;
    this.applyBiomePalette(biome);
  }

  private applyBiomePalette(biome: BiomeConfig): void {
    const palette = OUTFITS[biome.id] ?? OUTFITS.alpine;
    for (let i = 0; i < this.jacketMats.length; i++) {
      this.jacketMats[i].color.setHex(palette[i % palette.length]);
    }
  }

  public getTargetActivePedestrians(): number {
    switch (this.biome.id) {
      case 'urban':
        return 14;
      case 'coastal':
        return 9;
      case 'countryside':
        return 7;
      case 'tropical':
        return 5;
      case 'alpine':
        return 4;
      case 'desert':
        return 2;
      default:
        return 6;
    }
  }

  private respawnPedestrian(p: NPCPedestrian, anchorS: number, index: number, initial: boolean): void {
    const side: -1 | 1 = this.rng.chance(0.5) ? 1 : -1;
    const roadHalf = this.biome.roadWidth * 0.5 + this.biome.shoulderWidth;
    // Always spawn comfortably off the asphalt lane on the outer shoulder/sidewalk!
    const lat = (roadHalf + this.rng.range(0.85, 2.9)) * side;
    const offsetS = initial ? this.rng.range(35, 320) + index * 14 : this.rng.range(185, 360);
    p.s = Math.max(8, anchorS + offsetS);
    p.baseLat = lat;
    p.currentLat = lat;
    p.walkDir = this.rng.chance(0.5) ? 1 : -1;
    p.walkSpeed = this.rng.range(1.15, 1.85);
    p.idleTimer = this.rng.chance(0.2) ? this.rng.range(1.5, 4.5) : 0;
    p.lookAtFactor = 0;
    p.active = true;
    p.root.visible = true;
  }

  public seedInitial(anchorS: number): void {
    const target = this.getTargetActivePedestrians();
    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i];
      if (i < target) this.respawnPedestrian(p, anchorS, i, true);
      else {
        p.active = false;
        p.root.visible = false;
      }
    }
  }

  public update(
    dt: number,
    elapsedTime: number,
    spline: RoadSplineGenerator,
    terrain: TerrainSampler,
    originX: number,
    originZ: number,
    playerS: number,
    vehicleLocalX: number,
    vehicleLocalZ: number,
    vehicleSpeedMs: number,
    hornActive: boolean,
    isDark: boolean,
    isRaining: boolean,
  ): void {
    const targetCount = this.getTargetActivePedestrians();

    // 1. Update pooled roadside pedestrians
    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i];
      if (i >= targetCount) {
        p.active = false;
        p.root.visible = false;
        continue;
      }
      if (!p.active || p.s < playerS - 55 || p.s > playerS + 420) {
        this.respawnPedestrian(p, playerS, i, false);
      }

      if (p.idleTimer > 0) {
        p.idleTimer -= dt;
      } else {
        p.s = Math.max(4, p.s + p.walkDir * p.walkSpeed * dt);
        if (this.rng.chance(0.002)) {
          p.idleTimer = this.rng.range(1.2, 3.2);
        }
      }

      const sample = spline.sampleAtS(p.s);
      // Always keep pedestrians safely on the outer sidewalk/shoulder outside dynamic 4-lane / 8-lane asphalt!
      const minSafeLat = sample.width * 0.5 + sample.shoulderWidth + 1.15;
      const sideSign = p.baseLat >= 0 ? 1 : -1;
      const safeBaseLat = sideSign * Math.max(Math.abs(p.baseLat), minSafeLat);
      const wx = sample.x + sample.rx * p.currentLat;
      const wz = sample.z + sample.rz * p.currentLat;
      const lx = wx - originX;
      const lz = wz - originZ;

      const distToCar = Math.hypot(lx - vehicleLocalX, lz - vehicleLocalZ);
      const desiredLat = computePedestrianTargetLat(safeBaseLat, distToCar, vehicleSpeedMs, hornActive);
      p.currentLat = damp(p.currentLat, desiredLat, 4.5, dt);
      if (Math.abs(p.currentLat) < minSafeLat - 0.15) {
        p.currentLat = sideSign * minSafeLat;
      }

      const finalWx = sample.x + sample.rx * p.currentLat;
      const finalWz = sample.z + sample.rz * p.currentLat;
      const groundY = terrain.sample(finalWx, finalWz).height;

      p.root.position.set(finalWx - originX, groundY, finalWz - originZ);

      // Face walking direction
      const walkHeading = p.walkDir > 0 ? sample.heading : sample.heading + Math.PI;
      p.root.rotation.y = walkHeading;

      // Subtle natural head turn toward passing car
      const wantLook = distToCar < 18 ? 1 : 0;
      p.lookAtFactor = damp(p.lookAtFactor, wantLook, 5, dt);
      if (p.lookAtFactor > 0.05) {
        const angleToCar = Math.atan2(vehicleLocalX - p.root.position.x, vehicleLocalZ - p.root.position.z);
        let rel = angleToCar - walkHeading;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        p.head.rotation.y = clamp(rel, -0.95, 0.95) * p.lookAtFactor;
      } else {
        p.head.rotation.y = damp(p.head.rotation.y, 0, 4, dt);
      }

      // Smooth walking limb animation (gentle breathing when paused)
      if (p.idleTimer > 0) {
        p.leftLeg.rotation.x = damp(p.leftLeg.rotation.x, 0, 8, dt);
        p.rightLeg.rotation.x = damp(p.rightLeg.rotation.x, 0, 8, dt);
        p.leftArm.rotation.x = damp(p.leftArm.rotation.x, 0, 8, dt);
        p.rightArm.rotation.x = damp(p.rightArm.rotation.x, 0, 8, dt);
      } else {
        p.phase += dt * p.walkSpeed * 4.2;
        const swing = Math.sin(p.phase) * 0.46;
        p.leftLeg.rotation.x = swing;
        p.rightLeg.rotation.x = -swing;
        p.leftArm.rotation.x = -swing * 0.72;
        p.rightArm.rotation.x = swing * 0.72;
      }
    }

    // 2. Ambient sky birds (active during dry daytime!)
    const showBirds = !isDark && !isRaining;
    const playerFocus = spline.sampleAtS(playerS);
    const focusLx = playerFocus.x - originX;
    const focusLz = playerFocus.z - originZ;
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      b.root.visible = showBirds;
      if (!showBirds) continue;

      b.orbitAngle += b.orbitSpeed * dt;
      b.flapPhase += dt * (4.5 + Math.sin(elapsedTime * 0.6 + i) * 1.4);

      const bx = focusLx + b.anchorOffsetX + Math.cos(b.orbitAngle) * b.orbitRadius;
      const bz = focusLz + b.anchorOffsetZ + Math.sin(b.orbitAngle) * b.orbitRadius;
      const by = playerFocus.y + b.heightOffset + Math.sin(elapsedTime * 0.8 + i) * 2.5;
      b.root.position.set(bx, by, bz);

      // Face orbital tangent
      const tangentYaw = Math.atan2(-Math.sin(b.orbitAngle) * b.orbitSpeed, Math.cos(b.orbitAngle) * b.orbitSpeed);
      b.root.rotation.y = tangentYaw;

      const flap = Math.sin(b.flapPhase) * 0.48;
      b.leftWing.rotation.z = flap;
      b.rightWing.rotation.z = -flap;
    }

    void this.tmpPos;
    void lerp;
  }

  public getStats(): { activePedestrians: number; poolSize: number; birds: number } {
    let activePedestrians = 0;
    for (const p of this.pedestrians) {
      if (p.active && p.root.visible) activePedestrians++;
    }
    return { activePedestrians, poolSize: this.pedestrians.length, birds: this.birds.length };
  }

  public dispose(): void {
    for (const g of this.trackedGeos) g.dispose();
    for (const m of this.trackedMats) m.dispose();
    this.root.parent?.remove(this.root);
  }
}
