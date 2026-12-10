import type { RoomPhoto } from '@vw/shared';
import type { CameraFrame } from '../modes/types';
import type { Features, FromWorker, PhotoIn, SourceIn, ToWorker } from './relocWorker';
import { worldPoseToLocal, type CamPose, type Intrinsics, type RootFix, type V3 } from './relocMath';
import type { PlacePrint } from './prints';
import { withoutMovers } from './movers';
// Hashed file under /assets/: the service worker keeps it until it changes.
import orbWasmUrl from './orb.wasm?url';
import { cameraJob, type CameraJob } from '../cameraJobs';

/** Picture width the matching works at: enough detail, light on a weak phone. */
const WIDTH = 640;
/** Never more often than this: the player is busy, the phone shouldn't stutter. */
const FRAME_MS = 700;
/** Give up after this long without a sure answer (GPS keeps the tree where it is). */
const GIVE_UP_MS = 4 * 60_000;


export interface PhotoFinderHost {
  grabFrame(maxWidth?: number, timeoutMs?: number): Promise<CameraFrame | null>;
  /** What to look for: saved photos and / or place prints, in the space's frame. */
  sources(): Promise<SourceIn[]>;
  /**
   * The space is found. `print` is what the camera saw at that moment, in the
   * space's frame: a fresh print of the place (another angle, another time of day).
   * `match` says which source (index into `sources()`) gave the fix and how well.
   * The print is made only when asked for (`print()`), with people, vehicles and
   * animals left out: that may download a small network, so only for a print
   * that will be kept.
   */
  found(fix: RootFix, print: () => Promise<PlacePrint>, match: FixMatch): void;
  /** Asked for with `exportSources`: the features of every source, in order. */
  sourceFeatures?(feats: Features[]): void;
}

/** How a fix was reached: the source it matched and how strongly. */
export interface FixMatch {
  source: number;
  /** The source of the answer before, which agreed with this one (may be the same). */
  agreed: number;
  inliers: number;
  /** Mean angle error of the inliers, radians. */
  err: number;
}

interface Sent {
  /** The picture itself (a new canvas per frame), to find people and cars in later. */
  canvas: HTMLCanvasElement;
  pose: CamPose;
  k: Intrinsics;
  w: number;
  h: number;
  light?: number;
}

/**
 * Finds the tree's spot again from the room photos, quietly, while the player
 * looks around: no marker, no taps. Two answers in a row that agree put the
 * space in place.
 */
export class PhotoFinder {
  private worker: Worker | null = null;
  private timer = 0;
  private busy = false;
  private lastSent = 0;
  private started = 0;
  private prev: (RootFix & { inliers: number; err: number; photo: number }) | null = null;
  private stopped = false;
  /** The frame the worker is looking at now. */
  private sent: Sent | null = null;

  constructor(
    private readonly host: PhotoFinderHost,
    /** `job`: which camera job this search is (the player's own tree, or a tree nearby). */
    private readonly opts: { exportSources?: boolean; job?: CameraJob } = {},
  ) {}

  async start(): Promise<void> {
    this.started = performance.now();
    let pics: SourceIn[];
    try {
      pics = await this.host.sources();
    } catch {
      return;
    }
    if (this.stopped || pics.length < 2) return;
    const w = new Worker(new URL('./relocWorker.ts', import.meta.url));
    this.worker = w;
    w.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    w.onerror = () => this.stop();
    const wasmUrl = new URL(orbWasmUrl, location.href).href;
    const msg: ToWorker = { type: 'init', wasmUrl, sources: pics, ...(this.opts.exportSources ? { exportSources: true } : {}) };
    // Sources are copied when features are wanted back; otherwise handed over.
    w.postMessage(msg, this.opts.exportSources ? [] : pics.map((p) => ('gray' in p ? p.gray.buffer : p.desc.buffer)));
    this.busy = true; // until the worker is ready
  }

  /** The search is over: found, given up or stopped. */
  get over(): boolean {
    return this.stopped;
  }

  /** Still looking (the worker is up and the search not over). */
  get running(): boolean {
    return !this.stopped && this.worker !== null;
  }

  stop(): void {
    this.stopped = true;
    window.clearInterval(this.timer);
    this.worker?.terminate();
    this.worker = null;
  }

  private onMessage(m: FromWorker): void {
    if (this.stopped) return;
    if (m.type === 'fail') {
      this.stop();
      return;
    }
    if (m.type === 'sources') {
      this.host.sourceFeatures?.(m.feats);
      return;
    }
    if (m.type === 'ready') {
      this.busy = false;
      this.timer = window.setInterval(() => void this.tick(), 150);
      return;
    }
    if (m.type === 'busy') {
      this.busy = false;
      return;
    }
    // A fix counts once the next one (with more of the room seen) agrees with it.
    const fix = { pos: m.pos, yaw: m.yaw, inliers: m.inliers, err: m.err, photo: m.photo };
    const prev = this.prev;
    const sent = this.sent;
    if (prev && sent && dist(prev.pos, fix.pos) < 0.06 && Math.abs(angle(prev.yaw - fix.yaw)) < 0.02) {
      this.stop();
      const root = { pos: fix.pos, yaw: fix.yaw };
      const raw: PlacePrint = {
        pose: worldPoseToLocal(root, sent.pose),
        k: sent.k,
        w: sent.w,
        h: sent.h,
        pts: m.live.pts,
        desc: m.live.desc,
        at: new Date().toISOString(),
        ...(sent.light !== undefined ? { light: sent.light } : {}),
      };
      this.host.found(root, () => withoutMovers(sent.canvas, raw), {
        // The weaker of the two agreeing answers speaks for both.
        source: fix.photo,
        agreed: prev.photo,
        inliers: Math.min(prev.inliers, fix.inliers),
        err: Math.max(prev.err, fix.err),
      });
      return;
    }
    this.prev = fix;
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.busy || !this.worker) return;
    const now = performance.now();
    if (now - this.started > GIVE_UP_MS) {
      this.stop();
      return;
    }
    if (now - this.lastSent < FRAME_MS) return;
    this.busy = true;
    this.lastSent = now;
    // Reading the frame and making it grey is the heavy part on the main thread:
    // done through the camera gate, skipped this turn when something else has it.
    const read = await cameraJob(this.opts.job ?? 'reloc', async () => {
      const frame = await this.host.grabFrame(WIDTH, 1200);
      if (!frame) return null;
      const { width, height } = frame.canvas;
      return { frame, gray: toGray(frame.canvas.getContext('2d')!.getImageData(0, 0, width, height)) };
    });
    if (!read || this.stopped || !this.worker) {
      this.busy = false;
      return;
    }
    const { frame } = read;
    const { width: w, height: h } = frame.canvas;
    const msg: ToWorker = {
      type: 'frame',
      gray: read.gray,
      w,
      h,
      pose: {
        pos: [frame.position.x, frame.position.y, frame.position.z],
        rot: [frame.rotation.x, frame.rotation.y, frame.rotation.z, frame.rotation.w],
      },
      k: { fx: frame.fx, fy: frame.fy, cx: frame.cx, cy: frame.cy },
    };
    this.sent = { canvas: frame.canvas, pose: msg.pose, k: msg.k, w, h, ...(frame.light !== undefined ? { light: frame.light } : {}) };
    this.worker.postMessage(msg, [msg.gray.buffer]);
  }
}

/** Saved room photos as pictures the worker can pick features from (`n`: which photo). */
export async function photosToSources(photos: RoomPhoto[], blob: (n: number) => Promise<Blob>): Promise<(PhotoIn & { n: number })[]> {
  return (await Promise.all(photos.map((p) => loadPhoto(p, blob)))).filter((p): p is PhotoIn & { n: number } => !!p);
}

/** Dark outside (winter evenings): prints seen at night are tried first. */
export function darkHour(d = new Date()): boolean {
  const h = d.getHours();
  return h < 8 || h >= 18;
}

async function loadPhoto(p: RoomPhoto, blob: (n: number) => Promise<Blob>): Promise<(PhotoIn & { n: number }) | null> {
  try {
    const bmp = await createImageBitmap(await blob(p.n));
    const s = Math.min(1, WIDTH / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return {
      gray: toGray(g.getImageData(0, 0, c.width, c.height)),
      w: c.width,
      h: c.height,
      pose: { pos: [p.pose.pos.x, p.pose.pos.y, p.pose.pos.z], rot: p.pose.rot },
      fovY: p.fovY,
      n: p.n,
    };
  } catch {
    return null;
  }
}

function toGray(img: ImageData): Uint8Array {
  const d = img.data;
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i]! * 77 + d[i + 1]! * 150 + d[i + 2]! * 29) >> 8;
  return out;
}

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
