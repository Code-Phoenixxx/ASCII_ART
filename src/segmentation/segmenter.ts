// MediaPipe Image Segmenter wrapper. Models and the WASM runtime are served
// locally from /public so no cloud inference or API key is ever involved.
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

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

/** Per-pixel person confidence in [0,1] at the model internal resolution. */
export function segmentPerson(source: HTMLCanvasElement): { conf: Float32Array; width: number; height: number } {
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
  result.close();
  return { conf, width: w, height: h };
}
