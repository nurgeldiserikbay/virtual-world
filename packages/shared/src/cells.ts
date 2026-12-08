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
