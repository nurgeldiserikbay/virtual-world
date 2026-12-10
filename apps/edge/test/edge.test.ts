import { describe, expect, it } from 'vitest';
import { handle, NEARBY_TTL_S, wake, type EdgeDeps } from '../src/edge';

const ORIGIN = 'https://server.example';

/** A cache like caches.default, in memory. */
function memCache() {
  const m = new Map<string, Response>();
  return {
    m,
    async match(k: Request) {
      return m.get(k.url)?.clone();
    },
    async put(k: Request, r: Response) {
      m.set(k.url, r);
    },
  };
}

function deps(reply: (req: Request) => Response, cache: ReturnType<typeof memCache> | null = memCache()) {
  const seen: Request[] = [];
  const pending: Promise<unknown>[] = [];
  const d: EdgeDeps = {
    origin: ORIGIN,
    fetch: async (r) => {
      seen.push(r);
      return reply(r);
    },
    cache,
    later: (p) => void pending.push(p),
  };
  return { d, seen, cache, settle: () => Promise.all(pending) };
}

const get = (path: string, headers: Record<string, string> = {}) => new Request(`https://edge.example${path}`, { headers: { origin: 'https://game.example', ...headers } });

describe('the edge in front of the server', () => {
  it('keeps one map cell\'s trees at the edge, so players around share one answer', async () => {
    let calls = 0;
    const t = deps(() => {
      calls++;
      return new Response('{"spaces":[]}', { headers: { 'cache-control': 'public, max-age=20', 'content-type': 'application/json' } });
    });
    expect(t.d.cache).not.toBe(null);
    expect((await handle(get('/api/cells/txwts2b/trees'), t.d)).headers.get('x-vw-edge')).toBe('miss');
    await t.settle();
    expect((await handle(get('/api/cells/txwts2b/trees'), t.d)).headers.get('x-vw-edge')).toBe('hit');
    expect(calls).toBe(1);
    // A region's list of non-empty cells is kept the same way.
    expect((await handle(get('/api/regions/txwts/cells'), t.d)).headers.get('x-vw-edge')).toBe('miss');
    await t.settle();
    expect((await handle(get('/api/regions/txwts/cells'), t.d)).headers.get('x-vw-edge')).toBe('hit');
    calls = 1;
    // Not a cell: passed on, never kept.
    await handle(get('/api/cells/../trees'), t.d);
    await handle(get('/api/cells/abc/trees'), t.d);
    await t.settle();
    expect([...t.cache!.m.keys()].filter((k) => k.includes('/cells/'))).toHaveLength(1);
  });

  it('passes requests on unchanged, with method, body, token and query', async () => {
    const t = deps(() => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
    const req = new Request('https://edge.example/api/spaces/s1/placements?x=1', {
      method: 'POST',
      headers: { authorization: 'Bearer abc', 'content-type': 'application/json' },
      body: '{"a":1}',
    });
    const res = await handle(req, t.d);
    expect(res.status).toBe(200);
    const up = t.seen[0]!;
    expect(up.url).toBe(`${ORIGIN}/api/spaces/s1/placements?x=1`);
    expect(up.method).toBe('POST');
    expect(up.headers.get('authorization')).toBe('Bearer abc');
    expect(await up.text()).toBe('{"a":1}');
    expect(up.redirect).toBe('manual');
  });

  it('keeps public prints at the edge, per asking site; private ones never', async () => {
    let calls = 0;
    const t = deps((r) => {
      calls++;
      const pub = r.url.includes('/pub/');
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'cache-control': `${pub ? 'public' : 'private'}, max-age=31536000, immutable`, 'access-control-allow-origin': 'https://game.example' } });
    });
    const a = await handle(get('/api/spaces/pub/prints/0?v=abc'), t.d);
    await t.settle();
    expect(a.headers.get('x-vw-edge')).toBe('miss');
    const b = await handle(get('/api/spaces/pub/prints/0?v=abc', { authorization: 'Bearer someone' }), t.d);
    expect(b.headers.get('x-vw-edge')).toBe('hit');
    expect(new Uint8Array(await b.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(b.headers.get('access-control-allow-origin')).toBe('https://game.example');
    expect(calls).toBe(1);
    // Another site asking (the admin) gets its own copy, with its own CORS answer.
    await handle(get('/api/spaces/pub/prints/0?v=abc', { origin: 'https://admin.example' }), t.d);
    expect(calls).toBe(2);
    // Private: asked every time.
    await handle(get('/api/spaces/priv/prints/0?v=abc'), t.d);
    await t.settle();
    await handle(get('/api/spaces/priv/prints/0?v=abc'), t.d);
    expect(calls).toBe(4);
  });

  it('shares trees nearby between players standing close, briefly', async () => {
    const t = deps(() => Response.json({ spaces: [] }));
    await handle(get('/api/spaces/nearby?lat=43.238949&lng=76.889709&radiusM=250&items=1'), t.d);
    await t.settle();
    expect(t.seen[0]!.url).toBe(`${ORIGIN}/api/spaces/nearby?lat=43.239&lng=76.890&radiusM=250&items=1`);
    const stored = [...t.cache!.m.values()][0]!;
    expect(stored.headers.get('cache-control')).toBe(`public, max-age=${NEARBY_TTL_S}`);
    // A few metres away: same answer, no trip to the server.
    const again = await handle(get('/api/spaces/nearby?lat=43.23912&lng=76.88992&radiusM=250&items=1'), t.d);
    expect(again.headers.get('x-vw-edge')).toBe('hit');
    expect(t.seen).toHaveLength(1);
  });

  it('never keeps personal or failed answers, and works without a cache', async () => {
    const t = deps(() => Response.json({ coins: 5 }));
    await handle(get('/api/me'), t.d);
    await handle(get('/api/me'), t.d);
    expect(t.seen).toHaveLength(2);
    const failing = deps(() => new Response('no', { status: 500, headers: { 'cache-control': 'public, max-age=60' } }));
    await handle(get('/api/catalog/newyear'), failing.d);
    await failing.settle();
    expect(failing.cache!.m.size).toBe(0);
    const bare = deps(() => new Response('x', { headers: { 'cache-control': 'public, max-age=60' } }), null);
    expect((await handle(get('/api/catalog/newyear'), bare.d)).status).toBe(200);
  });

  it('hands redirects to the player and answers its own paths', async () => {
    const t = deps(() => new Response(null, { status: 301, headers: { location: 'https://cdn.example/m.glb', 'cache-control': 'public, max-age=31536000, immutable' } }));
    const r = await handle(get('/api/assets/abc.glb'), t.d);
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('https://cdn.example/m.glb');
    expect((await handle(get('/'), t.d)).status).toBe(200);
    expect((await handle(get('/other'), t.d)).status).toBe(404);
  });

  it('wakes the server with a health request', async () => {
    const urls: string[] = [];
    const r = await wake(ORIGIN, async (q) => {
      urls.push(q.url);
      return Response.json({ ok: true });
    });
    expect(r.ok).toBe(true);
    expect(urls).toEqual([`${ORIGIN}/api/health`]);
    expect((await wake(ORIGIN, async () => Promise.reject(new Error('down')))).ok).toBe(false);
  });
});
