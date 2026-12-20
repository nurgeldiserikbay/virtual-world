import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Ray } from '@babylonjs/core/Culling/ray';
import type { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Color3 } from '@babylonjs/core/Maths/math.color';
import type { WorldTrackingState } from '@ar-map/sdk-web/world-tracking';

export type ModeKind = 'ar' | 'slam' | 'armap' | 'camera' | '3d' | 'room';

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
  /**
   * The real surface under the aim with its normal (AR only): the floor, a
   * table top or a wall, as the phone's AR found it.
   */
  surfaceHit?(): { point: Vector3; normal: Vector3 } | null;
  /**
   * The player says a wall stands at `p`, where it meets the floor (a plain
   * wall gives the tracker nothing to see). Modes that can't use it don't have it.
   */
  markWall?(p: Vector3): 'placed' | 'straightened';
  /** The player moves the wall through `point` towards the room by `by` metres (away: below zero). */
  nudgeWall?(point: Vector3, normal: Vector3, by: number): void;
  /** How many points the wall search has, for reports. */
  wallPoints?(): number;
  /** How the real surroundings are lit, so items match them (AR and camera modes). */
  light?(): LightReading | null;
  /**
   * Real-world tracking now, in the ar-map platform's one vocabulary
   * (WorldTrackingMonitor): initializing, tracking, limited, lost. Modes
   * without world tracking (plain camera, 3D) don't have it.
   */
  worldTracking?(): WorldTrackingState;
  /**
   * The real floor at a world point within `radiusM`, as the platform's room
   * geometry sees it: free, blocked by a real thing (a sofa, a wall), or not
   * seen well enough to tell. Modes without room geometry don't have it.
   */
  realFloor?(p: Vector3, radiusM: number): 'free' | 'blocked' | 'unknown';
  /**
   * Whether the items' place on the screen can be trusted now. False: they are
   * hidden and nothing can be put down. Modes without it are trusted unless
   * `worldTracking` says lost.
   */
  contentVisible?(): boolean;
  /** The camera stopped for good while playing (taken by another app, unplugged, permission withdrawn). */
  onCameraLost?: (() => void) | null;
  /** Called on a tap that is not on the UI. */
  onTap: (() => void) | null;
  dispose(): void;
}

/** Items are shown and can be put down only while the view knows where the phone is. */
export function canTrustPose(mode: Pick<ViewMode, 'contentVisible' | 'worldTracking'> | null): boolean {
  if (!mode) return true;
  return mode.contentVisible ? mode.contentVisible() : mode.worldTracking?.() !== 'lost';
}

export function rayFloorIntersection(ray: Ray, floorY: number): Vector3 | null {
  const dy = ray.direction.y;
  if (dy > -1e-4) return null;
  const t = (floorY - ray.origin.y) / dy;
  if (t < 0 || t > 60) return null;
  return ray.origin.add(ray.direction.scale(t));
}

/** Light of the real world around the player. */
export interface LightReading {
  /** Average colour of the light, normalised so the brightest channel is 1. */
  color: Color3;
  /** Roughly 0 (dark room) .. 1 (daylight). */
  brightness: number;
  /** Direction the main light shines in, when the device knows it. */
  direction?: Vector3;
}

/** One camera picture from AR with where the camera was and how it sees. */
export interface CameraFrame {
  canvas: HTMLCanvasElement;
  /** Camera position and rotation in world space when the picture was taken. */
  position: Vector3;
  rotation: Quaternion;
  /** Pinhole intrinsics in the picture's pixels (y down from the top). */
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  fovY: number;
  light?: number;
}
