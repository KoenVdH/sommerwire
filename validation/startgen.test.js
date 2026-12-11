const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');
require('../startgen.js');

const S = globalThis.WMStart;
const real = { type: 2, height: 0, eps: 13, sigma: 0.005, nf: 'sommerfeld' };
// solve a built design the way the app does: the R expressions and design parameters evaluated at the design frequency
function solve(m, f, ground) {
  const lam = MM.lambdaOf(f), env = MM.paramValues(m.params, lam).env, ev = v => MM.evalExpr(v, lam, env);
  const wires = m.wires.map(w => ({ x1: ev(w.x1), y1: ev(w.y1), z1: ev(w.z1), x2: ev(w.x2), y2: ev(w.y2), z2: ev(w.z2), r: ev(w.r) / 1000, seg: Math.round(ev(w.seg)) }));
  const r = MM.solve({ wires, sources: m.sources, loads: m.loads || [], seg: m.seg || { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: m.material, ground }, f);
  return { s: r.sources[0], low: Math.min(...wires.flatMap(w => [w.z1, w.z2])) };
}

for (const kind of S.ORDER.filter(k => !['empty', 'efrw', 'efhw', 'moxon', 'vee', 'rhombic', 'lpda', 'helix'].includes(k))) {
  test(kind + ' starts at resonance on 20 m over real ground', () => {
    const m = S.build(kind, { f: 14.175, ground: real });
    assert.ok(m.tuned);
    const { s, low } = solve(m, 14.175, real);
    assert.ok(Math.abs(s.Xant) < 2, kind + ': X = ' + s.Xant);
    assert.ok(low > 0.03, kind + ' reaches into the ground');
    // the R may sit in the wires or in the design parameters they use
    const txt = m.wires.map(w => [w.x1, w.y1, w.z1, w.x2, w.y2, w.z2].join(' ')).concat(m.params.map(q => q.value)).join(' ');
    assert.ok(/(^|[^A-Za-z0-9_])R([^A-Za-z0-9_]|$)/.test(txt), 'lengths follow the design frequency');
  });
}

test('the 5/8-wave vertical gets a base coil that cancels its reactance, close to 50 Ω', () => {
  for (const f of [7.1, 145]) {
    const m = S.build('fiveeighth', { f, ground: real });
    assert.equal(m.loads.length, 1); assert.ok(m.loads[0].L > 0);
    const { s } = solve(m, f, real);
    assert.ok(Math.abs(s.Xant) < 2 && s.Rant > 45 && s.Rant < 65, f + ': ' + s.Rant + ' ' + s.Xant);
  }
});

test('the J-pole is tuned in length and feed point for 50 + j0 Ω', () => {
  for (const f of [14.175, 145]) {
    const m = S.build('jpole', { f, ground: real });
    assert.ok(m.tuned);
    const { s } = solve(m, f, real);
    assert.ok(Math.abs(s.Rant - 50) < 2 && Math.abs(s.Xant) < 2, f + ': ' + s.Rant + ' ' + s.Xant);
  }
});

test('the hexbeam keeps G3TXQ\'s proportions: resonant near his lengths, with a clear rear null', () => {
  const free = { type: 0 }, f = 14.175, m = S.build('hexbeam', { f, ground: free, d: 1.6 });
  const lam = MM.lambdaOf(f), env = MM.paramValues(m.params, lam).env, ev = v => MM.evalExpr(v, lam, env);
  const wires = m.wires.map(w => ({ x1: ev(w.x1), y1: ev(w.y1), z1: ev(w.z1), x2: ev(w.x2), y2: ev(w.y2), z2: ev(w.z2), r: ev(w.r) / 1000, seg: -1 }));
  const r = MM.analyze({ wires, sources: m.sources, loads: [], seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: m.material, ground: free }, f);
  assert.ok(Math.abs(r.X) < 2 && r.R > 28 && r.R < 45, r.R + ' ' + r.X);
  assert.ok(r.fb > 15 && r.gain > 4.5, 'F/B ' + r.fb + ', gain ' + r.gain);
  // the hexagon radius of G3TXQ's 20 m design: (A + g + B/2) / 3.5 = 3.251 m
  const radius = Math.max(...wires.flatMap(w => [Math.hypot(w.x1, w.y1), Math.hypot(w.x2, w.y2)]));
  assert.ok(Math.abs(radius - 3.251) < 0.01, 'radius ' + radius);
});

test('the EFHW is trimmed for a low SWR through its 49:1, and shows the ratio on its source', () => {
  const m = S.build('efhw', { f: 7.1, ground: real });
  assert.equal(m.sources[0].ratio, 49);
  const { s } = solve(m, 7.1, real), r = s.Rant / 49, x = s.Xant / 49, g = Math.hypot(r - 50, x) / Math.hypot(r + 50, x);
  assert.ok((1 + g) / (1 - g) < 1.5);
});

test('the Moxon follows Cebik: about 50 Ω and a deep rear null in free space', () => {
  const free = { type: 0 }, f = 14.175, m = S.build('moxon', { f, ground: free });
  const lam = MM.lambdaOf(f), env = MM.paramValues(m.params, lam).env, ev = v => MM.evalExpr(v, lam, env);
  const wires = m.wires.map(w => ({ x1: ev(w.x1), y1: ev(w.y1), z1: ev(w.z1), x2: ev(w.x2), y2: ev(w.y2), z2: ev(w.z2), r: ev(w.r) / 1000, seg: -1 }));
  const r = MM.analyze({ wires, sources: m.sources, loads: [], seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: m.material, ground: free }, f);
  assert.ok(Math.abs(r.R - 52) < 5 && Math.abs(r.X) < 6, r.R + ' ' + r.X);
  assert.ok(r.fb > 25, 'F/B ' + r.fb);
});

test('a design that would reach into the ground is refused with a reason', () => {
  assert.throws(() => S.build('vertical', { f: 14.175, ground: real, slope: 45 }), /reach into the ground/);
  assert.throws(() => S.build('invv', { f: 3.65, ground: real, h: 5 }), /reach into the ground/);
  // in free space the same design is fine
  assert.ok(S.build('vertical', { f: 14.175, ground: { type: 0 }, slope: 45 }).wires.length === 5);
});

test('the balun ratios of the end-fed and off-centre designs are set on their source', () => {
  for (const [kind, n] of [['ocf', 4], ['efrw', 9], ['dipole', 1]]) assert.equal(S.build(kind, { f: 7.1, ground: { type: 0 } }).sources[0].ratio, n);
});

test('the ground-mounted vertical with buried, insulated radials: a stub through the surface, tuned, refused without Sommerfeld', () => {
  const f = 7.1, m = S.build('gvert', { f, ground: real, n: 8, rz: -0.05, rins: 'pvc' });
  assert.ok(m.tuned);
  const lam = MM.lambdaOf(f), env = MM.paramValues(m.params, lam).env, ev = v => MM.evalExpr(v, lam, env);
  // radiator from 5 cm, a stub from the radials' hub at -5 cm up to it, then 8 radials at -5 cm, all but the radiator insulated
  assert.equal(m.wires.length, 10);
  assert.deepEqual([ev(m.wires[1].z1), ev(m.wires[1].z2)], [-0.05, 0.05]);
  assert.ok(m.wires.slice(2).every(w => ev(w.z1) === -0.05 && ev(w.z2) === -0.05));
  assert.deepEqual(m.ins, { t: 1, er: 3.5, tand: 0.02, wires: '2-10' });
  const wires = m.wires.map(w => ({ x1: ev(w.x1), y1: ev(w.y1), z1: ev(w.z1), x2: ev(w.x2), y2: ev(w.y2), z2: ev(w.z2), r: ev(w.r) / 1000, seg: -1 }));
  const s = MM.solve({ wires, sources: m.sources, loads: [], seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: m.material, ground: real,
    ins: { t: 1, er: 3.5, tand: 0.02, wires: [1, 2, 3, 4, 5, 6, 7, 8, 9] } }, f).sources[0];
  assert.ok(Math.abs(s.Xant) < 2 && s.Rant > 40 && s.Rant < 80, s.Rant + ' ' + s.Xant);
  for (const ground of [{ type: 0 }, { type: 1 }, Object.assign({}, real, { nf: 'complex' })])
    assert.throws(() => S.build('gvert', { f, ground, n: 4, rz: -0.05 }), /Buried radials need Real ground/);
  assert.throws(() => S.build('gvert', { f, ground: real, n: 4, rz: -0.005 }), /at least 1 cm/);
});

// the long-wire beams: gain, direction and front-to-back over average ground, half a wavelength up
function analyzeBuilt(m, f, ground) {
  const lam = MM.lambdaOf(f), env = MM.paramValues(m.params, lam).env, ev = v => MM.evalExpr(v, lam, env);
  const wires = m.wires.map(w => ({ x1: ev(w.x1), y1: ev(w.y1), z1: ev(w.z1), x2: ev(w.x2), y2: ev(w.y2), z2: ev(w.z2), r: ev(w.r) / 1000, seg: Math.round(ev(w.seg)) }));
  return MM.analyze({ wires, sources: m.sources, loads: m.loads || [], seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: m.material, ground, z0: 50 }, f, { eff: true });
}

test('the vee beam is tuned to its low-impedance resonance, fits 50 Ω through 4:1 and beams both ways along X', () => {
  for (const legs of ['1', '2', '3', '4']) {
    const m = S.build('vee', { f: 14.175, ground: real, legs });
    assert.ok(m.tuned, legs);
    assert.equal(m.sources[0].ratio, 4);
    const a = analyzeBuilt(m, 14.175, real);
    assert.ok(a.swr < 1.5, legs + ': SWR ' + a.swr);
    assert.ok(a.gain > 9.5 && Math.abs(a.az) < 1, legs + ': ' + a.gain + ' dBi at ' + a.az);
    assert.ok(Math.abs(a.fb) < 4, legs + ': F/B ' + a.fb);
  }
  // longer legs, more gain, and a narrower angle between them
  const g = ['1', '4'].map(legs => analyzeBuilt(S.build('vee', { f: 14.175, ground: real, legs }), 14.175, real).gain);
  assert.ok(g[1] > g[0] + 1.5, g.join(' '));
});

test('the terminated rhombic beams towards +X with a high front-to-back over a wide band; unterminated it is bidirectional', () => {
  const m = S.build('rhombic', { f: 14.175, ground: real });
  assert.equal(m.loads.length, 1); assert.equal(m.loads[0].R, 700); assert.equal(m.sources[0].ratio, 16);
  for (const f of [14.175, 21.2, 28.5]) {
    const a = analyzeBuilt(m, f, real);
    assert.ok(a.swr < 1.6, f + ': SWR ' + a.swr);
    assert.ok(a.gain > 12 && Math.abs(a.az) < 1 && a.fb > 18, f + ': ' + a.gain + ' dBi at ' + a.az + ', F/B ' + a.fb);
    // the termination takes a large share of the power
    assert.ok(a.eff.load > 0.35 && a.eff.load < 0.6, f + ': load ' + a.eff.load);
  }
  const open = analyzeBuilt(S.build('rhombic', { f: 14.175, ground: real, rt: 0 }), 14.175, real);
  assert.ok(Math.abs(open.fb) < 6, 'unterminated F/B ' + open.fb);
});

