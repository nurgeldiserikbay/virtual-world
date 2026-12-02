import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import newyear from '@vw/module-newyear';
import { buildApp } from '../src/app.js';
import { migrate, PgliteDb } from '../src/db.js';
import { assetStoreFromEnv, LocalAssetStore, S3AssetStore } from '../src/assets.js';

/** Smallest valid GLB: header + a JSON chunk. */
function tinyGlb(tag = ''): Buffer {
  let json = JSON.stringify({ asset: { version: '2.0', generator: tag }, scenes: [{ nodes: [] }] });
  while (json.length % 4) json += ' ';
  const total = 12 + 8 + json.length;
  const b = Buffer.alloc(total);
  b.write('glTF', 0, 'latin1');
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(total, 8);
  b.writeUInt32LE(json.length, 12);
  b.write('JSON', 16, 'latin1');
  b.write(json, 20, 'utf8');
  return b;
}

/** Just enough of the S3 API (HEAD/PUT/GET) to check what the store sends. */
let s3: Server;
let endpoint = '';
const objects = new Map<string, { body: Buffer; headers: Record<string, string> }>();
const log: string[] = [];

beforeAll(async () => {
  s3 = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const auth = String(req.headers.authorization ?? '');
      log.push(`${req.method} ${req.url}`);
      if (!auth.startsWith('AWS4-HMAC-SHA256 Credential=AKID/') || !auth.includes('/auto/s3/aws4_request')) {
        res.writeHead(403).end('unsigned');
        return;
      }
      const obj = objects.get(req.url!);
      if (req.method === 'PUT') {
        objects.set(req.url!, {
          body: Buffer.concat(chunks),
          headers: { 'content-type': String(req.headers['content-type']), 'cache-control': String(req.headers['cache-control']) },
        });
        res.writeHead(200).end();
      } else if (!obj) {
        res.writeHead(404).end();
      } else if (req.method === 'HEAD') {
        res.writeHead(200).end();
      } else {
        res.writeHead(200, { 'content-type': obj.headers['content-type'] }).end(obj.body);
      }
    });
  });
  await new Promise<void>((r) => s3.listen(0, '127.0.0.1', r));
  endpoint = `http://127.0.0.1:${(s3.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => s3.close(() => r())));

describe('R2 / S3 asset store', () => {
  const store = () => new S3AssetStore({ endpoint, bucket: 'vw', accessKeyId: 'AKID', secretAccessKey: 'secret', prefix: 'assets/' });

  it('uploads once under the content hash, with immutable caching', async () => {
    log.length = 0;
    const glb = tinyGlb('a');
    const first = await store().put(glb, 'model/gltf-binary');
    expect(first.url).toMatch(/^\/api\/assets\/[a-f0-9]{64}\.glb$/);
    const obj = objects.get(`/vw/assets/${first.key}`)!;
    expect(obj.body.equals(glb)).toBe(true);
    expect(obj.headers['content-type']).toBe('model/gltf-binary');
    expect(obj.headers['cache-control']).toContain('immutable');

    const again = await store().put(glb, 'model/gltf-binary');
    expect(again.key).toBe(first.key);
    expect(log.filter((l) => l.startsWith('PUT'))).toHaveLength(1);
  });

  it('reads back and reports missing files as not found', async () => {
    const { key } = await store().put(tinyGlb('b'), 'model/gltf-binary');
    const got = await store().get(key);
    expect(got.mime).toBe('model/gltf-binary');
    expect(got.bytes.subarray(0, 4).toString('latin1')).toBe('glTF');
    await expect(store().get(`${'0'.repeat(64)}.glb`)).rejects.toMatchObject({ code: 'not_found' });
    await expect(store().get('../secret.glb')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects files that are not what they claim', async () => {
    await expect(store().put(Buffer.from('not a model at all'), 'model/gltf-binary')).rejects.toMatchObject({ code: 'bad_request' });
    await expect(store().put(tinyGlb(), 'text/html')).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('gives a CDN address only when the bucket is public', () => {
    const key = `${'a'.repeat(64)}.glb`;
    expect(store().publicUrl(key)).toBeNull();
    const pub = new S3AssetStore({ endpoint, bucket: 'vw', accessKeyId: 'AKID', secretAccessKey: 'x', prefix: 'assets/', publicBaseUrl: 'https://cdn.example.com/' });
    expect(pub.publicUrl(key)).toBe(`https://cdn.example.com/assets/${key}`);
  });

  it('is chosen from the environment, otherwise local disk', () => {
    expect(assetStoreFromEnv({ ASSETS_DIR: '/tmp/x' })).toBeInstanceOf(LocalAssetStore);
    expect(
      assetStoreFromEnv({ S3_ENDPOINT: endpoint, S3_BUCKET: 'vw', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's' }),
    ).toBeInstanceOf(S3AssetStore);
  });
});

describe('asset route with a CDN', () => {
  it('redirects the browser to the public bucket', async () => {
    const db = new PgliteDb();
    await migrate(db);
    const assets = new S3AssetStore({ endpoint, bucket: 'vw', accessKeyId: 'AKID', secretAccessKey: 'x', publicBaseUrl: 'https://cdn.example.com' });
    const app = await buildApp({ db, modules: [newyear], logger: false, assets, catalogRefreshMs: 0 });
    try {
      const key = `${'b'.repeat(64)}.glb`;
      const res = await app.server.inject({ method: 'GET', url: `/api/assets/${key}` });
      expect(res.statusCode).toBe(301);
      expect(res.headers.location).toBe(`https://cdn.example.com/${key}`);
      expect(String(res.headers['cache-control'])).toContain('immutable');
      expect((await app.server.inject({ method: 'GET', url: '/api/assets/evil.glb' })).statusCode).toBe(404);
    } finally {
      await app.server.close();
    }
  }, 30000);
});
