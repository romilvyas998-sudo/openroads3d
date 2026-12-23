import * as THREE from 'three';

/**
 * Shared procedural geometries & GPU wind-sway materials for grass, bushes, trees, and km signs.
 * Zero CPU matrix updates per frame: wind animation executes entirely in vertex shader.
 */
export interface WindMaterialUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
}

export function createWindSwayMaterial(
  colorHex: number,
  roughness: number,
  uniforms: WindMaterialUniforms,
  swayAmount = 0.24,
  doubleSided = false,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness,
    metalness: 0.02,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;
    shader.uniforms.uSwayAmount = { value: swayAmount };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform float uSwayAmount;
      `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        float hMask = smoothstep(0.05, 1.2, position.y);
        float phase = 0.0;
        #ifdef USE_INSTANCING
          phase = instanceMatrix[3][0] * 0.17 + instanceMatrix[3][2] * 0.23;
        #endif
        float gust = sin(uTime * 1.9 + phase) + 0.45 * sin(uTime * 3.7 + phase * 1.7);
        transformed.x += gust * uSwayAmount * uWindStrength * hMask;
        transformed.z += gust * uSwayAmount * 0.5 * uWindStrength * hMask;
      `,
      );
  };

  return mat;
}

/** Builds a lightweight 3-blade crossed grass tuft cluster (only 12 tris per tuft!). */
export function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const angles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];

  for (const ang of angles) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const w = 0.28;
    const h = 0.72;
    const lean = 0.14;

    // Tapered triangular blade leaning slightly outward
    const x0 = -sa * w;
    const z0 = ca * w;
    const x1 = sa * w;
    const z1 = -ca * w;
    const xt = ca * lean;
    const zt = sa * lean;

    positions.push(x0, 0, z0, x1, 0, z1, xt, h, zt);
    normals.push(ca, 0.45, sa, ca, 0.45, sa, ca, 0.85, sa);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Builds a lush multi-lobed organic bush silhouette. */
export function buildBushGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.95, 0);
  g.scale(1.3, 0.68, 1.15);
  g.translate(0, 0.44, 0);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Ultra-lightweight distant tree LOD silhouette (single tapered pyramid for far rings). */
export function buildTreeLODGeometry(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(2.7, 9.2, 5);
  g.translate(0, 4.6, 0);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Generates a crisp highway kilometer marker sign canvas texture (with headless fallback). */
export function createKmSignTexture(km: number): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([15, 107, 71, 255]);
    const tex = new THREE.DataTexture(data, 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f6b47';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 112, 112);

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.font = 'bold 48px system-ui, sans-serif';
  ctx.fillText(`${km}`, 64, 68);
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText('KM', 64, 102);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
