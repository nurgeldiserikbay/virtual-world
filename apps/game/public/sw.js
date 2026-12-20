/*
 * Keeps the game's files on the phone so a second visit starts at once and
 * the camera engine (several megabytes) is downloaded only once.
 *
 * - /assets/*  (names change with every build) and /seg/<version>/ (the people-and-cars
 *   network, loaded only when a place print is kept): from the cache, else network.
 * - /xr/*, /env/*, fonts, icons: from the cache at once, refreshed in the background.
 * - the page itself: from the network, the cached copy only when offline.
 * - the game server's files that never change under one URL (uploaded models
 *   and textures, place prints with their version, snapshot pictures): kept
 *   here too, when the server marks them "public, immutable". The browser's
 *   own cache drops them first when the phone runs low on space; this one
 *   keeps them, so a model is downloaded once, not on every visit.
 * Other requests to the game server (spaces, coins, live updates) and ads are left alone.
 */
const STATIC = 'vw-static-v1';
const PAGES = 'vw-pages-v1';
const REMOTE = 'vw-remote-v1';
const MAX_ASSETS = 400;
const MAX_REMOTE = 300;
/** The game server's address, given at registration (`/sw.js?api=...`). */
const API_ORIGIN = new URL(self.location.href).searchParams.get('api') || self.location.origin;
/** Server paths whose files never change under one URL. */
const IMMUTABLE_PATH = /^\/api\/(assets\/|spaces\/[^/]+\/prints\/\d+$|snapshots\/[^/]+\/thumb$)/;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('vw-') && key !== STATIC && key !== PAGES && key !== REMOTE) await caches.delete(key);
      // OpenCV (/cv/, 13 MB) is no longer used: the game finds trees with its own 12 KB module.
      const stat = await caches.open(STATIC);
      for (const r of await stat.keys()) if (new URL(r.url).pathname.startsWith('/cv/')) await stat.delete(r);
      await self.clients.claim();
    })(),
  );
});

/** Old build files pile up with each release: keep the newest few hundred. */
async function trim(cache) {
  const keys = await cache.keys();
  const assets = keys.filter((r) => new URL(r.url).pathname.startsWith('/assets/'));
  for (const r of assets.slice(0, Math.max(0, assets.length - MAX_ASSETS))) await cache.delete(r);
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    await cache.put(request, res.clone());
    void trim(cache);
  }
  return res;
}

/** A server file is kept only if the server says it may be: public and never changing. */
function keepable(res) {
  const cc = (res.headers.get('cache-control') || '').toLowerCase();
  return res.ok && cc.includes('immutable') && cc.includes('public') && !cc.includes('no-store');
}

async function remoteFirst(request) {
  const cache = await caches.open(REMOTE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (keepable(res)) {
    await cache.put(request, res.clone());
    const keys = await cache.keys();
    for (const r of keys.slice(0, Math.max(0, keys.length - MAX_REMOTE))) await cache.delete(r);
  }
  return res;
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(event.request);
  const update = fetch(event.request)
    .then(async (res) => {
      if (res.ok && res.type === 'basic') await cache.put(event.request, res.clone());
      return res;
    })
    .catch(() => null);
  if (hit) {
    event.waitUntil(update);
    return hit;
  }
  return (await update) ?? Response.error();
}

async function networkFirst(request) {
  const cache = await caches.open(PAGES);
  try {
    const saved = (await cache.match(request)) ?? (await cache.match('/'));
    const net = fetch(request).then(async (res) => {
      if (res.ok) await cache.put(request, res.clone());
      return res;
    });
    if (!saved) return await net;
    // A connection that hangs must not leave an empty screen: the saved page after a while.
    net.catch(() => undefined);
    return await Promise.race([net, new Promise((r) => setTimeout(() => r(saved), 6000))]);
  } catch {
    return (await cache.match(request)) ?? (await cache.match('/')) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === API_ORIGIN && IMMUTABLE_PATH.test(url.pathname) && url.origin !== self.location.origin) {
    event.respondWith(remoteFirst(request));
    return;
  }
  if (url.origin !== self.location.origin) return;
  // Same-site server (API on this host): the same rule for files that never change.
  if (IMMUTABLE_PATH.test(url.pathname)) {
    event.respondWith(remoteFirst(request));
    return;
  }
  // Range requests (video, audio) and thumbnails the page caches itself.
  if (request.headers.has('range') || url.pathname.startsWith('/__thumbs/')) return;
  // The model under /seg/models/ keeps its name across builds: refreshed in the background.
  if (url.pathname.startsWith('/seg/models/')) event.respondWith(staleWhileRevalidate(event));
  // /seg/<version>/ never changes under the same name: kept once downloaded.
  else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/seg/')) event.respondWith(cacheFirst(request));
  else if (/^\/(xr|env|icons)\//.test(url.pathname) || /\.(woff2?|png|svg|ico|webmanifest)$/.test(url.pathname)) event.respondWith(staleWhileRevalidate(event));
  else if (request.mode === 'navigate') event.respondWith(networkFirst(request));
});
