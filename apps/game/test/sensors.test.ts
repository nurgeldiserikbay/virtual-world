import { describe, expect, it } from 'vitest';
import { fixOf, headingFrom } from '../src/geo/sensors';

const readings = (from: number, hs: number[], stepMs = 50) => hs.map((h, i) => ({ t: from + i * stepMs, h }));

describe('compass', () => {
  it('averages a steady needle, also across north', () => {
    const r = readings(0, [358, 2, 359, 1, 0, 2, 358]);
    expect(headingFrom(r, 400)).toBeCloseTo(0, 0);
  });

  it('keeps up with a turning phone instead of trailing behind', () => {
    // Turning 90° over 1.5 s: the last reading is 90°.
    const r = readings(0, Array.from({ length: 31 }, (_, i) => i * 3));
    const h = headingFrom(r, 1500)!;
    expect(h).toBeGreaterThan(80);
  });

  it('gives no heading once the compass has gone quiet', () => {
    const r = readings(0, [100, 100, 100]);
    expect(headingFrom(r, 1000)).toBeCloseTo(100, 6);
    expect(headingFrom(r, 5000)).toBe(null);
    expect(headingFrom([], 0)).toBe(null);
  });
});

describe('gps fix', () => {
  const pos = (timestamp: number) => ({ timestamp, coords: { latitude: 43.2, longitude: 76.9, accuracy: 7 } }) as GeolocationPosition;

  it('is stamped with when it was measured', () => {
    expect(fixOf(pos(1_000_000 - 4000), 1_000_000).at).toBe(1_000_000 - 4000);
  });

  it('falls back to now when the phone stamps in a strange clock', () => {
    expect(fixOf(pos(5), 1_700_000_000_000).at).toBe(1_700_000_000_000);
  });
});
