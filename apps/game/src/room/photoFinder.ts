import type { RoomPhoto } from '@vw/shared';
import type { CameraFrame } from '../modes/types';
import type { FromWorker, PhotoIn, ToWorker } from './relocWorker';
import type { RootFix, V3 } from './relocMath';

/** Picture width the matching works at: enough detail, light on a weak phone. */
const WIDTH = 640;
/** Never more often than this: the player is busy, the phone shouldn't stutter. */
const FRAME_MS = 700;
/** Give up after this long without a sure answer (GPS keeps the tree where it is). */
const GIVE_UP_MS = 4 * 60_000;

export interface PhotoFinderHost {
  grabFrame(maxWidth?: number, timeoutMs?: number): Promise<CameraFrame | null>;
  /** The saved photo `n` as a picture. */
  photoBlob(n: number): Promise<Blob>;
  found(fix: RootFix): void;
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
  private prev: (RootFix & { inliers: number }) | null = null;
  private stopped = false;

  constructor(
    private readonly host: PhotoFinderHost,
    private readonly photos: RoomPhoto[],
  ) {}

  async start(): Promise<void> {
    this.started = performance.now();
    let pics: PhotoIn[];
    try {
      pics = (await Promise.all(this.photos.map((p) => this.loadPhoto(p)))).filter((p): p is PhotoIn => !!p);
    } catch {
      return;
    }
    if (this.stopped || pics.length < 2) return;
    const w = new Worker(new URL('./relocWorker.ts', import.meta.url));
    this.worker = w;
    w.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    w.onerror = () => this.stop();
    const cvUrl = new URL(`${import.meta.env.BASE_URL}cv/opencv.js`, location.href).href;
    const msg: ToWorker = { type: 'init', cvUrl, photos: pics };
    w.postMessage(
      msg,
      pics.map((p) => p.gray.buffer),
    );
    this.busy = true; // until the worker is ready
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
    const fix = { pos: m.pos, yaw: m.yaw, inliers: m.inliers };
    const prev = this.prev;
    if (prev && dist(prev.pos, fix.pos) < 0.06 && Math.abs(angle(prev.yaw - fix.yaw)) < 0.02) {
      this.stop();
      this.host.found({ pos: fix.pos, yaw: fix.yaw });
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
    const frame = await this.host.grabFrame(WIDTH, 1200);
    if (!frame || this.stopped || !this.worker) {
      this.busy = false;
      return;
    }
    const { width: w, height: h } = frame.canvas;
    const msg: ToWorker = {
      type: 'frame',
      gray: toGray(frame.canvas.getContext('2d')!.getImageData(0, 0, w, h)),
      w,
      h,
      pose: {
        pos: [frame.position.x, frame.position.y, frame.position.z],
        rot: [frame.rotation.x, frame.rotation.y, frame.rotation.z, frame.rotation.w],
      },
      k: { fx: frame.fx, fy: frame.fy, cx: frame.cx, cy: frame.cy },
    };
    this.worker.postMessage(msg, [msg.gray.buffer]);
  }

  private async loadPhoto(p: RoomPhoto): Promise<PhotoIn | null> {
    try {
      const bmp = await createImageBitmap(await this.host.photoBlob(p.n));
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
      };
    } catch {
      return null;
    }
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
