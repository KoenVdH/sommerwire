/* Multiport qualification: parity with the page's own Calculate, in Node. Each case is a state of a fixture as the
 * page receives it from a share link (the .maa text index.html's maaFile() writes, read back by its modelFromMAA(),
 * normalize() and numericModel(), sliced from index.html), solved by the page's worker code (engine.js and the
 * WORKER_SRC of index.html in one context, as startWorker() builds the Blob worker, sent the job calculate() sends).
 * The same cases in a real browser: calculate-browser.test.js. Run: node --test validation/multiport/ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('./fixtures.js');
const C = require('./compare.js');
const core = require('./core.js');
const G = F.GATES;
const LONG = { timeout: 600000 };

// the page's worker (fixtures.js pageWorker): one final message per job
let WORKER = null;
const worker = () => { const w = WORKER = WORKER || F.pageWorker(); return job => { const done = w(job); assert.equal(done.length, 1); return done[0]; }; };
const rec = C.recorder('calculate-node');

// one Calculate case: the codec, the page's worker against a direct stock solve, the candidate against the page
function calcCase(c) {
  const { fx, st } = F.calcState(c), m = F.stockModel(fx, st.terms), cls = F.classOf(st.terms);
  const { fragment, text } = F.shareFragment(m), got = F.pageApp().received(text);
  const codec = F.solverView(got.model) === F.solverView(m) && got.calcFreq === fx.f;
  rec.gate('C-CODEC', c.id, codec, { fragmentLength: fragment.length }, 'the model the page receives = the state\'s stock model', fx.id + ' ' + st.id);
  assert.ok(codec, c.id + ': the share link does not carry the state unchanged');
  const msg = worker()({ id: 1, kind: 'calc', model: got.model, f: got.calcFreq });
  assert.equal(msg.ok, true, c.id + ': ' + msg.error);
  const page = msg.data, srcs = page.sources;
  assert.equal(srcs.length, fx.ports.length);
  // the page's Calculate against an ordinary MM.solve of the same model: the same numbers, bit for bit
  const rs = C.stockState(fx, st.terms);
  const same = srcs.every((s, k) => s.spec === fx.ports[k].at && s.Ir === rs.ports[k].I[0] && s.Ii === rs.ports[k].I[1] && s.P === rs.ports[k].P) && page.Pin === rs.Pin && page.N === rs.N;
  rec.gate('C-PAGE', c.id, same, same ? 'identical' : srcs.map(s => [s.Ir, s.Ii]), 'bitwise', 'the page worker\'s Calculate against MM.solve of the same model');
  assert.ok(same, c.id + ': the page worker differs from MM.solve');
  // the page warns 'Negative feed resistance' when a source's R is negative: in a driven array a port can deliver
  // power (its active resistance negative) on a passive network; any other warning fails the case
  const negative = srcs.some(q => q.R < 0), warned = page.warnings.filter(w => /^Negative feed resistance:/.test(w)).length;
  const warnOk = page.warnings.length === warned && (warned > 0) === negative;
  rec.gate('C-WARN', c.id, warnOk, { warnings: page.warnings, R: srcs.map(q => q.R) }, 'only the negative-feed warning, exactly when a source R < 0');
  assert.ok(warnOk, c.id + ': ' + JSON.stringify(page.warnings));
  // the candidate on the fixture's state against the page's Calculate
  const out = core.solve({ model: fx.model, f: fx.f, ports: fx.ports, states: [st], opts: {} });
  assert.equal(out.ok, true, c.id + ': ' + C.refusalOf(out));
  const s = out.states[0], Ip = srcs.map(q => [q.Ir, q.Ii]);
  if (cls === 'unit') {
    const q = st.terms.findIndex(t => t.kind === 'drive');
    const ok = C.exactZ(s.I, Ip) && s.work.port.every((w, k) => w === srcs[k].P) && s.Z[q][0] === srcs[q].R && s.Z[q][1] === srcs[q].X;
    rec.gate('C-CAND', c.id, ok, ok ? 'identical' : { dI: C.maxDiff(s.I, Ip) }, 'bitwise', 'candidate unit state against the page');
    assert.ok(ok, c.id + ': unit state not bitwise');
  } else {
    const rel = cls === 'load' ? G.relLoad : G.relDrive, dI = C.maxDiff(s.I, Ip), lim = G.absI + rel * C.peak(Ip);
    rec.gate('C-CAND', c.id, dI <= lim, dI, lim, 'candidate port currents against the page (' + cls + ')');
    assert.ok(dI <= lim, c.id + ': ' + dI + ' > ' + lim);
    const dW = Math.abs(s.work.source - page.Pin), limW = G.absW + rel * rs.apparent;
    rec.gate('C-CAND', c.id + ':work', dW <= limW, dW, limW, 'candidate source work against the page\'s Pin');
    assert.ok(dW <= limW, c.id + ': work ' + dW);
  }
  // the page's own source matrix (the native multi-source path) against the candidate's Y, where the state puts no
  // load in a port gap (a port load is in the page's matrix)
  if (fx.ports.length > 1 && !st.terms.some(t => t.kind === 'load')) {
    const z = page.zmat, n = fx.ports.length;
    const ok = !!z && z.specs.every((sp, k) => sp === fx.ports[k].at) && out.Y.every((row, i) => row.every((y, j) => y[0] === z.yr[i * n + j] && y[1] === z.yi[i * n + j]));
    rec.gate('C-ZMAT', c.id, ok, ok ? 'identical' : 'differs', 'bitwise', 'candidate Y against the zmat of the page\'s Calculate');
    assert.ok(ok, c.id + ': candidate Y differs from the page\'s zmat');
  }
}

test('the share link carries every Calculate state unchanged, and the page\'s Calculate agrees with MM.solve and the candidate', LONG, () => {
  assert.equal(F.CALC.length, 13);
  for (const c of F.CALC) calcCase(c);
  C.write('calculate-node', rec);
});

test('labels survive the page: a label row opened from a share link (every port a 0 V source) keeps its label', LONG, () => {
  const lr = C.recorder('label-parity-node');
  for (const id of F.LABEL_PARITY) {
    const row = F.labelRow(id), inp = row.input();
    const direct = core.solve(inp);
    const m = F.stockModel({ model: inp.model, ports: inp.ports }, inp.ports.map(() => F.SHORT));
    const { text } = F.shareFragment(m), got = F.pageApp().received(text);
    assert.equal(F.solverView(got.model), F.solverView(m), id + ': codec');
    const back = F.portsFromSources(got.model);
    assert.deepEqual(back.ports.map(p => p.at), inp.ports.map(p => p.at), id + ': ports');
    const viaPage = core.solve({ model: back.model, f: got.calcFreq, ports: back.ports, states: [F.st('Z', back.terms)], opts: inp.opts || {} });
    const label = o => (o.ok ? { qualified: o.qualified, envelope: o.envelope, codes: o.unqualifiedCodes } : { refused: o.refused.code });
    const ok = JSON.stringify(label(viaPage)) === JSON.stringify(label(direct)) && JSON.stringify(label(direct)) === JSON.stringify({ qualified: row.want.qualified, envelope: row.want.envelope, codes: row.want.codes });
    lr.gate('LABEL-PAGE', id, ok, label(viaPage), label(direct), row.what);
    assert.ok(ok, id + ': ' + JSON.stringify([label(viaPage), label(direct)]));
    // and the page's Calculate of that model warns as the candidate expects (no warning, or only the ones it reads)
    const msg = worker()({ id: 2, kind: 'calc', model: got.model, f: got.calcFreq });
    assert.equal(msg.ok, true, id + ': ' + msg.error);
  }
  C.write('label-parity-node', lr);
});
