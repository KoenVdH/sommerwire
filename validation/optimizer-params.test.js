// Design parameters as optimizer variables (GitHub issue #31, phase 2): each trial gives the parameters a value and
// rebuilds every wire and line cell that uses them, before the other variables move wires.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
const F = 14.1, lam = MM.lambdaOf(F);
function dipole(params, cells, extra = {}) {
  return Object.assign({
    freq: F, wires: [{ x1: 0, y1: -5, z1: 10, x2: 0, y2: 5, z2: 10, r: 0.001, seg: -1 }], sources: [{ pos: 'w1c', phase: 0, mag: 1 }],
    loads: [], tls: [], ground: { type: 0 }, seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: 0, z0: 50,
    ptmpl: { lambda: lam, params, cells }
  }, extra);
}
const P = (name, value, kind = 'length') => ({ name, value, kind });

test('a parameter rebuilds the cells that use it, and the parameters after it', () => {
  const m = dipole([P('Len', '0.47*R'), P('Half', 'Len/2'), P('Hgt', '10'), P('Thick', '2', 'number')],
    [['w', 0, 'y1', '-Half'], ['w', 0, 'y2', 'Half'], ['w', 0, 'z1', 'Hgt'], ['w', 0, 'z2', 'Hgt+Len/10'], ['w', 0, 'r', 'Thick*0.5'], ['w', 0, 'seg', '11']]);
  const v = { type: 'param', idx: 0 };
  near(MM.varValue(m, v), 0.47 * lam);
  const a = MM.applyVars(m, [v], [10]);
  near(a.wires[0].y1, -5); near(a.wires[0].y2, 5);
  near(a.wires[0].z1, 10); near(a.wires[0].z2, 11);
  near(a.wires[0].r, 0.001); assert.equal(a.wires[0].seg, 11);
  near(m.wires[0].y1, -5); // the model itself is not changed
  near(MM.varValue(m, { type: 'param', idx: 2 }), 10);
});

test('a transmission line length follows a parameter', () => {
  const m = dipole([P('Stub', 'R/4')], [['t', 0, 'len', 'Stub*0.66']], { tls: [{ p1: 'w1b', p2: 'w1e', z0: 50, vf: 1, len: 1 }] });
  near(MM.applyVars(m, [{ type: 'param', idx: 0 }], [3]).tls[0].len, 1.98);
});

test('parameters are applied before the variables that move wires', () => {
  const m = dipole([P('Len', '10')], [['w', 0, 'y1', '-Len/2'], ['w', 0, 'y2', 'Len/2']]);
  const a = MM.applyVars(m, [{ type: 'pos', idx: 0, axis: 'z' }, { type: 'param', idx: 0 }], [12, 9]);
  near(a.wires[0].y1, -4.5); near(a.wires[0].y2, 4.5); near(a.wires[0].z1, 12); near(a.wires[0].z2, 12);
});

test('the optimizer tunes a dipole to resonance through one parameter, keeping it symmetric', () => {
  const m = dipole([P('Len', '0.47*R')], [['w', 0, 'y1', '-Len/2'], ['w', 0, 'y2', 'Len/2']]);
  const goals = { swr: { w: 0, target: 1 }, jx: { w: 1 }, gain: { w: 0 }, fb: { w: 0, cap: 30 }, el: { w: 0, target: 10 } };
  const o = MM.makeOptimizer(m, [{ type: 'param', idx: 0, min: 9, max: 11 }], goals, [F], 100);
  while (!o.step());
  const best = MM.applyVars(m, [{ type: 'param', idx: 0 }], o.best.vals);
  assert.ok(Math.abs(MM.feedImpedance(best, F).X) < 0.5, 'X ' + MM.feedImpedance(best, F).X);
  near(best.wires[0].y1, -best.wires[0].y2);
  assert.ok(o.best.vals[0] > 9.9 && o.best.vals[0] < 10.6, 'length ' + o.best.vals[0]);
});
