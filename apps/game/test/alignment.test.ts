import { describe, expect, it } from 'vitest';
import { rotateY } from '@vw/shared';
import { computeRootTransform, NO_MANUAL, playerOffset } from '../src/geo/alignment';

function toWorld(root: { rotY: number; x: number; y: number; z: number }, p: { x: number; y: number; z: number }) {
  const r = rotateY(p, root.rotY);
  return { x: r.x + root.x, y: r.y + root.y, z: r.z + root.z };
}

describe('computeRootTransform', () => {
  it('a point north of the anchor appears straight ahead when the camera faces north', () => {
    const root = computeRootTransform({ camYaw: 0, headingDeg: 0, camPos: { x: 0, z: 0 }, playerEnu: { x: 0, z: 0 }, floorY: 0, manual: NO_MANUAL });
    const w = toWorld(root, { x: 0, y: 0, z: 5 });
    expect(w.x).toBeCloseTo(0, 9);
    expect(w.z).toBeCloseTo(5, 9);
  });

  it('camera facing east: a point east of the anchor is straight ahead', () => {
    // Session forward (+z) is east; camera has not turned since start.
    const root = computeRootTransform({ camYaw: 0, headingDeg: 90, camPos: { x: 0, z: 0 }, playerEnu: { x: 0, z: 0 }, floorY: -1.2, manual: NO_MANUAL });
    const w = toWorld(root, { x: 3, y: 0, z: 0 });
    expect(w.x).toBeCloseTo(0, 9);
    expect(w.z).toBeCloseTo(3, 9);
    expect(w.y).toBeCloseTo(-1.2, 9);
  });

  it('works after the camera turned within the session', () => {
    // Camera turned 30° right in the session and the compass now reads 120°.
    const camYaw = (30 * Math.PI) / 180;
    const root = computeRootTransform({ camYaw, headingDeg: 120, camPos: { x: 0, z: 0 }, playerEnu: { x: 0, z: 0 }, floorY: 0, manual: NO_MANUAL });
    // A point at bearing 120° from the anchor must lie along the camera's forward.
    const b = (120 * Math.PI) / 180;
    const w = toWorld(root, { x: Math.sin(b) * 4, y: 0, z: Math.cos(b) * 4 });
    expect(Math.atan2(w.x, w.z)).toBeCloseTo(camYaw, 9);
  });

  it('the player position lands on the camera', () => {
    const root = computeRootTransform({ camYaw: 0.4, headingDeg: 200, camPos: { x: 1, z: 2 }, playerEnu: { x: -3, z: 4 }, floorY: 0, manual: NO_MANUAL });
    const w = toWorld(root, { x: -3, y: 0, z: 4 });
    expect(w.x).toBeCloseTo(1, 9);
    expect(w.z).toBeCloseTo(2, 9);
  });
});

describe('playerOffset', () => {
  const anchor = { lat: 43.2389, lng: 76.8897, headingDeg: 0, accuracyM: 4, createdAt: '' };
  it('ignores offsets within the GPS error', () => {
    expect(playerOffset(anchor, { lat: 43.23892, lng: 76.8897, accuracyM: 6 })).toMatchObject({ x: 0, z: 0 });
  });
  it('uses the offset when clearly away', () => {
    const o = playerOffset(anchor, { lat: 43.2391, lng: 76.8897, accuracyM: 5 });
    expect(o.z).toBeGreaterThan(20);
  });
});
