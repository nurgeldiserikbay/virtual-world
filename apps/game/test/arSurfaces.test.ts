import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { normalFrom, pickSurface, sameSurface, type DepthHit } from '../src/modes/arDepth';
import { blobDepths, maskBlobs as blobsOf, paintMask as paint, pickOccluders } from '@ar-map/sdk-web/hand-occlusion';

const HAND_GUESS_M = 0.45;
const occluders = (b: Parameters<typeof pickOccluders>[0], d: number[] | null) => {
  const r = pickOccluders(b, d);
  return { keep: r.keep, distance: r.distanceM };
};

describe('depth under the aim', () => {
  const cam = new Vector3(0, 1.5, 0);

  it('finds a wall facing the camera', () => {
    // Wall at z = 2: neighbours spread in x and y.
    const c = new Vector3(0, 1.5, 2);
    const n = normalFrom(c, new Vector3(-0.1, 1.5, 2), new Vector3(0.1, 1.5, 2), new Vector3(0, 1.6, 2), new Vector3(0, 1.4, 2), cam);
    expect(n.z).toBeCloseTo(-1, 5);
  });

  it('finds a seat facing up when looking down at it', () => {
    const c = new Vector3(0, 0.45, 1);
    const n = normalFrom(c, new Vector3(-0.1, 0.45, 1), new Vector3(0.1, 0.45, 1), new Vector3(0, 0.45, 1.1), new Vector3(0, 0.45, 0.9), cam);
    expect(n.y).toBeCloseTo(1, 5);
  });

  it('faces the camera when the neighbours are across an edge', () => {
    const c = new Vector3(0, 1.5, 2);
    const n = normalFrom(c, null, null, null, null, cam);
    expect(n.z).toBeCloseTo(-1, 5);
  });

  it('tells an edge from the same surface', () => {
    expect(sameSurface(2, 2.05)).toBe(true);
    expect(sameSurface(1, 2.5)).toBe(false);
    expect(sameSurface(1, 0)).toBe(false);
  });

  it('prefers the sofa in front of the wall, and the plane when they agree', () => {
    const wall = { point: new Vector3(0, 1, 3), normal: new Vector3(0, 0, -1) };
    const sofa: DepthHit = { point: new Vector3(0, 0.8, 1.8), normal: new Vector3(0, 0, -1), distance: 1.8, at: 0 };
    expect(pickSurface(wall, 3, sofa)).toBe(sofa);
    const same: DepthHit = { ...sofa, distance: 2.95 };
    expect(pickSurface(wall, 3, same)).toBe(wall);
    expect(pickSurface(null, Infinity, sofa)).toBe(sofa);
    expect(pickSurface(wall, 3, null)).toBe(wall);
  });
});

describe('hand mask', () => {
  // 10×6 picture: a hand from the bottom edge, a person standing in the middle.
  const w = 10;
  const h = 6;
  const mask = new Uint8Array(w * h);
  for (let y = 3; y < 6; y++) for (let x = 0; x < 3; x++) mask[y * w + x] = 1; // hand, touches left/bottom
  for (let y = 1; y < 4; y++) for (let x = 6; x < 8; x++) mask[y * w + x] = 1; // person, no edge

  it('splits the mask into blobs and notes which come from the edge', () => {
    const blobs = blobsOf(mask, w, h);
    expect(blobs).toHaveLength(2);
    expect(blobs[0]!.cells).toHaveLength(9);
    expect(blobs[0]!.fromEdge).toBe(true);
    expect(blobs[1]!.fromEdge).toBe(false);
  });

  it('without depth keeps only what comes in from the edge', () => {
    const r = occluders(blobsOf(mask, w, h), null);
    expect(r.keep).toHaveLength(1);
    expect(r.distance).toBe(HAND_GUESS_M);
  });

  it('with depth keeps what is near and places the card behind the furthest kept', () => {
    const blobs = blobsOf(mask, w, h);
    const r = occluders(blobs, [0.4, 3]);
    expect(r.keep).toEqual([blobs[0]]);
    expect(r.distance).toBe(0.4);
    expect(occluders(blobs, [0.4, 0.9]).distance).toBe(0.9);
  });

  it('paints the kept blobs grown by a cell', () => {
    const blobs = blobsOf(mask, w, h);
    const out = paint([blobs[0]!], w, h);
    expect(out[3 * w + 3]).toBe(255); // grown to the right
    expect(out[2 * w + 0]).toBe(255); // grown upwards
    expect(out[0]).toBe(0);
  });

  it('reads blob depth as the middle probe, NaN when too few', () => {
    const blobs = blobsOf(mask, w, h);
    const d = blobDepths(blobs, w, h, (u) => (u < 0.5 ? 0.4 : 0));
    expect(d[0]).toBeCloseTo(0.4);
    expect(Number.isNaN(d[1]!)).toBe(true);
  });
});

describe('depth to world point', () => {
  it('puts depth along the camera axis, centre and edge', async () => {
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
    const { Scene } = await import('@babylonjs/core/scene');
    const { FreeCamera } = await import('@babylonjs/core/Cameras/freeCamera');
    const { pointAt } = await import('../src/modes/arDepth');
    const scene = new Scene(new NullEngine());
    const cam = new FreeCamera('c', new Vector3(0, 1, 0), scene);
    cam.setTarget(new Vector3(0, 1, 5));
    cam.getViewMatrix(true);
    const c = pointAt(cam, 0.5, 0.5, 2);
    expect(c.x).toBeCloseTo(0, 4);
    expect(c.y).toBeCloseTo(1, 4);
    expect(c.z).toBeCloseTo(2, 4);
    // Right edge and top of the view: same depth, off to the right and up.
    const e = pointAt(cam, 1, 0, 2);
    expect(e.z).toBeCloseTo(2, 3);
    expect(e.x).toBeGreaterThan(0.3);
    expect(e.y).toBeGreaterThan(1.3);
  });
});
