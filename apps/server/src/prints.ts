/**
 * Place prints: what a camera saw of the spot around a tree, without the
 * picture (feature spots + ORB descriptors + camera pose in the space's
 * frame; the format is in apps/game/src/room/prints.ts). Phones find the tree
 * from them. They come from two places:
 *
 * - the owner's phone turns the saved room photos into prints (n 0..7, one per
 *   photo; a replaced photo drops its print until the phone makes it again);
 * - anyone who found the tree adds what they saw then (n 100..115): another
 *   angle, night, snow. The place is recognised better the more people look.
 */
import { ROOM_MAX_PHOTOS } from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';

export const MAX_PRINT_BYTES = 64 * 1024;
export const CROWD_FIRST = 100;
export const CROWD_MAX = 16;
/** One crowd print per player and tree in this time. */
export const CROWD_EVERY_MS = 6 * 60 * 60 * 1000;

export interface PrintMeta {
  n: number;
  kind: 'owner' | 'crowd';
  /** When the camera saw it. */
  at: string;
  light?: number;
  /** Camera position in the space's frame (to pick prints facing the player's side). */
  pos: [number, number, number];
  /** Changes when the print is replaced (for caching). */
  v: string;
}

interface Header {
  pose: { pos: number[]; rot: number[] };
  k: { fx: number; fy: number; cx: number; cy: number };
  w: number;
  h: number;
  n: number;
  at: string;
  light?: number;
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Checks the bytes are a sound place print and returns what is worth listing. */
export function readPrint(buf: Buffer): Header {
  const bad = (why: string) => new ApiError('bad_request', { message: `not a place print: ${why}` });
  if (buf.length < 6 || buf.length > MAX_PRINT_BYTES) throw bad('size');
  if (buf.subarray(0, 4).toString('latin1') !== 'VWP1') throw bad('magic');
  const len = buf.readUInt16LE(4);
  let h: Header;
  try {
    h = JSON.parse(buf.subarray(6, 6 + len).toString('utf8')) as Header;
  } catch {
    throw bad('header');
  }
  const start = (6 + len + 3) & ~3;
  if (!Number.isInteger(h?.n) || h.n < 20 || h.n > 1500 || buf.length !== start + h.n * 40) throw bad('length');
  const p = h.pose;
  if (!Array.isArray(p?.pos) || p.pos.length !== 3 || !p.pos.every(finite) || p.pos.some((v) => Math.abs(v) > 500)) throw bad('pose');
  if (!Array.isArray(p.rot) || p.rot.length !== 4 || !p.rot.every(finite)) throw bad('pose');
  if (![h.k?.fx, h.k?.fy, h.k?.cx, h.k?.cy, h.w, h.h].every(finite) || h.k.fx <= 0 || h.k.fy <= 0 || h.w <= 0 || h.h <= 0) throw bad('camera');
  if (typeof h.at !== 'string' || Number.isNaN(Date.parse(h.at))) throw bad('time');
  if (h.light !== undefined && (!finite(h.light) || h.light < 0 || h.light > 1)) throw bad('light');
  return h;
}

interface Row {
  n: number;
  kind: 'owner' | 'crowd';
  meta: { at: string; light?: number; pos: [number, number, number] };
  created_at: string | Date;
}

export async function listPrints(q: Queryable, spaceId: string): Promise<PrintMeta[]> {
  const { rows } = await q.query<Row>('SELECT n, kind, meta, created_at FROM place_prints WHERE space_id = $1 ORDER BY n', [spaceId]);
  return rows.map((r) => ({ n: r.n, kind: r.kind, ...r.meta, v: new Date(r.created_at).getTime().toString(36) }));
}

export async function printBytes(q: Queryable, spaceId: string, n: number): Promise<Buffer> {
  const { rows } = await q.query<{ data: Buffer | Uint8Array }>('SELECT data FROM place_prints WHERE space_id = $1 AND n = $2', [spaceId, n]);
  if (!rows[0]) throw new ApiError('not_found');
  return Buffer.from(rows[0].data);
}

/** The owner's print made from room photo `n` (the photo must be there). */
export async function putOwnerPrint(q: Queryable, spaceId: string, n: number, buf: Buffer, userId: string): Promise<void> {
  if (!Number.isInteger(n) || n < 0 || n >= ROOM_MAX_PHOTOS) throw new ApiError('bad_request', { message: 'bad print index' });
  const h = readPrint(buf);
  const photo = await q.query('SELECT 1 FROM room_photos WHERE space_id = $1 AND n = $2', [spaceId, n]);
  if (!photo.rows.length) throw new ApiError('rejected', { message: 'no room photo with this index' });
  const meta = { at: h.at, ...(h.light !== undefined ? { light: h.light } : {}), pos: h.pose.pos };
  await q.query(
    `INSERT INTO place_prints (space_id, n, kind, data, meta, created_by) VALUES ($1, $2, 'owner', $3, $4::jsonb, $5)
     ON CONFLICT (space_id, n) DO UPDATE SET data = EXCLUDED.data, meta = EXCLUDED.meta, created_by = EXCLUDED.created_by, created_at = now()`,
    [spaceId, n, buf, JSON.stringify(meta), userId],
  );
}

/**
 * A print added by someone who found the tree. Kept: the newest CROWD_MAX;
 * a full set gives way to the oldest. Returns the slot it went to.
 */
export async function addCrowdPrint(q: Queryable, spaceId: string, buf: Buffer, userId: string, now = new Date()): Promise<number> {
  const h = readPrint(buf);
  const mine = await q.query<{ created_at: string | Date }>(
    `SELECT created_at FROM place_prints WHERE space_id = $1 AND kind = 'crowd' AND created_by = $2 ORDER BY created_at DESC LIMIT 1`,
    [spaceId, userId],
  );
  const last = mine.rows[0] ? new Date(mine.rows[0].created_at).getTime() : 0;
  if (now.getTime() - last < CROWD_EVERY_MS) throw new ApiError('rejected', { message: 'too soon', retryAfterS: Math.ceil((CROWD_EVERY_MS - (now.getTime() - last)) / 1000) });
  const { rows } = await q.query<{ n: number; created_at: string | Date }>(`SELECT n, created_at FROM place_prints WHERE space_id = $1 AND kind = 'crowd' ORDER BY created_at`, [spaceId]);
  const used = new Set(rows.map((r) => r.n));
  let n = -1;
  for (let i = CROWD_FIRST; i < CROWD_FIRST + CROWD_MAX && n < 0; i++) if (!used.has(i)) n = i;
  if (n < 0) n = rows[0]!.n;
  const meta = { at: h.at, ...(h.light !== undefined ? { light: h.light } : {}), pos: h.pose.pos };
  await q.query(
    `INSERT INTO place_prints (space_id, n, kind, data, meta, created_by, created_at) VALUES ($1, $2, 'crowd', $3, $4::jsonb, $5, $6)
     ON CONFLICT (space_id, n) DO UPDATE SET data = EXCLUDED.data, meta = EXCLUDED.meta, created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`,
    [spaceId, n, buf, JSON.stringify(meta), userId, now.toISOString()],
  );
  return n;
}

/** Room photos replaced or gone: the owner prints made from them are stale. */
export async function dropOwnerPrints(q: Queryable, spaceId: string, keep: number[]): Promise<void> {
  await q.query(`DELETE FROM place_prints WHERE space_id = $1 AND kind = 'owner' AND NOT (n = ANY($2::int[]))`, [spaceId, keep]);
}
