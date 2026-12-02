import { distanceMeters, type Role } from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { changeBalance, giveItems } from './economy.js';
import { getSpace, roleIn } from './spaces.js';

/** Weight of the global mean in the smoothed score: R = (C·m + Σw·s) / (C + Σw). */
export const SMOOTHING_C = 10;
export const DEFAULT_MEAN = 3.5;
/** A rating is accepted only after watching the space this long. */
export const MIN_VISIT_SECONDS = 10;
export const DAILY_RATING_LIMIT = 30;
/** On-site rating: within this distance of the anchor (plus part of the GPS error). */
export const ONSITE_RADIUS_M = 50;
/** Faster than this between two on-site ratings is treated as a fake GPS. */
export const MAX_TRAVEL_KMH = 300;

export const REMOTE_WEIGHT = 0.5;
export const UNTRUSTED_FACTOR = 0.25;
export const TRUST_MIN_AGE_DAYS = 3;

export interface Season {
  id: string;
  title: string;
  module: string;
  startsAt: string;
  endsAt: string;
  status: 'active' | 'closed';
}

interface SeasonRow {
  id: string;
  title: string;
  module: string;
  starts_at: string | Date;
  ends_at: string | Date;
  status: 'active' | 'closed';
}

const toSeason = (r: SeasonRow): Season => ({
  id: r.id,
  title: r.title,
  module: r.module,
  startsAt: new Date(r.starts_at).toISOString(),
  endsAt: new Date(r.ends_at).toISOString(),
  status: r.status,
});

export async function activeSeason(q: Queryable, module: string): Promise<Season | null> {
  const { rows } = await q.query<SeasonRow>(
    `SELECT id, title, module, starts_at, ends_at, status FROM seasons
     WHERE module = $1 AND status = 'active' AND now() BETWEEN starts_at AND ends_at ORDER BY starts_at DESC LIMIT 1`,
    [module],
  );
  return rows[0] ? toSeason(rows[0]) : null;
}

export async function listSeasons(q: Queryable): Promise<Season[]> {
  const { rows } = await q.query<SeasonRow>('SELECT id, title, module, starts_at, ends_at, status FROM seasons ORDER BY starts_at DESC');
  return rows.map(toSeason);
}

export async function getSeason(q: Queryable, id: string): Promise<Season> {
  const { rows } = await q.query<SeasonRow>('SELECT id, title, module, starts_at, ends_at, status FROM seasons WHERE id = $1', [id]);
  if (!rows[0]) throw new ApiError('not_found');
  return toSeason(rows[0]);
}

/** Marks that the player is looking at a space; restarts after an hour away. */
export async function touchVisit(q: Queryable, spaceId: string, userId: string): Promise<void> {
  await q.query(
    `INSERT INTO space_visits (space_id, user_id) VALUES ($1, $2)
     ON CONFLICT (space_id, user_id) DO UPDATE SET
       started_at = CASE WHEN space_visits.last_seen_at < now() - interval '1 hour' THEN now() ELSE space_visits.started_at END,
       last_seen_at = now()`,
    [spaceId, userId],
  );
}

export interface GeoClaim {
  lat: number;
  lng: number;
  accuracyM: number;
}

export interface RatingResult {
  score: number;
  source: 'onsite' | 'remote';
  weight: number;
  seasonId: string;
}

const PARTICIPANTS: Role[] = ['owner', 'editor', 'contributor'];

/**
 * Rates a space for the current season. On-site ratings (GPS near the anchor)
 * count fully; remote ones (from published photos / 3D snapshots) count half.
 * New accounts and players without their own decorations count a quarter.
 */
export async function rateSpace(q: Queryable, spaceId: string, userId: string, score: number, geo: GeoClaim | null): Promise<RatingResult> {
  const space = await getSpace(q, spaceId);
  const role = await roleIn(q, space, userId);
  if (!role) throw new ApiError('forbidden');
  if (PARTICIPANTS.includes(role)) throw new ApiError('rejected', { reason: 'own_space' });
  const season = await activeSeason(q, space.module);
  if (!season) throw new ApiError('rejected', { reason: 'season_closed' });

  const visit = await q.query<{ ok: boolean }>(
    `SELECT started_at <= now() - ($3 || ' seconds')::interval AS ok FROM space_visits WHERE space_id = $1 AND user_id = $2`,
    [spaceId, userId, String(MIN_VISIT_SECONDS)],
  );
  if (!visit.rows[0]?.ok) throw new ApiError('rejected', { reason: 'too_early', seconds: MIN_VISIT_SECONDS });

  const today = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ratings WHERE user_id = $1 AND updated_at > now() - interval '1 day' AND space_id <> $2`,
    [userId, spaceId],
  );
  if ((today.rows[0]?.n ?? 0) >= DAILY_RATING_LIMIT) throw new ApiError('rejected', { reason: 'daily_limit' });

  let source: 'onsite' | 'remote' = 'remote';
  if (geo && space.anchor && geo.accuracyM <= 100) {
    const d = distanceMeters(space.anchor, geo);
    if (d <= ONSITE_RADIUS_M + Math.min(geo.accuracyM, 30)) {
      const prev = await q.query<{ last_geo: { lat: number; lng: number; at: string } | null }>('SELECT last_geo FROM users WHERE id = $1', [userId]);
      const last = prev.rows[0]?.last_geo;
      if (last) {
        const hours = (Date.now() - Date.parse(last.at)) / 3_600_000;
        const km = distanceMeters(last, geo) / 1000;
        if (hours < 6 && km > 1 && km / Math.max(hours, 1 / 3600) > MAX_TRAVEL_KMH) {
          throw new ApiError('rejected', { reason: 'gps_suspicious' });
        }
      }
      await q.query('UPDATE users SET last_geo = $2::jsonb WHERE id = $1', [userId, JSON.stringify({ lat: geo.lat, lng: geo.lng, at: new Date().toISOString() })]);
      source = 'onsite';
    }
  }
  if (source === 'remote') {
    const published = await q.query('SELECT 1 FROM snapshots WHERE space_id = $1 LIMIT 1', [spaceId]);
    if (!published.rows.length) throw new ApiError('rejected', { reason: 'need_onsite' });
  }

  const trust = await q.query<{ trusted: boolean }>(
    `SELECT (u.created_at <= now() - ($2 || ' days')::interval
             AND EXISTS (SELECT 1 FROM placements p JOIN spaces s ON s.id = p.space_id
                         WHERE s.owner_id = u.id AND p.status = 'placed' AND s.deleted_at IS NULL)) AS trusted
     FROM users u WHERE u.id = $1`,
    [userId, String(TRUST_MIN_AGE_DAYS)],
  );
  const weight = (source === 'onsite' ? 1 : REMOTE_WEIGHT) * (trust.rows[0]?.trusted ? 1 : UNTRUSTED_FACTOR);

  await q.query(
    `INSERT INTO ratings (space_id, user_id, season_id, score, source, weight) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (space_id, user_id, season_id) DO UPDATE SET score = $4, source = $5, weight = $6, updated_at = now()`,
    [spaceId, userId, season.id, score, source, weight],
  );
  return { score, source, weight, seasonId: season.id };
}

export type LeaderboardKind = 'global' | 'nearby' | 'friends' | 'new';

export interface LeaderboardEntry {
  rank: number;
  spaceId: string;
  title: string;
  ownerId: string;
  ownerName: string;
  score: number;
  votes: number;
  snapshotId: string | null;
}

/**
 * Season leaderboard. Ratings that are part of a mutual 5↔5 exchange between
 * two owners are left out — a cheap guard against rating rings.
 */
export async function leaderboard(
  q: Queryable,
  seasonId: string,
  kind: LeaderboardKind,
  opts: { userId?: string | null; lat?: number; lng?: number; radiusM?: number; limit?: number; includeLink?: boolean } = {},
): Promise<LeaderboardEntry[]> {
  const params: unknown[] = [seasonId, SMOOTHING_C, DEFAULT_MEAN];
  const where: string[] = ['s.deleted_at IS NULL', 'NOT s.hidden_by_admin'];
  if (kind === 'friends') {
    if (!opts.userId) return [];
    params.push(opts.userId);
    const me = `$${params.length}`;
    where.push(`(s.owner_id IN (
        SELECT m.user_id FROM space_members m JOIN spaces x ON x.id = m.space_id WHERE x.owner_id = ${me}
        UNION SELECT x.owner_id FROM space_members m JOIN spaces x ON x.id = m.space_id WHERE m.user_id = ${me}
        UNION SELECT ${me}::text))`);
    where.push(`(s.visibility <> 'private' OR s.owner_id = ${me} OR EXISTS (SELECT 1 FROM space_members m WHERE m.space_id = s.id AND m.user_id = ${me}))`);
  } else {
    where.push(opts.includeLink ? `s.visibility <> 'private'` : `s.visibility = 'public'`);
  }
  if (kind === 'nearby') {
    if (opts.lat === undefined || opts.lng === undefined) return [];
    const r = Math.min(opts.radiusM ?? 5000, 50_000);
    const dLat = r / 111_320;
    const dLng = r / (111_320 * Math.max(0.05, Math.cos((opts.lat * Math.PI) / 180)));
    params.push(opts.lat - dLat, opts.lat + dLat, opts.lng - dLng, opts.lng + dLng);
    const n = params.length;
    where.push(`s.anchor_lat BETWEEN $${n - 3} AND $${n - 2} AND s.anchor_lng BETWEEN $${n - 1} AND $${n}`);
  }
  if (kind === 'new') where.push(`s.created_at > now() - interval '7 days'`);
  params.push(Math.min(opts.limit ?? 50, 100));

  const { rows } = await q.query<{
    id: string;
    title: string;
    owner_id: string;
    owner_name: string;
    votes: number;
    score: number;
    snapshot_id: string | null;
  }>(
    `WITH rs AS (
       SELECT r.space_id, r.score,
         r.weight * CASE WHEN r.score = 5 AND EXISTS (
           SELECT 1 FROM ratings r2 JOIN spaces s2 ON s2.id = r2.space_id
           WHERE r2.season_id = r.season_id AND r2.score = 5 AND r2.user_id = s.owner_id AND s2.owner_id = r.user_id
         ) THEN 0 ELSE 1 END AS w
       FROM ratings r JOIN spaces s ON s.id = r.space_id
       WHERE r.season_id = $1
     ),
     agg AS (SELECT space_id, sum(w * score) AS ws, sum(w) AS w, count(*)::int AS votes FROM rs GROUP BY space_id),
     mean AS (SELECT COALESCE(sum(w * score) / NULLIF(sum(w), 0), $3) AS m FROM rs)
     SELECT s.id, s.title, s.owner_id, u.display_name AS owner_name, agg.votes,
       (($2 * mean.m + agg.ws) / ($2 + agg.w))::float8 AS score,
       (SELECT sn.id FROM snapshots sn WHERE sn.space_id = s.id AND sn.thumb IS NOT NULL ORDER BY sn.created_at DESC LIMIT 1) AS snapshot_id
     FROM agg JOIN spaces s ON s.id = agg.space_id JOIN users u ON u.id = s.owner_id CROSS JOIN mean
     WHERE ${where.join(' AND ')}
     ORDER BY score DESC, agg.votes DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows.map((r, i) => ({
    rank: i + 1,
    spaceId: r.id,
    title: r.title,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    score: Math.round(Number(r.score) * 1000) / 1000,
    votes: r.votes,
    snapshotId: r.snapshot_id,
  }));
}

/** Summary for the rating panel of one space. */
export async function spaceRating(q: Queryable, spaceId: string, userId: string | null) {
  const space = await getSpace(q, spaceId);
  const season = await activeSeason(q, space.module);
  if (!season) return { season: null, score: null, votes: 0, myScore: null, canRate: false, reason: 'season_closed', remoteAllowed: false };
  const role = userId ? await roleIn(q, space, userId) : null;
  const agg = await q.query<{ votes: number; ws: number | null; w: number | null }>(
    'SELECT count(*)::int AS votes, sum(weight * score)::float8 AS ws, sum(weight)::float8 AS w FROM ratings WHERE season_id = $1 AND space_id = $2',
    [season.id, spaceId],
  );
  const mean = await q.query<{ m: number | null }>('SELECT (sum(weight * score) / NULLIF(sum(weight), 0))::float8 AS m FROM ratings WHERE season_id = $1', [season.id]);
  const a = agg.rows[0]!;
  const m = mean.rows[0]?.m ?? DEFAULT_MEAN;
  const score = a.votes ? Math.round(((SMOOTHING_C * m + (a.ws ?? 0)) / (SMOOTHING_C + (a.w ?? 0))) * 100) / 100 : null;
  const mine = userId
    ? await q.query<{ score: number }>('SELECT score FROM ratings WHERE season_id = $1 AND space_id = $2 AND user_id = $3', [season.id, spaceId, userId])
    : { rows: [] };
  const published = await q.query('SELECT 1 FROM snapshots WHERE space_id = $1 LIMIT 1', [spaceId]);
  const reason = !userId ? 'login' : !role ? 'forbidden' : PARTICIPANTS.includes(role) ? 'own_space' : null;
  return {
    season,
    score,
    votes: a.votes,
    myScore: mine.rows[0]?.score ?? null,
    canRate: reason === null,
    reason,
    remoteAllowed: published.rows.length > 0,
    hasAnchor: space.anchor !== null,
    minVisitSeconds: MIN_VISIT_SECONDS,
  };
}

export const SEASON_REWARDS = [1000, 600, 400, 150, 150, 150, 150, 150, 150, 150];
export const WINNER_ITEM = 'ny-crystal-star';

/**
 * Closes a season: the top 10 public spaces go to the hall of fame, owners get
 * coins, the top 3 also get the winners' ornament. Runs once per season.
 */
export async function closeSeason(q: Queryable, seasonId: string): Promise<{ winners: LeaderboardEntry[] }> {
  const { rows } = await q.query<{ status: string }>('SELECT status FROM seasons WHERE id = $1 FOR UPDATE', [seasonId]);
  if (!rows[0]) throw new ApiError('not_found');
  if (rows[0].status === 'closed') throw new ApiError('rejected', { reason: 'already_closed' });
  const top = await leaderboard(q, seasonId, 'global', { limit: SEASON_REWARDS.length });
  for (const e of top) {
    await q.query(
      `INSERT INTO hall_of_fame (season_id, space_id, owner_id, owner_name, title, rank, score, votes, snapshot_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [seasonId, e.spaceId, e.ownerId, e.ownerName, e.title, e.rank, e.score, e.votes, e.snapshotId],
    );
    await changeBalance(q, e.ownerId, SEASON_REWARDS[e.rank - 1]!, 'season_reward', `${seasonId}:${e.rank}`);
    if (e.rank <= 3) await giveItems(q, e.ownerId, WINNER_ITEM, 1);
  }
  await q.query(`UPDATE seasons SET status = 'closed', closed_at = now() WHERE id = $1`, [seasonId]);
  return { winners: top };
}

export async function hallOfFame(q: Queryable, seasonId?: string) {
  const { rows } = await q.query<{
    season_id: string;
    season_title: string;
    space_id: string;
    owner_id: string;
    owner_name: string;
    title: string;
    rank: number;
    score: number;
    votes: number;
    snapshot_id: string | null;
  }>(
    `SELECT h.season_id, se.title AS season_title, h.space_id, h.owner_id, h.owner_name, h.title, h.rank, h.score, h.votes, h.snapshot_id
     FROM hall_of_fame h JOIN seasons se ON se.id = h.season_id
     WHERE NOT h.hidden ${seasonId ? 'AND h.season_id = $1' : ''}
     ORDER BY se.starts_at DESC, h.rank`,
    seasonId ? [seasonId] : [],
  );
  return rows.map((r) => ({
    seasonId: r.season_id,
    seasonTitle: r.season_title,
    spaceId: r.space_id,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    title: r.title,
    rank: r.rank,
    score: Number(r.score),
    votes: r.votes,
    snapshotId: r.snapshot_id,
  }));
}

/** The owner hides (or shows again) their own entry. */
export async function setHallHidden(q: Queryable, seasonId: string, spaceId: string, userId: string, hidden: boolean): Promise<void> {
  const { rows } = await q.query<{ owner_id: string }>('SELECT owner_id FROM hall_of_fame WHERE season_id = $1 AND space_id = $2', [seasonId, spaceId]);
  if (!rows[0]) throw new ApiError('not_found');
  if (rows[0].owner_id !== userId) throw new ApiError('forbidden');
  await q.query('UPDATE hall_of_fame SET hidden = $3 WHERE season_id = $1 AND space_id = $2', [seasonId, spaceId, hidden]);
}
