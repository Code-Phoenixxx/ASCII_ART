// Interactive crop rectangle drawn over the source preview. Drag the body to
// move, drag a corner handle to resize. Coordinates are in processing-image px.
import { useCallback, useRef } from 'react';
import type { CropRect } from '../types';

interface Props {
  crop: CropRect;
  imageW: number;
  imageH: number;
  scale: number; // css px per image px
  onChange: (c: CropRect) => void;
}

type DragKind = 'move' | 'nw' | 'ne' | 'sw' | 'se';

export default function CropEditor({ crop, imageW, imageH, scale, onChange }: Props) {
  const dragRef = useRef<{ kind: DragKind; startX: number; startY: number; orig: CropRect } | null>(null);

  const clampCrop = (c: CropRect): CropRect => {
    const w = Math.max(32, Math.min(c.w, imageW));
    const h = Math.max(32, Math.min(c.h, imageH));
    const x = Math.max(0, Math.min(c.x, imageW - w));
    const y = Math.max(0, Math.min(c.y, imageH - h));
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  };

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / scale;
    const dy = (e.clientY - d.startY) / scale;
    const o = d.orig;
    let next: CropRect = { ...o };
    if (d.kind === 'move') {
      next = { ...o, x: o.x + dx, y: o.y + dy };
    } else if (d.kind === 'se') {
      next = { ...o, w: o.w + dx, h: o.h + dy };
    } else if (d.kind === 'nw') {
      next = { x: o.x + dx, y: o.y + dy, w: o.w - dx, h: o.h - dy };
    } else if (d.kind === 'ne') {
      next = { x: o.x, y: o.y + dy, w: o.w + dx, h: o.h - dy };
    } else if (d.kind === 'sw') {
      next = { x: o.x + dx, y: o.y, w: o.w - dx, h: o.h + dy };
    }
    onChange(clampCrop(next));
  }, [scale, onChange, imageW, imageH]);

  const begin = (kind: DragKind) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { kind, startX: e.clientX, startY: e.clientY, orig: { ...crop } };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const end = () => { dragRef.current = null; };

  const style: React.CSSProperties = {
    left: crop.x * scale,
    top: crop.y * scale,
    width: crop.w * scale,
    height: crop.h * scale,
  };
  const handle = (kind: DragKind, style: React.CSSProperties) => (
    <div key={kind} className="crop-handle" style={style}
      onPointerDown={begin(kind)} onPointerMove={onPointerMove} onPointerUp={end} />
  );

  return (
    <div className="crop-rect" style={style}
      onPointerDown={begin('move')} onPointerMove={onPointerMove} onPointerUp={end}>
      {handle('nw', { left: -6, top: -6 })}
      {handle('ne', { right: -6, top: -6 })}
      {handle('sw', { left: -6, bottom: -6 })}
      {handle('se', { right: -6, bottom: -6 })}
    </div>
  );
}
