/* Service worker: lets the browser install the site as an app, and keeps a copy of the pages for use without internet.
 * The network always comes first, so a new version shows as soon as it is published; the copy is only used when the
 * network fails. A share link's model is after the #, which is never stored here. */
const CACHE = 'sommerwire-pages';
const PAGES = ['index.html', 'classic.html', 'workbench.html', 'help.html', 'engine.js', 'hexgen.js', 'worldmap.js', 'structgen.js', 'startgen.js',
  'manifest.webmanifest', 'brand/icon.svg', 'brand/icon-192.png'];
const FONTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const ROOT = new URL('./', self.location).href;

// the name a request is kept under, or null when it is not ours to keep
function keyOf(request) {
  if (request.method !== 'GET') return null;
  const u = new URL(request.url);
  if (FONTS.includes(u.hostname)) return u.href;
  const page = u.origin + u.pathname;
  if (page === ROOT) return ROOT + 'index.html';
  return PAGES.some(p => ROOT + p === page) ? page : null;
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PAGES.map(p => new Request(ROOT + p, { cache: 'no-cache' })))));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const key = keyOf(e.request);
  if (!key) return;
  const fresh = fetch(e.request);
  e.waitUntil(fresh.then(r => {
    // a font stylesheet comes as an opaque response, whose status cannot be read
    if (!r.ok && r.type !== 'opaque') return undefined;
    const copy = r.clone();
    return caches.open(CACHE).then(c => c.put(key, copy));
  }).catch(() => { /* offline, or no room: the page itself still works */ }));
  e.respondWith(fresh.catch(async err => {
    const kept = await caches.match(key);
    if (kept) return kept;
    throw err;
  }));
});
