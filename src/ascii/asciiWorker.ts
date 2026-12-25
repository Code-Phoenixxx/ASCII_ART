// ASCII conversion worker. Receives a person-cropped RGBA ImageData
// (background pixels carry alpha = 0) and returns character rows + optional
// per-cell colors. All heavy pixel math happens off the main thread.
import type { AsciiSettings } from '../types';

interface WorkerRequest {
  id: number;
  imageData: ImageData;
  settings: AsciiSettings;
  charAspect: number; // charWidth / charHeight in px for the render font
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, imageData, settings, charAspect } = e.data;
  try {
    const res = process(imageData, settings, charAspect);
    const transfer = res.colors ? [res.colors.buffer] : [];
    (self as any).postMessage({ id, ok: true, ...res }, transfer);
  } catch (err: any) {
    (self as any).postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};

function process(imageData: ImageData, s: AsciiSettings, charAspect: number) {
  const srcW = imageData.width;
  const srcH = imageData.height;
  const cols = Math.max(8, Math.round(s.cols));
  // compensate monospace cell geometry so the portrait is not stretched
  const rows = Math.max(8, Math.round(cols * charAspect * (srcH / srcW)));

  // 1) alpha-aware downsample straight onto the character grid.
  const tmp = new OffscreenCanvas(srcW, srcH);
  const tctx = tmp.getContext('2d')!;
  tctx.putImageData(imageData, 0, 0);
  const grid = new OffscreenCanvas(cols, rows);
  const gctx = grid.getContext('2d', { willReadFrequently: true })!;
  gctx.imageSmoothingEnabled = true;
  (gctx as any).imageSmoothingQuality = 'high';
  gctx.drawImage(tmp, 0, 0, cols, rows);
  const px = gctx.getImageData(0, 0, cols, rows).data;

  const n = cols * rows;
  const lum = new Float32Array(n);
  const alpha = new Float32Array(n);
  const colors = s.colored ? new Uint8Array(n * 3) : null;

  for (let i = 0; i < n; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const a = px[i * 4 + 3] / 255;
    alpha[i] = a;
    // composite semi-transparent edge pixels over white so mask borders stay smooth
    const lr = r * a + 255 * (1 - a);
    const lg = g * a + 255 * (1 - a);
    const lb = b * a + 255 * (1 - a);
    lum[i] = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    if (colors) {
      colors[i * 3] = r; colors[i * 3 + 1] = g; colors[i * 3 + 2] = b;
    }
  }

  const inMask = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) if (alpha[i] > 0.5) { inMask[i] = 1; count++; }

  // 2) gentle percentile normalisation over the person only (brightness normalisation)
  if (count > 16) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) if (inMask[i]) hist[Math.round(clamp255(lum[i]))]++;
    const lo = percentile(hist, count, 0.02);
    const hi = percentile(hist, count, 0.98);
    const range = Math.max(24, hi - lo);
    // cap the white point at 240 so bright skin keeps visible character ink on paper
  }

  // 3) user brightness / contrast
  const bOff = (s.brightness / 100) * 127;
  const c = (s.contrast / 100) * 255;
  const cF = (259 * (c + 255)) / (255 * (259 - c));
  for (let i = 0; i < n; i++) lum[i] = clamp255(cF * (lum[i] - 128) + 128 + bOff);

  // 3.5) gentle S-curve: pushes midtones apart so facial features stay readable
  for (let i = 0; i < n; i++) {
    const u = (lum[i] - 128) / 128;
    lum[i] = clamp255(lum[i] + 60 * u * (1 - u * u));
  }

  // 4) edge-aware sharpening (unsharp mask, small radius)
  if (s.sharpness > 0) {
    const blurred = boxBlur(lum, cols, rows, 1);
    const amt = (s.sharpness / 100) * 1.6;
    for (let i = 0; i < n; i++) lum[i] = clamp255(lum[i] + (lum[i] - blurred[i]) * amt);
  }

  // 5) local contrast: amplify deviation from the local mean (keeps facial shading readable)
  if (s.localContrast > 0) {
    const radius = Math.max(2, Math.round(cols / 24));
    const localMean = boxBlur(lum, cols, rows, radius);
    const amt = (s.localContrast / 100) * 2.2;
    for (let i = 0; i < n; i++) if (inMask[i]) lum[i] = clamp255(lum[i] + (lum[i] - localMean[i]) * amt);
  }

  // 6) map luminance -> density ramp. Dark regions take dense characters.
  const ramp = s.ramp && s.ramp.length >= 2 ? s.ramp : '@#W$9876543210?!abc;:+=-,._ ';
  const L = ramp.length;
  const gamma = Math.max(0.25, s.density / 100);
  const outRows: string[] = new Array(rows);
  const chars = new Array<string>(cols);
  // 4x4 Bayer ordered dither - halftone feel, kills tonal banding on faces
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (alpha[i] < 0.35) { chars[x] = ' '; continue; }
      let v = Math.pow(clamp255(lum[i]) / 255, gamma); // 0 dark .. 1 light
      const inv = s.colored ? !s.invert : s.invert; // colored renders on dark card: bright -> dense
      if (inv) v = 1 - v;
      const dither = BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.46875;
      let idx = Math.round(v * (L - 1) + dither);
      if (idx < 0) idx = 0; else if (idx >= L) idx = L - 1;
      chars[x] = ramp[idx];
    }
    outRows[y] = chars.join('');
  }

  return { rows: outRows, cols, rowCount: rows, colors };
}

function percentile(hist: Uint32Array, total: number, p: number): number {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
  return 255;
}

// fast separable box blur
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
