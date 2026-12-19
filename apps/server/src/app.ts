import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { z } from 'zod';
import { isCell, isRegion, ROOM_MAX_PHOTOS, type ModuleManifest, type Role } from '@vw/shared';

/** How long one cell's trees may be kept (edge and browser), seconds. */
const CELL_TTL_S = 20;
import type { Db } from './db.js';
import { ApiError } from './errors.js';
import { bearer, checkCredentials, createSession, createUser, deleteSession, syncAdmin, userByToken, type AuthUser } from './auth.js';
import { adsConfigFromEnv, type AdsConfig } from './ads.js';
import { ratingRoutes } from './routes/ratings.js';
import { adRoutes } from './routes/ads.js';
import { adminRoutes } from './routes/admin.js';
import { parse } from './validation.js';
import { CatalogStore } from './catalog.js';
import { assetStoreFromEnv, type AssetStore } from './assets.js';
import { touchVisit } from './ratings.js';
import { SIGNUP_BONUS, SPACE_SLOT_PRICE, addEntitlement, balanceOf, changeBalance, entitlement, inventoryOf, FREE_SPACES } from './economy.js';
import {
  acceptInvite,
  createInvite,
  createSpace,
  deleteSpace,
  getPlacements,
  getSpace,
  members,
  moveItem,
  mySpace,
  nearby,
  treesInCell,
  cellsInRegion,
  addLinkObservation,
  placeItem,
  requireRole,
  roleIn,
  setAnchor,
  setRoom,
  putRoomPhoto,
  roomPhoto,
  MAX_ROOM_PHOTO_BYTES,
  storeItem,
  type Ctx,
} from './spaces.js';
import { importGuest } from './guestImport.js';
import { TIP_AMOUNTS, tipSpace, tipsOf } from './tips.js';
import { claimQuest, questStates } from './quests.js';
import { allowTelemetry, analytics, pruneTelemetry, recordTelemetry, telemetryBody } from './telemetry.js';
import { createSnapshot, getSnapshot, listSnapshots, snapshotThumb } from './snapshots.js';
import { addCrowdPrint, confirmCrowdPrint, listPrints, MAX_PRINT_BYTES, printBytes, putOwnerPrint } from './prints.js';
import { RealtimeHub } from './realtime.js';

// ---------- validation ----------

const vec3 = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() });
const quat = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]);
const anchor = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  headingDeg: z.number().min(0).max(360),
  accuracyM: z.number().min(0).max(10_000),
  createdAt: z.string().max(40),
});
const roomPose = z.object({ pos: vec3, rot: quat });
const roomBody = z.object({
  room: z
    .object({
      home: z.enum(['flat', 'house', 'outside']),
      storey: z.number().int().min(-5).max(200).nullable(),
      refs: z.object({ a: vec3, b: vec3 }).nullable(),
      marker: roomPose.nullable(),
      photos: z
        .array(
          z.object({
            n: z.number().int().min(0).max(ROOM_MAX_PHOTOS - 1),
            pose: roomPose,
            fovY: z.number().min(0.1).max(3),
            aspect: z.number().min(0.2).max(5),
            light: z.number().min(0).max(1).optional(),
          }),
        )
        .max(ROOM_MAX_PHOTOS),
      hintPhoto: z.number().int().min(0).max(ROOM_MAX_PHOTOS - 1).nullable(),
      updatedAt: z.string().max(40),
    })
    .nullable(),
});
const registerBody = z.object({ email: z.string().email().max(200), password: z.string().min(6).max(200), displayName: z.string().trim().min(1).max(40) });
const loginBody = z.object({ email: z.string().max(200), password: z.string().max(200) });
const ropePoint = vec3.extend({ on: z.string().max(100).optional(), rel: vec3.optional() });
const ropeState = z.object({
  length: z.number().positive().max(100),
  points: z.array(ropePoint).min(2).max(24),
  slack: z.array(z.number()).max(23),
  tail: z.boolean().optional(),
});
const magicState = z.object({ magic: z.object({ color: z.string().max(9).optional(), size: z.number().optional() }) });
const itemState = z.union([ropeState, magicState]);
const placeBody = z.object({
  itemDefId: z.string().max(100),
  parentId: z.string().max(100).nullable(),
  slotIndex: z.number().int().min(0).max(1000).nullable(),
  pos: vec3,
  rot: quat,
  state: itemState.optional(),
});
const moveBody = placeBody.omit({ itemDefId: true }).extend({ version: z.number().int().min(1) });
const spacePatch = z.object({ title: z.string().trim().min(1).max(60).optional(), visibility: z.enum(['private', 'link', 'public']).optional() });
const inviteBody = z.object({
  role: z.enum(['editor', 'contributor', 'viewer']),
  hours: z.number().int().min(1).max(24 * 30).default(72),
  maxUses: z.number().int().min(1).max(500).default(20),
});
const guestDraft = z.object({
  module: z.string().max(50),
  anchor: anchor.nullable(),
  placements: z
    .array(
      z.object({
        id: z.string().max(100),
        itemDefId: z.string().max(100),
        parentId: z.string().max(100).nullable(),
        slotIndex: z.number().int().min(0).max(1000).nullable(),
        pos: vec3,
        rot: quat,
        status: z.enum(['placed', 'stored']),
        state: itemState.optional(),
      }),
    )
    .max(1000),
});
const wsClientMsg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('drag'), placementId: z.string().max(100), pos: vec3, rot: quat }),
  z.object({ type: z.literal('ping') }),
]);


export interface AppOptions {
  db: Db;
  modules: ModuleManifest[];
  logger?: boolean;
  corsOrigin?: string | string[] | boolean;
  /** Accounts that become admins on login/registration. */
  adminEmails?: string[];
  ads?: AdsConfig;
  /** Where uploaded models and images are kept (default: ./data/assets on disk). */
  assets?: AssetStore;
  /** How often to re-read the catalogue for edits made on other servers; 0 — never. */
  catalogRefreshMs?: number;
}

export interface App {
  server: FastifyInstance;
  hub: RealtimeHub;
  catalog: CatalogStore;
}

export async function buildApp(opts: AppOptions): Promise<App> {
  const { db } = opts;
  const catalog = new CatalogStore(db, opts.modules);
  await catalog.init(opts.catalogRefreshMs ?? 30_000);
  const assets = opts.assets ?? assetStoreFromEnv();
  const ctx: Ctx = { modules: opts.modules, defs: catalog.defs };
  const hub = new RealtimeHub();
  const adminEmails = new Set((opts.adminEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean));
  const ads = opts.ads ?? adsConfigFromEnv({});
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1_000_000 });

  // The game runs on another origin: every method it uses must pass the preflight
  // (the plugin allows only GET, HEAD and POST unless told otherwise).
  await app.register(cors, {
    origin: opts.corsOrigin ?? true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 86400,
  });
  app.addHook('onRequest', async () => {
    catalog.refreshIfStale();
  });
  // Raw uploads (models, images) for the admin asset endpoint.
  app.addContentTypeParser(['model/gltf-binary', 'image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'], { parseAs: 'buffer', bodyLimit: 16 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) return reply.status(err.status).send({ error: err.code, ...err.details });
    const e = err as { validation?: unknown; statusCode?: number; message?: string };
    if (e.validation || e.statusCode === 400) return reply.status(400).send({ error: 'bad_request', message: e.message });
    app.log.error(err);
    return reply.status(500).send({ error: 'internal' });
  });

  const currentUser = (req: FastifyRequest): Promise<AuthUser | null> => userByToken(db, bearer(req.headers.authorization));
  const requireUser = async (req: FastifyRequest): Promise<AuthUser> => {
    const u = await currentUser(req);
    if (!u) throw new ApiError('unauthorized');
    return u;
  };

  // ---------- health & catalog ----------

  void pruneTelemetry(db).catch(() => undefined);
  app.get('/api/health', async () => ({ ok: true }));

  // ---------- analytics and error reports from the game ----------
  // Sent as text/plain so browsers can use sendBeacon across origins.
  app.post('/api/t', async (req, reply) => {
    let raw: unknown = req.body;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch {
        return reply.code(204).send();
      }
    }
    const parsed = telemetryBody.safeParse(raw);
    if (!parsed.success || !allowTelemetry(`${req.ip}|${parsed.data.anonId}`)) return reply.code(204).send();
    const user = parsed.data.token ? await userByToken(db, parsed.data.token).catch(() => null) : null;
    await recordTelemetry(db, parsed.data, user?.id ?? null, String(req.headers['user-agent'] ?? ''));
    return reply.code(204).send();
  });

  app.get<{ Params: { module: string } }>('/api/catalog/:module', async (req) => catalog.manifest(req.params.module));

  app.get<{ Params: { key: string } }>('/api/assets/:key', async (req, reply) => {
    // With a CDN in front of the bucket, send the browser there.
    const cdn = assets.publicUrl?.(req.params.key);
    if (cdn) return reply.header('cache-control', 'public, max-age=31536000, immutable').redirect(cdn, 301);
    const a = await assets.get(req.params.key);
    return reply.header('content-type', a.mime).header('cache-control', 'public, max-age=31536000, immutable').send(a.bytes);
  });

  // ---------- auth ----------

  app.post('/api/auth/register', async (req) => {
    const body = parse(registerBody, req.body);
    return db.tx(async (q) => {
      const user = await syncAdmin(q, await createUser(q, body.email, body.password, body.displayName), adminEmails);
      await changeBalance(q, user.id, SIGNUP_BONUS, 'signup_bonus', user.id);
      return { token: await createSession(q, user.id), user };
    });
  });

  app.post('/api/auth/login', async (req) => {
    const body = parse(loginBody, req.body);
    const user = await syncAdmin(db, await checkCredentials(db, body.email, body.password), adminEmails);
    return { token: await createSession(db, user.id), user };
  });

  app.post('/api/auth/logout', async (req) => {
    const token = bearer(req.headers.authorization);
    if (token) await deleteSession(db, token);
    return { ok: true };
  });

  // ---------- me ----------

  app.get('/api/me', async (req) => {
    const user = await requireUser(req);
    const [coins, inventory, slots, spaces] = await Promise.all([
      balanceOf(db, user.id),
      inventoryOf(db, user.id),
      entitlement(db, user.id, 'space_slot'),
      db.query<{ id: string; module: string; title: string }>('SELECT id, module, title FROM spaces WHERE owner_id = $1 AND deleted_at IS NULL ORDER BY created_at', [user.id]),
    ]);
    return { user, wallet: { coins }, inventory, spaceSlots: FREE_SPACES + slots, spaceSlotPrice: SPACE_SLOT_PRICE, spaces: spaces.rows };
  });

  app.post<{ Querystring: { module?: string } }>('/api/me/space', async (req) => {
    const user = await requireUser(req);
    const moduleId = req.query.module ?? opts.modules[0]!.id;
    return db.tx(async (q) => {
      const space = await mySpace(q, ctx, user.id, moduleId);
      return { space, placements: await getPlacements(q, space.id), role: 'owner' as Role };
    });
  });

  app.post('/api/me/space-slots', async (req) => {
    const user = await requireUser(req);
    return db.tx(async (q) => {
      const coins = await changeBalance(q, user.id, -SPACE_SLOT_PRICE, 'space_slot', null);
      await addEntitlement(q, user.id, 'space_slot', 1);
      return { coins, spaceSlots: FREE_SPACES + (await entitlement(q, user.id, 'space_slot')) };
    });
  });

  app.post('/api/me/import-guest', async (req) => {
    const user = await requireUser(req);
    const draft = parse(guestDraft, req.body);
    const result = await db.tx((q) => importGuest(q, ctx, user.id, draft));
    hub.publish(result.spaceId, { type: 'space.updated', spaceVersion: (await getSpace(db, result.spaceId)).version });
    return result;
  });

  // ---------- spaces ----------

  app.post('/api/spaces', async (req) => {
    const user = await requireUser(req);
    const body = parse(z.object({ module: z.string().max(50), title: z.string().trim().min(1).max(60) }), req.body);
    return db.tx((q) => createSpace(q, ctx, user.id, body.module, body.title));
  });

  app.get<{ Querystring: { lat?: string; lng?: string; radiusM?: string; items?: string } }>('/api/spaces/nearby', async (req) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusM = Math.min(Number(req.query.radiusM ?? 2000), 20_000);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusM)) throw new ApiError('bad_request');
    const spaces = await nearby(db, lat, lng, radiusM);
    // ?items=1 — for drawing the trees around the player in AR: the nearest few, with what stands in them.
    if (req.query.items !== '1') return { spaces };
    const near = spaces.slice(0, 8);
    const placements = await Promise.all(near.map((s) => getPlacements(db, s.id)));
    return { spaces: near.map((s, i) => ({ ...s, placements: placements[i]!.filter((p) => p.status === 'placed') })) };
  });

  // Public trees of one map cell, with what stands in them (for AR around the
  // player). The same for everyone: kept at the edge and in browsers briefly.
  app.get<{ Params: { cell: string } }>('/api/cells/:cell/trees', async (req, reply) => {
    if (!isCell(req.params.cell)) throw new ApiError('bad_request');
    const spaces = await treesInCell(db, req.params.cell);
    reply.header('cache-control', `public, max-age=${CELL_TTL_S}`);
    return { cell: req.params.cell, spaces };
  });

  // Which cells of a region hold public trees: the phone then asks only for those.
  // Kept as briefly as the cells themselves, so a new tree shows up as fast.
  app.get<{ Params: { region: string } }>('/api/regions/:region/cells', async (req, reply) => {
    if (!isRegion(req.params.region)) throw new ApiError('bad_request');
    const cells = await cellsInRegion(db, req.params.region);
    reply.header('cache-control', `public, max-age=${CELL_TTL_S}`);
    return { region: req.params.region, cells };
  });

  // A phone saw two trees exactly at once: where the second stands from the first.
  const linkBody = z.object({
    a: z.string().min(1).max(64),
    b: z.string().min(1).max(64),
    pose: z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite(), yaw: z.number().finite() }),
  });
  app.post('/api/links', async (req) => {
    const user = await requireUser(req);
    const body = parse(linkBody, req.body);
    return { trusted: await db.tx((q) => addLinkObservation(q, user.id, body.a, body.b, body.pose)) };
  });

  app.get<{ Params: { id: string } }>('/api/spaces/:id', async (req) => {
    const user = await currentUser(req);
    const space = await getSpace(db, req.params.id);
    const role = await requireRole(db, space, user?.id ?? null, ['owner', 'editor', 'contributor', 'viewer']);
    // Opening someone else's space starts the visit needed before rating it.
    if (user && role !== 'owner') await touchVisit(db, space.id, user.id);
    return { space, placements: await getPlacements(db, space.id), role };
  });

  app.patch<{ Params: { id: string } }>('/api/spaces/:id', async (req) => {
    const user = await requireUser(req);
    const body = parse(spacePatch, req.body);
    const space = await db.tx(async (q) => {
      const s = await getSpace(q, req.params.id, true);
      await requireRole(q, s, user.id, ['owner']);
      await q.query('UPDATE spaces SET title = COALESCE($2, title), visibility = COALESCE($3, visibility), version = version + 1 WHERE id = $1', [
        s.id,
        body.title ?? null,
        body.visibility ?? null,
      ]);
      return getSpace(q, s.id);
    });
    hub.publish(space.id, { type: 'space.updated', spaceVersion: space.version });
    return space;
  });

  app.delete<{ Params: { id: string } }>('/api/spaces/:id', async (req) => {
    const user = await requireUser(req);
    await db.tx((q) => deleteSpace(q, req.params.id, user.id));
    hub.publish(req.params.id, { type: 'space.deleted' });
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>('/api/spaces/:id/anchor', async (req) => {
    const user = await requireUser(req);
    const body = parse(anchor, req.body);
    const space = await db.tx(async (q) => {
      const s = await getSpace(q, req.params.id, true);
      await requireRole(q, s, user.id, ['owner', 'editor']);
      return setAnchor(q, s.id, body);
    });
    hub.publish(space.id, { type: 'space.updated', spaceVersion: space.version });
    return space;
  });

  // ---------- the real room behind a space ----------

  app.put<{ Params: { id: string } }>('/api/spaces/:id/room', async (req) => {
    const user = await requireUser(req);
    const { room } = parse(roomBody, req.body);
    if (room && new Set(room.photos.map((p) => p.n)).size !== room.photos.length) throw new ApiError('bad_request', { message: 'duplicate photo index' });
    const space = await db.tx(async (q) => {
      const s = await getSpace(q, req.params.id, true);
      await requireRole(q, s, user.id, ['owner', 'editor']);
      return setRoom(q, s.id, room);
    });
    hub.publish(space.id, { type: 'space.updated', spaceVersion: space.version });
    return space;
  });

  app.put<{ Params: { id: string; n: string } }>(
    '/api/spaces/:id/room/photos/:n',
    { bodyLimit: MAX_ROOM_PHOTO_BYTES + 1024 },
    async (req) => {
      const user = await requireUser(req);
      if (!Buffer.isBuffer(req.body)) throw new ApiError('bad_request', { message: 'send the photo as image/jpeg' });
      const body = req.body;
      await db.tx(async (q) => {
        const s = await getSpace(q, req.params.id, true);
        await requireRole(q, s, user.id, ['owner', 'editor']);
        await putRoomPhoto(q, s.id, Number(req.params.n), body);
      });
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string; n: string } }>('/api/spaces/:id/room/photos/:n', async (req, reply) => {
    const user = await currentUser(req);
    const space = await getSpace(db, req.params.id);
    await requireRole(db, space, user?.id ?? null, ['owner', 'editor', 'contributor', 'viewer']);
    const jpeg = await roomPhoto(db, space.id, Number(req.params.n));
    // The URL carries the room's update time, so a new photo gets a new URL.
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=604800').send(jpeg);
  });

  // ---------- place prints (finding the tree without photos) ----------

  app.get<{ Params: { id: string } }>('/api/spaces/:id/prints', async (req) => {
    const user = await currentUser(req);
    const space = await getSpace(db, req.params.id);
    await requireRole(db, space, user?.id ?? null, ['owner', 'editor', 'contributor', 'viewer']);
    return { prints: await listPrints(db, space.id) };
  });

  app.get<{ Params: { id: string; n: string } }>('/api/spaces/:id/prints/:n', async (req, reply) => {
    const user = await currentUser(req);
    const space = await getSpace(db, req.params.id);
    await requireRole(db, space, user?.id ?? null, ['owner', 'editor', 'contributor', 'viewer']);
    const bytes = await printBytes(db, space.id, Number(req.params.n));
    // The URL carries the print's version (`?v=`), so it never changes under one URL.
    const scope = space.visibility === 'public' ? 'public' : 'private';
    return reply.header('content-type', 'application/octet-stream').header('cache-control', `${scope}, max-age=31536000, immutable`).send(bytes);
  });

  app.put<{ Params: { id: string; n: string } }>('/api/spaces/:id/prints/:n', { bodyLimit: MAX_PRINT_BYTES + 1024 }, async (req) => {
    const user = await requireUser(req);
    if (!Buffer.isBuffer(req.body)) throw new ApiError('bad_request', { message: 'send the print as application/octet-stream' });
    const body = req.body;
    await db.tx(async (q) => {
      const s = await getSpace(q, req.params.id, true);
      await requireRole(q, s, user.id, ['owner', 'editor']);
      await putOwnerPrint(q, s.id, Number(req.params.n), body, user.id);
    });
    return { ok: true };
  });

  /** Someone who found the tree adds what they saw: the place gets known from more sides. */
  app.post<{ Params: { id: string } }>('/api/spaces/:id/prints', { bodyLimit: MAX_PRINT_BYTES + 1024 }, async (req) => {
    const user = await requireUser(req);
    if (!Buffer.isBuffer(req.body)) throw new ApiError('bad_request', { message: 'send the print as application/octet-stream' });
    const body = req.body;
    const n = await db.tx(async (q) => {
      const s = await getSpace(q, req.params.id, true);
      await requireRole(q, s, user.id, ['owner', 'editor', 'contributor', 'viewer']);
      return addCrowdPrint(q, s.id, body, user.id);
    });
    return { n };
  });

  /** This phone's find agreed with a passer-by's print and a trusted one: the print can be trusted. */
  app.post<{ Params: { id: string; n: string } }>('/api/spaces/:id/prints/:n/confirm', async (req) => {
    const user = await requireUser(req);
    const trusted = await db.tx(async (q) => {
      const s = await getSpace(q, req.params.id, true);
      await requireRole(q, s, user.id, ['owner', 'editor', 'contributor', 'viewer']);
      return confirmCrowdPrint(q, s.id, Number(req.params.n), user.id);
    });
    return { trusted };
  });

  app.post<{ Params: { id: string } }>('/api/spaces/:id/placements', async (req) => {
    const user = await requireUser(req);
    const body = parse(placeBody, req.body);
    const change = await db.tx((q) => placeItem(q, ctx, req.params.id, user.id, body));
    hub.publish(req.params.id, { type: 'placement.upsert', placements: [change.placement], spaceVersion: change.spaceVersion, by: user.id });
    return change;
  });

  app.patch<{ Params: { id: string; pid: string } }>('/api/spaces/:id/placements/:pid', async (req) => {
    const user = await requireUser(req);
    const body = parse(moveBody, req.body);
    const change = await db.tx((q) => moveItem(q, ctx, req.params.id, user.id, req.params.pid, body));
    hub.publish(req.params.id, { type: 'placement.upsert', placements: [change.placement], spaceVersion: change.spaceVersion, by: user.id });
    return change;
  });

  // ---------- daily quests ----------

  app.get('/api/me/quests', async (req) => {
    const user = await requireUser(req);
    return questStates(db, user.id, catalog.defs);
  });

  app.post<{ Params: { id: string } }>('/api/me/quests/:id/claim', async (req) => {
    const user = await requireUser(req);
    return db.tx((q) => claimQuest(q, user.id, req.params.id, catalog.defs));
  });

  // ---------- coins thrown to a tree ----------

  app.get<{ Params: { id: string } }>('/api/spaces/:id/tips', async (req) => {
    const user = await currentUser(req);
    const space = await getSpace(db, req.params.id);
    if (!(await roleIn(db, space, user?.id ?? null))) throw new ApiError(user ? 'forbidden' : 'unauthorized');
    return { ...(await tipsOf(db, space.id)), amounts: TIP_AMOUNTS };
  });

  app.post<{ Params: { id: string } }>('/api/spaces/:id/tips', async (req) => {
    const user = await requireUser(req);
    const body = parse(z.object({ amount: z.number().int() }), req.body);
    const r = await db.tx((q) => tipSpace(q, req.params.id, user.id, body.amount));
    hub.publish(req.params.id, { type: 'space.tip', from: r.from, amount: body.amount, total: r.total });
    return r;
  });

  app.post<{ Params: { id: string; pid: string } }>('/api/spaces/:id/placements/:pid/store', async (req) => {
    const user = await requireUser(req);
    const result = await db.tx((q) => storeItem(q, req.params.id, user.id, req.params.pid));
    hub.publish(req.params.id, { type: 'placement.upsert', placements: result.placements, spaceVersion: result.spaceVersion, by: user.id });
    return result;
  });

  app.get<{ Params: { id: string } }>('/api/spaces/:id/members', async (req) => {
    const user = await requireUser(req);
    const space = await getSpace(db, req.params.id);
    await requireRole(db, space, user.id, ['owner', 'editor', 'contributor', 'viewer']);
    return { members: await members(db, space.id) };
  });

  app.delete<{ Params: { id: string; uid: string } }>('/api/spaces/:id/members/:uid', async (req) => {
    const user = await requireUser(req);
    await db.tx(async (q) => {
      const space = await getSpace(q, req.params.id);
      // The owner removes anyone; a member may leave on their own.
      if (req.params.uid !== user.id) await requireRole(q, space, user.id, ['owner']);
      await q.query('DELETE FROM space_members WHERE space_id = $1 AND user_id = $2', [space.id, req.params.uid]);
    });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/spaces/:id/invites', async (req) => {
    const user = await requireUser(req);
    const body = parse(inviteBody, req.body ?? {});
    const token = await db.tx((q) => createInvite(q, req.params.id, user.id, body.role, body.hours, body.maxUses));
    return { token, role: body.role };
  });

  app.post<{ Params: { token: string } }>('/api/invites/:token/accept', async (req) => {
    const user = await requireUser(req);
    return db.tx((q) => acceptInvite(q, req.params.token, user.id));
  });

  const deps = { db, currentUser, requireUser, defaultModule: opts.modules[0]!.id };
  ratingRoutes(app, deps);
  adRoutes(app, { ...deps, ads });
  adminRoutes(app, { ...deps, catalog, assets });

  // ---------- snapshots ----------

  app.post<{ Params: { id: string } }>('/api/spaces/:id/snapshots', async (req) => {
    const user = await requireUser(req);
    const body = parse(z.object({ thumb: z.string().max(450_000).nullable().default(null) }), req.body ?? {});
    return db.tx((q) => createSnapshot(q, req.params.id, user.id, body.thumb));
  });

  app.get<{ Params: { id: string } }>('/api/spaces/:id/snapshots', async (req) => {
    const user = await currentUser(req);
    return { snapshots: await listSnapshots(db, req.params.id, user?.id ?? null) };
  });

  app.get<{ Params: { id: string } }>('/api/snapshots/:id', async (req) => getSnapshot(db, req.params.id));

  app.get<{ Params: { id: string } }>('/api/snapshots/:id/thumb', async (req, reply) => {
    const t = await snapshotThumb(db, req.params.id);
    return reply.header('content-type', t.mime).header('cache-control', 'public, max-age=31536000, immutable').send(t.bytes);
  });

  // ---------- realtime ----------

  app.get<{ Querystring: { space?: string; token?: string } }>('/api/ws', { websocket: true }, async (socket, req) => {
    try {
      const user = await userByToken(db, req.query.token);
      const space = await getSpace(db, req.query.space ?? '');
      const role = await roleIn(db, space, user?.id ?? null);
      if (!role) {
        socket.close(4403, 'forbidden');
        return;
      }
      const leave = hub.join(space.id, { socket, userId: user?.id ?? 'anon', displayName: user?.displayName ?? 'Гость', role });
      socket.send(JSON.stringify({ type: 'hello', spaceId: space.id, role, spaceVersion: space.version }));
      socket.on('message', (raw: Buffer) => {
        let msg: z.infer<typeof wsClientMsg>;
        try {
          msg = parse(wsClientMsg, JSON.parse(raw.toString()));
        } catch {
          return;
        }
        if (msg.type === 'ping') return void socket.send(JSON.stringify({ type: 'pong' }));
        if (role === 'viewer' || !user) return;
        hub.publish(space.id, { type: 'drag', placementId: msg.placementId, pos: msg.pos, rot: msg.rot, by: user.id }, socket);
      });
      socket.on('close', leave);
    } catch {
      socket.close(4404, 'not_found');
    }
  });

  return { server: app, hub, catalog };
}
