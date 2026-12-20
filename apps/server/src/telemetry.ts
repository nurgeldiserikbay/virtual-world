/**
 * Our own, minimal analytics and error reports — no third-party service.
 *
 * The game sends small batches: named events (what players do) and errors
 * (what broke on their phones). Players are told apart by a random id kept in
 * the browser, plus the account id when signed in. Nothing else about the
 * person is stored. Events older than 90 days are deleted.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Queryable } from './db.js';

/** Event names the game may send; anything else is dropped. */
export const EVENT_NAMES = [
  'app_open',
  'menu_ready',
  'play_click',
  'mode_start',
  'mode_fail',
  'shop_open',
  'tree_placed',
  'item_placed',
  'rope_hung',
  /** Putting something up was given up: the item and what the phone saw under the aim. */
  'place_cancel',
  'photo',
  'video',
  'share',
  'tip',
  'ad_reward',
  'login',
  'quest_claim',
  /** One per AR session: smoothness, timings, how well places were found (apps/game/src/metrics.ts). */
  'ar_metrics',
  'ar_extras_fail',
  /** The previous start froze or crashed: how far it had got (game bootGuard.ts). */
  'boot_stuck',
  /** The menu is on screen (before the 3D engine is ready). */
  'menu_shell',
  /** Once per visit: phone model, system, browser (so failures can be grouped by device). */
  'device',
  /** Native AR started: which features this phone granted. */
  'ar_start',
  /** The hand network: loaded, failed, or how fast it answers. */
  'hand_state',
  /** GPS error measured at a tree found by the camera: an error vector, never a position (game geo/gpsTruth.ts). */
  'gps_truth',
] as const;

/** Steps of the main path, in order: how many players get how far. */
export const FUNNEL = ['app_open', 'play_click', 'mode_start', 'tree_placed', 'item_placed'] as const;

const prop = z.union([z.string().max(120), z.number(), z.boolean(), z.null()]);
export const telemetryBody = z.object({
  anonId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
  /** Sign-in token (beacons cannot send headers). */
  token: z.string().max(200).optional(),
  version: z.string().max(40).optional(),
  /** Phone model, system and browser ("SM-A515F · Android 10 · Chrome 131"): user agents no longer name the model. */
  device: z.string().max(120).optional(),
  events: z
    .array(z.object({ name: z.string().max(40), props: z.record(z.string().max(40), prop).optional() }))
    .max(50)
    .default([]),
  errors: z
    .array(z.object({ message: z.string().max(500), stack: z.string().max(4000).optional(), url: z.string().max(300).optional() }))
    .max(10)
    .default([]),
});
export type TelemetryBody = z.infer<typeof telemetryBody>;

/** A rough per-sender limit, so one broken phone cannot flood the tables. */
const recent = new Map<string, { n: number; since: number }>();
export function allowTelemetry(key: string, now = Date.now()): boolean {
  const r = recent.get(key);
  if (!r || now - r.since > 60_000) {
    recent.set(key, { n: 1, since: now });
    if (recent.size > 20_000) recent.clear();
    return true;
  }
  r.n++;
  return r.n <= 30;
}

/** Same error, same row: the message and the first line of code it points at. */
export function errorFingerprint(message: string, stack = ''): string {
  const frame = stack.split('\n').find((l) => /:\d+:\d+/.test(l)) ?? '';
  // Build hashes in file names change with every release: keep only the file stem.
  const where = frame.replace(/https?:\/\/[^/]+/, '').replace(/-[A-Za-z0-9_]{6,}\.js/, '.js').replace(/:\d+:\d+/, '');
  return createHash('sha1').update(`${message.slice(0, 200)}|${where.trim()}`).digest('hex').slice(0, 20);
}

export async function recordTelemetry(q: Queryable, body: TelemetryBody, userId: string | null, ua: string): Promise<void> {
  const allowed = new Set<string>(EVENT_NAMES);
  for (const e of body.events) {
    if (!allowed.has(e.name)) continue;
    await q.query('INSERT INTO events (anon_id, user_id, name, props, version) VALUES ($1, $2, $3, $4::jsonb, $5)', [
      body.anonId,
      userId,
      e.name,
      JSON.stringify(e.props ?? {}),
      body.version ?? null,
    ]);
  }
  for (const err of body.errors) {
    const fp = errorFingerprint(err.message, err.stack);
    await q.query(
      `INSERT INTO client_errors (fingerprint, message, stack, url, ua, version, players)
       VALUES ($1, $2, $3, $4, $5, $6, ARRAY[$7])
       ON CONFLICT (fingerprint) DO UPDATE SET
         count = client_errors.count + 1, last_at = now(), version = EXCLUDED.version, ua = EXCLUDED.ua,
         players = CASE WHEN $7 = ANY(client_errors.players) OR cardinality(client_errors.players) >= 200
                        THEN client_errors.players ELSE array_append(client_errors.players, $7) END`,
      [fp, err.message, err.stack ?? null, err.url ?? null, (body.device ? `${body.device} | ${ua}` : ua).slice(0, 300), body.version ?? null, body.anonId],
    );
  }
}

export async function pruneTelemetry(q: Queryable): Promise<void> {
  await q.query(`DELETE FROM events WHERE at < now() - interval '90 days'`);
  await q.query(`DELETE FROM client_errors WHERE last_at < now() - interval '90 days'`);
}

export interface Analytics {
  days: number;
  funnel: { step: string; players: number }[];
  daily: { day: string; players: number; newPlayers: number }[];
  /** Of the players first seen on a day, how many came back the next day. */
  retention: { day: string; cohort: number; returned: number }[];
  topItems: { item: string; n: number }[];
  modes: { kind: string; n: number }[];
  /** Per phone model: how many players, and which view each could start. Shows where AR fails. */
  devices: { model: string; players: number; ar: number; slam: number; camera: number; arFail: number; arReason: string | null }[];
  /**
   * Per phone model: the GPS accuracy phones report against their real error,
   * measured at trees found by the camera. `ratio` > 1: the model claims better than it is.
   */
  gps: { model: string; samples: number; players: number; claimedM: number; realM: number; ratio: number }[];
  errors: { fingerprint: string; message: string; stack: string | null; count: number; players: number; firstAt: string; lastAt: string; version: string | null; ua: string | null }[];
}

export async function analytics(q: Queryable, days: number): Promise<Analytics> {
  const since = `now() - interval '${Math.max(1, Math.min(90, Math.floor(days)))} days'`;
  const funnel: Analytics['funnel'] = [];
  for (const step of FUNNEL) {
    const { rows } = await q.query<{ n: number }>(`SELECT count(DISTINCT anon_id)::int AS n FROM events WHERE name = $1 AND at > ${since}`, [step]);
    funnel.push({ step, players: rows[0]!.n });
  }
  const { rows: daily } = await q.query<{ day: string; players: number; new_players: number }>(
    `WITH first AS (SELECT anon_id, min(at)::date AS d FROM events GROUP BY anon_id)
     SELECT to_char(e.at::date, 'YYYY-MM-DD') AS day, count(DISTINCT e.anon_id)::int AS players,
            count(DISTINCT e.anon_id) FILTER (WHERE f.d = e.at::date)::int AS new_players
       FROM events e JOIN first f USING (anon_id)
      WHERE e.at > ${since} GROUP BY e.at::date ORDER BY e.at::date`,
  );
  const { rows: retention } = await q.query<{ day: string; cohort: number; returned: number }>(
    `WITH first AS (SELECT anon_id, min(at)::date AS d FROM events GROUP BY anon_id),
          seen AS (SELECT DISTINCT anon_id, at::date AS d FROM events)
     SELECT to_char(f.d, 'YYYY-MM-DD') AS day, count(*)::int AS cohort,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM seen s WHERE s.anon_id = f.anon_id AND s.d = f.d + 1))::int AS returned
       FROM first f WHERE f.d > (${since})::date AND f.d < current_date
      GROUP BY f.d ORDER BY f.d`,
  );
  const { rows: topItems } = await q.query<{ item: string; n: number }>(
    `SELECT props->>'item' AS item, count(*)::int AS n FROM events
      WHERE name = 'item_placed' AND at > ${since} AND props ? 'item' GROUP BY 1 ORDER BY 2 DESC LIMIT 15`,
  );
  const { rows: modes } = await q.query<{ kind: string; n: number }>(
    `SELECT COALESCE(props->>'kind', '?') AS kind, count(DISTINCT anon_id)::int AS n FROM events
      WHERE name = 'mode_start' AND at > ${since} GROUP BY 1 ORDER BY 2 DESC`,
  );
  const { rows: devices } = await q.query<{ model: string; players: number; ar: number; slam: number; camera: number; ar_fail: number; ar_reason: string | null }>(
    `WITH dev AS (
       SELECT DISTINCT ON (anon_id) anon_id, COALESCE(NULLIF(props->>'model', ''), '?') AS model
         FROM events WHERE name = 'device' AND at > ${since} ORDER BY anon_id, at DESC),
     fails AS (
       SELECT d.model, e.props->>'reason' AS reason, count(*) AS n
         FROM events e JOIN dev d USING (anon_id)
        WHERE e.name = 'mode_fail' AND e.props->>'kind' = 'ar' AND e.at > ${since}
        GROUP BY 1, 2)
     SELECT d.model, count(DISTINCT d.anon_id)::int AS players,
            count(DISTINCT e.anon_id) FILTER (WHERE e.name = 'mode_start' AND e.props->>'kind' = 'ar')::int AS ar,
            count(DISTINCT e.anon_id) FILTER (WHERE e.name = 'mode_start' AND e.props->>'kind' = 'slam')::int AS slam,
            count(DISTINCT e.anon_id) FILTER (WHERE e.name = 'mode_start' AND e.props->>'kind' = 'camera')::int AS camera,
            count(DISTINCT e.anon_id) FILTER (WHERE e.name = 'mode_fail' AND e.props->>'kind' = 'ar')::int AS ar_fail,
            (SELECT f.reason FROM fails f WHERE f.model = d.model ORDER BY f.n DESC LIMIT 1) AS ar_reason
       FROM dev d LEFT JOIN events e ON e.anon_id = d.anon_id AND e.at > ${since} AND e.name IN ('mode_start', 'mode_fail')
      GROUP BY d.model ORDER BY players DESC LIMIT 30`,
  );
  // Real GPS error: at each tree with samples of 3+ players, the median of all
  // samples is where everyone's GPS points; each sample's distance from it is
  // that phone's error then (the tree's own saved spot cancels out).
  const { rows: gps } = await q.query<{ model: string; samples: number; players: number; claimed: number; real: number }>(
    `WITH s AS (
       SELECT anon_id, props->>'space' AS sp, (props->>'dE')::float AS de, (props->>'dN')::float AS dn, (props->>'acc')::float AS acc
         FROM events WHERE name = 'gps_truth' AND at > ${since}
          AND jsonb_typeof(props->'dE') = 'number' AND jsonb_typeof(props->'dN') = 'number' AND jsonb_typeof(props->'acc') = 'number'),
     c AS (
       SELECT sp, percentile_cont(0.5) WITHIN GROUP (ORDER BY de) AS me, percentile_cont(0.5) WITHIN GROUP (ORDER BY dn) AS mn
         FROM s GROUP BY sp HAVING count(DISTINCT anon_id) >= 3),
     e AS (SELECT s.anon_id, s.acc, sqrt((s.de - c.me) ^ 2 + (s.dn - c.mn) ^ 2) AS err FROM s JOIN c USING (sp)),
     dev AS (
       SELECT DISTINCT ON (anon_id) anon_id, COALESCE(NULLIF(props->>'model', ''), '?') AS model
         FROM events WHERE name = 'device' ORDER BY anon_id, at DESC)
     SELECT COALESCE(dev.model, '?') AS model, count(*)::int AS samples, count(DISTINCT e.anon_id)::int AS players,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY e.acc) AS claimed,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY e.err) AS real
       FROM e LEFT JOIN dev USING (anon_id)
      GROUP BY 1 ORDER BY samples DESC LIMIT 30`,
  );
  const { rows: errors } = await q.query<{
    fingerprint: string; message: string; stack: string | null; count: number; players: number; first_at: string; last_at: string; version: string | null; ua: string | null;
  }>(
    `SELECT fingerprint, message, stack, count, cardinality(players)::int AS players, first_at::text, last_at::text, version, ua
       FROM client_errors WHERE last_at > ${since} ORDER BY last_at DESC LIMIT 50`,
  );
  return {
    days,
    funnel,
    daily: daily.map((d) => ({ day: d.day, players: d.players, newPlayers: d.new_players })),
    retention,
    topItems,
    modes,
    gps: gps.map((g) => ({
      model: g.model,
      samples: g.samples,
      players: g.players,
      claimedM: Math.round(g.claimed * 10) / 10,
      realM: Math.round(g.real * 10) / 10,
      ratio: g.claimed > 0 ? Math.round((g.real / g.claimed) * 100) / 100 : 0,
    })),
    devices: devices.map((d) => ({ model: d.model, players: d.players, ar: d.ar, slam: d.slam, camera: d.camera, arFail: d.ar_fail, arReason: d.ar_reason })),
    errors: errors.map((e) => ({ fingerprint: e.fingerprint, message: e.message, stack: e.stack, count: e.count, players: e.players, firstAt: e.first_at, lastAt: e.last_at, version: e.version, ua: e.ua })),
  };
}
