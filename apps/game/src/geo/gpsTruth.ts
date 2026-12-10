/**
 * How wrong is this phone's GPS, really? Phones report an accuracy ("±5 m"),
 * but cheap ones often understate it. When a tree is found exactly by the
 * camera, the player's position relative to that tree is known to centimetres;
 * where the GPS says the player is then, compared with the tree's map spot,
 * shows the GPS error of this moment.
 *
 * The tree's own map spot was itself measured by GPS once, so one sample
 * says little. The server collects samples of many players at the same tree:
 * their median is where the GPS of all of them points to (the tree's spot's
 * own error cancels out), and each sample's distance from it is that
 * phone's real error. Per phone model, real error against reported accuracy
 * is what later weighs players' GPS against each other.
 *
 * No position is sent: only the error vector relative to the tree's spot (metres).
 */
import { geoToLocal, type Anchor } from '@vw/shared';

export interface GpsTruthInput {
  /** The tree's saved map spot. */
  anchor: Pick<Anchor, 'lat' | 'lng'>;
  /** This phone's GPS reading now. */
  gps: { lat: number; lng: number; accuracyM: number; at: number };
  /** Where the tree's frame origin stands in the session (from the camera find). */
  treeOrigin: { x: number; z: number };
  /** The camera in the session. */
  cam: { x: number; z: number };
  /** Camera yaw in the session (radians) and the compass heading now (degrees, null when unknown). */
  camYaw: number;
  headingDeg: number | null;
  now: number;
}

export interface GpsTruthSample {
  /** Where the GPS puts the tree's spot, relative to its saved spot: east, north (m). */
  dE: number;
  dN: number;
  /** Accuracy the phone reported. */
  acc: number;
  /** How far the player stood from the tree's origin (m): more = more compass error in the sample. */
  dist: number;
}

/** Readings older than this don't describe "now". */
const MAX_AGE_MS = 5000;
/** Reported accuracy beyond this: the phone has no real fix (indoors, no sky). */
const MAX_ACC_M = 100;
/** Without a compass the offset to the tree can't be turned to east/north: only right next to it. */
const NO_COMPASS_MAX_M = 2;
/** With a compass (±10°) the offset is fine up to here (an error of ~1 m at most). */
const COMPASS_MAX_M = 6;

export function gpsTruthSample(i: GpsTruthInput): GpsTruthSample | null {
  if (i.now - i.gps.at > MAX_AGE_MS || !(i.gps.accuracyM > 0) || i.gps.accuracyM > MAX_ACC_M) return null;
  // The player's offset from the tree, in the session frame.
  const ox = i.cam.x - i.treeOrigin.x;
  const oz = i.cam.z - i.treeOrigin.z;
  const dist = Math.hypot(ox, oz);
  let e = 0;
  let n = 0;
  if (i.headingDeg === null) {
    if (dist > NO_COMPASS_MAX_M) return null;
  } else {
    if (dist > COMPASS_MAX_M) return null;
    // Session → east/north: the camera looks along camYaw in the session and along headingDeg on the map.
    const a = i.headingDeg * (Math.PI / 180) - i.camYaw;
    e = ox * Math.cos(a) + oz * Math.sin(a);
    n = -ox * Math.sin(a) + oz * Math.cos(a);
  }
  // Where the GPS puts the player, minus where the player stands from the tree: where the GPS puts the tree.
  const g = geoToLocal(i.anchor, i.gps);
  const round = (v: number) => Math.round(v * 10) / 10;
  return { dE: round(g.x - e), dN: round(g.z - n), acc: Math.round(i.gps.accuracyM * 10) / 10, dist: round(dist) };
}

/** One sample per tree in this time, at most this many per tree in a visit. */
export const SAMPLE_EVERY_MS = 45_000;
export const SAMPLES_PER_TREE = 6;

/** Remembers which trees were sampled when, so a long visit doesn't flood the server. */
export class GpsTruthLimiter {
  private readonly last = new Map<string, { at: number; n: number }>();

  allow(treeId: string, now: number): boolean {
    const s = this.last.get(treeId);
    if (s && (now - s.at < SAMPLE_EVERY_MS || s.n >= SAMPLES_PER_TREE)) return false;
    this.last.set(treeId, { at: now, n: (s?.n ?? 0) + 1 });
    return true;
  }
}
