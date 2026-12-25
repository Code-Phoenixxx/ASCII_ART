import type { AsciiResult, RenderMode, ThemeId } from '../types';
import { MONO_FONT } from '../ascii/convert';
import { THEMES } from '../ascii/ramp';

export interface RenderedInfo { width: number; height: number; charW: number }

export function resolvePalette(mode: RenderMode, theme: ThemeId, invert: boolean): { bg: string; fg: string; dark: boolean } {
  if (mode === 'color') {
    return invert ? { bg: '#f4f1ea', fg: '#161616', dark: false } : { bg: '#050505', fg: '#ececec', dark: true };
  }
  if (theme === 'paper' && invert) return { ...THEMES.terminal };
  return { ...THEMES[theme] };
}

/**
 * Rasterize ASCII rows onto a canvas.
 * - Monochrome draws whole rows at once (fast even at 400 cols).
 * - Colored mode skips redundant fillStyle assignments.
 * - Half-block colored mode paints bottom sub-pixel bg + top sub-pixel glyph.
 */
export function renderAsciiToCanvas(
  result: AsciiResult,
  mode: RenderMode,
  canvas: HTMLCanvasElement,
  fontSize: number,
  transparent: boolean,
  invert: boolean,
  theme: ThemeId = 'paper',
): RenderedInfo {
  const { bg, fg } = resolvePalette(mode, theme, invert);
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
  } else if (result.bgColors) {
    const colors = result.colors;
    const bgColors = result.bgColors;
    let lastFill = '';
    const cellW = Math.ceil(charW + 0.5);
    const halfH = fontSize / 2;
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      const py = y * fontSize;
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        const i = (y * result.cols + x) * 3;
        const px = x * charW;
        // Top half (or bottom-only '▄')
        if (ch === '▄') {
          const c = `rgb(${colors[i]},${colors[i + 1]},${colors[i + 2]})`;
          if (c !== lastFill) { ctx.fillStyle = c; lastFill = c; }
          ctx.fillRect(px, py + halfH, cellW, Math.ceil(halfH + 0.5));
        } else {
          const tc = `rgb(${colors[i]},${colors[i + 1]},${colors[i + 2]})`;
          if (tc !== lastFill) { ctx.fillStyle = tc; lastFill = tc; }
          ctx.fillRect(px, py, cellW, Math.ceil(halfH + 0.5));
          const br = bgColors[i], bgG = bgColors[i + 1], bb = bgColors[i + 2];
          if (br || bgG || bb) {
            const bc = `rgb(${br},${bgG},${bb})`;
            if (bc !== lastFill) { ctx.fillStyle = bc; lastFill = bc; }
            ctx.fillRect(px, py + halfH, cellW, Math.ceil(halfH + 0.5));
          }
        }
      }
    }
  } else {
    const colors = result.colors;
    let lastFill = '';
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      const py = y * fontSize;
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        const i = (y * result.cols + x) * 3;
        const c = `rgb(${colors[i]},${colors[i + 1]},${colors[i + 2]})`;
        if (c !== lastFill) { ctx.fillStyle = c; lastFill = c; }
        ctx.fillText(ch, x * charW, py);
      }
    }
  }
  return { width: W, height: H, charW };
}
