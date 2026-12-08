/**
 * Plain math for finding the tree again from saved room photos. No Babylon
 * here: it runs in a worker. Conventions are Babylon's: y up, a camera looks
 * along its +z, pixels go right (u) and down (v), and a turn about y by `yaw`
 * takes +z to (sin yaw, 0, cos yaw) — like `rootFromTwoPoints`.
 *
 * The idea: the saved photos know where they were taken from in the space's
 * own frame. While the player looks around, live frames (whose poses the AR
 * session knows, in metres) see the same spots of the room as a saved photo.
 * Two live sightings of one spot fix where it is in the world; enough such
 * spots, seen from the saved photo, fix where that photo was taken from in
 * the world — and so where the space's frame (the tree) is.
 */

export type V3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface Intrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
}

export interface CamPose {
  pos: V3;
  rot: Quat;
}

/** Where the space's frame sits in the world: world = turnY(yaw)·local + pos. */
export interface RootFix {
  pos: V3;
  yaw: number;
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: V3): V3 => scale(a, 1 / (norm(a) || 1));

/** q·v·q⁻¹ (Babylon's `rotateByQuaternion`). */
export function rotate(q: Quat, v: V3): V3 {
  const [x, y, z, w] = q;
  // t = 2·(q.xyz × v); v' = v + w·t + q.xyz × t
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

export function turnY(yaw: number, v: V3): V3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** Direction through a pixel, in the frame the pose is given in. */
export function pixelDir(pose: CamPose, k: Intrinsics, u: number, v: number): V3 {
  return unit(rotate(pose.rot, [(u - k.cx) / k.fx, -(v - k.cy) / k.fy, 1]));
}

/** Pinhole intrinsics of a saved photo: square pixels, centred. */
export function photoIntrinsics(w: number, h: number, fovY: number): Intrinsics {
  const f = h / 2 / Math.tan(fovY / 2);
  return { fx: f, fy: f, cx: w / 2, cy: h / 2 };
}

export function angleBetween(a: V3, b: V3): number {
  return Math.atan2(norm(cross(a, b)), dot(a, b));
}

/** Solves a 3×3 system; null when it is (nearly) singular. */
export function solve3(m: number[], b: V3): V3 | null {
  const [a, bb, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + bb * B + c * C;
  const scaleM = Math.max(...m.map(Math.abs), 1e-12);
  if (Math.abs(det) < 1e-9 * scaleM ** 3) return null;
  const inv = [A, -(bb * i - c * h), bb * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - bb * g), a * e - bb * d];
  return [
    (inv[0]! * b[0] + inv[1]! * b[1] + inv[2]! * b[2]) / det,
    (inv[3]! * b[0] + inv[4]! * b[1] + inv[5]! * b[2]) / det,
    (inv[6]! * b[0] + inv[7]! * b[1] + inv[8]! * b[2]) / det,
  ];
}

export interface Ray {
  origin: V3;
  dir: V3;
}

/**
 * The point closest to all rays (least squares), or null when the rays are
 * too close to parallel to say where they meet, or it lies behind a camera,
 * or one ray misses it by more than `maxErr` radians.
 */
export function triangulate(rays: Ray[], minParallax = 0.05, maxErr = 0.03, maxDist = 10): V3 | null {
  if (rays.length < 2) return null;
  let wide = 0;
  for (let i = 0; i < rays.length; i++) for (let j = i + 1; j < rays.length; j++) wide = Math.max(wide, angleBetween(rays[i]!.dir, rays[j]!.dir));
  if (wide < minParallax) return null;
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b: V3 = [0, 0, 0];
  for (const r of rays) {
    const d = r.dir;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const p = (i === j ? 1 : 0) - d[i]! * d[j]!;
        m[i * 3 + j] = m[i * 3 + j]! + p;
        b[i] = b[i]! + p * r.origin[j]!;
      }
    }
  }
  const x = solve3(m, b);
  if (!x) return null;
  for (const r of rays) {
    const to = sub(x, r.origin);
    const dist = norm(to);
    if (dot(to, r.dir) <= 0 || dist > maxDist || dist < 0.2) return null;
    if (angleBetween(to, r.dir) > maxErr) return null;
  }
  return x;
}

/** Where one spot is, from its live rays; a stray ray (a wrong match) is left out. */
export function triangulateRobust(rays: Ray[], minParallax = 0.05): V3 | null {
  const all = triangulate(rays, minParallax);
  if (all) return all;
  if (rays.length < 3) return null;
  let best: { x: V3; n: number } | null = null;
  for (let i = 0; i < rays.length; i++) {
    for (let j = i + 1; j < rays.length; j++) {
      const x = triangulate([rays[i]!, rays[j]!], minParallax);
      if (!x) continue;
      const agree = rays.filter((r) => triangulate([rays[i]!, rays[j]!, r], minParallax) !== null);
      if (!best || agree.length > best.n) best = { x: triangulate(agree, minParallax) ?? x, n: agree.length };
    }
  }
  return best && best.n >= 3 ? best.x : null;
}

/** One spot of the room: where it is in the world, and the saved photo's ray towards it (space's frame). */
export interface Match {
  world: V3;
  /** Ray direction from the saved photo's camera, in the space's frame. */
  dir: V3;
}

export interface RootSolution extends RootFix {
  inliers: number;
  /** Mean angle error of the inliers, radians. */
  err: number;
}

/**
 * Where the space's frame is, from spots seen by one saved photo (taken from
 * `camLocal` in the space's frame). The space only turns about the vertical
 * (the AR world and the saved frame both have y up), so the unknowns are the
 * turn and the position: for a given turn the position comes from a small
 * linear least-squares problem. Turns are tried on a grid, positions from
 * random pairs of spots (RANSAC), then the best is refined.
 */
export function solveRoot(camLocal: V3, matches: Match[], opts: { inlierAngle?: number; seed?: number; pairs?: number } = {}): RootSolution | null {
  const n = matches.length;
  if (n < 6) return null;
  const tol = opts.inlierAngle ?? 0.03;
  let seed = opts.seed ?? 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pairs: [number, number][] = [];
  const nPairs = Math.min(opts.pairs ?? 40, (n * (n - 1)) / 2);
  while (pairs.length < nPairs) {
    const a = Math.floor(rand() * n);
    const b = Math.floor(rand() * n);
    if (a !== b) pairs.push([a, b]);
  }

  // For a turn ψ: Y = turnY(-ψ, X) and P = turnY(-ψ, pos); the spot seen from
  // the camera is Y − P − C, which must lie along d: (Y − P − C) × d = 0,
  // i.e. [d]× P = (Y − C) × d … written as normal equations below.
  const fitPos = (yaw: number, idx: number[], w?: number[]): V3 | null => {
    const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const b: V3 = [0, 0, 0];
    for (let k = 0; k < idx.length; k++) {
      const s = matches[idx[k]!]!;
      const Y = turnY(-yaw, s.world);
      const d = s.dir;
      const wk = w ? w[k]! : 1;
      // Projector onto the plane across d: (I − ddᵀ)(Y − C − P) = 0.
      const r = sub(Y, camLocal);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const p = ((i === j ? 1 : 0) - d[i]! * d[j]!) * wk;
          m[i * 3 + j] = m[i * 3 + j]! + p;
          b[i] = b[i]! + p * r[j]!;
        }
      }
    }
    const P = solve3(m, b);
    return P ? turnY(yaw, P) : null;
  };
  const errOf = (yaw: number, pos: V3, s: Match): number => {
    const local = turnY(-yaw, sub(s.world, pos));
    const to = sub(local, camLocal);
    if (dot(to, s.dir) <= 0) return Math.PI;
    return angleBetween(to, s.dir);
  };
  // Truncated squared angle error: wrong matches cost the same whatever they say.
  const score = (yaw: number, pos: V3) => {
    let inl = 0;
    let sum = 0;
    let cost = 0;
    for (const s of matches) {
      const e = errOf(yaw, pos, s);
      if (e < tol) {
        inl++;
        sum += e;
        cost += e * e;
      } else cost += tol * tol;
    }
    return { inl, err: inl ? sum / inl : Math.PI, cost };
  };
  const better = (s: { cost: number }, than: { cost: number } | null) => !than || s.cost < than.cost;

  let best: (RootSolution & { cost: number }) | null = null;
  const STEPS = 180;
  for (let k = 0; k < STEPS; k++) {
    const yaw = -Math.PI + (k * 2 * Math.PI) / STEPS;
    for (const [a, b] of pairs) {
      const pos = fitPos(yaw, [a, b]);
      if (!pos) continue;
      const s = score(yaw, pos);
      if (better(s, best)) best = { pos, yaw, inliers: s.inl, err: s.err, cost: s.cost };
    }
  }
  if (!best || best.inliers < 6) return null;

  // Refine: finer turns around the best, position from all inliers, a few rounds.
  let cur: RootSolution & { cost: number } = best;
  for (let round = 0; round < 3; round++) {
    const span = round === 0 ? 0.05 : round === 1 ? 0.01 : 0.002;
    const step = span / 10;
    const base = cur;
    const inl = matches.map((s, i) => (errOf(base.yaw, base.pos, s) < tol * 1.5 ? i : -1)).filter((i) => i >= 0);
    // Perpendicular misses grow with distance from the photo: weight by
    // 1/distance² so every spot counts by its angle.
    const w = inl.map((i) => {
      const dist = norm(sub(turnY(-base.yaw, sub(matches[i]!.world, base.pos)), camLocal));
      return 1 / Math.max(0.25, dist * dist);
    });
    for (let yaw = base.yaw - span; yaw <= base.yaw + span + 1e-9; yaw += step) {
      const pos = fitPos(yaw, inl, w);
      if (!pos) continue;
      const s = score(yaw, pos);
      if (better(s, cur)) cur = { pos, yaw, inliers: s.inl, err: s.err, cost: s.cost };
    }
  }
  return { pos: cur.pos, yaw: normAngle(cur.yaw), inliers: cur.inliers, err: cur.err };
}

export function normAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** a·b: first b, then a (Babylon's `a.multiply(b)` order is the other way round). */
export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

/** A camera pose in the world turned into the space's frame, once the space is found there. */
/** Inverse of {@link worldPoseToLocal}: a pose in the root's frame, put into the frame the root stands in. */
export function localPoseToWorld(fix: RootFix, pose: CamPose): CamPose {
  const h = fix.yaw / 2;
  return { pos: add(turnY(fix.yaw, pose.pos), fix.pos), rot: quatMul([0, Math.sin(h), 0, Math.cos(h)], pose.rot) };
}

export function worldPoseToLocal(fix: RootFix, pose: CamPose): CamPose {
  const h = -fix.yaw / 2;
  return { pos: turnY(-fix.yaw, sub(pose.pos, fix.pos)), rot: quatMul([0, Math.sin(h), 0, Math.cos(h)], pose.rot) };
}
