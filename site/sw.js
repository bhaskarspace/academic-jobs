// Service worker, scope /academic-jobs/ (the pattern of moksha-patam's sw.js). tools/build.mjs writes this file to
// dist/sw.js with VERSION set from the built page files, so every deploy replaces the shell cache.
//   The index (data/index.json, data/index-pdf.json): answered from the cache at once, then revalidated with a
//   conditional request. A newer copy replaces the cached one and the page is told ({type: 'index-updated'}), so it
//   swaps it in (site/app.js). The data cache outlives deploys; only the newest copy of each file is kept.
//   Everything else: fresh from the network when online, from the cache when not.
const VERSION = '__VERSION__';
const SHELL = `academic-jobs-${VERSION}`;
const DATA = 'academic-jobs-data';
const CORE = ['./', 'index.html', 'app.js', 'styles.css', 'status.html', 'status.js'];
const INDEX = ['data/index.json', 'data/index-pdf.json'];
const scope = new URL(self.registration.scope);
const indexKey = (url) => INDEX.map((f) => new URL(f, scope).href).find((h) => h === url.origin + url.pathname);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    try { await shell.addAll(CORE); } catch { /* offline: the next visit fills it */ }
    // The page has just loaded the index, so these usually come from the HTTP cache.
    const data = await caches.open(DATA);
    for (const f of INDEX) {
      const key = new URL(f, scope).href;
      if (await data.match(key)) continue;
      try { const res = await fetch(key); if (res.ok) await data.put(key, res); } catch { /* fetched on next use */ }
    }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== SHELL && key !== DATA) await caches.delete(key);
    await self.clients.claim();
  })());
});

// Ask the server whether the cached copy is still current; store and announce a newer one.
async function revalidate(key, cached) {
  const data = await caches.open(DATA);
  const headers = {};
  const etag = cached?.headers.get('etag'), modified = cached?.headers.get('last-modified');
  if (etag) headers['if-none-match'] = etag;
  else if (modified) headers['if-modified-since'] = modified;
  const res = await fetch(key, { headers, cache: 'no-store' });
  if (res.status === 304 || !res.ok) return res;
  if (cached) {
    const same = etag && res.headers.get('etag') ? etag === res.headers.get('etag') : (await res.clone().text()) === (await cached.clone().text());
    if (same) return res;
  }
  await data.put(key, res.clone());
  if (cached) for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'index-updated', file: key.slice(scope.href.length) });
  return res;
}

const marked = (res) => {
  const headers = new Headers(res.headers);
  headers.set('x-aj-cache', 'hit');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const key = indexKey(url);
  if (key) {
    e.respondWith((async () => {
      const cached = await (await caches.open(DATA)).match(key);
      if (!cached) return revalidate(key, null);
      e.waitUntil(revalidate(key, cached).catch(() => {}));
      return marked(cached);
    })());
    return;
  }
  e.respondWith((async () => {
    const shell = await caches.open(SHELL);
    try {
      const res = await fetch(req);
      if (res.ok && url.pathname.startsWith(scope.pathname) && !url.pathname.includes('/data/')) shell.put(req.mode === 'navigate' ? 'index.html' : req, res.clone());
      return res;
    } catch {
      return (await shell.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && (await shell.match('index.html'))) || Response.error();
    }
  })());
});
