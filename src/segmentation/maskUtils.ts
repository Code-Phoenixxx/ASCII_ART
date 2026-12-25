import type { CropRect, PersonBlob } from '../types';

export interface PersonMaskData {
  alpha: Float32Array;    // 0..1 soft alpha for ALL detected persons
  labels: Int32Array;     // 0 = background, 1..k = person blob id (1 = largest)
  persons: PersonBlob[];
  width: number;
  height: number;
}

/** Upscale a low-res float confidence field to the processing resolution. */
export function upscaleConfidence(conf: Float32Array, w: number, h: number, tw: number, th: number): Float32Array {
  const src = new OffscreenCanvas(w, h);
  const sctx = src.getContext('2d')!;
  const img = sctx.createImageData(w, h);
  for (let i = 0; i < conf.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round(conf[i] * 255)));
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  const dst = new OffscreenCanvas(tw, th);
  const dctx = dst.getContext('2d', { willReadFrequently: true })!;
  dctx.imageSmoothingEnabled = true;
  (dctx as any).imageSmoothingQuality = 'high';
  dctx.drawImage(src, 0, 0, tw, th);
  const d = dctx.getImageData(0, 0, tw, th).data;
  const out = new Float32Array(tw * th);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4] / 255;
  return out;
}

function boxBlurF(src: Float32Array, w: number, h: number, r: number): Float32Array {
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

interface RawBlob { count: number; minX: number; minY: number; maxX: number; maxY: number; sumX: number; sumY: number }

function labelComponents(bin: Uint8Array, w: number, h: number): { labels: Int32Array; persons: PersonBlob[] } {
  const labels = new Int32Array(w * h);
  const minArea = Math.max(64, Math.round(w * h * 0.004));
  let nextLabel = 0;
  const blobs: RawBlob[] = [];
  const stack = new Int32Array(w * h);
  for (let start = 0; start < bin.length; start++) {
    if (!bin[start] || labels[start] !== 0) continue;
    nextLabel++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = nextLabel;
    const b: RawBlob = { count: 0, minX: w, minY: h, maxX: 0, maxY: 0, sumX: 0, sumY: 0 };
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % w;
      const y = (i / w) | 0;
      b.count++; b.sumX += x; b.sumY += y;
      if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
      if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
      if (x > 0 && bin[i - 1] && labels[i - 1] === 0) { labels[i - 1] = nextLabel; stack[sp++] = i - 1; }
      if (x < w - 1 && bin[i + 1] && labels[i + 1] === 0) { labels[i + 1] = nextLabel; stack[sp++] = i + 1; }
      if (y > 0 && bin[i - w] && labels[i - w] === 0) { labels[i - w] = nextLabel; stack[sp++] = i - w; }
      if (y < h - 1 && bin[i + w] && labels[i + w] === 0) { labels[i + w] = nextLabel; stack[sp++] = i + w; }
    }
    blobs.push(b);
  }
  // keep significant blobs, order by size (largest first), relabel 1..k
  const order = blobs.map((b, i) => ({ b, old: i + 1 })).filter((e) => e.b.count >= minArea);
  order.sort((a, z) => z.b.count - a.b.count);
  const remap = new Map<number, number>();
  order.forEach((e, idx) => remap.set(e.old, idx + 1));
  const persons: PersonBlob[] = order.map((e, idx) => ({
    id: idx + 1,
    pixelCount: e.b.count,
    bbox: { x: e.b.minX, y: e.b.minY, w: e.b.maxX - e.b.minX + 1, h: e.b.maxY - e.b.minY + 1 },
    centroid: { x: e.b.sumX / e.b.count, y: e.b.sumY / e.b.count },
  }));
  if (remap.size === 0) { labels.fill(0); return { labels, persons }; }
  for (let i = 0; i < labels.length; i++) labels[i] = remap.get(labels[i]) || 0;
  return { labels, persons };
}

/**
 * Fast O(N) grayscale guided filter (He et al.).
 * Refines an upscaled low-res probability mask `p` using the full-res photo luminance `I`
 * so hair strands, ears, and shoulder silhouettes snap cleanly to real edges.
 */
export function guidedFilter(
  guide: Float32Array,
  p: Float32Array,
  w: number,
  h: number,
  radius: number,
  eps: number,
): Float32Array {
  const n = w * h;
  const meanI = boxBlurF(guide, w, h, radius);
  const meanP = boxBlurF(p, w, h, radius);

  const ip = new Float32Array(n);
  const ii = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const g = guide[i];
    ip[i] = g * p[i];
    ii[i] = g * g;
  }
  const meanIP = boxBlurF(ip, w, h, radius);
  const meanII = boxBlurF(ii, w, h, radius);

  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const covIP = meanIP[i] - meanI[i] * meanP[i];
    const varI = meanII[i] - meanI[i] * meanI[i];
    const ai = covIP / (varI + eps);
    a[i] = ai;
    b[i] = meanP[i] - ai * meanI[i];
  }
  const meanA = boxBlurF(a, w, h, radius);
  const meanB = boxBlurF(b, w, h, radius);

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = meanA[i] * guide[i] + meanB[i];
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return out;
}

/** Compute normalized [0,1] luminance field from a canvas. */
export function canvasLuminance(source: HTMLCanvasElement): Float32Array {
  const w = source.width;
  const h = source.height;
  const ctx = source.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) {
    out[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
  }
  return out;
}

/** Threshold + feather the confidence field (optionally guided by photo edges) and label distinct people. */
export function buildPersonMask(
  conf: Float32Array,
  w: number,
  h: number,
  sensitivity: number,
  featherPx: number,
  guideLum?: Float32Array | null,
): PersonMaskData {
  const n = w * h;
  const refined = guideLum
    ? guidedFilter(guideLum, conf, w, h, Math.max(4, Math.round(Math.min(w, h) / 140)), 0.004)
    : conf;
  const t = 0.75 - (Math.max(0, Math.min(100, sensitivity)) / 100) * 0.5;
  const bin = new Uint8Array(n);
  for (let i = 0; i < n; i++) bin[i] = refined[i] >= t ? 1 : 0;
  const { labels, persons } = labelComponents(bin, w, h);

  let alpha: Float32Array;
  if (guideLum) {
    // Keep soft edge fidelity from the guided filter while suppressing low-confidence noise
    alpha = new Float32Array(n);
    const lo = Math.max(0, t - 0.18);
    const hi = Math.min(1, t + 0.18);
    const invSpan = 1 / Math.max(0.05, hi - lo);
    for (let i = 0; i < n; i++) {
      const s = (refined[i] - lo) * invSpan;
      alpha[i] = s <= 0 ? 0 : s >= 1 ? 1 : s * s * (3 - 2 * s);
    }
    if (featherPx > 0) alpha = boxBlurF(alpha, w, h, Math.max(1, Math.round(featherPx * 0.6)));
  } else {
    alpha = new Float32Array(n);
    for (let i = 0; i < n; i++) alpha[i] = bin[i];
    if (featherPx > 0) alpha = boxBlurF(alpha, w, h, Math.max(1, Math.round(featherPx)));
    for (let i = 0; i < n; i++) {
      if (labels[i] === 0 && alpha[i] < 0.05) { alpha[i] = 0; continue; }
      alpha[i] = Math.min(1, alpha[i] * (0.65 + 0.35 * refined[i]));
    }
  }
  return { alpha, labels, persons, width: w, height: h };
}

/** Alpha limited to one selected person (null = all persons). */
export function alphaForSelection(data: PersonMaskData, selectedId: number | null): Float32Array {
  if (selectedId === null) return data.alpha;
  const out = new Float32Array(data.alpha.length);
  for (let i = 0; i < out.length; i++) if (data.labels[i] === selectedId) out[i] = data.alpha[i];
  return out;
}

/** Union bbox of the selected person (or all persons) with padding, clamped. */
export function personCrop(data: PersonMaskData, selectedId: number | null, padRatio = 0.06): CropRect | null {
  const list = selectedId === null ? data.persons : data.persons.filter((p) => p.id === selectedId);
  if (!list.length) return null;
  let minX = data.width, minY = data.height, maxX = 0, maxY = 0;
  for (const p of list) {
    minX = Math.min(minX, p.bbox.x); minY = Math.min(minY, p.bbox.y);
    maxX = Math.max(maxX, p.bbox.x + p.bbox.w - 1); maxY = Math.max(maxY, p.bbox.y + p.bbox.h - 1);
  }
  const padX = Math.round((maxX - minX + 1) * padRatio);
  const padY = Math.round((maxY - minY + 1) * padRatio);
  const x = Math.max(0, minX - padX);
  const y = Math.max(0, minY - padY);
  const w = Math.min(data.width - x, maxX - minX + 1 + padX * 2);
  const h = Math.min(data.height - y, maxY - minY + 1 + padY * 2);
  return { x, y, w, h };
}

/** Paint a segmentation overlay (green = selected person, red = other people). */
export function drawOverlay(source: HTMLCanvasElement, data: PersonMaskData, selectedId: number | null): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width; out.height = source.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(source, 0, 0);
  const tint = new OffscreenCanvas(data.width, data.height);
  const tctx = tint.getContext('2d')!;
  const img = tctx.createImageData(data.width, data.height);
  for (let i = 0; i < data.alpha.length; i++) {
    const a = data.alpha[i];
    if (a < 0.25) continue;
    const sel = selectedId === null || data.labels[i] === selectedId;
    img.data[i * 4] = sel ? 40 : 255;
    img.data[i * 4 + 1] = sel ? 255 : 80;
    img.data[i * 4 + 2] = sel ? 170 : 80;
    img.data[i * 4 + 3] = Math.round(Math.min(1, a) * 90);
  }
  tctx.putImageData(img, 0, 0);
  ctx.drawImage(tint, 0, 0, source.width, source.height);
  return out;
}

/** Crop the processing image and stamp the person alpha into the alpha channel. */
export function extractPersonImageData(source: HTMLCanvasElement, alpha: Float32Array, crop: CropRect): ImageData {
  const c = document.createElement('canvas');
  c.width = crop.w; c.height = crop.h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
  const img = ctx.getImageData(0, 0, crop.w, crop.h);
  const sw = source.width;
  for (let y = 0; y < crop.h; y++) {
    const srow = (crop.y + y) * sw + crop.x;
    const drow = y * crop.w;
    for (let x = 0; x < crop.w; x++) {
      img.data[(drow + x) * 4 + 3] = Math.round(alpha[srow + x] * 255);
    }
  }
  return img;
}

/** Crop the optional multiclass detail field to match `crop`. */
export function extractDetailCrop(detail: Float32Array, fullW: number, crop: CropRect): Float32Array {
  const out = new Float32Array(crop.w * crop.h);
  for (let y = 0; y < crop.h; y++) {
    const srow = (crop.y + y) * fullW + crop.x;
    out.set(detail.subarray(srow, srow + crop.w), y * crop.w);
  }
  return out;
}

/** Percentile-based auto brightness/contrast suggestion for the person region. */
export function autoEnhanceSettings(source: HTMLCanvasElement, alpha: Float32Array): { brightness: number; contrast: number; density: number } {
  const ctx = source.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, source.width, source.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  let count = 0;
  let sum = 0;
  for (let i = 0; i < alpha.length; i += 2) {
    if (alpha[i] < 0.6) continue;
    const l = Math.round(0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]);
    hist[l]++; count++; sum += l;
  }
  if (count < 100) return { brightness: 0, contrast: 15, density: 160 };
  const p5 = percentileOf(hist, count, 0.05);
  const p95 = percentileOf(hist, count, 0.95);
  const gain = 215 / Math.max(30, p95 - p5);
  const c255 = (259 * 255 * (gain - 1)) / (259 + 255 * gain);
  const contrast = Math.max(-60, Math.min(90, (c255 / 255) * 100));
  const bOff = 20 - 128 - gain * (p5 - 128);
  const brightness = Math.max(-60, Math.min(60, (bOff / 127) * 100));
  // ink density follows the photo's mean tone: bright photos need more ink
  const mean = sum / count;
  const density = Math.max(55, Math.min(230, Math.round(100 * Math.pow(mean / 128, 1.2))));
  return { brightness: Math.round(brightness), contrast: Math.round(contrast), density };
}

function percentileOf(hist: Uint32Array, total: number, p: number): number {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
  return 255;
}
