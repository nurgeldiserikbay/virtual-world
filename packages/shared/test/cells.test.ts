import { describe, expect, it } from 'vitest';
import { cellBounds, cellOf, cellsAround, isCell, isRegion, localToGeo, regionOf } from '../src/index.js';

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

describe('the cell frame', async () => {
  const { cellCenter, cellOffset, gpsPlace, moveToCell, geoToLocal, localToGeo } = await import('../src/index.js');

  it('a scene from GPS stands where its anchor is in its cell, axes east and north', () => {
    const anchor = { lat: 43.2389, lng: 76.8897 };
    const p = gpsPlace('s1', anchor);
    expect(p.cell).toBe(cellOf(anchor.lat, anchor.lng));
    const back = localToGeo(cellCenter(p.cell), { x: p.pose.x, z: p.pose.z });
    expect(back.lat).toBeCloseTo(anchor.lat, 9);
    expect(back.lng).toBeCloseTo(anchor.lng, 9);
    expect(p).toMatchObject({ island: 's1', source: 'gps', islandPose: p.pose });
    expect(Math.abs(p.pose.x)).toBeLessThan(60);
    expect(Math.abs(p.pose.z)).toBeLessThan(80);
  });

  it('moves poses between neighbouring cells without losing where they are', () => {
    const anchor = { lat: 43.2389, lng: 76.8897 };
    const here = cellOf(anchor.lat, anchor.lng);
    const east = cellOf(anchor.lat, anchor.lng + 0.002);
    expect(east).not.toBe(here);
    const pose = { ...gpsPlace('x', anchor).pose, yaw: 0.3 };
    const there = moveToCell(pose, here, east);
    // The same point on Earth, whichever cell measures it.
    const g1 = localToGeo(cellCenter(here), { x: pose.x, z: pose.z });
    const g2 = localToGeo(cellCenter(east), { x: there.x, z: there.z });
    expect(geoToLocal(g1, g2).x).toBeCloseTo(0, 2);
    expect(geoToLocal(g1, g2).z).toBeCloseTo(0, 2);
    expect(there.yaw).toBe(0.3);
    expect(cellOffset(here, east).x).toBeGreaterThan(50);
  });
});

describe('regions', () => {
  it('a region is the first letters of its cells; the nine cells around one spot lie in at most four regions', () => {
    const c = cellOf(43.2389, 76.8897);
    expect(regionOf(c)).toBe(cellOf(43.2389, 76.8897, 5));
    expect(isRegion(regionOf(c))).toBe(true);
    expect(isRegion(c)).toBe(false);
    for (const [lat, lng] of [[43.2389, 76.8897], [0.0001, 0.0001], [51.128, 71.43]] as const) {
      expect(new Set(cellsAround(lat, lng).map(regionOf)).size).toBeLessThanOrEqual(4);
    }
  });
});
