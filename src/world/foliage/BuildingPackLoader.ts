import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type BuildingKind =
  | 'hospital'
  | 'bank'
  | 'shop'
  | 'flat'
  | 'flat2'
  | 'house'
  | 'house2'
  | 'house3'
  | 'house4'
  | 'house5';

export type BuildingPaletteId =
  | 'hotel'
  | 'shop'
  | 'house1'
  | 'house2'
  | 'house3'
  | 'house4'
  | 'marble';

export interface BuildingModelSpec {
  id: BuildingKind;
  objUrl: string;
  /** Default uniform scale converting Blender units to realistic world metres. */
  scale: number;
  /** Preferred palette variants (randomly chosen deterministically per chunk instance). */
  palettes: BuildingPaletteId[];
  /** Approximate ground footprint radius in metres (after scaling) for safe spacing. */
  footprintRadius: number;
  /** Recommended vertical sink in metres so buildings never float on sloped terrain. */
  sinkY: number;
}

const BASE_PATH = '/models/buildings';

export const BUILDING_PALETTE_URLS: Record<Exclude<BuildingPaletteId, 'marble'>, string> = {
  hotel: `${BASE_PATH}/textures/Hotel.png`,
  shop: `${BASE_PATH}/textures/Shop.png`,
  house1: `${BASE_PATH}/textures/HouseTexture1.png`,
  house2: `${BASE_PATH}/textures/HouseTexture2.png`,
  house3: `${BASE_PATH}/textures/HouseTexture3.png`,
  house4: `${BASE_PATH}/textures/HouseTexture4.png`,
};

export const BUILDING_MODEL_SPECS: Record<BuildingKind, BuildingModelSpec> = {
  hospital: {
    id: 'hospital',
    objUrl: `${BASE_PATH}/Hospital.obj`,
    scale: 4.5,
    palettes: ['hotel'],
    footprintRadius: 11.5,
    sinkY: 0.75,
  },
  bank: {
    id: 'bank',
    objUrl: `${BASE_PATH}/Bank.obj`,
    scale: 4.8,
    palettes: ['marble'],
    footprintRadius: 12.0,
    sinkY: 0.75,
  },
  shop: {
    id: 'shop',
    objUrl: `${BASE_PATH}/Shop.obj`,
    scale: 4.6,
    palettes: ['shop'],
    footprintRadius: 7.5,
    sinkY: 0.55,
  },
  flat: {
    id: 'flat',
    objUrl: `${BASE_PATH}/Flat.obj`,
    scale: 4.9,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 7.5,
    sinkY: 0.65,
  },
  flat2: {
    id: 'flat2',
    objUrl: `${BASE_PATH}/Flat2.obj`,
    scale: 4.9,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 7.5,
    sinkY: 0.65,
  },
  house: {
    id: 'house',
    objUrl: `${BASE_PATH}/House.obj`,
    scale: 5.2,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 6.2,
    sinkY: 0.55,
  },
  house2: {
    id: 'house2',
    objUrl: `${BASE_PATH}/House2.obj`,
    scale: 5.2,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 5.6,
    sinkY: 0.55,
  },
  house3: {
    id: 'house3',
    objUrl: `${BASE_PATH}/House3.obj`,
    scale: 5.0,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 5.6,
    sinkY: 0.55,
  },
  house4: {
    id: 'house4',
    objUrl: `${BASE_PATH}/House4.obj`,
    scale: 5.0,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 7.2,
    sinkY: 0.55,
  },
  house5: {
    id: 'house5',
    objUrl: `${BASE_PATH}/House5.obj`,
    scale: 4.8,
    palettes: ['house1', 'house2', 'house3', 'house4'],
    footprintRadius: 7.8,
    sinkY: 0.55,
  },
};

export const BUILDING_KIND_LIST: BuildingKind[] = Object.keys(BUILDING_MODEL_SPECS) as BuildingKind[];

export interface LoadedBuildingPack {
  geometries: Record<BuildingKind, THREE.BufferGeometry>;
  materials: Record<BuildingPaletteId, THREE.MeshStandardMaterial>;
  setNightMode: (isDark: boolean) => void;
}

let cachedPackPromise: Promise<LoadedBuildingPack | null> | null = null;

/** Identifies the pale cyan window-glass swatch (#CCF7F8) inside the 32x32 palette PNGs. */
export function isWindowSwatchPixel(r: number, g: number, b: number): boolean {
  return r > 175 && g > 215 && b > 220 && b > r + 18;
}

function buildWindowEmissiveTexture(sourceTex: THREE.Texture): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const img = sourceTex.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!img || !('width' in img) || img.width <= 0 || img.height <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img as CanvasImageSource, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    if (isWindowSwatchPixel(px[i], px[i + 1], px[i + 2])) {
      // Warm glowing interior window light at night
      px[i] = 255;
      px[i + 1] = 218;
      px[i + 2] = 132;
      px[i + 3] = 255;
    } else {
      px[i] = 0;
      px[i + 1] = 0;
      px[i + 2] = 0;
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);

  const emTex = new THREE.CanvasTexture(canvas);
  emTex.magFilter = THREE.NearestFilter;
  emTex.minFilter = THREE.NearestFilter;
  emTex.generateMipmaps = false;
  emTex.colorSpace = THREE.SRGBColorSpace;
  emTex.flipY = sourceTex.flipY;
  emTex.needsUpdate = true;
  return emTex;
}

function normalizeBuildingGeometry(obj: THREE.Object3D): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  obj.updateMatrixWorld(true);

  obj.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    let g = child.geometry.clone();
    g.applyMatrix4(child.matrixWorld);
    if (g.index) {
      const nonIdx = g.toNonIndexed();
      g.dispose();
      g = nonIdx;
    }
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    // Strip unexpected extra attributes so multi-mesh merging always succeeds
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        g.deleteAttribute(attrName);
      }
    }
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    parts.push(g);
  });

  if (parts.length === 0) {
    return new THREE.BoxGeometry(1, 1, 1);
  }

  let merged: THREE.BufferGeometry;
  if (parts.length === 1) {
    merged = parts[0];
  } else {
    const result = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!result) {
      throw new Error('Failed to merge building OBJ geometry parts');
    }
    merged = result;
  }

  merged.computeBoundingBox();
  const bb = merged.boundingBox!;
  const centerX = (bb.min.x + bb.max.x) * 0.5;
  const centerZ = (bb.min.z + bb.max.z) * 0.5;
  merged.translate(-centerX, -bb.min.y, -centerZ);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Loads all 10 uploaded city/village `.obj` building models and their crisp `32×32`
 * color-palette textures once (cached singleton). Safe in headless Node environments.
 */
export function loadBuildingPack(): Promise<LoadedBuildingPack | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedPackPromise) return cachedPackPromise;

  cachedPackPromise = (async () => {
    try {
      const texLoader = new THREE.TextureLoader();
      const objLoader = new OBJLoader();

      const paletteIds = Object.keys(BUILDING_PALETTE_URLS) as Array<Exclude<BuildingPaletteId, 'marble'>>;
      const materials = {} as Record<BuildingPaletteId, THREE.MeshStandardMaterial>;

      // Marble material for the classical Bank building (no UVs)
      materials.marble = new THREE.MeshStandardMaterial({
        color: 0xe6e4dd,
        roughness: 0.72,
        metalness: 0.04,
      });

      const windowMats: THREE.MeshStandardMaterial[] = [];

      await Promise.all(
        paletteIds.map(async (pid) => {
          const tex = await texLoader.loadAsync(BUILDING_PALETTE_URLS[pid]);
          // Crisp nearest-neighbor sampling prevents bleeding across the 32x32 swatch grid
          tex.magFilter = THREE.NearestFilter;
          tex.minFilter = THREE.NearestFilter;
          tex.generateMipmaps = false;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;

          const emissiveMap = buildWindowEmissiveTexture(tex);
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.78,
            metalness: 0.05,
            emissive: emissiveMap ? 0xffd27d : 0x000000,
            emissiveMap: emissiveMap ?? undefined,
            emissiveIntensity: 0,
          });
          materials[pid] = mat;
          if (emissiveMap) windowMats.push(mat);
        }),
      );

      const geometries = {} as Record<BuildingKind, THREE.BufferGeometry>;
      await Promise.all(
        BUILDING_KIND_LIST.map(async (kind) => {
          const obj = await objLoader.loadAsync(BUILDING_MODEL_SPECS[kind].objUrl);
          geometries[kind] = normalizeBuildingGeometry(obj);
        }),
      );

      const setNightMode = (isDark: boolean) => {
        const ei = isDark ? 1.65 : 0.0;
        for (const m of windowMats) {
          m.emissiveIntensity = ei;
        }
      };

      return { geometries, materials, setNightMode };
    } catch (err) {
      console.warn('[BuildingPackLoader] Failed to load building pack:', err);
      cachedPackPromise = null;
      return null;
    }
  })();

  return cachedPackPromise;
}
