import type { Vec3 } from './types.js';

const EARTH_RADIUS_M = 6_371_000;
const DEG = Math.PI / 180;

export interface GeoSample {
  lat: number;
  lng: number;
  /** Horizontal accuracy in metres (from the Geolocation API). */
  accuracyM: number;
}

/** Great-circle distance between two points, metres. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Converts a geographic point into local ENU metres relative to the origin.
 * Equirectangular approximation: error is negligible within a few hundred metres.
 */
export function geoToLocal(origin: { lat: number; lng: number }, p: { lat: number; lng: number }): { x: number; z: number } {
  const x = (p.lng - origin.lng) * DEG * EARTH_RADIUS_M * Math.cos(origin.lat * DEG);
  const z = (p.lat - origin.lat) * DEG * EARTH_RADIUS_M;
  return { x, z };
}

/** Inverse of {@link geoToLocal}. */
export function localToGeo(origin: { lat: number; lng: number }, p: { x: number; z: number }): { lat: number; lng: number } {
  const lat = origin.lat + p.z / EARTH_RADIUS_M / DEG;
  const lng = origin.lng + p.x / (EARTH_RADIUS_M * Math.cos(origin.lat * DEG)) / DEG;
  return { lat, lng };
}

/**
 * Averages GPS samples weighted by 1/accuracy². Returns the averaged point and
 * an honest estimate of its accuracy. Samples worse than `maxAccuracyM` are
 * ignored unless nothing better exists, and a fix that lands far from the
 * others (a jump) is left out.
 *
 * The accuracy is never better than 0.8 × the best single fix: fixes a second
 * apart share most of their error, so a few seconds of them are worth little
 * more than one. Nor is it better than how far the fixes actually scatter.
 */
export function averageSamples(samples: GeoSample[], maxAccuracyM = 50): GeoSample | null {
  if (samples.length === 0) return null;
  const good = samples.filter((s) => s.accuracyM > 0 && s.accuracyM <= maxAccuracyM);
  const used = good.length > 0 ? good : samples.filter((s) => s.accuracyM > 0);
  if (used.length === 0) return null;
  // The median as the centre: one wild fix can't drag it.
  const mid = { lat: median(used.map((s) => s.lat)), lng: median(used.map((s) => s.lng)) };
  const near = used.filter((s) => distanceMeters(mid, s) <= 2.5 * s.accuracyM + 5);
  const pts = near.length > 0 ? near : used;
  let wSum = 0;
  let lat = 0;
  let lng = 0;
  for (const s of pts) {
    const w = 1 / (s.accuracyM * s.accuracyM);
    wSum += w;
    lat += s.lat * w;
    lng += s.lng * w;
  }
  const mean = { lat: lat / wSum, lng: lng / wSum };
  let spread = 0;
  for (const s of pts) spread += distanceMeters(mean, s) ** 2 / (s.accuracyM * s.accuracyM);
  const best = Math.min(...pts.map((s) => s.accuracyM));
  const accuracyM = Math.max(Math.sqrt(1 / wSum), 0.8 * best, Math.sqrt(spread / wSum));
  return { ...mean, accuracyM };
}

function median(xs: number[]): number {
  const a = xs.slice().sort((p, q) => p - q);
  const m = a.length >> 1;
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
}

/**
 * Converts a point from the space frame (ENU) into the session frame of a device
 * whose camera faced `headingDeg` (compass) when the AR / camera session started.
 * Session frame: +z — the initial forward direction, +x — to the right.
 */
export function enuToSession(p: Vec3, headingDeg: number): Vec3 {
  const h = headingDeg * DEG;
  const s = Math.sin(h);
  const c = Math.cos(h);
  return { x: p.x * c - p.z * s, y: p.y, z: p.x * s + p.z * c };
}

/** Inverse of {@link enuToSession}. */
export function sessionToEnu(p: Vec3, headingDeg: number): Vec3 {
  const h = headingDeg * DEG;
  const s = Math.sin(h);
  const c = Math.cos(h);
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
}

/** Normalises any angle in degrees into [0, 360). */
export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Circular mean of compass headings, so that 359° and 1° average to 0°, not 180°.
 */
export function averageHeadings(headingsDeg: number[]): number | null {
  if (headingsDeg.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const h of headingsDeg) {
    sx += Math.cos(h * DEG);
    sy += Math.sin(h * DEG);
  }
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) return null;
  return normalizeDeg(Math.atan2(sy, sx) / DEG);
}
