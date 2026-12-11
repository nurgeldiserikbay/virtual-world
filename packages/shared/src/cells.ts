/**
 * The world cut into cells (geohash): every public tree belongs to the cell
 * its anchor is in, and a phone asks for its own cell and the eight around it.
 *
 * Cells are for FINDING what is near (one short, cacheable answer per cell,
 * the same for every player there), not for placing things precisely: a tree
 * still stands in its own frame, found exactly by the camera. GPS can be tens
 * of metres off, so the cells around are always asked for too.
 *
 * Precision 7 is about 153 × 153 m at the equator (153 × 112 m in Almaty).
 */
import { geoToLocal } from './geo.js';
import type { Pose } from './links.js';

const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export const CELL_PRECISION = 7;
const CELL_RE = /^[0-9b-hjkmnp-z]{7}$/;

/** The cell a point is in. */
export function cellOf(lat: number, lng: number, precision = CELL_PRECISION): string {
  let latLo = -90;
  let latHi = 90;
  let lngLo = -180;
  let lngHi = 180;
  let out = '';
  let bits = 0;
  let ch = 0;
  let even = true;
  while (out.length < precision) {
    if (even) {
      const mid = (lngLo + lngHi) / 2;
      if (lng >= mid) {
        ch = (ch << 1) | 1;
        lngLo = mid;
      } else {
        ch <<= 1;
        lngHi = mid;
      }
    } else {
      const mid = (latLo + latHi) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        latLo = mid;
      } else {
        ch <<= 1;
        latHi = mid;
      }
    }
    even = !even;
    if (++bits === 5) {
      out += B32[ch];
      bits = 0;
      ch = 0;
    }
  }
  return out;
}

/** The corners of a cell, degrees. */
export function cellBounds(cell: string): { latMin: number; latMax: number; lngMin: number; lngMax: number } {
  let latLo = -90;
  let latHi = 90;
  let lngLo = -180;
  let lngHi = 180;
  let even = true;
  for (const c of cell) {
    const v = B32.indexOf(c);
    if (v < 0) throw new Error(`not a cell: ${cell}`);
    for (let b = 4; b >= 0; b--) {
      const bit = (v >> b) & 1;
      if (even) {
        const mid = (lngLo + lngHi) / 2;
        if (bit) lngLo = mid;
        else lngHi = mid;
      } else {
        const mid = (latLo + latHi) / 2;
        if (bit) latLo = mid;
        else latHi = mid;
      }
      even = !even;
    }
  }
  return { latMin: latLo, latMax: latHi, lngMin: lngLo, lngMax: lngHi };
}

/** The cell a point is in first, then the eight around it. */
export function cellsAround(lat: number, lng: number): string[] {
  const own = cellOf(lat, lng);
  const b = cellBounds(own);
  const cLat = (b.latMin + b.latMax) / 2;
  const cLng = (b.lngMin + b.lngMax) / 2;
  const dLat = b.latMax - b.latMin;
  const dLng = b.lngMax - b.lngMin;
  const out = [own];
  for (const i of [-1, 0, 1]) {
    for (const j of [-1, 0, 1]) {
      if (i === 0 && j === 0) continue;
      const la = Math.max(-89.9999, Math.min(89.9999, cLat + i * dLat));
      let ln = cLng + j * dLng;
      if (ln >= 180) ln -= 360;
      if (ln < -180) ln += 360;
      const c = cellOf(la, ln);
      if (!out.includes(c)) out.push(c);
    }
  }
  return out;
}

export function isCell(s: string): boolean {
  return CELL_RE.test(s);
}

/**
 * Regions: the parent cells (a cell's first 5 letters, about 4.9 × 4.9 km at
 * the equator, 4.9 × 3.6 km in Almaty), each holding 32 × 32 cells. A region's
 * answer lists which of its cells have trees, so a phone asks only for those:
 * in an empty area one cached answer replaces nine.
 */
export const REGION_PRECISION = 5;
const REGION_RE = /^[0-9b-hjkmnp-z]{5}$/;

export function regionOf(cell: string): string {
  return cell.slice(0, REGION_PRECISION);
}

export function isRegion(s: string): boolean {
  return REGION_RE.test(s);
}

// ---------- the cell's own frame ----------

/**
 * Every cell has a frame: origin at its centre (on the ground), x east, z north,
 * y up — the same axes a scene has (a scene's frame is east/north at its anchor).
 * A scene's place in the world is where its origin stands in its cell's frame.
 *
 * Where a scene stands is first known from GPS (metres off). Scenes seen together
 * exactly by players are stitched into an ISLAND: one of them (the oldest) keeps
 * its GPS place, the others get the place the cameras measured, turn included.
 * Within an island places are exact to centimetres; islands never mix, so a GPS
 * error can't creep into an exact search.
 */
export interface ScenePlace {
  cell: string;
  /** The scene's origin in its cell's frame. */
  pose: Pose;
  /** The island the scene belongs to (the id of its first scene; a lone scene is its own island). */
  island: string;
  /** The scene's origin in the island's frame (the frame of the island's first scene's cell). */
  islandPose: Pose;
  /** How `pose` is known: GPS only, or measured by cameras against the island. */
  source: 'gps' | 'stitched';
}

/** The centre of a cell. */
export function cellCenter(cell: string): { lat: number; lng: number } {
  const b = cellBounds(cell);
  return { lat: (b.latMin + b.latMax) / 2, lng: (b.lngMin + b.lngMax) / 2 };
}

/** Where cell `to`'s centre is in cell `from`'s frame, metres (x east, z north). */
export function cellOffset(from: string, to: string): { x: number; z: number } {
  if (from === to) return { x: 0, z: 0 };
  return geoToLocal(cellCenter(from), cellCenter(to));
}

/** A scene's place from its GPS anchor alone: in the anchor's cell, a lone island. */
export function gpsPlace(sceneId: string, anchor: { lat: number; lng: number }): ScenePlace {
  const cell = cellOf(anchor.lat, anchor.lng);
  const p = geoToLocal(cellCenter(cell), anchor);
  const pose: Pose = { x: p.x, y: 0, z: p.z, yaw: 0 };
  return { cell, pose, island: sceneId, islandPose: pose, source: 'gps' };
}

/** A pose in cell `from`'s frame, given in cell `to`'s frame (cells differ by a shift only). */
export function moveToCell(pose: Pose, from: string, to: string): Pose {
  const o = cellOffset(to, from);
  return { ...pose, x: pose.x + o.x, z: pose.z + o.z };
}
