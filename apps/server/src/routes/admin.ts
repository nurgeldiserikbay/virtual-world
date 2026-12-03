import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthUser } from '../auth.js';
import { ApiError } from '../errors.js';
import { changeBalance } from '../economy.js';
import { closeSeason, listSeasons } from '../ratings.js';
import { parse } from '../validation.js';
import { analytics } from '../telemetry.js';
import type { RouteDeps } from './ratings.js';
import type { CatalogStore } from '../catalog.js';
import type { AssetStore } from '../assets.js';

const seasonBody = z.object({
  id: z.string().regex(/^[a-z0-9-]{3,40}$/),
  title: z.string().trim().min(1).max(60),
  module: z.string().max(50),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
});

/** Admin API: everything here requires users.is_admin. */
export function adminRoutes(app: FastifyInstance, d: RouteDeps & { catalog: CatalogStore; assets: AssetStore }): void {
  const { db } = d;
  const requireAdmin = async (req: FastifyRequest): Promise<AuthUser> => {
    const u = await d.requireUser(req);
    if (!u.isAdmin) throw new ApiError('forbidden');
    return u;
  };

  app.get('/api/admin/stats', async (req) => {
    await requireAdmin(req);
    const one = async (sql: string): Promise<number> => Number((await db.query<{ n: number | string | null }>(sql)).rows[0]?.n ?? 0);
    const [users, usersToday, spaces, placements, coins, snapshots, ratings, adsToday, adRevenue] = await Promise.all([
      one('SELECT count(*)::int AS n FROM users'),
      one(`SELECT count(*)::int AS n FROM users WHERE created_at > now() - interval '1 day'`),
      one('SELECT count(*)::int AS n FROM spaces WHERE deleted_at IS NULL'),
      one(`SELECT count(*)::int AS n FROM placements WHERE status = 'placed'`),
      one('SELECT COALESCE(sum(balance), 0)::int AS n FROM wallets'),
      one('SELECT count(*)::int AS n FROM snapshots'),
      one('SELECT count(*)::int AS n FROM ratings'),
      one(`SELECT count(*)::int AS n FROM ad_sessions WHERE status = 'rewarded' AND rewarded_at > now() - interval '1 day'`),
      one(`SELECT COALESCE(sum(estimated_price), 0)::float8 AS n FROM ad_sessions WHERE status = 'rewarded' AND rewarded_at > now() - interval '1 day'`),
    ]);
    const ledger = await db.query<{ reason: string; delta: number; n: number }>(
      `SELECT reason, sum(delta)::int AS delta, count(*)::int AS n FROM ledger WHERE created_at > now() - interval '1 day' GROUP BY reason ORDER BY reason`,
    );
    return { users, usersToday, spaces, placements, coinsInWallets: coins, snapshots, ratings, adsToday, adRevenueToday: adRevenue, ledgerToday: ledger.rows };
  });

  app.get<{ Querystring: { days?: string } }>('/api/admin/analytics', async (req) => {
    await requireAdmin(req);
    return analytics(db, Number(req.query.days ?? 14) || 14);
  });

  app.get<{ Querystring: { q?: string } }>('/api/admin/users', async (req) => {
    await requireAdmin(req);
    const like = `%${(req.query.q ?? '').toLowerCase()}%`;
    const { rows } = await db.query(
      `SELECT u.id, u.email, u.display_name AS "displayName", u.is_admin AS "isAdmin", u.created_at AS "createdAt",
         COALESCE(w.balance, 0) AS coins,
         (SELECT count(*)::int FROM spaces s WHERE s.owner_id = u.id AND s.deleted_at IS NULL) AS spaces
       FROM users u LEFT JOIN wallets w ON w.user_id = u.id AND w.currency = 'coins'
       WHERE lower(u.email) LIKE $1 OR lower(u.display_name) LIKE $1
       ORDER BY u.created_at DESC LIMIT 50`,
      [like],
    );
    return { users: rows };
  });

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/coins', async (req) => {
    await requireAdmin(req);
    const body = parse(z.object({ delta: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0) }), req.body);
    const coins = await db.tx((q) => changeBalance(q, req.params.id, body.delta, 'admin_adjust', null));
    return { coins };
  });

  app.get('/api/admin/seasons', async (req) => {
    await requireAdmin(req);
    return { seasons: await listSeasons(db) };
  });

  app.post('/api/admin/seasons', async (req) => {
    await requireAdmin(req);
    const b = parse(seasonBody, req.body);
    if (Date.parse(b.endsAt) <= Date.parse(b.startsAt)) throw new ApiError('bad_request', { message: 'endsAt must be after startsAt' });
    await db.query('INSERT INTO seasons (id, title, module, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5)', [b.id, b.title, b.module, b.startsAt, b.endsAt]);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/admin/seasons/:id/close', async (req) => {
    await requireAdmin(req);
    return db.tx((q) => closeSeason(q, req.params.id));
  });

  app.get<{ Querystring: { q?: string; visibility?: string } }>('/api/admin/spaces', async (req) => {
    await requireAdmin(req);
    const like = `%${(req.query.q ?? '').toLowerCase()}%`;
    const vis = ['private', 'link', 'public'].includes(req.query.visibility ?? '') ? req.query.visibility : null;
    const { rows } = await db.query(
      `SELECT s.id, s.title, s.visibility, s.hidden_by_admin AS "hiddenByAdmin", s.created_at AS "createdAt", u.display_name AS "ownerName", u.email AS "ownerEmail",
         (SELECT count(*)::int FROM placements p WHERE p.space_id = s.id AND p.status = 'placed') AS items,
         (SELECT count(*)::int FROM ratings r WHERE r.space_id = s.id) AS votes,
         (SELECT sn.id FROM snapshots sn WHERE sn.space_id = s.id AND sn.thumb IS NOT NULL ORDER BY sn.created_at DESC LIMIT 1) AS "snapshotId"
       FROM spaces s JOIN users u ON u.id = s.owner_id
       WHERE s.deleted_at IS NULL AND (lower(s.title) LIKE $1 OR lower(u.display_name) LIKE $1 OR lower(u.email) LIKE $1)
         AND ($2::text IS NULL OR s.visibility = $2)
       ORDER BY s.created_at DESC LIMIT 100`,
      [like, vis],
    );
    return { spaces: rows };
  });

  app.post<{ Params: { id: string } }>('/api/admin/spaces/:id/hide', async (req) => {
    await requireAdmin(req);
    const body = parse(z.object({ hidden: z.boolean() }), req.body);
    await db.query('UPDATE spaces SET hidden_by_admin = $2 WHERE id = $1', [req.params.id, body.hidden]);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/admin/snapshots/:id', async (req) => {
    await requireAdmin(req);
    await db.query('DELETE FROM snapshots WHERE id = $1', [req.params.id]);
    return { ok: true };
  });

  // ---------- catalogue and assets ----------

  app.get<{ Querystring: { module?: string } }>('/api/admin/catalog', async (req) => {
    await requireAdmin(req);
    return { items: d.catalog.adminList(req.query.module) };
  });

  const saveBody = z.object({ def: z.unknown(), enabled: z.boolean().default(true), sort: z.number().int().min(0).max(1_000_000).nullable().default(null) });

  app.post('/api/admin/catalog', async (req) => {
    await requireAdmin(req);
    const b = parse(saveBody, req.body);
    return d.catalog.save(b.def, b.enabled, b.sort, false);
  });

  app.put<{ Params: { id: string } }>('/api/admin/catalog/:id', async (req) => {
    await requireAdmin(req);
    const b = parse(saveBody, req.body);
    if ((b.def as { id?: unknown } | null)?.id !== req.params.id) throw new ApiError('bad_request', { issues: ['id: cannot be changed'] });
    return d.catalog.save(b.def, b.enabled, b.sort, true);
  });

  app.post<{ Params: { id: string } }>('/api/admin/catalog/:id/enabled', async (req) => {
    await requireAdmin(req);
    const b = parse(z.object({ enabled: z.boolean() }), req.body);
    await d.catalog.setEnabled(req.params.id, b.enabled);
    return { ok: true };
  });

  app.post('/api/admin/assets', async (req) => {
    await requireAdmin(req);
    const body = req.body;
    if (!Buffer.isBuffer(body)) throw new ApiError('bad_request', { message: 'send the file as the request body with its content-type' });
    return d.assets.put(body, String(req.headers['content-type'] ?? '').split(';')[0]!.trim());
  });

  app.get('/api/admin/ads', async (req) => {
    await requireAdmin(req);
    const { rows } = await db.query(
      `SELECT a.ymid, a.status, a.reward, a.estimated_price AS "estimatedPrice", a.created_at AS "createdAt", a.rewarded_at AS "rewardedAt", u.email
       FROM ad_sessions a JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC LIMIT 100`,
    );
    return { sessions: rows };
  });
}
