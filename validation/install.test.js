// What the browser needs to install the site as an app, and to open it without internet.
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const at = f => path.join(__dirname, '..', f), read = f => readFileSync(at(f), 'utf8');
const sw = read('sw.js');
const pages = new Function(sw.match(/const PAGES = \[[\s\S]*?\];/)[0] + ' return PAGES;')();

test('the icons of the manifest exist in the size it gives', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  for (const i of m.icons) { const b = readFileSync(at(i.src)); assert.equal(b.readUInt32BE(16) + 'x' + b.readUInt32BE(20), i.sizes, i.src); }
  assert.ok(m.icons.some(i => i.sizes === '192x192') && m.icons.some(i => i.sizes === '512x512'));
});
test('both pages link the manifest and register the service worker', () => {
  for (const f of ['index.html', 'classic.html']) { const s = read(f); assert.match(s, /<link rel="manifest" href="manifest\.webmanifest">/); assert.match(s, /serviceWorker\.register\('sw\.js'\)/); }
});
test('every file kept for offline use exists, and every script of the classic page is kept', () => {
  // one missing file would make the whole installation of the service worker fail
  assert.deepEqual(pages.filter(p => !existsSync(at(p))), []);
  const scripts = [...read('classic.html').matchAll(/<script src="([^":]+)"/g)].map(m => m[1]);
  assert.ok(scripts.length >= 3);
  assert.deepEqual(scripts.filter(s => !pages.includes(s)), []);
});

// sw.js itself, with a network that can fail
function worker() {
  const on = {}, kept = new Map(), net = { up: true, body: 'new', ok: true };
  const cache = { put: async (k, r) => { kept.set(k, r.body); }, addAll: async rs => rs.forEach(r => kept.set(r.url, 'installed')) };
  const caches = { open: async () => cache, match: async k => kept.get(k) };
  const self = { location: new URL('https://x.org/sw.js'), addEventListener: (t, f) => { on[t] = f; }, skipWaiting() {}, clients: { claim() {} } };
  const fetch = async () => { if (!net.up) throw new TypeError('offline'); return { ok: net.ok, type: 'basic', body: net.body, clone() { return this; } }; };
  new Function('self', 'caches', 'fetch', 'Request', sw)(self, caches, fetch, class { constructor(url) { this.url = url; } });
  const fire = async (type, request) => {
    const waits = []; let answer;
    on[type]({ request, waitUntil: p => waits.push(p), respondWith: p => { answer = p; } });
    const r = answer ? await answer.then(x => x.body || x, () => 'error') : undefined;
    await Promise.all(waits); return r;
  };
  return { net, kept, install: () => fire('install'), get: (url, method = 'GET') => fire('fetch', { url, method }) };
}
test('with a connection the newest page is shown and kept; without one, the page kept last', async () => {
  const w = worker(); await w.install();
  assert.equal(await w.get('https://x.org/'), 'new');
  w.net.up = false;
  assert.equal(await w.get('https://x.org/index.html?workbench'), 'new');
  assert.equal(await w.get('https://x.org/classic.html'), 'installed');
});
test('an error page of the server is not kept, and other requests are left alone', async () => {
  const w = worker(); await w.install(); w.net.ok = false;
  await w.get('https://x.org/index.html');
  assert.equal(w.kept.get('https://x.org/index.html'), 'installed');
  for (const u of ['https://x.org/models/a.maa', 'https://sommerwire.goatcounter.com/count', 'https://other.org/index.html']) assert.equal(await w.get(u), undefined);
  assert.equal(await w.get('https://x.org/index.html', 'POST'), undefined);
});
