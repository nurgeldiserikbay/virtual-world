/**
 * Real walls and furniture hide the decorations behind them in the AR Map
 * mode. The platform's room geometry (ar-map room-geometry-v0: wall planes
 * and obstacle boxes from its tracking map) becomes one invisible mesh that
 * writes only depth, drawn before everything else: a decoration behind a
 * real sofa is not drawn, so the camera picture of the sofa shows through.
 *
 * Pure geometry here (no Babylon), unit-tested; the mesh is made in arMap.ts.
 * The map and this game's world differ only by the z flip of poseToEngine.
 */
import type { RoomGeometry } from '@ar-map/sdk-web';

/** Walls are pushed back this far (m): a wall seen a few cm too close must not cut a tree standing by it. */
export const WALL_BACKOFF_M = 0.06;
/** Obstacle boxes shrink this much on each side (m), for the same reason. */
export const OBSTACLE_SHRINK_M = 0.03;
/** A wall without a ceiling reading goes this high above the floor. */
const DEFAULT_WALL_TOP_M = 2.5;

export interface OccluderMesh {
  /** World positions (x, y, z), this game's axes. */
  positions: number[];
  indices: number[];
  walls: number;
  boxes: number;
}

export function occluderMesh(g: RoomGeometry): OccluderMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const floor = g.floor?.y ?? 0;
  const top = g.ceiling ? g.ceiling.y : floor + DEFAULT_WALL_TOP_M;
  // Map (x, y, z) → world (x, y, −z).
  const v = (x: number, y: number, z: number): number => {
    positions.push(x, y, -z);
    return positions.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
  let walls = 0;
  for (const w of g.walls) {
    const [nx, nz] = w.normal;
    const bx = -nx * WALL_BACKOFF_M;
    const bz = -nz * WALL_BACKOFF_M;
    const ax = w.from[0] + bx;
    const az = w.from[1] + bz;
    const cx = w.to[0] + bx;
    const cz = w.to[1] + bz;
    quad(v(ax, floor, az), v(cx, floor, cz), v(cx, top, cz), v(ax, top, az));
    walls++;
  }
  let boxes = 0;
  for (const o of g.obstacles) {
    const s = OBSTACLE_SHRINK_M;
    const x0 = o.min[0] + s;
    const x1 = o.max[0] - s;
    const z0 = o.min[2] + s;
    const z1 = o.max[2] - s;
    const y0 = floor;
    const y1 = o.max[1] - s;
    if (!(x1 > x0 && z1 > z0 && y1 > y0)) continue;
    const c = [
      v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1),
      v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1),
    ] as const;
    quad(c[4], c[5], c[6], c[7]); // top
    quad(c[0], c[1], c[5], c[4]);
    quad(c[1], c[2], c[6], c[5]);
    quad(c[2], c[3], c[7], c[6]);
    quad(c[3], c[0], c[4], c[7]);
    boxes++;
  }
  return { positions, indices, walls, boxes };
}

/** On unless the address says ?armapOcclusion=0 (for comparing on a phone). */
export function roomOcclusionWanted(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('armapOcclusion') !== '0';
}
