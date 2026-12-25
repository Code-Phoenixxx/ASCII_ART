// MediaPipe Image Segmenter wrapper. Models and the WASM runtime are served
// locally from /public so no cloud inference or API key is ever involved.
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { upscaleConfidence } from './maskUtils';

export type ModelKey = 'multiclass' | 'selfie';
export const MODEL_INFO: Record<ModelKey, { label: string; path: string }> = {
  multiclass: { label: 'Detailed (hair / skin / clothes classes)', path: '/models/selfie_multiclass_256x256.tflite' },
  selfie: { label: 'Fast (general selfie segmenter)', path: '/models/selfie_segmenter.tflite' },
};

let segmenter: ImageSegmenter | null = null;
let loadedModel: ModelKey | null = null;
let activeDelegate: 'GPU' | 'CPU' = 'CPU';

export function getDelegate() { return activeDelegate; }

export async function initSegmenter(model: ModelKey): Promise<void> {
  if (segmenter && loadedModel === model) return;
  if (segmenter) { try { segmenter.close(); } catch { /* ignore */ } segmenter = null; }
  const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  const make = (delegate: 'GPU' | 'CPU') =>
    ImageSegmenter.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_INFO[model].path, delegate },
      runningMode: 'IMAGE',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
  try {
    segmenter = await make('GPU');
    activeDelegate = 'GPU';
  } catch {
    segmenter = await make('CPU');
    activeDelegate = 'CPU';
  }
  loadedModel = model;
}

/**
 * Two-pass segmentation. The model runs at a fixed 256px internal resolution,
 * so pass 1 finds the person and pass 2 re-segments just their bounding box -
 * effectively several times more mask resolution around hair and face edges.
 * Falls back to the single-pass result if anything fails.
 */
export function segmentPersonTwoPass(source: HTMLCanvasElement): { conf: Float32Array; width: number; height: number } {
  const W = source.width;
  const H = source.height;
  const first = segmentPerson(source);
  const up = upscaleConfidence(first.conf, first.width, first.height, W, H);
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      if (up[row + x] > 0.35) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { conf: up, width: W, height: H };
  const padX = Math.round((maxX - minX + 1) * 0.15);
  const padY = Math.round((maxY - minY + 1) * 0.15);
  const rx = Math.max(0, minX - padX);
  const ry = Math.max(0, minY - padY);
  const rw = Math.min(W - rx, maxX - minX + 1 + padX * 2);
  const rh = Math.min(H - ry, maxY - minY + 1 + padY * 2);
  if (rw < 32 || rh < 32 || (rw === W && rh === H)) return { conf: up, width: W, height: H };
  try {
    const sub = document.createElement('canvas');
    sub.width = rw; sub.height = rh;
    sub.getContext('2d')!.drawImage(source, rx, ry, rw, rh, 0, 0, rw, rh);
    const second = segmentPerson(sub);
    const up2 = upscaleConfidence(second.conf, second.width, second.height, rw, rh);
    const out = new Float32Array(W * H);
    const fade = Math.max(2, Math.round(Math.min(rw, rh) * 0.04));
    for (let y = 0; y < rh; y++) {
      const fy = Math.min(1, Math.min(y + 1, rh - y) / fade);
      const drow = (ry + y) * W + rx;
      const srow = y * rw;
      for (let x = 0; x < rw; x++) {
        const fx = Math.min(1, Math.min(x + 1, rw - x) / fade);
        out[drow + x] = up2[srow + x] * Math.min(fx, fy);
      }
    }
    return { conf: out, width: W, height: H };
  } catch {
    return { conf: up, width: W, height: H };
  }
}

/** Per-pixel person confidence plus optional multiclass detail map (hair/face/accessories). */
export interface SegmentationOutput {
  conf: Float32Array;
  /** Optional 0..1 weight indicating high-detail portrait regions (face skin, hair, accessories). */
  detail: Float32Array | null;
  width: number;
  height: number;
}

export function segmentPerson(source: HTMLCanvasElement): SegmentationOutput {
  if (!segmenter) throw new Error('Segmentation model is not initialized');
  const result = segmenter.segment(source as any);
  const masks = result.confidenceMasks;
  if (!masks || masks.length === 0) { result.close(); throw new Error('Segmentation produced no confidence masks'); }
  const bg = masks[0]; // class 0 is background for both bundled models
  const w = bg.width;
  const h = bg.height;
  const bgData = bg.getAsFloat32Array();
  const conf = new Float32Array(bgData.length);
  for (let i = 0; i < conf.length; i++) conf[i] = 1 - bgData[i];

  // selfie_multiclass_256x256 outputs 6 classes:
  // 0: background, 1: hair, 2: body-skin, 3: face-skin, 4: clothes, 5: others (accessories)
  let detail: Float32Array | null = null;
  if (masks.length >= 6) {
    const hair = masks[1].getAsFloat32Array();
    const face = masks[3].getAsFloat32Array();
    const other = masks[5].getAsFloat32Array();
    detail = new Float32Array(bgData.length);
    for (let i = 0; i < detail.length; i++) {
      // Face skin gets strongest detail priority; hair and glasses/accessories get moderate boost
      const d = face[i] * 1.0 + hair[i] * 0.65 + other[i] * 0.75;
      detail[i] = d > 1 ? 1 : d;
    }
  }

  result.close();
  return { conf, detail, width: w, height: h };
}
