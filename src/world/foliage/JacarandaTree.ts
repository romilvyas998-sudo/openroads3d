import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WindMaterialUniforms } from './FoliageMaterials';

export const JACARANDA_BARK_URL = '/models/trees/jacaranda_bark.jpg';
export const JACARANDA_LEAVES_URL = '/models/trees/jacaranda_leaves.png';

/** Helper creating a tapered curved limb tube between control points. */
function makeTaperedBranch(
  points: THREE.Vector3[],
  rBottom: number,
  rTop: number,
  tubularSegs: number,
  radialSegs: number,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubularSegs, 1.0, radialSegs, false);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const ringCount = tubularSegs + 1;
  const vertsPerRing = radialSegs + 1;

  for (let i = 0; i < ringCount; i++) {
    const t = i / tubularSegs;
    const center = curve.getPointAt(t);
    const r = rBottom + (rTop - rBottom) * Math.pow(t, 0.78);
    for (let j = 0; j < vertsPerRing; j++) {
      const idx = i * vertsPerRing + j;
      const vx = pos.getX(idx) - center.x;
      const vy = pos.getY(idx) - center.y;
      const vz = pos.getZ(idx) - center.z;
      pos.setXYZ(idx, center.x + vx * r, center.y + vy * r, center.z + vz * r);
    }
  }
  geo.computeVertexNormals();
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  return nonIdx;
}

/**
 * Builds a realistic multi-limb spreading Jacaranda trunk + branch skeleton
 * (~320 triangles total — lightweight enough for dense InstancedMesh forests).
 */
export function buildJacarandaTrunkGeometry(): {
  geometry: THREE.BufferGeometry;
  branchTips: THREE.Vector3[];
} {
  const parts: THREE.BufferGeometry[] = [];
  const branchTips: THREE.Vector3[] = [];

  // Main flared gnarled trunk
  parts.push(
    makeTaperedBranch(
      [
        new THREE.Vector3(0, -0.35, 0),
        new THREE.Vector3(0.12, 1.2, 0.06),
        new THREE.Vector3(-0.08, 2.7, -0.05),
        new THREE.Vector3(0.05, 3.9, 0.04),
      ],
      0.56,
      0.3,
      6,
      6,
    ),
  );

  // 5 spreading primary limbs
  const limbs: Array<{ ang: number; reach: number; h: number; baseY: number }> = [
    { ang: 0.2, reach: 3.1, h: 6.9, baseY: 3.1 },
    { ang: 1.48, reach: 3.3, h: 7.3, baseY: 3.35 },
    { ang: 2.75, reach: 2.9, h: 6.6, baseY: 3.0 },
    { ang: 4.02, reach: 3.4, h: 7.1, baseY: 3.2 },
    { ang: 5.25, reach: 2.8, h: 6.8, baseY: 3.5 },
  ];

  for (let i = 0; i < limbs.length; i++) {
    const l = limbs[i];
    const cos = Math.cos(l.ang);
    const sin = Math.sin(l.ang);
    const tip = new THREE.Vector3(cos * l.reach, l.h, sin * l.reach);
    branchTips.push(tip);

    const mid = new THREE.Vector3(cos * l.reach * 0.52, l.baseY + (l.h - l.baseY) * 0.56, sin * l.reach * 0.52);
    parts.push(
      makeTaperedBranch(
        [new THREE.Vector3(0, l.baseY, 0), mid, tip],
        0.23,
        0.09,
        4,
        5,
      ),
    );

    // Forked secondary branch spreading outward/upward for fuller natural silhouette
    const subAng = l.ang + (i % 2 === 0 ? 0.45 : -0.45);
    const subTip = new THREE.Vector3(
      Math.cos(subAng) * (l.reach + 1.05),
      l.h + 0.85,
      Math.sin(subAng) * (l.reach + 1.05),
    );
    branchTips.push(subTip);
    parts.push(makeTaperedBranch([mid, subTip], 0.13, 0.045, 3, 4));
  }

  // Central crown apex branch
  const apex = new THREE.Vector3(0.18, 8.25, -0.15);
  branchTips.push(apex);
  parts.push(
    makeTaperedBranch(
      [new THREE.Vector3(0.04, 3.6, 0.02), new THREE.Vector3(-0.18, 6.1, 0.12), apex],
      0.2,
      0.06,
      4,
      5,
    ),
  );

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge Jacaranda trunk geometry');
  }
  merged.computeBoundingSphere();
  return { geometry: merged, branchTips };
}

/**
 * Builds lush arching fern-like alpha-cutout canopy frond cards mapped to
 * the real scanned Jacaranda leaf atlas (`jacaranda_leaves.png`).
 */
export function buildJacarandaCanopyGeometry(branchTips: THREE.Vector3[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  // Gently arched frond card (2x2 segments) so foliage drapes naturally from every angle
  const makeCard = (w: number, h: number, droop: number): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(w, h, 2, 2);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const curve = -(x * x * 0.06 + y * y * 0.04) * droop;
      p.setZ(i, curve);
    }
    g.computeVertexNormals();
    const nonIdx = g.toNonIndexed();
    g.dispose();
    return nonIdx;
  };

  for (let i = 0; i < branchTips.length; i++) {
    const tip = branchTips[i];
    // 2 crossed, arched frond clusters per branch tip for full 3D volume
    for (let k = 0; k < 2; k++) {
      const card = makeCard(3.85, 3.65, 1.35);
      const yaw = (i * 1.17 + k * 1.58) % (Math.PI * 2);
      const pitch = -Math.PI * 0.34 + (k === 0 ? 0.24 : -0.18) + Math.sin(i * 2.1) * 0.14;
      const roll = Math.cos(i * 1.7 + k) * 0.28;
      euler.set(pitch, yaw, roll);
      quat.setFromEuler(euler);
      pos.set(
        tip.x + Math.cos(yaw) * 0.32,
        tip.y + 0.18 + (k === 0 ? 0.25 : -0.2),
        tip.z + Math.sin(yaw) * 0.32,
      );
      scl.set(1, 1, 1);
      mat4.compose(pos, quat, scl);
      card.applyMatrix4(mat4);
      parts.push(card);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge Jacaranda canopy geometry');
  }
  merged.computeBoundingSphere();
  return merged;
}

export interface JacarandaMaterialSet {
  trunkMat: THREE.MeshStandardMaterial;
  leavesMat: THREE.MeshStandardMaterial;
  blossomMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/** Creates photorealistic bark & GPU wind-swaying alpha-cutout leaf materials. */
export function createJacarandaMaterials(
  windUniforms: WindMaterialUniforms,
  onTextureReady?: () => void,
): JacarandaMaterialSet {
  const texLoader = typeof window !== 'undefined' ? new THREE.TextureLoader() : null;

  let barkTex: THREE.Texture | null = null;
  let leafTex: THREE.Texture | null = null;
  let blossomTex: THREE.Texture | null = null;

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x6f5a49,
    roughness: 0.94,
    metalness: 0.02,
  });

  const leavesMat = new THREE.MeshStandardMaterial({
    color: 0x4b703a,
    roughness: 0.82,
    metalness: 0.02,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });

  // Iconic lavender-violet blooming Jacaranda canopy variant (mapped to the same real fern atlas!)
  const blossomMat = new THREE.MeshStandardMaterial({
    color: 0xa67eff,
    emissive: 0x261442,
    emissiveIntensity: 0.2,
    roughness: 0.8,
    metalness: 0.01,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });

  const applyWindSway = (mat: THREE.MeshStandardMaterial) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windUniforms.uTime;
      shader.uniforms.uWindStrength = windUniforms.uWindStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWindTime;
          uniform float uWindStrength;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float hMask = clamp((transformed.y - 4.0) * 0.22, 0.0, 1.0);
          float sway = sin(uWindTime * 1.45 + transformed.x * 0.8 + transformed.z * 0.7) * 0.16 * uWindStrength * hMask;
          transformed.x += sway;
          transformed.z += sway * 0.65;`,
        );
    };
  };
  applyWindSway(leavesMat);
  applyWindSway(blossomMat);

  if (texLoader) {
    texLoader.load(JACARANDA_BARK_URL, (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(2, 4);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      barkTex = tex;
      trunkMat.color.setHex(0xffffff);
      trunkMat.map = tex;
      trunkMat.needsUpdate = true;
      onTextureReady?.();
    });
    texLoader.load(JACARANDA_LEAVES_URL, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      leafTex = tex;
      leavesMat.color.setHex(0xffffff);
      leavesMat.map = tex;
      leavesMat.needsUpdate = true;

      // Convert scanned frond luminance + alpha into luminous purple-lavender Jacaranda blossoms!
      if (typeof document !== 'undefined' && tex.image) {
        const img = tex.image as HTMLImageElement;
        const c = document.createElement('canvas');
        c.width = img.width || 512;
        c.height = img.height || 512;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, c.width, c.height);
          const id = ctx.getImageData(0, 0, c.width, c.height);
          const px = id.data;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i + 3] < 20) continue;
            const lum = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
            const lift = 0.65 + lum * 0.85;
            px[i] = Math.min(255, Math.round(166 * lift)); // R (lavender)
            px[i + 1] = Math.min(255, Math.round(122 * lift)); // G
            px[i + 2] = Math.min(255, Math.round(248 * lift)); // B (violet)
          }
          ctx.putImageData(id, 0, 0);
          const nextBlossomTex = new THREE.CanvasTexture(c);
          nextBlossomTex.colorSpace = THREE.SRGBColorSpace;
          nextBlossomTex.anisotropy = 4;
          nextBlossomTex.needsUpdate = true;
          blossomTex?.dispose();
          blossomTex = nextBlossomTex;
          blossomMat.color.setHex(0xffffff);
          blossomMat.map = blossomTex;
          blossomMat.needsUpdate = true;
        }
      }
      onTextureReady?.();
    });
  }

  return {
    trunkMat,
    leavesMat,
    blossomMat,
    dispose: () => {
      barkTex?.dispose();
      leafTex?.dispose();
      blossomTex?.dispose();
      trunkMat.dispose();
      leavesMat.dispose();
      blossomMat.dispose();
    },
  };
}
