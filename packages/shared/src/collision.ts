/**
 * Placement rules and collision checks.
 *
 * The same code runs on the client (to colour the ghost red/green and to snap it)
 * and on the server (the final decision). It has no dependency on the 3D engine:
 * every item is reduced to a simple shape — an oriented box or a vertical cylinder.
 * With up to a few hundred items per space a brute-force pass is fast enough.
 */
import { add, horizontalLength, rotateY, yawFromQuat } from './math.js';
import type { HangCone, ItemDef, Placement, Quat, Vec3 } from './types.js';

/** Items may touch: overlaps smaller than this (metres) are allowed. */
export const CONTACT_TOLERANCE = 0.01;

/**
 * Wrap slots sit on the host's axis at its foot (y = 0); a tiny offset from the
 * axis only sets the turn of what wraps there. Ornament slots are never there.
 */
export function isWrapSlot(s: Vec3): boolean {
  return Math.abs(s.y) < 1e-6 && s.x * s.x + s.z * s.z < 0.02 * 0.02;
}

// ---------- hanging anywhere on a tree ----------

/** Ornaments hang this far outside the cone, on the tips of the branches. */
export const HANG_OUT = 0.03;
/** How far from the cone (metres) a free spot may be and still count as on the tree. */
const HANG_TOLERANCE = 0.06;
/** Ornaments may touch a little: branches hide the overlap. */
const HANG_OVERLAP = 0.85;

/** Radius of the cone at height `y` (0 above the apex). */
export function coneRadius(cone: HangCone, y: number): number {
  return Math.max(0, cone.radius * (1 - (y - cone.baseY) / (cone.apexY - cone.baseY)));
}

/** Smaller trees get smaller ornaments (the renderer scales them the same way). */
export function ornamentScale(treeHeight: number): number {
  return Math.min(1, 0.45 + (0.55 * treeHeight) / 2.2);
}

/** The hanging spot on the cone nearest to a point (in the tree's frame). */
export function snapToCone(cone: HangCone, p: Vec3): Vec3 {
  const y = Math.min(cone.maxY, Math.max(cone.minY, p.y));
  const r = coneRadius(cone, y) + HANG_OUT;
  const h = Math.hypot(p.x, p.z);
  const [ux, uz] = h > 1e-6 ? [p.x / h, p.z / h] : [0, 1];
  return { x: ux * r, y, z: uz * r };
}

/** Whether a spot (in the tree's frame) is on the tree's crown. */
export function onHangCone(cone: HangCone, p: Vec3): boolean {
  if (!(p.y >= cone.minY - 1e-6 && p.y <= cone.maxY + 1e-6)) return false;
  return Math.abs(Math.hypot(p.x, p.z) - (coneRadius(cone, p.y) + HANG_OUT)) <= HANG_TOLERANCE;
}

/**
 * Where on the cone the ray (in the tree's frame) first meets the crown
 * between `minY` and `maxY`, or null when it misses.
 */
export function rayHitsCone(cone: HangCone, o: Vec3, d: Vec3): Vec3 | null {
  // r(y) = A − B·y on the hanging surface (the cone pushed out by HANG_OUT).
  const B = cone.radius / (cone.apexY - cone.baseY);
  const A = B * cone.apexY + HANG_OUT;
  const ra = A - B * o.y;
  const a = d.x * d.x + d.z * d.z - B * B * d.y * d.y;
  const b = 2 * (o.x * d.x + o.z * d.z + ra * B * d.y);
  const c = o.x * o.x + o.z * o.z - ra * ra;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) roots.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const s = Math.sqrt(disc);
    roots.push((-b - s) / (2 * a), (-b + s) / (2 * a));
  }
  roots.sort((p, q) => p - q);
  for (const t of roots) {
    if (t <= 0) continue;
    const p = { x: o.x + t * d.x, y: o.y + t * d.y, z: o.z + t * d.z };
    // The other nappe of the double cone (above the apex) is no tree.
    if (p.y >= cone.minY && p.y <= cone.maxY && A - B * p.y > 0) return p;
  }
  return null;
}

/** About how many ornaments of radius `r` fit on the crown. */
export function hangCapacity(cone: HangCone, r = 0.055): number {
  const r0 = coneRadius(cone, cone.minY);
  const r1 = coneRadius(cone, cone.maxY);
  const slant = Math.hypot(r0 - r1, cone.maxY - cone.minY);
  const area = Math.PI * (r0 + r1) * slant;
  const step = 2 * r * ornamentScale(cone.apexY) * HANG_OVERLAP;
  return Math.floor(area / (step * step));
}

/** True when the item spirals round its host rather than hanging at one spot. */
export function isWrapItem(def: ItemDef): boolean {
  return def.components?.wrap === true;
}

export interface WorldTransform {
  pos: Vec3;
  yaw: number;
}

/** A collider resolved into the space frame. */
export type WorldShape =
  | { kind: 'rect'; cx: number; cz: number; hx: number; hz: number; yaw: number; y0: number; y1: number }
  | { kind: 'circle'; cx: number; cz: number; r: number; y0: number; y1: number };

export type DefLookup = (id: string) => ItemDef | undefined;

export interface CandidatePlacement {
  itemDefId: string;
  parentId: string | null;
  slotIndex: number | null;
  pos: Vec3;
  rot: Quat;
}

export interface SpaceLimits {
  radiusM: number;
  maxItems: number;
}

export type PlaceFailure =
  | 'unknown_item'
  | 'limit_reached'
  | 'max_per_space'
  | 'out_of_radius'
  | 'collision'
  | 'no_parent'
  | 'parent_not_allowed'
  | 'bad_slot'
  | 'slot_taken'
  | 'not_on_surface';

export type PlaceResult = { ok: true } | { ok: false; reason: PlaceFailure; conflictIds?: string[] };

export interface PlaceCheckInput {
  candidate: CandidatePlacement;
  /** Id of the placement being moved; it is not an obstacle for itself. */
  movingId?: string;
  placements: readonly Placement[];
  defs: DefLookup;
  limits: SpaceLimits;
}

const MAX_DEPTH = 8;

/** World transform of a placement, following its chain of parents. */
export function worldTransform(
  p: Pick<Placement, 'parentId' | 'slotIndex' | 'pos' | 'rot' | 'itemDefId'>,
  byId: ReadonlyMap<string, Placement>,
  defs: DefLookup,
  depth = 0,
): WorldTransform | null {
  const ownYaw = yawFromQuat(p.rot);
  if (p.parentId === null) return { pos: { ...p.pos }, yaw: ownYaw };
  if (depth >= MAX_DEPTH) return null;
  const parent = byId.get(p.parentId);
  if (!parent) return null;
  const parentWorld = worldTransform(parent, byId, defs, depth + 1);
  if (!parentWorld) return null;
  let local = p.pos;
  if (p.slotIndex !== null) {
    const slot = defs(parent.itemDefId)?.hangSlots?.[p.slotIndex];
    if (!slot) return null;
    local = slot;
  }
  return { pos: add(parentWorld.pos, rotateY(local, parentWorld.yaw)), yaw: parentWorld.yaw + ownYaw };
}

/** Resolves an item's collider into the space frame. */
export function worldShape(def: ItemDef, t: WorldTransform): WorldShape {
  const c = def.collider;
  const offset = rotateY(c.offset ?? { x: 0, y: 0, z: 0 }, t.yaw);
  const centre = add(t.pos, offset);
  if (c.shape === 'cylinder') {
    return { kind: 'circle', cx: centre.x, cz: centre.z, r: c.radius, y0: centre.y, y1: centre.y + c.height };
  }
  return {
    kind: 'rect',
    cx: centre.x,
    cz: centre.z,
    hx: c.size.x / 2,
    hz: c.size.z / 2,
    yaw: t.yaw,
    y0: centre.y,
    y1: centre.y + c.size.y,
  };
}

function rectAxes(r: Extract<WorldShape, { kind: 'rect' }>): [number, number][] {
  const c = Math.cos(r.yaw);
  const s = Math.sin(r.yaw);
  // Local x axis and local z axis expressed in the world (see rotateY).
  return [
    [c, -s],
    [s, c],
  ];
}

function rectCorners(r: Extract<WorldShape, { kind: 'rect' }>): [number, number][] {
  const [ax, az] = rectAxes(r) as [[number, number], [number, number]];
  const out: [number, number][] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.push([r.cx + ax[0] * r.hx * sx + az[0] * r.hz * sz, r.cz + ax[1] * r.hx * sx + az[1] * r.hz * sz]);
    }
  }
  return out;
}

function project(points: [number, number][], axis: [number, number]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, z] of points) {
    const d = x * axis[0] + z * axis[1];
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

function rectRect(a: Extract<WorldShape, { kind: 'rect' }>, b: Extract<WorldShape, { kind: 'rect' }>, tol: number): boolean {
  const ca = rectCorners(a);
  const cb = rectCorners(b);
  for (const axis of [...rectAxes(a), ...rectAxes(b)]) {
    const [amin, amax] = project(ca, axis);
    const [bmin, bmax] = project(cb, axis);
    if (amax - tol <= bmin || bmax - tol <= amin) return false;
  }
  return true;
}

function circleRect(c: Extract<WorldShape, { kind: 'circle' }>, r: Extract<WorldShape, { kind: 'rect' }>, tol: number): boolean {
  // Move the circle centre into the rectangle's local frame.
  const dx = c.cx - r.cx;
  const dz = c.cz - r.cz;
  const [ax, az] = rectAxes(r) as [[number, number], [number, number]];
  const lx = dx * ax[0] + dz * ax[1];
  const lz = dx * az[0] + dz * az[1];
  const nx = Math.max(-r.hx, Math.min(r.hx, lx));
  const nz = Math.max(-r.hz, Math.min(r.hz, lz));
  return Math.hypot(lx - nx, lz - nz) < c.r - tol;
}

/** True when two shapes overlap by more than the contact tolerance. */
export function shapesOverlap(a: WorldShape, b: WorldShape, tol = CONTACT_TOLERANCE): boolean {
  // Vertical ranges first: a gift on a table does not collide with the table.
  if (a.y1 - tol <= b.y0 || b.y1 - tol <= a.y0) return false;
  if (a.kind === 'circle' && b.kind === 'circle') {
    return Math.hypot(a.cx - b.cx, a.cz - b.cz) < a.r + b.r - tol;
  }
  if (a.kind === 'rect' && b.kind === 'rect') return rectRect(a, b, tol);
  if (a.kind === 'circle' && b.kind === 'rect') return circleRect(a, b, tol);
  return circleRect(b as Extract<WorldShape, { kind: 'circle' }>, a as Extract<WorldShape, { kind: 'rect' }>, tol);
}

/** Horizontal points of a shape's outline used for "fits on the surface" checks. */
function outlinePoints(s: WorldShape): [number, number][] {
  if (s.kind === 'rect') return rectCorners(s);
  const pts: [number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pts.push([s.cx + Math.cos(a) * s.r, s.cz + Math.sin(a) * s.r]);
  }
  return pts;
}

function descendantsOf(id: string, placements: readonly Placement[]): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of placements) {
      if (p.parentId !== null && out.has(p.parentId) && !out.has(p.id)) {
        out.add(p.id);
        grew = true;
      }
    }
  }
  return out;
}

function ancestorsOf(parentId: string | null, byId: ReadonlyMap<string, Placement>): Set<string> {
  const out = new Set<string>();
  let cur = parentId;
  let guard = 0;
  while (cur !== null && guard++ < MAX_DEPTH) {
    out.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  return out;
}

/** A real surface lower than this is the floor itself. */
export const REAL_MIN_SURFACE = 0.12;
/** Highest point of a real wall or shelf an item may be put on, metres above the floor. */
export const REAL_MAX_HEIGHT = 3.2;

/**
 * Checks whether a placement is allowed. Used for new items and for moves
 * (pass `movingId`). Returns the reason and the conflicting placements on failure.
 */
export function canPlace(input: PlaceCheckInput): PlaceResult {
  const { candidate, movingId, defs, limits } = input;
  const placed = input.placements.filter((p) => p.status === 'placed');
  const byId = new Map(placed.map((p) => [p.id, p] as const));
  const def = defs(candidate.itemDefId);
  if (!def) return { ok: false, reason: 'unknown_item' };

  const others = placed.filter((p) => p.id !== movingId);
  if (others.length >= limits.maxItems) return { ok: false, reason: 'limit_reached' };
  if (def.maxPerSpace !== undefined) {
    const same = others.filter((p) => p.itemDefId === def.id).length;
    if (same >= def.maxPerSpace) return { ok: false, reason: 'max_per_space' };
  }

  // Parent rules.
  const onRealSurface = def.placement === 'surface' && candidate.parentId === null;
  if (def.placement === 'floor' || def.placement === 'wall' || onRealSurface) {
    if (candidate.parentId !== null) return { ok: false, reason: 'parent_not_allowed' };
    // Real tables and walls: within reach of a person standing in the room.
    const y = candidate.pos.y;
    if (def.placement === 'wall' && !(y >= 0 && y <= REAL_MAX_HEIGHT)) return { ok: false, reason: 'not_on_surface' };
    if (onRealSurface && !(y >= REAL_MIN_SURFACE && y <= REAL_MAX_HEIGHT)) return { ok: false, reason: 'not_on_surface' };
  } else {
    if (candidate.parentId === null) return { ok: false, reason: 'no_parent' };
    if (movingId !== undefined && descendantsOf(movingId, placed).has(candidate.parentId)) {
      return { ok: false, reason: 'parent_not_allowed' };
    }
    const parent = byId.get(candidate.parentId);
    const parentDef = parent ? defs(parent.itemDefId) : undefined;
    if (!parent || !parentDef) return { ok: false, reason: 'no_parent' };

    if (def.placement === 'hang') {
      const slots = parentDef.hangSlots ?? [];
      const cone = parentDef.hangCone;
      if (slots.length === 0 && !cone) return { ok: false, reason: 'parent_not_allowed' };
      if (candidate.slotIndex === null) {
        // Anywhere on the crown, as long as it isn't on top of another ornament.
        if (!cone || isWrapItem(def)) return { ok: false, reason: 'bad_slot' };
        if (!onHangCone(cone, candidate.pos)) return { ok: false, reason: 'bad_slot' };
        const near = hangNeighbour(candidate.pos, def, parent, parentDef, others, defs);
        return near ? { ok: false, reason: 'slot_taken', conflictIds: [near] } : { ok: true };
      }
      if (candidate.slotIndex < 0 || candidate.slotIndex >= slots.length) {
        return { ok: false, reason: 'bad_slot' };
      }
      const taken = others.find(
        (p) => p.parentId === candidate.parentId && p.slotIndex === candidate.slotIndex,
      );
      if (taken) return { ok: false, reason: 'slot_taken', conflictIds: [taken.id] };
      if (isWrapSlot(slots[candidate.slotIndex]!) !== isWrapItem(def)) return { ok: false, reason: 'bad_slot' };
      // A slot can be covered by an ornament hung freely next to it.
      if (cone && !isWrapItem(def)) {
        const near = hangNeighbour(slots[candidate.slotIndex]!, def, parent, parentDef, others, defs);
        if (near) return { ok: false, reason: 'slot_taken', conflictIds: [near] };
      }
      return { ok: true };
    }

    // 'surface': must fit on the parent's top.
    if (!parentDef.surface) return { ok: false, reason: 'parent_not_allowed' };
  }

  const t = worldTransform(candidate, byId, defs);
  if (!t) return { ok: false, reason: 'no_parent' };
  const shape = worldShape(def, t);

  if (horizontalLength(t.pos) > limits.radiusM) return { ok: false, reason: 'out_of_radius' };
  // Garlands hung by points go over and around things: their points are checked separately.
  if (def.components?.rope) return { ok: true };

  if (def.placement === 'surface' && candidate.parentId !== null) {
    const parent = byId.get(candidate.parentId)!;
    const parentDef = defs(parent.itemDefId)!;
    const pt = worldTransform(parent, byId, defs)!;
    const surf = parentDef.surface!;
    const top: WorldShape = {
      kind: 'rect',
      cx: pt.pos.x,
      cz: pt.pos.z,
      hx: surf.size.x / 2 + CONTACT_TOLERANCE,
      hz: surf.size.z / 2 + CONTACT_TOLERANCE,
      yaw: pt.yaw,
      y0: 0,
      y1: 0,
    };
    const [ax, az] = rectAxes(top) as [[number, number], [number, number]];
    for (const [x, z] of outlinePoints(shape)) {
      const dx = x - top.cx;
      const dz = z - top.cz;
      if (Math.abs(dx * ax[0] + dz * ax[1]) > top.hx || Math.abs(dx * az[0] + dz * az[1]) > top.hz) {
        return { ok: false, reason: 'not_on_surface' };
      }
    }
  }

  const ignore = movingId !== undefined ? descendantsOf(movingId, placed) : new Set<string>();
  for (const a of ancestorsOf(candidate.parentId, byId)) ignore.add(a);

  const conflicts: string[] = [];
  for (const other of others) {
    if (ignore.has(other.id) || other.slotIndex !== null) continue;
    const otherDef = defs(other.itemDefId);
    if (!otherDef || otherDef.placement === 'hang' || otherDef.components?.rope) continue;
    const ot = worldTransform(other, byId, defs);
    if (!ot) continue;
    if (shapesOverlap(shape, worldShape(otherDef, ot))) conflicts.push(other.id);
  }
  if (conflicts.length > 0) return { ok: false, reason: 'collision', conflictIds: conflicts };
  return { ok: true };
}

/**
 * Free slot on `parent` nearest to `localPoint` (in the parent's local frame),
 * or null when all slots are taken.
 */
export function nearestFreeSlot(
  parent: Placement,
  parentDef: ItemDef,
  placements: readonly Placement[],
  localPoint: Vec3,
  movingId?: string,
): number | null {
  const slots = parentDef.hangSlots ?? [];
  const taken = new Set(
    placements
      .filter((p) => p.status === 'placed' && p.parentId === parent.id && p.id !== movingId && p.slotIndex !== null)
      .map((p) => p.slotIndex as number),
  );
  let best: number | null = null;
  let bestD = Infinity;
  slots.forEach((s, i) => {
    if (taken.has(i) || isWrapSlot(s)) return;
    const d = (s.x - localPoint.x) ** 2 + (s.y - localPoint.y) ** 2 + (s.z - localPoint.z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/**
 * Searches outward from the candidate position for the nearest spot where the
 * item fits (rings every `step` metres up to `maxDistance`). Returns the
 * candidate itself when it already fits, or null when nothing nearby fits.
 */
export function findNearestFreePosition(
  input: PlaceCheckInput,
  opts: { step?: number; maxDistance?: number; directions?: number } = {},
): Vec3 | null {
  const step = opts.step ?? 0.1;
  const maxDistance = opts.maxDistance ?? 1;
  const directions = opts.directions ?? 16;
  if (canPlace(input).ok) return input.candidate.pos;
  const base = input.candidate.pos;
  for (let d = step; d <= maxDistance + 1e-9; d += step) {
    for (let i = 0; i < directions; i++) {
      const a = (i / directions) * Math.PI * 2;
      const pos = { x: base.x + Math.cos(a) * d, y: base.y, z: base.z + Math.sin(a) * d };
      if (canPlace({ ...input, candidate: { ...input.candidate, pos } }).ok) return pos;
    }
  }
  return null;
}

/** An ornament on the same tree too close to `spot` (tree frame), if any. */
function hangNeighbour(spot: Vec3, def: ItemDef, parent: Placement, parentDef: ItemDef, others: readonly Placement[], defs: DefLookup): string | null {
  const scale = ornamentScale(parentDef.hangCone?.apexY ?? 2.2);
  const ownR = hangRadius(def);
  for (const o of others) {
    if (o.parentId !== parent.id) continue;
    const od = defs(o.itemDefId);
    if (!od || od.placement !== 'hang' || isWrapItem(od)) continue;
    const at = o.slotIndex !== null ? parentDef.hangSlots?.[o.slotIndex] : o.pos;
    if (!at) continue;
    const gap = (ownR + hangRadius(od)) * scale * HANG_OVERLAP;
    if ((at.x - spot.x) ** 2 + (at.y - spot.y) ** 2 + (at.z - spot.z) ** 2 < gap * gap) return o.id;
  }
  return null;
}

/** How much room an ornament takes on the tree, sideways. */
function hangRadius(def: ItemDef): number {
  const c = def.collider;
  return c.shape === 'cylinder' ? c.radius : Math.max(c.size.x, c.size.z) / 2;
}
