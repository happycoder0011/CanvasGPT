/* CanvasGPT service worker (generated into dist/sw.js by the pwaPrecache plugin in vite.config.ts).
 *  - Precaches the app shell (entry JS/CSS + their static imports) so the app loads offline.
 *  - index.html / navigations are NETWORK-FIRST, so a new deploy is picked up on the next load and a
 *    cached page never pins old chunk hashes. The cached copy is only an offline fallback.
 *  - /assets/* are content-hashed and immutable: cache-first, filled on first use (lazy chunks such as
 *    mermaid are cached when first used, not downloaded up front).
 *  - /api/* is never touched.
 */
const VERSION = '__VERSION__';
const CORE = `canvasgpt-core-${VERSION}`;
const RUNTIME = 'canvasgpt-runtime';
const PRECACHE = __PRECACHE__;
const RUNTIME_MAX = 160;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CORE);
    await cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })));
    try { await cache.put('/', await fetch('/', { cache: 'reload' })); } catch { /* offline install: shell still cached */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k !== CORE && k !== RUNTIME && k.startsWith('canvasgpt-')) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - RUNTIME_MAX; i++) await cache.delete(keys[i]);
}

async function networkFirstPage(request) {
  const cache = await caches.open(CORE);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put('/', res.clone());
    return res;
  } catch {
    return (await cache.match('/')) || (await cache.match('/index.html')) || Response.error();
  }
}

async function cacheFirstAsset(request) {
  const hit = (await caches.match(request, { ignoreSearch: false }));
  if (hit) return hit;
  const res = await fetch(request);
  const type = res.headers.get('content-type') || '';
  // A missing chunk falls back to index.html on Pages; never cache that as a script.
  if (res.ok && !type.includes('text/html')) {
    const cache = await caches.open(RUNTIME);
    cache.put(request, res.clone()).then(() => trim(cache));
  }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME);
  const hit = await cache.match(request);
  const net = fetch(request).then((res) => { if (res.ok) cache.put(request, res.clone()); return res; }).catch(() => hit);
  return hit || net;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;
  if (req.mode === 'navigate') { event.respondWith(networkFirstPage(req)); return; }
  if (url.pathname.startsWith('/assets/')) { event.respondWith(cacheFirstAsset(req)); return; }
  event.respondWith(staleWhileRevalidate(req));
});
