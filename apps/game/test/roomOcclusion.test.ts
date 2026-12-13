import { describe, expect, it } from 'vitest';
import { roomOccluderMesh, type RoomGeometry } from '@ar-map/sdk-web';
import { roomOcclusionWanted } from '../src/modes/roomOcclusion';

// Platform defaults (ar-map roomOccluderMesh): walls 6 cm back, boxes 3 cm in.
const WALL_BACKOFF_M = 0.06;
const OBSTACLE_SHRINK_M = 0.03;
const occluderMesh = (g: RoomGeometry) => roomOccluderMesh(g, { handedness: 'lh' });

const geometry: RoomGeometry = {
  version: 'room-geometry-v0',
  points: { used: 100, total: 100 },
  floor: { y: 0, points: 50 },
  ceiling: { y: 2.6, points: 20 },
  // Wall x = 3 seen from z = −1 to 2 (map), normal into the room (−x).
  walls: [{ normal: [-1, 0], d: -3, from: [3, -1], to: [3, 2], yMin: 0, yMax: 2.4, points: 40, rmsM: 0.01 }],
  // A box 1 × 0.5 × 0.6 m at map x 0..1, z −2..−1.4.
  obstacles: [{ min: [0, 0.2, -2], max: [1, 0.5, -1.4], points: 30 }],
  grid: null,
};

describe('room occlusion mesh from the platform, in this game\'s frame', () => {
  const m = occluderMesh(geometry);
  const pts = Array.from({ length: m.positions.length / 3 }, (_, i) => Array.from(m.positions.slice(i * 3, i * 3 + 3)) as [number, number, number]);

  it('has one wall quad and one box (top and four sides)', () => {
    expect(m.walls).toBe(1);
    expect(m.boxes).toBe(1);
    expect(m.indices.length).toBe(6 + 5 * 6);
    expect(Math.max(...m.indices)).toBe(pts.length - 1);
  });

  it('pushes the wall back, up to the ceiling, with the world z flip', () => {
    const wall = pts.slice(0, 4);
    for (const p of wall) expect(p[0]).toBeCloseTo(3 + WALL_BACKOFF_M);
    expect(Math.min(...wall.map((p) => p[2]))).toBeCloseTo(-2);
    expect(Math.max(...wall.map((p) => p[2]))).toBeCloseTo(1);
    expect(Math.max(...wall.map((p) => p[1]))).toBeCloseTo(2.6);
  });

  it('shrinks the box, stands it on the floor, flips z', () => {
    const box = pts.slice(4);
    expect(Math.min(...box.map((p) => p[1]))).toBe(0);
    expect(Math.max(...box.map((p) => p[1]))).toBeCloseTo(0.5 - OBSTACLE_SHRINK_M);
    expect(Math.min(...box.map((p) => p[2]))).toBeCloseTo(1.4 + OBSTACLE_SHRINK_M);
    expect(Math.max(...box.map((p) => p[2]))).toBeCloseTo(2 - OBSTACLE_SHRINK_M);
  });

  it('is on unless switched off in the address', () => {
    expect(roomOcclusionWanted('')).toBe(true);
    expect(roomOcclusionWanted('?armap=1&armapOcclusion=0')).toBe(false);
  });
});
