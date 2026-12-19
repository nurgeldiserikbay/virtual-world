import { randomBytes, randomUUID } from 'node:crypto';
import {
  cellCenter,
  compose as composePose,
  gpsPlace,
  localToGeo,
  moveToCell,
  type ScenePlace,
  distanceMeters,
  invert as invertPose,
  LINK_MAX_M,
  linkKey,
  trustedLink,
  type LinkObservation,
  type Pose,
  cellOf,
  canPlace,
  cleanRopeState,
  isRopeItem,
  ropeProblem,
  type RopeState,
  type Anchor,
  type RoomSetup,
  ROOM_MAX_PHOTOS,
  type CandidatePlacement,
  type DefLookup,
  type ModuleManifest,
  type Placement,
  type Quat,
  type Role,
  type Space,
  type SpaceVisibility,
  type Vec3,
  magicStateOf,
} from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { dropOwnerPrints } from './prints.js';
import { FREE_SPACES, buyRope, entitlement, giveItems, takeOrBuy } from './economy.js';

interface SpaceRow {
  id: string;
  owner_id: string;
  module: string;
  title: string;
  anchor: Anchor | null;
  room?: RoomSetup | null;
  radius_m: number;
  visibility: SpaceVisibility;
  max_items: number;
  version: number;
  place: ScenePlace | null;
}

interface PlacementRow {
  id: string;
  space_id: string;
  item_def_id: string;
  parent_id: string | null;
  slot_index: number | null;
  pos: Vec3;
  rot: Quat;
  scale: number;
  status: 'placed' | 'stored';
  state: Record<string, unknown> | null;
  placed_by: string;
  version: number;
  updated_at: string | Date;
}

const SPACE_COLS = 'id, owner_id, module, title, anchor, room, radius_m, visibility, max_items, version, place';
const PLACEMENT_COLS = 'id, space_id, item_def_id, parent_id, slot_index, pos, rot, scale, status, state, placed_by, version, updated_at';

export function toSpace(r: SpaceRow): Space {
  return {
    id: r.id,
    ownerId: r.owner_id,
    module: r.module,
    title: r.title,
    anchor: r.anchor,
    room: r.room ?? null,
    radiusM: Number(r.radius_m),
    visibility: r.visibility,
    maxItems: r.max_items,
    place: r.place ?? null,
    version: r.version,
  };
}

export function toPlacement(r: PlacementRow): Placement {
  return {
    id: r.id,
    spaceId: r.space_id,
    itemDefId: r.item_def_id,
    parentId: r.parent_id,
    slotIndex: r.slot_index,
    pos: r.pos,
    rot: r.rot,
    scale: Number(r.scale),
    status: r.status,
    ...(r.state ? { state: r.state } : {}),
    placedBy: r.placed_by,
    version: r.version,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export interface Ctx {
  modules: ModuleManifest[];
  defs: DefLookup;
}

/** Space row; `lock` takes a row lock so placements are checked one at a time. */
export async function getSpace(q: Queryable, id: string, lock = false): Promise<Space> {
  const { rows } = await q.query<SpaceRow>(`SELECT ${SPACE_COLS} FROM spaces WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows[0]) throw new ApiError('not_found');
  return toSpace(rows[0]);
}

export async function getPlacements(q: Queryable, spaceId: string): Promise<Placement[]> {
  const { rows } = await q.query<PlacementRow>(`SELECT ${PLACEMENT_COLS} FROM placements WHERE space_id = $1 ORDER BY updated_at`, [spaceId]);
  return rows.map(toPlacement);
}

/** Role of a user in a space, or null when the space is not visible to them. */
export async function roleIn(q: Queryable, space: Space, userId: string | null): Promise<Role | null> {
  if (userId && space.ownerId === userId) return 'owner';
  if (userId) {
    const { rows } = await q.query<{ role: Role }>('SELECT role FROM space_members WHERE space_id = $1 AND user_id = $2', [space.id, userId]);
    if (rows[0]) return rows[0].role;
  }
  return space.visibility === 'private' ? null : 'viewer';
}

export async function requireRole(q: Queryable, space: Space, userId: string | null, allowed: Role[]): Promise<Role> {
  const role = await roleIn(q, space, userId);
  if (!role) throw new ApiError(userId ? 'forbidden' : 'unauthorized');
  if (!allowed.includes(role)) throw new ApiError('forbidden', { role });
  return role;
}

async function bumpVersion(q: Queryable, spaceId: string): Promise<number> {
  const { rows } = await q.query<{ version: number }>('UPDATE spaces SET version = version + 1 WHERE id = $1 RETURNING version', [spaceId]);
  return rows[0]!.version;
}

export async function createSpace(q: Queryable, ctx: Ctx, ownerId: string, moduleId: string, title: string): Promise<Space> {
  const manifest = ctx.modules.find((m) => m.id === moduleId);
  if (!manifest) throw new ApiError('bad_request', { message: 'unknown module' });
  const { rows } = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM spaces WHERE owner_id = $1 AND deleted_at IS NULL', [ownerId]);
  const slots = FREE_SPACES + (await entitlement(q, ownerId, 'space_slot'));
  if ((rows[0]?.n ?? 0) >= slots) throw new ApiError('no_space_slots', { slots });
  const id = randomUUID();
  const r = await q.query<SpaceRow>(
    `INSERT INTO spaces (id, owner_id, module, title, radius_m, max_items) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${SPACE_COLS}`,
    [id, ownerId, moduleId, title, manifest.limits.radiusM, manifest.limits.maxItems],
  );
  return toSpace(r.rows[0]!);
}

/** The player's space for a module, created on first request. */
export async function mySpace(q: Queryable, ctx: Ctx, userId: string, moduleId: string): Promise<Space> {
  const { rows } = await q.query<SpaceRow>(
    `SELECT ${SPACE_COLS} FROM spaces WHERE owner_id = $1 AND module = $2 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`,
    [userId, moduleId],
  );
  if (rows[0]) return toSpace(rows[0]);
  return createSpace(q, ctx, userId, moduleId, 'Моё пространство');
}

export async function setAnchor(q: Queryable, spaceId: string, anchor: Anchor): Promise<Space> {
  // A place measured by cameras (stitched into an island) is better than any
  // GPS fix: it stays. So does the first scene of an island: the others were
  // measured from it. Only a lone scene follows the new GPS anchor.
  const { rows: cur } = await q.query<{ place: ScenePlace | null; members: number }>(
    `SELECT place, (SELECT count(*)::int FROM spaces o WHERE o.island = s.id AND o.id <> s.id AND o.deleted_at IS NULL) AS members FROM spaces s WHERE id = $1`,
    [spaceId],
  );
  const c = cur[0];
  const kept = c?.place && (c.place.source === 'stitched' || c.members > 0) ? c.place : null;
  const place = kept ?? gpsPlace(spaceId, anchor);
  const { rows } = await q.query<SpaceRow>(
    `UPDATE spaces SET anchor = $2::jsonb, anchor_lat = $3, anchor_lng = $4, cell = $5, place = $6::jsonb, island = $7, version = version + 1 WHERE id = $1 RETURNING ${SPACE_COLS}`,
    [spaceId, JSON.stringify(anchor), anchor.lat, anchor.lng, place.cell, JSON.stringify(place), place.island],
  );
  return toSpace(rows[0]!);
}

/** Saves (or clears) the room setup; photos no longer listed are deleted. */
export async function setRoom(q: Queryable, spaceId: string, room: RoomSetup | null): Promise<Space> {
  const { rows } = await q.query<SpaceRow>(
    `UPDATE spaces SET room = $2::jsonb, version = version + 1 WHERE id = $1 RETURNING ${SPACE_COLS}`,
    [spaceId, room ? JSON.stringify(room) : null],
  );
  const keep = room?.photos.map((p) => p.n) ?? [];
  await q.query('DELETE FROM room_photos WHERE space_id = $1 AND NOT (n = ANY($2::int[]))', [spaceId, keep]);
  await dropOwnerPrints(q, spaceId, keep);
  return toSpace(rows[0]!);
}

export const MAX_ROOM_PHOTO_BYTES = 700 * 1024;

export async function putRoomPhoto(q: Queryable, spaceId: string, n: number, jpeg: Buffer): Promise<void> {
  if (!Number.isInteger(n) || n < 0 || n >= ROOM_MAX_PHOTOS) throw new ApiError('bad_request', { message: 'bad photo index' });
  if (jpeg.length < 4 || jpeg.length > MAX_ROOM_PHOTO_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new ApiError('bad_request', { message: 'photo must be a JPEG under 700 KB' });
  }
  await q.query(
    `INSERT INTO room_photos (space_id, n, jpeg) VALUES ($1, $2, $3)
     ON CONFLICT (space_id, n) DO UPDATE SET jpeg = EXCLUDED.jpeg, updated_at = now()`,
    [spaceId, n, jpeg],
  );
  // A new picture: its old print no longer matches it.
  await q.query(`DELETE FROM place_prints WHERE space_id = $1 AND kind = 'owner' AND n = $2`, [spaceId, n]);
}

export async function roomPhoto(q: Queryable, spaceId: string, n: number): Promise<Buffer> {
  const { rows } = await q.query<{ jpeg: Buffer | Uint8Array }>('SELECT jpeg FROM room_photos WHERE space_id = $1 AND n = $2', [spaceId, n]);
  if (!rows[0]) throw new ApiError('not_found');
  return Buffer.from(rows[0].jpeg);
}

export interface PlaceInput {
  itemDefId: string;
  parentId: string | null;
  slotIndex: number | null;
  pos: Vec3;
  rot: Quat;
  /** Garlands hung by points: their length and points (see rope.ts). */
  state?: Record<string, unknown> | undefined;
}

/** A rope's state checked against the space, or null for other items. */
function ropeStateOf(ctx: Ctx, space: Space, input: PlaceInput): RopeState | null {
  const def = ctx.defs(input.itemDefId);
  if (!isRopeItem(def)) return null;
  const problem = ropeProblem(def!, input.state ?? null, space.radiusM);
  if (problem) throw new ApiError('rejected', { reason: problem });
  return cleanRopeState(input.state as unknown as RopeState);
}

function check(ctx: Ctx, space: Space, placements: Placement[], candidate: CandidatePlacement, movingId?: string): void {
  const def = ctx.defs(candidate.itemDefId);
  if (!def || def.module !== space.module) throw new ApiError('rejected', { reason: 'unknown_item' });
  const r = canPlace({
    candidate,
    ...(movingId ? { movingId } : {}),
    placements,
    defs: ctx.defs,
    limits: { radiusM: space.radiusM, maxItems: space.maxItems },
  });
  if (!r.ok) throw new ApiError('rejected', { reason: r.reason, ...(r.conflictIds ? { conflictIds: r.conflictIds } : {}) });
}

/** Hang items take the slot position; everything else keeps the given one. */
function normalise(ctx: Ctx, placements: Placement[], input: PlaceInput): PlaceInput {
  const def = ctx.defs(input.itemDefId);
  if (def?.placement === 'floor') return { ...input, parentId: null, slotIndex: null, pos: { ...input.pos, y: 0 } };
  if (def?.placement === 'hang' && input.parentId !== null && input.slotIndex !== null) {
    const parent = placements.find((p) => p.id === input.parentId);
    const slot = parent ? ctx.defs(parent.itemDefId)?.hangSlots?.[input.slotIndex] : undefined;
    if (slot) return { ...input, pos: { ...slot } };
  }
  // Real walls and tables (AR): where the phone found them, with no parent.
  if (def?.placement === 'wall' || (def?.placement === 'surface' && input.parentId === null)) return { ...input, parentId: null, slotIndex: null };
  if (def?.placement === 'surface' && input.parentId !== null) {
    const parent = placements.find((p) => p.id === input.parentId);
    const top = parent ? ctx.defs(parent.itemDefId)?.surface?.height : undefined;
    if (top !== undefined) return { ...input, slotIndex: null, pos: { ...input.pos, y: top } };
  }
  return input;
}

export interface Change {
  placement: Placement;
  spaceVersion: number;
}

/** Places a new item, paid by the player who places it. */
export async function placeItem(q: Queryable, ctx: Ctx, spaceId: string, userId: string, raw: PlaceInput): Promise<Change> {
  const space = await getSpace(q, spaceId, true);
  await requireRole(q, space, userId, ['owner', 'editor', 'contributor']);
  const placements = await getPlacements(q, spaceId);
  const input = normalise(ctx, placements, raw);
  check(ctx, space, placements, input);
  const def = ctx.defs(input.itemDefId)!;
  const rope = ropeStateOf(ctx, space, raw);
  if (rope) await buyRope(q, userId, def, rope.length);
  else await takeOrBuy(q, userId, def);
  const id = randomUUID();
  const { rows } = await q.query<PlacementRow>(
    `INSERT INTO placements (id, space_id, item_def_id, parent_id, slot_index, pos, rot, status, state, placed_by)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, 'placed', $8::jsonb, $9) RETURNING ${PLACEMENT_COLS}`,
    [id, spaceId, input.itemDefId, input.parentId, input.slotIndex, JSON.stringify(input.pos), JSON.stringify(input.rot), jsonOrNull(rope ?? magicStateOf(def, raw.state)), userId],
  );
  return { placement: toPlacement(rows[0]!), spaceVersion: await bumpVersion(q, spaceId) };
}

function mayChange(role: Role, p: Placement, userId: string): boolean {
  return role === 'owner' || role === 'editor' || (role === 'contributor' && p.placedBy === userId);
}

/** Moves an item (also used to put a stored item back into the scene). */
export async function moveItem(
  q: Queryable,
  ctx: Ctx,
  spaceId: string,
  userId: string,
  id: string,
  raw: Omit<PlaceInput, 'itemDefId'> & { version: number },
): Promise<Change> {
  const space = await getSpace(q, spaceId, true);
  const role = await requireRole(q, space, userId, ['owner', 'editor', 'contributor']);
  const placements = await getPlacements(q, spaceId);
  const cur = placements.find((p) => p.id === id);
  if (!cur) throw new ApiError('not_found');
  if (!mayChange(role, cur, userId)) throw new ApiError('forbidden', { role });
  if (cur.version !== raw.version) throw new ApiError('version_conflict', { placement: cur });
  const input = normalise(ctx, placements, { ...raw, itemDefId: cur.itemDefId });
  check(ctx, space, placements, input, id);
  // A garland is re-hung with new points but keeps the length it was bought with.
  let rope: RopeState | null = null;
  if (isRopeItem(ctx.defs(cur.itemDefId))) {
    const had = (cur.state as { length?: number } | undefined)?.length;
    rope = ropeStateOf(ctx, space, { ...raw, itemDefId: cur.itemDefId, state: raw.state ?? cur.state });
    if (rope && had !== undefined && rope.length !== had) throw new ApiError('rejected', { reason: 'bad_length' });
  }
  const { rows } = await q.query<PlacementRow>(
    `UPDATE placements SET parent_id = $2, slot_index = $3, pos = $4::jsonb, rot = $5::jsonb, status = 'placed',
       state = COALESCE($6::jsonb, state), version = version + 1, updated_at = now() WHERE id = $1 RETURNING ${PLACEMENT_COLS}`,
    [id, input.parentId, input.slotIndex, JSON.stringify(input.pos), JSON.stringify(input.rot), jsonOrNull(rope ?? magicStateOf(ctx.defs(cur.itemDefId), raw.state))],
  );
  return { placement: toPlacement(rows[0]!), spaceVersion: await bumpVersion(q, spaceId) };
}

/** Detaches an item and everything on it into the space storage. */
export async function storeItem(q: Queryable, spaceId: string, userId: string, id: string): Promise<{ placements: Placement[]; spaceVersion: number }> {
  const space = await getSpace(q, spaceId, true);
  const role = await requireRole(q, space, userId, ['owner', 'editor', 'contributor']);
  const placements = await getPlacements(q, spaceId);
  const cur = placements.find((p) => p.id === id);
  if (!cur) throw new ApiError('not_found');
  if (!mayChange(role, cur, userId)) throw new ApiError('forbidden', { role });
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of placements) {
      if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
        ids.add(p.id);
        grew = true;
      }
    }
  }
  const { rows } = await q.query<PlacementRow>(
    `UPDATE placements SET status = 'stored', parent_id = NULL, slot_index = NULL, version = version + 1, updated_at = now()
     WHERE id = ANY($1::text[]) RETURNING ${PLACEMENT_COLS}`,
    [[...ids]],
  );
  return { placements: rows.map(toPlacement), spaceVersion: await bumpVersion(q, spaceId) };
}

/** Deletes a space; all its items go to the owner's inventory. */
export async function deleteSpace(q: Queryable, spaceId: string, userId: string): Promise<void> {
  const space = await getSpace(q, spaceId, true);
  await requireRole(q, space, userId, ['owner']);
  const { rows } = await q.query<{ item_def_id: string; n: number }>(
    'SELECT item_def_id, count(*)::int AS n FROM placements WHERE space_id = $1 GROUP BY item_def_id',
    [spaceId],
  );
  for (const r of rows) await giveItems(q, space.ownerId, r.item_def_id, r.n);
  await q.query('DELETE FROM placements WHERE space_id = $1', [spaceId]);
  await q.query('UPDATE spaces SET deleted_at = now(), version = version + 1 WHERE id = $1', [spaceId]);
}

export async function createInvite(q: Queryable, spaceId: string, userId: string, role: Exclude<Role, 'owner'>, hours: number, maxUses: number): Promise<string> {
  const space = await getSpace(q, spaceId);
  await requireRole(q, space, userId, ['owner']);
  const token = randomBytes(16).toString('base64url');
  await q.query(
    `INSERT INTO space_invites (token, space_id, role, created_by, expires_at, max_uses) VALUES ($1, $2, $3, $4, now() + ($5 || ' hours')::interval, $6)`,
    [token, spaceId, role, userId, String(hours), maxUses],
  );
  return token;
}

const ROLE_RANK: Record<Role, number> = { viewer: 0, contributor: 1, editor: 2, owner: 3 };

export async function acceptInvite(q: Queryable, token: string, userId: string): Promise<{ spaceId: string; role: Role }> {
  const { rows } = await q.query<{ space_id: string; role: Exclude<Role, 'owner'> }>(
    `UPDATE space_invites SET uses = uses + 1 WHERE token = $1 AND expires_at > now() AND uses < max_uses RETURNING space_id, role`,
    [token],
  );
  const inv = rows[0];
  if (!inv) throw new ApiError('invite_invalid');
  const space = await getSpace(q, inv.space_id);
  const current = await roleIn(q, { ...space, visibility: 'private' }, userId);
  // An invite never lowers an existing role.
  if (current && ROLE_RANK[current] >= ROLE_RANK[inv.role]) return { spaceId: space.id, role: current };
  await q.query(
    `INSERT INTO space_members (space_id, user_id, role) VALUES ($1, $2, $3)
     ON CONFLICT (space_id, user_id) DO UPDATE SET role = $3`,
    [space.id, userId, inv.role],
  );
  return { spaceId: space.id, role: inv.role };
}

export async function members(q: Queryable, spaceId: string): Promise<{ userId: string; displayName: string; role: Role }[]> {
  const space = await getSpace(q, spaceId);
  const { rows } = await q.query<{ user_id: string; display_name: string; role: Role }>(
    `SELECT m.user_id, u.display_name, m.role FROM space_members m JOIN users u ON u.id = m.user_id WHERE m.space_id = $1 ORDER BY m.created_at`,
    [spaceId],
  );
  const owner = await q.query<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1', [space.ownerId]);
  return [
    { userId: space.ownerId, displayName: owner.rows[0]?.display_name ?? '', role: 'owner' },
    ...rows.map((r) => ({ userId: r.user_id, displayName: r.display_name, role: r.role })),
  ];
}

/** Public spaces with an anchor within `radiusM` of a point (bounding-box prefilter + exact distance). */
export async function nearby(q: Queryable, lat: number, lng: number, radiusM: number): Promise<(Space & { distanceM: number; ownerName: string })[]> {
  const dLat = radiusM / 111_320;
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const dLng = radiusM / (111_320 * cosLat);
  // Nearest first BEFORE the limit: in a crowded place a plain LIMIT kept an
  // arbitrary 200 and could drop the trees right next to the player. The
  // flat-earth distance is exact enough to order spots a few km apart.
  const { rows } = await q.query<SpaceRow & { owner_name: string }>(
    `SELECT s.${SPACE_COLS.split(', ').join(', s.')}, u.display_name AS owner_name FROM spaces s JOIN users u ON u.id = s.owner_id
     WHERE s.deleted_at IS NULL AND s.visibility = 'public' AND s.anchor_lat BETWEEN $1 AND $2 AND s.anchor_lng BETWEEN $3 AND $4
     ORDER BY (s.anchor_lat - $5::float8) ^ 2 + ((s.anchor_lng - $6::float8) * $7::float8) ^ 2
     LIMIT 200`,
    [lat - dLat, lat + dLat, lng - dLng, lng + dLng, lat, lng, cosLat],
  );
  const R = 6_371_000;
  const rad = Math.PI / 180;
  return rows
    .map((r) => {
      const s = toSpace(r);
      const a = s.anchor!;
      const h = Math.sin(((a.lat - lat) * rad) / 2) ** 2 + Math.cos(lat * rad) * Math.cos(a.lat * rad) * Math.sin(((a.lng - lng) * rad) / 2) ** 2;
      return { ...s, ownerName: r.owner_name, distanceM: 2 * R * Math.asin(Math.sqrt(h)) };
    })
    .filter((s) => s.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM);
}

/** Most trees one cell gives: a crowded square must not flood a phone. */
export const CELL_MAX_TREES = 30;

/**
 * The public trees of one cell with what stands in them: the same answer for
 * every player there, so it can be kept at the edge for a few seconds.
 * Two queries, whatever the number of trees.
 */
/** The cells of a region (cells.ts) that hold public trees, and how many each. */
export async function cellsInRegion(q: Queryable, region: string): Promise<{ cell: string; trees: number }[]> {
  const { rows } = await q.query<{ cell: string; trees: number }>(
    `SELECT cell, count(*)::int AS trees FROM spaces
      WHERE cell LIKE $1 AND deleted_at IS NULL AND visibility = 'public' AND anchor IS NOT NULL
      GROUP BY cell ORDER BY cell`,
    [`${region}%`],
  );
  return rows;
}

export async function treesInCell(q: Queryable, cell: string): Promise<(Space & { ownerName: string; placements: Placement[]; links: TreeLink[] })[]> {
  const { rows } = await q.query<SpaceRow & { owner_name: string }>(
    `SELECT s.${SPACE_COLS.split(', ').join(', s.')}, u.display_name AS owner_name FROM spaces s JOIN users u ON u.id = s.owner_id
     WHERE s.cell = $1 AND s.deleted_at IS NULL AND s.visibility = 'public' AND s.anchor IS NOT NULL
     ORDER BY s.id LIMIT ${CELL_MAX_TREES}`,
    [cell],
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = await q.query<PlacementRow>(
    `SELECT ${PLACEMENT_COLS} FROM placements WHERE space_id = ANY($1::text[]) AND status = 'placed' ORDER BY updated_at`,
    [ids],
  );
  const by = new Map<string, Placement[]>(ids.map((id) => [id, []]));
  for (const r of items.rows) by.get(r.space_id)?.push(toPlacement(r));
  const links = await trustedLinks(q, ids);
  return rows.map((r) => ({ ...toSpace(r), ownerName: r.owner_name, placements: by.get(r.id)!, links: links.get(r.id) ?? [] }));
}

// ---------- trees seen together (see packages/shared/src/links.ts) ----------

/** A trusted link from a tree: where tree `to` stands in this tree's frame. */
export interface TreeLink {
  to: string;
  pose: Pose;
}

/** Observations kept per pair of trees (the newest). */
const LINK_KEEP = 20;

/**
 * A player's phone saw trees `a` and `b` exactly at once: `pose` is where `b`
 * stands in `a`'s frame. Both must be public (or the player's own) and close
 * on the map. One observation per player and pair; a newer one replaces it.
 * Returns whether the link is now trusted.
 */
export async function addLinkObservation(q: Queryable, userId: string, a: string, b: string, pose: Pose): Promise<boolean> {
  if (a === b) throw new ApiError('bad_request');
  if (Math.hypot(pose.x, pose.y, pose.z) > LINK_MAX_M || Math.abs(pose.y) > 3) throw new ApiError('rejected', { message: 'too far apart' });
  const sa = await getSpace(q, a);
  const sb = await getSpace(q, b);
  for (const s of [sa, sb]) {
    if (!s.anchor) throw new ApiError('rejected', { message: 'no anchor' });
    if (s.visibility !== 'public' && s.ownerId !== userId) throw new ApiError('forbidden');
  }
  // GPS on both sides may be tens of metres off, but not hundreds.
  if (distanceMeters(sa.anchor!, sb.anchor!) > LINK_MAX_M + 150) throw new ApiError('rejected', { message: 'too far apart' });
  const k = linkKey(a, b, pose);
  await q.query(
    `INSERT INTO space_links (a, b, observer, pose) VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (a, b, observer) DO UPDATE SET pose = EXCLUDED.pose, at = now()`,
    [k.a, k.b, userId, JSON.stringify(k.pose)],
  );
  await q.query(
    `DELETE FROM space_links WHERE a = $1 AND b = $2 AND observer NOT IN (SELECT observer FROM space_links WHERE a = $1 AND b = $2 ORDER BY at DESC LIMIT ${LINK_KEEP})`,
    [k.a, k.b],
  );
  const trusted = (await trustedLinks(q, [k.a])).get(k.a)?.some((l) => l.to === k.b) ?? false;
  if (trusted) await stitch(q, k.a);
  return trusted;
}

/** Most scenes one island takes (a city block of trees, not a city). */
const ISLAND_MAX = 60;

/**
 * Re-stitches the island `start` belongs to: every scene reachable from it by
 * trusted links. The oldest scene keeps its place; each other scene gets the
 * place the links measured from it, turn included, and the cell that place is in.
 */
export async function stitch(q: Queryable, start: string): Promise<void> {
  const seen = new Map<string, TreeLink[]>();
  let frontier = [start];
  while (frontier.length && seen.size < ISLAND_MAX) {
    const links = await trustedLinks(q, frontier);
    const next: string[] = [];
    for (const id of frontier) {
      const ls = links.get(id) ?? [];
      seen.set(id, ls);
      for (const l of ls) if (!seen.has(l.to) && !next.includes(l.to) && !frontier.includes(l.to)) next.push(l.to);
    }
    frontier = next.slice(0, ISLAND_MAX - seen.size);
  }
  const ids = [...seen.keys()];
  const { rows } = await q.query<{ id: string; place: ScenePlace | null; created_at: string | Date }>(
    `SELECT id, place, created_at FROM spaces WHERE id = ANY($1::text[]) AND deleted_at IS NULL AND place IS NOT NULL ORDER BY created_at, id`,
    [ids],
  );
  if (rows.length < 2) return;
  const root = rows[0]!;
  const rootPlace = root.place!;
  const islandPose = new Map<string, Pose>([[root.id, rootPlace.pose]]);
  // Breadth first from the oldest scene: each scene placed from one already placed.
  const queue = [root.id];
  while (queue.length) {
    const id = queue.shift()!;
    const from = islandPose.get(id)!;
    for (const l of seen.get(id) ?? []) {
      if (islandPose.has(l.to) || !rows.some((r) => r.id === l.to)) continue;
      islandPose.set(l.to, composePose(from, l.pose));
      queue.push(l.to);
    }
  }
  const origin = cellCenter(rootPlace.cell);
  for (const r of rows) {
    const ip = islandPose.get(r.id);
    if (!ip) continue;
    const isRoot = r.id === root.id;
    const geo = localToGeo(origin, { x: ip.x, z: ip.z });
    const cell = isRoot ? rootPlace.cell : cellOf(geo.lat, geo.lng);
    const place: ScenePlace = {
      cell,
      pose: isRoot ? rootPlace.pose : moveToCell(ip, rootPlace.cell, cell),
      island: root.id,
      islandPose: ip,
      source: isRoot ? rootPlace.source : 'stitched',
    };
    await q.query('UPDATE spaces SET place = $2::jsonb, island = $3, cell = $4 WHERE id = $1', [r.id, JSON.stringify(place), root.id, cell]);
  }
}

/** Trusted links of the given trees, each seen from that tree. */
export async function trustedLinks(q: Queryable, ids: string[]): Promise<Map<string, TreeLink[]>> {
  const out = new Map<string, TreeLink[]>();
  if (!ids.length) return out;
  const { rows } = await q.query<{ a: string; b: string; observer: string; pose: Pose }>(
    `SELECT a, b, observer, pose FROM space_links WHERE a = ANY($1::text[]) OR b = ANY($1::text[])`,
    [ids],
  );
  const pairs = new Map<string, { a: string; b: string; obs: LinkObservation[] }>();
  for (const r of rows) {
    const key = `${r.a}|${r.b}`;
    const p = pairs.get(key) ?? { a: r.a, b: r.b, obs: [] };
    p.obs.push({ observer: r.observer, pose: r.pose });
    pairs.set(key, p);
  }
  const want = new Set(ids);
  for (const { a, b, obs } of pairs.values()) {
    const pose = trustedLink(obs);
    if (!pose) continue;
    if (want.has(a)) out.set(a, [...(out.get(a) ?? []), { to: b, pose }]);
    if (want.has(b)) out.set(b, [...(out.get(b) ?? []), { to: a, pose: invertPose(pose) }]);
  }
  return out;
}

export { mayChange };

function jsonOrNull(v: unknown): string | null {
  return v ? JSON.stringify(v) : null;
}
