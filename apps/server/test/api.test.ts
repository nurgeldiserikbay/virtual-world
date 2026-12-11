import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import newyear, { treeCone } from '@vw/module-newyear';
import { cellOf, compose, coneRadius, HANG_OUT, quatFromYaw, type Placement } from '@vw/shared';
import { buildApp, type App } from '../src/app.js';
import { migrate, PgDb, PgliteDb, type Db } from '../src/db.js';

let app: App;
let db: Db;

beforeAll(async () => {
  // Set TEST_DATABASE_URL to run the same suite against a real PostgreSQL.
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

async function call(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, token?: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const res = await app.server.inject({
    method,
    url,
    ...(payload !== undefined ? { payload: payload as object } : {}),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.statusCode, body: res.body ? (res.json() as Json) : {} };
}

let n = 0;
async function register(name = 'Игрок'): Promise<string> {
  const r = await call('POST', '/api/auth/register', undefined, { email: `p${++n}@test.kz`, password: 'secret123', displayName: name });
  expect(r.status).toBe(200);
  return r.body.token as string;
}

const rot0 = quatFromYaw(0);
const floor = (itemDefId: string, x: number, z: number) => ({ itemDefId, parentId: null, slotIndex: null, pos: { x, y: 0, z }, rot: rot0 });
const hang = (itemDefId: string, parentId: string, slotIndex: number) => ({ itemDefId, parentId, slotIndex, pos: { x: 0, y: 0, z: 0 }, rot: rot0 });

describe('auth', () => {
  it('registers with the sign-up bonus, logs in and out', async () => {
    const token = await register();
    expect((await call('GET', '/api/me', token)).body.wallet.coins).toBe(1000);
    const email = `p${n}@test.kz`;
    expect((await call('POST', '/api/auth/register', undefined, { email, password: 'secret123', displayName: 'x' })).body.error).toBe('email_taken');
    expect((await call('POST', '/api/auth/login', undefined, { email, password: 'wrong' })).status).toBe(401);
    const login = await call('POST', '/api/auth/login', undefined, { email, password: 'secret123' });
    expect(login.status).toBe(200);
    await call('POST', '/api/auth/logout', login.body.token);
    expect((await call('GET', '/api/me', login.body.token)).status).toBe(401);
  });

  it('validates input', async () => {
    const r = await call('POST', '/api/auth/register', undefined, { email: 'bad', password: '1', displayName: '' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('bad_request');
  });
});

describe('placing', () => {
  let token: string;
  let spaceId: string;
  let tree: Placement;

  beforeAll(async () => {
    token = await register('Айгерим');
    const s = await call('POST', '/api/me/space', token);
    spaceId = s.body.space.id;
    expect(s.body.role).toBe('owner');
  });

  it('buys and places a tree', async () => {
    const r = await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('ny-tree', 0, 0));
    expect(r.status).toBe(200);
    tree = r.body.placement;
    expect((await call('GET', '/api/me', token)).body.wallet.coins).toBe(700);
  });

  it('rejects an item in an occupied spot', async () => {
    const r = await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('ny-snowman', 0.3, 0));
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ error: 'rejected', reason: 'collision', conflictIds: [tree.id] });
    // Nothing was charged.
    expect((await call('GET', '/api/me', token)).body.wallet.coins).toBe(700);
  });

  it('hangs ornaments, one per slot, at the slot position', async () => {
    const a = await call('POST', `/api/spaces/${spaceId}/placements`, token, hang('ny-ball-red', tree.id, 3));
    expect(a.status).toBe(200);
    expect(a.body.placement.pos).toEqual(newyear.catalog.find((d) => d.id === 'ny-tree')!.hangSlots![3]);
    const b = await call('POST', `/api/spaces/${spaceId}/placements`, token, hang('ny-ball-gold', tree.id, 3));
    expect(b.body.reason).toBe('slot_taken');
  });

  it('moves with optimistic locking', async () => {
    const r = await call('PATCH', `/api/spaces/${spaceId}/placements/${tree.id}`, token, { parentId: null, slotIndex: null, pos: { x: 1, y: 0, z: 1 }, rot: rot0, version: tree.version });
    expect(r.status).toBe(200);
    expect(r.body.placement.version).toBe(tree.version + 1);
    const stale = await call('PATCH', `/api/spaces/${spaceId}/placements/${tree.id}`, token, { parentId: null, slotIndex: null, pos: { x: 2, y: 0, z: 2 }, rot: rot0, version: tree.version });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('version_conflict');
  });

  it('rejects items outside the radius and unknown items', async () => {
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('ny-gift', 30, 0))).body.reason).toBe('out_of_radius');
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('nope', 3, 0))).body.reason).toBe('unknown_item');
  });

  it('stores an item with everything on it', async () => {
    const r = await call('POST', `/api/spaces/${spaceId}/placements/${tree.id}/store`, token);
    expect(r.status).toBe(200);
    expect(r.body.placements).toHaveLength(2);
    const s = await call('GET', `/api/spaces/${spaceId}`, token);
    expect(s.body.placements.every((p: Placement) => p.status === 'stored')).toBe(true);
  });

  it('refuses when coins run out', async () => {
    const poor = await register();
    const s = (await call('POST', '/api/me/space', poor)).body.space.id;
    for (let i = 0; i < 3; i++) expect((await call('POST', `/api/spaces/${s}/placements`, poor, floor('ny-tree', i * 4 - 4, 0))).status).toBe(200);
    // 100 coins left: one snowman (80) fits, the second does not.
    expect((await call('POST', `/api/spaces/${s}/placements`, poor, floor('ny-snowman', 0, 5))).status).toBe(200);
    const r = await call('POST', `/api/spaces/${s}/placements`, poor, floor('ny-snowman', 2, 5));
    expect(r.status).toBe(402);
    expect(r.body.error).toBe('not_enough_coins');
  });
});

describe('hanging anywhere on the tree', () => {
  it('takes an ornament where the player aimed, and refuses one on top of it', async () => {
    const token = await register();
    const spaceId = (await call('POST', '/api/me/space', token)).body.space.id;
    const tree = (await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('ny-tree', 0, 0))).body.placement;
    const cone = treeCone();
    const at = (y: number, a: number) => {
      const r = coneRadius(cone, y) + HANG_OUT;
      return { itemDefId: 'ny-ball-red', parentId: tree.id, slotIndex: null, pos: { x: Math.sin(a) * r, y, z: Math.cos(a) * r }, rot: rot0 };
    };
    const a = await call('POST', `/api/spaces/${spaceId}/placements`, token, at(1.13, 0.4));
    expect(a.status).toBe(200);
    expect(a.body.placement.slotIndex).toBe(null);
    expect(a.body.placement.pos.y).toBeCloseTo(1.13, 3);
    const b = await call('POST', `/api/spaces/${spaceId}/placements`, token, at(1.15, 0.42));
    expect(b.body.reason).toBe('slot_taken');
    // In the air next to the tree: no.
    const air = await call('POST', `/api/spaces/${spaceId}/placements`, token, { ...at(1.2, 2), pos: { x: 1.4, y: 1.2, z: 0 } });
    expect(air.body.reason).toBe('bad_slot');
  });
});

describe('access', () => {
  it('owner invites; roles limit what others can do', async () => {
    const owner = await register('Владелец');
    const friend = await register('Друг');
    const stranger = await register('Чужой');
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    const tree = (await call('POST', `/api/spaces/${spaceId}/placements`, owner, floor('ny-tree', 0, 0))).body.placement as Placement;

    // Private space is hidden from strangers.
    expect((await call('GET', `/api/spaces/${spaceId}`, stranger)).status).toBe(403);
    expect((await call('GET', `/api/spaces/${spaceId}`)).status).toBe(401);

    // Only the owner creates invites.
    expect((await call('POST', `/api/spaces/${spaceId}/invites`, friend, { role: 'editor' })).status).toBe(403);
    const inv = await call('POST', `/api/spaces/${spaceId}/invites`, owner, { role: 'contributor' });
    const acc = await call('POST', `/api/invites/${inv.body.token}/accept`, friend);
    expect(acc.body).toEqual({ spaceId, role: 'contributor' });

    // A contributor hangs their own ornament, paid from their own wallet...
    const ball = await call('POST', `/api/spaces/${spaceId}/placements`, friend, hang('ny-ball-blue', tree.id, 1));
    expect(ball.status).toBe(200);
    expect((await call('GET', '/api/me', friend)).body.wallet.coins).toBe(990);
    expect((await call('GET', '/api/me', owner)).body.wallet.coins).toBe(700);
    // ...but cannot move the owner's tree.
    const mv = await call('PATCH', `/api/spaces/${spaceId}/placements/${tree.id}`, friend, { parentId: null, slotIndex: null, pos: { x: 2, y: 0, z: 0 }, rot: rot0, version: tree.version });
    expect(mv.status).toBe(403);

    // A viewer only looks.
    const vInv = await call('POST', `/api/spaces/${spaceId}/invites`, owner, { role: 'viewer' });
    await call('POST', `/api/invites/${vInv.body.token}/accept`, stranger);
    expect((await call('GET', `/api/spaces/${spaceId}`, stranger)).body.role).toBe('viewer');
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, stranger, floor('ny-gift', 3, 0))).status).toBe(403);

    // An invite never lowers a role; a bad token is refused.
    const low = await call('POST', `/api/spaces/${spaceId}/invites`, owner, { role: 'viewer' });
    expect((await call('POST', `/api/invites/${low.body.token}/accept`, friend)).body.role).toBe('contributor');
    expect((await call('POST', '/api/invites/nope/accept', friend)).status).toBe(410);

    const list = await call('GET', `/api/spaces/${spaceId}/members`, owner);
    expect(list.body.members.map((m: Json) => m.role)).toEqual(['owner', 'contributor', 'viewer']);

    // After the owner removes the contributor, their ornament stays.
    const friendId = (await call('GET', '/api/me', friend)).body.user.id;
    expect((await call('DELETE', `/api/spaces/${spaceId}/members/${friendId}`, owner)).status).toBe(200);
    expect((await call('GET', `/api/spaces/${spaceId}`, friend)).status).toBe(403);
    const after = await call('GET', `/api/spaces/${spaceId}`, owner);
    expect(after.body.placements.some((p: Placement) => p.id === ball.body.placement.id && p.status === 'placed')).toBe(true);
  });

  it('public spaces are visible nearby and to anyone', async () => {
    const owner = await register('Публичный');
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    await call('PUT', `/api/spaces/${spaceId}/anchor`, owner, { lat: 43.2389, lng: 76.8897, headingDeg: 10, accuracyM: 5, createdAt: new Date().toISOString() });
    expect((await call('GET', '/api/spaces/nearby?lat=43.239&lng=76.89&radiusM=500')).body.spaces).toHaveLength(0);
    await call('PATCH', `/api/spaces/${spaceId}`, owner, { visibility: 'public' });
    const near = await call('GET', '/api/spaces/nearby?lat=43.239&lng=76.89&radiusM=500');
    expect(near.body.spaces[0]).toMatchObject({ id: spaceId, ownerName: 'Публичный' });
    expect(near.body.spaces[0].distanceM).toBeLessThan(100);
    expect(near.body.spaces[0].placements).toBeUndefined();
    const withItems = await call('GET', '/api/spaces/nearby?lat=43.239&lng=76.89&radiusM=500&items=1');
    expect(Array.isArray(withItems.body.spaces[0].placements)).toBe(true);
    expect((await call('GET', '/api/spaces/nearby?lat=43.3&lng=76.89&radiusM=500')).body.spaces).toHaveLength(0);
    expect((await call('GET', `/api/spaces/${spaceId}`)).body.role).toBe('viewer');
  });

  it('in a crowded place the nearest trees are never cut off', async () => {
    const owner = await register('Толпа');
    const ownerId = (await call('GET', '/api/me', owner)).body.user.id;
    const mine = (await call('POST', '/api/me/space', owner)).body.space.id;
    // 250 public trees 300–400 m away (more than the server keeps), then one right here.
    const lat0 = 51.1;
    const lng0 = 71.4;
    await db.query(
      `INSERT INTO spaces (id, owner_id, module, title, anchor, anchor_lat, anchor_lng, radius_m, visibility, max_items)
       SELECT 'crowd-' || g, $1, 'newyear', 'far ' || g, jsonb_build_object('lat', $2::float8 + 0.003 + g * 0.000004, 'lng', $3::float8, 'headingDeg', 0, 'accuracyM', 5, 'createdAt', now()),
              $2::float8 + 0.003 + g * 0.000004, $3::float8, 10, 'public', 50
       FROM generate_series(1, 250) AS g`,
      [ownerId, lat0, lng0],
    );
    await call('PUT', `/api/spaces/${mine}/anchor`, owner, { lat: lat0 + 0.00005, lng: lng0, headingDeg: 0, accuracyM: 5, createdAt: new Date().toISOString() });
    await call('PATCH', `/api/spaces/${mine}`, owner, { visibility: 'public' });
    const near = await call('GET', `/api/spaces/nearby?lat=${lat0}&lng=${lng0}&radiusM=1000`);
    expect(near.body.spaces[0].id).toBe(mine);
    const d = near.body.spaces.map((s: Json) => s.distanceM as number);
    expect([...d].sort((a, b) => a - b)).toEqual(d);
  });
});

describe('trees by map cell', () => {
  it('gives the public trees of a cell with their ornaments, cacheable', async () => {
    const lat = 43.2501;
    const lng = 76.9123;
    const mk = async (name: string, visibility: 'public' | 'private') => {
      const t = await register(name);
      const id = (await call('POST', '/api/me/space', t)).body.space.id;
      await call('PUT', `/api/spaces/${id}/anchor`, t, { lat, lng, headingDeg: 0, accuracyM: 5, createdAt: new Date().toISOString() });
      await call('PATCH', `/api/spaces/${id}`, t, { visibility });
      const tree = (await call('POST', `/api/spaces/${id}/placements`, t, floor('ny-tree', 0, 0))).body.placement;
      await call('POST', `/api/spaces/${id}/placements`, t, hang('ny-ball-red', tree.id, 2));
      return id;
    };
    const open = await mk('Открытая', 'public');
    const hidden = await mk('Закрытая', 'private');
    const cell = cellOf(lat, lng);
    const res = await app.server.inject({ method: 'GET', url: `/api/cells/${cell}/trees` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toMatch(/public, max-age=\d+/);
    const body = res.json() as Json;
    const ids = body.spaces.map((s: Json) => s.id);
    expect(ids).toContain(open);
    expect(ids).not.toContain(hidden);
    const mine = body.spaces.find((s: Json) => s.id === open);
    expect(mine.ownerName).toBe('Открытая');
    expect(mine.placements).toHaveLength(2);
    expect((await call('GET', '/api/cells/not-a-cell/trees')).status).toBe(400);
    const region = cell.slice(0, 5);
    const r = await app.server.inject({ method: 'GET', url: `/api/regions/${region}/cells` });
    expect(r.headers['cache-control']).toContain('public');
    expect((r.json() as { cells: { cell: string; trees: number }[] }).cells).toContainEqual({ cell, trees: expect.any(Number) });
    const empty = (await app.server.inject({ method: 'GET', url: '/api/regions/00000/cells' })).json() as { cells: unknown[] };
    expect(empty.cells).toEqual([]);
    expect((await call('GET', '/api/regions/abc/cells')).status).toBe(400);
  });
});

describe('trees seen together', () => {
  it('trusts a link once two players saw it the same way, and gives it with the cell', async () => {
    const lat = 43.2611;
    const lng = 76.9301;
    const tree = async (name: string) => {
      const t = await register(name);
      const id = (await call('POST', '/api/me/space', t)).body.space.id;
      await call('PUT', `/api/spaces/${id}/anchor`, t, { lat, lng, headingDeg: 0, accuracyM: 5, createdAt: new Date().toISOString() });
      await call('PATCH', `/api/spaces/${id}`, t, { visibility: 'public' });
      await call('POST', `/api/spaces/${id}/placements`, t, floor('ny-tree', 0, 0));
      return { t, id };
    };
    const A = await tree('Альфа');
    const B = await tree('Бета');
    const pose = { x: 3, y: 0, z: -1.5, yaw: 0.5 };
    const seen1 = await call('POST', '/api/links', A.t, { a: A.id, b: B.id, pose });
    expect(seen1.body).toEqual({ trusted: false });
    // A guest can't add links; a wild pose is refused.
    expect((await call('POST', '/api/links', undefined, { a: A.id, b: B.id, pose })).status).toBe(401);
    expect((await call('POST', '/api/links', A.t, { a: A.id, b: B.id, pose: { ...pose, x: 500 } })).status).toBe(422);
    // The second player saw it from B's side: B→A, a few centimetres off. Same link.
    const c = Math.cos(-0.5);
    const s = Math.sin(-0.5);
    const back = { x: -(3 * c + -1.5 * s), y: 0, z: -(-3 * s + -1.5 * c), yaw: -0.5 };
    const seen2 = await call('POST', '/api/links', B.t, { a: B.id, b: A.id, pose: { ...back, x: back.x + 0.04 } });
    expect(seen2.body).toEqual({ trusted: true });
    const cell = (await app.server.inject({ method: 'GET', url: `/api/cells/${cellOf(lat, lng)}/trees` })).json() as Json;
    const la = cell.spaces.find((x: Json) => x.id === A.id).links;
    const lb = cell.spaces.find((x: Json) => x.id === B.id).links;
    expect(la).toHaveLength(1);
    expect(la[0].to).toBe(B.id);
    expect(la[0].pose.x).toBeCloseTo(3, 1);
    expect(lb[0].to).toBe(A.id);
    expect(lb[0].pose.yaw).toBeCloseTo(-0.5, 2);

    // Stitched: B joins A's island (A is older) where the cameras saw it, turn included.
    const pa = cell.spaces.find((x: Json) => x.id === A.id).place;
    const pb = cell.spaces.find((x: Json) => x.id === B.id).place;
    expect(pa).toMatchObject({ island: A.id, source: 'gps' });
    expect(pb).toMatchObject({ island: A.id, source: 'stitched' });
    const want = compose(pa.islandPose, la[0].pose);
    expect(pb.islandPose.x).toBeCloseTo(want.x, 6);
    expect(pb.islandPose.z).toBeCloseTo(want.z, 6);
    expect(pb.islandPose.yaw).toBeCloseTo(want.yaw, 6);
    // A new GPS fix for B doesn't undo what the cameras measured.
    await call('PUT', `/api/spaces/${B.id}/anchor`, B.t, { lat: lat + 0.0003, lng, headingDeg: 0, accuracyM: 8, createdAt: new Date().toISOString() });
    const again = (await call('GET', `/api/spaces/${B.id}`, B.t)).body.space.place;
    expect(again.islandPose.x).toBeCloseTo(want.x, 6);
    // Nor for A: B was measured from it.
    await call('PUT', `/api/spaces/${A.id}/anchor`, A.t, { lat: lat + 0.0003, lng, headingDeg: 0, accuracyM: 8, createdAt: new Date().toISOString() });
    expect((await call('GET', `/api/spaces/${A.id}`, A.t)).body.space.place.pose).toEqual(pa.pose);
    // A lone scene follows its new GPS anchor.
    const C = await tree('Гамма');
    const pc = (await call('GET', `/api/spaces/${C.id}`, C.t)).body.space.place;
    await call('PUT', `/api/spaces/${C.id}/anchor`, C.t, { lat: lat + 0.0003, lng, headingDeg: 0, accuracyM: 8, createdAt: new Date().toISOString() });
    const moved = (await call('GET', `/api/spaces/${C.id}`, C.t)).body.space.place;
    expect(moved.pose.z - pc.pose.z).toBeCloseTo(0.0003 * 111_320, -1);
  });
});

describe('real walls and tables', () => {
  it('puts stickers on walls and lanterns on real tables, within reach', async () => {
    const t = await register();
    const spaceId = (await call('POST', '/api/me/space', t)).body.space.id;
    const at = (itemDefId: string, x: number, y: number, z: number) => ({ itemDefId, parentId: null, slotIndex: null, pos: { x, y, z }, rot: rot0 });
    const wreath = await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-wreath', 1, 1.6, -2));
    expect(wreath.status).toBe(200);
    expect(wreath.body.placement.pos.y).toBeCloseTo(1.6);
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-sticker-star', 2, 9, -2))).body.reason).toBe('not_on_surface');
    // Two stickers in the same spot collide; one a bit higher does not.
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-sticker-snowflake', -1, 1.2, -2))).status).toBe(200);
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-sticker-star', -1, 1.25, -2))).body.reason).toBe('collision');
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-sticker-star', -1, 1.6, -2))).status).toBe(200);
    // A lantern on a real table 75 cm high; not on the floor itself.
    const lantern = await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-lantern', 0.5, 0.75, 1));
    expect(lantern.status).toBe(200);
    expect(lantern.body.placement.pos.y).toBeCloseTo(0.75);
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, t, at('ny-lantern', 2, 0, 1))).body.reason).toBe('not_on_surface');
  });
});

describe('room setup', () => {
  it('saves the room, stores photos and hides private photos from strangers', async () => {
    const owner = await register('Комната');
    const stranger = await register();
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    const pose = { pos: { x: 1, y: 1.4, z: -2 }, rot: [0, 0, 0, 1] };
    const room = {
      home: 'flat',
      storey: 10,
      refs: { a: { x: 0, y: 0, z: 0 }, b: { x: 2, y: 0, z: 1 } },
      marker: pose,
      photos: [
        { n: 0, pose, fovY: 1, aspect: 0.75, light: 0.4 },
        { n: 3, pose, fovY: 1, aspect: 0.75 },
      ],
      hintPhoto: 0,
      updatedAt: new Date().toISOString(),
    };
    const saved = await call('PUT', `/api/spaces/${spaceId}/room`, owner, { room });
    expect(saved.status).toBe(200);
    expect(saved.body.room.storey).toBe(10);
    expect((await call('PUT', `/api/spaces/${spaceId}/room`, stranger, { room })).status).toBe(403);
    expect((await call('PUT', `/api/spaces/${spaceId}/room`, owner, { room: { ...room, storey: 'x' } })).status).toBe(400);

    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const put = (n: number, body: Buffer, token = owner) =>
      app.server.inject({ method: 'PUT', url: `/api/spaces/${spaceId}/room/photos/${n}`, payload: body, headers: { authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' } });
    expect((await put(0, jpeg)).statusCode).toBe(200);
    expect((await put(3, jpeg)).statusCode).toBe(200);
    expect((await put(9, jpeg)).statusCode).toBe(400);
    expect((await put(1, Buffer.from('nope'))).statusCode).toBe(400);
    expect((await put(1, jpeg, stranger)).statusCode).toBe(403);

    const get = (n: number, token?: string) =>
      app.server.inject({ method: 'GET', url: `/api/spaces/${spaceId}/room/photos/${n}`, headers: token ? { authorization: `Bearer ${token}` } : {} });
    const got = await get(0, owner);
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('image/jpeg');
    expect(got.rawPayload.equals(jpeg)).toBe(true);
    expect((await get(0, stranger)).statusCode).toBe(403);

    // Dropping a photo from the room deletes the stored JPEG.
    await call('PUT', `/api/spaces/${spaceId}/room`, owner, { room: { ...room, photos: [room.photos[0]] } });
    expect((await get(3, owner)).statusCode).toBe(404);
    await call('PATCH', `/api/spaces/${spaceId}`, owner, { visibility: 'link' });
    expect((await get(0)).statusCode).toBe(200);
    expect((await call('GET', `/api/spaces/${spaceId}`)).body.space.room.home).toBe('flat');
    await call('PUT', `/api/spaces/${spaceId}/room`, owner, { room: null });
    expect((await get(0, owner)).statusCode).toBe(404);
  });
});

describe('spaces and slots', () => {
  it('one free space; more cost coins; deleting returns items to the inventory', async () => {
    const t = await register();
    const first = (await call('POST', '/api/me/space', t)).body.space.id;
    await call('POST', `/api/spaces/${first}/placements`, t, floor('ny-tree', 0, 0));
    expect((await call('POST', '/api/spaces', t, { module: 'newyear', title: 'Второе' })).body.error).toBe('no_space_slots');
    const buy = await call('POST', '/api/me/space-slots', t);
    expect(buy.body).toEqual({ coins: 200, spaceSlots: 2 });
    const second = await call('POST', '/api/spaces', t, { module: 'newyear', title: 'Второе' });
    expect(second.status).toBe(200);

    expect((await call('DELETE', `/api/spaces/${first}`, t)).status).toBe(200);
    const me = (await call('GET', '/api/me', t)).body;
    expect(me.inventory).toEqual({ 'ny-tree': 1 });
    // The tree from the inventory is placed without paying.
    await call('POST', `/api/spaces/${second.body.id}/placements`, t, floor('ny-tree', 0, 0));
    const after = (await call('GET', '/api/me', t)).body;
    expect(after.wallet.coins).toBe(200);
    expect(after.inventory).toEqual({});
  });
});

describe('guest import', () => {
  it('re-buys the draft at catalogue prices, once', async () => {
    const t = await register();
    const draft = {
      module: 'newyear',
      anchor: { lat: 43.25, lng: 76.9, headingDeg: 45, accuracyM: 6, createdAt: new Date().toISOString() },
      placements: [
        { id: 'g-ball', itemDefId: 'ny-ball-red', parentId: 'g-tree', slotIndex: 2, pos: { x: 0, y: 0, z: 0 }, rot: rot0, status: 'placed' },
        { id: 'g-tree', itemDefId: 'ny-tree', parentId: null, slotIndex: null, pos: { x: 0, y: 0, z: 0 }, rot: rot0, status: 'placed' },
        { id: 'g-clash', itemDefId: 'ny-snowman', parentId: null, slotIndex: null, pos: { x: 0.2, y: 0, z: 0 }, rot: rot0, status: 'placed' },
        { id: 'g-gift', itemDefId: 'ny-gift', parentId: null, slotIndex: null, pos: { x: 3, y: 0, z: 0 }, rot: rot0, status: 'stored' },
      ],
    };
    const r = await call('POST', '/api/me/import-guest', t, draft);
    expect(r.body).toMatchObject({ imported: 3, skipped: 1 });
    const s = await call('GET', `/api/spaces/${r.body.spaceId}`, t);
    expect(s.body.space.anchor.lat).toBe(43.25);
    const ball = s.body.placements.find((p: Placement) => p.itemDefId === 'ny-ball-red');
    const tree = s.body.placements.find((p: Placement) => p.itemDefId === 'ny-tree');
    expect(ball.parentId).toBe(tree.id);
    expect((await call('GET', '/api/me', t)).body.wallet.coins).toBe(1000 - 300 - 10 - 20);
    expect((await call('POST', '/api/me/import-guest', t, draft)).body.error).toBe('already_imported');
  });
});

describe('realtime', () => {
  it('pushes changes to everyone watching the space', async () => {
    const owner = await register('Хозяин');
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    await call('PATCH', `/api/spaces/${spaceId}`, owner, { visibility: 'link' });

    const received: Json[] = [];
    const ws = await app.server.injectWS(`/api/ws?space=${spaceId}`, {}, {
      onInit: (s) => s.on('message', (d: Buffer) => received.push(JSON.parse(d.toString()))),
    });
    await new Promise((r) => setTimeout(r, 50));
    await call('POST', `/api/spaces/${spaceId}/placements`, owner, floor('ny-gift', 1, 1));
    await new Promise((r) => setTimeout(r, 50));
    ws.terminate();

    expect(received.find((m) => m.type === 'presence')?.users).toEqual([{ userId: 'anon', displayName: 'Гость' }]);
    const up = received.find((m) => m.type === 'placement.upsert');
    expect(up?.placements[0].itemDefId).toBe('ny-gift');
  });

  it('closes the socket for a private space', async () => {
    const owner = await register();
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    const code = await new Promise<number>((r) => {
      void app.server.injectWS(`/api/ws?space=${spaceId}`, {}, { onInit: (s) => s.on('close', (c: number) => r(c)) });
    });
    expect(code).toBe(4403);
  });
});

describe('snapshots', () => {
  it('freezes the scene; anyone with the link can open it', async () => {
    const owner = await register('Автор');
    const spaceId = (await call('POST', '/api/me/space', owner)).body.space.id;
    const tree = (await call('POST', `/api/spaces/${spaceId}/placements`, owner, floor('ny-tree', 0, 0))).body.placement as Placement;
    const gift = (await call('POST', `/api/spaces/${spaceId}/placements`, owner, floor('ny-gift', 2, 0))).body.placement as Placement;
    await call('POST', `/api/spaces/${spaceId}/placements/${gift.id}/store`, owner);

    const png = 'data:image/png;base64,' + Buffer.from('fake-png').toString('base64');
    const snap = await call('POST', `/api/spaces/${spaceId}/snapshots`, owner, { thumb: png });
    expect(snap.status).toBe(200);
    expect(snap.body).toMatchObject({ title: 'Моё пространство', authorName: 'Автор', hasThumb: true });
    expect(snap.body.placements.map((p: Placement) => p.id)).toEqual([tree.id]);

    // Later changes do not touch the snapshot.
    await call('POST', `/api/spaces/${spaceId}/placements`, owner, floor('ny-snowman', -2, 0));
    const pub = await call('GET', `/api/snapshots/${snap.body.id}`);
    expect(pub.status).toBe(200);
    expect(pub.body.placements).toHaveLength(1);

    const img = await app.server.inject({ method: 'GET', url: `/api/snapshots/${snap.body.id}/thumb` });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.toString()).toBe('fake-png');

    expect((await call('GET', `/api/spaces/${spaceId}/snapshots`, owner)).body.snapshots).toHaveLength(1);
    // Private space: strangers cannot snapshot or list it.
    const stranger = await register();
    expect((await call('POST', `/api/spaces/${spaceId}/snapshots`, stranger, {})).status).toBe(403);
    expect((await call('POST', `/api/spaces/${spaceId}/snapshots`, owner, { thumb: 'javascript:alert(1)' })).status).toBe(400);
  });
});

describe('garlands by the metre', () => {
  it('charges by length, checks the points and keeps the length when re-hung', async () => {
    const token = await register('Мира');
    const spaceId = (await call('POST', '/api/me/space', token)).body.space.id as string;
    const pts = [{ x: 0, y: 1.5, z: 0 }, { x: 1, y: 1.5, z: 0 }, { x: 2, y: 1.2, z: 0.5 }];
    const body = (state: unknown) => ({ ...floor('ny-lights-warm', 0, 0), state });

    // 3 m bought, the spans take about 2.3 m with sag: fine; 12 coins a metre.
    const ok = await call('POST', `/api/spaces/${spaceId}/placements`, token, body({ length: 3, points: pts, slack: [0.1, 0.1] }));
    expect(ok.status).toBe(200);
    expect(ok.body.placement.state.length).toBe(3);
    expect((await call('GET', '/api/me', token)).body.wallet.coins).toBe(1000 - 36);

    // Not enough length, a length not on sale, a missing point.
    const short = await call('POST', `/api/spaces/${spaceId}/placements`, token, body({ length: 1, points: pts, slack: [0.1, 0.1] }));
    expect(short.body.reason).toBe('too_short');
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, token, body({ length: 4, points: pts.slice(0, 2), slack: [0.1] }))).body.reason).toBe('bad_length');
    expect((await call('POST', `/api/spaces/${spaceId}/placements`, token, body(undefined))).body.reason).toBe('bad_rope');

    // Re-hanging with other points works; changing the length does not.
    const p = ok.body.placement as Placement;
    const moved = await call('PATCH', `/api/spaces/${spaceId}/placements/${p.id}`, token, {
      parentId: null, slotIndex: null, pos: { x: 0, y: 0, z: 0 }, rot: rot0, version: p.version,
      state: { length: 3, points: [pts[0], pts[1]], slack: [0.3] },
    });
    expect(moved.status).toBe(200);
    expect(moved.body.placement.state.points).toHaveLength(2);
    const longer = await call('PATCH', `/api/spaces/${spaceId}/placements/${p.id}`, token, {
      parentId: null, slotIndex: null, pos: { x: 0, y: 0, z: 0 }, rot: rot0, version: moved.body.placement.version,
      state: { length: 10, points: [pts[0], pts[1]], slack: [0.3] },
    });
    expect(longer.body.reason).toBe('bad_length');
  });
});

describe('coins thrown to a tree', () => {
  it('moves coins to the owner within the limits', async () => {
    const owner = await register('Хозяин');
    const s = await call('POST', '/api/me/space', owner);
    const spaceId = s.body.space.id as string;
    await call('PATCH', `/api/spaces/${spaceId}`, owner, { visibility: 'link' });
    const fan = await register('Гость');

    // A brand-new account cannot tip yet.
    expect((await call('POST', `/api/spaces/${spaceId}/tips`, fan, { amount: 5 })).body.reason).toBe('new_account');
    await db.query(`UPDATE users SET created_at = now() - interval '2 hours'`);

    const r = await call('POST', `/api/spaces/${spaceId}/tips`, fan, { amount: 10 });
    expect(r.status).toBe(200);
    expect(r.body.coins).toBe(990);
    expect(r.body.total).toBe(10);
    expect((await call('GET', '/api/me', owner)).body.wallet.coins).toBe(1010);
    // Odd amounts, one's own tree and the daily limit per tree are refused.
    expect((await call('POST', `/api/spaces/${spaceId}/tips`, fan, { amount: 7 })).body.reason).toBe('bad_amount');
    expect((await call('POST', `/api/spaces/${spaceId}/tips`, owner, { amount: 5 })).body.reason).toBe('own_space');
    for (const a of [25, 10]) expect((await call('POST', `/api/spaces/${spaceId}/tips`, fan, { amount: a })).status).toBe(200);
    expect((await call('POST', `/api/spaces/${spaceId}/tips`, fan, { amount: 10 })).body.reason).toBe('daily_limit');

    const info = await call('GET', `/api/spaces/${spaceId}/tips`, fan);
    expect(info.body.total).toBe(45);
    expect(info.body.count).toBe(1);
    expect(info.body.recent[0]).toEqual({ name: 'Гость', amount: 10 });
  });
});

describe('analytics and error reports', () => {
  it('keeps known events and groups the same error, then shows the funnel to admins', async () => {
    const send = (body: unknown) =>
      app.server.inject({ method: 'POST', url: '/api/t', headers: { 'content-type': 'text/plain' }, payload: JSON.stringify(body) });
    const stack = 'Error: boom\n    at draw (https://vw-game.onrender.com/assets/index-AbC123xy.js:1:2345)';
    expect((await send({ anonId: 'anon-aaaa-1111', events: [{ name: 'app_open' }, { name: 'play_click' }, { name: 'not_a_thing' }], errors: [{ message: 'boom', stack }] })).statusCode).toBe(204);
    // A new build changes the file hash but it is the same error.
    await send({ anonId: 'anon-bbbb-2222', events: [{ name: 'app_open' }], errors: [{ message: 'boom', stack: stack.replace('AbC123xy', 'ZZZ999qq') }] });
    // Junk is ignored without an error.
    expect((await send('not json')).statusCode).toBe(204);

    const { rows } = await db.query<{ name: string }>('SELECT name FROM events ORDER BY id');
    expect(rows.map((r) => r.name)).toEqual(['app_open', 'play_click', 'app_open']);
    const errs = await db.query<{ count: number; players: string[] }>('SELECT count, players FROM client_errors');
    expect(errs.rows).toHaveLength(1);
    expect(errs.rows[0]!.count).toBe(2);
    expect(errs.rows[0]!.players).toHaveLength(2);

    const admin = await register('Админ');
    await db.query(`UPDATE users SET is_admin = true WHERE display_name = 'Админ'`);
    const a = await call('GET', '/api/admin/analytics?days=7', admin);
    expect(a.status).toBe(200);
    expect(a.body.funnel.slice(0, 2)).toEqual([{ step: 'app_open', players: 2 }, { step: 'play_click', players: 1 }]);
    expect(a.body.errors[0].count).toBe(2);
    expect((await call('GET', '/api/admin/analytics', await register('Игрок'))).status).toBe(403);
  });

  it('groups AR starts and failures by phone model, and names the device on errors', async () => {
    const send = (body: unknown) =>
      app.server.inject({ method: 'POST', url: '/api/t', headers: { 'content-type': 'text/plain', 'user-agent': 'Mozilla/5.0 (Linux; Android 10; K)' }, payload: JSON.stringify(body) });
    const a51 = 'SM-A515F · Android 10 · Chrome 131';
    await send({ anonId: 'anon-a51-0001', device: a51, events: [{ name: 'device', props: { model: 'SM-A515F' } }, { name: 'mode_fail', props: { kind: 'ar', reason: 'NotSupportedError: x' } }, { name: 'mode_start', props: { kind: 'camera' } }], errors: [{ message: 'device-boom' }] });
    await send({ anonId: 'anon-a51-0002', events: [{ name: 'device', props: { model: 'SM-A515F' } }, { name: 'mode_fail', props: { kind: 'ar', reason: 'NotSupportedError: x' } }] });
    await send({ anonId: 'anon-pix-0003', events: [{ name: 'device', props: { model: 'Pixel 8' } }, { name: 'mode_start', props: { kind: 'ar' } }] });

    const admin = await register('Админ2');
    await db.query(`UPDATE users SET is_admin = true WHERE display_name = 'Админ2'`);
    const a = await call('GET', '/api/admin/analytics?days=7', admin);
    const byModel = Object.fromEntries((a.body.devices as { model: string }[]).map((d) => [d.model, d]));
    expect(byModel['SM-A515F']).toEqual({ model: 'SM-A515F', players: 2, ar: 0, slam: 0, camera: 1, arFail: 2, arReason: 'NotSupportedError: x' });
    expect(byModel['Pixel 8']).toMatchObject({ players: 1, ar: 1, arFail: 0 });
    const err = await db.query<{ ua: string }>(`SELECT ua FROM client_errors WHERE message = 'device-boom'`);
    expect(err.rows[0]!.ua.startsWith(a51)).toBe(true);
  });

  it('shows per phone model how far its GPS really is off at trees found by the camera', async () => {
    const send = (anonId: string, model: string, samples: { dE: number; dN: number; acc: number }[]) =>
      app.server.inject({
        method: 'POST',
        url: '/api/t',
        headers: { 'content-type': 'text/plain' },
        payload: JSON.stringify({ anonId, events: [{ name: 'device', props: { model } }, ...samples.map((s) => ({ name: 'gps_truth', props: { space: 'tree-1', ...s, dist: 1 } }))] }),
      });
    // The tree's saved spot is 10 m east of the truth: every sample carries that; it must cancel out.
    await send('anon-gps-good-1', 'Pixel 8', [{ dE: 10, dN: 0, acc: 4 }]);
    await send('anon-gps-good-2', 'Pixel 8', [{ dE: 11, dN: 1, acc: 4 }]);
    await send('anon-gps-cheap-3', 'SM-A515F', [{ dE: 10, dN: 9, acc: 5 }]);
    await send('anon-gps-cheap-4', 'SM-A515F', [{ dE: 22, dN: 0, acc: 5 }]);
    const admin = await register('АдминGPS');
    await db.query(`UPDATE users SET is_admin = true WHERE display_name = 'АдминGPS'`);
    const a = await call('GET', '/api/admin/analytics?days=7', admin);
    const by = Object.fromEntries((a.body.gps as { model: string; realM: number; ratio: number }[]).map((g) => [g.model, g])) as Record<string, { realM: number; ratio: number }>;
    expect(by['Pixel 8']).toMatchObject({ samples: 2, players: 2, claimedM: 4 });
    expect(by['Pixel 8']!.realM).toBeLessThan(1.5);
    expect(by['SM-A515F']).toMatchObject({ samples: 2, claimedM: 5 });
    expect(by['SM-A515F']!.realM).toBeGreaterThan(8);
    expect(by['SM-A515F']!.ratio).toBeGreaterThan(1.5);
  });
});

describe('daily quests', () => {
  it('pays once, only when the quest is done', async () => {
    const { questsFor, questDay } = await import('../src/quests.js');
    const token = await register('Квест');
    const spaceId = (await call('POST', '/api/me/space', token)).body.space.id as string;
    const today = questsFor(questDay());
    expect(today).toHaveLength(3);
    // The same three for everyone today, other ones on another day (most of the time).
    expect(questsFor(questDay()).map((q) => q.id)).toEqual(today.map((q) => q.id));

    const first = await call('GET', '/api/me/quests', token);
    expect(first.body.quests.every((q: { progress: number }) => q.progress === 0)).toBe(true);
    const target = first.body.quests[0] as { id: string };
    expect((await call('POST', `/api/me/quests/${target.id}/claim`, token)).body.reason).toBe('not_done');
    expect((await call('POST', `/api/me/quests/nope/claim`, token)).body.reason).toBe('not_today');

    // Do every kind of thing a quest may ask for.
    const tree = await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('ny-tree', 0, 0));
    const treeId = tree.body.placement.id as string;
    const slots = newyear.catalog.find((d) => d.id === 'ny-tree')!.hangSlots!;
    for (const i of [3, 5, 7]) await call('POST', `/api/spaces/${spaceId}/placements`, token, { itemDefId: 'ny-ball-red', parentId: treeId, slotIndex: i, pos: slots[i], rot: rot0 });
    for (const x of [2, 3]) await call('POST', `/api/spaces/${spaceId}/placements`, token, floor('ny-gift', x, 2));
    await call('POST', `/api/spaces/${spaceId}/placements`, token, {
      ...floor('ny-lights-warm', 0, 0),
      state: { length: 3, points: [{ x: 0, y: 1, z: 1 }, { x: 1, y: 1, z: 1 }], slack: [0.1] },
    });
    const now = await call('GET', '/api/me/quests', token);
    const byId = Object.fromEntries((now.body.quests as { id: string; progress: number; goal: number }[]).map((q) => [q.id, q]));
    for (const id of ['hang3', 'rope1', 'gift2']) if (byId[id]) expect(byId[id].progress).toBe(byId[id].goal);

    const done = (now.body.quests as { id: string; progress: number; goal: number; reward: number }[]).find((q) => q.progress >= q.goal);
    if (done) {
      const before = (await call('GET', '/api/me', token)).body.wallet.coins as number;
      const c = await call('POST', `/api/me/quests/${done.id}/claim`, token);
      expect(c.body.coins).toBe(before + done.reward);
      expect((await call('POST', `/api/me/quests/${done.id}/claim`, token)).body.reason).toBe('already_claimed');
    }
  });
});

describe('cross-origin requests', () => {
  it('lets the game (another origin) use every method it needs', async () => {
    const res = await app.server.inject({
      method: 'OPTIONS',
      url: '/api/spaces/x/placements/y',
      headers: { origin: 'https://vw-game.onrender.com', 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'content-type,authorization' },
    });
    const allowed = String(res.headers['access-control-allow-methods']);
    for (const m of ['GET', 'POST', 'PATCH', 'DELETE', 'PUT']) expect(allowed).toContain(m);
  });
});
