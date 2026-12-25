import { useEffect, useRef } from 'react';
import type { AsciiResult, RenderMode, ThemeId } from '../types';
import { renderAsciiToCanvas } from './renderAscii';

export default function AsciiView({
  result,
  mode,
  fontSize,
  invert,
  theme,
}: {
  result: AsciiResult;
  mode: RenderMode;
  fontSize: number;
  invert: boolean;
  theme: ThemeId;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current && result.rows.length) {
      renderAsciiToCanvas(result, mode, ref.current, fontSize, false, invert, theme);
    }
  }, [result, mode, fontSize, invert, theme]);
  return <canvas ref={ref} className="ascii-canvas" />;
}
