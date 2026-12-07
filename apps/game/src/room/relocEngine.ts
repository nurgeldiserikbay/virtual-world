/**
 * Finding the space from the saved room photos with OpenCV's ORB features
 * (the geometry is in relocMath.ts). Used by the worker; kept apart so it can
 * be tested with OpenCV in Node.
 */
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

/* eslint-disable @typescript-eslint/no-explicit-any */
type CV = any;

interface Photo {
  pose: CamPose;
  k: Intrinsics;
  /** Feature spots in pixels. */
  pts: Float32Array;
  desc: any;
  /** World rays from live frames towards each spot. */
  rays: Map<number, Ray[]>;
  lastSolve: number;
}

const DESC_BYTES = 32;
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
  private readonly orbLive: any;
  private readonly matcher: any;
  private frames = 0;

  constructor(
    private readonly cv: CV,
    sources: SourceIn[],
  ) {
    const orbPhoto = new cv.ORB(900);
    this.orbLive = new cv.ORB(700);
    this.matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
    this.photos = sources.map((src) => {
      if ('gray' in src) {
        const f = this.features(orbPhoto, src.gray, src.w, src.h);
        return { pose: src.pose, k: photoIntrinsics(src.w, src.h, src.fovY), pts: f.pts, desc: f.desc, rays: new Map(), lastSolve: -10 };
      }
      return { pose: src.pose, k: src.k, pts: src.pts, desc: this.descMat(src.desc), rays: new Map(), lastSolve: -10 };
    });
    orbPhoto.delete();
  }

  get featureCount(): number {
    return this.photos.reduce((s, p) => s + p.desc.rows, 0);
  }

  /** Features of source `i` (for turning a saved photo into a place print). */
  sourceFeatures(i: number): Features {
    const p = this.photos[i]!;
    return { pts: p.pts.slice(), desc: descBytes(p.desc) };
  }

  addFrame(m: LiveFrame): FrameResult {
    this.frames++;
    const live = this.features(this.orbLive, m.gray, m.w, m.h);
    try {
      if (live.desc.rows < 20) return { spots: 0, fix: null };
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
      return { spots, fix: trusted ? { ...sol, photo: bestPhoto, live: { pts: live.pts, desc: descBytes(live.desc) } } : null };
    } finally {
      live.desc.delete();
    }
  }

  dispose(): void {
    for (const p of this.photos) p.desc.delete();
    this.orbLive.delete();
    this.matcher.delete();
  }

  private descMat(bytes: Uint8Array): any {
    const cv = this.cv;
    const n = bytes.length / DESC_BYTES;
    const m = new cv.Mat(n, DESC_BYTES, cv.CV_8UC1);
    m.data.set(bytes);
    return m;
  }

  private grayMat(gray: Uint8Array, w: number, h: number): any {
    const cv = this.cv;
    const m = new cv.Mat(h, w, cv.CV_8UC1);
    m.data.set(gray);
    // Evens out light: the room may be lit differently than when the photos were taken.
    cv.equalizeHist(m, m);
    return m;
  }

  private features(orb: any, gray: Uint8Array, w: number, h: number): { pts: Float32Array; desc: any } {
    const cv = this.cv;
    const img = this.grayMat(gray, w, h);
    const kps = new cv.KeyPointVector();
    const desc = new cv.Mat();
    const none = new cv.Mat();
    try {
      orb.detectAndCompute(img, none, kps, desc);
      const pts = new Float32Array(kps.size() * 2);
      for (let i = 0; i < kps.size(); i++) {
        const p = kps.get(i).pt;
        pts[i * 2] = p.x;
        pts[i * 2 + 1] = p.y;
      }
      return { pts, desc };
    } finally {
      img.delete();
      kps.delete();
      none.delete();
    }
  }

  /** Pairs (photo spot → live spot) that pass the ratio test, one photo spot per live spot. */
  private match(photoDesc: any, liveDesc: any): [number, number][] {
    if (photoDesc.rows < 2 || liveDesc.rows < 2) return [];
    const mv = new this.cv.DMatchVectorVector();
    try {
      this.matcher.knnMatch(photoDesc, liveDesc, mv, 2);
      const best = new Map<number, { q: number; ok: boolean }>();
      for (let i = 0; i < mv.size(); i++) {
        const pair = mv.get(i);
        if (pair.size() < 2) continue;
        const a = pair.get(0);
        const b = pair.get(1);
        if (a.distance > 64 || a.distance > RATIO * b.distance) continue;
        const prev = best.get(a.trainIdx);
        // A live spot claimed by two photo spots: neither is trustworthy.
        if (prev) prev.ok = false;
        else best.set(a.trainIdx, { q: a.queryIdx, ok: true });
      }
      const out: [number, number][] = [];
      for (const [t, v] of best) if (v.ok) out.push([v.q, t]);
      return out;
    } finally {
      mv.delete();
    }
  }
}

/** ORB descriptors of a Mat as plain bytes (DESC_BYTES per spot). */
function descBytes(desc: any): Uint8Array {
  return desc.rows ? new Uint8Array(desc.data.slice(0, desc.rows * DESC_BYTES)) : new Uint8Array(0);
}
