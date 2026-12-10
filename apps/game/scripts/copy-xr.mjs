// Copies the parts of the 8th Wall engine the game uses (world tracking only)
// into public/xr, so they are served from our own site next to the game.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const src = join(dirname(require.resolve('@8thwall/engine-binary/package.json')), 'dist');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'xr');
mkdirSync(join(out, 'resources'), { recursive: true });
for (const f of ['xr.js', 'xr-slam.js', 'resources/media-worker.js', 'LICENSE']) copyFileSync(join(src, f), join(out, f));
console.log(`8th Wall engine copied to ${out}`);

// The network that keeps people and cars out of place prints (src/room/movers.ts):
// loaded only when a print is kept, from /seg/<version>/ on our own site.
const visionDir = require.resolve('@mediapipe/tasks-vision').replace(/vision_bundle\.(c|m)?js$/, '');
const { version } = JSON.parse(readFileSync(join(visionDir, 'package.json'), 'utf8'));
const seg = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'seg', version);
mkdirSync(seg, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(join(visionDir, 'wasm', f), join(seg, f));
copyFileSync(join(visionDir, 'LICENSE'), join(seg, 'LICENSE'));
console.log(`MediaPipe vision ${version} copied to ${seg}`);

// The segmentation model itself (DeepLab v3, Apache 2.0), served from our own
// site so the game doesn't depend on Google's storage being reachable for the
// player. Fetched once at build; if that fails the game falls back to Google.
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite';
const models = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'seg', 'models');
const modelFile = join(models, 'deeplab_v3.tflite');
if (!existsSync(modelFile)) {
  mkdirSync(models, { recursive: true });
  try {
    const res = await fetch(MODEL_URL, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(modelFile, Buffer.from(await res.arrayBuffer()));
    console.log(`Segmentation model saved to ${modelFile}`);
  } catch (e) {
    console.warn(`Segmentation model not downloaded (${e.message}); the game will load it from Google`);
  }
}
