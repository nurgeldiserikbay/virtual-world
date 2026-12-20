/**
 * A sparse grid of points from the phone's depth map, for finding walls
 * (room/wallFinder.ts). ARCore itself builds no plane on a plain wall, and a
 * single depth reading under the aim comes and goes; many readings gathered
 * while the player looks around give the whole wall, and it stays known.
 */
import type { Camera } from '@babylonjs/core/Cameras/camera';
import { DEPTH_MIN_M, pointAt, sameSurface, type DepthFn } from './arDepth';
import type { EnginePoint } from '../room/wallFinder';

const COLS = 9;
const ROWS = 16;
/** Depth gets coarse with distance: beyond this its points bend walls. */
const MAX_M = 4;
/** Readings within one such cube are one point. */
const CELL_M = 0.1;

/** Same cube, same id: looking at one place for long adds nothing. */
export function cellId(x: number, y: number, z: number): number {
  const k = (v: number): number => (Math.round(v / CELL_M) + 512) & 1023;
  return k(x) * 1048576 + k(y) * 1024 + k(z) + 1;
}

export function depthPoints(cam: Camera, depthAt: DepthFn, floorY: number): EnginePoint[] {
  const out: EnginePoint[] = [];
  const read = (x: number, y: number): number => {
    try {
      const d = depthAt(x, y);
      return Number.isFinite(d) ? d : 0;
    } catch {
      return 0;
    }
  };
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const x = (c + 0.5) / COLS;
      const y = (r + 0.5) / ROWS;
      const d = read(x, y);
      // On an edge the map blends near and far into points that hang in the air.
      if (d < DEPTH_MIN_M || d > MAX_M || !sameSurface(d, read(x + 0.02, y)) || !sameSurface(d, read(x, y + 0.02))) continue;
      const p = pointAt(cam, x, y, d);
      const h = p.y - floorY;
      out.push({ id: cellId(p.x, h, p.z), confidence: 1, position: { x: p.x, y: h, z: p.z } });
    }
  }
  return out;
}
