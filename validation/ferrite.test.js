// Ununs, baluns and ferrite chokes (after Owen Duffy VK1OD, Fair-Rite data), checked against reference values
// computed independently while the model was developed.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');
const ref = require('./ferrite/reference.json');

test('every preset gives the reference numbers (120 cases)', () => {
  for (const r of ref) {
    const a = MM.xfmrAnalyze(MM.XFMR_PRESETS[r.i], r.f, [r.ZLr, r.ZLi]);
    const where = MM.XFMR_PRESETS[r.i].id + ' at ' + r.f / 1e6 + ' MHz';
    assert.ok(Math.abs(a.eta - r.eff) < 1e-9, where);
    assert.ok(Math.abs(a.core - r.core) < 1e-9 && Math.abs(a.cu - r.cu) < 1e-9 && Math.abs(a.line - r.line) < 1e-9, where);
    assert.ok(Math.hypot(a.R - r.R, a.X - r.X) < 1e-6 * Math.hypot(r.R, r.X), where);
    assert.ok(Math.abs(a.B1 * 10 - r.B) < 1e-6 * Math.max(1, r.B), where);         // 100 W
  }
});

test('a transformer at the source replaces the ideal ratio and its loss enters the chain', () => {
  const m = { freq: 7.1, wires: [{ x1: 0, y1: 0, z1: 10, x2: 20, y2: 0, z2: 10, r: 0.001, seg: 41 }, { x1: 0, y1: 0, z1: 10, x2: 0, y2: 0, z2: 9, r: 0.003, seg: 3 }],
    sources: [{ pos: 'w2b', mag: 1, phase: 0, ratio: 49 }], loads: [], material: 0, z0: 50, ground: { type: 0 }, xfmr: MM.XFMR_PRESETS[0] };
  const a = MM.analyze(m, 7.1, { eff: true }), s = a.res.sources[0];
  const x = MM.xfmrAnalyze(MM.XFMR_PRESETS[0], 7.1e6, [s.Rant, s.Xant]);
  assert.ok(Math.abs(a.R - x.R) < 1e-9 && Math.abs(a.X - x.X) < 1e-9 && a.xfmr.eta < 1 && a.xfmr.eta > 0.5);
});

test('a ferrite choke load: impedance from the winding, loss counted as a load', () => {
  const ld = { type: 3, core: 'FT240', mix: '31', stack: 1, N: 12, Cs: 3 };
  const z = MM.chokeZ(ld, 7e6);
  assert.ok(Math.hypot(z[0], z[1]) > 1000, 'a 12-turn FT240-31 choke is kilohms on 40 m');
  const m = { freq: 7.1, wires: [{ x1: 0, y1: -10, z1: 10, x2: 0, y2: 10, z2: 10, r: 0.001, seg: 41 }, { x1: 0, y1: 0, z1: 10, x2: 0, y2: 0, z2: 0.5, r: 0.003, seg: 21 }],
    sources: [{ pos: 'w1c', mag: 1, phase: 0 }], loads: [Object.assign({ pos: 'w2c' }, ld)], material: 0, z0: 50, ground: { type: 1 } };
  const a = MM.analyze(m, 7.1, { eff: true });
  assert.ok(a.eff.loads[0].choke && a.eff.loads[0].f >= 0);
  const sum = a.eff.rad + a.eff.wire + a.eff.ins + a.eff.load + a.eff.line + a.eff.ground;
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('transformer, choke and mode survive a .maa round trip', () => {
  const m = { name: 't', freq: 7.1, wires: [{ x1: 0, y1: 0, z1: 10, x2: 20, y2: 0, z2: 10, r: 1, seg: 41 }, { x1: 0, y1: 0, z1: 10, x2: 0, y2: 0, z2: 1, r: 3, seg: 9 }],
    sources: [{ pos: 'w2e', mag: 1, phase: 0 }], loads: [{ pos: 'w2c', type: 3, core: 'FT240', mix: '31', stack: 2, N: 11, Cs: 2.5 }], tls: [], material: 1, z0: 50, comment: '',
    seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, ground: { type: 2, height: 0, eps: 13, sigma: 0.005 },
    xfmr: MM.XFMR_PRESETS[1], feed: { cable: 'RG-213', len: 20, pw: 100, duty: 0.4 } };
  const back = MM.parseMAA(MM.toMAA(m));
  assert.equal(back.xfmr.id, MM.XFMR_PRESETS[1].id); assert.equal(back.xfmr.ccomp, 'auto'); assert.equal(back.xfmr.Ns, 21);
  assert.deepEqual([back.loads[0].type, back.loads[0].mix, back.loads[0].stack, back.loads[0].N, back.loads[0].Cs], [3, '31', 2, 11, 2.5]);
  assert.equal(back.feed.duty, 0.4); assert.equal(back.feed.cable, 'RG-213');
});

test('core heating follows natural convection and gives N1FD\'s limits', () => {
  // N1FD (K1FQL): 6.17 W for an FT240 and 2.79 W for an FT140 of 43 material, 50 degC ambient, 130 degC Curie point
  assert.ok(Math.abs(MM.coreLimit(MM.toroid('FT240', '43', 1).surface, 130, 50) - 6.17) < 0.01);
  assert.ok(Math.abs(MM.coreLimit(MM.toroid('FT140', '43', 1).surface, 130, 50) - 2.79) < 0.01);
  const c = MM.toroid('FT240', '43', 1);
  assert.ok(Math.abs(MM.coreRise(6.17, c.surface) - 80) < 0.1);
});

// Fair-Rite, "61 Material B vs Pv at 25C": [peak flux in mT, loss in mW/cm3] per frequency
const PV61 = {
  2: [[6.632, 16.745], [11.484, 63.734], [17.242, 183.822], [23.375, 420.582], [26.644, 715.117]],
  5: [[6.637, 55.930], [9.877, 156.237], [11.938, 257.907], [14.459, 457.104], [15.632, 596.727]],
  7: [[4.502, 33.010], [7.612, 123.334], [10.231, 285.771], [12.543, 555.085], [13.843, 775.172]],
  10: [[2.932, 33.243], [5.630, 161.598], [6.926, 289.840], [8.851, 560.266]],
  15: [[2.745, 67.942], [3.704, 142.392], [4.809, 279.521], [5.714, 451.157], [6.348, 623.163]],
  20: [[1.726, 63.932], [3.122, 229.278], [4.374, 515.697], [4.653, 674.096]]
};
test('the high-flux loss of 61 follows the Fair-Rite measurements', () => {
  for (const [mhz, pts] of Object.entries(PV61)) for (const [B, Pv] of pts) {
    const f = mhz * 1e6, m = MM.ferriteMu('61', f);
    // small-signal loss density: w B^2 / (2 mu0) * mu'' / |mu|^2, in mW/cm3
    const small = 2 * Math.PI * f * (B * 1e-3) ** 2 / (8e-7 * Math.PI) * -m[1] / (m[0] ** 2 + m[1] ** 2) / 1e3;
    const x = MM.fluxLoss('61', f, B), r = small * x.factor / Pv;
    assert.ok(Math.abs(r - 1) < (+mhz === 20 ? 0.34 : 0.155), mhz + ' MHz, ' + B + ' mT: ' + r);
    assert.ok(!x.out, mhz + ' MHz, ' + B + ' mT counts as measured');
  }
});

test('the high-flux correction vanishes at low flux, warns outside the data and leaves other materials alone', () => {
  assert.ok(MM.fluxLoss('61', 3.6e6, 0.01).factor < 1.002);
  assert.equal(MM.fluxLoss('61', 28.5e6, 3).factor, 1);
  assert.ok(MM.fluxLoss('61', 28.5e6, 3).out && MM.fluxLoss('61', 7e6, 20).out && !MM.fluxLoss('61', 1.83e6, 20).out);
  for (const mix of ['31', '43', '52']) assert.deepEqual(MM.fluxLoss(mix, 3.6e6, 10), { s: 0, factor: 1, known: false, out: false });
});

test('the power limit with the high-flux loss puts exactly the allowed power in the core', () => {
  const P = MM.fluxLimit(20, 0.001, 0.18, 0.25);
  assert.ok(Math.abs(0.001 * P * (1 + 0.18 * 0.25 * Math.sqrt(P)) - 20) < 1e-6 && P < 20000);
  assert.equal(MM.fluxLimit(20, 0.001, 0, 0.25), 20000);
  assert.equal(MM.fluxLimit(20, 0, 0.18, 0.25), Infinity);
});
