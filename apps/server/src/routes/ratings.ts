import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthUser } from '../auth.js';
import type { Db } from '../db.js';
import { ApiError } from '../errors.js';
import { activeSeason, getSeason, hallOfFame, leaderboard, listSeasons, rateSpace, setHallHidden, spaceRating, touchVisit, type LeaderboardKind } from '../ratings.js';
import { getSpace, roleIn } from '../spaces.js';
import { parse } from '../validation.js';

export interface RouteDeps {
  db: Db;
  currentUser: (req: FastifyRequest) => Promise<AuthUser | null>;
  requireUser: (req: FastifyRequest) => Promise<AuthUser>;
  defaultModule: string;
}

const rateBody = z.object({
  score: z.number().int().min(1).max(5),
  geo: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(100_000) }).nullable().default(null),
});

export function ratingRoutes(app: FastifyInstance, d: RouteDeps): void {
  const { db } = d;

  app.get('/api/seasons', async () => ({ seasons: await listSeasons(db) }));

  app.post<{ Params: { id: string } }>('/api/spaces/:id/visit', async (req) => {
    const user = await d.requireUser(req);
    const space = await getSpace(db, req.params.id);
    if (!(await roleIn(db, space, user.id))) throw new ApiError('forbidden');
    await touchVisit(db, space.id, user.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/spaces/:id/rating', async (req) => {
    const user = await d.currentUser(req);
    return spaceRating(db, req.params.id, user?.id ?? null);
  });

  app.put<{ Params: { id: string } }>('/api/spaces/:id/rating', async (req) => {
    const user = await d.requireUser(req);
    const body = parse(rateBody, req.body);
    return db.tx((q) => rateSpace(q, req.params.id, user.id, body.score, body.geo));
  });

  app.get<{ Querystring: { kind?: string; season?: string; module?: string; lat?: string; lng?: string; radiusM?: string } }>('/api/leaderboard', async (req) => {
    const user = await d.currentUser(req);
    const kind = (['global', 'nearby', 'friends', 'new'].includes(req.query.kind ?? '') ? req.query.kind : 'global') as LeaderboardKind;
    const season = req.query.season ? await getSeason(db, req.query.season) : await activeSeason(db, req.query.module ?? d.defaultModule);
    if (!season) return { season: null, entries: [] };
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const entries = await leaderboard(db, season.id, kind, {
      userId: user?.id ?? null,
      ...(Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : {}),
      radiusM: Number(req.query.radiusM ?? 5000) || 5000,
    });
    return { season, entries };
  });

  app.get<{ Querystring: { season?: string } }>('/api/hall', async (req) => ({ entries: await hallOfFame(db, req.query.season) }));

  app.patch<{ Params: { season: string; space: string } }>('/api/hall/:season/:space', async (req) => {
    const user = await d.requireUser(req);
    const body = parse(z.object({ hidden: z.boolean() }), req.body);
    await setHallHidden(db, req.params.season, req.params.space, user.id, body.hidden);
    return { ok: true };
  });
}
