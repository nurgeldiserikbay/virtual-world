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

/** Keeps the latest compass heading. Uses the absolute event where available. */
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
    this.recent = this.recent.filter((r) => t - r.t < 1500);
  }

  /** Heading averaged over the last ~1.5 s, or null when there is no compass. */
  heading(): number | null {
    return averageHeadings(this.recent.map((r) => r.h));
  }
}

export interface GpsFix extends GeoSample {
  at: number;
}

/** Continuous GPS position. */
export class Gps {
  private watchId: number | null = null;
  last: GpsFix | null = null;
  onUpdate: ((fix: GpsFix) => void) | null = null;
  onError: ((message: string) => void) | null = null;

  get supported(): boolean {
    return typeof navigator !== 'undefined' && 'geolocation' in navigator;
  }

  start(): void {
    if (!this.supported || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.last = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: pos.coords.accuracy, at: Date.now() };
        this.onUpdate?.(this.last);
      },
      (err) => this.onError?.(err.code === err.PERMISSION_DENIED ? 'Разреши доступ к местоположению 📍' : 'Не видим спутники — выйди на открытое место 🛰️'),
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
    const samples: GeoSample[] = [];
    // A standing phone may report rarely: keep a recent fix and ask for fresh ones.
    if (this.last && Date.now() - this.last.at < 30_000) samples.push(this.last);
    const prev = this.onUpdate;
    this.onUpdate = (fix) => {
      samples.push(fix);
      prev?.(fix);
    };
    const poll = (): void =>
      navigator.geolocation.getCurrentPosition(
        (pos) => samples.push({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: pos.coords.accuracy }),
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 0, timeout: durationMs },
      );
    poll();
    const midPoll = setTimeout(poll, durationMs / 2);
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const tick = (): void => {
        const p = Math.min(1, (performance.now() - t0) / durationMs);
        const best = samples.length ? Math.min(...samples.map((s) => s.accuracyM)) : null;
        onProgress?.(p, best);
        if (p >= 1) resolve();
        else setTimeout(tick, 200);
      };
      tick();
    });
    clearTimeout(midPoll);
    this.onUpdate = prev;
    return averageSamples(samples);
  }
}
