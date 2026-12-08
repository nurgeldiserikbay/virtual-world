import { t } from '../i18n';
import { averageHeadings, averageSamples, normalizeDeg, type GeoSample } from '@vw/shared';

/**
 * iOS asks for motion/orientation permission and only from a user gesture
 * (a button tap). Call this from the click handler that starts a mode.
 */
export async function requestOrientationPermission(): Promise<boolean> {
  const DOE = (globalThis as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (DOE?.requestPermission) {
    try {
      return (await DOE.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }
  return typeof DeviceOrientationEvent !== 'undefined';
}

/**
 * Compass heading of the direction the back camera points, degrees clockwise
 * from north. Formula from the W3C DeviceOrientation spec examples.
 */
export function headingFromEuler(alpha: number, beta: number, gamma: number): number {
  const d = Math.PI / 180;
  const x = beta * d;
  const y = gamma * d;
  const z = alpha * d;
  const cX = Math.cos(x);
  const cY = Math.cos(y);
  const cZ = Math.cos(z);
  const sX = Math.sin(x);
  const sY = Math.sin(y);
  const sZ = Math.sin(z);
  const vx = -cZ * sY - sZ * sX * cY;
  const vy = -sZ * sY + cZ * sX * cY;
  let h = Math.atan(vx / vy);
  if (vy < 0) h += Math.PI;
  else if (vx < 0) h += 2 * Math.PI;
  return normalizeDeg((h * 180) / Math.PI);
}

/** Readings older than this mean the compass went quiet: no heading rather than a stale one. */
const COMPASS_STALE_MS = 3000;
/** A steady phone: average this long to calm the needle. */
const COMPASS_STEADY_MS = 1500;
/** A turning phone: only this recent, or the heading trails behind the turn. */
const COMPASS_TURNING_MS = 300;
/** Readings spread wider than this (degrees) over the steady window mean the phone is turning. */
const COMPASS_TURN_DEG = 12;

/**
 * Heading from recent compass readings at time `now`: null when the compass
 * has been quiet for 3 s. Steady: a calm 1.5 s average. Turning: only the
 * last 0.3 s, so the heading keeps up with the turn.
 */
export function headingFrom(recent: readonly { t: number; h: number }[], now: number): number | null {
  const last = recent[recent.length - 1];
  if (!last || now - last.t > COMPASS_STALE_MS) return null;
  // Windows end at the newest reading: a still phone may send few readings.
  const steady = recent.filter((r) => last.t - r.t <= COMPASS_STEADY_MS).map((r) => r.h);
  const mean = averageHeadings(steady);
  if (mean === null) return null;
  const spread = Math.max(...steady.map((h) => Math.abs(((h - mean + 540) % 360) - 180)));
  if (spread <= COMPASS_TURN_DEG) return mean;
  return averageHeadings(recent.filter((r) => last.t - r.t <= COMPASS_TURNING_MS).map((r) => r.h)) ?? last.h;
}

/**
 * Keeps the latest compass heading. Uses the absolute event where available.
 *
 * Magnetic declination is not corrected on purpose: an anchor's heading was
 * saved with a compass too, at the same spot, so the same offset is in both
 * and cancels out. Screen rotation doesn't matter either: the heading is of
 * the back camera's direction, worked out from the full device orientation.
 */
export class Compass {
  private recent: { t: number; h: number }[] = [];
  private stop: (() => void) | null = null;

  start(): void {
    if (this.stop) return;
    const onAbs = (e: DeviceOrientationEvent): void => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      this.push(headingFromEuler(e.alpha, e.beta, e.gamma));
    };
    const onRel = (e: DeviceOrientationEvent): void => {
      const ios = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof ios === 'number' && !Number.isNaN(ios)) {
        this.push(ios);
      } else if (e.absolute && e.alpha !== null && e.beta !== null && e.gamma !== null) {
        this.push(headingFromEuler(e.alpha, e.beta, e.gamma));
      }
    };
    window.addEventListener('deviceorientationabsolute', onAbs as EventListener, true);
    window.addEventListener('deviceorientation', onRel, true);
    this.stop = () => {
      window.removeEventListener('deviceorientationabsolute', onAbs as EventListener, true);
      window.removeEventListener('deviceorientation', onRel, true);
    };
  }

  dispose(): void {
    this.stop?.();
    this.stop = null;
  }

  private push(h: number): void {
    const t = performance.now();
    this.recent.push({ t, h });
    this.recent = this.recent.filter((r) => t - r.t <= COMPASS_STEADY_MS);
    // (Older readings are dropped as new ones come; a quiet compass keeps its last ones.)
  }

  /** Heading now (see {@link headingFrom}), or null when there is no fresh compass reading. */
  heading(): number | null {
    return headingFrom(this.recent, performance.now());
  }
}

export interface GpsFix extends GeoSample {
  at: number;
}

/** A fix from the Geolocation API, stamped with when it was measured (not when it arrived). */
export function fixOf(pos: GeolocationPosition, nowMs = Date.now()): GpsFix {
  // Some phones stamp in odd clocks: trust the stamp only if it is plausible.
  const at = Number.isFinite(pos.timestamp) && Math.abs(nowMs - pos.timestamp) < 10 * 60_000 ? pos.timestamp : nowMs;
  return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: pos.coords.accuracy, at };
}

/** Continuous GPS position. */
export class Gps {
  private watchId: number | null = null;
  last: GpsFix | null = null;
  onUpdate: ((fix: GpsFix) => void) | null = null;
  /** Extra listeners (several samplings may run at once). */
  private readonly listeners = new Set<(fix: GpsFix) => void>();
  onError: ((message: string) => void) | null = null;

  get supported(): boolean {
    return typeof navigator !== 'undefined' && 'geolocation' in navigator;
  }

  start(): void {
    if (!this.supported || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const fix = fixOf(pos);
        // A replayed or out-of-order fix tells nothing new.
        if (this.last && fix.at <= this.last.at) return;
        this.last = fix;
        this.onUpdate?.(fix);
        for (const l of this.listeners) l(fix);
      },
      (err) => this.onError?.(err.code === err.PERMISSION_DENIED ? t('geo.denied') : t('geo.unavailable')),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
  }

  dispose(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  /**
   * Collects fixes for `durationMs` and returns their accuracy-weighted average.
   * `onProgress` receives 0..1 and the best accuracy so far.
   */
  async sample(durationMs: number, onProgress?: (p: number, accuracyM: number | null) => void): Promise<GeoSample | null> {
    this.start();
    const t0Wall = Date.now();
    const byTime = new Map<number, GpsFix>();
    const add = (fix: GpsFix): void => {
      // The same fix often comes from both the watch and a poll: count it once.
      byTime.set(fix.at, fix);
    };
    // A standing phone may report rarely: keep a recent fix and ask for fresh ones.
    if (this.last && t0Wall - this.last.at < 30_000) add(this.last);
    this.listeners.add(add);
    const poll = (): void =>
      navigator.geolocation.getCurrentPosition(
        (pos) => add(fixOf(pos)),
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 0, timeout: durationMs },
      );
    poll();
    const midPoll = setTimeout(poll, durationMs / 2);
    const t0 = performance.now();
    try {
      await new Promise<void>((resolve) => {
        const tick = (): void => {
          const p = Math.min(1, (performance.now() - t0) / durationMs);
          const all = [...byTime.values()];
          const best = all.length ? Math.min(...all.map((s) => s.accuracyM)) : null;
          onProgress?.(p, best);
          if (p >= 1) resolve();
          else setTimeout(tick, 200);
        };
        tick();
      });
    } finally {
      clearTimeout(midPoll);
      this.listeners.delete(add);
    }
    return averageSamples([...byTime.values()]);
  }
}
