import { describe, expect, it } from 'vitest';
import { cellBounds, cellOf, cellsAround, isCell, localToGeo } from '../src/index.js';

describe('cells', () => {
  it('matches the standard geohash', () => {
    // Well-known reference values.
    expect(cellOf(57.64911, 10.40744, 11)).toBe('u4pruydqqvj');
    expect(cellOf(43.2389, 76.8897)).toMatch(/^txwt/);
    expect(isCell(cellOf(43.2389, 76.8897))).toBe(true);
    expect(isCell('abc')).toBe(false);
    expect(isCell('txwtzzi')).toBe(false); // "i" is not in the alphabet
  });

  it('a point lies inside its own cell, about 150 × 110 m in Almaty', () => {
    const c = cellOf(43.2389, 76.8897);
    const b = cellBounds(c);
    expect(43.2389).toBeGreaterThanOrEqual(b.latMin);
    expect(43.2389).toBeLessThan(b.latMax);
    expect((b.latMax - b.latMin) * 111_320).toBeCloseTo(153, -1);
    expect((b.lngMax - b.lngMin) * 111_320 * Math.cos((43.2389 * Math.PI) / 180)).toBeCloseTo(111, -1);
  });

  it('the cells around cover everything within the cell size, wherever in its cell the player stands', () => {
    const origin = { lat: 43.2389, lng: 76.8897 };
    for (const [x, z] of [[0, 0], [40, 60], [-70, -20], [55, -75]]) {
      const here = localToGeo(origin, { x: x!, z: z! });
      const around = cellsAround(here.lat, here.lng);
      expect(around).toHaveLength(9);
      expect(around[0]).toBe(cellOf(here.lat, here.lng));
      // Anything within 100 m of the player is in one of the nine cells.
      for (let a = 0; a < 16; a++) {
        const p = localToGeo(here, { x: Math.sin(a) * 100, z: Math.cos(a) * 100 });
        expect(around).toContain(cellOf(p.lat, p.lng));
      }
    }
  });

  it('works across the date line', () => {
    expect(cellsAround(0.0001, 179.9999)).toHaveLength(9);
  });
});
