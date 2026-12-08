/*
 * Keeps the game's files on the phone so a second visit starts at once and
 * the camera engine (several megabytes) is downloaded only once.
 *
 * - /assets/*  (names change with every build) and /seg/<version>/ (the people-and-cars
 *   network, loaded only when a place print is kept): from the cache, else network.
 * - /xr/*, /env/*, fonts, icons: from the cache at once, refreshed in the background.
 * - the page itself: from the network, the cached copy only when offline.
 * Requests to other sites (the game server, ads) are left alone.
 */
const STATIC = 'vw-static-v1';
const PAGES = 'vw-pages-v1';
const MAX_ASSETS = 400;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('vw-') && key !== STATIC && key !== PAGES) await caches.delete(key);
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
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    return res;
  } catch {
    return (await cache.match(request)) ?? (await cache.match('/')) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Range requests (video, audio) and thumbnails the page caches itself.
  if (request.headers.has('range') || url.pathname.startsWith('/__thumbs/')) return;
  // /seg/<version>/ never changes under the same name: kept once downloaded.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/seg/')) event.respondWith(cacheFirst(request));
  else if (/^\/(xr|env|icons)\//.test(url.pathname) || /\.(woff2?|png|svg|ico|webmanifest)$/.test(url.pathname)) event.respondWith(staleWhileRevalidate(event));
  else if (request.mode === 'navigate') event.respondWith(networkFirst(request));
});
