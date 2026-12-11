/* Multiport qualification: the Calculate cases of calculate.test.js in the real page, in headless Chromium. Each case
 * opens index.html from this checkout with the state's share link; the page boots, opens the shared model and runs
 * its own Calculate in its Blob worker. The worker's answer is read from the page (wrapped Worker, numbers as IEEE-754
 * bits) and compared bit for bit with the same page code run in Node, and with the candidate.
 * Opt-in: SW_REQUIRE_CHROMIUM=1 node --test validation/multiport/   (fails if no Chromium is found; SW_CHROMIUM=<binary>
 * picks one; SW_KEEP_CHROMIUM_PROFILE=1 keeps the fresh profile in os.tmpdir()). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const F = require('./fixtures.js');
const C = require('./compare.js');
const core = require('./core.js');
const Chr = require('./chromium.js');
const G = F.GATES;

const REQUIRE = process.env.SW_REQUIRE_CHROMIUM === '1';
const BIN = Chr.findChromium();
const skip = REQUIRE || process.env.SW_CHROMIUM ? false : 'opt-in: SW_REQUIRE_CHROMIUM=1 (or SW_CHROMIUM=<binary>) runs these cases in headless Chromium';

// in the page, before its own scripts: count Blob workers, keep each Calculate answer of theirs (numbers as bits)
const INSTRUMENT = `(() => {
  const dv = new DataView(new ArrayBuffer(8));
  const bits = x => { dv.setFloat64(0, x); let s = ''; for (let i = 0; i < 8; i++) s += dv.getUint8(i).toString(16).padStart(2, '0'); return s; };
  const n = v => (typeof v === 'number' ? bits(v) : v === null || v === undefined ? null : 'not a number: ' + String(v));
  const box = window.__swmp = { workers: 0, calc: [], errors: [] };
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(...a) {
      super(...a);
      box.workers++;
      this.addEventListener('message', e => {
        const d = e.data;
        if (!(d && d.ok && d.data && Array.isArray(d.data.sources))) return;
        const r = d.data, z = r.zmat;
        box.calc.push({ f: n(r.f), N: r.N, nseg: r.nseg, Pin: n(r.Pin), warnings: r.warnings.slice(),
          sources: r.sources.map(s => ({ spec: s.spec, Ir: n(s.Ir), Ii: n(s.Ii), P: n(s.P), R: n(s.R), X: n(s.X) })),
          zmat: z ? { specs: z.specs.slice(), yr: z.yr ? Array.from(z.yr, n) : null, yi: z.yi ? Array.from(z.yi, n) : null, note: z.note || null } : null });
      });
      this.addEventListener('error', e => box.errors.push(String(e.message || e)));
    }
  };
})();`;
const num = h => (h === null ? null : Buffer.from(h, 'hex').readDoubleBE(0));
const bitsOf = x => { const b = Buffer.alloc(8); b.writeDoubleBE(x, 0); return b.toString('hex'); };

// the same page code in Node (fixtures.js pageWorker, as calculate.test.js runs it)
function nodeWorker() { const w = F.pageWorker(); return job => w(job)[0]; }
// the browser's answer against Node's within the drive gate: structure identical, numbers within absI + relDrive·peak
function pageDiff(b, nd) {
  const r = nd.data, z = r.zmat, Ib = b.sources.map(q => [num(q.Ir), num(q.Ii)]), In = r.sources.map(q => [q.Ir, q.Ii]);
  const struct = b.N === r.N && b.nseg === r.nseg && num(b.f) === r.f && JSON.stringify(b.warnings) === JSON.stringify(r.warnings) && b.sources.length === r.sources.length &&
    b.sources.every((s, k) => s.spec === r.sources[k].spec) && (b.zmat === null) === !z;
  if (!struct) return { ok: false, struct };
  const pk = C.peak(In), dI = C.maxDiff(Ib, In), lim = G.absI + G.relDrive * pk;
  const dP = Math.abs(num(b.Pin) - r.Pin), limP = G.absW + G.relDrive * Math.max(Math.abs(r.Pin), 1e-300);
  let dY = 0, pY = 0;
  if (z && z.yr) z.yr.forEach((y, i) => { dY = Math.max(dY, Math.hypot(num(b.zmat.yr[i]) - y, num(b.zmat.yi[i]) - z.yi[i])); pY = Math.max(pY, Math.hypot(y, z.yi[i])); });
  const differing = b.sources.filter((q, k) => q.Ir !== bitsOf(r.sources[k].Ir) || q.Ii !== bitsOf(r.sources[k].Ii)).length;
  return { ok: dI <= lim && dP <= limP && dY <= G.relDrive * pY, dI, limI: lim, dPin: dP, dY, peakY: pY, sourcesDiffering: differing };
}
// the browser's answer against Node's, bit for bit
function sameBits(b, nd) {
  const r = nd.data, z = r.zmat, eq = (h, x) => h === bitsOf(x);
  return b.N === r.N && b.nseg === r.nseg && eq(b.Pin, r.Pin) && eq(b.f, r.f) && JSON.stringify(b.warnings) === JSON.stringify(r.warnings) &&
    b.sources.length === r.sources.length && b.sources.every((s, k) => { const q = r.sources[k]; return s.spec === q.spec && eq(s.Ir, q.Ir) && eq(s.Ii, q.Ii) && eq(s.P, q.P) && eq(s.R, q.R) && eq(s.X, q.X); }) &&
    (b.zmat === null ? !z : !!z && JSON.stringify(b.zmat.specs) === JSON.stringify(z.specs) && (b.zmat.yr === null ? !z.yr : b.zmat.yr.every((h, i) => eq(h, z.yr[i])) && b.zmat.yi.every((h, i) => eq(h, z.yi[i]))));
}

/* ---------- D4: where the page's last bits part from Node's ----------
 * engine.js in a fresh Node context with the context's own Math functions wrapped (this test process only): every
 * distinct call is recorded, evaluated with the page's Math, then the solve is replayed in Node with the page's
 * results; new calls met on the replayed path are evaluated in turn (at most four rounds). */
const MATH_FNS = ['sin', 'cos', 'tan', 'exp', 'expm1', 'log', 'log1p', 'log10', 'log2', 'atan', 'atan2', 'asin', 'acos', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'pow', 'hypot', 'cbrt'];
function mathEngine(table) {
  const ctx = vm.createContext({}), seen = new Map(), st = { misses: 0, calls: 0 };
  vm.runInContext('globalThis.self = globalThis;', ctx);
  ctx.__hook = (fn, f, a) => {
    if (!a.every(x => typeof x === 'number')) return f.apply(null, a);
    st.calls++;
    const k = fn + ':' + a.map(bitsOf).join(',');
    if (table && table.has(k)) return table.get(k);
    if (table) st.misses++;
    if (!seen.has(k)) seen.set(k, [fn, a]);
    return f.apply(null, a);
  };
  vm.runInContext('(() => { const h = globalThis.__hook; for (const fn of ' + JSON.stringify(MATH_FNS) + ') { const f = Math[fn]; Math[fn] = function () { return h(fn, f, Array.from(arguments)); }; } })();', ctx);
  vm.runInContext(fs.readFileSync(path.join(F.ROOT, 'engine.js'), 'utf8'), ctx, { filename: 'engine.js (Math recorded)' });
  return { solve: (m, f) => ctx.MM.solve(m, f, { zmatrix: true }), seen, st };
}
const b64 = f64 => Buffer.from(f64.buffer, f64.byteOffset, f64.byteLength).toString('base64');
const f64 = s => { const b = Buffer.from(s, 'base64'); return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
async function pageMath(page, entries) {
  const groups = new Map();
  entries.forEach(([fn, a]) => { const g = fn + '/' + a.length; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(a); });
  const jobs = [...groups].map(([g, list]) => { const [fn, ar] = g.split('/'); return [fn, +ar, b64(Float64Array.from(list.flat()))]; });
  const res = await page.evaluate('(() => { const dec = s => { const t = atob(s), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return new Float64Array(u.buffer); };' +
    ' const enc = f => { const u = new Uint8Array(f.buffer); let t = ""; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(t); };' +
    ' const out = {}; for (const [fn, ar, s] of ' + JSON.stringify(jobs) + ') { const a = dec(s), n = a.length / ar, r = new Float64Array(n);' +
    ' for (let i = 0; i < n; i++) r[i] = Math[fn](...a.subarray(i * ar, i * ar + ar)); out[fn + "/" + ar] = enc(r); } return out; })()');
  const table = new Map(), differing = {};
  for (const [g, list] of groups) {
    const r = f64(res[g]), fn = g.split('/')[0];
    list.forEach((a, i) => {
      const k = fn + ':' + a.map(bitsOf).join(','), mine = Math[fn](...a);
      table.set(k, r[i]);
      if (bitsOf(r[i]) !== bitsOf(mine)) differing[fn] = (differing[fn] || 0) + 1;
    });
  }
  return { table, differing };
}
async function attribute(page, d) {
  const first = mathEngine(null);
  first.solve(d.model, d.f);
  let table = new Map(), differing = {}, pending = [...first.seen.values()], rounds = 0, replay = null, eng = null;
  while (pending.length && rounds < 4) {
    rounds++;
    const got = await pageMath(page, pending);
    got.table.forEach((v, k) => table.set(k, v));
    Object.entries(got.differing).forEach(([fn, n]) => { differing[fn] = (differing[fn] || 0) + n; });
    eng = mathEngine(table);
    replay = eng.solve(d.model, d.f);
    pending = [...eng.seen.values()];
  }
  const b = d.browser, z = replay && replay.zmat;
  const reproduced = !!replay && eng.st.misses === 0 && replay.sources.every((q, k) => b.sources[k].Ir === bitsOf(q.Ir) && b.sources[k].Ii === bitsOf(q.Ii) && b.sources[k].P === bitsOf(q.P)) &&
    b.Pin === bitsOf(replay.Pin) && (!b.zmat || (!!z && b.zmat.yr.every((h, i) => h === bitsOf(z.yr[i])) && b.zmat.yi.every((h, i) => h === bitsOf(z.yi[i]))));
  return { distinctMathCalls: table.size, differing, rounds, missesLastRound: eng ? eng.st.misses : null, reproduced,
    finding: reproduced ? 'attributed: the page\'s Math results alone reproduce its bits exactly' : 'unresolved: the replay with the page\'s Math results does not give the page\'s bits' };
}

test('the page\'s own Calculate in headless Chromium: every Calculate case and label row, bit for bit with Node, and the candidate', { skip, timeout: 900000 }, async () => {
  assert.ok(BIN, 'SW_REQUIRE_CHROMIUM=1 but no Chromium was found (set SW_CHROMIUM=<binary>)');
  const rec = C.recorder('calculate-browser'), keep = process.env.SW_KEEP_CHROMIUM_PROFILE === '1';
  const site = await Chr.serve(F.ROOT), chrome = await Chr.launch(BIN, { keep });
  rec.chromium = { binary: BIN, product: chrome.version.product, profile: keep ? chrome.profile : 'removed after the run', served: site.base };
  const requests = [], failed = [], exceptions = [], diffs = [];
  try {
    const page = await Chr.openPage(chrome);
    chrome.on(m => {
      if (m.sessionId !== page.sessionId) return;
      if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
      if (m.method === 'Network.loadingFailed') failed.push(m.params.requestId);
      if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails && (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text));
    });
    await page.call('Network.enable');
    await page.call('Runtime.enable');
    await page.call('Page.enable');
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT });
    const nodeW = nodeWorker();
    // the cases: the Calculate states, then the label rows with every port a 0 V source
    const cases = F.CALC.map(c => { const { fx, st } = F.calcState(c); return { id: c.id, fx, st, m: F.stockModel(fx, st.terms) }; })
      .concat(F.LABEL_PARITY.map(id => { const inp = F.labelRow(id).input(); return { id: 'label:' + id, label: true, m: F.stockModel({ model: inp.model, ports: inp.ports }, inp.ports.map(() => F.SHORT)), f: inp.f }; }));
    for (const c of cases) {
      const { fragment, text } = F.shareFragment(c.m), got = F.pageApp().received(text);
      // a query per case: a full page load each time, not a same-document hash change
      await page.call('Page.navigate', { url: site.base + '/index.html?case=' + encodeURIComponent(c.id) + fragment });
      await Chr.until(() => page.evaluate('!!(window.__swmp && window.__swmp.calc.length && document.querySelector("#status .pill") && document.querySelector("#status .pill").textContent === "Calculated")'), 120000, c.id + ': the page\'s Calculate');
      const box = await page.evaluate('JSON.parse(JSON.stringify(window.__swmp))');
      const note = await page.evaluate('document.querySelector("#sharedNote") ? document.querySelector("#sharedNote").textContent : ""');
      // the worker answered (no main-thread fallback), once, for the shared model
      assert.ok(box.workers >= 1 && box.errors.length === 0, c.id + ': worker ' + JSON.stringify({ workers: box.workers, errors: box.errors }));
      assert.match(note, /^Opened from a share link/, c.id + ': the share link did not open: ' + note);
      const b = box.calc[box.calc.length - 1], nd = nodeW({ id: 1, kind: 'calc', model: got.model, f: got.calcFreq });
      // bit for bit is reported (the fork's preregistration did the same: never gated); the gate is the numerical one
      const same = sameBits(b, nd), diff = pageDiff(b, nd);
      rec.bitwise = Object.assign(rec.bitwise || {}, { [c.id]: same ? 'identical' : diff });
      if (!same) diffs.push({ id: c.id, model: got.model, f: got.calcFreq, browser: b, node: nd });
      rec.gate('B-PAGE', c.id, diff.ok, diff, { absI: G.absI, relDrive: G.relDrive }, 'Chromium page Calculate against the same page code in Node (' + (same ? 'bit for bit' : 'last bits differ') + '); ' + box.calc.length + ' Calculate answer(s)');
      assert.ok(diff.ok, c.id + ': the browser differs from Node beyond the gate: ' + JSON.stringify(diff));
      if (c.label) continue;
      // the candidate on the fixture's state against the browser's answer
      const out = core.solve({ model: c.fx.model, f: c.fx.f, ports: c.fx.ports, states: [c.st], opts: {} }), cls = F.classOf(c.st.terms);
      assert.equal(out.ok, true, c.id + ': ' + C.refusalOf(out));
      const s = out.states[0], Ib = b.sources.map(q => [num(q.Ir), num(q.Ii)]);
      // bit for bit where the page is bit for bit with Node (the candidate runs in Node); else the numerical gate
      if (cls === 'unit' && same) {
        const ok = C.exactZ(s.I, Ib);
        rec.gate('B-CAND', c.id, ok, ok ? 'identical' : { dI: C.maxDiff(s.I, Ib) }, 'bitwise', 'candidate unit state against the browser');
        assert.ok(ok, c.id);
      } else {
        const rel = cls === 'load' ? G.relLoad : G.relDrive, dI = C.maxDiff(s.I, Ib), lim = G.absI + rel * C.peak(Ib);
        rec.gate('B-CAND', c.id, dI <= lim, dI, lim, 'candidate port currents against the browser (' + cls + ')');
        assert.ok(dI <= lim, c.id + ': ' + dI);
      }
      if (c.fx.ports.length > 1 && !c.st.terms.some(t => t.kind === 'load')) {
        const n = c.fx.ports.length, y = i => out.Y[Math.floor(i / n)][i % n];
        const exactY = !!b.zmat && b.zmat.yr.every((h, i) => h === bitsOf(y(i)[0])) && b.zmat.yi.every((h, i) => h === bitsOf(y(i)[1]));
        let dY = 0, pY = 0;
        if (b.zmat) b.zmat.yr.forEach((h, i) => { dY = Math.max(dY, Math.hypot(num(h) - y(i)[0], num(b.zmat.yi[i]) - y(i)[1])); pY = Math.max(pY, Math.hypot(y(i)[0], y(i)[1])); });
        const ok = same ? exactY : !!b.zmat && dY <= G.relDrive * pY;
        rec.gate('B-ZMAT', c.id, ok, exactY ? 'identical' : { dY, peakY: pY }, same ? 'bitwise' : 'relDrive × peak |Y|', 'candidate Y against the zmat of the browser\'s Calculate');
        assert.ok(ok, c.id + ': zmat');
      }
    }
    // where the last bits part (reported, never gated): the engine's Math calls in Node, evaluated in the page, and a
    // Node replay with the page's results; an attribution needs the replay to give the page's bits exactly
    rec.d4 = {};
    for (const d of diffs) rec.d4[d.id] = await attribute(page, d);
    // nothing but the loopback page was fetched; the page's font stylesheet (fonts.googleapis.com) is attempted and
    // fails here by design
    const external = [...new Set(requests.filter(u => !u.startsWith(site.base + '/') && !/^(blob|data):/.test(u)))];
    rec.network = { requests: requests.length, external, failedRequests: failed.length, served: site.log.length };
    assert.ok(external.every(u => /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)), 'unexpected external requests: ' + external.join(', '));
    assert.deepEqual(exceptions, [], 'page exceptions');
  } finally {
    await chrome.close();
    await site.close();
    C.write('calculate-browser', rec);
  }
});
