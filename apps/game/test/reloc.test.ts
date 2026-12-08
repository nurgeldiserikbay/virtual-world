import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { pixelRay, rootFromTwoPoints } from '../src/room/geometry';
import {
  angleBetween,
  pixelDir,
  photoIntrinsics,
  rotate,
  solveRoot,
  sub,
  triangulate,
  triangulateRobust,
  turnY,
  unit,
  type CamPose,
  type Intrinsics,
  type Match,
  type Quat,
  type Ray,
  type V3,
} from '../src/room/relocMath';

// Small seeded random, so the test is the same every run.
let seed = 7;
const rand = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const between = (a: number, b: number) => a + (b - a) * rand();

function quat(yaw: number, pitch: number, roll = 0): Quat {
  const q = Quaternion.FromEulerAngles(pitch, yaw, roll);
  return [q.x, q.y, q.z, q.w];
}

/** Pixel where a point shows up in a camera (null when behind or outside). */
function project(pose: CamPose, k: Intrinsics, w: number, h: number, p: V3): [number, number] | null {
  const inv: Quat = [-pose.rot[0], -pose.rot[1], -pose.rot[2], pose.rot[3]];
  const c = rotate(inv, sub(p, pose.pos));
  if (c[2] < 0.1) return null;
  const u = k.cx + (k.fx * c[0]) / c[2];
  const v = k.cy - (k.fy * c[1]) / c[2];
  return u >= 0 && u < w && v >= 0 && v < h ? [u, v] : null;
}

const W = 480;
const H = 640;

describe('finding the tree by room photos', () => {
  it('reads pixels the same way as the rest of the room code', () => {
    const k = photoIntrinsics(W, H, 1.0);
    const rot = Quaternion.FromEulerAngles(0.2, 1.1, 0.05);
    const pos = new Vector3(0.5, 1.4, -2);
    const b = pixelRay({ position: pos, rotation: rot, ...k }, 100, 500);
    const d = pixelDir({ pos: [pos.x, pos.y, pos.z], rot: [rot.x, rot.y, rot.z, rot.w] }, k, 100, 500);
    expect(angleBetween(d, [b.dir.x, b.dir.y, b.dir.z])).toBeLessThan(1e-6);
    // The turn about y matches the one the root uses.
    const r = rootFromTwoPoints({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, new Vector3(0, 0, 0), new Vector3(1, 0, 0));
    const t = turnY(r.yaw, [0, 0, 1]);
    expect(t[0]).toBeCloseTo(1, 6);
    expect(t[2]).toBeCloseTo(0, 6);
  });

  it('finds where two rays meet and refuses near-parallel ones', () => {
    const p: V3 = [1, 1.2, 3];
    const a: Ray = { origin: [0, 1.5, 0], dir: unit(sub(p, [0, 1.5, 0])) };
    const b: Ray = { origin: [0.5, 1.5, 0], dir: unit(sub(p, [0.5, 1.5, 0])) };
    const x = triangulate([a, b])!;
    expect(Math.hypot(x[0] - p[0], x[1] - p[1], x[2] - p[2])).toBeLessThan(1e-6);
    const c: Ray = { origin: [0.01, 1.5, 0], dir: unit(sub(p, [0.01, 1.5, 0])) };
    expect(triangulate([a, c])).toBeNull();
  });

  it('puts the space back where it was, from live frames and one saved photo', () => {
    // The real room: spots on the walls and furniture of a 5×4 m room.
    const spots: V3[] = [];
    for (let i = 0; i < 1500; i++) {
      const wall = Math.floor(rand() * 4);
      const along = between(-2.5, 2.5);
      const y = between(0, 2.5);
      if (wall === 0) spots.push([along, y, 2]);
      else if (wall === 1) spots.push([along, y, -2]);
      else if (wall === 2) spots.push([2.5, y, along * 0.8]);
      else spots.push([-2.5, y, along * 0.8]);
    }
    // Where the space really is in today's AR world (unknown to the solver).
    const truth = { yaw: 0.7, pos: [0.4, -1.35, -0.3] as V3 };
    const toWorld = (local: V3): V3 => {
      const r = turnY(truth.yaw, local);
      return [r[0] + truth.pos[0], r[1] + truth.pos[1], r[2] + truth.pos[2]];
    };
    // The room is fixed in the space's frame: the spots above are "local".
    const world = spots.map(toWorld);

    // A saved photo taken last time, from 1.4 m up looking at the far wall.
    const k = photoIntrinsics(W, H, 1.0);
    const saved: CamPose = { pos: [0.2, 1.4, -0.5], rot: quat(0.15, 0.1) };
    // Today: three live frames from a few steps apart, looking the same way.
    const liveLocal: CamPose[] = [
      { pos: [-0.3, 1.35, -0.8], rot: quat(0.25, 0.05) },
      { pos: [0.3, 1.45, -0.9], rot: quat(0.05, 0.12) },
      { pos: [0.1, 1.3, -0.2], rot: quat(-0.05, 0.08) },
    ];
    const qTruth = quat(truth.yaw, 0);
    // Hamilton product: rotate(a·b, v) = rotate(a, rotate(b, v)).
    const mul = (a: Quat, b: Quat): Quat => [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
    const fwd = rotate(qTruth, [0, 0, 1]);
    const turned = turnY(truth.yaw, [0, 0, 1]);
    expect(angleBetween(fwd, turned)).toBeLessThan(1e-9);
    // Today's camera = the space's turn applied after the camera's own turn in the space.
    const live: CamPose[] = liveLocal.map((c) => ({ pos: toWorld(c.pos), rot: mul(qTruth, c.rot) }));
    const v0: V3 = [0.3, -0.2, 1];
    expect(angleBetween(rotate(live[0]!.rot, v0), turnY(truth.yaw, rotate(liveLocal[0]!.rot, v0)))).toBeLessThan(1e-9);

    const noise = () => between(-0.8, 0.8);
    const matches: Match[] = [];
    let wrong = 0;
    let seen = 0;
    const raysN = [0, 0, 0, 0];
    spots.forEach((s, i) => {
      const px = project(saved, k, W, H, s);
      if (!px) return;
      seen++;
      const rays: Ray[] = [];
      for (const cam of live) {
        const q = project(cam, k, W, H, world[i]!);
        if (!q) continue;
        // Some matches are plainly wrong (a similar-looking spot elsewhere).
        const bad = rand() < 0.15;
        const u = bad ? between(0, W) : q[0] + noise();
        const v = bad ? between(0, H) : q[1] + noise();
        rays.push({ origin: cam.pos, dir: pixelDir(cam, k, u, v) });
      }
      raysN[rays.length]!++;
      const x = triangulateRobust(rays);
      if (!x) return;
      const badPhoto = rand() < 0.15;
      if (badPhoto) wrong++;
      matches.push({
        world: x,
        dir: pixelDir(saved, k, badPhoto ? between(0, W) : px[0] + noise(), badPhoto ? between(0, H) : px[1] + noise()),
      });
    });
    expect(matches.length).toBeGreaterThan(25);
    expect(wrong).toBeGreaterThan(3);
    const sol = solveRoot(saved.pos, matches)!;
    expect(sol).not.toBeNull();
    const dYaw = Math.abs(Math.atan2(Math.sin(sol.yaw - truth.yaw), Math.cos(sol.yaw - truth.yaw)));
    const dPos = Math.hypot(sol.pos[0] - truth.pos[0], sol.pos[1] - truth.pos[1], sol.pos[2] - truth.pos[2]);
    expect(dYaw).toBeLessThan(0.025); // < 1.5°
    expect(dPos).toBeLessThan(0.05); // < 5 cm
  });

  it('gives no answer from matches that are all wrong', () => {
    const k = photoIntrinsics(W, H, 1.0);
    const saved: CamPose = { pos: [0.2, 1.4, -0.5], rot: quat(0.15, 0.1) };
    for (let trial = 0; trial < 5; trial++) {
      const matches: Match[] = [];
      for (let i = 0; i < 80; i++) {
        matches.push({
          world: [between(-3, 3), between(-1.5, 1.5), between(-3, 3)],
          dir: pixelDir(saved, k, between(0, W), between(0, H)),
        });
      }
      const sol = solveRoot(saved.pos, matches, { seed: trial + 1 });
      // The worker only trusts ≥ 10 spots that are ≥ 40 % of all.
      const trusted = !!sol && sol.inliers >= 10 && sol.inliers >= matches.length * 0.4;
      expect(trusted).toBe(false);
    }
  });
});

describe('poses between a scene and its island', async () => {
  const { localPoseToWorld, worldPoseToLocal, rotate } = await import('../src/room/relocMath');
  it('a print put into the island frame and back is the same print', () => {
    const scene = { pos: [3, 0.2, -7] as [number, number, number], yaw: 1.3 };
    const q = [0.1, 0.3, -0.05, 0.948];
    const n = Math.hypot(...q);
    const cam = { pos: [0.5, 1.4, 2] as [number, number, number], rot: q.map((v) => v / n) as [number, number, number, number] };
    const inIsland = localPoseToWorld(scene, cam);
    const back = worldPoseToLocal(scene, inIsland);
    back.pos.forEach((v, i) => expect(v).toBeCloseTo(cam.pos[i]!, 9));
    back.rot.forEach((v, i) => expect(v).toBeCloseTo(cam.rot[i]!, 9));
    // The camera still looks at the same spot of the scene.
    const fwdLocal = rotate(cam.rot, [0, 0, 1]);
    const fwdIsland = rotate(inIsland.rot, [0, 0, 1]);
    const c = Math.cos(scene.yaw);
    const s = Math.sin(scene.yaw);
    expect(fwdIsland[0]).toBeCloseTo(fwdLocal[0] * c + fwdLocal[2] * s, 9);
    expect(fwdIsland[2]).toBeCloseTo(-fwdLocal[0] * s + fwdLocal[2] * c, 9);
  });
});
