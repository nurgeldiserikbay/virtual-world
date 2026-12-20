/**
 * How an AR session actually went on this phone: smoothness, how long things
 * took, how well places were found. One summary per session goes out as the
 * telemetry event `ar_metrics` (no pictures, no positions - only numbers), so
 * every change can be compared on real phones before and after.
 *
 * With `?metrics=1` in the address (remembered on this phone; `?metrics=0`
 * turns it off) the numbers are also shown live in a corner of the screen.
 */
import { track } from './telemetry';

/** A frame longer than this is a visible stutter. */
export const JANK_MS = 50;
/** Frame times kept for percentiles: the last ~minute at 30 fps. */
const WINDOW = 2000;

/** Percentile `p` (0..1) of the numbers, or 0 for none. */
export function percentile(xs: readonly number[], p: number): number {
  if (!xs.length) return 0;
  const a = xs.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))]!;
}

const avg = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const r1 = (n: number): number => Math.round(n * 10) / 10;

/** Between two camera pictures nobody moves this far. */
const LEAP_M = 0.35;

export class SessionMetrics {
  readonly kind: string;
  private readonly t0: number;
  private frames: number[] = [];
  private frameCount = 0;
  private frameMsTotal = 0;
  private jank = 0;
  private memMax = 0;
  /** From asking for AR to the first frame. */
  startMs: number | null = null;
  /** From the first frame to a measured floor; and whether one was ever measured. */
  floorMs: number | null = null;
  /** The own scene found by its photos or QR marker: how long after the first frame, and how. */
  findMs: number | null = null;
  findVia: string | null = null;
  /** Glides of the whole scene to a found spot: how many, and how far in all. */
  glides = 0;
  glideM = 0;
  /** Other islands looked for in the camera, found, and how long a find took. */
  searches = 0;
  found = 0;
  private searchMs: number[] = [];
  /** Scenes placed exactly through their island (no search of their own). */
  viaIsland = 0;
  /** Prints shared, spots left out of them as people or cars, and how long that took. */
  printsShared = 0;
  moversRemoved = 0;
  private segMs: number[] = [];
  segUnavailable = 0;
  /** Cell answers: how long they took, and how many failed. */
  private cellMs: number[] = [];
  cellFails = 0;
  /** Links between scenes sent. */
  links = 0;
  /** In-page tracking (ar-map): poses received, how old each was on arrival, the tracker's own time per frame. */
  private poses = 0;
  private firstPoseAt: number | null = null;
  private lastPoseAt = 0;
  private latencyMs: number[] = [];
  private workerMs: number[] = [];
  /** Times no frames came at all. */
  stalls = 0;
  /** Tracking lost after it had worked: how often, how long in all, how long until it came back. */
  losses = 0;
  private lostAt: number | null = null;
  private lostTotalMs = 0;
  private backMs: number[] = [];
  private drawMs: number[] = [];
  private nudgedM = 0;
  private wallsFound = 0;
  private wallsMarked = 0;
  private at: [number, number, number] | null = null;
  private leaps = 0;
  private firstFrameAt: number | null = null;

  constructor(kind: string, now = performance.now()) {
    this.kind = kind;
    this.t0 = now;
  }

  /** The game's own work for one picture; the rest of the frame is the camera, the tracker and the GPU. */
  drawn(ms: number): void {
    if (this.drawMs.length < 4000) this.drawMs.push(ms);
  }

  frame(ms: number, now = performance.now()): void {
    if (this.firstFrameAt === null) {
      this.firstFrameAt = now;
      this.startMs ??= now - this.t0;
    }
    if (!(ms > 0 && ms < 5000)) return;
    this.frameCount++;
    this.frameMsTotal += ms;
    if (ms > JANK_MS) this.jank++;
    this.frames.push(ms);
    if (this.frames.length > WINDOW) this.frames.splice(0, this.frames.length - WINDOW);
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    if (mem && mem > this.memMax) this.memMax = mem;
  }

  /** Time since the first frame (or since the start, before it). */
  sinceStart(now = performance.now()): number {
    return now - (this.firstFrameAt ?? this.t0);
  }

  floorMeasured(now = performance.now()): void {
    this.floorMs ??= this.sinceStart(now);
  }

  ownFound(via: string, now = performance.now()): void {
    if (this.findMs !== null) return;
    this.findMs = this.sinceStart(now);
    this.findVia = via;
  }

  pose(latencyMs: number, workerMs: number, now = performance.now()): void {
    this.poses++;
    this.firstPoseAt ??= now;
    this.lastPoseAt = now;
    for (const [xs, v] of [[this.latencyMs, latencyMs], [this.workerMs, workerMs]] as const) {
      if (!(v >= 0 && v < 10_000)) continue;
      xs.push(v);
      if (xs.length > WINDOW) xs.splice(0, xs.length - WINDOW);
    }
  }

  /** Walls known in the in-page tracking: found by themselves, marked by the player. */
  walls(found: number, marked: number): void {
    this.wallsFound = Math.max(this.wallsFound, found);
    this.wallsMarked = marked;
  }

  /** How far the player had to move the wall by hand: what the marking is off by. */
  wallNudged(by: number): void {
    this.nudgedM += by;
  }

  wallCounts(): { walls: number; marked: number } {
    return { walls: this.wallsFound, marked: this.wallsMarked };
  }

  /** Where the tracker says the phone is. A leap between two pictures means the tracker changed its mind, and everything placed seems to jump. */
  cameraAt(x: number, y: number, z: number): void {
    const p = this.at;
    if (p && Math.hypot(x - p[0], y - p[1], z - p[2]) > LEAP_M) this.leaps++;
    this.at = [x, y, z];
  }

  stall(): void {
    this.stalls++;
  }

  /** The state of world tracking, every frame. */
  trackingState(state: 'initializing' | 'tracking' | 'limited' | 'lost', now = performance.now()): void {
    if (state === 'lost') {
      if (this.lostAt !== null) return;
      this.lostAt = now;
      this.losses++;
    } else if (this.lostAt !== null) {
      this.backMs.push(now - this.lostAt);
      this.lostTotalMs += now - this.lostAt;
      this.lostAt = null;
    }
  }

  glide(distanceM: number): void {
    this.glides++;
    this.glideM += distanceM;
  }

  searchEnded(foundIt: boolean, ms: number): void {
    this.searches++;
    if (foundIt) {
      this.found++;
      this.searchMs.push(ms);
    }
  }

  segmented(removed: number, ms: number): void {
    this.moversRemoved += removed;
    this.segMs.push(ms);
  }

  cell(ms: number, ok: boolean): void {
    if (ok) this.cellMs.push(ms);
    else this.cellFails++;
  }

  /** The session in flat numbers, as telemetry carries them. */
  summary(now = performance.now()): Record<string, string | number | boolean | null> {
    const durS = (now - this.t0) / 1000;
    return {
      kind: this.kind,
      dur_s: Math.round(durS),
      fps: this.frameMsTotal ? r1((1000 * this.frameCount) / this.frameMsTotal) : 0,
      ft_p50: r1(percentile(this.frames, 0.5)),
      ft_p95: r1(percentile(this.frames, 0.95)),
      jank: this.jank,
      jank_per_min: durS > 0 ? r1((this.jank * 60) / durS) : 0,
      mem_mb: this.memMax ? Math.round(this.memMax / 1048576) : null,
      start_ms: this.startMs === null ? null : Math.round(this.startMs),
      floor_ms: this.floorMs === null ? null : Math.round(this.floorMs),
      find_ms: this.findMs === null ? null : Math.round(this.findMs),
      find_via: this.findVia,
      glides: this.glides,
      glide_m: r1(this.glideM),
      searches: this.searches,
      found: this.found,
      search_ms: Math.round(avg(this.searchMs)),
      via_island: this.viaIsland,
      prints: this.printsShared,
      movers: this.moversRemoved,
      seg_ms: Math.round(avg(this.segMs)),
      seg_off: this.segUnavailable,
      cell_ms: Math.round(avg(this.cellMs)),
      cell_fail: this.cellFails,
      links: this.links,
      trk_fps: this.poses > 1 && this.lastPoseAt > this.firstPoseAt! ? r1((1000 * (this.poses - 1)) / (this.lastPoseAt - this.firstPoseAt!)) : null,
      trk_ms_p50: this.poses ? r1(percentile(this.workerMs, 0.5)) : null,
      trk_ms_p95: this.poses ? r1(percentile(this.workerMs, 0.95)) : null,
      lat_p50: this.poses ? Math.round(percentile(this.latencyMs, 0.5)) : null,
      lat_p95: this.poses ? Math.round(percentile(this.latencyMs, 0.95)) : null,
      stalls: this.stalls,
      leaps: this.leaps,
      wall_fix_cm: Math.round(this.nudgedM * 100),
      draw_p50: r1(percentile(this.drawMs, 0.5)),
      draw_p95: r1(percentile(this.drawMs, 0.95)),
      walls: this.wallsFound,
      walls_marked: this.wallsMarked,
      losses: this.losses,
      lost_s: r1((this.lostTotalMs + (this.lostAt === null ? 0 : now - this.lostAt)) / 1000),
      back_ms: this.backMs.length ? Math.round(avg(this.backMs)) : null,
    };
  }
}

/** The session being measured now, or null outside AR. */
export let metrics: SessionMetrics | null = null;
/** A report is also sent this long into a session: phones often drop the one sent on closing. */
const EARLY_REPORT_MS = 45_000;
let early = 0;

export function startMetrics(kind: string): SessionMetrics {
  const m = new SessionMetrics(kind);
  metrics = m;
  window.clearTimeout(early);
  early = window.setTimeout(() => metrics === m && track('ar_metrics', { ...m.summary(), early: true }), EARLY_REPORT_MS);
  overlay.start();
  return metrics;
}

/** Stops measuring without sending (the session never started). */
export function dropMetrics(): void {
  metrics = null;
  overlay.stop();
}

/** Sends the summary and stops measuring. Sessions under 5 s say nothing useful. */
export function endMetrics(): void {
  const m = metrics;
  metrics = null;
  overlay.stop();
  if (!m) return;
  const s = m.summary();
  if ((s.dur_s as number) >= 5) track('ar_metrics', s);
}

/** The page is being hidden or closed in the middle of a session: most players leave this way. */
if (typeof window !== 'undefined') window.addEventListener(
  'visibilitychange',
  () => {
    if (!document.hidden || !metrics) return;
    const s = metrics.summary();
    if ((s.dur_s as number) >= 5) track('ar_metrics', { ...s, hidden: true });
  },
  // Before telemetry's own listener on the document, which sends the queue.
  true,
);

/** Live numbers in a corner, for testing on a phone (`?metrics=1`). */
const overlay = {
  el: null as HTMLElement | null,
  timer: 0,
  on(): boolean {
    try {
      const q = new URLSearchParams(location.search).get('metrics');
      if (q === '1') localStorage.setItem('vw-metrics', '1');
      if (q === '0') localStorage.removeItem('vw-metrics');
      return localStorage.getItem('vw-metrics') === '1';
    } catch {
      return false;
    }
  },
  start(): void {
    if (!this.on()) return;
    this.el ??= Object.assign(document.createElement('pre'), { className: 'metrics-overlay' });
    document.body.appendChild(this.el);
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      if (!metrics || !this.el) return;
      const s = metrics.summary();
      this.el.textContent =
        `${s.fps} fps · p95 ${s.ft_p95} ms · рывков ${s.jank}\n` +
        `старт ${s.start_ms ?? '…'} · пол ${s.floor_ms ?? '…'} · своё ${s.find_ms ?? '…'}${s.find_via ? ` (${s.find_via})` : ''}\n` +
        `поиск ${s.found}/${s.searches} за ${s.search_ms} мс · островом ${s.via_island}\n` +
        `сдвиги ${s.glides} (${s.glide_m} м) · отпеч. ${s.prints} · люди −${s.movers}` +
        (s.mem_mb ? ` · ${s.mem_mb} МБ` : '') +
        `\nпотери ${s.losses} (${s.lost_s} с)` +
        (s.trk_fps === null ? '' : ` · трекинг ${s.trk_fps} fps, ${s.trk_ms_p95} мс · задержка ${s.lat_p50}/${s.lat_p95} мс`);
    }, 500);
  },
  stop(): void {
    window.clearInterval(this.timer);
    this.el?.remove();
  },
};
