import type { AsciiResult, RenderMode } from '../types';
import { MONO_FONT } from '../ascii/convert';

export interface RenderedInfo { width: number; height: number; charW: number }

function palette(mode: RenderMode, invert: boolean): { bg: string; fg: string } {
  if (mode === 'color') return { bg: '#050505', fg: '#ececec' };
  return invert ? { bg: '#050505', fg: '#ececec' } : { bg: '#f4f1ea', fg: '#161616' };
}

/**
 * Rasterize ASCII rows onto a canvas. Colored mode draws each character in the
 * color sampled from the original photo; monochrome draws whole rows at once.
 */
export function renderAsciiToCanvas(
  result: AsciiResult,
  mode: RenderMode,
  canvas: HTMLCanvasElement,
  fontSize: number,
  transparent: boolean,
  invert: boolean,
): RenderedInfo {
  const { bg, fg } = palette(mode, invert);
  const ctx = canvas.getContext('2d')!;
  ctx.font = fontSize + 'px ' + MONO_FONT;
  const charW = ctx.measureText('MMMMMMMMMM').width / 10;
  const W = Math.max(1, Math.ceil(result.cols * charW));
  const H = Math.max(1, result.rows.length * fontSize);
  canvas.width = W;
  canvas.height = H;
  // resizing cleared the context state
  ctx.font = fontSize + 'px ' + MONO_FONT;
  ctx.textBaseline = 'top';
  if (!transparent) { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); }
  if (mode === 'mono' || !result.colors) {
    ctx.fillStyle = fg;
    for (let y = 0; y < result.rows.length; y++) ctx.fillText(result.rows[y], 0, y * fontSize);
  } else {
    const colors = result.colors;
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        const i = (y * result.cols + x) * 3;
        ctx.fillStyle = 'rgb(' + colors[i] + ',' + colors[i + 1] + ',' + colors[i + 2] + ')';
        ctx.fillText(ch, x * charW, y * fontSize);
      }
    }
  }
  return { width: W, height: H, charW };
}
