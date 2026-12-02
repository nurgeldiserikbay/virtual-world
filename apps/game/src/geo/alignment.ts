import { distanceMeters, geoToLocal, rotateY, type Anchor, type GeoSample } from '@vw/shared';

const DEG = Math.PI / 180;

/** Manual correction made by the player; kept on the device only. */
export interface ManualAlignment {
  yawDeg: number;
  dx: number;
  dz: number;
}

export const NO_MANUAL: ManualAlignment = { yawDeg: 0, dx: 0, dz: 0 };

export interface AlignmentInput {
  /** Bearing of the camera's forward direction in the session (world) frame, radians. */
  camYaw: number;
  /** Compass heading the camera faces at the same moment, degrees. */
  headingDeg: number;
  /** Camera position in the session frame (horizontal). */
  camPos: { x: number; z: number };
  /** Player position in the space frame (ENU, metres from the anchor). */
  playerEnu: { x: number; z: number };
  floorY: number;
  manual: ManualAlignment;
}

export interface RootTransform {
  rotY: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Where to put the space root so that the space (ENU, north = +z) lines up
 * with the real world as seen by the camera.
 *
 * rotateY(v, θ) turns a bearing b into b + θ, so a direction the compass calls
 * `heading` must land on the camera bearing `camYaw`: θ = camYaw − heading.
 * The player's own ENU position must land on the camera position.
 */
export function computeRootTransform(a: AlignmentInput): RootTransform {
  const rotY = a.camYaw - a.headingDeg * DEG + a.manual.yawDeg * DEG;
  const p = rotateY({ x: a.playerEnu.x, y: 0, z: a.playerEnu.z }, rotY);
  return { rotY, x: a.camPos.x - p.x + a.manual.dx, y: a.floorY, z: a.camPos.z - p.z + a.manual.dz };
}

/**
 * Player position relative to the anchor. When the GPS says the player is
 * within the error of the fix, we assume they stand on the anchor: a noisy
 * offset of a few metres is worse than none.
 */
export function playerOffset(anchor: Anchor, fix: GeoSample | null): { x: number; z: number; distanceM: number | null } {
  if (!fix) return { x: 0, z: 0, distanceM: null };
  const d = distanceMeters(anchor, fix);
  const noise = Math.max(3, fix.accuracyM, anchor.accuracyM);
  if (d <= noise) return { x: 0, z: 0, distanceM: d };
  const p = geoToLocal(anchor, fix);
  return { x: p.x, z: p.z, distanceM: d };
}
