/* Multiport qualification: a headless Chromium for calculate-browser.test.js. The page is served from this checkout
 * on a loopback port; Chromium is driven over the DevTools protocol on a pipe (no network port), with a fresh profile
 * in os.tmpdir() and every host name except 127.0.0.1 unresolvable, so nothing leaves the machine. Validation only. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// the browser binaries themselves first: a distribution's launcher script (such as /usr/bin/chromium on Arch or Debian)
// adds the user's own flags from their configuration (extensions, a password store), which this test must not get
const CANDIDATES = ['/usr/lib/chromium/chromium', '/usr/lib/chromium-browser/chromium-browser', '/opt/google/chrome/chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
const isScript = p => { try { const fd = fs.openSync(p, 'r'), b = Buffer.alloc(2); fs.readSync(fd, b, 0, 2, 0); fs.closeSync(fd); return b.toString() === '#!'; } catch (e) { return true; } };
function findChromium() {
  if (process.env.SW_CHROMIUM) return fs.existsSync(process.env.SW_CHROMIUM) ? process.env.SW_CHROMIUM : null;
  return CANDIDATES.find(p => fs.existsSync(p) && !isScript(p)) || null;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
// a static server for one directory, loopback only, GET and HEAD only
function serve(root) {
  const base = path.resolve(root), log = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let rel;
    try { rel = decodeURIComponent(u.pathname); } catch (e) { res.writeHead(400); res.end(); return; }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(base, '.' + rel);
    log.push(req.method + ' ' + u.pathname);
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !file.startsWith(base + path.sep)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ base: 'http://127.0.0.1:' + server.address().port, log, close: () => new Promise(r => server.close(r)) }));
  });
}

// Chromium with the DevTools protocol on fds 3 (commands in) and 4 (replies and events out), NUL-separated JSON
async function launch(bin, opts = {}) {
  // Chromium puts its singleton socket in the temporary directory; a Unix socket path has at most 107 bytes
  const sock = path.join(os.tmpdir(), 'org.chromium.Chromium.XXXXXX', 'SingletonSocket');
  if (Buffer.byteLength(sock) > 107) throw new Error('the temporary directory path is too long for Chromium\'s singleton socket (' + sock + '): set TMPDIR to a shorter directory');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-multiport-chromium-'));
  const args = ['--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--mute-audio',
    // no desktop keyring: Chromium's own storage key stays in this throwaway profile
    '--password-store=basic', '--use-mock-keychain',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'];
  const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const pending = new Map(), listeners = new Set();
  let gone = null;
  const exited = new Promise(resolve => child.on('exit', (code, signal) => {
    gone = { code, signal };
    // every command still waiting fails with what Chromium said last
    pending.forEach(p => p.reject(new Error(p.method + ': Chromium exited (' + JSON.stringify(gone) + '): ' + stderr.slice(-2000))));
    pending.clear();
    resolve(gone);
  }));
  let stderr = '';
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-20000); });
  const toChrome = child.stdio[3], fromChrome = child.stdio[4];
  // a pipe error ends the session: Chromium went away (the exit handler rejects what is still waiting)
  const pipeError = e => { stderr += '\n[pipe] ' + e.message; };
  toChrome.on('error', pipeError); fromChrome.on('error', pipeError);
  let buf = Buffer.alloc(0), seq = 0;
  fromChrome.on('data', d => {
    buf = Buffer.concat([buf, d]);
    let i;
    while ((i = buf.indexOf(0)) >= 0) {
      const msg = JSON.parse(buf.subarray(0, i).toString('utf8'));
      buf = buf.subarray(i + 1);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) p.reject(new Error(p.method + ': ' + msg.error.message)); else p.resolve(msg.result);
      } else listeners.forEach(fn => fn(msg));
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (gone) { reject(new Error(method + ': Chromium exited (' + JSON.stringify(gone) + '): ' + stderr.slice(-2000))); return; }
    const id = ++seq;
    pending.set(id, { resolve, reject, method });
    toChrome.write(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }) + '\0');
  });
  const version = await Promise.race([send('Browser.getVersion'), exited.then(e => { throw new Error('Chromium exited (' + JSON.stringify(e) + '): ' + stderr.slice(-2000)); })]);
  async function close() {
    try { await Promise.race([send('Browser.close'), new Promise(r => setTimeout(r, 5000))]); } catch (e) { /* already gone */ }
    const t = setTimeout(() => child.kill('SIGKILL'), 10000);
    await exited; clearTimeout(t);
    // the profile is this process's own fresh directory; SW_KEEP_CHROMIUM_PROFILE=1 keeps it for inspection
    if (!opts.keep && path.basename(profile).startsWith('sw-multiport-chromium-')) fs.rmSync(profile, { recursive: true, force: true });
  }
  return { send, on: fn => listeners.add(fn), off: fn => listeners.delete(fn), version, profile, close, stderr: () => stderr };
}

// a page target with its own flat session
async function openPage(chrome) {
  const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => chrome.send(method, params || {}, sessionId);
  const evaluate = async expression => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  };
  return { targetId, sessionId, call, evaluate };
}
async function until(fn, ms, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out after ' + ms + ' ms waiting for ' + what);
    await new Promise(r => setTimeout(r, 100));
  }
}

module.exports = { findChromium, serve, launch, openPage, until };
