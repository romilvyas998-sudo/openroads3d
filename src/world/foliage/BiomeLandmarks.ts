import * as THREE from 'three';

/**
 * High-resolution architectural glass curtain-wall skyscraper textures:
 * - Diffuse map: anodized aluminum mullions, sky-tinted glass panes, blinds/floor depth (NO fake yellow day dots!)
 * - Roughness map: mirror-smooth glass (reflects HDRI sky!) vs matte steel/concrete spandrels
 * - Emissive map: warm amber / cool office interior rooms active ONLY in Night Mode
 */
export function createSkyscraperWindowTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([32, 48, 72, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  // Brushed architectural concrete/anodized aluminum frame base
  ctx.fillStyle = '#313946';
  ctx.fillRect(0, 0, 512, 1024);

  let s = 54321;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const floorH = 26;
  const colW = 32;
  for (let y = 0; y < 1024; y += floorH) {
    // Architectural spandrel band between floors
    ctx.fillStyle = '#3e4756';
    ctx.fillRect(0, y, 512, 7);
    ctx.fillStyle = '#252c36';
    ctx.fillRect(0, y + 7, 512, 2);

    const floorTint = (rand() - 0.5) * 14;
    for (let x = 0; x < 512; x += colW) {
      const shade = rand();
      const baseR = Math.round(38 + shade * 24 + floorTint * 0.5);
      const baseG = Math.round(58 + shade * 30 + floorTint * 0.7);
      const baseB = Math.round(82 + shade * 38 + floorTint);

      // Subtle vertical sky-reflection gradient inside every window pane
      const grad = ctx.createLinearGradient(0, y + 9, 0, y + floorH - 2);
      grad.addColorStop(0, `rgb(${Math.min(255, baseR + 18)}, ${Math.min(255, baseG + 24)}, ${Math.min(255, baseB + 32)})`);
      grad.addColorStop(1, `rgb(${Math.max(12, baseR - 14)}, ${Math.max(16, baseG - 14)}, ${Math.max(22, baseB - 10)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x + 3, y + 9, colW - 6, floorH - 11);

      // Subtle diagonal architectural reflection glint on select glass panels
      if (shade > 0.62) {
        ctx.fillStyle = 'rgba(200, 224, 248, 0.10)';
        ctx.fillRect(x + 4, y + 10, (colW - 8) * 0.48, floorH - 13);
      }

      // Crisp vertical aluminum mullion divider
      ctx.fillStyle = '#2d3542';
      ctx.fillRect(x, y, 3, floorH);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Roughness map: glass panes stay glossy (low roughness ~0.10) while mullions/spandrels stay matte (~0.72). */
export function createSkyscraperRoughnessTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#b8b8b8'; // matte metal/concrete frame (~0.72)
  ctx.fillRect(0, 0, 512, 1024);

  const floorH = 26;
  const colW = 32;
  ctx.fillStyle = '#1a1a1a'; // glossy reflective glass (~0.10)
  for (let y = 0; y < 1024; y += floorH) {
    for (let x = 0; x < 512; x += colW) {
      ctx.fillRect(x + 3, y + 9, colW - 6, floorH - 11);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Night-only glowing office/apartment window emissive map (completely OFF during Day Mode!). */
export function createSkyscraperEmissiveTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 512, 1024);

  let s = 91731;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const floorH = 26;
  const colW = 32;
  for (let y = 0; y < 1024; y += floorH) {
    // Cluster lit rooms realistically by floor office suites
    const suiteActive = rand() > 0.35;
    for (let x = 0; x < 512; x += colW) {
      const v = rand();
      if ((suiteActive && v > 0.62) || v > 0.86) {
        ctx.fillStyle = v > 0.78 ? '#ffdba0' : v > 0.68 ? '#c7e0ff' : '#ffb86b';
        ctx.fillRect(x + 4, y + 10, colW - 8, floorH - 13);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createLighthouseStripeTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([230, 230, 230, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#f1f5f9' : '#c8332b';
    ctx.fillRect(0, i * (256 / 6), 128, 256 / 6 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Graceful slightly curved palm trunk. */
export function buildPalmTrunkGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.14, 0.28, 7.2, 6, 4);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + 3.6;
    const bend = (y / 7.2) * (y / 7.2) * 1.1;
    pos.setX(i, pos.getX(i) + bend);
    pos.setY(i, y);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Sweeping palm canopy cluster sitting atop palm trunk tip. */
export function buildPalmCanopyGeo(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(2.9, 1.9, 7);
  g.rotateX(Math.PI);
  g.translate(1.1, 7.4, 0);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Tall slender Mediterranean cypress silhouette for European countryside. */
export function buildCypressGeo(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(1.1, 8.6, 7);
  g.translate(0, 5.2, 0);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Stepped architectural skyscraper tower silhouette with recessed crown & penthouse. */
export function buildSkyscraperGeo(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(1.0, 0.78, 1.0);
  base.translate(0, 0.39, 0);
  const mid = new THREE.BoxGeometry(0.84, 0.16, 0.84);
  mid.translate(0, 0.86, 0);
  const crown = new THREE.BoxGeometry(0.54, 0.06, 0.54);
  crown.translate(0, 0.97, 0);
  const bN = base.toNonIndexed();
  const mN = mid.toNonIndexed();
  const cN = crown.toNonIndexed();
  base.dispose();
  mid.dispose();
  crown.dispose();
  const merged = mergeGeometries([bN, mN, cN], false);
  bN.dispose();
  mN.dispose();
  cN.dispose();
  if (!merged) {
    const fallback = new THREE.BoxGeometry(1, 1, 1);
    fallback.translate(0, 0.5, 0);
    return fallback;
  }
  merged.computeBoundingSphere();
  return merged;
}

/** Alpine timber mountain chalet base. */
export function buildChaletBodyGeo(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(8.5, 4.6, 6.4);
  g.translate(0, 2.3, 0);
  g.computeBoundingSphere();
  return g;
}

export function buildChaletRoofGeo(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(6.8, 3.6, 4);
  g.rotateY(Math.PI / 4);
  g.scale(1.1, 1, 0.85);
  g.translate(0, 6.2, 0);
  g.computeBoundingSphere();
  return g;
}

/** Coastal lighthouse tower. */
export function buildLighthouseGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1.4, 2.6, 18.0, 10);
  g.translate(0, 9.0, 0);
  g.computeBoundingSphere();
  return g;
}

/** European stone windmill tower. */
export function buildWindmillTowerGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1.9, 3.2, 12.0, 9);
  g.translate(0, 6.0, 0);
  g.computeBoundingSphere();
  return g;
}

/** Desert sandstone arch/monolith pillar. */
export function buildMesaPillarGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(2.8, 5.2, 16.0, 7);
  g.translate(0, 8.0, 0);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Urban & highway streetlight pole with solid base footing collar. */
export function buildStreetlightPoleGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.08, 0.22, 7.6, 8);
  g.translate(0, 3.7, 0);
  g.computeBoundingSphere();
  return g;
}

export function buildStreetlightLampGeo(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.85, 0.18, 0.36);
  g.translate(0.42, 7.55, 0);
  g.computeBoundingSphere();
  return g;
}
