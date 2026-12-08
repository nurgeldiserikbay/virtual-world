import { describe, expect, it } from 'vitest';
import {
  averageHeadings,
  averageSamples,
  distanceMeters,
  enuToSession,
  geoToLocal,
  localToGeo,
  sessionToEnu,
} from '../src/index.js';

const almaty = { lat: 43.2389, lng: 76.8897 };

describe('geo', () => {
  it('geoToLocal / localToGeo round-trip within a millimetre', () => {
    const p = { x: 12.5, z: -7.25 };
    const back = geoToLocal(almaty, localToGeo(almaty, p));
    expect(back.x).toBeCloseTo(p.x, 3);
    expect(back.z).toBeCloseTo(p.z, 3);
  });

  it('local distance agrees with haversine', () => {
    const q = localToGeo(almaty, { x: 30, z: 40 });
    expect(distanceMeters(almaty, q)).toBeCloseTo(50, 1);
  });

  it('weights samples by accuracy and drops bad ones', () => {
    const a = localToGeo(almaty, { x: 0, z: 0 });
    const b = localToGeo(almaty, { x: 0, z: 2 });
    const avg = averageSamples([
      { ...a, accuracyM: 5 },
      { ...b, accuracyM: 10 },
      { lat: 44, lng: 77, accuracyM: 500 },
    ])!;
    // 1/25 vs 1/100: the 5 m fix weighs four times as much.
    const p = geoToLocal(almaty, avg);
    expect(p.z).toBeCloseTo(0.4, 2);
    expect(p.x).toBeCloseTo(0, 2);
  });

  it('leaves out a fix that jumped away from the others', () => {
    const fixes = [0, 0.5, -0.4, 0.2, 40].map((z) => ({ ...localToGeo(almaty, { x: 0, z }), accuracyM: 6 }));
    const p = geoToLocal(almaty, averageSamples(fixes)!);
    expect(Math.abs(p.z)).toBeLessThan(0.5);
  });

  it('does not claim more accuracy than a few seconds of GPS can give', () => {
    const fixes = Array.from({ length: 30 }, () => ({ ...almaty, accuracyM: 5 }));
    expect(averageSamples(fixes)!.accuracyM).toBeCloseTo(4, 6);
  });

  it('reports how far the fixes really scatter', () => {
    const fixes = [-6, 6, -6, 6].map((x) => ({ ...localToGeo(almaty, { x, z: 0 }), accuracyM: 5 }));
    expect(averageSamples(fixes)!.accuracyM).toBeCloseTo(6, 1);
  });

  it('averages headings across north', () => {
    expect(averageHeadings([359, 1])).toBeCloseTo(0, 6);
    expect(averageHeadings([350, 20])).toBeCloseTo(5, 6);
  });

  it('enuToSession: the initial forward direction becomes +z', () => {
    // Device faced east (90°) at session start: a point 1 m east is straight ahead.
    const s = enuToSession({ x: 1, y: 0, z: 0 }, 90);
    expect(s.x).toBeCloseTo(0, 9);
    expect(s.z).toBeCloseTo(1, 9);
    // A point 1 m north is then on the left (-x).
    const n = enuToSession({ x: 0, y: 0, z: 1 }, 90);
    expect(n.x).toBeCloseTo(-1, 9);
    expect(n.z).toBeCloseTo(0, 9);
  });

  it('sessionToEnu inverts enuToSession', () => {
    const p = { x: 3, y: 1, z: -2 };
    const back = sessionToEnu(enuToSession(p, 37), 37);
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
    expect(back.z).toBeCloseTo(p.z, 9);
  });
});
