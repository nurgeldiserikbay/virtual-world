// Copies the parts of the 8th Wall engine the game uses (world tracking only)
// into public/xr, so they are served from our own site next to the game.
// Also OpenCV (public/cv): finding the tree by the room photos loads it on demand.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const src = join(dirname(require.resolve('@8thwall/engine-binary/package.json')), 'dist');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'xr');
mkdirSync(join(out, 'resources'), { recursive: true });
for (const f of ['xr.js', 'xr-slam.js', 'resources/media-worker.js', 'LICENSE']) copyFileSync(join(src, f), join(out, f));
console.log(`8th Wall engine copied to ${out}`);

const cvSrc = join(dirname(require.resolve('@techstark/opencv-js/package.json')), 'dist', 'opencv.js');
const cvOut = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'cv');
mkdirSync(cvOut, { recursive: true });
copyFileSync(cvSrc, join(cvOut, 'opencv.js'));
console.log(`OpenCV copied to ${cvOut}`);
