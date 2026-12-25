import { useEffect, useRef } from 'react';
import type { AsciiResult, RenderMode } from '../types';
import { renderAsciiToCanvas } from './renderAscii';

export default function AsciiView({ result, mode, fontSize, invert }: { result: AsciiResult; mode: RenderMode; fontSize: number; invert: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && result.rows.length) renderAsciiToCanvas(result, mode, ref.current, fontSize, false, invert);
  }, [result, mode, fontSize, invert]);
  return <canvas ref={ref} className="ascii-canvas" />;
}
