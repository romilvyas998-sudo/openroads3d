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
 * Generates high-quality seamless procedural PBR textures offscreen at startup:
 * - Asphalt albedo with multi-scale mineral aggregate, dark dual-lane tyre marks, tar-sealed branching cracks,
 *   chipped/worn lane paint, and subtle edge rumble strips
 * - High-relief Sobel-derived normal map aligned pixel-for-pixel with stone chips, ruts & cracks
 * - High-contrast roughness map: coarse matte stone (0.88–0.96), worn tyre rubber (0.48–0.62), glossy tar cracks (0.22–0.32)
 * - Soft radial snow flake sprite, rain streak sprite & vehicle contact AO blob
 */
export function createProceduralTextures(maxAnisotropy: number, highRes = true): ProceduralTextureSet {
  const W = highRes ? 1024 : 512;
  const H = highRes ? 1024 : 512;
  const rand = makeRng(420739);
  const TWO_PI = Math.PI * 2;

  // Masks tracked alongside heightfield so albedo, normal, and roughness stay pixel-locked
  const heightBuf = new Float32Array(W * H);
  const crackMask = new Float32Array(W * H);
  const tyreMask = new Float32Array(W * H);

  // Seamless periodic multi-scale aggregate heightfield (wraps cleanly in Y at 0..H)
  for (let y = 0; y < H; y++) {
    const v = (y / H) * TWO_PI;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const macro =
        Math.sin(v * 2 + u * 5.2) * 0.065 +
        Math.cos(v * 4 - u * 9.6) * 0.045 +
        Math.sin(v * 7 + u * 16.0) * 0.03;
      const medStone = (rand() - 0.5) * 0.52;
      const fineGrit = (rand() - 0.5) * 0.34;
      const pebblePop = rand() > 0.94 ? (rand() * 0.28) : 0;

      // Subtle dual-lane wheel rut wear across BOTH lanes (left oncoming + right same-direction)
      const rut =
        Math.exp(-Math.pow((u - 0.16) / 0.055, 2)) * 0.85 +
        Math.exp(-Math.pow((u - 0.34) / 0.055, 2)) * 0.82 +
        Math.exp(-Math.pow((u - 0.66) / 0.055, 2)) * 0.88 +
        Math.exp(-Math.pow((u - 0.84) / 0.055, 2)) * 0.92;
      const rutLenMod = 0.7 + 0.3 * Math.sin(v * 1 + (u > 0.5 ? 1.1 : 0.0));
      tyreMask[y * W + x] = Math.min(1, rut * rutLenMod);

      // Ruts press slightly downward for real headlight specular catch
      heightBuf[y * W + x] = 0.5 + macro + medStone + fineGrit + pebblePop - tyreMask[y * W + x] * 0.075;
    }
  }

  // Carve deterministic edge-to-edge tar-sealed cracks (main seams + diagonal branches)
  const carveCrack = (startX: number, startY: number, steps: number, dxBias: number, dyStep: number, width: number) => {
    let cx = startX;
    let cy = startY;
    for (let s = 0; s < steps; s++) {
      cx += (rand() - 0.5) * 3.1 + dxBias;
      cy += dyStep;
      const xi = Math.max(2, Math.min(W - 3, Math.round(cx)));
      const yi = ((Math.round(cy) % H) + H) % H;
      const r = Math.max(1, Math.round(width));
      for (let oy = -r; oy <= r; oy++) {
        const yRow = ((yi + oy) % H + H) % H;
        for (let ox = -r; ox <= r; ox++) {
          const xCol = Math.max(1, Math.min(W - 2, xi + ox));
          const dist = Math.hypot(ox, oy) / (r + 0.5);
          if (dist > 1) continue;
          const strength = 1 - dist;
          const idx = yRow * W + xCol;
          heightBuf[idx] -= strength * 0.42;
          if (strength > crackMask[idx]) crackMask[idx] = strength;
        }
      }
    }
  };

  // Winding longitudinal cracks (seam-friendly gentle wander)
  const baseCracks = [0.29, 0.72, 0.48];
  for (const bx of baseCracks) {
    let cx = W * bx;
    for (let y = 0; y < H; y++) {
      const wave = Math.sin((y / H) * TWO_PI * 2 + bx * 10) * (W * 0.012);
      cx = W * bx + wave + (rand() - 0.5) * 2.2;
      const xi = Math.max(2, Math.min(W - 3, Math.round(cx)));
      const w = highRes ? 2 : 1;
      for (let ox = -w; ox <= w; ox++) {
        const idx = y * W + Math.max(1, Math.min(W - 2, xi + ox));
        const s = 1 - Math.abs(ox) / (w + 1);
        heightBuf[idx] -= s * 0.36;
        if (s > crackMask[idx]) crackMask[idx] = s;
      }
      // Occasional branching alligator / hairline spur cracks
      if (rand() > 0.992) {
        carveCrack(
          xi,
          y,
          Math.round(highRes ? 42 + rand() * 75 : 22 + rand() * 38),
          (rand() - 0.5) * 2.4,
          0.95 + rand() * 0.5,
          highRes ? 1.5 : 1.0,
        );
      }
    }
  }
  // Subtle transverse stress cracks
  for (let i = 0; i < 4; i++) {
    carveCrack(
      W * (0.08 + rand() * 0.84),
      rand() * H,
      Math.round(highRes ? 55 + rand() * 70 : 30 + rand() * 35),
      (rand() > 0.5 ? 1 : -1) * 1.9,
      0.35,
      highRes ? 1.4 : 1.0,
    );
  }

  // 1) Asphalt Albedo Canvas
  const [albCanvas, aCtx] = makeCanvas(W, H);
  const grad = aCtx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0.0, '#4c463f'); // gravel transition edge
  grad.addColorStop(0.055, '#33363c');
  grad.addColorStop(0.16, '#23262c'); // oncoming outer tyre path
  grad.addColorStop(0.25, '#2d3138');
  grad.addColorStop(0.34, '#22252b'); // oncoming inner tyre path
  grad.addColorStop(0.45, '#31353c');
  grad.addColorStop(0.55, '#31353c');
  grad.addColorStop(0.66, '#22252b'); // player inner tyre path
  grad.addColorStop(0.75, '#2d3138');
  grad.addColorStop(0.84, '#21242a'); // player outer tyre path
  grad.addColorStop(0.945, '#33363c');
  grad.addColorStop(1.0, '#4c463f');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, W, H);

  const imgData = aCtx.getImageData(0, 0, W, H);
  const d = imgData.data;
  for (let i = 0; i < W * H; i++) {
    const h = heightBuf[i];
    const cm = crackMask[i];
    const tm = tyreMask[i];
    const delta = (h - 0.5) * 58;
    const rubberDark = tm * 14;
    const p = i * 4;
    let r = d[p] + delta - rubberDark;
    let g = d[p + 1] + delta - rubberDark;
    let b = d[p + 2] + delta - rubberDark + 2;
    // Tar-sealed cracks: glossy dark bitumen fill
    if (cm > 0.05) {
      r = r * (1 - cm * 0.72) + 12 * cm * 0.72;
      g = g * (1 - cm * 0.72) + 13 * cm * 0.72;
      b = b * (1 - cm * 0.72) + 16 * cm * 0.72;
    }
    d[p] = Math.max(0, Math.min(255, r));
    d[p + 1] = Math.max(0, Math.min(255, g));
    d[p + 2] = Math.max(0, Math.min(255, b));
  }
  aCtx.putImageData(imgData, 0, 0);

  // Dark skid / tyre rubber streaks running along lanes
  for (const laneX of [0.16, 0.34, 0.66, 0.84]) {
    const streakCount = highRes ? 10 : 5;
    for (let s = 0; s < streakCount; s++) {
      const sx = W * (laneX + (rand() - 0.5) * 0.06);
      const sy = rand() * H;
      const len = H * (0.18 + rand() * 0.45);
      const w = highRes ? 3 + rand() * 8 : 2 + rand() * 4;
      aCtx.fillStyle = `rgba(10, 11, 14, ${(0.08 + rand() * 0.14).toFixed(3)})`;
      aCtx.fillRect(sx, sy, w, Math.min(len, H - sy));
      if (sy + len > H) {
        aCtx.fillRect(sx, 0, w, sy + len - H);
      }
    }
  }

  // Edge rumble strip indentations (also recessed in height buffer)
  const edgeW = Math.round(W * 0.015);
  aCtx.fillStyle = 'rgba(18, 20, 24, 0.45)';
  const rumbleStep = Math.round(H / 24);
  for (let y = 0; y < H; y += rumbleStep) {
    const rh = Math.round(rumbleStep * 0.35);
    const lx = Math.round(W * 0.032);
    const rx = Math.round(W * 0.968 - edgeW);
    aCtx.fillRect(lx, y, edgeW, rh);
    aCtx.fillRect(rx, y, edgeW, rh);
    for (let ry = y; ry < Math.min(H, y + rh); ry++) {
      for (let rxp = 0; rxp < edgeW; rxp++) {
        heightBuf[ry * W + lx + rxp] -= 0.22;
        heightBuf[ry * W + rx + rxp] -= 0.22;
      }
    }
  }

  // Helper to paint naturally worn, chipped highway markings
  const paintWornRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    wearDensity: number,
  ) => {
    aCtx.fillStyle = color;
    aCtx.fillRect(x, y, w, h);
    // Asphalt abrasion chips & flaking streaks eating through the paint
    for (let i = 0; i < wearDensity; i++) {
      const wx = x + rand() * w;
      const wy = y + rand() * h;
      const ww = 1.5 + rand() * (w * 0.48);
      const wh = 2.0 + rand() * (highRes ? 16 : 9);
      aCtx.fillStyle = `rgba(38, 41, 47, ${(0.28 + rand() * 0.56).toFixed(2)})`;
      aCtx.fillRect(wx, wy, ww, wh);
    }
  };

  // Worn white outer edge lines
  const lineW = highRes ? 16 : 9;
  paintWornRect(Math.round(W * 0.056), 0, lineW, H, 'rgba(232, 236, 242, 0.90)', highRes ? 85 : 42);
  paintWornRect(Math.round(W * 0.944 - lineW), 0, lineW, H, 'rgba(232, 236, 242, 0.90)', highRes ? 85 : 42);

  // Worn dashed amber highway center line
  const cW = highRes ? 18 : 10;
  paintWornRect(
    Math.round(W * 0.5 - cW * 0.5),
    Math.round(H * 0.06),
    cW,
    Math.round(H * 0.37),
    'rgba(242, 184, 58, 0.94)',
    highRes ? 58 : 28,
  );
  paintWornRect(
    Math.round(W * 0.5 - cW * 0.5),
    Math.round(H * 0.56),
    cW,
    Math.round(H * 0.37),
    'rgba(242, 184, 58, 0.94)',
    highRes ? 58 : 28,
  );

  // 2) Roughness Map (0.90–0.96 dry coarse stone, 0.46–0.62 worn tyre tracks, 0.22–0.32 shiny tar cracks)
  const NW = highRes ? 512 : 256;
  const NH = highRes ? 512 : 256;
  const [rghCanvas, rCtx] = makeCanvas(NW, NH);
  const rData = rCtx.createImageData(NW, NH);
  for (let y = 0; y < NH; y++) {
    const sy = Math.min(H - 1, Math.round(y * (H / NH)));
    for (let x = 0; x < NW; x++) {
      const sx = Math.min(W - 1, Math.round(x * (W / NW)));
      const sIdx = sy * W + sx;
      const h = heightBuf[sIdx];
      const tm = tyreMask[sIdx];
      const cm = crackMask[sIdx];
      let rough = 228 + (h - 0.5) * 48 - tm * 92;
      // Sleek shiny tar fill inside cracks catches overhead street lamps
      if (cm > 0.05) {
        rough = rough * (1 - cm * 0.72) + 56 * cm * 0.72;
      }
      // Matte sandy shoulders
      const u = x / NW;
      if (u < 0.05 || u > 0.95) rough = Math.max(rough, 238);
      const v = Math.max(42, Math.min(252, Math.round(rough)));
      const idx = (y * NW + x) * 4;
      rData.data[idx] = v;
      rData.data[idx + 1] = v;
      rData.data[idx + 2] = v;
      rData.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rData, 0, 0);

  // 3) High-relief Sobel-derived Asphalt Normal Map aligned with stone chips & carved cracks
  const [nrmCanvas, nCtx] = makeCanvas(NW, NH);
  const nData = nCtx.createImageData(NW, NH);
  const strength = 3.8;
  for (let y = 0; y < NH; y++) {
    const sy = (y * (H / NH)) | 0;
    const yUp = (sy - 1 + H) % H;
    const yDn = (sy + 1) % H;
    for (let x = 0; x < NW; x++) {
      const sx = (x * (W / NW)) | 0;
      const xLt = (sx - 1 + W) % W;
      const xRt = (sx + 1) % W;
      // 3x3 Sobel filter gives smoother, crisper relief without harsh pixel aliasing
      const tl = heightBuf[yUp * W + xLt];
      const tc = heightBuf[yUp * W + sx];
      const tr = heightBuf[yUp * W + xRt];
      const ml = heightBuf[sy * W + xLt];
      const mr = heightBuf[sy * W + xRt];
      const bl = heightBuf[yDn * W + xLt];
      const bc = heightBuf[yDn * W + sx];
      const br = heightBuf[yDn * W + xRt];
      const dX = ((tr + 2 * mr + br) - (tl + 2 * ml + bl)) * 0.25 * strength;
      const dY = ((bl + 2 * bc + br) - (tl + 2 * tc + tr)) * 0.25 * strength;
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

  // 5) Soft raindrop halo sprite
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
