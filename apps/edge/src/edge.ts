/**
 * The game's API at the edge, in front of the server on Render.
 *
 * - Every request goes on to the server unchanged (WebSockets too), and the
 *   server's answer comes back unchanged, redirects included.
 * - Answers that never change, or change slowly, are kept in the Cloudflare
 *   data centre near the player: place prints and models (marked public and
 *   immutable by the server), the catalogue when marked public, the trees
 *   of a map cell (public for 20 s) and trees nearby for a few seconds. The next player around gets them without
 *   waiting for Frankfurt. (The Cache API works only on a custom domain; on
 *   *.workers.dev everything still works, just without this.)
 * - A cron keeps the free server awake (see index.ts).
 *
 * Kept free of Worker globals so it can be tested in Node.
 */

export interface EdgeDeps {
  origin: string;
  fetch: (req: Request) => Promise<Response>;
  /** caches.default in the Worker; null where there is no cache. */
  cache: { match(key: Request): Promise<Response | undefined>; put(key: Request, res: Response): Promise<void> } | null;
  /** ctx.waitUntil: storing in the cache must not hold the answer up. */
  later: (p: Promise<unknown>) => void;
}

/** How long trees nearby are shared between players around one spot. */
export const NEARBY_TTL_S = 20;
/** Nearby lookups are grouped by this many decimals of a degree (3 ≈ 110 m). */
const NEARBY_DECIMALS = 3;

/** GET paths whose answers may be kept at the edge when the server says they are public. */
const CACHEABLE = [/^\/api\/spaces\/[^/]+\/prints\/\d+$/, /^\/api\/assets\/[^/]+$/, /^\/api\/catalog\/[^/]+$/, /^\/api\/cells\/[0-9b-hjkmnp-z]{7}\/trees$/, /^\/api\/regions\/[0-9b-hjkmnp-z]{5}\/cells$/];
const NEARBY = '/api/spaces/nearby';

export async function handle(req: Request, deps: EdgeDeps): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === '/' || url.pathname === '/health') return new Response('virtual-world edge\n', { headers: { 'content-type': 'text/plain' } });
  if (!url.pathname.startsWith('/api/')) return new Response('not found\n', { status: 404 });

  // Trees nearby: the spot is rounded, so players standing close share one answer.
  if (url.pathname === NEARBY) {
    for (const k of ['lat', 'lng']) {
      const v = Number(url.searchParams.get(k));
      if (Number.isFinite(v)) url.searchParams.set(k, v.toFixed(NEARBY_DECIMALS));
    }
  }
  const target = new URL(url.pathname + url.search, deps.origin);
  // redirect: 'manual' — a model's 301 to the storage CDN goes to the player, not through here.
  const upstream = new Request(new Request(target, req), { redirect: 'manual' });

  const upgrade = req.headers.get('upgrade')?.toLowerCase() === 'websocket';
  const nearby = url.pathname === NEARBY;
  const cacheable = req.method === 'GET' && !upgrade && deps.cache !== null && (nearby || CACHEABLE.some((r) => r.test(url.pathname)));
  if (!cacheable) return deps.fetch(upstream);

  // The answer carries CORS headers for the asking site (game or admin): keep them apart.
  const keyUrl = new URL(target);
  keyUrl.searchParams.set('__origin', req.headers.get('origin') ?? '');
  const key = new Request(keyUrl.toString(), { method: 'GET' });
  const hit = await deps.cache!.match(key);
  if (hit) return withHeader(hit, 'x-vw-edge', 'hit');

  const res = await deps.fetch(upstream);
  const store = storable(res, nearby);
  if (store) deps.later(deps.cache!.put(key, store).catch(() => undefined));
  return withHeader(res, 'x-vw-edge', 'miss');
}

/** What may be kept, with how long: public answers as the server said; trees nearby briefly. */
export function storable(res: Response, nearby: boolean): Response | null {
  if (res.status !== 200 || res.headers.has('set-cookie')) return null;
  const vary = res.headers.get('vary');
  if (vary && vary.trim() === '*') return null;
  const cc = (res.headers.get('cache-control') ?? '').toLowerCase();
  if (nearby) {
    if (/no-store|private/.test(cc)) return null;
    const copy = new Response(res.clone().body, res);
    copy.headers.set('cache-control', `public, max-age=${NEARBY_TTL_S}`);
    return copy;
  }
  if (!/\bpublic\b/.test(cc) || /no-store|private/.test(cc)) return null;
  return res.clone();
}

function withHeader(res: Response, name: string, value: string): Response {
  // A WebSocket or redirect answer is passed as is.
  if (res.status === 101) return res;
  const copy = new Response(res.body, res);
  copy.headers.set(name, value);
  return copy;
}

/** Wakes the server (or keeps it awake): a light request that touches no database. */
export async function wake(origin: string, fetcher: (req: Request) => Promise<Response>): Promise<{ ok: boolean; ms: number }> {
  const started = Date.now();
  try {
    const res = await fetcher(new Request(new URL('/api/health', origin), { method: 'GET' }));
    await res.body?.cancel();
    return { ok: res.ok, ms: Date.now() - started };
  } catch {
    return { ok: false, ms: Date.now() - started };
  }
}
