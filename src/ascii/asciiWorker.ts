// ASCII conversion worker. Receives a person-cropped RGBA ImageData
// (background pixels carry alpha = 0), optional multiclass detail map, and
// glyph atlas vectors. All heavy pixel math happens off the main thread.
import type { AsciiSettings } from '../types';

interface AtlasPayload {
  chars: string;
  vectors: Float32Array;
  density: Float32Array;
}

interface WorkerRequest {
  id: number;
  imageData: ImageData;
  detailMap: Float32Array | null; // optional crop-sized 0..1 weight (face/hair/accessories)
  settings: AsciiSettings;
  charAspect: number; // charWidth / charHeight in px for the render font
  targetBgDark: boolean; // whether output renders light-on-dark
  atlas: AtlasPayload;
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, imageData, detailMap, settings, charAspect, targetBgDark, atlas } = e.data;
  try {
    const res = process(imageData, detailMap, settings, charAspect, targetBgDark, atlas);
    const transfer: Transferable[] = [];
    if (res.colors) transfer.push(res.colors.buffer);
    if (res.bgColors) transfer.push(res.bgColors.buffer);
    (self as any).postMessage({ id, ok: true, ...res }, transfer);
  } catch (err: any) {
    (self as any).postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};

function process(
  imageData: ImageData,
  detailMap: Float32Array | null,
  s: AsciiSettings,
  charAspect: number,
  targetBgDark: boolean,
  atlas: AtlasPayload,
) {
  const srcW = imageData.width;
  const srcH = imageData.height;
  const cols = Math.max(8, Math.round(s.cols));
  const rows = Math.max(8, Math.round(cols * charAspect * (srcH / srcW)));

  // Determine sub-pixel resolution multiplier per character cell
  const subX = s.style === 'braille' ? 2 : s.style === 'shape' ? 2 : 1;
  const subY = s.style === 'braille' ? 4 : s.style === 'shape' ? 3 : s.style === 'halfblock' ? 2 : 1;
  const gridW = cols * subX;
  const gridH = rows * subY;

  // 1) Alpha-aware downsample onto the working grid (sub-pixel for shape/braille/halfblock)
  const tmp = new OffscreenCanvas(srcW, srcH);
  const tctx = tmp.getContext('2d')!;
  tctx.putImageData(imageData, 0, 0);

  const grid = new OffscreenCanvas(gridW, gridH);
  const gctx = grid.getContext('2d', { willReadFrequently: true })!;
  gctx.imageSmoothingEnabled = true;
  (gctx as any).imageSmoothingQuality = 'high';
  gctx.drawImage(tmp, 0, 0, gridW, gridH);
  const px = gctx.getImageData(0, 0, gridW, gridH).data;

  // Downsample optional multiclass detail map to gridW x gridH
  const detail = detailMap && s.faceBoost ? resampleField(detailMap, srcW, srcH, gridW, gridH) : null;

  const gn = gridW * gridH;
  const lum = new Float32Array(gn);
  const alpha = new Float32Array(gn);
  const rgb = s.colored || s.style === 'halfblock' ? new Float32Array(gn * 3) : null;

  // Composite edge pixels against the REAL target background (fixes dark-mode white halos!)
  const bgVal = targetBgDark ? 8 : 244;
  const sat = Math.max(0, s.saturation) / 100;

  for (let i = 0; i < gn; i++) {
    const r = px[i * 4];
    const g = px[i * 4 + 1];
    const b = px[i * 4 + 2];
    const a = px[i * 4 + 3] / 255;
    alpha[i] = a;

    const lr = r * a + bgVal * (1 - a);
    const lg = g * a + bgVal * (1 - a);
    const lb = b * a + bgVal * (1 - a);
    lum[i] = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;

    if (rgb) {
      const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rgb[i * 3] = clamp255(gray + (r - gray) * sat);
      rgb[i * 3 + 1] = clamp255(gray + (g - gray) * sat);
      rgb[i * 3 + 2] = clamp255(gray + (b - gray) * sat);
    }
  }

  const inMask = new Uint8Array(gn);
  let count = 0;
  for (let i = 0; i < gn; i++) if (alpha[i] > 0.45) { inMask[i] = 1; count++; }

  // 2) Percentile brightness normalization over the person only (FIXED: now actually applied!)
  if (count > 16) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gn; i++) if (inMask[i]) hist[Math.round(clamp255(lum[i]))]++;
    const lo = percentile(hist, count, 0.02);
    const hi = percentile(hist, count, 0.98);
    const range = Math.max(24, hi - lo);
    // Gentle stretch preserving midtones; cap white at 244 (or 252 on dark bg) so bright skin keeps character ink
    const targetLo = targetBgDark ? 10 : 8;
    const targetHi = targetBgDark ? 250 : 242;
    const scale = (targetHi - targetLo) / range;
    for (let i = 0; i < gn; i++) {
      if (alpha[i] < 0.05) continue;
      // Blend 70% normalized + 30% original so already-well-exposed photos stay natural
      const stretched = clamp255(targetLo + (lum[i] - lo) * scale);
      lum[i] = lum[i] * 0.3 + stretched * 0.7;
    }
  }

  // 3) User brightness / contrast
  const bOff = (s.brightness / 100) * 127;
  const c = (s.contrast / 100) * 255;
  const cF = (259 * (c + 255)) / (255 * (259 - c));
  for (let i = 0; i < gn; i++) lum[i] = clamp255(cF * (lum[i] - 128) + 128 + bOff);

  // 4) Edge-aware unsharp-mask sharpening (boosted slightly on face/hair if multiclass map is present)
  if (s.sharpness > 0 || detail) {
    const blurred = boxBlur(lum, gridW, gridH, 1);
    const baseAmt = (s.sharpness / 100) * 1.6;
    for (let i = 0; i < gn; i++) {
      const boost = detail ? 1 + detail[i] * 0.65 : 1;
      lum[i] = clamp255(lum[i] + (lum[i] - blurred[i]) * baseAmt * boost);
    }
  }

  // 5) Local contrast enhancement (CLAHE-lite), weighted toward face/hair
  if (s.localContrast > 0) {
    const radius = Math.max(2, Math.round(gridW / 24));
    const localMean = boxBlur(lum, gridW, gridH, radius);
    const baseAmt = (s.localContrast / 100) * 2.1;
    for (let i = 0; i < gn; i++) {
      if (!inMask[i]) continue;
      const boost = detail ? 1 + detail[i] * 0.5 : 1;
      lum[i] = clamp255(lum[i] + (lum[i] - localMean[i]) * baseAmt * boost);
    }
  }

  // Gamma curve -> ink value in [0..1] where 1.0 = full foreground ink, 0.0 = blank background
  const gamma = Math.max(0.25, s.density / 100);
  const ink = new Float32Array(gn);
  for (let i = 0; i < gn; i++) {
    let v = Math.pow(clamp255(lum[i]) / 255, gamma); // 0 dark .. 1 bright
    // On light paper (dark ink): dark pixels -> high ink (1 - v)
    // On dark bg (bright ink): bright pixels -> high ink (v)
    ink[i] = targetBgDark ? v : 1 - v;
  }

  const cn = cols * rows;
  const outRows: string[] = new Array(rows);
  const colors = s.colored ? new Uint8Array(cn * 3) : null;
  const bgColors = s.style === 'halfblock' && s.colored ? new Uint8Array(cn * 3) : null;

  // Populate per-cell foreground color (averaged across sub-pixels)
  if (colors && rgb && s.style !== 'halfblock') {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let rr = 0, gg = 0, bb = 0, wsum = 0;
        for (let sy = 0; sy < subY; sy++) {
          const pyIdx = y * subY + sy;
          for (let sx = 0; sx < subX; sx++) {
            const pxIdx = x * subX + sx;
            const gi = pyIdx * gridW + pxIdx;
            const w = Math.max(0.01, alpha[gi]);
            rr += rgb[gi * 3] * w;
            gg += rgb[gi * 3 + 1] * w;
            bb += rgb[gi * 3 + 2] * w;
            wsum += w;
          }
        }
        const ci = (y * cols + x) * 3;
        colors[ci] = Math.round(rr / wsum);
        colors[ci + 1] = Math.round(gg / wsum);
        colors[ci + 2] = Math.round(bb / wsum);
      }
    }
  }

  // ---------- STYLE: BRAILLE (2x4 dots per char = 8x effective resolution) ----------
  if (s.style === 'braille') {
    const work = ink.slice();
    const bits = new Uint8Array(gn);
    const bitMap = [
      [0x01, 0x08],
      [0x02, 0x10],
      [0x04, 0x20],
      [0x40, 0x80],
    ];
    ditherBinary(work, bits, alpha, gridW, gridH, s.dither === 'none' ? 'atkinson' : s.dither);
    for (let y = 0; y < rows; y++) {
      let line = '';
      for (let x = 0; x < cols; x++) {
        let code = 0;
        let hasAlpha = false;
        for (let sy = 0; sy < 4; sy++) {
          const pyIdx = y * 4 + sy;
          for (let sx = 0; sx < 2; sx++) {
            const pxIdx = x * 2 + sx;
            const gi = pyIdx * gridW + pxIdx;
            if (alpha[gi] >= 0.35) {
              hasAlpha = true;
              if (bits[gi]) code |= bitMap[sy][sx];
            }
          }
        }
        line += !hasAlpha || code === 0 ? ' ' : String.fromCharCode(0x2800 + code);
      }
      outRows[y] = line;
    }
    return { rows: outRows, cols, rowCount: rows, colors, bgColors: null };
  }

  // ---------- STYLE: HALF-BLOCK (▀ with fg top + bg bottom = 2x vertical res) ----------
  if (s.style === 'halfblock') {
    const work = ink.slice();
    const levels = s.colored ? null : new Uint8Array(gn);
    if (levels && s.dither !== 'none') {
      ditherMulti(work, levels, alpha, gridW, gridH, 2, s.dither);
    }
    for (let y = 0; y < rows; y++) {
      let line = '';
      for (let x = 0; x < cols; x++) {
        const ti = (y * 2) * gridW + x;
        const bi = (y * 2 + 1) * gridW + x;
        const ta = alpha[ti] >= 0.35;
        const ba = alpha[bi] >= 0.35;
        if (!ta && !ba) {
          line += ' ';
          continue;
        }
        if (s.colored && colors && bgColors && rgb) {
          const ci = (y * cols + x) * 3;
          if (ta && ba) {
            line += '▀';
            colors[ci] = Math.round(rgb[ti * 3]);
            colors[ci + 1] = Math.round(rgb[ti * 3 + 1]);
            colors[ci + 2] = Math.round(rgb[ti * 3 + 2]);
            bgColors[ci] = Math.round(rgb[bi * 3]);
            bgColors[ci + 1] = Math.round(rgb[bi * 3 + 1]);
            bgColors[ci + 2] = Math.round(rgb[bi * 3 + 2]);
          } else if (ta) {
            line += '▀';
            colors[ci] = Math.round(rgb[ti * 3]);
            colors[ci + 1] = Math.round(rgb[ti * 3 + 1]);
            colors[ci + 2] = Math.round(rgb[ti * 3 + 2]);
          } else {
            line += '▄';
            colors[ci] = Math.round(rgb[bi * 3]);
            colors[ci + 1] = Math.round(rgb[bi * 3 + 1]);
            colors[ci + 2] = Math.round(rgb[bi * 3 + 2]);
          }
        } else {
          const tOn = levels ? (ta && levels[ti] > 0) : (ta && work[ti] > 0.45);
          const bOn = levels ? (ba && levels[bi] > 0) : (ba && work[bi] > 0.45);
          line += tOn && bOn ? '█' : tOn ? '▀' : bOn ? '▄' : ' ';
        }
      }
      outRows[y] = line;
    }
    return { rows: outRows, cols, rowCount: rows, colors, bgColors };
  }

  // ---------- STYLE: SHAPE MATCH (6-D sub-cell glyph vector matching) ----------
  if (s.style === 'shape' && atlas && atlas.chars.length > 1) {
    const numGlyphs = atlas.chars.length;
    const vecs = atlas.vectors;
    const chars = new Array<string>(cols);
    const cellVec = new Float32Array(6);

    // Subtle directional sharpening exponent brings out crisp eyes/lips/jawlines
    const edgeExp = 1 + (s.edgeStrength / 100) * 2.5;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let avgAlpha = 0;
        let maxV = 0;
        for (let sy = 0; sy < 3; sy++) {
          const pyIdx = y * 3 + sy;
          for (let sx = 0; sx < 2; sx++) {
            const pxIdx = x * 2 + sx;
            const gi = pyIdx * gridW + pxIdx;
            const a = alpha[gi];
            avgAlpha += a;
            const v = a >= 0.25 ? ink[gi] : 0;
            cellVec[sy * 2 + sx] = v;
            if (v > maxV) maxV = v;
          }
        }
        if (avgAlpha / 6 < 0.3) { chars[x] = ' '; continue; }

        // Global + directional contrast enhancement per cell (Alex Harri trick)
        if (maxV > 0.04 && edgeExp > 1.01) {
          for (let k = 0; k < 6; k++) {
            cellVec[k] = Math.pow(cellVec[k] / maxV, edgeExp) * maxV;
          }
        }

        // Nearest-neighbor search in 6-D glyph shape space
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let gi = 0; gi < numGlyphs; gi++) {
          const base = gi * 6;
          const d0 = cellVec[0] - vecs[base];
          const d1 = cellVec[1] - vecs[base + 1];
          const d2 = cellVec[2] - vecs[base + 2];
          const d3 = cellVec[3] - vecs[base + 3];
          const d4 = cellVec[4] - vecs[base + 4];
          const d5 = cellVec[5] - vecs[base + 5];
          const dist = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = gi;
          }
        }
        chars[x] = atlas.chars[bestIdx];
      }
      outRows[y] = chars.join('');
    }
    return { rows: outRows, cols, rowCount: rows, colors, bgColors: null };
  }

  // ---------- STYLE: BRIGHTNESS or EDGE CONTOUR (with optional dithering) ----------
  const rawRamp = s.ramp && s.ramp.length >= 2 ? s.ramp : '@#W$9876543210?!abc;:+=-,._ ';
  // Ramp is ordered dense -> light. Since `ink` is 1 = dense, 0 = light, reverse index mapping:
  const L = rawRamp.length;
  const work = ink.slice();
  const qLevels = new Uint8Array(cn);

  if (s.dither !== 'none') {
    ditherMulti(work, qLevels, alpha, cols, rows, L, s.dither);
  } else {
    for (let i = 0; i < cn; i++) {
      let idx = Math.round(clamp01(work[i]) * (L - 1));
      if (idx < 0) idx = 0; else if (idx >= L) idx = L - 1;
      qLevels[i] = idx;
    }
  }

  // Sobel edge detector for Edge Contour mode
  let edgeMag: Float32Array | null = null;
  let edgeDir: Float32Array | null = null;
  if (s.style === 'contour') {
    edgeMag = new Float32Array(cn);
    edgeDir = new Float32Array(cn);
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = y * cols + x;
        if (alpha[i] < 0.35) continue;
        const tl = lum[(y - 1) * cols + (x - 1)];
        const tc = lum[(y - 1) * cols + x];
        const tr = lum[(y - 1) * cols + (x + 1)];
        const ml = lum[y * cols + (x - 1)];
        const mr = lum[y * cols + (x + 1)];
        const bl = lum[(y + 1) * cols + (x - 1)];
        const bc = lum[(y + 1) * cols + x];
        const br = lum[(y + 1) * cols + (x + 1)];
        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        edgeMag[i] = Math.hypot(gx, gy) / 1020; // normalized ~0..1
        edgeDir[i] = Math.atan2(gy, gx);
      }
    }
  }

  const edgeThresh = 0.28 - (s.edgeStrength / 100) * 0.22; // higher strength -> more contour chars
  const chars = new Array<string>(cols);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (alpha[i] < 0.35) { chars[x] = ' '; continue; }
      if (edgeMag && edgeDir && edgeMag[i] > edgeThresh) {
        // Angle perpendicular to gradient gives the visible contour tangent
        let ang = (edgeDir[i] + Math.PI / 2) * (180 / Math.PI);
        if (ang < 0) ang += 180;
        if (ang >= 180) ang -= 180;
        if (ang < 22.5 || ang >= 157.5) chars[x] = '-';
        else if (ang < 67.5) chars[x] = '\\';
        else if (ang < 112.5) chars[x] = '|';
        else chars[x] = '/';
      } else {
        // qLevels[i] == L-1 => densest char (ramp[0]), 0 => lightest char (ramp[L-1])
        chars[x] = rawRamp[L - 1 - qLevels[i]];
      }
    }
    outRows[y] = chars.join('');
  }

  return { rows: outRows, cols, rowCount: rows, colors, bgColors: null };
}

function ditherBinary(
  buf: Float32Array,
  out: Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
  mode: 'atkinson' | 'floyd',
) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (alpha[i] < 0.35) continue;
      const oldV = buf[i];
      const newV = oldV >= 0.5 ? 1 : 0;
      out[i] = newV;
      const err = oldV - newV;
      distributeError(buf, alpha, w, h, x, y, err, mode);
    }
  }
}

function ditherMulti(
  buf: Float32Array,
  out: Uint8Array,
  alpha: Float32Array,
  w: number,
  h: number,
  levels: number,
  mode: 'atkinson' | 'floyd',
) {
  const maxIdx = Math.max(1, levels - 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (alpha[i] < 0.35) continue;
      const oldV = clamp01(buf[i]);
      const q = Math.round(oldV * maxIdx);
      out[i] = q;
      const newV = q / maxIdx;
      const err = oldV - newV;
      distributeError(buf, alpha, w, h, x, y, err, mode);
    }
  }
}

function distributeError(
  buf: Float32Array,
  alpha: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  err: number,
  mode: 'atkinson' | 'floyd',
) {
  if (mode === 'atkinson') {
    const e = err / 8;
    if (x + 1 < w && alpha[y * w + x + 1] >= 0.35) buf[y * w + x + 1] += e;
    if (x + 2 < w && alpha[y * w + x + 2] >= 0.35) buf[y * w + x + 2] += e;
    if (y + 1 < h) {
      if (x > 0 && alpha[(y + 1) * w + x - 1] >= 0.35) buf[(y + 1) * w + x - 1] += e;
      if (alpha[(y + 1) * w + x] >= 0.35) buf[(y + 1) * w + x] += e;
      if (x + 1 < w && alpha[(y + 1) * w + x + 1] >= 0.35) buf[(y + 1) * w + x + 1] += e;
    }
    if (y + 2 < h && alpha[(y + 2) * w + x] >= 0.35) buf[(y + 2) * w + x] += e;
  } else {
    if (x + 1 < w && alpha[y * w + x + 1] >= 0.35) buf[y * w + x + 1] += err * (7 / 16);
    if (y + 1 < h) {
      if (x > 0 && alpha[(y + 1) * w + x - 1] >= 0.35) buf[(y + 1) * w + x - 1] += err * (3 / 16);
      if (alpha[(y + 1) * w + x] >= 0.35) buf[(y + 1) * w + x] += err * (5 / 16);
      if (x + 1 < w && alpha[(y + 1) * w + x + 1] >= 0.35) buf[(y + 1) * w + x + 1] += err * (1 / 16);
    }
  }
}

function resampleField(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  const xRatio = sw / dw;
  const yRatio = sh / dh;
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * yRatio));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x + 0.5) * xRatio));
      out[y * dw + x] = src[sy * sw + sx];
    }
  }
  return out;
}

function percentile(hist: Uint32Array, total: number, p: number): number {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
  return 255;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const size = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / size;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc / size;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return dst;
}
