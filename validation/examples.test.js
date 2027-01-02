// The examples have design parameters. With the values they come with they are the antennas of v2.0.1, which had plain
// numbers (examples-v2.0.1.json, heights with Add height included), and every parameter moves the model without
// breaking a cell, in metres and in feet.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
require('../engine.js');
require('../hexgen.js');
const html = readFileSync(require.resolve('../classic.html'), 'utf8');
const before = require('./examples-v2.0.1.json');

const cut = (from, to) => { const i = html.indexOf(from), j = html.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return html.slice(i, j); };
const ctx = { MM, hexbeamFromTable: globalThis.hexbeamFromTable, hexbeamExprs: globalThis.hexbeamExprs };
vm.runInNewContext(cut('/* ---------------- examples ---------------- */', '// a transformer as the engine') +
  cut('const SCALE_FUNCS', '// the design parameters of the model') + cut('const HEX_TABLE', 'function modelFromMAA') +
  'this.out = { list: EXAMPLES.map(e => (e.build ? Object.assign(hexTableModel(e.centre, e.tuned), { name: e.name }) : clone(e))), scaleExpr };', ctx);
const list = JSON.parse(JSON.stringify(ctx.out.list)), { scaleExpr } = ctx.out;
const C = ['x1', 'y1', 'z1', 'x2', 'y2', 'z2'];
const env = (m, set) => { const lam = MM.lambdaOf(m.freq), ps = MM.paramValues(m.params.map(q => (set && q.name === set[0] ? Object.assign({}, q, { value: String(set[1]) }) : q)), lam); return { lam, ps }; };
const wires = (m, { lam, ps }) => m.wires.map(w => C.map(c => MM.evalExpr(w[c], lam, ps.env)));
const cells = (t, rows, { lam, ps }) => (rows || []).map(r => Object.fromEntries(Object.keys(MM.CELL_EMPTY[t]).map(c => [c, MM.cellNumber(t, c, r[c], lam, ps.env)])));

test('the same examples in the same order, each with parameters', () => {
  assert.deepEqual(list.map(m => m.name), before.map(m => m.name));
  list.forEach(m => assert.ok(m.params.length, m.name));
});

list.forEach((m, n) => test(m.name, () => {
  const old = before[n], e = env(m), W = wires(m, e), h = m.ground.type ? +m.ground.height || 0 : 0;
  assert.ok(e.ps.errors.every(x => x === ''), e.ps.errors.join('; '));
  assert.equal(m.freq, old.freq);
  assert.equal(W.length, old.wires.length);
  const O = old.wires.map(s => s.split(' ').map(Number));
  // within 1 mm, and within a thousandth of a percent of a wavelength on VHF/UHF
  const tol = Math.min(1e-3, 1e-4 * e.lam);
  W.forEach((w, i) => {
    w.forEach((v, k) => assert.ok(Math.abs(v + (k % 3 === 2 ? h : 0) - O[i][k]) < tol, 'wire ' + (i + 1) + ' ' + C[k] + ': ' + v + ', was ' + O[i][k]));
    assert.deepEqual([+m.wires[i].r, +m.wires[i].seg], O[i].slice(6), 'radius and segments of wire ' + (i + 1));
  });
  cells('l', m.loads, e).forEach((l, i) => assert.deepEqual([m.loads[i].pos, m.loads[i].type, l.L, l.C, l.Q, l.R, l.X].join(' '), old.loads[i]));
  cells('t', m.tls, e).forEach((t, i) => assert.equal([m.tls[i].p1, m.tls[i].p2, t.z0, t.vf, t.len].join(' '), old.lines[i]));

  // wire ends that meet keep meeting when any parameter changes by 3 %, and each parameter changes something
  const ends = ws => ws.flatMap(w => [w.slice(0, 3), w.slice(3)]), d = (p, q) => Math.hypot(...p.map((v, k) => v - q[k]));
  const P = ends(W), all = x => JSON.stringify([wires(m, x), cells('l', m.loads, x), cells('t', m.tls, x)]), now = all(e);
  m.params.forEach((q, k) => {
    const x = env(m, [q.name, e.ps.values[k] * 1.03]), N = ends(wires(m, x));
    assert.ok(N.flat().every(Number.isFinite), q.name);
    assert.notEqual(all(x), now, q.name + ' is not used');
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) if (d(P[i], P[j]) < 1e-5) assert.ok(d(N[i], N[j]) < 1e-9, q.name + ': ends ' + i + ' and ' + j + ' come apart');
  });

  // shown in feet and typed back, every length is the same
  const dims = {}; m.params.forEach(q => { dims[q.name] = q.kind === 'length' ? 1 : 0; });
  const ft = s => { const t = scaleExpr(s, 1 / 0.3048, 4, dims); assert.ok(t !== null, 'no feet for ' + s); return t; };
  const inFt = MM.paramValues(m.params.map(q => Object.assign({}, q, q.kind === 'length' ? { value: ft(q.value) } : {})), e.lam / 0.3048);
  m.wires.forEach((w, i) => C.forEach((c, k) => assert.ok(Math.abs(MM.evalExpr(ft(w[c]), e.lam / 0.3048, inFt.env) * 0.3048 - W[i][k]) < 1e-3, 'wire ' + (i + 1) + ' ' + c + ' in feet')));
}));
