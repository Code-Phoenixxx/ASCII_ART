// Measures real rendered monospace glyphs on an offscreen canvas so:
// 1) Brightness ramps match the user's actual installed font ink coverage.
// 2) Shape-matching ASCII can compare 6-point (2x3) sub-cell vectors against
//    each printable ASCII glyph's actual bitmap (inspired by Alex Harri's method).

export interface GlyphAtlas {
  chars: string;
  /** Length = chars.length * 6, values normalized to [0..1] across the atlas. */
  vectors: Float32Array;
  /** Length = chars.length, overall ink density in [0..1]. */
  density: Float32Array;
}

const SHAPE_CHARS =
  " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

let cachedAtlas: GlyphAtlas | null = null;

/**
 * Sample every glyph in `SHAPE_CHARS` on a 2x3 grid of circularly weighted sub-regions.
 * Returns normalized 6-D shape vectors + overall ink density.
 */
export function buildGlyphAtlas(fontFamily: string): GlyphAtlas {
  if (cachedAtlas) return cachedAtlas;

  const cellW = 24;
  const cellH = 40;
  const canvas = document.createElement('canvas');
  canvas.width = cellW;
  canvas.height = cellH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  const n = SHAPE_CHARS.length;
  const vectors = new Float32Array(n * 6);
  const density = new Float32Array(n);

  // Staggered 2x3 sample centers (normalised to cell [0..1])
  // Slight vertical stagger between left/right reduces horizontal aliasing artifacts.
  const centers: Array<[number, number]> = [
    [0.27, 0.20], [0.73, 0.24],
    [0.27, 0.50], [0.73, 0.53],
    [0.27, 0.80], [0.73, 0.82],
  ];
  const rX = cellW * 0.26;
  const rY = cellH * 0.18;

  let maxVec = 1e-4;
  let maxDen = 1e-4;

  for (let gi = 0; gi < n; gi++) {
    const ch = SHAPE_CHARS[gi];
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cellW, cellH);
    ctx.fillStyle = '#fff';
    ctx.font = `${cellH * 0.82}px ${fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(ch, cellW / 2, cellH / 2 + 1);

    const px = ctx.getImageData(0, 0, cellW, cellH).data;
    let total = 0;
    for (let i = 0; i < cellW * cellH; i++) total += px[i * 4] / 255;
    const d = total / (cellW * cellH);
    density[gi] = d;
    if (d > maxDen) maxDen = d;

    for (let si = 0; si < 6; si++) {
      const cx = centers[si][0] * cellW;
      const cy = centers[si][1] * cellH;
      const x0 = Math.max(0, Math.floor(cx - rX));
      const x1 = Math.min(cellW - 1, Math.ceil(cx + rX));
      const y0 = Math.max(0, Math.floor(cy - rY));
      const y1 = Math.min(cellH - 1, Math.ceil(cy + rY));
      let sum = 0;
      let wsum = 0;
      for (let y = y0; y <= y1; y++) {
        const dy = (y - cy) / rY;
        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) / rX;
          const dist2 = dx * dx + dy * dy;
          if (dist2 > 1.2) continue;
          const w = Math.exp(-dist2 * 1.4);
          sum += (px[(y * cellW + x) * 4] / 255) * w;
          wsum += w;
        }
      }
      const val = wsum > 0 ? sum / wsum : 0;
      vectors[gi * 6 + si] = val;
      if (val > maxVec) maxVec = val;
    }
  }

  // Normalize so the densest glyph reaches 1.0 in both vector space and scalar density
  for (let i = 0; i < vectors.length; i++) vectors[i] = Math.min(1, vectors[i] / maxVec);
  for (let i = 0; i < density.length; i++) density[i] = Math.min(1, density[i] / maxDen);

  cachedAtlas = { chars: SHAPE_CHARS, vectors, density };
  return cachedAtlas;
}

/** Sort a user-provided character ramp by actual rendered ink density (dense -> light). */
export function calibrateRamp(ramp: string, fontFamily: string): string {
  const unique = Array.from(new Set(ramp.split('')));
  if (unique.length < 2) return ramp;
  const size = 28;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const scores = unique.map((ch) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#fff';
    ctx.font = `${size * 0.78}px ${fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(ch, size / 2, size / 2);
    const data = ctx.getImageData(0, 0, size, size).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i];
    return { ch, sum };
  });
  scores.sort((a, b) => b.sum - a.sum);
  return scores.map((s) => s.ch).join('');
}
