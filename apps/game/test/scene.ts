/** A drawn box room with patterned walls, for testing the search with real picture features. */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { OrbKit } from '../src/room/orbKit';
import { Quaternion } from '@babylonjs/core/Maths/math.vector';
import { rotate, type CamPose, type Intrinsics, type Quat, type V3 } from '../src/room/relocMath';

export const W = 360;
export const H = 480;

function hash(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Gray level of a wall at (s, t) metres: blobs of all sizes, like posters, furniture and clutter. */
function pattern(wall: number, s: number, t: number): number {
  let g = 0.5;
  for (const [cell, amp] of [
    [0.6, 0.35],
    [0.22, 0.3],
    [0.09, 0.2],
  ] as const) {
    const i = Math.floor(s / cell);
    const j = Math.floor(t / cell);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const ci = i + di;
        const cj = j + dj;
        const cx = (ci + hash(wall, ci, cj * 3 + 1)) * cell;
        const cy = (cj + hash(wall, ci * 5 + 2, cj)) * cell;
        const r = cell * (0.2 + 0.4 * hash(wall * 7, ci, cj));
        const shape = hash(wall, ci * 11, cj * 13);
        const dx = s - cx;
        const dy = t - cy;
        const inside = shape < 0.5 ? dx * dx + dy * dy < r * r : Math.abs(dx) < r && Math.abs(dy) < r * 0.7;
        if (inside) g += (hash(wall * 3, ci * 17, cj * 19) - 0.5) * 2 * amp;
      }
    }
  }
  return Math.max(0, Math.min(1, g));
}

/** The room in the space's frame: x ∈ [−2.5, 2.5], z ∈ [−2, 2], y ∈ [0, 2.6]. */
function shade(o: V3, d: V3): number {
  let best = Infinity;
  let g = 0;
  const planes: [number, number, number][] = [
    [0, -2.5, 0],
    [0, 2.5, 1],
    [1, 0, 2],
    [1, 2.6, 3],
    [2, -2, 4],
    [2, 2, 5],
  ];
  for (const [axis, at, wall] of planes) {
    if (Math.abs(d[axis]!) < 1e-9) continue;
    const t = (at - o[axis]!) / d[axis]!;
    if (t <= 0 || t >= best) continue;
    const p: V3 = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    if (p[0] < -2.51 || p[0] > 2.51 || p[1] < -0.01 || p[1] > 2.61 || p[2] < -2.01 || p[2] > 2.01) continue;
    best = t;
    const [s, u] = axis === 0 ? [p[2], p[1]] : axis === 1 ? [p[0], p[2]] : [p[0], p[1]];
    g = pattern(wall, s + 10, u + 10);
  }
  return g;
}

/** Draws the room (given in the space's frame) from a camera whose pose is in that frame. */
export function render(cam: CamPose, k: Intrinsics): Uint8Array {
  const out = new Uint8Array(W * H);
  for (let v = 0; v < H; v++) {
    for (let u = 0; u < W; u++) {
      let sum = 0;
      for (const [a, b] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ] as const) {
        const dir = rotate(cam.rot, [(u + a - k.cx) / k.fx, -(v + b - k.cy) / k.fy, 1]);
        sum += shade(cam.pos, dir);
      }
      out[v * W + u] = Math.round((sum / 4) * 235 + 10);
    }
  }
  return out;
}

export const quat = (yaw: number, pitch: number): Quat => {
  const q = Quaternion.FromEulerAngles(pitch, yaw, 0);
  return [q.x, q.y, q.z, q.w];
};
export const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export async function loadCv(): Promise<unknown> {
  const req = createRequire(import.meta.url);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cv: any = req('@techstark/opencv-js');
  if (cv instanceof Promise) cv = await cv;
  if (!cv.Mat) await new Promise<void>((r) => (cv.onRuntimeInitialized = () => r()));
  return cv;
}


/** Our ORB module, as the worker loads it. */
export async function loadKit(): Promise<OrbKit> {
  return OrbKit.fromBytes(readFileSync(new URL('../src/room/orb.wasm', import.meta.url)));
}
