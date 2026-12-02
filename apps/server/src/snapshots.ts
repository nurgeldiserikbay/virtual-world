import { randomBytes } from 'node:crypto';
import type { Placement } from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { getPlacements, getSpace, requireRole } from './spaces.js';

/** Largest accepted preview image (data URL), ~300 KB. */
export const MAX_THUMB_LENGTH = 400_000;

export interface Snapshot {
  id: string;
  spaceId: string | null;
  module: string;
  title: string;
  authorName: string;
  createdAt: string;
  /** Only the items that were in the scene, frozen at the moment of the snapshot. */
  placements: Placement[];
  hasThumb: boolean;
}

/**
 * A frozen copy of a space: later changes do not affect it. Anyone with the
 * link can open it, so the id is long and random.
 */
export async function createSnapshot(q: Queryable, spaceId: string, userId: string, thumb: string | null): Promise<Snapshot> {
  const space = await getSpace(q, spaceId);
  await requireRole(q, space, userId, ['owner', 'editor', 'contributor', 'viewer']);
  if (thumb !== null && (!/^data:image\/(jpeg|png|webp);base64,/.test(thumb) || thumb.length > MAX_THUMB_LENGTH)) {
    throw new ApiError('bad_request', { message: 'thumb must be a JPEG/PNG/WebP data URL under 300 KB' });
  }
  const placements = (await getPlacements(q, spaceId)).filter((p) => p.status === 'placed');
  const id = randomBytes(12).toString('base64url');
  await q.query(
    `INSERT INTO snapshots (id, space_id, created_by, module, title, data, thumb) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [id, space.id, userId, space.module, space.title, JSON.stringify({ placements }), thumb],
  );
  return getSnapshot(q, id);
}

interface Row {
  id: string;
  space_id: string | null;
  module: string;
  title: string;
  data: { placements: Placement[] };
  has_thumb: boolean;
  created_at: string | Date;
  author_name: string;
}

export async function getSnapshot(q: Queryable, id: string): Promise<Snapshot> {
  const { rows } = await q.query<Row>(
    `SELECT s.id, s.space_id, s.module, s.title, s.data, s.thumb IS NOT NULL AS has_thumb, s.created_at, u.display_name AS author_name
     FROM snapshots s JOIN users u ON u.id = s.created_by WHERE s.id = $1`,
    [id],
  );
  const r = rows[0];
  if (!r) throw new ApiError('not_found');
  return {
    id: r.id,
    spaceId: r.space_id,
    module: r.module,
    title: r.title,
    authorName: r.author_name,
    createdAt: new Date(r.created_at).toISOString(),
    placements: r.data.placements,
    hasThumb: r.has_thumb,
  };
}

export async function snapshotThumb(q: Queryable, id: string): Promise<{ mime: string; bytes: Buffer }> {
  const { rows } = await q.query<{ thumb: string | null }>('SELECT thumb FROM snapshots WHERE id = $1', [id]);
  const t = rows[0]?.thumb;
  if (!t) throw new ApiError('not_found');
  const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(t);
  if (!m) throw new ApiError('not_found');
  return { mime: m[1]!, bytes: Buffer.from(m[2]!, 'base64') };
}

export async function listSnapshots(q: Queryable, spaceId: string, userId: string | null): Promise<Omit<Snapshot, 'placements'>[]> {
  const space = await getSpace(q, spaceId);
  await requireRole(q, space, userId, ['owner', 'editor', 'contributor', 'viewer']);
  const { rows } = await q.query<Omit<Row, 'data'>>(
    `SELECT s.id, s.space_id, s.module, s.title, s.thumb IS NOT NULL AS has_thumb, s.created_at, u.display_name AS author_name
     FROM snapshots s JOIN users u ON u.id = s.created_by WHERE s.space_id = $1 ORDER BY s.created_at DESC LIMIT 50`,
    [spaceId],
  );
  return rows.map((r) => ({
    id: r.id,
    spaceId: r.space_id,
    module: r.module,
    title: r.title,
    authorName: r.author_name,
    createdAt: new Date(r.created_at).toISOString(),
    hasThumb: r.has_thumb,
  }));
}
