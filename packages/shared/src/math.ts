import type { Quat, Vec3 } from './types.js';

/** Quaternion for a rotation of `yaw` radians around the vertical (y) axis. */
export function quatFromYaw(yaw: number): Quat {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

/** Rotation around the vertical axis contained in a quaternion, radians. */
export function yawFromQuat(q: Quat): number {
  const [x, y, z, w] = q;
  return Math.atan2(2 * (w * y + z * x), 1 - 2 * (x * x + y * y));
}

/**
 * Rotates a local point around the y axis by `yaw` radians.
 * Same convention as Babylon.js `rotation.y` (left-handed, y up).
 */
export function rotateY(p: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function horizontalLength(p: { x: number; z: number }): number {
  return Math.hypot(p.x, p.z);
}

export const ZERO: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 }) as Vec3;
