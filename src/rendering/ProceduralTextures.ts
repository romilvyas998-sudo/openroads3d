import * as THREE from 'three';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltRoughnessMap: THREE.CanvasTexture;
  asphaltNormalMap: THREE.CanvasTexture;
  rainSpriteMap: THREE.CanvasTexture;
  snowSpriteMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  dispose(): void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

/** Deterministic fast LCG for repeatable crisp textures. */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates high-quality procedural PBR textures offscreen at startup:
 * - 1024px asphalt albedo with micro-aggregate chips, tire wear polish, tar cracks, weathered markings & rumble edges
 * - Sobel-derived normal map from heightfield aggregate & cracks
 * - Roughness map differentiating coarse aggregate, polished tire tracks, and matte gravel edges
 * - Soft radial snow flake sprite & contact AO blob
 */
export function createProceduralTextures(maxAnisotropy: number, highRes = true): ProceduralTextureSet {
  const W = highRes ? 1024 : 512;
  const H = highRes ? 1024 : 512;
  const rand = makeRng(420739);

  // Build reusable height buffer for accurate albedo + normal + roughness alignment
  const heightBuf = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const coarse = Math.sin(x * 0.08 + y * 0.02) * Math.cos(y * 0.06 - x * 0.03) * 0.12;
      const chip = (rand() - 0.5) * 0.55;
      const fine = (rand() - 0.5) * 0.25;
      heightBuf[y * W + x] = 0.5 + coarse + chip + fine;
    }
  }

  // Subtle winding tar-sealed longitudinal micro-crack
  const crackX = Math.floor(W * 0.34);
  let cx = crackX;
  for (let y = 0; y < H; y++) {
    cx += (rand() - 0.5) * 2.1;
    const xi = Math.max(2, Math.min(W - 3, Math.round(cx)));
    for (let o = -1; o <= 1; o++) {
      heightBuf[y * W + xi + o] *= o === 0 ? 0.25 : 0.7;
    }
  }

  // 1) Asphalt Albedo Canvas
  const [albCanvas, aCtx] = makeCanvas(W, H);
  const grad = aCtx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0.0, '#5a5247');
  grad.addColorStop(0.055, '#3b3d42');
  grad.addColorStop(0.22, '#272a2f'); // left wheel rut darkening
  grad.addColorStop(0.32, '#2e3137');
  grad.addColorStop(0.45, '#35393f');
  grad.addColorStop(0.55, '#35393f');
  grad.addColorStop(0.68, '#2e3137');
  grad.addColorStop(0.78, '#272a2f'); // right wheel rut darkening
  grad.addColorStop(0.945, '#3b3d42');
  grad.addColorStop(1.0, '#5a5247');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, W, H);

  const imgData = aCtx.getImageData(0, 0, W, H);
  const d = imgData.data;
  for (let i = 0; i < W * H; i++) {
    const h = heightBuf[i];
    const delta = (h - 0.5) * 44;
    const p = i * 4;
    d[p] = Math.max(0, Math.min(255, d[p] + delta));
    d[p + 1] = Math.max(0, Math.min(255, d[p + 1] + delta));
    d[p + 2] = Math.max(0, Math.min(255, d[p + 2] + delta + 1));
  }
  aCtx.putImageData(imgData, 0, 0);

  // Subtle dark tar-seal line inside micro-crack
  aCtx.strokeStyle = 'rgba(20, 22, 26, 0.55)';
  aCtx.lineWidth = highRes ? 2.5 : 1.5;
  aCtx.beginPath();
  cx = crackX;
  aCtx.moveTo(cx, 0);
  for (let y = 0; y < H; y += 8) {
    cx += (rand() - 0.5) * 5;
    aCtx.lineTo(Math.max(W * 0.25, Math.min(W * 0.44, cx)), y);
  }
  aCtx.stroke();

  // Crisp subtle edge rumble indentations
  const edgeW = Math.round(W * 0.014);
  aCtx.fillStyle = 'rgba(24, 26, 30, 0.32)';
  const rumbleStep = Math.round(H / 24);
  for (let y = 0; y < H; y += rumbleStep) {
    aCtx.fillRect(Math.round(W * 0.032), y, edgeW, Math.round(rumbleStep * 0.35));
    aCtx.fillRect(Math.round(W * 0.968 - edgeW), y, edgeW, Math.round(rumbleStep * 0.35));
  }

  // Slightly weathered painted outer edge lines
  aCtx.fillStyle = 'rgba(238, 240, 243, 0.9)';
  const lineW = highRes ? 14 : 8;
  aCtx.fillRect(Math.round(W * 0.056), 0, lineW, H);
  aCtx.fillRect(Math.round(W * 0.944 - lineW), 0, lineW, H);

  // Dashed amber highway center line
  aCtx.fillStyle = 'rgba(238, 184, 58, 0.94)';
  const cW = highRes ? 16 : 9;
  aCtx.fillRect(Math.round(W * 0.5 - cW * 0.5), Math.round(H * 0.08), cW, Math.round(H * 0.36));
  aCtx.fillRect(Math.round(W * 0.5 - cW * 0.5), Math.round(H * 0.58), cW, Math.round(H * 0.36));

  // Subtle paint wear speckles over markings
  aCtx.fillStyle = 'rgba(42, 46, 52, 0.22)';
  for (let i = 0; i < (highRes ? 160 : 80); i++) {
    const px = Math.floor(rand() * W);
    const py = Math.floor(rand() * H);
    aCtx.fillRect(px, py, 2 + rand() * 3, 2 + rand() * 4);
  }

  // 2) Roughness Map (polished tire ruts = smoother specular sheen; aggregate = matte)
  const NW = highRes ? 512 : 256;
  const NH = highRes ? 512 : 256;
  const [rghCanvas, rCtx] = makeCanvas(NW, NH);
  const rGrad = rCtx.createLinearGradient(0, 0, NW, 0);
  rGrad.addColorStop(0.0, '#f5f5f5');
  rGrad.addColorStop(0.14, '#dcdcdc');
  rGrad.addColorStop(0.24, '#929292'); // polished tire rut
  rGrad.addColorStop(0.45, '#cfcfcf');
  rGrad.addColorStop(0.55, '#cfcfcf');
  rGrad.addColorStop(0.76, '#929292'); // polished tire rut
  rGrad.addColorStop(0.86, '#dcdcdc');
  rGrad.addColorStop(1.0, '#f5f5f5');
  rCtx.fillStyle = rGrad;
  rCtx.fillRect(0, 0, NW, NH);
  const rData = rCtx.getImageData(0, 0, NW, NH);
  for (let y = 0; y < NH; y++) {
    for (let x = 0; x < NW; x++) {
      const sy = highRes ? y * 2 : y * 2;
      const sx = highRes ? x * 2 : x * 2;
      const h = heightBuf[(sy % H) * W + (sx % W)];
      const n = (h - 0.5) * 65;
      const idx = (y * NW + x) * 4;
      const v = Math.max(70, Math.min(252, rData.data[idx] + n));
      rData.data[idx] = rData.data[idx + 1] = rData.data[idx + 2] = v;
    }
  }
  rCtx.putImageData(rData, 0, 0);

  // 3) Sobel-derived Asphalt Normal Map from heightBuf
  const [nrmCanvas, nCtx] = makeCanvas(NW, NH);
  const nData = nCtx.createImageData(NW, NH);
  const strength = 2.4;
  for (let y = 0; y < NH; y++) {
    const sy = (y * (H / NH)) | 0;
    const yUp = (sy - 1 + H) % H;
    const yDn = (sy + 1) % H;
    for (let x = 0; x < NW; x++) {
      const sx = (x * (W / NW)) | 0;
      const xLt = (sx - 1 + W) % W;
      const xRt = (sx + 1) % W;
      const dX = (heightBuf[sy * W + xRt] - heightBuf[sy * W + xLt]) * strength;
      const dY = (heightBuf[yDn * W + sx] - heightBuf[yUp * W + sx]) * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(dX, dY, nz);
      const idx = (y * NW + x) * 4;
      nData.data[idx] = Math.round(((-dX * invLen) * 0.5 + 0.5) * 255);
      nData.data[idx + 1] = Math.round(((-dY * invLen) * 0.5 + 0.5) * 255);
      nData.data[idx + 2] = Math.round(((nz * invLen) * 0.5 + 0.5) * 255);
      nData.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nData, 0, 0);

  // 4) Soft radial snowflake sprite
  const [snowCanvas, snCtx] = makeCanvas(64, 64);
  const snGrad = snCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  snGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
  snGrad.addColorStop(0.45, 'rgba(235, 245, 255, 0.65)');
  snGrad.addColorStop(1.0, 'rgba(220, 235, 255, 0.0)');
  snCtx.fillStyle = snGrad;
  snCtx.fillRect(0, 0, 64, 64);

  // 5) Soft raindrop halo sprite (used for subtle mist/splash if needed)
  const [rainCanvas, rnCtx] = makeCanvas(16, 64);
  const rnGrad = rnCtx.createLinearGradient(0, 0, 0, 64);
  rnGrad.addColorStop(0.0, 'rgba(200, 224, 245, 0.0)');
  rnGrad.addColorStop(0.55, 'rgba(215, 232, 250, 0.55)');
  rnGrad.addColorStop(1.0, 'rgba(240, 248, 255, 0.85)');
  rnCtx.fillStyle = rnGrad;
  rnCtx.fillRect(6, 0, 4, 64);

  // 6) Multi-layered soft vehicle contact ambient occlusion blob (zero hard rectangular edge!)
  const [shCanvas, sCtx] = makeCanvas(256, 512);
  sCtx.clearRect(0, 0, 256, 512);
  const sGrad = sCtx.createRadialGradient(128, 256, 12, 128, 256, 114);
  sGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.76)');
  sGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.42)');
  sGrad.addColorStop(0.84, 'rgba(0, 0, 0, 0.08)');
  sGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  sCtx.save();
  sCtx.translate(128, 256);
  sCtx.scale(0.92, 1.92);
  sCtx.translate(-128, -256);
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 256, 512);
  sCtx.restore();

  const configureRepeat = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAnisotropy;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const asphaltMap = configureRepeat(albCanvas, true);
  const asphaltRoughnessMap = configureRepeat(rghCanvas, false);
  const asphaltNormalMap = configureRepeat(nrmCanvas, false);
  const snowSpriteMap = new THREE.CanvasTexture(snowCanvas);
  const rainSpriteMap = new THREE.CanvasTexture(rainCanvas);
  const contactShadowMap = new THREE.CanvasTexture(shCanvas);

  return {
    asphaltMap,
    asphaltRoughnessMap,
    asphaltNormalMap,
    rainSpriteMap,
    snowSpriteMap,
    contactShadowMap,
    dispose(): void {
      asphaltMap.dispose();
      asphaltRoughnessMap.dispose();
      asphaltNormalMap.dispose();
      rainSpriteMap.dispose();
      snowSpriteMap.dispose();
      contactShadowMap.dispose();
    },
  };
}
