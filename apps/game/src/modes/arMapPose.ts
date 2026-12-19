/**
 * Pure helpers of the AR Map mode (no DOM, no Babylon), unit-tested:
 * the ar-map camera pose in this game's world and the field of view of the
 * part of the camera picture the screen shows.
 *
 * Frames. ar-map gives map ← camera in its local convention (right-handed,
 * +Y up, graphics camera looking −Z). The map is the printed marker lying on
 * the floor: origin at its centre, +Y up, floor at y = 0. This game's world is
 * Babylon's default (left-handed, +Y up, cameras look +Z), so the one
 * conversion is the SDK's poseToEngine (S = diag(1,1,−1) on both sides):
 * no axis code of its own here (contract spatial-frames-v1).
 */
import { floorSpot, poseToEngine, profileById, type RigidPose, type RoomGeometry } from '@ar-map/sdk-web';

export interface EnginePose {
  position: [number, number, number];
  /** Babylon quaternion (x, y, z, w). */
  rotation: [number, number, number, number];
}

/** The game camera for an ar-map camera pose; null when there is none. */
export function cameraInWorld(mapFromCamera: RigidPose | null): EnginePose | null {
  if (!mapFromCamera) return null;
  const p = poseToEngine(mapFromCamera);
  return { position: [p.t[0], p.t[1], p.t[2]], rotation: [p.q[0], p.q[1], p.q[2], p.q[3]] };
}

/**
 * Vertical field of view (radians) of what the screen shows of the camera
 * picture, for a Babylon camera with a vertical FOV. The picture is shown with
 * object-fit: cover, so either its sides or its top and bottom are cut.
 * fy is the focal length in pixels of a picture `imageH` pixels high (the
 * tracker's processing size); the video is videoW × videoH.
 */
export function screenFovY(fy: number, imageH: number, video: { w: number; h: number }, screen: { w: number; h: number }): number {
  if (!(fy > 0 && imageH > 0 && video.w > 0 && video.h > 0 && screen.w > 0 && screen.h > 0)) return 1.05;
  const halfTan = imageH / 2 / fy;
  const scale = Math.max(screen.w / video.w, screen.h / video.h);
  const shownShare = Math.min(1, screen.h / (video.h * scale));
  return 2 * Math.atan(halfTan * shownShare);
}

/** What the player is asked to do, by tracker state (keys of the i18n dictionaries). */
export type ArMapHint = 'armap.find' | 'armap.calibrate' | 'armap.lost' | null;

export function hintFor(state: 'initializing' | 'tracking' | 'limited' | 'lost', intrinsics: 'fixed' | 'estimated' | 'prior' | 'calibrating'): ArMapHint {
  if (state === 'initializing') return intrinsics === 'calibrating' ? 'armap.calibrate' : 'armap.find';
  if (state === 'lost') return 'armap.lost';
  return null;
}

/**
 * No tracked frame for this long (camera paused by the system, a frozen
 * worker, the page was in the background): the last pose is history, not a
 * pose. The slowest phones still deliver several frames in this time.
 */
export const STALL_MS = 700;

function weakProfile(): { width: number; adaptive: { targetFps: number; startLevel: number } } {
  const { width, targetFps, startLevel } = profileById('redmi-note-13-pro-4g');
  return { width, adaptive: { targetFps, startLevel } };
}

/**
 * Tracking settings for this phone; `weak` is the game's lowest quality tier
 * (A51, Helio G99 and slower). ?armapWidth=<px> compares processing sizes on a phone.
 */
export function trackingSettings(weak: boolean, search = ''): { width?: number; adaptive?: { targetFps: number; startLevel: number } } {
  const width = Number(new URLSearchParams(search).get('armapWidth') ?? NaN);
  return {
    // The platform's profile for the Helio G99; its A51 profile is the same. A hypothesis until measured on them.
    ...(weak ? weakProfile() : {}),
    ...(width >= 240 && width <= 640 ? { width } : {}),
  };
}

/** What the platform's room geometry says about the real floor at a spot. */
export type RealFloor = 'free' | 'blocked' | 'unknown';

/**
 * The real floor at a world point (this game's axes) within `radiusM`, from
 * the room geometry ar-map built from its tracking map. The map and the
 * world differ only by the z flip of poseToEngine. No geometry yet: unknown.
 */
export function realFloorAt(g: RoomGeometry | null, worldX: number, worldZ: number, radiusM: number): RealFloor {
  if (!g) return 'unknown';
  return floorSpot(g, worldX, -worldZ, radiusM);
}
