/* Multiport qualification: every fixture against a fresh ordinary MM.solve of each state (compare.js), the controls,
 * the refusals, and the candidate's own guards on a fault-injected source matrix. README.md lists the gates.
 * Run: node --test validation/multiport/   (SW_MULTIPORT_RESULTS=<dir> writes every gate record as JSON) */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('./fixtures.js');
const C = require('./compare.js');
const core = require('./core.js');
const MM = C.MM;
const LONG = { timeout: 600000 };

function check(rec, name) {
  C.write(name || rec.fixture, rec);
  assert.ok(rec.gates.length > 0, rec.fixture + ': no gate ran');
  assert.deepEqual(C.failed(rec).map(g => g.gate + ' ' + (g.state || '') + ' ' + JSON.stringify(g.value)), [], rec.fixture);
  return rec;
}
// the fixture's own label: qualified, in the envelope of its group
function labelled(rec, fx) {
  const c = rec.candidate;
  assert.equal(c.qualified, true, fx.id + ': unqualified: ' + JSON.stringify(c.unqualifiedCodes));
  assert.equal(c.envelope, F.ENVELOPE_OF[fx.group], fx.id + ': envelope');
}

test('the candidate\'s version, caps, limits and floors are the ones this harness was written for', () => {
  assert.equal(core.VERSION, F.EXPECTED_VERSION);
  assert.deepEqual(Object.assign({}, core.CAPS), Object.assign({}, F.FROZEN_CAPS));
  assert.deepEqual(Object.assign({}, core.LIMITS), Object.assign({}, F.FROZEN_LIMITS));
  assert.deepEqual(Object.assign({}, core.FLOORS), Object.assign({}, F.GATES.floors));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(F.ROOT, 'engine.js'))).digest('hex');
  assert.deepEqual(core.provenance(), { engineSha256: sha, path: 'MM.solve(model, f, { zmatrix: true })' });
});

test('S1 primary: free space and perfect ground, one to three wire-centre ports, every state against a fresh stock solve', LONG, () => {
  for (const fx of F.S1_PRIMARY) labelled(check(C.runFixture(fx)), fx);
});

test('S1 controls: the image pair (A5), the sign of a driven dipole (A3), the short dipole (A4)', LONG, () => {
  for (const fx of F.S1_CONTROLS) labelled(check(C.runFixture(fx)), fx);
  check(C.signCheck(F.fxById('F1-A-14.175')));
  check(C.shortDipole());
  for (const m of ['A', 'B']) check(C.imageCheck(F.fxById('F1P-' + m + '-14.175'), F.fxById('IMG-' + m + '-14.175')));
});

test('S1 holdout: geometries, meshes and states no gate was written for', LONG, () => {
  for (const fx of F.S1_HOLDOUT) labelled(check(C.runFixture(fx)), fx);
});

test('RCW: the recorded close-wire defect is refused at the mesh stage (engine.js warns), its neighbours stay passive', () => {
  check(C.closeWire());
});

test('E7: every refusal case is refused with its code, at its stage, and no work past it', LONG, () => {
  for (const rc of F.S1_REFUSALS.concat(F.S2_REFUSALS)) check(C.refusal(rc));
});

test('S2 class 1: two and one monopoles over perfect ground, ports at their ground contacts (S2-1)', LONG, () => {
  for (const fx of F.S2_PRIMARY.filter(f => f.s2class === 1)) check(C.runS2Fixture(fx));
});

test('S2 class 2: the five-port free-space array (S2-2)', LONG, () => {
  for (const fx of F.S2_PRIMARY.filter(f => f.s2class === 2)) check(C.runS2Fixture(fx));
});

test('S2 class 3: three ports and one fixed load on a passive wire (S2-3)', LONG, () => {
  for (const fx of F.S2_PRIMARY.filter(f => f.s2class === 3)) check(C.runS2Fixture(fx));
});

test('S2 controls: the explicit image (M2IMG) and the four-port array with a removed port (E8)', LONG, () => {
  for (const fx of F.S2_CONTROLS) check(C.runS2Fixture(fx));
});

test('S2 class 3 controls with unchanged geometry: a 0 Ω load against none (L-SUB0), the load as a terminated port (L-PORT)', LONG, () => {
  assert.equal(F.F3_CONTROLS.length, 4);
  for (const ctl of F.F3_CONTROLS) check(C.classThreeControls(ctl, F.fxById(ctl.of)));
});

test('S2 holdout: other meshes, frequencies, loads and states', LONG, () => {
  for (const fx of F.S2_HOLDOUT) check(C.runS2Fixture(fx));
});

/* ---------- the candidate's own guards, on a fault-injected source matrix ----------
 * No geometry here reaches these guards (the port matrices of the fixtures are well conditioned and passive), so they
 * are exercised by replacing the source matrix that engine.js returns, in this test process only, with a crafted one:
 * a control of the candidate's wiring, not a statement about any antenna. MM.solve is restored after every case. */
function injected(make, fn) {
  const real = MM.solve;
  MM.solve = function (model, f, opts) { const r = real.call(this, model, f, opts); if (opts && opts.zmatrix) make(r); return r; };
  try { return fn(); } finally { MM.solve = real; }
}
const flat = (M, k) => Float64Array.from(M.flat().map(z => z[k]));
const setY = M => r => { r.zmat = { specs: r.zmat.specs.slice(), yr: flat(M, 0), yi: flat(M, 1) }; };
const candidateOn = (fx, states) => core.solve({ model: fx.model, f: fx.f, ports: fx.ports, states, opts: {} });

test('guards: an ill-conditioned but passive Y is answered without Y⁻¹; a state whose reduction is ill-conditioned is refused', () => {
  const s = 1e-2, e = 1e-11;
  const two = F.fxById('F2-A-14.175');
  const Y2 = [[[s, s], [s, s]], [[s, s], [s * (1 + e), s]]];   // Hermitian part s·[[1, 1], [1, 1 + e]]: positive, κ₁ ≈ 4/e
  const a = injected(setY(Y2), () => candidateOn(two, [F.st('U1', [F.drv(1, 0), F.SHORT])]));
  assert.equal(a.ok, true, C.refusalOf(a));
  assert.ok(a.diag.cond1Y >= F.FROZEN_LIMITS.cond, 'κ₁(Y) = ' + a.diag.cond1Y);
  assert.equal(a.Zoc, null);
  assert.match(a.ZocWhy, /^Y is ill-conditioned/);
  const three = F.fxById('F3-A-14.175');
  const Y3 = [[[2 * s, s], [0.1 * s, 0], [0.1 * s, 0]], [[0.1 * s, 0], [s, s], [s, s]], [[0.1 * s, 0], [s, s], [s * (1 + e), s]]];
  const b = injected(setY(Y3), () => candidateOn(three, [F.st('OO', [F.drv(1, 0), F.OPEN, F.OPEN])]));
  assert.equal(b.ok, false);
  assert.equal(b.refused.stage + '/' + b.refused.code, 'state/ill-conditioned-state', b.refused.why);
  const c = injected(setY(Y3), () => candidateOn(three, [F.st('U1', [F.drv(1, 0), F.SHORT, F.SHORT])]));
  assert.equal(c.ok, true, 'the same matrix with no reduction to make: answered (' + C.refusalOf(c) + ')');
});

test('guards: a non-passive, a non-finite or a missing source matrix is refused at the matrix stage', () => {
  const two = F.fxById('F2-A-14.175'), st = [F.st('U1', [F.drv(1, 0), F.SHORT])];
  const cases = [
    ['non-passive', setY([[[1e-2, 0], [0, 0]], [[0, 0], [-1e-6, 0]]])],
    ['non-finite', setY([[[1e-2, 0], [NaN, 0]], [[0, 0], [1e-2, 0]]])],
    ['native-unavailable', r => { r.zmat = null; }],
    ['native-unavailable', r => { r.zmat = { specs: r.zmat.specs.slice(), note: 'an injected note' }; }]
  ];
  for (const [code, make] of cases) {
    const out = injected(make, () => candidateOn(two, st));
    assert.equal(out.ok, false, code + ': accepted');
    assert.equal(out.refused.stage + '/' + out.refused.code, 'matrix/' + code, out.refused.why);
    assert.equal(out.counters.solves, 1);
  }
  // after the injections the engine is untouched: the same call answers with the stock matrix again
  const again = candidateOn(two, st), ref = C.stockY(two);
  assert.equal(again.ok, true);
  assert.ok(again.Y.every((row, i) => row.every((z, j) => z[0] === ref[i][j][0] && z[1] === ref[i][j][1])));
});
