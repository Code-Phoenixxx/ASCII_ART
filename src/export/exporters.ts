import type { AsciiResult, RenderMode, ThemeId } from '../types';
import { MONO_FONT } from '../ascii/convert';
import { renderAsciiToCanvas, resolvePalette } from '../render/renderAscii';

export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}

export function downloadBlob(name: string, blob: Blob): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function downloadTxt(name: string, text: string): void {
  downloadBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }));
}

function safeExportFontSize(result: AsciiResult): number {
  // Keep exported PNG crisp while staying well under browser canvas dimension limits (~16384px)
  const maxDim = Math.max(result.cols * 0.62, result.rowCount);
  const ideal = Math.floor(3600 / Math.max(1, maxDim));
  return Math.max(8, Math.min(24, ideal));
}

export async function exportPng(
  name: string,
  result: AsciiResult,
  mode: RenderMode,
  transparent: boolean,
  invert: boolean,
  theme: ThemeId,
): Promise<void> {
  const canvas = document.createElement('canvas');
  renderAsciiToCanvas(result, mode, canvas, safeExportFontSize(result), transparent, invert, theme);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (blob) downloadBlob(name, blob);
}

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function exportSvg(
  name: string,
  result: AsciiResult,
  mode: RenderMode,
  transparent: boolean,
  invert: boolean,
  theme: ThemeId,
): void {
  const { bg, fg } = resolvePalette(mode, theme, invert);
  const fontSize = 12;
  const charW = fontSize * 0.6;
  const W = Math.ceil(result.cols * charW);
  const H = Math.ceil(result.rows.length * fontSize);

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
  ];
  if (!transparent) lines.push(`<rect width="${W}" height="${H}" fill="${bg}"/>`);
  lines.push(`<g font-family="${escXml(MONO_FONT)}" font-size="${fontSize}" text-anchor="start" dominant-baseline="text-before-edge" xml:space="preserve">`);

  if (mode === 'mono' || !result.colors) {
    lines.push(`<g fill="${fg}">`);
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      if (!row.trim()) continue;
      lines.push(`<text x="0" y="${(y * fontSize).toFixed(1)}">${escXml(row)}</text>`);
    }
    lines.push('</g>');
  } else if (result.bgColors) {
    const halfH = (fontSize / 2 + 0.3).toFixed(2);
    const cellW = (charW + 0.3).toFixed(2);
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        const i = (y * result.cols + x) * 3;
        const px = (x * charW).toFixed(2);
        const py = (y * fontSize).toFixed(2);
        const py2 = (y * fontSize + fontSize / 2).toFixed(2);
        if (ch === '▄') {
          lines.push(`<rect x="${px}" y="${py2}" width="${cellW}" height="${halfH}" fill="rgb(${result.colors[i]},${result.colors[i + 1]},${result.colors[i + 2]})"/>`);
        } else {
          lines.push(`<rect x="${px}" y="${py}" width="${cellW}" height="${halfH}" fill="rgb(${result.colors[i]},${result.colors[i + 1]},${result.colors[i + 2]})"/>`);
          const br = result.bgColors[i], bgG = result.bgColors[i + 1], bb = result.bgColors[i + 2];
          if (br || bgG || bb) {
            lines.push(`<rect x="${px}" y="${py2}" width="${cellW}" height="${halfH}" fill="rgb(${br},${bgG},${bb})"/>`);
          }
        }
      }
    }
  } else {
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      const py = (y * fontSize).toFixed(1);
      let spans = '';
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ') continue;
        const i = (y * result.cols + x) * 3;
        const c = `rgb(${result.colors[i]},${result.colors[i + 1]},${result.colors[i + 2]})`;
        spans += `<tspan x="${(x * charW).toFixed(1)}" fill="${c}">${escXml(ch)}</tspan>`;
      }
      if (spans) lines.push(`<text y="${py}">${spans}</text>`);
    }
  }

  lines.push('</g></svg>');
  downloadBlob(name, new Blob([lines.join('\n')], { type: 'image/svg+xml;charset=utf-8' }));
}

export function exportHtml(
  name: string,
  result: AsciiResult,
  mode: RenderMode,
  invert: boolean,
  theme: ThemeId,
): void {
  const { bg, fg } = resolvePalette(mode, theme, invert);
  let body = '';
  if (mode === 'mono' || !result.colors) {
    body = escXml(result.rows.join('\n'));
  } else {
    const outRows: string[] = [];
    for (let y = 0; y < result.rows.length; y++) {
      const row = result.rows[y];
      let line = '';
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ') { line += ' '; continue; }
        const i = (y * result.cols + x) * 3;
        const c = `rgb(${result.colors[i]},${result.colors[i + 1]},${result.colors[i + 2]})`;
        if (result.bgColors && ch === '▀') {
          const bc = `rgb(${result.bgColors[i]},${result.bgColors[i + 1]},${result.bgColors[i + 2]})`;
          line += `<span style="color:${c};background:${bc}">▀</span>`;
        } else {
          line += `<span style="color:${c}">${escXml(ch)}</span>`;
        }
      }
      outRows.push(line);
    }
    body = outRows.join('\n');
  }
  const html = `<!doctype html><meta charset="utf-8"><title>ASCII Portrait</title><body style="margin:0;padding:24px;background:${bg};color:${fg};display:flex;justify-content:center"><pre style="margin:0;font:10px/1 ${MONO_FONT};letter-spacing:0">${body}</pre></body>`;
  downloadBlob(name, new Blob([html], { type: 'text/html;charset=utf-8' }));
}
