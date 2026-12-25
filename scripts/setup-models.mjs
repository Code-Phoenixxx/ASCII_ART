// Copies the MediaPipe WASM runtime into public/ and downloads the free,
// open-licensed segmentation models so the app runs fully on-device.
import { cpSync, createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { get } from 'node:https';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = join(pub, 'mediapipe', 'wasm');
const modelsDir = join(pub, 'models');

mkdirSync(wasmDest, { recursive: true });
mkdirSync(modelsDir, { recursive: true });

if (existsSync(wasmSrc)) {
  cpSync(wasmSrc, wasmDest, { recursive: true });
  console.log('[setup] MediaPipe wasm runtime copied to public/mediapipe/wasm');
} else {
  console.warn('[setup] @mediapipe/tasks-vision not found yet; wasm copy skipped (runs again on postinstall).');
}

const MODELS = [
  ['https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite', 'selfie_multiclass_256x256.tflite'],
  ['https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite', 'selfie_segmenter.tflite'],
];

function download(url, dest) {
  return new Promise((resolve) => {
    const file = createWriteStream(dest);
    const req = get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close();
        download(res.headers.location, dest).then(resolve);
        return;
      }
      if (res.statusCode !== 200) {
        console.warn('[setup] HTTP ' + res.statusCode + ' for ' + url);
        file.close();
        resolve(false);
        return;
      }
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(true)));
    });
    req.on('error', (e) => {
      console.warn('[setup] download error: ' + e.message);
      file.close();
      resolve(false);
    });
  });
}

for (const [url, name] of MODELS) {
  const dest = join(modelsDir, name);
  if (existsSync(dest) && statSync(dest).size > 10000) {
    console.log('[setup] model present: ' + name + ' (' + statSync(dest).size + ' bytes)');
    continue;
  }
  const ok = await download(url, dest);
  if (ok) console.log('[setup] downloaded ' + name + ' (' + statSync(dest).size + ' bytes)');
  else console.warn('[setup] could not download ' + name + ' - place it manually into public/models/ (see README).');
}
