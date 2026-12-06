import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { RoomPose, Vec3 } from '@vw/shared';

/**
 * Geometry of the room setup. "World" is the AR session's space (stable for
 * one session only); "local" is the space's own frame under the scene root,
 * which is what gets saved. The root only turns about the vertical axis.
 */

export interface RootPose {
  pos: Vector3;
  yaw: number;
}

export function rootMatrix(r: RootPose): Matrix {
  return Matrix.Compose(Vector3.One(), Quaternion.FromEulerAngles(0, r.yaw, 0), r.pos);
}

export function poseMatrix(p: { pos: Vec3; rot: [number, number, number, number] }): Matrix {
  return Matrix.Compose(Vector3.One(), new Quaternion(p.rot[0], p.rot[1], p.rot[2], p.rot[3]), new Vector3(p.pos.x, p.pos.y, p.pos.z));
}

export function matrixPose(m: Matrix): RoomPose {
  const s = new Vector3();
  const q = new Quaternion();
  const t = new Vector3();
  m.decompose(s, q, t);
  q.normalize();
  return { pos: { x: t.x, y: t.y, z: t.z }, rot: [q.x, q.y, q.z, q.w] };
}

/** A pose in world space → the same pose in the root's frame. */
export function worldToLocal(world: Matrix, root: RootPose): Matrix {
  return world.multiply(rootMatrix(root).invert());
}

export function localToWorld(local: Matrix, root: RootPose): Matrix {
  return local.multiply(rootMatrix(root));
}

export function pointToLocal(p: Vector3, root: RootPose): Vec3 {
  const v = Vector3.TransformCoordinates(p, rootMatrix(root).invert());
  return { x: v.x, y: v.y, z: v.z };
}

/** Heading of a horizontal direction: 0 along +z, growing towards +x (like rotation.y). */
export function heading(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

/**
 * Where the root must be so that the saved floor points a, b (local) land on
 * the points A, B the player just tapped (world).
 */
export function rootFromTwoPoints(a: Vec3, b: Vec3, A: Vector3, B: Vector3): RootPose & { stretch: number } {
  const yaw = heading(B.x - A.x, B.z - A.z) - heading(b.x - a.x, b.z - a.z);
  const ra = Vector3.TransformCoordinates(new Vector3(a.x, a.y, a.z), Matrix.RotationY(yaw));
  const lenLocal = Math.hypot(b.x - a.x, b.z - a.z);
  const lenWorld = Math.hypot(B.x - A.x, B.z - A.z);
  return {
    pos: new Vector3(A.x - ra.x, A.y - ra.y, A.z - ra.z),
    yaw: normAngle(yaw),
    stretch: lenLocal > 1e-3 ? lenWorld / lenLocal : 0,
  };
}

/** Where the root must be so that the saved marker pose (local) matches the marker seen now (world). */
export function rootFromMarker(markerLocal: Matrix, markerWorld: Matrix): RootPose {
  // markerWorld = markerLocal * root  →  root = markerLocal⁻¹ * markerWorld
  const root = markerLocal.clone().invert().multiply(markerWorld);
  const s = new Vector3();
  const q = new Quaternion();
  const t = new Vector3();
  root.decompose(s, q, t);
  // Keep only the turn about the vertical axis: take where root's +z points.
  const fwd = Vector3.TransformNormal(Vector3.Forward(), root);
  return { pos: t, yaw: heading(fwd.x, fwd.z) };
}

export function normAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** Camera pinhole model of one picture. */
export interface PixelCamera {
  position: Vector3;
  rotation: Quaternion;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
}

/** World-space ray through a pixel (x right, y down from the top-left). */
export function pixelRay(cam: PixelCamera, u: number, v: number): { origin: Vector3; dir: Vector3 } {
  const local = new Vector3((u - cam.cx) / cam.fx, -(v - cam.cy) / cam.fy, 1);
  const dir = local.rotateByQuaternionToRef(cam.rotation, new Vector3()).normalize();
  return { origin: cam.position.clone(), dir };
}

export function rayPlane(origin: Vector3, dir: Vector3, point: Vector3, normal: Vector3): Vector3 | null {
  const d = Vector3.Dot(dir, normal);
  if (Math.abs(d) < 1e-6) return null;
  const t = Vector3.Dot(point.subtract(origin), normal) / d;
  if (t <= 0) return null;
  return origin.add(dir.scale(t));
}

/**
 * Pose of a square marker from its four corners in world space (top-left,
 * top-right, bottom-right, bottom-left as printed) and the wall's normal
 * pointing towards the viewer. x — along the top edge, y — out of the wall.
 */
export function markerPose(corners: Vector3[], normal: Vector3): { matrix: Matrix; size: number } {
  const [tl, tr, br, bl] = corners as [Vector3, Vector3, Vector3, Vector3];
  const centre = tl.add(tr).add(br).add(bl).scale(0.25);
  const n = normal.normalizeToNew();
  let x = tr.subtract(tl).add(br.subtract(bl));
  x = x.subtract(n.scale(Vector3.Dot(x, n))).normalize();
  const z = Vector3.Cross(x, n).normalize();
  const rot = Quaternion.RotationQuaternionFromAxis(x, n, z);
  const size = (Vector3.Distance(tl, tr) + Vector3.Distance(tr, br) + Vector3.Distance(br, bl) + Vector3.Distance(bl, tl)) / 4;
  return { matrix: Matrix.Compose(Vector3.One(), rot, centre), size };
}

/** Average of several marker sightings: centres averaged, axes averaged and re-squared. */
export function averageMarker(ms: Matrix[]): Matrix {
  const c = new Vector3();
  const xs = new Vector3();
  const ns = new Vector3();
  for (const m of ms) {
    c.addInPlace(m.getTranslation());
    xs.addInPlace(Vector3.TransformNormal(Vector3.Right(), m));
    ns.addInPlace(Vector3.TransformNormal(Vector3.Up(), m));
  }
  c.scaleInPlace(1 / ms.length);
  const n = ns.normalize();
  const x = xs.subtract(n.scale(Vector3.Dot(xs, n))).normalize();
  const z = Vector3.Cross(x, n).normalize();
  return Matrix.Compose(Vector3.One(), Quaternion.RotationQuaternionFromAxis(x, n, z), c);
}
