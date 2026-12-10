import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Runs public/sw.js against a fake browser: in-memory caches and a counted network. */
function loadWorker(network: (url: string) => Response) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const stores = new Map<string, Map<string, Response>>();
  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        async match(r: Request) {
          return m.get(r.url)?.clone();
        },
        async put(r: Request, res: Response) {
          m.set(r.url, res);
        },
        async keys() {
          return [...m.keys()].map((u) => new Request(u));
        },
        async delete(r: Request) {
          return m.delete(r.url);
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
  };
  const calls: string[] = [];
  const fakeFetch = async (r: Request) => {
    calls.push(r.url);
    return network(r.url);
  };
  const self = {
    location: { href: 'https://game.test/sw.js?api=' + encodeURIComponent('https://api.test'), origin: 'https://game.test' },
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  new Function('self', 'caches', 'fetch', readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'))(self, caches, fakeFetch);
  /** What the page gets for `url`: undefined when the worker leaves the request alone. */
  const get = async (url: string): Promise<Response | undefined> => {
    let answer: Promise<Response> | undefined;
    handlers.fetch!({ request: new Request(url), respondWith: (p: Promise<Response>) => (answer = p), waitUntil: () => undefined });
    return answer;
  };
  return { get, calls, stores };
}

const immutable = { 'cache-control': 'public, max-age=31536000, immutable' };

describe('service worker', () => {
  it('keeps the game server’s never-changing files: a model is downloaded once', async () => {
    const sw = loadWorker(() => new Response('glb', { headers: immutable }));
    const url = 'https://api.test/api/assets/tree-abc.glb';
    expect(await (await sw.get(url))!.text()).toBe('glb');
    expect(await (await sw.get(url))!.text()).toBe('glb');
    expect(sw.calls).toEqual([url]);
  });

  it('a public place print with its version is kept; a private one is left to the browser', async () => {
    const sw = loadWorker((u) => new Response('print', { headers: { 'cache-control': u.includes('/s1/') ? 'public, max-age=31536000, immutable' : 'private, max-age=31536000, immutable' } }));
    await sw.get('https://api.test/api/spaces/s1/prints/3');
    await sw.get('https://api.test/api/spaces/s1/prints/3');
    await sw.get('https://api.test/api/spaces/s2/prints/3');
    await sw.get('https://api.test/api/spaces/s2/prints/3');
    expect(sw.calls.filter((u) => u.includes('/s1/'))).toHaveLength(1);
    expect(sw.calls.filter((u) => u.includes('/s2/'))).toHaveLength(2);
  });

  it('leaves the server’s live data alone: spaces, coins, the catalogue', async () => {
    const sw = loadWorker(() => new Response('{}'));
    expect(await sw.get('https://api.test/api/me')).toBeUndefined();
    expect(await sw.get('https://api.test/api/spaces/s1')).toBeUndefined();
    expect(await sw.get('https://api.test/api/catalog/newyear')).toBeUndefined();
    expect(await sw.get('https://ads.example/x.js')).toBeUndefined();
  });

  it('a file the server may change is not kept forever', async () => {
    const sw = loadWorker(() => new Response('x', { headers: { 'cache-control': 'public, max-age=60' } }));
    await sw.get('https://api.test/api/assets/a.glb');
    await sw.get('https://api.test/api/assets/a.glb');
    expect(sw.calls).toHaveLength(2);
  });
});
