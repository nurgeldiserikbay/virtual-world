/**
 * Trees seen together.
 *
 * When one phone has two trees standing exactly at once (each found by the
 * camera or its QR marker), it knows exactly where one stands from the other.
 * That is a LINK. Once two different players have seen the same link (to a
 * few centimetres), it is trusted: from then on finding one tree puts every
 * tree linked to it exactly in place too, with no search of its own. Little
 * by little the trees of one place share one map.
 *
 * A wrong find can't spread this way: one observation is never trusted, and
 * two observations have to agree. Trees on different floors are never seen
 * together, so they never link.
 */
import { rotateY } from './math.js';

/** Where a tree's frame stands in another frame: position, and turn about the vertical. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** One player's sighting: where tree `b` stands in tree `a`'s frame. */
export interface LinkObservation {
  observer: string;
  pose: Pose;
}

/** Two observations agree when they are this close. */
export const LINK_AGREE_M = 0.12;
export const LINK_AGREE_RAD = (4 * Math.PI) / 180;
/** Different players who must have seen a link the same way before it is trusted. */
export const LINK_MIN_OBSERVERS = 2;
/** Trees further apart than this are never linked (no one sees both exactly). */
export const LINK_MAX_M = 60;

/** `q` in `p`'s frame, put into the frame `p` is in. */
export function compose(p: Pose, q: Pose): Pose {
  const t = rotateY({ x: q.x, y: q.y, z: q.z }, p.yaw);
  return { x: p.x + t.x, y: p.y + t.y, z: p.z + t.z, yaw: wrap(p.yaw + q.yaw) };
}

/** The frame `p` came from, seen from `p`. */
export function invert(p: Pose): Pose {
  const t = rotateY({ x: -p.x, y: -p.y, z: -p.z }, -p.yaw);
  return { ...t, yaw: wrap(-p.yaw) };
}

/** Where `b` stands in `a`'s frame, both given in the same frame. */
export function relative(a: Pose, b: Pose): Pose {
  return compose(invert(a), b);
}

export function posesAgree(p: Pose, q: Pose, m = LINK_AGREE_M, rad = LINK_AGREE_RAD): boolean {
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= m && Math.abs(wrap(p.yaw - q.yaw)) <= rad;
}

/**
 * The trusted pose of a link, or null: the largest group of observations from
 * different observers that agree with each other, if it has at least
 * {@link LINK_MIN_OBSERVERS}, averaged.
 */
export function trustedLink(obs: readonly LinkObservation[]): Pose | null {
  let best: LinkObservation[] = [];
  for (const o of obs) {
    const group = obs.filter((x) => posesAgree(o.pose, x.pose));
    const observers = new Set(group.map((g) => g.observer));
    if (observers.size > new Set(best.map((g) => g.observer)).size) best = group;
  }
  if (new Set(best.map((g) => g.observer)).size < LINK_MIN_OBSERVERS) return null;
  const n = best.length;
  const s = best.reduce((a, g) => ({ x: a.x + g.pose.x, y: a.y + g.pose.y, z: a.z + g.pose.z, sin: a.sin + Math.sin(g.pose.yaw), cos: a.cos + Math.cos(g.pose.yaw) }), { x: 0, y: 0, z: 0, sin: 0, cos: 0 });
  return { x: s.x / n, y: s.y / n, z: s.z / n, yaw: Math.atan2(s.sin, s.cos) };
}

/** The same link stored one way round: smaller id first, pose of the larger in its frame. */
export function linkKey(a: string, b: string, poseOfBInA: Pose): { a: string; b: string; pose: Pose } {
  return a < b ? { a, b, pose: poseOfBInA } : { a: b, b: a, pose: invert(poseOfBInA) };
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
