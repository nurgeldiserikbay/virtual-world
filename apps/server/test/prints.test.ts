import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import newyear from '@vw/module-newyear';
import { buildApp, type App } from '../src/app.js';
import { migrate, PgDb, PgliteDb, type Db } from '../src/db.js';
import { CROWD_MAX, PENDING_MAX, addCrowdPrint } from '../src/prints.js';

let app: App;
let db: Db;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? new PgDb(process.env.TEST_DATABASE_URL) : new PgliteDb();
  await migrate(db);
  app = await buildApp({ db, modules: [newyear] });
  await app.server.ready();
});

afterAll(async () => {
  await app.server.close();
  await db.close();
});

type Json = Record<string, any>;
const auth = (t?: string) => (t ? { authorization: `Bearer ${t}` } : {});

async function call(method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, token?: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const res = await app.server.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}), headers: auth(token) });
  return { status: res.statusCode, body: res.body ? (res.json() as Json) : {} };
}

let k = 0;
async function register(): Promise<string> {
  return (await call('POST', '/api/auth/register', undefined, { email: `print${++k}@test.kz`, password: 'secret123', displayName: `P${k}` })).body.token;
}

/** A print as the game writes it (see apps/game/src/room/prints.ts). */
function print(n = 30, pos = [0.5, 1.4, -1], at = '2026-12-07T18:00:00Z'): Buffer {
  const json = Buffer.from(JSON.stringify({ pose: { pos, rot: [0, 0, 0, 1] }, k: { fx: 500, fy: 500, cx: 320, cy: 240 }, w: 640, h: 480, n, at, light: 0.3 }));
  const start = (6 + json.length + 3) & ~3;
  const out = Buffer.alloc(start + n * 40);
  out.write('VWP1', 0, 'latin1');
  out.writeUInt16LE(json.length, 4);
  json.copy(out, 6);
  for (let i = start; i < out.length; i++) out[i] = i & 255;
  return out;
}

const send = (method: 'PUT' | 'POST', url: string, body: Buffer, token?: string) =>
  app.server.inject({ method, url, payload: body, headers: { ...auth(token), 'content-type': 'application/octet-stream' } });

describe('place prints', () => {
  it('owner prints follow the room photos; passers-by add theirs; strangers see a public tree only', async () => {
    const owner = await register();
    const passer = await register();
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    const pose = { pos: { x: 1, y: 1.4, z: -2 }, rot: [0, 0, 0, 1] };
    const room = { home: 'outside', storey: null, refs: null, marker: null, photos: [0, 1].map((n) => ({ n, pose, fovY: 1, aspect: 0.75 })), hintPhoto: null, updatedAt: new Date().toISOString() };
    await call('PUT', `/api/spaces/${spaceId}/room`, owner, { room });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    for (const n of [0, 1]) await app.server.inject({ method: 'PUT', url: `/api/spaces/${spaceId}/room/photos/${n}`, payload: jpeg, headers: { ...auth(owner), 'content-type': 'image/jpeg' } });

    // Only for a photo that is there, only by the owner, only real prints.
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/0`, print(), owner)).statusCode).toBe(200);
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/1`, print(40), owner)).statusCode).toBe(200);
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/5`, print(), owner)).statusCode).toBe(422);
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/0`, print(), passer)).statusCode).toBe(403);
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/0`, Buffer.from('VWP1 nonsense'), owner)).statusCode).toBe(400);
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/0`, print(5), owner)).statusCode).toBe(400);
    const broken = print();
    broken.writeUInt16LE(3, 4);
    expect((await send('PUT', `/api/spaces/${spaceId}/prints/0`, broken, owner)).statusCode).toBe(400);

    // Private: strangers can neither read nor add.
    expect((await call('GET', `/api/spaces/${spaceId}/prints`, passer)).status).toBe(403);
    expect((await send('POST', `/api/spaces/${spaceId}/prints`, print(), passer)).statusCode).toBe(403);

    await call('PATCH', `/api/spaces/${spaceId}`, owner, { visibility: 'public' });
    const list = (await call('GET', `/api/spaces/${spaceId}/prints`)).body.prints;
    expect(list.map((p: Json) => [p.n, p.kind])).toEqual([
      [0, 'owner'],
      [1, 'owner'],
    ]);
    expect(list[0].pos).toEqual([0.5, 1.4, -1]);
    const got = await app.server.inject({ method: 'GET', url: `/api/spaces/${spaceId}/prints/1?v=${list[1].v}` });
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(print(40))).toBe(true);
    expect(got.headers['cache-control']).toContain('public');

    // A passer-by who found the tree adds a print; a second one right away is too soon; guests can't.
    const added = await send('POST', `/api/spaces/${spaceId}/prints`, print(50, [2, 1.5, 3]), passer);
    expect(added.statusCode).toBe(200);
    expect(added.json().n).toBe(100);
    expect((await send('POST', `/api/spaces/${spaceId}/prints`, print(), passer)).statusCode).toBe(422);
    expect((await send('POST', `/api/spaces/${spaceId}/prints`, print())).statusCode).toBe(401);

    // A replaced photo drops its print; a photo taken out of the room too.
    await app.server.inject({ method: 'PUT', url: `/api/spaces/${spaceId}/room/photos/0`, payload: jpeg, headers: { ...auth(owner), 'content-type': 'image/jpeg' } });
    await call('PUT', `/api/spaces/${spaceId}/room`, owner, { room: { ...room, photos: [room.photos[0]] } });
    expect((await call('GET', `/api/spaces/${spaceId}/prints`)).body.prints.map((p: Json) => p.n)).toEqual([100]);
  });

  it('a passer-by print is trusted only once another player confirms it; untrusted ones never push trusted ones out', async () => {
    const owner = await register();
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    await call('PATCH', `/api/spaces/${spaceId}`, owner, { visibility: 'public' });
    const users: { token: string; id: string }[] = [];
    for (let i = 0; i < CROWD_MAX + 6; i++) {
      const token = await register();
      users.push({ token, id: (await call('GET', '/api/me', token)).body.user.id });
    }
    const t0 = Date.parse('2026-12-01T00:00:00Z');
    const add = (i: number, at: number) => db.tx((q) => addCrowdPrint(q, spaceId, print(), users[i]!.id, new Date(t0 + at * 1000)));
    const confirm = (n: number, by: number) => call('POST', `/api/spaces/${spaceId}/prints/${n}/confirm`, users[by]!.token);
    const trusted = async () => ((await call('GET', `/api/spaces/${spaceId}/prints`)).body.prints as Json[]).filter((p) => p.trusted).map((p) => p.n);

    const first = await add(0, 0);
    expect(await trusted()).toEqual([]);
    // Its maker can't vouch for it; someone else can, once.
    expect((await confirm(first, 0)).status).toBe(422);
    expect((await confirm(first, 1)).body.trusted).toBe(true);
    await confirm(first, 1);
    expect(await trusted()).toEqual([first]);
    const row = await db.query<{ confirmed_by: string[] }>('SELECT confirmed_by FROM place_prints WHERE space_id = $1 AND n = $2', [spaceId, first]);
    expect(row.rows[0]!.confirmed_by).toEqual([users[1]!.id]);

    // A flood of untrusted prints only replaces untrusted ones: at most PENDING_MAX of them.
    const flood: number[] = [];
    for (let i = 1; i <= 10; i++) flood.push(await add(i, i));
    const all = (await call('GET', `/api/spaces/${spaceId}/prints`)).body.prints as Json[];
    expect(all.filter((p) => !p.trusted)).toHaveLength(PENDING_MAX);
    expect(await trusted()).toEqual([first]);
    expect(flood).not.toContain(first);

    // A replaced slot starts untrusted again.
    const fresh = flood[flood.length - 1]!;
    await confirm(fresh, 12);
    expect((await trusted()).sort()).toEqual([first, fresh].sort());
    // The same player again after six hours is fine.
    const again = await db.tx((q) => addCrowdPrint(q, spaceId, print(), users[5]!.id, new Date(t0 + 7 * 3600_000)));
    expect(again).toBeGreaterThanOrEqual(100);
  });
});
