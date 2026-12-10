/**
 * Where the aim meets anything solid, from the phone's depth map (ARCore
 * Depth through WebXR depth sensing): a sofa's back, an armchair, a curtain,
 * a plain wall the hit test can't build a plane on.
 *
 * Five depth readings around the screen centre give the point and the way its
 * surface faces. Cheap: five lookups per frame on the CPU depth buffer.
 */
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Camera } from '@babylonjs/core/Cameras/camera';

/** Depth in metres at a point of the view, x right and y down, both 0..1. 0 when unknown. */
export type DepthFn = (x: number, y: number) => number;

export interface DepthHit {
  point: Vector3;
  normal: Vector3;
  /** Distance from the camera along the aim. */
  distance: number;
  at: number;
}

/** How far around the centre the neighbours are read, as a fraction of the view. */
const STEP = 0.03;
/** Readings outside this range are noise (too close) or too coarse to aim at. */
export const DEPTH_MIN_M = 0.15;
export const DEPTH_MAX_M = 5;
/** A neighbour further than this (relative) from the centre is across an edge: not the same surface. */
const EDGE_JUMP = 0.15;
/** Readings this close to the last one are the same spot: smoothed instead of replaced. */
const SAME_SPOT_M = 0.08;

/** The camera that actually renders the AR view (the rig's), with its matrices. */
function viewCamera(cam: Camera): Camera {
  return (cam as Camera & { rigCameras?: Camera[] }).rigCameras?.[0] ?? cam;
}

/** World-space point at depth `d` (along the camera's forward axis) seen at view point (x, y). */
export function pointAt(cam: Camera, x: number, y: number, d: number): Vector3 {
  const c = viewCamera(cam);
  const view = c.getViewMatrix();
  const proj = c.getProjectionMatrix();
  const near = Vector3.Unproject(new Vector3(x, y, 0), 1, 1, Matrix.IdentityReadOnly, view, proj);
  const far = Vector3.Unproject(new Vector3(x, y, 1), 1, 1, Matrix.IdentityReadOnly, view, proj);
  const dir = far.subtract(near).normalize();
  const origin = c.globalPosition;
  const fwd = c.getDirection(Vector3.Forward(c.getScene().useRightHandedSystem));
  const cos = Vector3.Dot(dir, fwd);
  return origin.add(dir.scale(d / Math.max(0.2, cos)));
}

/** True when neighbour depth `n` lies on the same surface as the centre depth `c`. */
export function sameSurface(c: number, n: number): boolean {
  return n >= DEPTH_MIN_M && Math.abs(n - c) <= EDGE_JUMP * c + 0.02;
}

/**
 * The surface's normal from the centre point and its neighbours (left, right,
 * up, down; null where across an edge), turned to face the camera. Without a
 * usable pair in either direction the surface is taken to face the camera.
 */
export function normalFrom(
  center: Vector3,
  left: Vector3 | null,
  right: Vector3 | null,
  up: Vector3 | null,
  down: Vector3 | null,
  camPos: Vector3,
): Vector3 {
  const h = left && right ? right.subtract(left) : right ? right.subtract(center) : left ? center.subtract(left) : null;
  const v = up && down ? down.subtract(up) : down ? down.subtract(center) : up ? center.subtract(up) : null;
  const toCam = camPos.subtract(center).normalize();
  if (!h || !v) return toCam;
  const n = Vector3.Cross(h, v);
  if (n.lengthSquared() < 1e-10) return toCam;
  n.normalize();
  return Vector3.Dot(n, toCam) < 0 ? n.scale(-1) : n;
}

/** Reads the depth map around the aim and keeps a steady estimate of what is there. */
export class DepthAim {
  last: DepthHit | null = null;

  /** Called once per XR frame with that frame's depth lookup. */
  sample(cam: Camera, depthAt: DepthFn, now = performance.now()): void {
    const read = (x: number, y: number): number => {
      try {
        const d = depthAt(x, y);
        return Number.isFinite(d) ? d : 0;
      } catch {
        return 0;
      }
    };
    const dc = read(0.5, 0.5);
    if (dc < DEPTH_MIN_M || dc > DEPTH_MAX_M) return;
    const at = (x: number, y: number): Vector3 | null => {
      const d = read(x, y);
      return sameSurface(dc, d) ? pointAt(cam, x, y, d) : null;
    };
    const center = pointAt(cam, 0.5, 0.5, dc);
    const c = viewCamera(cam);
    const camPos = c.globalPosition;
    const normal = normalFrom(center, at(0.5 - STEP, 0.5), at(0.5 + STEP, 0.5), at(0.5, 0.5 - STEP), at(0.5, 0.5 + STEP), camPos);
    const distance = Vector3.Distance(camPos, center);
    const prev = this.last;
    if (prev && now - prev.at < 300 && Vector3.Distance(prev.point, center) < SAME_SPOT_M) {
      // The depth map flickers a little from frame to frame: average with the last reading.
      center.addInPlace(prev.point).scaleInPlace(0.5);
      normal.addInPlace(prev.normal).normalize();
    }
    this.last = { point: center, normal, distance, at: now };
  }

  /** The latest reading, if it is fresh. */
  fresh(maxAgeMs: number, now = performance.now()): DepthHit | null {
    return this.last && now - this.last.at <= maxAgeMs ? this.last : null;
  }
}

/**
 * Which of the two the aim is on: the hit test is exact on the planes it
 * knows, the depth map sees everything but coarser. Depth wins when it sees
 * something clearly nearer (a sofa in front of the wall), or when the hit
 * test has nothing.
 */
export function pickSurface<T extends { point: Vector3; normal: Vector3 }>(
  hit: T | null,
  hitDistance: number,
  depth: DepthHit | null,
): { point: Vector3; normal: Vector3 } | null {
  if (!depth) return hit;
  if (!hit) return depth;
  return depth.distance < hitDistance - Math.max(0.1, hitDistance * 0.08) ? depth : hit;
}
