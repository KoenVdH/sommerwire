// The New dialog's log-periodic dipole array and axial-mode helix (GitHub issue #31, phase 4). The LPDA follows
// Carrel's design method (as the ARRL Antenna Book gives it); the helix follows Kraus. Both were compared with
// NEC-2 (validation/nec2c/scripts/neclpda.js): the LPDA within a few ohms and 0.06 dB from 14 to 29.4 MHz, the
// helix within 0.03 dB of gain and 8 Ω of resistance.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');
require('../startgen.js');
const S = globalThis.WMStart;

// the numeric model as the app solves it: R and the design parameters evaluated at the design frequency
function model(b, f) {
  const lam = MM.lambdaOf(f), env = MM.paramValues(b.params, lam).env, ev = v => MM.evalExpr(v, lam, env);
  return { wires: b.wires.map(w => ({ x1: ev(w.x1), y1: ev(w.y1), z1: ev(w.z1), x2: ev(w.x2), y2: ev(w.y2), z2: ev(w.z2), r: ev(w.r) / 1000, seg: Math.round(ev(w.seg)) })),
    sources: b.sources, loads: b.loads || [], tls: (b.tls || []).map(t => Object.assign({}, t, { len: ev(t.len) })),
    seg: b.seg || { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: 0, ground: { type: 0 }, z0: 50 };
}
const swr = (R, X, z) => { const g = Math.hypot(R - z, X) / Math.hypot(R + z, X); return (1 + g) / (1 - g); };

test('LPDA: Carrel\'s proportions, the element count for the bandwidth, a crossed feeder', () => {
  const f = 14, b = S.build('lpda', { f, ground: { type: 0 }, tau: 0.9, sigma: 0.06, fhi: 30, numbers: true }), m = model(b, f);
  // bandwidth 30/14 = 2.143, cot α = 4σ/(1−τ) = 2.4, Bs = B(1.1 + 7.7(1−τ)² cot α) = 2.753, N = 1 + ln Bs / ln(1/τ) = 10.6 → 11
  assert.equal(m.wires.length, 11);
  const L = m.wires.map(w => w.y2 - w.y1), x = m.wires.map(w => w.x1);
  assert.ok(Math.abs(L[0] - MM.lambdaOf(f) / 2) < 1e-3);
  for (let k = 1; k < L.length; k++) {
    assert.ok(Math.abs(L[k] / L[k - 1] - 0.9) < 1e-4, 'τ between elements ' + k + ' and ' + (k + 1));
    assert.ok(Math.abs((x[k] - x[k - 1]) / L[k - 1] - 0.12) < 1e-4, 'spacing 2σ times the element behind it');
  }
  assert.equal(m.tls.length, 10);
  m.tls.forEach((t, i) => { assert.ok(t.rev); assert.equal(t.p1, 'w' + (i + 1) + 'c'); assert.ok(Math.abs(t.len - (x[i + 1] - x[i])) < 1e-4); });
  assert.equal(b.sources[0].pos, 'w11c');            // fed at the shortest element, beaming towards +X
  assert.equal(b.sources[0].ratio, 4);              // 200 Ω through a 4:1 balun
  // the feeder for 200 Ω from Za (2 mm wire on 20 m) = 120(ln(L/d) − 2.25) of the middle element and σ' = σ/√τ
  const Za = 120 * (Math.log(L[5] / 0.002) - 2.25), sp = 0.06 / Math.sqrt(0.9), k = 200 / (8 * sp * Za);
  assert.ok(Math.abs(m.tls[0].z0 - 200 * (k + Math.sqrt(k * k + 1))) < 0.1);
});

test('LPDA: the 200 Ω design stays below SWR 1.6 from 14 to 29.4 MHz and beams towards +X', () => {
  const f = 14, b = S.build('lpda', { f, ground: { type: 0 } }), m = model(b, f);
  assert.equal(b.params.map(q => q.name).join(' '), 'Hgt Len Tau Sig');
  for (const fr of [14, 17, 21, 24.9, 28.5]) {
    const r = MM.solve(m, fr), s = r.sources[0], p = MM.makePattern(r, m);
    assert.ok(swr(s.R, s.X, 50) < 1.6, fr + ' MHz: ' + s.R + ' ' + s.X);   // after the 4:1 balun
    const fwd = p.gain(0, 0).tot, back = p.gain(0, 180).tot;
    // at the lowest frequency the active region reaches the longest element, so less F/B there
    assert.ok(10 * Math.log10(fwd) > 5 && 10 * Math.log10(fwd / back) > (fr === f ? 7 : 12), fr + ' MHz: ' + 10 * Math.log10(fwd) + ' dBi, F/B ' + 10 * Math.log10(fwd / back));
  }
});

test('helix: about 12.8 dBi along +X at 145 MHz, a feed near 160 Ω, all power radiated', () => {
  const f = 145, b = S.build('helix', { f, ground: { type: 0 } }), m = model(b, f);
  assert.equal(b.params.map(q => q.name).join(' '), 'Hgt Circ');
  assert.equal(b.sources[0].pos, 'w1b'); assert.equal(b.sources[0].ratio, 4);
  const r = MM.solve(m, f), s = r.sources[0], p = MM.makePattern(r, m);
  // fed at the plate: about 160 − j80 Ω (152 − j80 Ω with three times finer segments)
  assert.ok(s.Rant > 140 && s.Rant < 200 && s.Xant < -50 && s.Xant > -100, s.Rant + ' ' + s.Xant);
  const best = p.findMax();
  assert.ok(Math.abs(best.el) <= 2 && (best.az <= 2 || best.az >= 358), 'beam along +X: ' + best.el + ' ' + best.az);
  const G = 10 * Math.log10(best.g); assert.ok(G > 12.3 && G < 13.3, G);
  // circular polarization: equal vertical and horizontal parts along the axis
  const ax = p.gain(0, 0); assert.ok(Math.abs(10 * Math.log10(ax.v / ax.h)) < 1.5);
  // half-power beamwidth near Kraus's 52°/(C·√(nS)) = 30° (C = 1.1 λ, 10 turns, S = 0.244 λ)
  let az = 0; while (p.gain(0, az).tot > best.g / 2) az += 0.5;
  assert.ok(2 * az > 26 && 2 * az < 40, 'beamwidth ' + 2 * az);
  assert.ok(Math.abs(p.powerRatio() - 1) < 0.01);
});

test('helix: changing the circumference parameter scales the helix, its pitch and the plate together', () => {
  const f = 145, lam = MM.lambdaOf(f), b = S.build('helix', { f, ground: { type: 0 } });
  const n = S.build('helix', { f, ground: { type: 0 }, circ: 1.0, numbers: true });
  const env = MM.paramValues(b.params.map(q => (q.name === 'Circ' ? Object.assign({}, q, { value: '1.0*R' }) : q)), lam).env;
  const ev = (w, e) => [w.x1, w.y1, w.z1, w.x2, w.y2, w.z2].map(v => MM.evalExpr(v, lam, e));
  // the start gap is fixed in λ, the rest follows the circumference: same wires as a design made for C = 1.0 λ
  b.wires.forEach((w, i) => ev(w, env).forEach((v, k) => assert.ok(Math.abs(v - ev(n.wires[i])[k]) < 1e-4, i + ' ' + k)));
});
