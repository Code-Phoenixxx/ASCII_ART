import type { AsciiResult, RenderMode } from '../types';
import { renderAsciiToCanvas } from '../render/renderAscii';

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

export async function exportPng(name: string, result: AsciiResult, mode: RenderMode, transparent: boolean, invert: boolean): Promise<void> {
  const canvas = document.createElement('canvas');
  renderAsciiToCanvas(result, mode, canvas, 24, transparent, invert);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (blob) downloadBlob(name, blob);
}
