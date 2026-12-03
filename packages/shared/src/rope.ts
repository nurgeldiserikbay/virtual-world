/**
 * Garlands, tinsel and "rain" sold by length and hung point by point.
 *
 * Such an item is a floor placement whose `state` holds the bought length and
 * the attachment points (space coordinates). Each span between two points
 * uses its straight distance times (1 + slack); what is left of the length
 * hangs down from the last point.
 */
import type { ItemDef, RopeSpec, Vec3 } from './types.js';

/**
 * An attachment point in space coordinates. A point pinned on an item (a
 * tree's branch, a table) also remembers where it is on that item, so the
 * garland follows when the item moves.
 */
export interface RopePoint extends Vec3 {
  on?: string;
  /** Position in the item's own frame (relative to its origin, unrotated). */
  rel?: Vec3;
}

export interface RopeState {
  /** Bought length, metres (one of the item's lengths). */
  length: number;
  /** Attachment points in space coordinates, at least two. */
  points: RopePoint[];
  /** Extra length of each span over its straight distance (0.02 = almost tight). */
  slack: number[];
  /** Whether the unused end hangs down (default) or is tucked away. */
  tail?: boolean;
}

export const ROPE_MAX_POINTS = 24;
export const ROPE_MIN_SLACK = 0.02;
export const ROPE_MAX_SLACK = 0.6;
/** Highest an attachment point may be (metres above the floor). */
export const ROPE_MAX_HEIGHT = 4;

export function ropeSpec(def: ItemDef | undefined): RopeSpec | null {
  return (def?.components?.rope as RopeSpec | undefined) ?? null;
}

export function isRopeItem(def: ItemDef | undefined): boolean {
  return ropeSpec(def) !== null;
}

export function ropePrice(def: ItemDef, length: number): number {
  const spec = ropeSpec(def);
  return spec ? Math.ceil(spec.pricePerM * length) : def.price;
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Length a span takes: its straight distance plus the sag. */
export function spanLength(a: Vec3, b: Vec3, slack: number): number {
  return dist(a, b) * (1 + slack);
}

/** Length taken by all spans of a rope. */
export function ropeUsed(points: readonly Vec3[], slack: readonly number[]): number {
  let used = 0;
  for (let i = 1; i < points.length; i++) used += spanLength(points[i - 1]!, points[i]!, slack[i - 1] ?? ROPE_MIN_SLACK);
  return used;
}

/**
 * Where the points are now: a point pinned on an item that still stands
 * follows it; others stay where they were hung.
 */
export function resolveRopePoints(
  s: RopeState,
  placeOf: (id: string) => { pos: Vec3; yaw: number } | null,
): Vec3[] {
  return s.points.map((p) => {
    const t = p.on && p.rel ? placeOf(p.on) : null;
    if (!t || !p.rel) return { x: p.x, y: p.y, z: p.z };
    const c = Math.cos(t.yaw);
    const sn = Math.sin(t.yaw);
    return { x: t.pos.x + p.rel.x * c + p.rel.z * sn, y: t.pos.y + p.rel.y, z: t.pos.z - p.rel.x * sn + p.rel.z * c };
  });
}

/** Why a rope cannot be hung like this, or null when it can. */
export function ropeProblem(def: ItemDef, state: unknown, radiusM: number): string | null {
  const spec = ropeSpec(def);
  if (!spec) return 'not_a_rope';
  const s = state as Partial<RopeState> | null;
  if (!s || typeof s.length !== 'number' || !Array.isArray(s.points) || !Array.isArray(s.slack)) return 'bad_rope';
  if (!spec.lengths.includes(s.length)) return 'bad_length';
  if (s.points.length < 2 || s.points.length > ROPE_MAX_POINTS) return 'bad_points';
  if (s.slack.length !== s.points.length - 1) return 'bad_points';
  for (const p of s.points) {
    if (!p || ![p.x, p.y, p.z].every((n) => typeof n === 'number' && Number.isFinite(n))) return 'bad_points';
    if (p.y < -0.05 || p.y > ROPE_MAX_HEIGHT || Math.hypot(p.x, p.z) > radiusM) return 'out_of_radius';
  }
  for (const k of s.slack) if (typeof k !== 'number' || !(k >= ROPE_MIN_SLACK - 1e-6 && k <= ROPE_MAX_SLACK + 1e-6)) return 'bad_slack';
  if (ropeUsed(s.points, s.slack) > s.length + 0.01) return 'too_short';
  return null;
}

/** The state with only the known fields, numbers rounded to millimetres. */
export function cleanRopeState(s: RopeState): RopeState {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return {
    length: s.length,
    points: s.points.map((p) => ({
      x: r(p.x),
      y: r(p.y),
      z: r(p.z),
      ...(p.on && p.rel ? { on: String(p.on).slice(0, 100), rel: { x: r(p.rel.x), y: r(p.rel.y), z: r(p.rel.z) } } : {}),
    })),
    slack: s.slack.map((k) => Math.round(k * 1000) / 1000),
    ...(s.tail === false ? { tail: false } : {}),
  };
}
