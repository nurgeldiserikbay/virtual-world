import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Ray } from '@babylonjs/core/Culling/ray';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';

export type ModeKind = 'ar' | 'camera' | '3d';

/**
 * How the player looks at the scene. The game logic only talks to this
 * interface, so placement works the same in AR, in the camera+gyro mode and
 * in the plain 3D view.
 */
export interface ViewMode {
  readonly kind: ModeKind;
  readonly camera: Camera;
  /** True when aiming is done with the screen centre (crosshair), not a pointer. */
  readonly aimsWithCentre: boolean;
  /** Real-world tracking: the scene must be aligned with the GPS anchor. */
  readonly needsAnchor: boolean;
  /** Ray used to aim: from the pointer in 3D, from the screen centre otherwise. */
  aimRay(): Ray;
  /** World-space point on the floor the player aims at, if any. */
  floorPoint(): Vector3 | null;
  /** Height of the floor in world space (found by AR, 0 otherwise). */
  floorY(): number;
  /** Called on a tap that is not on the UI. */
  onTap: (() => void) | null;
  dispose(): void;
}

export function rayFloorIntersection(ray: Ray, floorY: number): Vector3 | null {
  const dy = ray.direction.y;
  if (dy > -1e-4) return null;
  const t = (floorY - ray.origin.y) / dy;
  if (t < 0 || t > 60) return null;
  return ray.origin.add(ray.direction.scale(t));
}
