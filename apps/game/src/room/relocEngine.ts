/**
 * Finding the space from the saved room photos and place prints by ORB
 * features (our own WebAssembly, orbKit.ts; the geometry is in relocMath.ts).
 * Used by the worker; kept apart so it can be tested in Node.
 */
import type { OrbKit } from './orbKit';
import { photoIntrinsics, pixelDir, solveRoot, triangulateRobust, type CamPose, type Intrinsics, type Match, type Ray, type RootSolution } from './relocMath';

/** A saved room photo: its features are picked out here. */
export interface PhotoIn {
  gray: Uint8Array;
  w: number;
  h: number;
  /** Camera pose in the space's frame. */
  pose: CamPose;
  fovY: number;
}

/** A place print: the features came ready (see prints.ts). */
export interface PrintIn {
  pts: Float32Array;
  desc: Uint8Array;
  pose: CamPose;
  k: Intrinsics;
}

export type SourceIn = PhotoIn | PrintIn;

/** Features of one source or live frame, ready to be stored as a place print. */
export interface Features {
  pts: Float32Array;
  desc: Uint8Array;
}

export interface LiveFrame {
  gray: Uint8Array;
  w: number;
  h: number;
  /** Camera pose in the AR world. */
  pose: CamPose;
  k: Intrinsics;
}

export interface FrameResult {
  /** Spots of the room seen from at least two places so far. */
  spots: number;
  fix: (RootSolution & { photo: number; live: Features }) | null;
}

interface Photo {
  pose: CamPose;
  k: Intrinsics;
  /** Feature spots in pixels. */
  pts: Float32Array;
  /** ORB descriptors, DESC_BYTES per spot. */
  desc: Uint8Array;
  /** World rays from live frames towards each spot. */
  rays: Map<number, Ray[]>;
  lastSolve: number;
}

const DESC_BYTES = 32;
/** Corners taken from a saved photo, and from each live frame. */
const PHOTO_FEATURES = 900;
const LIVE_FEATURES = 700;
const MAX_RAYS = 8;
const RATIO = 0.8;
export const MIN_SPOTS = 10;
/**
 * Rays towards one spot must differ by this much (radians) to say how far it
 * is: from a step or two apart the depth is too rough and pulls the answer off.
 */
const PARALLAX = 0.07;

export class RelocEngine {
  private readonly photos: Photo[];
  private frames = 0;

  constructor(
    private readonly kit: OrbKit,
    sources: SourceIn[],
  ) {
    this.photos = sources.map((src) => {
      if ('gray' in src) {
        const f = kit.detect(src.gray, src.w, src.h, PHOTO_FEATURES);
        return { pose: src.pose, k: photoIntrinsics(src.w, src.h, src.fovY), pts: f.pts, desc: f.desc, rays: new Map(), lastSolve: -10 };
      }
      return { pose: src.pose, k: src.k, pts: src.pts, desc: src.desc, rays: new Map(), lastSolve: -10 };
    });
  }

  get featureCount(): number {
    return this.photos.reduce((s, p) => s + p.desc.length / DESC_BYTES, 0);
  }

  /** Features of source `i` (for turning a saved photo into a place print). */
  sourceFeatures(i: number): Features {
    const p = this.photos[i]!;
    return { pts: p.pts.slice(), desc: p.desc.slice() };
  }

  addFrame(m: LiveFrame): FrameResult {
    this.frames++;
    const live = this.kit.detect(m.gray, m.w, m.h, LIVE_FEATURES);
    if (live.desc.length / DESC_BYTES < 20) return { spots: 0, fix: null };
    let spots = 0;
    let bestPhoto = -1;
    let bestCount = 0;
    this.photos.forEach((p, pi) => {
      for (const [q, t] of this.match(p.desc, live.desc)) {
        const list = p.rays.get(q) ?? [];
        // Frames from (almost) the same spot add nothing: keep the ray only if the phone moved.
        const last = list[list.length - 1];
        if (last && Math.hypot(last.origin[0] - m.pose.pos[0], last.origin[1] - m.pose.pos[1], last.origin[2] - m.pose.pos[2]) < 0.03) continue;
        list.push({ origin: m.pose.pos, dir: pixelDir(m.pose, m.k, live.pts[t * 2]!, live.pts[t * 2 + 1]!) });
        if (list.length > MAX_RAYS) list.shift();
        p.rays.set(q, list);
      }
      let n = 0;
      for (const r of p.rays.values()) if (r.length >= 2) n++;
      spots += n;
      if (n > bestCount && this.frames - p.lastSolve >= 2) {
        bestCount = n;
        bestPhoto = pi;
      }
    });
    if (bestPhoto < 0 || bestCount < MIN_SPOTS) return { spots, fix: null };
    const p = this.photos[bestPhoto]!;
    p.lastSolve = this.frames;
    const matches: Match[] = [];
    for (const [q, rays] of p.rays) {
      if (rays.length < 2) continue;
      const x = triangulateRobust(rays, PARALLAX);
      if (!x) continue;
      matches.push({ world: x, dir: pixelDir(p.pose, p.k, p.pts[q * 2]!, p.pts[q * 2 + 1]!) });
    }
    if (matches.length < MIN_SPOTS) return { spots, fix: null };
    // Plenty is plenty: a weak phone shouldn't spend long on one answer.
    while (matches.length > 300) matches.splice(Math.floor(Math.random() * matches.length), 1);
    const sol = solveRoot(p.pose.pos, matches, { seed: this.frames });
    const trusted = sol && sol.inliers >= MIN_SPOTS && sol.inliers >= matches.length * 0.4;
    return { spots, fix: trusted ? { ...sol, photo: bestPhoto, live } : null };
  }

  /** Nothing to free: kept so callers need not know. */
  dispose(): void {}

  /** Pairs (photo spot → live spot) that pass the ratio test, one photo spot per live spot. */
  private match(photoDesc: Uint8Array, liveDesc: Uint8Array): [number, number][] {
    if (photoDesc.length < 2 * DESC_BYTES || liveDesc.length < 2 * DESC_BYTES) return [];
    const r = this.kit.knn(photoDesc, liveDesc);
    const best = new Map<number, { q: number; ok: boolean }>();
    for (let q = 0; q < r.idx.length; q++) {
      const t = r.idx[q]!;
      const d1 = r.d1[q]!;
      if (t < 0 || d1 > 64 || d1 > RATIO * r.d2[q]!) continue;
      const prev = best.get(t);
      // A live spot claimed by two photo spots: neither is trustworthy.
      if (prev) prev.ok = false;
      else best.set(t, { q, ok: true });
    }
    const out: [number, number][] = [];
    for (const [t, v] of best) if (v.ok) out.push([v.q, t]);
    return out;
  }
}
