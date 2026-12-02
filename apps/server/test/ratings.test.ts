import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import newyear from '@vw/module-newyear';
import { localToGeo, quatFromYaw } from '@vw/shared';
import { buildApp, type App } from '../src/app.js';
import { migrate, PgDb, PgliteDb, type Db } from '../src/db.js';

let app: App;
let db: Db;
const SECRET = 'test-postback-secret';

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? new PgDb(process.env.TEST_DATABASE_URL) : new PgliteDb();
  await migrate(db);
  app = await buildApp({
    db,
    modules: [newyear],
    adminEmails: ['admin@vw.kz'],
    ads: { monetag: { zoneId: '1234567', sdkSrc: 'https://example.invalid/sdk.js', postbackSecret: SECRET }, rewardCoins: 50, dailyLimit: 2 },
  });
  await app.server.ready();
});

afterAll(async () => {
  await app.server.close();
  await db.close();
});

type Json = Record<string, any>;

async function call(method: string, url: string, token?: string, payload?: unknown): Promise<{ status: number; body: Json; text: string }> {
  const res = await app.server.inject({
    method: method as 'GET',
    url,
    ...(payload !== undefined ? { payload: payload as object } : {}),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  let body: Json = {};
  try {
    body = res.json() as Json;
  } catch {
    /* text */
  }
  return { status: res.statusCode, body, text: res.body };
}

let n = 0;
async function user(name: string, email = `r${++n}-${Date.now()}@test.kz`): Promise<{ token: string; id: string }> {
  const r = await call('POST', '/api/auth/register', undefined, { email, password: 'secret123', displayName: name });
  return { token: r.body.token, id: r.body.user.id };
}

const ALMATY = { lat: 43.2389, lng: 76.8897 };
const floor = (itemDefId: string, x: number, z: number) => ({ itemDefId, parentId: null, slotIndex: null, pos: { x, y: 0, z }, rot: quatFromYaw(0) });

/** A public space with an anchor in Almaty and a tree. */
async function decoratedSpace(name: string): Promise<{ owner: { token: string; id: string }; spaceId: string }> {
  const owner = await user(name);
  const spaceId = (await call('POST', '/api/me/space', owner.token)).body.space.id;
  await call('PUT', `/api/spaces/${spaceId}/anchor`, owner.token, { ...ALMATY, headingDeg: 0, accuracyM: 5, createdAt: new Date().toISOString() });
  await call('PATCH', `/api/spaces/${spaceId}`, owner.token, { visibility: 'public' });
  await call('POST', `/api/spaces/${spaceId}/placements`, owner.token, floor('ny-tree', 0, 0));
  return { owner, spaceId };
}

/** Makes a player "trusted": old enough and with their own decorated space. */
async function trust(u: { token: string; id: string }): Promise<void> {
  const s = (await call('POST', '/api/me/space', u.token)).body.space.id;
  await call('POST', `/api/spaces/${s}/placements`, u.token, floor('ny-gift', 0, 0));
  await db.query(`UPDATE users SET created_at = now() - interval '10 days' WHERE id = $1`, [u.id]);
}

async function visit(spaceId: string, u: { token: string; id: string }): Promise<void> {
  await call('GET', `/api/spaces/${spaceId}`, u.token);
  await db.query(`UPDATE space_visits SET started_at = now() - interval '1 minute' WHERE space_id = $1 AND user_id = $2`, [spaceId, u.id]);
}

describe('ratings', () => {
  it('on-site rating needs a visit, is weighted by trust, and owners cannot rate', async () => {
    const { owner, spaceId } = await decoratedSpace('Ёлка у дома');
    const fan = await user('Сосед');
    const near = { ...localToGeo(ALMATY, { x: 10, z: 5 }), accuracyM: 8 };

    expect((await call('PUT', `/api/spaces/${spaceId}/rating`, owner.token, { score: 5, geo: near })).body.reason).toBe('own_space');

    await call('GET', `/api/spaces/${spaceId}`, fan.token);
    expect((await call('PUT', `/api/spaces/${spaceId}/rating`, fan.token, { score: 4, geo: near })).body.reason).toBe('too_early');

    await db.query(`UPDATE space_visits SET started_at = now() - interval '1 minute' WHERE space_id = $1`, [spaceId]);
    const fresh = await call('PUT', `/api/spaces/${spaceId}/rating`, fan.token, { score: 4, geo: near });
    expect(fresh.body).toMatchObject({ source: 'onsite', weight: 0.25 });

    await trust(fan);
    const trusted = await call('PUT', `/api/spaces/${spaceId}/rating`, fan.token, { score: 5, geo: near });
    expect(trusted.body).toMatchObject({ source: 'onsite', weight: 1, score: 5 });

    const info = await call('GET', `/api/spaces/${spaceId}/rating`, fan.token);
    expect(info.body).toMatchObject({ votes: 1, myScore: 5, canRate: true });
  });

  it('remote rating needs a published snapshot and counts half; fake GPS jumps are refused', async () => {
    const { owner, spaceId } = await decoratedSpace('Далёкая ёлка');
    const far = await user('Издалека');
    await trust(far);
    await visit(spaceId, far);
    const away = { ...localToGeo(ALMATY, { x: 5000, z: 0 }), accuracyM: 10 };
    expect((await call('PUT', `/api/spaces/${spaceId}/rating`, far.token, { score: 5, geo: away })).body.reason).toBe('need_onsite');

    await call('POST', `/api/spaces/${spaceId}/snapshots`, owner.token, {});
    expect((await call('PUT', `/api/spaces/${spaceId}/rating`, far.token, { score: 5, geo: away })).body).toMatchObject({ source: 'remote', weight: 0.5 });

    // On site in Almaty, then "on site" 1000 km away a minute later.
    const other = await decoratedSpace('Другая ёлка');
    await visit(other.spaceId, far);
    await call('PUT', `/api/spaces/${other.spaceId}/rating`, far.token, { score: 4, geo: { ...ALMATY, accuracyM: 5 } });
    await db.query(`UPDATE spaces SET anchor = jsonb_set(jsonb_set(anchor, '{lat}', '52.0'), '{lng}', '76.9'), anchor_lat = 52 WHERE id = $1`, [spaceId]);
    const jump = await call('PUT', `/api/spaces/${spaceId}/rating`, far.token, { score: 5, geo: { lat: 52.0001, lng: 76.9, accuracyM: 5 } });
    expect(jump.body.reason).toBe('gps_suspicious');
  });

  it('leaderboard is smoothed: many good votes beat a single perfect one', async () => {
    const lone = await decoratedSpace('Одна пятёрка');
    const popular = await decoratedSpace('Любимая всеми');
    const voters = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => user(`Зритель ${i}`)));
    for (const v of voters) await trust(v);
    const here = { ...ALMATY, accuracyM: 5 };
    await visit(lone.spaceId, voters[0]!);
    await call('PUT', `/api/spaces/${lone.spaceId}/rating`, voters[0]!.token, { score: 5, geo: here });
    for (const v of voters) {
      await visit(popular.spaceId, v);
      await call('PUT', `/api/spaces/${popular.spaceId}/rating`, v.token, { score: 5, geo: here });
    }
    const board = await call('GET', '/api/leaderboard?kind=global');
    const ids = board.body.entries.map((e: Json) => e.spaceId);
    expect(ids.indexOf(popular.spaceId)).toBeLessThan(ids.indexOf(lone.spaceId));
    const near = await call('GET', `/api/leaderboard?kind=nearby&lat=${ALMATY.lat}&lng=${ALMATY.lng}&radiusM=1000`);
    expect(near.body.entries.length).toBeGreaterThan(0);
    expect((await call('GET', `/api/leaderboard?kind=nearby&lat=10&lng=10`)).body.entries).toHaveLength(0);
  });

  it('mutual 5↔5 between two owners does not count', async () => {
    const a = await decoratedSpace('A');
    const b = await decoratedSpace('B');
    await trust(a.owner);
    await trust(b.owner);
    const here = { ...ALMATY, accuracyM: 5 };
    await visit(b.spaceId, a.owner);
    await call('PUT', `/api/spaces/${b.spaceId}/rating`, a.owner.token, { score: 5, geo: here });
    await visit(a.spaceId, b.owner);
    await call('PUT', `/api/spaces/${a.spaceId}/rating`, b.owner.token, { score: 5, geo: here });
    const honest = await decoratedSpace('C');
    const v = await user('Честный');
    await trust(v);
    await visit(honest.spaceId, v);
    await call('PUT', `/api/spaces/${honest.spaceId}/rating`, v.token, { score: 5, geo: here });
    const entries = (await call('GET', '/api/leaderboard?kind=global&limit=100')).body.entries as Json[];
    const score = (id: string) => entries.find((e) => e.spaceId === id)!.score;
    expect(score(honest.spaceId)).toBeGreaterThan(score(a.spaceId));
  });
});

describe('season close and hall of fame', () => {
  it('admin closes the season: top spaces get coins, the winner item and a hall entry', async () => {
    const admin = await user('Админ', 'admin@vw.kz');
    expect((await call('GET', '/api/me', admin.token)).body.user.isAdmin).toBe(true);
    const plain = await user('Обычный');
    expect((await call('GET', '/api/admin/stats', plain.token)).status).toBe(403);

    // A short test season with one rated space.
    const now = Date.now();
    await call('POST', '/api/admin/seasons', admin.token, {
      id: 'test-season',
      title: 'Тест',
      module: 'newyear',
      startsAt: new Date(now - 3600_000).toISOString(),
      endsAt: new Date(now + 3600_000).toISOString(),
    });
    await db.query(`UPDATE seasons SET status = 'closed' WHERE id = 'newyear-2027'`);
    const { owner, spaceId } = await decoratedSpace('Победитель');
    const v = await user('Голос');
    await trust(v);
    await visit(spaceId, v);
    expect((await call('PUT', `/api/spaces/${spaceId}/rating`, v.token, { score: 5, geo: { ...ALMATY, accuracyM: 5 } })).body.seasonId).toBe('test-season');
    const before = (await call('GET', '/api/me', owner.token)).body.wallet.coins;

    const closed = await call('POST', '/api/admin/seasons/test-season/close', admin.token);
    expect(closed.body.winners[0].spaceId).toBe(spaceId);
    const me = (await call('GET', '/api/me', owner.token)).body;
    expect(me.wallet.coins).toBe(before + 1000);
    expect(me.inventory['ny-crystal-star']).toBe(1);
    expect((await call('POST', '/api/admin/seasons/test-season/close', admin.token)).body.reason).toBe('already_closed');

    const hall = (await call('GET', '/api/hall?season=test-season')).body.entries;
    expect(hall[0]).toMatchObject({ spaceId, rank: 1, ownerName: 'Победитель' });
    // The owner hides their entry; others cannot.
    expect((await call('PATCH', `/api/hall/test-season/${spaceId}`, v.token, { hidden: true })).status).toBe(403);
    await call('PATCH', `/api/hall/test-season/${spaceId}`, owner.token, { hidden: true });
    expect((await call('GET', '/api/hall?season=test-season')).body.entries).toHaveLength(0);

    // The winner star is not for sale but can be placed from the inventory.
    const buyer = await user('Покупатель');
    const bs = (await call('POST', '/api/me/space', buyer.token)).body.space.id;
    const bt = (await call('POST', `/api/spaces/${bs}/placements`, buyer.token, floor('ny-tree', 0, 0))).body.placement.id;
    expect((await call('POST', `/api/spaces/${bs}/placements`, buyer.token, { itemDefId: 'ny-crystal-star', parentId: bt, slotIndex: 0, pos: { x: 0, y: 0, z: 0 }, rot: quatFromYaw(0) })).body.reason).toBe('not_for_sale');
    const ws = (await call('POST', '/api/me/space', owner.token)).body.space.id;
    const tree = (await call('GET', `/api/spaces/${ws}`, owner.token)).body.placements.find((p: Json) => p.itemDefId === 'ny-tree');
    expect((await call('POST', `/api/spaces/${ws}/placements`, owner.token, { itemDefId: 'ny-crystal-star', parentId: tree.id, slotIndex: 0, pos: { x: 0, y: 0, z: 0 }, rot: quatFromYaw(0) })).status).toBe(200);

    // Admin tools.
    const stats = (await call('GET', '/api/admin/stats', admin.token)).body;
    expect(stats.users).toBeGreaterThan(5);
    const found = (await call('GET', '/api/admin/users?q=Обычный', admin.token)).body.users;
    expect(found[0].displayName).toBe('Обычный');
    expect((await call('POST', `/api/admin/users/${plain.id}/coins`, admin.token, { delta: 250 })).body.coins).toBe(1250);
    await call('POST', `/api/admin/spaces/${spaceId}/hide`, admin.token, { hidden: true });
    const list = (await call('GET', '/api/admin/spaces?q=Победитель', admin.token)).body.spaces;
    expect(list[0].hiddenByAdmin).toBe(true);
    await db.query(`UPDATE seasons SET status = 'active' WHERE id = 'newyear-2027'`);
  });
});

describe('monetag rewarded ads', () => {
  it('credits coins only after a valued postback, once, within the daily limit', async () => {
    const p = await user('Зритель рекламы');
    const cfg = (await call('GET', '/api/config')).body;
    expect(cfg.ads).toMatchObject({ enabled: true, zoneId: '1234567', reward: 50 });

    const s1 = (await call('POST', '/api/ads/session', p.token)).body;
    expect(s1.ymid).toMatch(/^[0-9a-f]{24}$/);
    const pb = (q: string) => app.server.inject({ method: 'GET', url: `/api/ads/monetag/postback?${q}` });

    expect((await pb(`secret=wrong&ymid=${s1.ymid}&event_type=impression&reward_event_type=valued`)).statusCode).toBe(403);
    // Not paid: no coins.
    await pb(`secret=${SECRET}&ymid=${s1.ymid}&event_type=impression&reward_event_type=non_valued`);
    expect((await call('GET', `/api/ads/session/${s1.ymid}`, p.token)).body).toMatchObject({ status: 'pending', coins: 1000 });
    // Paid, delivered twice (retry): credited once.
    const ok = await pb(`secret=${SECRET}&ymid=${s1.ymid}&event_type=impression&reward_event_type=valued&estimated_price=0.004`);
    expect(ok.body).toBe('ok');
    await pb(`secret=${SECRET}&ymid=${s1.ymid}&event_type=impression&reward_event_type=valued`);
    expect((await call('GET', `/api/ads/session/${s1.ymid}`, p.token)).body).toMatchObject({ status: 'rewarded', coins: 1050 });

    await call('POST', '/api/ads/session', p.token);
    expect((await call('POST', '/api/ads/session', p.token)).body.reason).toBe('daily_limit');
    // Someone else's ymid is not visible.
    const other = await user('Чужой');
    expect((await call('GET', `/api/ads/session/${s1.ymid}`, other.token)).status).toBe(404);
  });
});
