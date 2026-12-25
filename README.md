# ASCII Portrait Studio

Turn your photographs into detailed character portraits. Upload a photo or use your webcam,
and the app isolates the person with an on-device AI model and renders them as high-detail
ASCII art (monochrome or true-color).

## Quick start

```bash
npm install        # also copies the MediaPipe runtime + downloads models (setup-models)
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
```

If model downloads fail during install (offline machine), re-run later:

```bash
npm run setup:models
```

## How it works

1. **Input** - drag & drop / file picker (JPG, PNG, WEBP) or live webcam capture with
   camera switching. Large photos are downscaled to a 1200 px working resolution.
2. **Person segmentation** - MediaPipe Image Segmenter (Google, Apache-2.0) runs fully
   in the browser with a GPU delegate (WebGL) and automatic CPU fallback. Segmentation
   runs in **two passes**: pass 1 finds the person, pass 2 re-segments just their
   bounding box for several times more mask detail around hair and face. The default
   `selfie_multiclass_256x256` model separates background / hair / face skin / body skin /
   clothes, which keeps fine hair and outline detail. A lighter `selfie_segmenter` model
   is selectable as a fast alternative. Confidence masks are upscaled, thresholded
   (BG sensitivity slider), edge-feathered, and split into connected components so you
   can click to pick one person out of a group.
3. **Preprocessing** (Web Worker) - percentile brightness normalisation over the person
   (white point capped so bright skin keeps visible ink), contrast/brightness, a gentle
   S-curve for midtone separation, unsharp-mask sharpening, and local-contrast
   enhancement (CLAHE-lite) tuned to keep eyes, nose, lips and hairline readable.
4. **ASCII conversion** - the isolated person is downsampled directly onto the character
   grid (alpha-aware), then mapped through a 26-level density ramp
   `` `@#W$9876543210?!abc;:+=-,._ ` `` with a gamma-controlled ink density and 4x4 Bayer
   ordered dithering for smooth halftone tones. Monospace cell geometry is measured
   from the real font so portraits keep correct proportions.
5. **Rendering & export** - canvas renderer (fast even at 240+ columns), monochrome or
   per-character sampled color. Export as TXT, clipboard text, PNG, or transparent PNG.

## Privacy

- No accounts, no servers, no API keys, no paid services.
- Photos never leave the device; AI inference runs locally (WASM/WebGL).
- After the first load (app files + model files cached by the browser), the app works offline.

## Models

| Model | Source | License |
|---|---|---|
| selfie_multiclass_256x256 | Google MediaPipe model cards (storage.googleapis.com/mediapipe-models) | Apache-2.0 |
| selfie_segmenter | Google MediaPipe model cards | Apache-2.0 |
| @mediapipe/tasks-vision runtime | npm | Apache-2.0 |

Model files live in `public/models/`, the WASM runtime in `public/mediapipe/wasm/`.

## Project layout

```
src/
  components/    CameraCapture, ImageInput, Controls, CropEditor
  segmentation/  segmenter.ts (MediaPipe wrapper), maskUtils.ts (mask refine, person blobs, crop)
  ascii/         asciiWorker.ts (conversion worker), convert.ts, ramp.ts
  render/        renderAscii.ts (canvas rasterizer), AsciiView.tsx
  export/        exporters.ts (clipboard / TXT / PNG / transparent PNG)
  App.tsx        orchestration
```

## Notes & honest limitations

- GPU acceleration is via the MediaPipe WebGL delegate; there is no WebGPU path in
  tasks-vision, so the CPU fallback uses WASM SIMD. Both are local and free.
- The segmentation models are selfie-oriented: front-facing people at typical webcam
  distances work best. Full-body shots still segment, but edges are coarser.
- `test-assets/` (if present) contains sample portraits used for local testing.
