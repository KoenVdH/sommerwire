// Expressions and parameters in the number cells of sources, loads and transmission lines (GitHub issue #38): their
// values, what a wrong cell does, the .maa round trip, the optimizer, and the R + jX reported for each load.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const html = readFileSync(require.resolve('../classic.html'), 'utf8');
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
const part = (from, to) => { const i = html.indexOf(from), j = html.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return html.slice(i, j); };
// numericModel, maaFile and the parameter rows of the page, on a model of the test
function page(model, vars = []) {
  const S = { model, opt: { vars } };
  const src = 'const WMStruct = { expandObjects: () => ({ wires: [], earth: [] }) }, NF_MODES = ["sommerfeld"], WCOLS = ["x1","y1","z1","x2","y2","z2","r","seg"], xfmrNumeric = x => x;\n' +
    part('let PSTATE =', '// the parameters a cell can use, with') + part('/* The number cells of sources', '/* ---------------- worker') +
    part('// a cell that holds a plain number', 'function downloadMaa') + part('function varSpec(v)', 'function varNow') +
    part('// which variables a run was made with', 'function bestFor') + part("// The optimizer's variables point at", '// a new parameter in row k') +
    part('const idsIn =', "$('#optStart')") + '\nreturn { numericModel, maaFile, moveParVars, paramUse, paramTemplate, optKey };';
  return Object.assign({ S }, new Function('S', 'MM', src)(S, MM));
}
const P = (name, value, kind = 'number') => ({ name, value, kind, note: '' });
const trapped = (load, extra = {}) => Object.assign({
  name: 'Trap', freq: 21, wires: [[-3, 0], [0, 1.5], [1.5, 3]].map(([a, b]) => ({ x1: '0', y1: String(a), z1: '10', x2: '0', y2: String(b), z2: '10', r: '1', seg: '10' })),
  sources: [{ pos: 'w2b', phase: 0, mag: 1, ratio: 1 }], loads: [Object.assign({ pos: 'w3b', type: 2, Q: 200 }, load)], tls: [], objects: [], params: [],
  seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, ground: { type: 0, height: 0, eps: 13, sigma: 0.005 }, material: 0, z0: 50, comment: ''
}, extra);

test('a trap written with expressions or parameters is the trap written with numbers', () => {
  const z = m => { const s = MM.solve(page(m).numericModel(), 21).sources[0]; return [s.R, s.X]; };
  const ref = z(trapped({ L: 1, C: 50 }));
  assert.ok(ref[0] > 1000, 'the trap is near resonance: ' + ref);
  assert.deepEqual(z(trapped({ L: '2*0.5', C: '100/2' })), ref);
  assert.deepEqual(z(trapped({ L: 'Ltrap', C: 'Ctrap', Q: 'Qc2*2' }, { params: [P('Ltrap', '1'), P('Ctrap', '50*Ltrap'), P('Qc2', '100')] })), ref);
});

test('a wrong cell stops the calculation and is named; an empty one keeps its default', () => {
  const err = (load, extra) => { try { page(trapped(load, extra)).numericModel(); } catch (e) { return e.message; } return ''; };
  assert.match(err({ L: '2*Lx', C: 50 }), /^Load 1 \(w3b\): L "2\*Lx" is not a number or valid expression\.$/);
  assert.match(err({ L: '1,5', C: 50 }), /^Load 1 .*: L "1,5"/);
  assert.match(err({ L: 'Ltrap', C: 50 }, { params: [P('Ltrap', '1/')] }), /Parameter 1 \(Ltrap\): not a number/);
  assert.match(err({ L: 1, C: 5 }, { sources: [{ pos: 'w2b', phase: 'x', mag: 1 }] }), /^Source 1: phase "x"/);
  assert.match(err({ L: 1, C: 5 }, { tls: [{ p1: 'w1b', p2: 'w2b', len: 'Lnn' }] }), /^Transmission line 1: length "Lnn"/);
  assert.match(err({ L: 1, C: 5 }, { objects: [{ len: '10m' }] }), /^House 1: "10m"/);
  const m = page(trapped({ L: '', C: '' }, { sources: [{ pos: 'w2b', phase: '', mag: '', ratio: '' }], tls: [{ p1: 'w1b', p2: 'w2b', z0: '', vf: '', len: '', loss: '' }] })).numericModel();
  assert.deepEqual([m.loads[0].L, m.loads[0].C], [0, 0]);
  assert.deepEqual([m.sources[0].phase, m.sources[0].mag, m.sources[0].ratio], [0, 1, 1]);
  assert.deepEqual([m.tls[0].z0, m.tls[0].vf, m.tls[0].len, m.tls[0].loss], [50, 1, '', 0]);
});

test('cells of another load type neither count nor stop the calculation', () => {
  const m = page(trapped({ type: 1, L: '2*Lx', C: 'nonsense', R: '10*2', X: '-5' })).numericModel();
  assert.deepEqual([m.loads[0].L, m.loads[0].C, m.loads[0].R, m.loads[0].X], [0, 0, 20, -5]);
  assert.equal(page(trapped({ L: 1, C: 50, R: 100 })).numericModel().loads[0].R, 0);
});

test('expression cells come back from a .maa file, which holds their numbers', () => {
  const params = [P('Ltrap', '1.2'), P('Ph', '45', 'angle')];
  const m = trapped({ L: 'Ltrap*2', C: '100/2', Q: 200, Qc: '10^3', Cp: 'Ltrap' }, { params,
    sources: [{ pos: 'w2b', phase: '-2*Ph', mag: '3/2', ratio: '2^2' }],
    tls: [{ p1: 'w1b', p2: 'w2b', z0: 'Ltrap*100', vf: '2/3', len: 'R/4', loss: '9/2', lossF: '5*2', rev: false }],
    objects: [{ type: 'house', x: 1, y: 2, len: 10, wid: 8, eave: 5, ridge: 8, rot: 0, roof: 'none', grid: 1, gutters: 'none', pipes: 0, rEarth: '5*Ltrap' }] });
  m.loads.push({ pos: 'w1b', type: 3, core: 'FT240', mix: '43', stack: '1+1', N: 'Ltrap*10', Cs: 2 }, { pos: 'w1c', type: 1, R: '3*Ltrap', X: 0, L: 'left over' });
  const text = page(m).maaFile().text;
  assert.match(text, /w3b,\t2,\t2\.4,\t50,\t200/);
  assert.match(text, /w2b,\t-90\.0,\t1\.5/);
  assert.match(text, /Sommerwire CHOKE: 2, FT240, 43, 2, 12, 2/);
  assert.match(text, /Sommerwire TL: w1b, w2b, 120, /);
  assert.ok(!text.includes('left over'));
  const b = MM.parseMAA(text);
  assert.deepEqual(['L', 'C', 'Q', 'Qc', 'Cp'].map(c => b.loads[0][c]), ['Ltrap*2', '100/2', 200, '10^3', 'Ltrap']);
  assert.deepEqual([b.loads[1].stack, b.loads[1].N, b.loads[2].R], ['1+1', 'Ltrap*10', '3*Ltrap']);
  assert.deepEqual([b.sources[0].phase, b.sources[0].mag, b.sources[0].ratio], ['-2*Ph', '3/2', '2^2']);
  assert.deepEqual(['z0', 'vf', 'len', 'loss', 'lossF'].map(c => b.tls[0][c]), ['Ltrap*100', '2/3', 'R/4', '9/2', '5*2']);
  assert.equal(b.objects[0].rEarth, '5*Ltrap');
  assert.equal(b.comment, '');
});

test('source volts and phase come back from a .maa file unrounded', () => {
  const sources = [{ pos: 'w1b', phase: -93.27, mag: 0.8437, ratio: 1 }, { pos: 'w2b', phase: 0, mag: 0.04, ratio: 1 }, { pos: 'w3b', phase: 120, mag: 10, ratio: 1 }];
  const m = trapped({ L: 1, C: 50 }, { sources }), text = page(m).maaFile().text, b = MM.parseMAA(text);
  assert.match(text, /w1b,\t-93\.27,\t0\.8437\r\nw2b,\t0\.0,\t0\.04\r\nw3b,\t120\.0,\t10\.0\r\n/);
  assert.deepEqual(b.sources.map(s => [s.pos, s.phase, s.mag]), sources.map(s => [s.pos, s.phase, s.mag]));
  const z = x => MM.solve(x, 21).sources.map(s => [s.R, s.X]), was = page(m).numericModel();
  assert.deepEqual(z(Object.assign({}, was, { sources: b.sources })), z(was));
});

test('the optimizer varies a parameter that only a load uses', () => {
  const pg = page(trapped({ L: 'Ltrap', C: '50/Ltrap', Q: 200 }, { params: [P('Ltrap', '1')] }));
  assert.equal(pg.paramUse(0).cells, true);
  const m = pg.numericModel(); m.ptmpl = pg.paramTemplate();
  const v = { type: 'param', idx: 0 }, a = MM.applyVars(m, [v], [2]);
  assert.deepEqual([a.loads[0].L, a.loads[0].C, a.loads[0].Q], [2, 25, 200]);
  assert.equal(m.loads[0].L, 1);
  // a value that makes a load meaningless is an error of that trial, not a load of 0
  assert.throws(() => MM.applyVars(m, [v], [0]), /not a number/);
});

test('optimizer variables follow their parameter when the rows change', () => {
  const vars = [{ type: 'param', idx: 0 }, { type: 'load', idx: 0, detail: 'L' }, { type: 'param', idx: 2 }];
  const pg = page(trapped({ L: 1, C: 50 }), vars), O = pg.S.opt;
  O.specs = vars.map(v => ({ type: v.type, idx: v.idx, field: v.detail })); O.key = pg.optKey(vars.map(v => ({ type: v.type, idx: v.idx, field: v.type === 'load' ? 'L' : undefined })));
  const idx = l => l.map(v => v.idx);
  pg.moveParVars(j => (j >= 1 ? j + 1 : j)); // a parameter inserted in row 2
  assert.deepEqual([idx(O.vars), idx(O.specs)], [[0, 0, 3], [0, 0, 3]]);
  assert.equal(O.key, pg.optKey(O.specs));
  pg.moveParVars(j => (j === 0 ? 1 : j === 1 ? 0 : j)); // rows 1 and 2 swapped
  assert.deepEqual(idx(O.vars), [1, 0, 3]);
  pg.moveParVars(j => (j === 1 ? -1 : j > 1 ? j - 1 : j)); // row 2 deleted: its variable goes
  assert.deepEqual([idx(O.vars), idx(O.specs)], [[0, 2], [-1, 0, 2]]);
});

test('the R + jX of each load is that of its parts at the calculation frequency', () => {
  const w = 2 * Math.PI * 21e6, m = page(trapped({ L: 1, C: 50, Q: 200 })).numericModel();
  m.loads.push({ pos: 'w9c', type: 1, R: 5, X: 0 }, { pos: 'w1c', type: 0, L: 2, C: 0, Q: 100, Qc: 0, Cp: 0, R: 0, X: 0 }, { pos: 'w2c', type: 1, R: 7, X: -9 });
  const ls = MM.solve(m, 21).loss.loads;
  assert.deepEqual(ls.map(l => l.index), [0, 2, 3]); // the load on a wire that does not exist is not used
  // parallel: 1 / (1/(r + jwL) + jwC)
  const X = w * 1e-6, r = X / 200, d = r * r + X * X, g = r / d, b = -X / d + w * 50e-12, y2 = g * g + b * b;
  near(ls[0].R, g / y2, 1e-6); near(ls[0].X, -b / y2, 1e-6);
  near(ls[1].X, w * 2e-6, 1e-9); near(ls[1].R, w * 2e-6 / 100, 1e-9);
  assert.deepEqual([ls[2].R, ls[2].X], [7, -9]);
});

test('table headers keep the case of their units', () => {
  const th = html.match(/^th \{[^}]*\}/m)[0];
  assert.ok(!/text-transform/.test(th), th);
  assert.match(html, /<th>L µH<\/th><th>C pF<\/th>/);
});
