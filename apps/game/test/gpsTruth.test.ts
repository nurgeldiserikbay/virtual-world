import { describe, expect, it } from 'vitest';
import { localToGeo } from '@vw/shared';
import { computeRootTransform, NO_MANUAL } from '../src/geo/alignment';
import { GpsTruthLimiter, gpsTruthSample, SAMPLES_PER_TREE } from '../src/geo/gpsTruth';

const anchor = { lat: 51.128, lng: 71.43 };

/**
 * A session where the tree stands where its GPS spot says, and the player
 * stands `player` metres east/north of it with a perfect GPS: the sample
 * must say "no error". Then the GPS is shifted: the sample must say by how much.
 */
function scene(player: { x: number; z: number }, headingDeg: number, camYaw: number, gpsShift = { x: 0, z: 0 }) {
  const cam = { x: 0.4, y: 1.5, z: -0.7 };
  const root = computeRootTransform({ camYaw, headingDeg, camPos: cam, playerEnu: player, floorY: 0, manual: NO_MANUAL } as never);
  const gps = { ...localToGeo(anchor, { x: player.x + gpsShift.x, z: player.z + gpsShift.z }), accuracyM: 6, at: 1000 };
  return gpsTruthSample({ anchor, gps, treeOrigin: { x: root.x, z: root.z }, cam: { x: cam.x, z: cam.z }, camYaw, headingDeg, now: 1500 });
}

describe('real GPS error at a tree found by the camera', () => {
  it('a perfect GPS gives no error, whichever way the player faces', () => {
    for (const [h, yaw] of [
      [0, 0],
      [90, 0.3],
      [215, -1.2],
    ] as const) {
      const s = scene({ x: 3, z: -2 }, h, yaw)!;
      expect(Math.abs(s.dE)).toBeLessThan(0.15);
      expect(Math.abs(s.dN)).toBeLessThan(0.15);
      expect(s.dist).toBeCloseTo(Math.hypot(3, 2), 0);
    }
  });

  it('a GPS 7 m east and 4 m south of the truth says so', () => {
    const s = scene({ x: 1, z: 1 }, 130, 0.8, { x: 7, z: -4 })!;
    expect(s.dE).toBeCloseTo(7, 0);
    expect(s.dN).toBeCloseTo(-4, 0);
  });

  it('skips stale or hopeless readings, and far players without a compass', () => {
    const base = { anchor, treeOrigin: { x: 0, z: 0 }, cam: { x: 1, z: 0 }, camYaw: 0, headingDeg: 0 as number | null, now: 10_000 };
    expect(gpsTruthSample({ ...base, gps: { ...anchor, accuracyM: 5, at: 1000 } })).toBeNull();
    expect(gpsTruthSample({ ...base, gps: { ...anchor, accuracyM: 300, at: 9000 } })).toBeNull();
    expect(gpsTruthSample({ ...base, headingDeg: null, cam: { x: 4, z: 0 }, gps: { ...anchor, accuracyM: 5, at: 9000 } })).toBeNull();
    expect(gpsTruthSample({ ...base, headingDeg: null, cam: { x: 1, z: 0 }, gps: { ...anchor, accuracyM: 5, at: 9000 } })).not.toBeNull();
  });

  it('a long visit sends a few samples per tree, not one every frame', () => {
    const l = new GpsTruthLimiter();
    let sent = 0;
    for (let t = 0; t < 30 * 60_000; t += 2000) if (l.allow('tree', t)) sent++;
    expect(sent).toBe(SAMPLES_PER_TREE);
    expect(l.allow('other', 0)).toBe(true);
  });
});
