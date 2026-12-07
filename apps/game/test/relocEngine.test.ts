import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { RelocEngine } from '../src/room/relocEngine';
import { photoIntrinsics, rotate, turnY, worldPoseToLocal, type CamPose, type Intrinsics, type Quat, type V3 } from '../src/room/relocMath';
import { decodePrint, encodePrint } from '../src/room/prints';
import { Quaternion } from '@babylonjs/core/Maths/math.vector';

/**
 * End to end with real OpenCV: a box room with patterned walls is drawn from
 * the saved photo's pose and from a few live poses, and the engine has to put
 * the space back where it truly is.
 */

const W = 360;
const H = 480;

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
function render(cam: CamPose, k: Intrinsics): Uint8Array {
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

const quat = (yaw: number, pitch: number): Quat => {
  const q = Quaternion.FromEulerAngles(pitch, yaw, 0);
  return [q.x, q.y, q.z, q.w];
};
const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

async function loadCv(): Promise<unknown> {
  const req = createRequire(import.meta.url);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cv: any = req('@techstark/opencv-js');
  if (cv instanceof Promise) cv = await cv;
  if (!cv.Mat) await new Promise<void>((r) => (cv.onRuntimeInitialized = () => r()));
  return cv;
}

describe('finding the tree with real picture features', () => {
  it('puts the space back from a saved photo and a short walk', { timeout: 120_000 }, async () => {
    const cv = await loadCv();
    const k = photoIntrinsics(W, H, 1.0);
    // Where the space truly is in today's AR world.
    const truth = { yaw: -0.9, pos: [1.2, -1.4, 0.6] as V3 };
    const qTruth = quat(truth.yaw, 0);
    const toWorld = (c: CamPose): CamPose => {
      const r = turnY(truth.yaw, c.pos);
      return { pos: [r[0] + truth.pos[0], r[1] + truth.pos[1], r[2] + truth.pos[2]], rot: mul(qTruth, c.rot) };
    };

    // Last time: a photo of the far wall and one of the side wall.
    const saved: CamPose[] = [
      { pos: [0.3, 1.4, -0.6], rot: quat(0.2, 0.05) },
      { pos: [0.0, 1.5, 0.2], rot: quat(1.6, 0.1) },
    ];
    const engine = new RelocEngine(
      cv,
      saved.map((pose) => ({ gray: render(pose, k), w: W, h: H, pose, fovY: 1.0 })),
    );
    expect(engine.featureCount).toBeGreaterThan(500);

    // Today: the player walks a little while looking around the far wall.
    const walk: CamPose[] = [
      { pos: [-0.2, 1.35, -0.9], rot: quat(0.35, 0.02) },
      { pos: [0.0, 1.4, -0.85], rot: quat(0.25, 0.06) },
      { pos: [0.2, 1.45, -0.8], rot: quat(0.15, 0.08) },
      { pos: [0.4, 1.4, -0.7], rot: quat(0.05, 0.04) },
      { pos: [0.55, 1.38, -0.6], rot: quat(-0.05, 0.03) },
      { pos: [0.7, 1.4, -0.5], rot: quat(-0.1, 0.05) },
      { pos: [0.85, 1.42, -0.45], rot: quat(-0.15, 0.04) },
    ];
    let fix: { pos: V3; yaw: number } | null = null;
    for (const local of walk) {
      const r = engine.addFrame({ gray: render(local, k), w: W, h: H, pose: toWorld(local), k });
      if (r.fix) fix = r.fix;
    }
    engine.dispose();
    expect(fix).not.toBeNull();
    const dYaw = Math.abs(Math.atan2(Math.sin(fix!.yaw - truth.yaw), Math.cos(fix!.yaw - truth.yaw)));
    const dPos = Math.hypot(fix!.pos[0] - truth.pos[0], fix!.pos[1] - truth.pos[1], fix!.pos[2] - truth.pos[2]);
    expect(dYaw).toBeLessThan(0.02);
    expect(dPos).toBeLessThan(0.05);
  });

  it('finds it again from place prints alone, and a passer-by adds a print that works too', { timeout: 180_000 }, async () => {
    const cv = await loadCv();
    const k = photoIntrinsics(W, H, 1.0);
    const truth = { yaw: 0.7, pos: [-0.8, -1.3, 1.1] as V3 };
    const qTruth = quat(truth.yaw, 0);
    const toWorld = (c: CamPose): CamPose => {
      const r = turnY(truth.yaw, c.pos);
      return { pos: [r[0] + truth.pos[0], r[1] + truth.pos[1], r[2] + truth.pos[2]], rot: mul(qTruth, c.rot) };
    };
    const saved: CamPose[] = [
      { pos: [0.3, 1.4, -0.6], rot: quat(0.2, 0.05) },
      { pos: [0.0, 1.5, 0.2], rot: quat(1.6, 0.1) },
    ];

    // The owner's phone turns its photos into prints; only the prints travel.
    const owner = new RelocEngine(
      cv,
      saved.map((pose) => ({ gray: render(pose, k), w: W, h: H, pose, fovY: 1.0 })),
    );
    const prints = saved.map((pose, i) => {
      const f = owner.sourceFeatures(i);
      return decodePrint(encodePrint({ pose, k, w: W, h: H, pts: f.pts, desc: f.desc, at: '2026-12-07T12:00:00Z' }));
    });
    owner.dispose();
    expect(encodePrint(prints[0]!).length).toBeLessThan(64 * 1024);

    const walk: CamPose[] = [
      { pos: [-0.2, 1.35, -0.9], rot: quat(0.35, 0.02) },
      { pos: [0.0, 1.4, -0.85], rot: quat(0.25, 0.06) },
      { pos: [0.2, 1.45, -0.8], rot: quat(0.15, 0.08) },
      { pos: [0.4, 1.4, -0.7], rot: quat(0.05, 0.04) },
      { pos: [0.55, 1.38, -0.6], rot: quat(-0.05, 0.03) },
      { pos: [0.7, 1.4, -0.5], rot: quat(-0.1, 0.05) },
      { pos: [0.85, 1.42, -0.45], rot: quat(-0.15, 0.04) },
    ];
    const passer = new RelocEngine(
      cv,
      prints.map((p) => ({ pts: p.pts, desc: p.desc, pose: p.pose, k: p.k })),
    );
    let fix: { pos: V3; yaw: number; live: { pts: Float32Array; desc: Uint8Array } } | null = null;
    let fixPose: CamPose | null = null;
    let fixLocal: CamPose | null = null;
    for (const local of walk) {
      const world = toWorld(local);
      const r = passer.addFrame({ gray: render(local, k), w: W, h: H, pose: world, k });
      if (r.fix) {
        fix = r.fix;
        fixPose = world;
        fixLocal = local;
      }
    }
    passer.dispose();
    expect(fix).not.toBeNull();
    const err = (f: { pos: V3; yaw: number }, t: { pos: V3; yaw: number }) => ({
      yaw: Math.abs(Math.atan2(Math.sin(f.yaw - t.yaw), Math.cos(f.yaw - t.yaw))),
      pos: Math.hypot(f.pos[0] - t.pos[0], f.pos[1] - t.pos[1], f.pos[2] - t.pos[2]),
    });
    expect(err(fix!, truth).yaw).toBeLessThan(0.02);
    expect(err(fix!, truth).pos).toBeLessThan(0.05);

    // What the passer-by saw becomes a new print, in the space's frame.
    const crowd = worldPoseToLocal(fix!, fixPose!);
    const fl = fixLocal!.pos;
    expect(Math.hypot(crowd.pos[0] - fl[0], crowd.pos[1] - fl[1], crowd.pos[2] - fl[2])).toBeLessThan(0.06);

    // Another day, another AR world: the side-wall print plus the passer-by's print find it again.
    const truth2 = { yaw: -2.1, pos: [2.0, -1.5, -0.4] as V3 };
    const q2 = quat(truth2.yaw, 0);
    const toWorld2 = (c: CamPose): CamPose => {
      const r = turnY(truth2.yaw, c.pos);
      return { pos: [r[0] + truth2.pos[0], r[1] + truth2.pos[1], r[2] + truth2.pos[2]], rot: mul(q2, c.rot) };
    };
    const next = new RelocEngine(cv, [
      { pts: prints[1]!.pts, desc: prints[1]!.desc, pose: prints[1]!.pose, k },
      { pts: fix!.live.pts, desc: fix!.live.desc, pose: crowd, k },
    ]);
    let fix2: { pos: V3; yaw: number } | null = null;
    for (const local of walk.slice().reverse()) {
      const r = next.addFrame({ gray: render(local, k), w: W, h: H, pose: toWorld2(local), k });
      if (r.fix) fix2 = r.fix;
    }
    next.dispose();
    expect(fix2).not.toBeNull();
    expect(err(fix2!, truth2).yaw).toBeLessThan(0.03);
    expect(err(fix2!, truth2).pos).toBeLessThan(0.08);
  });
});
