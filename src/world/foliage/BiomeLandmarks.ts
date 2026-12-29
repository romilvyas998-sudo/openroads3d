import * as THREE from 'three';

/**
 * Procedural landmark, skyscraper, lighthouse, windmill, chalet, and palm tree builders.
 * Zero external asset downloads — works 100% offline with headless Node fallback textures.
 */
export function createSkyscraperWindowTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([32, 48, 72, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#1b2738';
  ctx.fillRect(0, 0, 256, 512);

  let s = 54321;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  for (let y = 10; y < 502; y += 16) {
    for (let x = 10; x < 246; x += 18) {
      const lit = rand();
      if (lit > 0.68) {
        ctx.fillStyle = lit > 0.88 ? '#ffe7a8' : '#b7d5f2';
      } else {
        ctx.fillStyle = '#26384f';
      }
      ctx.fillRect(x, y, 12, 9);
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

/** Modern urban skyscraper tower unit (scaled per instance!). */
export function buildSkyscraperGeo(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  g.computeBoundingSphere();
  return g;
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
