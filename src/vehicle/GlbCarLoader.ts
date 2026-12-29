import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface GlbVehicleConfig {
  url: string;
  targetLength: number;
  /** Optional manual yaw override (radians) if a custom .glb faces sideways/backwards. */
  yawOffsetRad?: number;
  /** Explicit 180-degree flip if model lacks Front/Back node hints and points backwards. */
  flip180?: boolean;
}

/**
 * ╔════════════════════════════════════════════════════════════════════════╗
 * ║  CUSTOM .GLB CAR MODEL DROP-IN MAP                                     ║
 * ║  Drop any .glb file in public/models/ and map its vehicle ID below.    ║
 * ║  Scale, grounding, forward orientation, wheel detection & HDRI clear-  ║
 * ║  coat reflections are applied automatically.                           ║
 * ╚════════════════════════════════════════════════════════════════════════╝
 */
export const VEHICLE_GLB_MODELS: Record<string, GlbVehicleConfig> = {
  gt_coupe: { url: '/models/corvette_stingray.glb', targetLength: 4.54 },
  ev_sedan: { url: '/models/toyota_supra.glb', targetLength: 4.44 },
  overland_suv: { url: '/models/jeep_willys.glb', targetLength: 3.92, flip180: true },
};

export interface GlbWheelRig {
  node: THREE.Object3D;
  baseQuat: THREE.Quaternion;
  localSpinAxis: THREE.Vector3;
}

export interface LoadedGlbCar {
  group: THREE.Group;
  wheels: GlbWheelRig[];
  length: number;
  width: number;
  height: number;
}

const gltfCache = new Map<string, Promise<GLTF>>();

function loadGltfOnce(url: string): Promise<GLTF> {
  const existing = gltfCache.get(url);
  if (existing) return existing;
  const loader = new GLTFLoader();
  const promise = loader.loadAsync(url);
  gltfCache.set(url, promise);
  return promise;
}

const HELPER_MESH_RE = /ground|floor|plane001|shadow|outline/i;
const WHEEL_NODE_RE = /wheel|tire|tyre|roue|^w[1-4](_|$)/i;
const FRONT_RE = /front|avant|headlight|blinker/i;
const BACK_RE = /back|rear|tail|exhaust|spoiler/i;
const GLASS_MAT_RE = /glass|window|windshield|windsheild/i;
const PAINT_MAT_RE = /paint|body|hull|willys|material$/i;
const LIGHT_FRONT_RE = /glowavant|headlight|^light$/i;
const LIGHT_BACK_RE = /glowback|glass_red|taillight/i;

/**
 * Loads, normalizes, grounds, orients (+Z forward), enhances materials for night HDRI
 * reflections, and detects spinning wheels for any custom `.glb` car model.
 */
export async function loadGlbCarModel(
  config: GlbVehicleConfig,
  paintColorOverride?: number,
): Promise<LoadedGlbCar> {
  const gltf = await loadGltfOnce(config.url);
  const raw = gltf.scene.clone(true);

  // 1. Hide baked ground/shadow/outline helper meshes BEFORE bounding box calculation
  raw.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const matName = Array.isArray(obj.material)
        ? obj.material.map((m) => m.name).join(' ')
        : obj.material?.name ?? '';
      if (HELPER_MESH_RE.test(obj.name) || HELPER_MESH_RE.test(matName)) {
        obj.visible = false;
      }
    }
  });
  raw.updateMatrixWorld(true);

  // 2. Measure raw visible bounding box (excluding hidden helper planes)
  const rawBox = new THREE.Box3();
  raw.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) {
      rawBox.expandByObject(obj);
    }
  });
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  // 3. Auto-orient longest horizontal axis along +Z forward
  const holder = new THREE.Group();
  holder.add(raw);
  let yaw = 0;
  if (config.yawOffsetRad !== undefined) {
    yaw = config.yawOffsetRad;
  } else if (rawSize.x > rawSize.z) {
    yaw = Math.PI / 2;
  }
  raw.rotation.y = yaw;
  holder.updateMatrixWorld(true);

  // Check Front vs Back marker centroids to guarantee +Z points forward (never backwards!)
  const frontSum = { z: 0, n: 0 };
  const backSum = { z: 0, n: 0 };
  const tmpC = new THREE.Vector3();
  const tmpBox = new THREE.Box3();
  raw.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    tmpBox.setFromObject(obj).getCenter(tmpC);
    const label = `${obj.name} ${obj.parent?.name ?? ''}`;
    if (FRONT_RE.test(label) && !BACK_RE.test(label)) {
      frontSum.z += tmpC.z;
      frontSum.n++;
    } else if (BACK_RE.test(label) && !FRONT_RE.test(label)) {
      backSum.z += tmpC.z;
      backSum.n++;
    }
  });
  if (config.flip180) {
    raw.rotation.y += Math.PI;
    holder.updateMatrixWorld(true);
  } else if (config.yawOffsetRad === undefined && frontSum.n > 0 && backSum.n > 0) {
    const fMean = frontSum.z / frontSum.n;
    const bMean = backSum.z / backSum.n;
    if (fMean < bMean) {
      raw.rotation.y += Math.PI;
      holder.updateMatrixWorld(true);
    }
  }

  // 4. Uniformly scale so length matches physics chassis and ground tires flush at y = 0
  const orientedBox = new THREE.Box3();
  raw.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) orientedBox.expandByObject(obj);
  });
  const oSize = new THREE.Vector3();
  const oCenter = new THREE.Vector3();
  orientedBox.getSize(oSize);
  orientedBox.getCenter(oCenter);

  const longestHoriz = Math.max(0.01, Math.max(oSize.x, oSize.z));
  const scale = config.targetLength / longestHoriz;
  raw.scale.multiplyScalar(scale);
  raw.position.set(
    -oCenter.x * scale,
    -orientedBox.min.y * scale,
    -oCenter.z * scale,
  );
  holder.updateMatrixWorld(true);

  // 5. Enhance PBR materials for crisp HDRI night reflections & shadows + collect wheel nodes
  const wheels: THREE.Object3D[] = [];
  const wheelSeen = new Set<THREE.Object3D>();
  const clonedMats = new Map<THREE.Material, THREE.Material>();

  const cloneMat = (m: THREE.Material): THREE.Material => {
    const cached = clonedMats.get(m);
    if (cached) return cached;
    const next = m.clone();
    if (next instanceof THREE.MeshStandardMaterial) {
      const mName = next.name ?? '';
      next.envMapIntensity = 1.45;
      if (GLASS_MAT_RE.test(mName)) {
        next.envMapIntensity = 1.75;
        next.roughness = Math.min(next.roughness, 0.08);
      } else if (LIGHT_FRONT_RE.test(mName)) {
        next.emissive.setHex(0xfff4d8);
        next.emissiveIntensity = 3.2;
      } else if (LIGHT_BACK_RE.test(mName)) {
        next.emissive.setHex(0xff2228);
        next.emissiveIntensity = 2.6;
      } else if (paintColorOverride !== undefined && PAINT_MAT_RE.test(mName)) {
        next.color.setHex(paintColorOverride);
        next.metalness = Math.max(next.metalness, 0.62);
        next.roughness = Math.min(next.roughness, 0.22);
      }
      if (next instanceof THREE.MeshPhysicalMaterial && PAINT_MAT_RE.test(mName)) {
        next.clearcoat = 1.0;
        next.clearcoatRoughness = 0.06;
      }
    }
    clonedMats.set(m, next);
    return next;
  };

  raw.traverse((obj) => {
    if (
      !wheelSeen.has(obj) &&
      WHEEL_NODE_RE.test(obj.name) &&
      obj.children.length > 0 &&
      !HELPER_MESH_RE.test(obj.name)
    ) {
      // Only take top-level wheel transform pivots (not nested mesh child duplicate)
      if (!obj.parent || !WHEEL_NODE_RE.test(obj.parent.name)) {
        wheelSeen.add(obj);
        wheels.push(obj);
      }
    }
    if (obj instanceof THREE.Mesh && obj.visible) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(cloneMat);
      } else if (obj.material) {
        obj.material = cloneMat(obj.material);
      }
      if (
        wheels.length === 0 &&
        !wheelSeen.has(obj) &&
        WHEEL_NODE_RE.test(obj.name) &&
        !HELPER_MESH_RE.test(obj.name)
      ) {
        wheelSeen.add(obj);
        wheels.push(obj);
      }
    }
  });

  const finalBox = new THREE.Box3();
  holder.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) finalBox.expandByObject(obj);
  });
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  // Preserve each wheel's original FBX rest quaternion and compute its true local spin axle (+X in car space)!
  // Fixes Supra wheels previously snapping flat sideways when overwriting .rotation.x directly.
  holder.updateMatrixWorld(true);
  const wheelRigs: GlbWheelRig[] = [];
  const tmpParentQ = new THREE.Quaternion();
  const tmpNodeQ = new THREE.Quaternion();
  const carAxle = new THREE.Vector3(1, 0, 0);
  for (const wNode of wheels) {
    const baseQuat = wNode.quaternion.clone();
    wNode.getWorldQuaternion(tmpNodeQ);
    if (wNode.parent) {
      wNode.parent.getWorldQuaternion(tmpParentQ);
    } else {
      tmpParentQ.identity();
    }
    const localSpinAxis = carAxle.clone().applyQuaternion(tmpNodeQ.clone().invert()).normalize();
    wheelRigs.push({ node: wNode, baseQuat, localSpinAxis });
  }

  return {
    group: holder,
    wheels: wheelRigs,
    length: finalSize.z,
    width: finalSize.x,
    height: finalSize.y,
  };
}
