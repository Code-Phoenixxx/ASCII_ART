import type { AsciiResult, AsciiSettings } from '../types';
import { buildGlyphAtlas } from './glyphAtlas';

export const MONO_FONT = "'Cascadia Code','JetBrains Mono','SF Mono',Consolas,'Courier New',monospace";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (r: AsciiResult) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./asciiWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      const { id, ok, rows, cols, rowCount, colors, bgColors, error } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (ok) p.resolve({ rows, cols, rowCount, colors: colors || null, bgColors: bgColors || null });
      else p.reject(new Error(error || 'ASCII conversion failed'));
    };
  }
  return worker;
}

export function convertToAscii(
  imageData: ImageData,
  settings: AsciiSettings,
  charAspect: number,
  targetBgDark: boolean,
  detailMap: Float32Array | null = null,
): Promise<AsciiResult> {
  const w = getWorker();
  const id = ++seq;
  const atlas = buildGlyphAtlas(MONO_FONT);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, imageData, detailMap, settings, charAspect, targetBgDark, atlas });
  });
}

let aspectCache: number | null = null;
/** charWidth / charHeight for the monospace render font. */
export function measureCharAspect(): number {
  if (aspectCache) return aspectCache;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const fs = 20;
  ctx.font = fs + 'px ' + MONO_FONT;
  const w = ctx.measureText('MMMMMMMMMM').width / 10;
  aspectCache = w / fs; // line-height == font-size in our renderer
  return aspectCache;
}
