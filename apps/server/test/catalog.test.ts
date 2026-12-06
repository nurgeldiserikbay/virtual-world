import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import newyear from '@vw/module-newyear';
import { quatFromYaw, type ItemDef } from '@vw/shared';
import { buildApp, type App } from '../src/app.js';
import { migrate, PgDb, PgliteDb, type Db } from '../src/db.js';
import { LocalAssetStore } from '../src/assets.js';

let app: App;
let db: Db;
let admin: string;
let player: string;

type Json = Record<string, any>;

async function call(method: string, url: string, token?: string, payload?: unknown, contentType?: string): Promise<{ status: number; body: Json; raw: Buffer; type: string }> {
  const res = await app.server.inject({
    method: method as 'GET',
    url,
    ...(payload !== undefined ? { payload: payload as Buffer } : {}),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(contentType ? { 'content-type': contentType } : {}) },
  });
  let body: Json = {};
  try {
    body = res.json() as Json;
  } catch {
    /* binary */
  }
  return { status: res.statusCode, body, raw: res.rawPayload, type: String(res.headers['content-type'] ?? '') };
}

/** Smallest valid GLB: header + a JSON chunk. */
function tinyGlb(): Buffer {
  let json = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] });
  while (json.length % 4) json += ' ';
  const header = Buffer.alloc(12);
  const chunkHead = Buffer.alloc(8);
  const total = 12 + 8 + json.length;
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  chunkHead.writeUInt32LE(json.length, 0);
  chunkHead.write('JSON', 4, 'latin1');
  return Buffer.concat([header, chunkHead, Buffer.from(json)]);
}

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? new PgDb(process.env.TEST_DATABASE_URL) : new PgliteDb();
  await migrate(db);
  app = await buildApp({
    db,
    modules: [newyear],
    adminEmails: ['catalog-admin@vw.kz'],
    assets: new LocalAssetStore(await mkdtemp(join(tmpdir(), 'vw-assets-'))),
    catalogRefreshMs: 0,
  });
  await app.server.ready();
  const reg = async (email: string) => (await call('POST', '/api/auth/register', undefined, { email, password: 'secret123', displayName: 'X' })).body.token as string;
  admin = await reg(`catalog-admin@vw.kz`).catch(() => '');
  if (!admin) admin = (await call('POST', '/api/auth/login', undefined, { email: 'catalog-admin@vw.kz', password: 'secret123' })).body.token;
  player = await reg(`player-${Date.now()}@vw.kz`);
});

afterAll(async () => {
  await app.server.close();
  await db.close();
});

const penguin = (url: string): ItemDef => ({
  id: 'ny-penguin',
  slug: 'penguin',
  module: 'newyear',
  category: 'decor',
  name: 'Пингвин',
  price: 70,
  currency: 'coins',
  placement: 'floor',
  visual: { kind: 'glb', url, scale: 1 },
  collider: { shape: 'cylinder', radius: 0.25, height: 0.7 },
});

describe('catalogue in the database', () => {
  it('is seeded from the code modules and served by the API', async () => {
    const m = (await call('GET', '/api/catalog/newyear')).body;
    expect(m.catalog.map((d: ItemDef) => d.id)).toEqual(newyear.catalog.map((d) => d.id));
    expect(m.limits).toEqual(newyear.limits);
  });

  it('admin changes a price; the server charges the new price', async () => {
    const items = (await call('GET', '/api/admin/catalog?module=newyear', admin)).body.items as { def: ItemDef; enabled: boolean }[];
    const gift = items.find((i) => i.def.id === 'ny-gift')!;
    expect((await call('PUT', '/api/admin/catalog/ny-gift', player, { def: { ...gift.def, price: 5 }, enabled: true })).status).toBe(403);
    const saved = await call('PUT', '/api/admin/catalog/ny-gift', admin, { def: { ...gift.def, price: 5 }, enabled: true });
    expect(saved.status).toBe(200);
    expect((await call('GET', '/api/catalog/newyear')).body.catalog.find((d: ItemDef) => d.id === 'ny-gift').price).toBe(5);

    const space = (await call('POST', '/api/me/space', player)).body.space.id;
    await call('POST', `/api/spaces/${space}/placements`, player, { itemDefId: 'ny-gift', parentId: null, slotIndex: null, pos: { x: 0, y: 0, z: 0 }, rot: quatFromYaw(0) });
    expect((await call('GET', '/api/me', player)).body.wallet.coins).toBe(995);
  });

  it('validates definitions', async () => {
    const bad = await call('POST', '/api/admin/catalog', admin, { def: { ...penguin('/api/assets/x.glb'), price: -1, placement: 'flying' } });
    expect(bad.status).toBe(400);
    expect(bad.body.issues.join(' ')).toMatch(/price/);
    expect(bad.body.issues.join(' ')).toMatch(/placement/);
    const scriptUrl = await call('POST', '/api/admin/catalog', admin, { def: penguin('javascript:alert(1)') });
    expect(scriptUrl.status).toBe(400);
  });

  it('uploads a GLB model, adds an item with it, retires it later', async () => {
    expect((await call('POST', '/api/admin/assets', admin, Buffer.from('not a model'), 'model/gltf-binary')).status).toBe(400);
    expect((await call('POST', '/api/admin/assets', player, tinyGlb(), 'model/gltf-binary')).status).toBe(403);
    const up = await call('POST', '/api/admin/assets', admin, tinyGlb(), 'model/gltf-binary');
    expect(up.status).toBe(200);
    expect(up.body.url).toMatch(/^\/api\/assets\/[a-f0-9]{64}\.glb$/);
    const file = await call('GET', up.body.url);
    expect(file.type).toBe('model/gltf-binary');
    expect(file.raw.equals(tinyGlb())).toBe(true);

    const created = await call('POST', '/api/admin/catalog', admin, { def: penguin(up.body.url), enabled: true });
    expect(created.status).toBe(200);
    expect((await call('POST', '/api/admin/catalog', admin, { def: penguin(up.body.url) })).status).toBe(400);
    const cat = (await call('GET', '/api/catalog/newyear')).body.catalog as ItemDef[];
    expect(cat.at(-1)).toMatchObject({ id: 'ny-penguin', visual: { kind: 'glb', url: up.body.url } });

    const space = (await call('POST', '/api/me/space', player)).body.space.id;
    const placed = await call('POST', `/api/spaces/${space}/placements`, player, { itemDefId: 'ny-penguin', parentId: null, slotIndex: null, pos: { x: 3, y: 0, z: 0 }, rot: quatFromYaw(0) });
    expect(placed.status).toBe(200);

    // Retired: not for sale any more, but the placed one stays and still collides.
    await call('POST', '/api/admin/catalog/ny-penguin/enabled', admin, { enabled: false });
    expect((await call('GET', '/api/catalog/newyear')).body.catalog.find((d: ItemDef) => d.id === 'ny-penguin').retired).toBe(true);
    const again = await call('POST', `/api/spaces/${space}/placements`, player, { itemDefId: 'ny-penguin', parentId: null, slotIndex: null, pos: { x: -3, y: 0, z: 0 }, rot: quatFromYaw(0) });
    expect(again.body.reason).toBe('not_for_sale');
    const clash = await call('POST', `/api/spaces/${space}/placements`, player, { itemDefId: 'ny-gift', parentId: null, slotIndex: null, pos: { x: 3.1, y: 0, z: 0 }, rot: quatFromYaw(0) });
    expect(clash.body.reason).toBe('collision');
  });
});

describe('catalogue refresh without a timer', () => {
  it('reloads only when a request comes after the cache went stale', async () => {
    const { CatalogStore } = await import('../src/catalog.js');
    let selects = 0;
    const counting = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.startsWith('SELECT id, module')) selects++;
        return db.query(sql, params as never);
      },
      tx: db.tx.bind(db),
    } as unknown as Db;
    const store = new CatalogStore(counting, [newyear]);
    await store.init(50);
    expect(selects).toBe(1);
    store.refreshIfStale();
    expect(selects).toBe(1); // still fresh
    await new Promise((r) => setTimeout(r, 120));
    expect(selects).toBe(1); // idle: nothing happens on its own
    store.refreshIfStale();
    store.refreshIfStale(); // a burst of requests loads once
    await new Promise((r) => setTimeout(r, 50));
    expect(selects).toBe(2);
  });
});

describe('item name translations', () => {
  it('adds missing languages to existing items and keeps admin edits', async () => {
    const { CatalogStore } = await import('../src/catalog.js');
    // An item stored before translations existed, with an admin's English name.
    const old = { ...newyear.catalog.find((d) => d.id === 'ny-snowman')!, names: { en: 'Frosty' } };
    await db.query(`UPDATE catalog_items SET data = $2::jsonb WHERE id = $1`, ['ny-snowman', JSON.stringify(old)]);
    const store = new CatalogStore(db, [newyear]);
    await store.init(0);
    const def = store.defs('ny-snowman')!;
    expect(def.names?.en).toBe('Frosty');
    expect(def.names?.kk).toBe('Аққала');
    expect(def.names?.ja).toBe('雪だるま');
  });
});

describe('catalogue revisions', () => {
  it('updates sizes from the module but keeps what the admin changed', async () => {
    const { CatalogStore } = await import('../src/catalog.js');
    const mod = newyear.catalog.find((d) => d.id === 'ny-ball-red')!;
    // As stored before the sizes changed, with an admin's price.
    const old = { ...mod, price: 99, visual: { ...mod.visual, params: { radius: 0.055 } }, collider: { shape: 'cylinder', radius: 0.055, height: 0.11 } };
    await db.query(`UPDATE catalog_items SET data = $2::jsonb, module_rev = 0 WHERE id = $1`, ['ny-ball-red', JSON.stringify(old)]);
    const store = new CatalogStore(db, [newyear]);
    await store.init(0);
    const def = store.defs('ny-ball-red')!;
    expect(def.price).toBe(99);
    expect((def.visual as { params?: { scale?: number } }).params?.scale).toBe(0.64);
    expect((def.collider as { radius: number }).radius).toBeCloseTo(0.055 * 0.64);
    // Running again changes nothing: the revision is recorded.
    await db.query(`UPDATE catalog_items SET data = jsonb_set(data, '{price}', '77') WHERE id = 'ny-ball-red'`);
    await new CatalogStore(db, [newyear]).init(0);
    const { rows } = await db.query<{ price: number }>(`SELECT (data->>'price')::int AS price FROM catalog_items WHERE id = 'ny-ball-red'`);
    expect(rows[0]!.price).toBe(77);
  });
});
