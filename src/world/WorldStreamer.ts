import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '@/core/math/mathUtils';
import { hash2D, fbm2D } from '@/core/noise/SeededRandom';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { QualityPreset } from '@/rendering/QualityManager';
import type { ProceduralTextureSet } from '@/rendering/ProceduralTextures';
import type { BiomeConfig } from './terrain/BiomeRegistry';
import { RoadSplineGenerator } from './road/RoadSplineGenerator';
import {
  CROSS_ROAD_HALF_LEN_M,
  ROAD_4_LANE_WIDTH_M,
  ROAD_8_LANE_WIDTH_M,
  getIntersectionsInRange,
  isInsideIntersectionOpening,
  isPointInsideCrossRoad,
} from './road/RoadNetwork';
import { getTrafficSignalState, type SignalPhase } from './road/TrafficSignalController';
import {
  RoadSpatialIndex,
  TerrainSampler,
  generateChunkPropPlacements,
} from './terrain/TerrainSampler';
import { createDetailedTerrainMaterial, type TerrainShaderUniforms } from './terrain/TerrainShader';
import { createDetailedRoadMaterial, type RoadMaterialUniforms } from '@/rendering/RoadMaterial';
import { createWaterMaterial } from './terrain/TerrainMaterial';
import {
  buildBushGeometry,
  buildGrassTuftGeometry,
  buildTreeLODGeometry,
  createKmSignTexture,
  createWindSwayMaterial,
  type WindMaterialUniforms,
} from './foliage/FoliageMaterials';
import {
  buildChaletBodyGeo,
  buildChaletRoofGeo,
  buildCypressGeo,
  buildLighthouseGeo,
  buildMesaPillarGeo,
  buildPalmCanopyGeo,
  buildPalmTrunkGeo,
  buildSkyscraperGeo,
  buildStreetlightLampGeo,
  buildStreetlightPoleGeo,
  buildWindmillTowerGeo,
  createLighthouseStripeTexture,
  createSkyscraperEmissiveTexture,
  createSkyscraperRoughnessTexture,
  createSkyscraperWindowTexture,
} from './foliage/BiomeLandmarks';
import {
  BUILDING_MODEL_SPECS,
  loadBuildingPack,
  type BuildingKind,
  type BuildingPaletteId,
  type LoadedBuildingPack,
} from './foliage/BuildingPackLoader';
import {
  buildJacarandaCanopyGeometry,
  buildJacarandaTrunkGeometry,
  createJacarandaMaterials,
  type JacarandaMaterialSet,
} from './foliage/JacarandaTree';

type TerrainLODLevel = 0 | 1 | 2; // 0 = high (near), 1 = med, 2 = low (far)

interface TerrainChunk {
  key: string;
  cx: number;
  cz: number;
  lod: TerrainLODLevel;
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  instancedMeshes: THREE.InstancedMesh[];
}

interface RoadVisualChunk {
  index: number;
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  instancedMeshes: THREE.InstancedMesh[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
}

export interface WorldMemoryStats {
  activeTerrainChunks: number;
  activeRoadChunks: number;
  activeInstancedMeshes: number;
  createdTerrainChunks: number;
  disposedTerrainChunks: number;
  createdRoadChunks: number;
  disposedRoadChunks: number;
  lod0Chunks: number;
  lod1Chunks: number;
  lod2Chunks: number;
}

const TERRAIN_CHUNK_SIZE = 220;
const ROAD_CHUNK_LEN = 120;
const ROAD_STEP = 4;

/**
 * Endless procedural 3D Environment Engine managing:
 * - 3-tier LOD Terrain chunks with edge skirts & world-space micro-detail shader
 * - Direction-aware chunk streaming prioritizing ahead of player heading
 * - Road ribbons with PBR asphalt, gravel verge skirts, guardrails, delineators & km signs
 * - Instanced procedural grass (GPU wind sway), bushes, rocks, and LOD-switched trees
 * - Accurate bounding spheres for true frustum culling
 * - Strict disposal of geometries, InstancedMesh buffers, and per-sign textures
 */
export class WorldStreamer {
  public readonly root = new THREE.Group();
  public spline: RoadSplineGenerator;
  public roadIndex: RoadSpatialIndex;
  public terrain: TerrainSampler;

  private readonly origin: FloatingOrigin;
  private biome: BiomeConfig;
  private preset: QualityPreset;

  private readonly terrainChunks = new Map<string, TerrainChunk>();
  private readonly roadChunks = new Map<number, RoadVisualChunk>();
  private waterMesh: THREE.Mesh | null = null;
  private waterMat: THREE.ShaderMaterial | null = null;

  // Shared GPU wind uniforms (zero CPU matrix cost!)
  private readonly windUniforms: WindMaterialUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 1.0 },
  };

  // Shared materials (minimal shader programs & draw-call overhead)
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly terrainUniforms: TerrainShaderUniforms;
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly roadUniforms: RoadMaterialUniforms;
  private readonly vergeMat: THREE.MeshStandardMaterial;
  private readonly railMat: THREE.MeshStandardMaterial;
  private readonly postMat: THREE.MeshStandardMaterial;
  private readonly reflectorMat: THREE.MeshStandardMaterial;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly leafPrimaryMat: THREE.MeshStandardMaterial;
  private readonly leafSecondaryMat: THREE.MeshStandardMaterial;
  private readonly treeLodMat: THREE.MeshStandardMaterial;
  private readonly bushMat: THREE.MeshStandardMaterial;
  private readonly grassMat: THREE.MeshStandardMaterial;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly skyscraperMat: THREE.MeshStandardMaterial;
  private readonly skyscraperTex: THREE.Texture;
  private readonly skyscraperRoughTex: THREE.Texture;
  private readonly skyscraperEmissiveTex: THREE.Texture;
  private readonly lighthouseMat: THREE.MeshStandardMaterial;
  private readonly lighthouseTex: THREE.Texture;
  private readonly chaletWallMat: THREE.MeshStandardMaterial;
  private readonly chaletRoofMat: THREE.MeshStandardMaterial;
  private readonly windmillMat: THREE.MeshStandardMaterial;
  private readonly streetLampMat: THREE.MeshStandardMaterial;
  private readonly lampPoolMat: THREE.MeshBasicMaterial;
  private readonly lampPoolTex: THREE.Texture;
  private readonly lampLights: THREE.PointLight[] = [];
  // Shared live cycling traffic signal lens materials (6 materials update every intersection at zero cost!)
  private readonly sigMainRedMat = new THREE.MeshBasicMaterial({ color: 0xff2a3a });
  private readonly sigMainAmberMat = new THREE.MeshBasicMaterial({ color: 0x261f12 });
  private readonly sigMainGreenMat = new THREE.MeshBasicMaterial({ color: 0x22ff88 });
  private readonly sigCrossRedMat = new THREE.MeshBasicMaterial({ color: 0xff2a3a });
  private readonly sigCrossGreenMat = new THREE.MeshBasicMaterial({ color: 0x10261c });
  private lastSignalPhase: SignalPhase | null = null;
  private readonly jacarandaMats: JacarandaMaterialSet;
  private readonly jacarandaTrunkGeo: THREE.BufferGeometry;
  private readonly jacarandaCanopyGeo: THREE.BufferGeometry;
  private buildingPack: LoadedBuildingPack | null = null;
  private isNightMode = false;
  private isDisposed = false;

  // Shared sculpted prop & landmark geometries
  private readonly trunkGeo: THREE.BufferGeometry;
  private readonly pineCrownGeo: THREE.BufferGeometry;
  private readonly pineTopGeo: THREE.BufferGeometry;
  private readonly leafCrownGeo: THREE.BufferGeometry;
  private readonly palmTrunkGeo: THREE.BufferGeometry;
  private readonly palmCanopyGeo: THREE.BufferGeometry;
  private readonly cypressGeo: THREE.BufferGeometry;
  private readonly treeLodGeo: THREE.BufferGeometry;
  private readonly cactusGeo: THREE.BufferGeometry;
  private readonly bushGeo: THREE.BufferGeometry;
  private readonly grassGeo: THREE.BufferGeometry;
  private readonly rockGeo: THREE.BufferGeometry;
  private readonly postGeo: THREE.BufferGeometry;
  private readonly reflectorGeo: THREE.BufferGeometry;
  private readonly signBoardGeo: THREE.BufferGeometry;
  private readonly signPoleGeo: THREE.BufferGeometry;
  private readonly skyscraperGeo: THREE.BufferGeometry;
  private readonly chaletBodyGeo: THREE.BufferGeometry;
  private readonly chaletRoofGeo: THREE.BufferGeometry;
  private readonly lighthouseGeo: THREE.BufferGeometry;
  private readonly windmillGeo: THREE.BufferGeometry;
  private readonly mesaPillarGeo: THREE.BufferGeometry;
  private readonly streetPoleGeo: THREE.BufferGeometry;
  private readonly streetLampGeo: THREE.BufferGeometry;
  private readonly lampPoolGeo: THREE.BufferGeometry;

  // Memory & leak telemetry counters
  private createdTerrainChunks = 0;
  private disposedTerrainChunks = 0;
  private createdRoadChunks = 0;
  private disposedRoadChunks = 0;

  private lastTerrainCenterKey = '';
  private lastRoadCenterIdx = -99999;

  // Reusable scratch objects (zero hot-loop allocations)
  private readonly colGrass = new THREE.Color();
  private readonly colMeadow = new THREE.Color();
  private readonly colRock = new THREE.Color();
  private readonly colCliff = new THREE.Color();
  private readonly colSnow = new THREE.Color();
  private readonly colShoulder = new THREE.Color();
  private readonly colTmp = new THREE.Color();
  private readonly colBlendTmp = new THREE.Color();
  private readonly mat4Scratch = new THREE.Matrix4();
  private readonly posScratch = new THREE.Vector3();
  private readonly quatScratch = new THREE.Quaternion();
  private readonly scaleScratch = new THREE.Vector3();
  private readonly eulerScratch = new THREE.Euler();
  private readonly sphereCenterScratch = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    origin: FloatingOrigin,
    textures: ProceduralTextureSet,
    seed: number,
    biome: BiomeConfig,
    preset: QualityPreset,
  ) {
    this.origin = origin;
    this.biome = biome;
    this.preset = preset;

    this.spline = new RoadSplineGenerator(seed, biome);
    this.roadIndex = new RoadSpatialIndex(this.spline);
    this.terrain = new TerrainSampler(seed, biome, this.roadIndex);

    const terrainMatRes = createDetailedTerrainMaterial();
    this.terrainMat = terrainMatRes.material;
    this.terrainUniforms = terrainMatRes.uniforms;

    const roadMatRes = createDetailedRoadMaterial(textures);
    this.roadMat = roadMatRes.material;
    this.roadUniforms = roadMatRes.uniforms;

    this.vergeMat = new THREE.MeshStandardMaterial({
      color: biome.shoulderColor,
      roughness: 0.96,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: 0,
      side: THREE.DoubleSide,
    });

    this.railMat = new THREE.MeshStandardMaterial({
      color: 0x7b8594,
      metalness: 0.72,
      roughness: 0.3,
      side: THREE.DoubleSide,
    });

    this.postMat = new THREE.MeshStandardMaterial({
      color: 0xe6e8eb,
      roughness: 0.72,
      metalness: 0.05,
    });

    this.reflectorMat = new THREE.MeshStandardMaterial({
      color: 0xffb347,
      emissive: 0xff8c1a,
      emissiveIntensity: 0.6,
      roughness: 0.35,
    });

    this.trunkMat = new THREE.MeshStandardMaterial({ color: biome.trunkColor, roughness: 0.95 });
    this.leafPrimaryMat = createWindSwayMaterial(biome.treePrimaryColor, 0.88, this.windUniforms, 0.14);
    this.leafSecondaryMat = createWindSwayMaterial(biome.treeSecondaryColor, 0.86, this.windUniforms, 0.18);
    this.treeLodMat = new THREE.MeshStandardMaterial({ color: biome.treePrimaryColor, roughness: 0.92 });
    this.bushMat = createWindSwayMaterial(biome.bushColor, 0.9, this.windUniforms, 0.09);
    this.grassMat = createWindSwayMaterial(biome.grassBladeColor, 0.9, this.windUniforms, 0.16, true);
    this.rockMat = new THREE.MeshStandardMaterial({
      color: biome.rockColor,
      roughness: 0.92,
      flatShading: true,
    });

    this.skyscraperTex = createSkyscraperWindowTexture();
    this.skyscraperRoughTex = createSkyscraperRoughnessTexture();
    this.skyscraperEmissiveTex = createSkyscraperEmissiveTexture();
    this.skyscraperMat = new THREE.MeshStandardMaterial({
      map: this.skyscraperTex,
      roughnessMap: this.skyscraperRoughTex,
      emissive: 0xffd592,
      emissiveMap: this.skyscraperEmissiveTex,
      emissiveIntensity: 0.0,
      metalness: 0.74,
      roughness: 1.0,
      envMapIntensity: 1.65,
    });
    this.lighthouseTex = createLighthouseStripeTexture();
    this.lighthouseMat = new THREE.MeshStandardMaterial({
      map: this.lighthouseTex,
      roughness: 0.55,
    });
    this.chaletWallMat = new THREE.MeshStandardMaterial({ color: 0x8b6a4e, roughness: 0.88 });
    this.chaletRoofMat = new THREE.MeshStandardMaterial({ color: 0x4b3b30, roughness: 0.82 });
    this.windmillMat = new THREE.MeshStandardMaterial({ color: 0xc9beaa, roughness: 0.9 });
    this.streetLampMat = new THREE.MeshStandardMaterial({
      color: 0xffefc4,
      emissive: 0xffb347,
      emissiveIntensity: 5.2,
      roughness: 0.18,
    });
    this.lampPoolTex = this.createLampPoolTexture();
    this.lampPoolMat = new THREE.MeshBasicMaterial({
      map: this.lampPoolTex,
      color: 0xffb95a,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    // 4 pooled dynamic PointLights placed on the 2 nearest pairs of highway street lamps
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xffb454, 28, 42, 1.45);
      pl.castShadow = false;
      this.lampLights.push(pl);
      scene.add(pl);
    }

    // Shared geometries
    this.trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 4.2, 6);
    this.trunkGeo.translate(0, 2.1, 0);

    this.pineCrownGeo = new THREE.ConeGeometry(2.6, 5.8, 7);
    this.pineCrownGeo.translate(0, 5.4, 0);

    this.pineTopGeo = new THREE.ConeGeometry(1.7, 4.5, 7);
    this.pineTopGeo.translate(0, 8.2, 0);

    this.leafCrownGeo = new THREE.IcosahedronGeometry(2.6, 1);
    this.leafCrownGeo.scale(1.15, 0.88, 1.05);
    this.leafCrownGeo.translate(0, 5.2, 0);

    this.palmTrunkGeo = buildPalmTrunkGeo();
    this.palmCanopyGeo = buildPalmCanopyGeo();
    this.cypressGeo = buildCypressGeo();

    this.treeLodGeo = buildTreeLODGeometry();

    const jac = buildJacarandaTrunkGeometry();
    this.jacarandaTrunkGeo = jac.geometry;
    this.jacarandaCanopyGeo = buildJacarandaCanopyGeometry(jac.branchTips);
    this.jacarandaMats = createJacarandaMaterials(this.windUniforms);

    this.cactusGeo = new THREE.CylinderGeometry(0.32, 0.42, 4.4, 7);
    this.cactusGeo.translate(0, 2.2, 0);

    this.bushGeo = buildBushGeometry();
    this.grassGeo = buildGrassTuftGeometry();

    this.rockGeo = new THREE.DodecahedronGeometry(1.4, 0);
    this.rockGeo.scale(1.25, 0.72, 1.05);

    this.postGeo = new THREE.BoxGeometry(0.14, 1.05, 0.08);
    this.postGeo.translate(0, 0.52, 0);

    this.reflectorGeo = new THREE.BoxGeometry(0.15, 0.14, 0.09);
    this.reflectorGeo.translate(0, 0.86, 0);

    this.signBoardGeo = new THREE.BoxGeometry(1.15, 1.15, 0.08);
    this.signBoardGeo.translate(0, 2.15, 0);
    this.signPoleGeo = new THREE.CylinderGeometry(0.055, 0.065, 2.1, 6);
    this.signPoleGeo.translate(0, 1.05, 0);

    this.skyscraperGeo = buildSkyscraperGeo();
    this.chaletBodyGeo = buildChaletBodyGeo();
    this.chaletRoofGeo = buildChaletRoofGeo();
    this.lighthouseGeo = buildLighthouseGeo();
    this.windmillGeo = buildWindmillTowerGeo();
    this.mesaPillarGeo = buildMesaPillarGeo();
    this.streetPoleGeo = buildStreetlightPoleGeo();
    this.streetLampGeo = buildStreetlightLampGeo();
    this.lampPoolGeo = new THREE.PlaneGeometry(11.5, 11.5);
    this.lampPoolGeo.rotateX(-Math.PI / 2);
    this.lampPoolGeo.translate(2.2, 0.08, 0);

    this.syncBiomeColors();
    this.setupWater();
    scene.add(this.root);

    // Asynchronously load uploaded city/village OBJ building pack and upgrade chunks once ready
    void loadBuildingPack().then((pack) => {
      if (!pack || this.isDisposed) return;
      this.buildingPack = pack;
      pack.setNightMode(this.isNightMode);
      this.clearChunks();
    });
  }

  private syncBiomeColors(): void {
    const b = this.biome;
    this.colGrass.setHex(b.grassColor);
    this.colMeadow.setHex(b.meadowColor);
    this.colRock.setHex(b.rockColor);
    this.colCliff.setHex(b.cliffColor);
    this.colSnow.setHex(b.snowColor);
    this.colShoulder.setHex(b.shoulderColor);
    this.vergeMat.color.setHex(b.shoulderColor);
    this.trunkMat.color.setHex(b.trunkColor);
    this.leafPrimaryMat.color.setHex(b.treePrimaryColor);
    this.leafSecondaryMat.color.setHex(b.treeSecondaryColor);
    this.treeLodMat.color.setHex(b.treePrimaryColor);
    this.bushMat.color.setHex(b.bushColor);
    this.grassMat.color.setHex(b.grassBladeColor);
    this.rockMat.color.setHex(b.rockColor);
  }

  private setupWater(): void {
    if (this.waterMesh) {
      this.root.remove(this.waterMesh);
      this.waterMesh.geometry.dispose();
      this.waterMat?.dispose();
      this.waterMesh = null;
      this.waterMat = null;
    }
    if (!this.biome.waterEnabled) return;
    this.waterMat = createWaterMaterial(this.biome.waterColor, this.biome.waterDeepColor);
    const geo = new THREE.PlaneGeometry(5600, 5600, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.waterMesh = new THREE.Mesh(geo, this.waterMat);
    this.waterMesh.position.y = this.biome.waterLevel;
    this.root.add(this.waterMesh);
  }

  public setQuality(preset: QualityPreset): void {
    const needsRebuild =
      preset.terrainSegments !== this.preset.terrainSegments ||
      preset.treeDensityScale !== this.preset.treeDensityScale ||
      preset.grassEnabled !== this.preset.grassEnabled;
    this.preset = preset;
    if (needsRebuild) {
      this.clearChunks();
    }
  }

  public setRoadWetness(wetness: number): void {
    const w = clamp(wetness, 0, 1);
    this.roadUniforms.uWetness.value = w;
    this.terrainUniforms.uWetness.value = w;
    // Keep roughness = 1.0 so roughnessMap + shader control full 0.05..0.96 range
    this.roadMat.roughness = lerp(1.0, 0.34, w);
    this.roadMat.metalness = lerp(0.12, 0.28, w);
  }

  public setSurfaceVisuals(snowCover: number, aoStrength: number, reflectionsEnabled: boolean): void {
    const sc = clamp(snowCover, 0, 1);
    this.roadUniforms.uSnowCover.value = sc;
    this.terrainUniforms.uSnowCover.value = sc;
    this.terrainUniforms.uAOStrength.value = clamp(aoStrength, 0, 1);
    this.roadUniforms.uReflectionsEnabled.value = reflectionsEnabled ? 1 : 0;
  }

  private createLampPoolTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      const tex = new THREE.DataTexture(new Uint8Array([255, 200, 110, 128]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    }
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255, 214, 140, 0.92)');
    grad.addColorStop(0.35, 'rgba(255, 178, 86, 0.44)');
    grad.addColorStop(0.75, 'rgba(255, 146, 56, 0.08)');
    grad.addColorStop(1, 'rgba(255, 120, 40, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  public setNightMode(isDark: boolean): void {
    this.isNightMode = isDark;
    this.reflectorMat.emissiveIntensity = isDark ? 2.6 : 0.35;
    this.skyscraperMat.emissiveIntensity = isDark ? 1.55 : 0.0;
    this.skyscraperMat.color.setHex(isDark ? 0xaab4c4 : 0xffffff);
    this.skyscraperMat.envMapIntensity = isDark ? 1.35 : 1.75;
    this.streetLampMat.emissiveIntensity = isDark ? 5.2 : 0.3;
    this.lampPoolMat.opacity = isDark ? 0.36 : 0.0;
    this.lampPoolMat.visible = isDark;
    this.buildingPack?.setNightMode(isDark);
    for (let i = 0; i < this.lampLights.length; i++) {
      this.lampLights[i].intensity = isDark ? 28 : 0;
    }
  }

  /** Animates all connected 4-way intersection traffic signals (Green -> Amber -> Red). */
  public updateTrafficSignals(elapsedSec: number): SignalPhase {
    const state = getTrafficSignalState(elapsedSec);
    if (state.main !== this.lastSignalPhase) {
      this.lastSignalPhase = state.main;
      // Main highway faces
      this.sigMainRedMat.color.setHex(state.main === 'red' ? 0xff2a3a : 0x281216);
      this.sigMainAmberMat.color.setHex(state.main === 'amber' ? 0xffb822 : 0x2a2010);
      this.sigMainGreenMat.color.setHex(state.main === 'green' ? 0x22ff88 : 0x10261c);
      // Cross-road faces
      this.sigCrossRedMat.color.setHex(state.cross === 'red' ? 0xff2a3a : 0x281216);
      this.sigCrossGreenMat.color.setHex(state.cross === 'green' ? 0x22ff88 : 0x10261c);
    }
    return state.main;
  }

  /** Snaps the 4 pooled real PointLights onto the nearest overhead highway lamp pairs. */
  public updateStreetLampLights(currentRoadS: number, isDark: boolean): void {
    if (!isDark || !this.biome.hasStreetlights) {
      for (let i = 0; i < this.lampLights.length; i++) {
        this.lampLights[i].intensity = 0;
      }
      return;
    }
    const spacing = ROAD_STEP * 8; // 32 m — matches instanced lamp placement
    const baseS = Math.max(0, Math.floor(currentRoadS / spacing) * spacing);
    let idx = 0;
    for (let step = 0; step < 2; step++) {
      const s = baseS + step * spacing;
      const p = this.spline.sampleAtS(s);
      const lat = p.width * 0.5 + p.shoulderWidth + 0.15;
      for (const side of [-1, 1] as const) {
        const pl = this.lampLights[idx++];
        const wx = p.x + p.rx * lat * side;
        const wz = p.z + p.rz * lat * side;
        const wy = p.y + lat * side * Math.tan(p.bank) + 7.2;
        pl.position.set(this.origin.toLocalX(wx), wy, this.origin.toLocalZ(wz));
        pl.intensity = 28;
      }
    }
  }

  /** Smoothly blends terrain/foliage palette colors during endless biome transitions (zero GC). */
  public blendBiomePalette(primary: BiomeConfig, secondary: BiomeConfig, t: number): void {
    this.colGrass.setHex(primary.grassColor).lerp(this.colBlendTmp.setHex(secondary.grassColor), t);
    this.colMeadow.setHex(primary.meadowColor).lerp(this.colBlendTmp.setHex(secondary.meadowColor), t);
    this.colRock.setHex(primary.rockColor).lerp(this.colBlendTmp.setHex(secondary.rockColor), t);
    this.colCliff.setHex(primary.cliffColor).lerp(this.colBlendTmp.setHex(secondary.cliffColor), t);
    this.colSnow.setHex(primary.snowColor).lerp(this.colBlendTmp.setHex(secondary.snowColor), t);
    this.colShoulder.setHex(primary.shoulderColor).lerp(this.colBlendTmp.setHex(secondary.shoulderColor), t);
    this.vergeMat.color.copy(this.colShoulder);
    this.leafPrimaryMat.color.setHex(primary.treePrimaryColor).lerp(this.colBlendTmp.setHex(secondary.treePrimaryColor), t);
    this.leafSecondaryMat.color.setHex(primary.treeSecondaryColor).lerp(this.colBlendTmp.setHex(secondary.treeSecondaryColor), t);
    this.bushMat.color.setHex(primary.bushColor).lerp(this.colBlendTmp.setHex(secondary.bushColor), t);
    this.grassMat.color.setHex(primary.grassBladeColor).lerp(this.colBlendTmp.setHex(secondary.grassBladeColor), t);
  }

  public setWindStrength(strength: number): void {
    this.windUniforms.uWindStrength.value = clamp(strength, 0.2, 2.5);
  }

  public rebuildWorld(seed: number, biome: BiomeConfig): void {
    this.clearChunks();
    this.biome = biome;
    this.spline = new RoadSplineGenerator(seed, biome);
    this.roadIndex = new RoadSpatialIndex(this.spline);
    this.terrain = new TerrainSampler(seed, biome, this.roadIndex);
    this.syncBiomeColors();
    this.setupWater();
  }

  private disposeTerrainChunk(chunk: TerrainChunk): void {
    this.root.remove(chunk.group);
    for (const g of chunk.geometries) g.dispose();
    for (const im of chunk.instancedMeshes) im.dispose();
    this.disposedTerrainChunks++;
  }

  private disposeRoadChunk(chunk: RoadVisualChunk): void {
    this.root.remove(chunk.group);
    for (const g of chunk.geometries) g.dispose();
    for (const im of chunk.instancedMeshes) im.dispose();
    for (const m of chunk.materials) m.dispose();
    for (const t of chunk.textures) t.dispose();
    this.disposedRoadChunks++;
  }

  public clearChunks(): void {
    for (const c of this.terrainChunks.values()) this.disposeTerrainChunk(c);
    this.terrainChunks.clear();

    for (const r of this.roadChunks.values()) this.disposeRoadChunk(r);
    this.roadChunks.clear();

    this.lastTerrainCenterKey = '';
    this.lastRoadCenterIdx = -99999;
  }

  public onOriginShift(shiftX: number, shiftZ: number): void {
    for (const c of this.terrainChunks.values()) {
      c.group.position.x -= shiftX;
      c.group.position.z -= shiftZ;
    }
    for (const r of this.roadChunks.values()) {
      r.group.position.x -= shiftX;
      r.group.position.z -= shiftZ;
    }
  }

  public updateAtmosphereUniforms(
    time: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    focusX: number,
    focusZ: number,
  ): void {
    this.windUniforms.uTime.value = time;
    this.roadUniforms.uTime.value = time;
    this.roadUniforms.uSkyReflectColor.value.copy(fogColor);
    if (this.waterMesh && this.waterMat) {
      this.waterMesh.position.x = focusX;
      this.waterMesh.position.z = focusZ;
      this.waterMat.uniforms.uTime.value = time;
      (this.waterMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      (this.waterMat.uniforms.uSunColor.value as THREE.Color).copy(sunColor);
      (this.waterMat.uniforms.uFogColor.value as THREE.Color).copy(fogColor);
      this.waterMat.uniforms.uFogDensity.value = fogDensity;
    }
  }

  private desiredLOD(dx: number, dz: number): TerrainLODLevel {
    const cheb = Math.max(Math.abs(dx), Math.abs(dz));
    if (cheb <= 1) return 0;
    if (cheb <= 3) return 1;
    return 2;
  }

  public update(
    playerWorldX: number,
    playerWorldZ: number,
    playerS: number,
    fwdX = 0,
    fwdZ = 1,
  ): void {
    // 1. Ensure road spline & spatial hash extend far ahead of draw distance
    const neededS = playerS + this.preset.drawDistanceM + 650;
    if (this.spline.getMaxS() < neededS) {
      this.spline.ensureGeneratedTo(neededS);
      this.roadIndex.sync();
    }

    // 2. Stream road visual chunks around playerS (more ahead than behind)
    const centerRoadIdx = Math.floor(Math.max(0, playerS) / ROAD_CHUNK_LEN);
    if (centerRoadIdx !== this.lastRoadCenterIdx) {
      this.lastRoadCenterIdx = centerRoadIdx;
      const aheadCount = Math.ceil((this.preset.drawDistanceM * 0.92) / ROAD_CHUNK_LEN);
      const minR = Math.max(0, centerRoadIdx - 4);
      const maxR = centerRoadIdx + aheadCount;

      for (const [idx, chunk] of this.roadChunks) {
        if (idx < minR || idx > maxR) {
          this.disposeRoadChunk(chunk);
          this.roadChunks.delete(idx);
        }
      }

      let built = 0;
      for (let idx = minR; idx <= maxR; idx++) {
        if (!this.roadChunks.has(idx)) {
          const ch = this.buildRoadChunk(idx);
          this.roadChunks.set(idx, ch);
          this.root.add(ch.group);
          this.createdRoadChunks++;
          built++;
          if (built >= 2 && this.roadChunks.size > 6) break;
        }
      }
      if (built >= 2 && this.roadChunks.size > 6) {
        this.lastRoadCenterIdx = -99999;
      }
    }

    // 3. Stream terrain chunks with 3-tier LOD & forward-heading priority
    const ccx = Math.floor(playerWorldX / TERRAIN_CHUNK_SIZE);
    const ccz = Math.floor(playerWorldZ / TERRAIN_CHUNK_SIZE);
    const key = `${ccx},${ccz}`;
    const ring = Math.max(2, Math.ceil((this.preset.drawDistanceM * 0.56) / TERRAIN_CHUNK_SIZE));

    if (key !== this.lastTerrainCenterKey) {
      this.lastTerrainCenterKey = key;

      // Dispose out-of-range chunks immediately
      for (const [ck, ch] of this.terrainChunks) {
        if (Math.abs(ch.cx - ccx) > ring + 1 || Math.abs(ch.cz - ccz) > ring + 1) {
          this.disposeTerrainChunk(ch);
          this.terrainChunks.delete(ck);
        }
      }

      // Queue missing chunks and LOD upgrades near player, prioritizing AHEAD of player
      const queue: Array<{ cx: number; cz: number; lod: TerrainLODLevel; score: number }> = [];
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          const cx = ccx + dx;
          const cz = ccz + dz;
          const ck = `${cx},${cz}`;
          const lod = this.desiredLOD(dx, dz);
          const existing = this.terrainChunks.get(ck);
          if (!existing || existing.lod > lod) {
            const distSq = dx * dx + dz * dz;
            const forwardDot = distSq > 0 ? (dx * fwdX + dz * fwdZ) / Math.sqrt(distSq) : 1;
            // Lower score = higher priority: chunks ahead load significantly earlier
            const score = distSq - forwardDot * 2.2 + (existing ? 4 : 0);
            queue.push({ cx, cz, lod, score });
          }
        }
      }

      if (queue.length > 0) {
        queue.sort((a, b) => a.score - b.score);
        const batch = this.terrainChunks.size < 9 ? 12 : 2;
        for (let i = 0; i < Math.min(batch, queue.length); i++) {
          const m = queue[i];
          const ck = `${m.cx},${m.cz}`;
          const prev = this.terrainChunks.get(ck);
          if (prev) this.disposeTerrainChunk(prev);
          const ch = this.buildTerrainChunk(m.cx, m.cz, m.lod);
          this.terrainChunks.set(ch.key, ch);
          this.root.add(ch.group);
          this.createdTerrainChunks++;
        }
        if (queue.length > batch) {
          this.lastTerrainCenterKey = '';
        }
      }
    }
  }

  public prewarmImmediate(playerWorldX: number, playerWorldZ: number, playerS: number): void {
    this.spline.ensureGeneratedTo(playerS + this.preset.drawDistanceM + 650);
    this.roadIndex.sync();
    const centerRoadIdx = Math.floor(Math.max(0, playerS) / ROAD_CHUNK_LEN);
    const roadAhead = Math.min(8, Math.ceil((this.preset.drawDistanceM * 0.72) / ROAD_CHUNK_LEN));
    for (let idx = Math.max(0, centerRoadIdx - 2); idx <= centerRoadIdx + roadAhead; idx++) {
      if (!this.roadChunks.has(idx)) {
        const ch = this.buildRoadChunk(idx);
        this.roadChunks.set(idx, ch);
        this.root.add(ch.group);
        this.createdRoadChunks++;
      }
    }

    const ccx = Math.floor(playerWorldX / TERRAIN_CHUNK_SIZE);
    const ccz = Math.floor(playerWorldZ / TERRAIN_CHUNK_SIZE);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const cx = ccx + dx;
        const cz = ccz + dz;
        const ck = `${cx},${cz}`;
        if (!this.terrainChunks.has(ck)) {
          const ch = this.buildTerrainChunk(cx, cz, this.desiredLOD(dx, dz));
          this.terrainChunks.set(ck, ch);
          this.root.add(ch.group);
          this.createdTerrainChunks++;
        }
      }
    }
  }

  private setInstancedBoundingSphere(mesh: THREE.InstancedMesh, cx: number, cy: number, cz: number, radius: number): void {
    mesh.boundingSphere = new THREE.Sphere(this.sphereCenterScratch.set(cx, cy, cz).clone(), radius);
    mesh.frustumCulled = true;
  }

  private buildRoadChunk(index: number): RoadVisualChunk {
    const startS = index * ROAD_CHUNK_LEN;
    const endS = startS + ROAD_CHUNK_LEN;
    const rows = Math.floor(ROAD_CHUNK_LEN / ROAD_STEP) + 1;
    const anchor = this.spline.sampleAtS(startS);

    const group = new THREE.Group();
    group.position.set(this.origin.toLocalX(anchor.x), anchor.y, this.origin.toLocalZ(anchor.z));
    const geometries: THREE.BufferGeometry[] = [];
    const instancedMeshes: THREE.InstancedMesh[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    // Road ribbon mesh: 3 segments across (left edge, center crown, right edge)
    const positions = new Float32Array(rows * 3 * 3);
    const uvs = new Float32Array(rows * 3 * 2);
    const roadWidths = new Float32Array(rows * 3);
    const indices = new Uint32Array((rows - 1) * 12);

    // Gravel shoulder verge apron extending softly into terrain
    const vergeVerts: number[] = [];
    const vergeInds: number[] = [];

    let vi = 0;
    let ui = 0;
    let wi = 0;
    const postsLeft: THREE.Matrix4[] = [];
    const postsRight: THREE.Matrix4[] = [];
    const railVertsL: number[] = [];
    const railVertsR: number[] = [];
    const railIndsL: number[] = [];
    const railIndsR: number[] = [];

    for (let r = 0; r < rows; r++) {
      const s = startS + r * ROAD_STEP;
      const p = this.spline.sampleAtS(s);
      const halfW = p.width * 0.5 + 0.55;
      const shoulderOut = p.width * 0.5 + p.shoulderWidth + 0.5;
      const tanBank = Math.tan(p.bank);
      const vCoord = s / 16;

      const lats = [-halfW, 0, halfW];
      const uCoords = [0, 0.5, 1];
      for (let c = 0; c < 3; c++) {
        const lat = lats[c];
        const wx = p.x + p.rx * lat;
        const wz = p.z + p.rz * lat;
        const wy = p.y + lat * tanBank + (c === 1 ? 0.025 : 0.006);
        positions[vi++] = wx - anchor.x;
        positions[vi++] = wy - anchor.y;
        positions[vi++] = wz - anchor.z;
        uvs[ui++] = uCoords[c];
        uvs[ui++] = vCoord;
        roadWidths[wi++] = p.width;
      }

      // Shoulder verge skirts (tapered slightly down into ground)
      const vlx = p.x - p.rx * shoulderOut;
      const vlz = p.z - p.rz * shoulderOut;
      const vly = p.y - shoulderOut * tanBank - 0.14;
      const ilx = p.x - p.rx * (halfW - 0.1);
      const ilz = p.z - p.rz * (halfW - 0.1);
      const ily = p.y - (halfW - 0.1) * tanBank - 0.01;
      const irx = p.x + p.rx * (halfW - 0.1);
      const irz = p.z + p.rz * (halfW - 0.1);
      const iry = p.y + (halfW - 0.1) * tanBank - 0.01;
      const vrx = p.x + p.rx * shoulderOut;
      const vrz = p.z + p.rz * shoulderOut;
      const vry = p.y + shoulderOut * tanBank - 0.14;

      const vBase = r * 4;
      vergeVerts.push(
        vlx - anchor.x, vly - anchor.y, vlz - anchor.z,
        ilx - anchor.x, ily - anchor.y, ilz - anchor.z,
        irx - anchor.x, iry - anchor.y, irz - anchor.z,
        vrx - anchor.x, vry - anchor.y, vrz - anchor.z,
      );
      if (r > 0) {
        const pBase = vBase - 4;
        // Left apron (+Y upward CCW winding)
        vergeInds.push(pBase, pBase + 1, vBase, pBase + 1, vBase + 1, vBase);
        // Right apron (+Y upward CCW winding)
        vergeInds.push(pBase + 2, pBase + 3, vBase + 2, pBase + 3, vBase + 3, vBase + 2);
      }

      // Guardrails (paused cleanly across connected 4-lane cross-road intersections!)
      if (this.biome.hasGuardrails) {
        const railLat = p.width * 0.5 + p.shoulderWidth + 0.35;
        const openNow = isInsideIntersectionOpening(s, 1.5);
        const pushRail = (side: -1 | 1, verts: number[], inds: number[]) => {
          const base = verts.length / 3;
          const wx = p.x + p.rx * railLat * side;
          const wz = p.z + p.rz * railLat * side;
          const wy = p.y + railLat * side * tanBank;
          verts.push(wx - anchor.x, wy - anchor.y + 0.42, wz - anchor.z);
          verts.push(wx - anchor.x, wy - anchor.y + 0.72, wz - anchor.z);
          if (r > 0 && !openNow && !isInsideIntersectionOpening(s - ROAD_STEP, 1.5)) {
            const pb = base - 2;
            if (side > 0) {
              inds.push(pb, pb + 1, base, pb + 1, base + 1, base);
            } else {
              inds.push(pb, base, pb + 1, pb + 1, base, base + 1);
            }
          }
        };
        pushRail(-1, railVertsL, railIndsL);
        pushRail(1, railVertsR, railIndsR);
      }

      // Reflective delineator posts every 28m (skipped inside intersection openings)
      if (r % 7 === 0 && s < endS && !isInsideIntersectionOpening(s, 2.0)) {
        const postLat = p.width * 0.5 + p.shoulderWidth + 0.25;
        const addPost = (side: -1 | 1, list: THREE.Matrix4[]) => {
          const wx = p.x + p.rx * postLat * side;
          const wz = p.z + p.rz * postLat * side;
          const wy = p.y + postLat * side * tanBank - 0.05;
          this.posScratch.set(wx - anchor.x, wy - anchor.y, wz - anchor.z);
          this.eulerScratch.set(0, p.heading, 0);
          this.quatScratch.setFromEuler(this.eulerScratch);
          this.scaleScratch.set(1, 1, 1);
          list.push(new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch));
        };
        addPost(-1, postsLeft);
        addPost(1, postsRight);
      }
    }

    let ii = 0;
    for (let r = 0; r < rows - 1; r++) {
      const a0 = r * 3;
      const a1 = a0 + 1;
      const a2 = a0 + 2;
      const b0 = a0 + 3;
      const b1 = a0 + 4;
      const b2 = a0 + 5;
      // Upward (+Y) CCW winding: (a1-a0) x (b0-a0) = (-i) x (+k) = +j (+Y)!
      indices[ii++] = a0;
      indices[ii++] = a1;
      indices[ii++] = b0;
      indices[ii++] = a1;
      indices[ii++] = b1;
      indices[ii++] = b0;
      indices[ii++] = a1;
      indices[ii++] = a2;
      indices[ii++] = b1;
      indices[ii++] = a2;
      indices[ii++] = b2;
      indices[ii++] = b1;
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    roadGeo.setAttribute('aRoadWidth', new THREE.BufferAttribute(roadWidths, 1));
    roadGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    roadGeo.computeVertexNormals();
    roadGeo.computeBoundingSphere();
    geometries.push(roadGeo);

    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    const vergeGeo = new THREE.BufferGeometry();
    vergeGeo.setAttribute('position', new THREE.Float32BufferAttribute(vergeVerts, 3));
    vergeGeo.setIndex(vergeInds);
    vergeGeo.computeVertexNormals();
    vergeGeo.computeBoundingSphere();
    geometries.push(vergeGeo);
    const vergeMesh = new THREE.Mesh(vergeGeo, this.vergeMat);
    vergeMesh.receiveShadow = true;
    group.add(vergeMesh);

    const addRailMesh = (verts: number[], inds: number[]) => {
      if (verts.length === 0) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.setIndex(inds);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      geometries.push(g);
      const mesh = new THREE.Mesh(g, this.railMat);
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    addRailMesh(railVertsL, railIndsL);
    addRailMesh(railVertsR, railIndsR);

    const allPosts = [...postsLeft, ...postsRight];
    if (allPosts.length > 0) {
      const midP = this.spline.sampleAtS(startS + ROAD_CHUNK_LEN * 0.5);
      const cx = midP.x - anchor.x;
      const cy = midP.y - anchor.y;
      const cz = midP.z - anchor.z;
      const postMesh = new THREE.InstancedMesh(this.postGeo, this.postMat, allPosts.length);
      const refMesh = new THREE.InstancedMesh(this.reflectorGeo, this.reflectorMat, allPosts.length);
      for (let i = 0; i < allPosts.length; i++) {
        postMesh.setMatrixAt(i, allPosts[i]);
        refMesh.setMatrixAt(i, allPosts[i]);
      }
      postMesh.instanceMatrix.needsUpdate = true;
      refMesh.instanceMatrix.needsUpdate = true;
      this.setInstancedBoundingSphere(postMesh, cx, cy, cz, ROAD_CHUNK_LEN * 1.1);
      this.setInstancedBoundingSphere(refMesh, cx, cy, cz, ROAD_CHUNK_LEN * 1.1);
      group.add(postMesh, refMesh);
      instancedMeshes.push(postMesh, refMesh);
    }

    // Highway Kilometer Marker Sign every 1000 m
    const firstKm = Math.ceil(Math.max(1000, startS) / 1000);
    const kmS = firstKm * 1000;
    if (kmS >= startS && kmS < endS) {
      const p = this.spline.sampleAtS(kmS);
      const signLat = p.width * 0.5 + p.shoulderWidth + 1.25;
      const sx = p.x + p.rx * signLat - anchor.x;
      const sz = p.z + p.rz * signLat - anchor.z;
      const sy = p.y + signLat * Math.tan(p.bank) - anchor.y;

      const signTex = createKmSignTexture(firstKm);
      const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 });
      textures.push(signTex);
      materials.push(signMat);

      const signGroup = new THREE.Group();
      signGroup.position.set(sx, sy, sz);
      signGroup.rotation.y = p.heading + Math.PI;
      const pole = new THREE.Mesh(this.signPoleGeo, this.railMat);
      const board = new THREE.Mesh(this.signBoardGeo, signMat);
      signGroup.add(pole, board);
      group.add(signGroup);
    }

    // Modern Urban Boulevard Streetlights lining both sides of the road
    if (this.biome.hasStreetlights) {
      const lampMats: THREE.Matrix4[] = [];
      for (let r = 0; r < rows; r += 8) {
        const s = startS + r * ROAD_STEP;
        if (s >= endS || isInsideIntersectionOpening(s, 3.5)) break;
        const p = this.spline.sampleAtS(s);
        const lat = p.width * 0.5 + p.shoulderWidth + 0.9;
        for (const side of [-1, 1] as const) {
          const wx = p.x + p.rx * lat * side;
          const wz = p.z + p.rz * lat * side;
          const wy = p.y + lat * side * Math.tan(p.bank);
          this.posScratch.set(wx - anchor.x, wy - anchor.y, wz - anchor.z);
          this.eulerScratch.set(0, p.heading + (side > 0 ? Math.PI : 0), 0);
          this.quatScratch.setFromEuler(this.eulerScratch);
          this.scaleScratch.set(1, 1, 1);
          lampMats.push(new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch));
        }
      }
      if (lampMats.length > 0) {
        const midP = this.spline.sampleAtS(startS + ROAD_CHUNK_LEN * 0.5);
        const poles = new THREE.InstancedMesh(this.streetPoleGeo, this.railMat, lampMats.length);
        const bulbs = new THREE.InstancedMesh(this.streetLampGeo, this.streetLampMat, lampMats.length);
        const pools = new THREE.InstancedMesh(this.lampPoolGeo, this.lampPoolMat, lampMats.length);
        for (let i = 0; i < lampMats.length; i++) {
          poles.setMatrixAt(i, lampMats[i]);
          bulbs.setMatrixAt(i, lampMats[i]);
          pools.setMatrixAt(i, lampMats[i]);
        }
        poles.instanceMatrix.needsUpdate = true;
        bulbs.instanceMatrix.needsUpdate = true;
        pools.instanceMatrix.needsUpdate = true;
        this.setInstancedBoundingSphere(
          poles,
          midP.x - anchor.x,
          midP.y - anchor.y + 4,
          midP.z - anchor.z,
          ROAD_CHUNK_LEN * 1.15,
        );
        this.setInstancedBoundingSphere(
          bulbs,
          midP.x - anchor.x,
          midP.y - anchor.y + 8,
          midP.z - anchor.z,
          ROAD_CHUNK_LEN * 1.15,
        );
        this.setInstancedBoundingSphere(
          pools,
          midP.x - anchor.x,
          midP.y - anchor.y + 1,
          midP.z - anchor.z,
          ROAD_CHUNK_LEN * 1.2,
        );
        group.add(poles, bulbs, pools);
        instancedMeshes.push(poles, bulbs, pools);
      }
    }

    // Connected 4-Lane Cross-Road Intersections (zebra crosswalks, traffic signals & overhead gantry signs!)
    const intersections = getIntersectionsInRange(startS, endS);
    for (let i = 0; i < intersections.length; i++) {
      this.buildCrossRoadIntersection(group, intersections[i], anchor, geometries, materials, textures);
    }

    return { index, group, geometries, instancedMeshes, materials, textures };
  }

  /**
   * Builds a connected 4-lane cross-road intersection deck, white zebra crosswalk stripes,
   * 4 corner traffic light signal poles, and an overhead green highway directional gantry.
   */
  private buildCrossRoadIntersection(
    group: THREE.Group,
    interS: number,
    anchor: { x: number; y: number; z: number },
    geometries: THREE.BufferGeometry[],
    materials: THREE.Material[],
    textures: THREE.Texture[],
  ): void {
    const p = this.spline.sampleAtS(interS);
    const interGroup = new THREE.Group();
    interGroup.position.set(p.x - anchor.x, p.y - anchor.y, p.z - anchor.z);
    interGroup.rotation.y = p.heading;

    const crossLen = CROSS_ROAD_HALF_LEN_M * 2;
    const crossW = ROAD_4_LANE_WIDTH_M;
    const mainHalfW = p.width * 0.5;

    // 1. Connected 4-lane cross-road asphalt ribbon extending left & right of main highway
    const crGeo = new THREE.PlaneGeometry(crossW, crossLen, 2, 16);
    crGeo.rotateX(-Math.PI / 2);
    crGeo.rotateY(Math.PI * 0.5);
    const uvAttr = crGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, uvAttr.getY(i) * (crossLen / 16));
    }
    const widthAttr = new Float32Array(uvAttr.count);
    widthAttr.fill(crossW);
    crGeo.setAttribute('aRoadWidth', new THREE.BufferAttribute(widthAttr, 1));
    geometries.push(crGeo);
    const crMesh = new THREE.Mesh(crGeo, this.roadMat);
    crMesh.position.y = -0.008;
    crMesh.receiveShadow = true;
    interGroup.add(crMesh);

    // 2. Crisp white zebra crosswalks & stop bars across main highway approaches
    const paintMat = new THREE.MeshBasicMaterial({
      color: 0xeaf0f6,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    materials.push(paintMat);
    const stripeGeo = new THREE.PlaneGeometry(0.55, 2.8);
    stripeGeo.rotateX(-Math.PI / 2);
    geometries.push(stripeGeo);
    const zCross = crossW * 0.5 + 1.6;
    for (const zSign of [-1, 1] as const) {
      for (let x = -mainHalfW + 1.2; x <= mainHalfW - 1.2; x += 1.45) {
        const sMesh = new THREE.Mesh(stripeGeo, paintMat);
        sMesh.position.set(x, 0.04, zSign * zCross);
        interGroup.add(sMesh);
      }
    }

    // 3. Four corner Traffic Signal Poles with LIVE cycling Red / Amber / Green LEDs
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 6.2, 6);
    const boxGeo = new THREE.BoxGeometry(0.45, 1.35, 0.42);
    const ledGeo = new THREE.CircleGeometry(0.14, 12);
    geometries.push(poleGeo, boxGeo, ledGeo);

    const cx = mainHalfW + p.shoulderWidth + 1.2;
    const cz = crossW * 0.5 + 2.2;
    const mainLensMats = [this.sigMainRedMat, this.sigMainAmberMat, this.sigMainGreenMat];
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const pole = new THREE.Mesh(poleGeo, this.railMat);
        pole.position.set(sx * cx, 3.1, sz * cz);
        interGroup.add(pole);

        const housing = new THREE.Mesh(boxGeo, this.trunkMat);
        housing.position.set(sx * (cx - 0.35), 5.6, sz * cz);
        interGroup.add(housing);

        // Main highway facing signal LEDs
        for (let k = 0; k < 3; k++) {
          const led = new THREE.Mesh(ledGeo, mainLensMats[k]);
          led.position.set(sx * (cx - 0.35), 5.95 - k * 0.35, sz * (cz - 0.22));
          if (sz === -1) led.rotation.y = Math.PI;
          interGroup.add(led);
        }

        // Perpendicular cross-road signal LEDs (red when main is green/amber, green when main is red!)
        const sideRed = new THREE.Mesh(ledGeo, this.sigCrossRedMat);
        sideRed.position.set(sx * (cx - 0.58), 5.88, sz * cz);
        sideRed.rotation.y = sx > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
        interGroup.add(sideRed);
        const sideGreen = new THREE.Mesh(ledGeo, this.sigCrossGreenMat);
        sideGreen.position.set(sx * (cx - 0.58), 5.34, sz * cz);
        sideGreen.rotation.y = sx > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
        interGroup.add(sideGreen);
      }
    }

    // 4. Overhead Green Highway Gantry Sign announcing 4-Lane / 8-Lane Express & Cross-Road
    const spanW = p.width + p.shoulderWidth * 2 + 2.6;
    const gantryGeo = new THREE.BoxGeometry(spanW, 0.32, 0.32);
    const legGeo = new THREE.BoxGeometry(0.32, 7.6, 0.32);
    const signTex = this.createHighwayGantryTexture(p.width >= 20 ? '8-LANE EXPRESS' : '4-LANE HIGHWAY', '← 4-LANE CROSS RD →');
    const signGeo = new THREE.PlaneGeometry(Math.min(11.5, spanW * 0.65), 1.9);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
    geometries.push(gantryGeo, legGeo, signGeo);
    materials.push(signMat);
    textures.push(signTex);

    const gz = -(crossW * 0.5 + 12.0);
    const beam = new THREE.Mesh(gantryGeo, this.railMat);
    beam.position.set(0, 7.5, gz);
    const legL = new THREE.Mesh(legGeo, this.railMat);
    legL.position.set(-spanW * 0.5, 3.8, gz);
    const legR = new THREE.Mesh(legGeo, this.railMat);
    legR.position.set(spanW * 0.5, 3.8, gz);
    const board = new THREE.Mesh(signGeo, signMat);
    board.position.set(0, 7.65, gz - 0.2);
    board.rotation.y = Math.PI; // Face approaching drivers with crisp un-mirrored text
    interGroup.add(beam, legL, legR, board);

    group.add(interGroup);
  }

  private createHighwayGantryTexture(line1: string, line2: string): THREE.Texture {
    if (typeof document === 'undefined') {
      const tex = new THREE.DataTexture(new Uint8Array([16, 108, 66, 255]), 1, 1);
      tex.needsUpdate = true;
      return tex;
    }
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const bg = ctx.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0, '#0c6b41');
    bg.addColorStop(1, '#084c2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 256);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 1000, 232);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 82px system-ui, Segoe UI, sans-serif';
    ctx.fillText(line1, 512, 92);
    ctx.font = 'bold 50px system-ui, Segoe UI, sans-serif';
    ctx.fillStyle = '#dcfce7';
    ctx.fillText(line2, 512, 180);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  }

  private buildTerrainChunk(cx: number, cz: number, lod: TerrainLODLevel): TerrainChunk {
    const key = `${cx},${cz}`;
    const startX = cx * TERRAIN_CHUNK_SIZE;
    const startZ = cz * TERRAIN_CHUNK_SIZE;

    // 3-tier Terrain LOD resolution scaling
    const baseSegs = this.preset.terrainSegments;
    const segs =
      lod === 0 ? baseSegs : lod === 1 ? Math.max(12, Math.floor(baseSegs * 0.5)) : Math.max(8, Math.floor(baseSegs * 0.25));
    const step = TERRAIN_CHUNK_SIZE / segs;

    const group = new THREE.Group();
    group.position.set(this.origin.toLocalX(startX), 0, this.origin.toLocalZ(startZ));
    const geometries: THREE.BufferGeometry[] = [];
    const instancedMeshes: THREE.InstancedMesh[] = [];

    const gridVerts = (segs + 1) * (segs + 1);
    const skirtVerts = (segs + 1) * 4;
    const totalVerts = gridVerts + skirtVerts;

    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const roadDists = new Float32Array(gridVerts);
    const indices = new Uint32Array(segs * segs * 6 + segs * 4 * 6);

    let vi = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let z = 0; z <= segs; z++) {
      for (let x = 0; x <= segs; x++) {
        const lx = x * step;
        const lz = z * step;
        const q = this.terrain.sample(startX + lx, startZ + lz);

        positions[vi * 3] = lx;
        positions[vi * 3 + 1] = q.height;
        positions[vi * 3 + 2] = lz;
        roadDists[vi] = q.roadDist;
        if (q.height < minY) minY = q.height;
        if (q.height > maxY) maxY = q.height;
        vi++;
      }
    }

    let ii = 0;
    const stride = segs + 1;
    for (let z = 0; z < segs; z++) {
      for (let x = 0; x < segs; x++) {
        const a = z * stride + x;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices[ii++] = a;
        indices[ii++] = c;
        indices[ii++] = b;
        indices[ii++] = b;
        indices[ii++] = c;
        indices[ii++] = d;
      }
    }

    // Add downward boundary skirts to eliminate LOD T-junction cracks between adjacent rings
    const skirtDepth = 18;
    let sv = gridVerts;
    const addSkirtEdge = (getTopIdx: (i: number) => number, flip: boolean) => {
      const startSv = sv;
      for (let i = 0; i <= segs; i++) {
        const top = getTopIdx(i);
        positions[sv * 3] = positions[top * 3];
        positions[sv * 3 + 1] = positions[top * 3 + 1] - skirtDepth;
        positions[sv * 3 + 2] = positions[top * 3 + 2];
        sv++;
      }
      for (let i = 0; i < segs; i++) {
        const a = getTopIdx(i);
        const b = getTopIdx(i + 1);
        const c = startSv + i;
        const d = startSv + i + 1;
        if (flip) {
          indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
          indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
        } else {
          indices[ii++] = a; indices[ii++] = b; indices[ii++] = c;
          indices[ii++] = b; indices[ii++] = d; indices[ii++] = c;
        }
      }
    };
    addSkirtEdge((i) => i, false); // North edge (z=0)
    addSkirtEdge((i) => segs * stride + i, true); // South edge (z=segs)
    addSkirtEdge((i) => i * stride, true); // West edge (x=0)
    addSkirtEdge((i) => i * stride + segs, false); // East edge (x=segs)

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    // Biome slope/elevation/road vertex coloring
    const normals = geo.getAttribute('normal') as THREE.BufferAttribute;
    const b = this.biome;
    const colorVertex = (idx: number, rd: number) => {
      const lx = positions[idx * 3];
      const wy = positions[idx * 3 + 1];
      const lz = positions[idx * 3 + 2];
      const wx = startX + lx;
      const wz = startZ + lz;
      const ny = normals.getY(idx);
      const slope = 1 - clamp(ny, 0, 1);

      const macroVar = fbm2D(wx * 0.008, wz * 0.008, this.terrain.seed + 313, 2) * 0.5 + 0.5;
      this.colTmp.copy(this.colGrass).lerp(this.colMeadow, macroVar);

      const rockT = smoothstep(1 - b.rockSlopeStart - 0.14, 1 - b.rockSlopeStart + 0.1, slope);
      const cliffT = smoothstep(0.32, 0.55, slope);
      this.colTmp.lerp(this.colRock, rockT);
      this.colTmp.lerp(this.colCliff, cliffT * 0.72);

      const snowNoise = (macroVar - 0.5) * 14;
      const snowT = smoothstep(b.snowLine - 14 + snowNoise, b.snowLine + 24 + snowNoise, wy) * (1 - cliffT * 0.7);
      this.colTmp.lerp(this.colSnow, snowT);

      if (rd < b.roadWidth * 0.5 + b.shoulderWidth + 4.5) {
        const shT = 1 - smoothstep(b.roadWidth * 0.5 + b.shoulderWidth, b.roadWidth * 0.5 + b.shoulderWidth + 4.5, rd);
        this.colTmp.lerp(this.colShoulder, shT * 0.9);
      }

      const micro = 0.92 + hash2D(Math.floor(wx * 0.25), Math.floor(wz * 0.25), this.terrain.seed + 99) * 0.16;
      colors[idx * 3] = this.colTmp.r * micro;
      colors[idx * 3 + 1] = this.colTmp.g * micro;
      colors[idx * 3 + 2] = this.colTmp.b * micro;
    };

    for (let i = 0; i < gridVerts; i++) colorVertex(i, roadDists[i]);
    for (let i = gridVerts; i < totalVerts; i++) {
      colors[i * 3] = this.colRock.r * 0.7;
      colors[i * 3 + 1] = this.colRock.g * 0.7;
      colors[i * 3 + 2] = this.colRock.b * 0.7;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeBoundingSphere();
    geometries.push(geo);

    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = lod <= 1;
    mesh.castShadow = false;
    group.add(mesh);

    const chunkMidY = (minY + maxY) * 0.5;
    const chunkRadius = TERRAIN_CHUNK_SIZE * 0.8 + (maxY - minY) * 0.5 + 16;

    this.populateChunkProps(group, startX, startZ, lod, chunkMidY, chunkRadius, instancedMeshes);

    return { key, cx, cz, lod, group, geometries, instancedMeshes };
  }

  private filterOffCrossRoads(
    items: Array<{ x: number; y: number; z: number; yaw: number; scale: number }>,
    startX: number,
    startZ: number,
    widthMargin: number,
  ): Array<{ x: number; y: number; z: number; yaw: number; scale: number }> {
    return items.filter((p) => {
      const wx = startX + p.x;
      const wz = startZ + p.z;
      const near = this.roadIndex.queryNearest(wx, wz);
      if (!near) return true;
      return !isPointInsideCrossRoad(
        wx,
        wz,
        (s) => this.spline.sampleAtS(s),
        near.sample.s,
        widthMargin,
        14,
      );
    });
  }

  private populateChunkProps(
    group: THREE.Group,
    startX: number,
    startZ: number,
    lod: TerrainLODLevel,
    chunkMidY: number,
    chunkRadius: number,
    instancedOut: THREE.InstancedMesh[],
  ): void {
    const b = this.biome;
    const densityMult = this.preset.treeDensityScale;
    if (densityMult <= 0) return;

    const maxHalfW = ROAD_8_LANE_WIDTH_M * 0.5;
    const roadClearance = maxHalfW + b.shoulderWidth + 4.2;
    const halfSize = TERRAIN_CHUNK_SIZE * 0.5;

    // 1. Trees (full multi-part geometry in LOD 0/1, ultra-light silhouette in LOD 2)
    const treeCount = Math.floor((lod === 2 ? 22 : 42) * b.treeDensity * densityMult);
    const trees = this.filterOffCrossRoads(
      generateChunkPropPlacements(
        this.terrain,
        startX,
        startZ,
        TERRAIN_CHUNK_SIZE,
        treeCount,
        0,
        roadClearance,
        9999,
        b.snowLine + 14,
      ),
      startX,
      startZ,
      6.5,
    );

    if (trees.length > 0) {
      const matrices: THREE.Matrix4[] = trees.map((p) => {
        this.posScratch.set(p.x, p.y - 0.15, p.z);
        this.eulerScratch.set(0, p.yaw, 0);
        this.quatScratch.setFromEuler(this.eulerScratch);
        this.scaleScratch.set(p.scale, p.scale * 1.04, p.scale);
        return new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch);
      });

      if (lod === 2 && b.treeStyle !== 'desert') {
        const farMesh = new THREE.InstancedMesh(this.treeLodGeo, this.treeLodMat, matrices.length);
        for (let i = 0; i < matrices.length; i++) farMesh.setMatrixAt(i, matrices[i]);
        farMesh.instanceMatrix.needsUpdate = true;
        this.setInstancedBoundingSphere(farMesh, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(farMesh);
        instancedOut.push(farMesh);
      } else if (b.treeStyle === 'desert') {
        const cacti = new THREE.InstancedMesh(this.cactusGeo, this.leafPrimaryMat, matrices.length);
        for (let i = 0; i < matrices.length; i++) cacti.setMatrixAt(i, matrices[i]);
        cacti.instanceMatrix.needsUpdate = true;
        cacti.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
        this.setInstancedBoundingSphere(cacti, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(cacti);
        instancedOut.push(cacti);
      } else if (b.treeStyle === 'palm') {
        const trunks = new THREE.InstancedMesh(this.palmTrunkGeo, this.trunkMat, matrices.length);
        const fronds = new THREE.InstancedMesh(this.palmCanopyGeo, this.leafPrimaryMat, matrices.length);
        for (let i = 0; i < matrices.length; i++) {
          trunks.setMatrixAt(i, matrices[i]);
          fronds.setMatrixAt(i, matrices[i]);
        }
        trunks.instanceMatrix.needsUpdate = true;
        fronds.instanceMatrix.needsUpdate = true;
        fronds.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
        this.setInstancedBoundingSphere(trunks, halfSize, chunkMidY, halfSize, chunkRadius);
        this.setInstancedBoundingSphere(fronds, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(trunks, fronds);
        instancedOut.push(trunks, fronds);
      } else if (b.treeStyle === 'cypress') {
        const trunks = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, matrices.length);
        const spires = new THREE.InstancedMesh(this.cypressGeo, this.leafPrimaryMat, matrices.length);
        for (let i = 0; i < matrices.length; i++) {
          trunks.setMatrixAt(i, matrices[i]);
          spires.setMatrixAt(i, matrices[i]);
        }
        trunks.instanceMatrix.needsUpdate = true;
        spires.instanceMatrix.needsUpdate = true;
        spires.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
        this.setInstancedBoundingSphere(trunks, halfSize, chunkMidY, halfSize, chunkRadius);
        this.setInstancedBoundingSphere(spires, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(trunks, spires);
        instancedOut.push(trunks, spires);
      } else if (b.treeStyle === 'street' || b.treeStyle === 'broadleaf') {
        // Real-textured multi-limb blooming Jacaranda trees (purple blossoms alternating with lush green!)
        const trunks = new THREE.InstancedMesh(this.jacarandaTrunkGeo, this.jacarandaMats.trunkMat, matrices.length);
        const greenMats = matrices.filter((_, idx) => idx % 3 === 2);
        const blossomMats = matrices.filter((_, idx) => idx % 3 !== 2);
        for (let i = 0; i < matrices.length; i++) {
          trunks.setMatrixAt(i, matrices[i]);
        }
        trunks.instanceMatrix.needsUpdate = true;
        this.setInstancedBoundingSphere(trunks, halfSize, chunkMidY + 4, halfSize, chunkRadius + 10);
        group.add(trunks);
        instancedOut.push(trunks);

        if (blossomMats.length > 0) {
          const blooms = new THREE.InstancedMesh(this.jacarandaCanopyGeo, this.jacarandaMats.blossomMat, blossomMats.length);
          for (let i = 0; i < blossomMats.length; i++) blooms.setMatrixAt(i, blossomMats[i]);
          blooms.instanceMatrix.needsUpdate = true;
          blooms.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
          this.setInstancedBoundingSphere(blooms, halfSize, chunkMidY + 7, halfSize, chunkRadius + 12);
          group.add(blooms);
          instancedOut.push(blooms);
        }
        if (greenMats.length > 0) {
          const fronds = new THREE.InstancedMesh(this.jacarandaCanopyGeo, this.jacarandaMats.leavesMat, greenMats.length);
          for (let i = 0; i < greenMats.length; i++) fronds.setMatrixAt(i, greenMats[i]);
          fronds.instanceMatrix.needsUpdate = true;
          fronds.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
          this.setInstancedBoundingSphere(fronds, halfSize, chunkMidY + 7, halfSize, chunkRadius + 12);
          group.add(fronds);
          instancedOut.push(fronds);
        }
      } else {
        const isPine = b.treeStyle === 'pine';
        const trunks = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, matrices.length);
        const crown1 = new THREE.InstancedMesh(
          isPine ? this.pineCrownGeo : this.leafCrownGeo,
          this.leafPrimaryMat,
          matrices.length,
        );
        for (let i = 0; i < matrices.length; i++) {
          trunks.setMatrixAt(i, matrices[i]);
          crown1.setMatrixAt(i, matrices[i]);
        }
        trunks.instanceMatrix.needsUpdate = true;
        crown1.instanceMatrix.needsUpdate = true;
        crown1.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
        this.setInstancedBoundingSphere(trunks, halfSize, chunkMidY, halfSize, chunkRadius);
        this.setInstancedBoundingSphere(crown1, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(trunks, crown1);
        instancedOut.push(trunks, crown1);

        if (isPine) {
          const crown2 = new THREE.InstancedMesh(this.pineTopGeo, this.leafSecondaryMat, matrices.length);
          for (let i = 0; i < matrices.length; i++) crown2.setMatrixAt(i, matrices[i]);
          crown2.instanceMatrix.needsUpdate = true;
          crown2.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
          this.setInstancedBoundingSphere(crown2, halfSize, chunkMidY, halfSize, chunkRadius);
          group.add(crown2);
          instancedOut.push(crown2);
        }
      }
    }

    // 1b. Accent Jacaranda hero trees lining Alpine, Countryside & Coastal roads
    if (
      lod <= 1 &&
      (b.treeStyle === 'pine' || b.treeStyle === 'cypress' || b.treeStyle === 'palm') &&
      densityMult > 0
    ) {
      const heroTrees = this.filterOffCrossRoads(
        generateChunkPropPlacements(
          this.terrain,
          startX,
          startZ,
          TERRAIN_CHUNK_SIZE,
          Math.max(2, Math.floor(6 * densityMult)),
          619,
          roadClearance + 1.5,
          roadClearance + 65,
          b.snowLine,
        ),
        startX,
        startZ,
        7.5,
      );
      if (heroTrees.length > 0) {
        const trunks = new THREE.InstancedMesh(this.jacarandaTrunkGeo, this.jacarandaMats.trunkMat, heroTrees.length);
        const fronds = new THREE.InstancedMesh(this.jacarandaCanopyGeo, this.jacarandaMats.blossomMat, heroTrees.length);
        for (let i = 0; i < heroTrees.length; i++) {
          const p = heroTrees[i];
          const sc = 0.85 + p.scale * 0.35;
          this.posScratch.set(p.x, p.y - 0.25, p.z);
          this.eulerScratch.set(0, p.yaw, 0);
          this.quatScratch.setFromEuler(this.eulerScratch);
          this.scaleScratch.set(sc, sc, sc);
          this.mat4Scratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
          trunks.setMatrixAt(i, this.mat4Scratch);
          fronds.setMatrixAt(i, this.mat4Scratch);
        }
        trunks.instanceMatrix.needsUpdate = true;
        fronds.instanceMatrix.needsUpdate = true;
        fronds.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
        this.setInstancedBoundingSphere(trunks, halfSize, chunkMidY + 4, halfSize, chunkRadius + 10);
        this.setInstancedBoundingSphere(fronds, halfSize, chunkMidY + 7, halfSize, chunkRadius + 12);
        group.add(trunks, fronds);
        instancedOut.push(trunks, fronds);
      }
    }

    // 2. Bushes / Shrubs (LOD 0 and LOD 1)
    if (lod <= 1) {
      const bushCount = Math.floor((lod === 0 ? 48 : 20) * b.bushDensity * densityMult);
      const bushes = this.filterOffCrossRoads(
        generateChunkPropPlacements(
          this.terrain,
          startX,
          startZ,
          TERRAIN_CHUNK_SIZE,
          bushCount,
          101,
          roadClearance - 1.4,
          9999,
          b.snowLine + 6,
        ),
        startX,
        startZ,
        4.5,
      );
      if (bushes.length > 0) {
        const bushMesh = new THREE.InstancedMesh(this.bushGeo, this.bushMat, bushes.length);
        for (let i = 0; i < bushes.length; i++) {
          const p = bushes[i];
          this.posScratch.set(p.x, p.y - 0.1, p.z);
          this.eulerScratch.set(0, p.yaw, 0);
          this.quatScratch.setFromEuler(this.eulerScratch);
          this.scaleScratch.set(p.scale * 1.1, p.scale * 0.85, p.scale);
          this.mat4Scratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
          bushMesh.setMatrixAt(i, this.mat4Scratch);
        }
        bushMesh.instanceMatrix.needsUpdate = true;
        this.setInstancedBoundingSphere(bushMesh, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(bushMesh);
        instancedOut.push(bushMesh);
      }
    }

    // 3. Instanced Wind-Sway Grass Tufts (LOD 0 only, gated by quality tier)
    if (lod === 0 && this.preset.grassEnabled && b.grassDensity > 0) {
      const grassCount = Math.floor(240 * b.grassDensity * Math.min(1.3, densityMult));
      const grass = this.filterOffCrossRoads(
        generateChunkPropPlacements(
          this.terrain,
          startX,
          startZ,
          TERRAIN_CHUNK_SIZE,
          grassCount,
          211,
          ROAD_8_LANE_WIDTH_M * 0.5 + b.shoulderWidth + 0.8,
          9999,
          b.snowLine + 2,
        ),
        startX,
        startZ,
        3.5,
      );
      if (grass.length > 0) {
        const grassMesh = new THREE.InstancedMesh(this.grassGeo, this.grassMat, grass.length);
        for (let i = 0; i < grass.length; i++) {
          const p = grass[i];
          this.posScratch.set(p.x, p.y - 0.05, p.z);
          this.eulerScratch.set(0, p.yaw, 0);
          this.quatScratch.setFromEuler(this.eulerScratch);
          this.scaleScratch.set(p.scale * 1.15, p.scale * (0.85 + (i % 3) * 0.2), p.scale * 1.15);
          this.mat4Scratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
          grassMesh.setMatrixAt(i, this.mat4Scratch);
        }
        grassMesh.instanceMatrix.needsUpdate = true;
        this.setInstancedBoundingSphere(grassMesh, halfSize, chunkMidY, halfSize, chunkRadius);
        group.add(grassMesh);
        instancedOut.push(grassMesh);
      }
    }

    // 4. Boulders / Rocks
    const rockCount = Math.floor((lod === 2 ? 6 : 16) * b.rockDensity * Math.max(0.5, densityMult));
    const rocks = this.filterOffCrossRoads(
      generateChunkPropPlacements(
        this.terrain,
        startX,
        startZ,
        TERRAIN_CHUNK_SIZE,
        rockCount,
        307,
        roadClearance - 1.2,
        9999,
        9999,
      ),
      startX,
      startZ,
      4.5,
    );
    if (rocks.length > 0) {
      const rockMesh = new THREE.InstancedMesh(this.rockGeo, this.rockMat, rocks.length);
      for (let i = 0; i < rocks.length; i++) {
        const p = rocks[i];
        const sc = 0.5 + p.scale * 1.15;
        this.posScratch.set(p.x, p.y - 0.25 * sc, p.z);
        this.eulerScratch.set(0.08 * Math.sin(p.yaw), p.yaw, 0.08 * Math.cos(p.yaw));
        this.quatScratch.setFromEuler(this.eulerScratch);
        this.scaleScratch.set(sc * 1.12, sc * 0.78, sc);
        this.mat4Scratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
        rockMesh.setMatrixAt(i, this.mat4Scratch);
      }
      rockMesh.instanceMatrix.needsUpdate = true;
      rockMesh.receiveShadow = lod === 0;
      this.setInstancedBoundingSphere(rockMesh, halfSize, chunkMidY, halfSize, chunkRadius);
      group.add(rockMesh);
      instancedOut.push(rockMesh);
    }

    // 5. Distinct Biome Landmarks & Uploaded City/Village Building Pack
    const lmTarget =
      b.landmarkKind === 'skyscraper'
        ? Math.floor((lod === 2 ? 4 : 7) * b.landmarkDensity * Math.max(0.6, densityMult))
        : Math.floor((lod === 2 ? 1 : 2) * b.landmarkDensity * Math.max(0.6, densityMult));
    const lmClearance = b.landmarkKind === 'skyscraper' ? ROAD_8_LANE_WIDTH_M * 0.5 + b.shoulderWidth + 28 : roadClearance + 14;

    // Populate uploaded low-poly OBJ buildings (Hospital, Bank, Shop, Flats, Houses)
    if (this.buildingPack) {
      this.populateBuildingPackProps(group, startX, startZ, lod, chunkMidY, chunkRadius, instancedOut);
    }

    if (lmTarget > 0) {
      const landmarks = this.filterOffCrossRoads(
        generateChunkPropPlacements(
          this.terrain,
          startX,
          startZ,
          TERRAIN_CHUNK_SIZE,
          lmTarget,
          509,
          lmClearance,
          9999,
          b.snowLine + 40,
        ),
        startX,
        startZ,
        b.landmarkKind === 'skyscraper' ? 28.0 : 12.0,
      );
      if (landmarks.length > 0) {
        if (b.landmarkKind === 'skyscraper') {
          const towers = new THREE.InstancedMesh(this.skyscraperGeo, this.skyscraperMat, landmarks.length);
          for (let i = 0; i < landmarks.length; i++) {
            const p = landmarks[i];
            const w = 14 + p.scale * 12;
            const d = 14 + ((i * 7) % 10) * 1.4;
            const h = 28 + p.scale * 52 + (i % 3) * 18;
            this.posScratch.set(p.x, p.y - 0.5, p.z);
            this.eulerScratch.set(0, Math.round(p.yaw / (Math.PI * 0.5)) * (Math.PI * 0.5), 0);
            this.quatScratch.setFromEuler(this.eulerScratch);
            this.scaleScratch.set(w, h, d);
            towers.setMatrixAt(i, new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch));
          }
          towers.instanceMatrix.needsUpdate = true;
          this.setInstancedBoundingSphere(towers, halfSize, chunkMidY + 32, halfSize, chunkRadius + 40);
          group.add(towers);
          instancedOut.push(towers);
        } else if (b.landmarkKind === 'chalet' && !this.buildingPack) {
          const walls = new THREE.InstancedMesh(this.chaletBodyGeo, this.chaletWallMat, landmarks.length);
          const roofs = new THREE.InstancedMesh(this.chaletRoofGeo, this.chaletRoofMat, landmarks.length);
          for (let i = 0; i < landmarks.length; i++) {
            const p = landmarks[i];
            this.posScratch.set(p.x, p.y - 0.25, p.z);
            this.eulerScratch.set(0, p.yaw, 0);
            this.quatScratch.setFromEuler(this.eulerScratch);
            this.scaleScratch.set(1, 1, 1);
            const m = new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch);
            walls.setMatrixAt(i, m);
            roofs.setMatrixAt(i, m);
          }
          walls.instanceMatrix.needsUpdate = true;
          roofs.instanceMatrix.needsUpdate = true;
          this.setInstancedBoundingSphere(walls, halfSize, chunkMidY + 4, halfSize, chunkRadius);
          this.setInstancedBoundingSphere(roofs, halfSize, chunkMidY + 6, halfSize, chunkRadius);
          group.add(walls, roofs);
          instancedOut.push(walls, roofs);
        } else if (b.landmarkKind === 'lighthouse') {
          const lh = new THREE.InstancedMesh(this.lighthouseGeo, this.lighthouseMat, landmarks.length);
          for (let i = 0; i < landmarks.length; i++) {
            const p = landmarks[i];
            this.posScratch.set(p.x, p.y - 0.5, p.z);
            this.eulerScratch.set(0, p.yaw, 0);
            this.quatScratch.setFromEuler(this.eulerScratch);
            this.scaleScratch.set(1, 1, 1);
            lh.setMatrixAt(i, new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch));
          }
          lh.instanceMatrix.needsUpdate = true;
          this.setInstancedBoundingSphere(lh, halfSize, chunkMidY + 10, halfSize, chunkRadius);
          group.add(lh);
          instancedOut.push(lh);
        } else if (b.landmarkKind === 'windmill') {
          const wm = new THREE.InstancedMesh(this.windmillGeo, this.windmillMat, landmarks.length);
          for (let i = 0; i < landmarks.length; i++) {
            const p = landmarks[i];
            this.posScratch.set(p.x, p.y - 0.4, p.z);
            this.eulerScratch.set(0, p.yaw, 0);
            this.quatScratch.setFromEuler(this.eulerScratch);
            this.scaleScratch.set(1, 1, 1);
            wm.setMatrixAt(i, new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch));
          }
          wm.instanceMatrix.needsUpdate = true;
          this.setInstancedBoundingSphere(wm, halfSize, chunkMidY + 8, halfSize, chunkRadius);
          group.add(wm);
          instancedOut.push(wm);
        } else {
          // Desert mesa pillars & tropical mossy jungle monolith arches
          const mp = new THREE.InstancedMesh(this.mesaPillarGeo, this.rockMat, landmarks.length);
          for (let i = 0; i < landmarks.length; i++) {
            const p = landmarks[i];
            const sc = 0.8 + p.scale * 0.9;
            this.posScratch.set(p.x, p.y - 1.0, p.z);
            this.eulerScratch.set(0, p.yaw, 0);
            this.quatScratch.setFromEuler(this.eulerScratch);
            this.scaleScratch.set(sc, sc * 1.1, sc * 0.85);
            mp.setMatrixAt(i, new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch));
          }
          mp.instanceMatrix.needsUpdate = true;
          this.setInstancedBoundingSphere(mp, halfSize, chunkMidY + 12, halfSize, chunkRadius);
          group.add(mp);
          instancedOut.push(mp);
        }
      }
    }
  }

  /**
   * Places instanced buildings from the uploaded OBJ pack (Hospital, Bank, Shop, Flats, Houses)
   * with road clearance, overlap spacing checks, and slope checks so they sit flush on terrain.
   */
  private populateBuildingPackProps(
    group: THREE.Group,
    startX: number,
    startZ: number,
    lod: TerrainLODLevel,
    chunkMidY: number,
    chunkRadius: number,
    instancedOut: THREE.InstancedMesh[],
  ): void {
    const pack = this.buildingPack;
    if (!pack) return;
    const b = this.biome;
    const halfSize = TERRAIN_CHUNK_SIZE * 0.5;
    const densityMult = this.preset.treeDensityScale;

    let pool: BuildingKind[];
    let targetCount: number;
    const maxHalfW = ROAD_8_LANE_WIDTH_M * 0.5;
    let minRoadClearance = maxHalfW + b.shoulderWidth + 10;

    switch (b.landmarkKind) {
      case 'skyscraper': // Modern Urban: full district with Hospital, Bank, Shop, Flats & Houses
        pool = ['hospital', 'hospital', 'bank', 'shop', 'shop', 'flat', 'flat2', 'flat', 'house', 'house2', 'house3', 'house4', 'house5'];
        targetCount = Math.floor((lod === 2 ? 6 : 16) * Math.max(0.7, densityMult));
        minRoadClearance = maxHalfW + b.shoulderWidth + 8;
        break;
      case 'chalet': // Alpine Mountains: mountain village replacing boxy chalets
        pool = ['house', 'house2', 'house3', 'house4', 'house5', 'shop', 'flat'];
        targetCount = Math.floor((lod === 2 ? 2 : 7) * Math.max(0.65, densityMult));
        minRoadClearance = maxHalfW + b.shoulderWidth + 10;
        break;
      case 'windmill': // European Countryside: cozy village houses, shops & banks
        pool = ['house', 'house2', 'house3', 'house4', 'house5', 'shop', 'bank'];
        targetCount = Math.floor((lod === 2 ? 2 : 7) * Math.max(0.65, densityMult));
        minRoadClearance = maxHalfW + b.shoulderWidth + 10;
        break;
      case 'lighthouse': // Coastal Highway: beachside shops & cottages
        pool = ['shop', 'house', 'house2', 'house4', 'house5'];
        targetCount = Math.floor((lod === 2 ? 1 : 4) * Math.max(0.6, densityMult));
        minRoadClearance = maxHalfW + b.shoulderWidth + 11;
        break;
      case 'mesa_arch': // Desert: sparse roadside diner/shop & outpost houses
        pool = ['shop', 'house4', 'house2'];
        targetCount = lod === 2 ? 0 : 2;
        minRoadClearance = maxHalfW + b.shoulderWidth + 12;
        break;
      default: // Tropical jungle stays mostly natural
        pool = ['shop', 'house2'];
        targetCount = lod === 2 ? 0 : 1;
        minRoadClearance = maxHalfW + b.shoulderWidth + 12;
        break;
    }

    if (targetCount <= 0) return;

    const candidates = generateChunkPropPlacements(
      this.terrain,
      startX,
      startZ,
      TERRAIN_CHUNK_SIZE,
      targetCount * 2,
      733,
      minRoadClearance,
      b.landmarkKind === 'skyscraper' ? 140 : 110,
      b.snowLine + 12,
    );
    if (candidates.length === 0) return;

    const placed: Array<{ x: number; z: number; r: number }> = [];
    const buckets = new Map<string, { kind: BuildingKind; palette: BuildingPaletteId; mats: THREE.Matrix4[] }>();
    let spawned = 0;

    for (let i = 0; i < candidates.length && spawned < targetCount; i++) {
      const p = candidates[i];
      const wx = startX + p.x;
      const wz = startZ + p.z;

      // Reject buildings blocking any connected 4-lane cross-road corridor
      const nearest = this.roadIndex.queryNearest(wx, wz);
      if (
        nearest &&
        (isInsideIntersectionOpening(nearest.sample.s, 14.0) ||
          isPointInsideCrossRoad(wx, wz, (s) => this.spline.sampleAtS(s), nearest.sample.s, 11.5, 16))
      ) {
        continue;
      }

      // Reject steep slopes so houses never perch unnaturally on cliffs
      const hL = this.terrain.sample(wx - 4, wz).height;
      const hR = this.terrain.sample(wx + 4, wz).height;
      const hD = this.terrain.sample(wx, wz - 4).height;
      const hU = this.terrain.sample(wx, wz + 4).height;
      const maxDiff = Math.max(Math.abs(hL - hR), Math.abs(hD - hU));
      if (maxDiff > (b.landmarkKind === 'skyscraper' ? 3.5 : 4.2)) continue;

      const pickHash = hash2D(Math.floor(wx * 0.37) + i, Math.floor(wz * 0.37), this.terrain.seed + 881);
      const kind = pool[Math.floor(pickHash * pool.length) % pool.length];
      const spec = BUILDING_MODEL_SPECS[kind];

      // Prevent building-to-building overlap
      let overlaps = false;
      for (let j = 0; j < placed.length; j++) {
        const q = placed[j];
        const minD = spec.footprintRadius + q.r + 3.0;
        const dx = p.x - q.x;
        const dz = p.z - q.z;
        if (dx * dx + dz * dz < minD * minD) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      placed.push({ x: p.x, z: p.z, r: spec.footprintRadius });

      const palHash = hash2D(Math.floor(wx * 0.51), Math.floor(wz * 0.51) + i, this.terrain.seed + 443);
      const palette = spec.palettes[Math.floor(palHash * spec.palettes.length) % spec.palettes.length];

      // Orient building cleanly toward the nearest road point!
      const yaw = nearest ? Math.atan2(nearest.sample.x - wx, nearest.sample.z - wz) : p.yaw;
      const sc = spec.scale * (0.9 + (p.scale - 0.8) * 0.25);

      this.posScratch.set(p.x, p.y - spec.sinkY, p.z);
      this.eulerScratch.set(0, yaw, 0);
      this.quatScratch.setFromEuler(this.eulerScratch);
      this.scaleScratch.set(sc, sc, sc);
      const mat4 = new THREE.Matrix4().compose(this.posScratch, this.quatScratch, this.scaleScratch);

      const bucketKey = `${kind}:${palette}`;
      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = { kind, palette, mats: [] };
        buckets.set(bucketKey, bucket);
      }
      bucket.mats.push(mat4);
      spawned++;
    }

    for (const bucket of buckets.values()) {
      const geo = pack.geometries[bucket.kind];
      const mat = pack.materials[bucket.palette];
      const im = new THREE.InstancedMesh(geo, mat, bucket.mats.length);
      for (let i = 0; i < bucket.mats.length; i++) {
        im.setMatrixAt(i, bucket.mats[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = lod === 0 && this.preset.shadowMapSize >= 1024;
      im.receiveShadow = true;
      this.setInstancedBoundingSphere(im, halfSize, chunkMidY + 10, halfSize, chunkRadius + 24);
      group.add(im);
      instancedOut.push(im);
    }
  }

  public getActiveChunkCount(): number {
    return this.terrainChunks.size + this.roadChunks.size;
  }

  public getMemoryStats(): WorldMemoryStats {
    let activeInstancedMeshes = 0;
    let lod0Chunks = 0;
    let lod1Chunks = 0;
    let lod2Chunks = 0;

    for (const c of this.terrainChunks.values()) {
      activeInstancedMeshes += c.instancedMeshes.length;
      if (c.lod === 0) lod0Chunks++;
      else if (c.lod === 1) lod1Chunks++;
      else lod2Chunks++;
    }
    for (const r of this.roadChunks.values()) {
      activeInstancedMeshes += r.instancedMeshes.length;
    }

    return {
      activeTerrainChunks: this.terrainChunks.size,
      activeRoadChunks: this.roadChunks.size,
      activeInstancedMeshes,
      createdTerrainChunks: this.createdTerrainChunks,
      disposedTerrainChunks: this.disposedTerrainChunks,
      createdRoadChunks: this.createdRoadChunks,
      disposedRoadChunks: this.disposedRoadChunks,
      lod0Chunks,
      lod1Chunks,
      lod2Chunks,
    };
  }

  public dispose(): void {
    this.isDisposed = true;
    this.clearChunks();
    if (this.waterMesh) {
      this.root.remove(this.waterMesh);
      this.waterMesh.geometry.dispose();
      this.waterMat?.dispose();
    }
    this.terrainMat.dispose();
    this.roadMat.dispose();
    this.vergeMat.dispose();
    this.railMat.dispose();
    this.postMat.dispose();
    this.reflectorMat.dispose();
    this.trunkMat.dispose();
    this.leafPrimaryMat.dispose();
    this.leafSecondaryMat.dispose();
    this.treeLodMat.dispose();
    this.bushMat.dispose();
    this.grassMat.dispose();
    this.rockMat.dispose();
    this.skyscraperMat.dispose();
    this.skyscraperTex.dispose();
    this.skyscraperRoughTex.dispose();
    this.skyscraperEmissiveTex.dispose();
    this.lighthouseMat.dispose();
    this.lighthouseTex.dispose();
    this.chaletWallMat.dispose();
    this.chaletRoofMat.dispose();
    this.windmillMat.dispose();
    this.streetLampMat.dispose();
    this.lampPoolMat.dispose();
    this.lampPoolTex.dispose();
    this.sigMainRedMat.dispose();
    this.sigMainAmberMat.dispose();
    this.sigMainGreenMat.dispose();
    this.sigCrossRedMat.dispose();
    this.sigCrossGreenMat.dispose();
    for (const pl of this.lampLights) {
      pl.parent?.remove(pl);
    }
    this.trunkGeo.dispose();
    this.pineCrownGeo.dispose();
    this.pineTopGeo.dispose();
    this.leafCrownGeo.dispose();
    this.palmTrunkGeo.dispose();
    this.palmCanopyGeo.dispose();
    this.cypressGeo.dispose();
    this.treeLodGeo.dispose();
    this.jacarandaTrunkGeo.dispose();
    this.jacarandaCanopyGeo.dispose();
    this.jacarandaMats.dispose();
    this.cactusGeo.dispose();
    this.bushGeo.dispose();
    this.grassGeo.dispose();
    this.rockGeo.dispose();
    this.postGeo.dispose();
    this.reflectorGeo.dispose();
    this.signBoardGeo.dispose();
    this.signPoleGeo.dispose();
    this.skyscraperGeo.dispose();
    this.chaletBodyGeo.dispose();
    this.chaletRoofGeo.dispose();
    this.lighthouseGeo.dispose();
    this.windmillGeo.dispose();
    this.mesaPillarGeo.dispose();
    this.streetPoleGeo.dispose();
    this.streetLampGeo.dispose();
    this.lampPoolGeo.dispose();
  }
}
