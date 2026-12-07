// Phase 2 of buried wires (plans/buried-radials.md): wires wholly in the soil, and the coupling across the surface,
// over real ground with Sommerfeld. Checked against exact limits (soil = air, deep burial = homogeneous soil of phase 1),
// against the validated air-to-air integrals at the surface, against brute-force integration, and for continuity,
// reciprocity and passivity.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const F = 7.1, LAM = 299.792458 / F, K0 = 2 * Math.PI / LAM;
const dip = (z, L, seg, r = 0.001, x = 0) => ({ x1: x, y1: -L / 2, z1: z, x2: x, y2: L / 2, z2: z, r, seg });
const Zin = (m, f = F) => { const r = MM.solve(Object.assign({ sources: [{ pos: 'w1c' }] }, m), f); return [r.sources[0].R, r.sources[0].X]; };
const relC = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.hypot(b[0], b[1]);

/* ---- the field of a unit current element, total (static part plus Sommerfeld remainder), at the integral level ---- */
const C = (r, i = 0) => [r, i], add = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], sc = (a, s) => [a[0] * s, a[1] * s];
function fieldKit(er, sigma) {
  const c = SOMM.context(K0, er, 60 * LAM * sigma);
  const m = Math.hypot(c.k1r, c.k1i), k1 = [Math.sqrt((m + c.k1r) / 2), -Math.sqrt((m - c.k1r) / 2)];
  // t . (k0^2 s g + kap grad grad g . s), g = e^{-jkR}/R
  const dipole = (r, rp, s, t, k, kap) => {
    const R = [0, 1, 2].map(i => r[i] - rp[i]), Rm = Math.hypot(...R), u = R.map(x => x / Rm);
    const jkR = mul([0, 1], sc(k, Rm)), e = [Math.exp(k[1] * Rm) * Math.cos(-k[0] * Rm), Math.exp(k[1] * Rm) * Math.sin(-k[0] * Rm)];
    const e3 = sc(e, 1 / Rm ** 3), k2R2 = mul(sc(k, Rm), sc(k, Rm));
    const A = mul(add(add(C(3), sc(jkR, 3)), sc(k2R2, -1)), e3), B = mul(add(C(1), jkR), e3);
    const ts = s[0] * t[0] + s[1] * t[1] + s[2] * t[2], tu = t[0] * u[0] + t[1] * u[1] + t[2] * u[2], su = s[0] * u[0] + s[1] * u[1] + s[2] * u[2];
    return add(sc(e, K0 * K0 * ts / Rm), mul(kap, add(sc(A, tu * su), sc(B, -ts))));
  };
  const rem = (Fc, r, rp, s, t) => {
    const dx = r[0] - rp[0], dy = r[1] - rp[1], rho = Math.hypot(dx, dy), cx = rho > 1e-9 ? dx / rho : 1, cy = rho > 1e-9 ? dy / rho : 0;
    const sr = s[0] * cx + s[1] * cy, sf = -s[0] * cy + s[1] * cx, tr = t[0] * cx + t[1] * cy, tf = -t[0] * cy + t[1] * cx;
    return [s[2] * t[2], s[2] * tr, -sr * t[2], sr * tr, sf * tf].reduce((o, w, i) => add(o, sc(Fc[i], w)), C(0));
  };
  const cpx = (a, i) => [a[2 * i], a[2 * i + 1]], mir = p => [p[0], p[1], -p[2]], img = s => [-s[0], -s[1], s[2]];
  const rhoOf = (r, rp) => Math.hypot(r[0] - rp[0], r[1] - rp[1]);
  return {
    c, ec: [c.er, c.eim],
    airAir(r, rp, s, t) {
      const I = SOMM.fields(c, SOMM.point(c, rhoOf(r, rp), r[2] + rp[2]));
      return add(add(dipole(r, rp, s, t, C(K0), C(1)), mul(c.G, dipole(r, mir(rp), img(s), t, C(K0), C(1)))), rem([0, 1, 1, 2, 3].map(i => cpx(I, i)), r, rp, s, t));
    },
    soilSoil(r, rp, s, t) {
      const I = SOMM.fieldsSS(c, SOMM.pointSS(c, rhoOf(r, rp), -(r[2] + rp[2])));
      return add(add(dipole(r, rp, s, t, k1, [c.ier, c.iei]), mul(sc(c.G, -1), dipole(r, mir(rp), img(s), t, k1, [c.ier, c.iei]))), rem([0, 1, 1, 2, 3].map(i => cpx(I, i)), r, rp, s, t));
    },
    soilAir(r, rp, s, t) {   // source rp in the soil, observer r in the air
      const I = SOMM.fieldsX(c, SOMM.pointX(c, rhoOf(r, rp), r[2], -rp[2]));
      return add(dipole(r, rp, s, t, k1, [c.taur, c.taui]), rem([0, 1, 2, 3, 4].map(i => cpx(I, i)), r, rp, s, t));
    },
  };
}
function rng(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
const unit = rnd => { const v = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], m = Math.hypot(...v); return v.map(x => x / m); };

test('at the surface the three sets of integrals give the same field (soil-air against the validated air-air, soil-soil against soil-air)', () => {
  // A horizontal current element just above the surface and one just below give the same field; a vertical one differs
  // by exactly eps_c (the surface charge where the current meets the interface). Soil-soil is checked through
  // reciprocity: t . E(soil point; s at the surface) = s . E(surface; t at the soil point).
  for (const [er, sg] of [[13, 0.005], [30, 0.03], [4, 0.0001], [2.5, 0.001], [4, 0], [2.5, 0]]) {
    const K = fieldKit(er, sg), rnd = rng(7);
    let worst = 0;
    for (let n = 0; n < 4; n++) {
      const s = unit(rnd), t = unit(rnd), obs = [rnd() * 6 - 3, rnd() * 6 - 3, 0.2 + rnd() * 3], o = [0, 0, 0];
      const sh = [s[0], s[1], 0], sv = [0, 0, s[2]];
      const air = K.airAir(obs, o, s, t), viaSoil = add(K.soilAir(obs, o, sh, t), mul(K.ec, K.soilAir(obs, o, sv, t)));
      const obsS = [obs[0], obs[1], -obs[2]];
      const ss = add(K.soilSoil(obsS, o, sh, t), mul(K.ec, K.soilSoil(obsS, o, sv, t))), xs = K.soilAir(o, obsS, t, s);
      worst = Math.max(worst, relC(viaSoil, air), relC(xs, ss));
    }
    assert.ok(worst < 1e-5, `eps ${er}, sigma ${sg}: ${worst}`);
  }
});

test('direct integration agrees with brute force close to the surface', () => {
  // soil to air with both points a millimetre from the surface and 7 cm apart: the case where the spectrum decays
  // slowest and the large-lam asymptote matters most
  const c = SOMM.context(K0, 13, 60 * LAM * 0.005), g = SOMM.gauss(10);
  const rho = 0.07, za = 0.4e-3, zs = 0.6e-3, H = za + zs;
  const acc = new Float64Array(12), fn = (l, ur, ui, w) => SOMM.integX(c, l, ur, ui, w, rho, za, zs, acc);
  const quad = (a, b, f) => { const h = (b - a) / 2, m = (a + b) / 2; for (let q = 0; q < 10; q++) f(m + h * g.x[q], h * g.w[q]); };
  const sweep = (a, b, n, f) => { const h = (b - a) / n; for (let i = 0; i < n; i++) quad(a + i * h, a + (i + 1) * h, f); };
  sweep(0, Math.PI / 2, 400, (tau, w) => { const ct = Math.sin(tau); fn(K0 * Math.cos(tau), 0, K0 * ct, w * K0 * ct); });
  sweep(0, Math.acosh(2), 400, (t, w) => { const sh = Math.sinh(t); fn(K0 * Math.cosh(t), K0 * sh, 0, w * K0 * sh); });
  sweep(2 * K0, 20, 4000, (l, w) => fn(l, Math.sqrt(l * l - K0 * K0), 0, w));
  sweep(20, 50 / H, Math.ceil((50 / H - 20) / 0.5), (l, w) => fn(l, Math.sqrt(l * l - K0 * K0), 0, w));
  const P = SOMM.pointX(c, rho, za, zs);
  let d = 0, m = 0; for (let i = 0; i < 12; i += 2) { d = Math.max(d, Math.hypot(P[i] - acc[i], P[i + 1] - acc[i + 1])); m = Math.max(m, Math.hypot(acc[i], acc[i + 1])); }
  assert.ok(d / m < 1e-6, String(d / m));
  // soil to soil and air to air at a few ordinary points stay as accurate
  for (const [r, Z] of [[2, 0.01], [10, 0.1], [0.5, 0.5]]) {
    const a2 = new Float64Array(8);
    sweep(0, Math.PI / 2, 400, (tau, w) => { const ct = Math.sin(tau); SOMM.integSS(c, K0 * Math.cos(tau), 0, K0 * ct, w * K0 * ct, r, Z, a2); });
    sweep(0, Math.acosh(2), 400, (t, w) => { const sh = Math.sinh(t); SOMM.integSS(c, K0 * Math.cosh(t), K0 * sh, 0, w * K0 * sh, r, Z, a2); });
    sweep(2 * K0, 20, 4000, (l, w) => SOMM.integSS(c, l, Math.sqrt(l * l - K0 * K0), 0, w, r, Z, a2));
    sweep(20, 50 / Z, Math.ceil((50 / Z - 20) / Math.min(0.5, 1 / r)), (l, w) => SOMM.integSS(c, l, Math.sqrt(l * l - K0 * K0), 0, w, r, Z, a2));
    const Q = SOMM.pointSS(c, r, Z);
    let d2 = 0, m2 = 0; for (let i = 0; i < 8; i += 2) { d2 = Math.max(d2, Math.hypot(Q[i] - a2[i], Q[i + 1] - a2[i + 1])); m2 = Math.max(m2, Math.hypot(a2[i], a2[i + 1])); }
    assert.ok(d2 / m2 < 1e-7, `rho ${r} Z ${Z}: ${d2 / m2}`);
  }
  // air to air close to the image (until v1.16 off by about 1e-4 at rho 5 cm, Z 20 cm: the tail jumped past |k1|)
  for (const [r, Z] of [[0.05, 0.2], [2, 0.01]]) {
    const a3 = new Float64Array(10);
    sweep(0, Math.PI / 2, 400, (tau, w) => { const ct = Math.sin(tau); SOMM.integrand(c, K0 * Math.cos(tau), 0, K0 * ct, w * K0 * ct, r, Z, a3); });
    sweep(0, Math.acosh(2), 400, (t, w) => { const sh = Math.sinh(t); SOMM.integrand(c, K0 * Math.cosh(t), K0 * sh, 0, w * K0 * sh, r, Z, a3); });
    sweep(2 * K0, 20, 4000, (l, w) => SOMM.integrand(c, l, Math.sqrt(l * l - K0 * K0), 0, w, r, Z, a3));
    sweep(20, 50 / Z, Math.ceil((50 / Z - 20) / Math.min(0.5, 1 / r)), (l, w) => SOMM.integrand(c, l, Math.sqrt(l * l - K0 * K0), 0, w, r, Z, a3));
    const Q = SOMM.fields(c, SOMM.point(c, r, Z)), R = SOMM.fields(c, a3);
    let d3 = 0, m3 = 0; for (let i = 0; i < 8; i += 2) { d3 = Math.max(d3, Math.hypot(Q[i] - R[i], Q[i + 1] - R[i + 1])); m3 = Math.max(m3, Math.hypot(R[i], R[i + 1])); }
    assert.ok(d3 / m3 < 1e-7, `air rho ${r} Z ${Z}: ${d3 / m3}`);
  }
});

test('lossless soil: the soil and air integrals handle the square-root singularity at lam = k1', () => {
  // reference: the same integrands with lam = k1 -+ x^2 on both sides of k1, which removes 1/sqrt(lam - k1)
  const g = SOMM.gauss(10), quad = (a, b, f) => { const h = (b - a) / 2, m = (a + b) / 2; for (let q = 0; q < 10; q++) f(m + h * g.x[q], h * g.w[q]); };
  const sweep = (a, b, n, f) => { const h = (b - a) / n; for (let i = 0; i < n; i++) quad(a + i * h, a + (i + 1) * h, f); };
  for (const er of [2.5, 4, 13]) {
    const c = SOMM.context(K0, er, 0), k1 = c.k1re, rho = 1.3, za = 0.8, zs = 0.3;
    const ref = (integ, n) => {
      const acc = new Float64Array(n), fn = (l, ur, ui, w) => integ(l, ur, ui, w, acc);
      sweep(0, Math.PI / 2, 1000, (tau, w) => { const ct = Math.sin(tau); fn(K0 * Math.cos(tau), 0, K0 * ct, w * K0 * ct); });
      const s1 = Math.acosh(k1 / K0);
      sweep(0, Math.sqrt(s1), 1000, (x, w) => { const t = s1 - x * x, sh = Math.sinh(t); fn(K0 * Math.cosh(t), K0 * sh, 0, w * 2 * x * K0 * sh); });
      sweep(0, 1, 1000, (x, w) => { const l = k1 + x * x; fn(l, Math.sqrt(l * l - K0 * K0), 0, w * 2 * x); });
      sweep(k1 + 1, 50 / (za + zs), 2000, (l, w) => fn(l, Math.sqrt(l * l - K0 * K0), 0, w));
      return acc;
    };
    const err = (a, b) => { let d = 0, m = 0; for (let i = 0; i < a.length; i += 2) { d = Math.max(d, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1])); m = Math.max(m, Math.hypot(b[i], b[i + 1])); } return d / m; };
    const eX = err(SOMM.pointX(c, rho, za, zs), ref((l, ur, ui, w, acc) => SOMM.integX(c, l, ur, ui, w, rho, za, zs, acc), 12));
    const eS = err(SOMM.pointSS(c, rho, za + zs), ref((l, ur, ui, w, acc) => SOMM.integSS(c, l, ur, ui, w, rho, za + zs, acc), 8));
    // the air-to-air integrals (point) were only 1e-4 (eps 4) to 3e-3 (eps 2.5) accurate here until v1.16
    const eA = err(SOMM.fields(c, SOMM.point(c, rho, za + zs)), SOMM.fields(c, ref((l, ur, ui, w, acc) => SOMM.integrand(c, l, ur, ui, w, rho, za + zs, acc), 10)));
    assert.ok(eX < 1e-7 && eS < 1e-7 && eA < 1e-7, `eps ${er}: X ${eX}, SS ${eS}, air ${eA}`);
  }
});

test('the soil tables interpolate the direct integrals', () => {
  const c = SOMM.context(K0, 13, 60 * LAM * 0.005), m1 = Math.hypot(c.k1r, c.k1i), lamS = 2 * Math.PI / Math.sqrt((m1 + c.k1r) / 2);
  const Rmin = 0.02, Rmax = 8, nt = Math.max(12, Math.ceil(Math.sqrt(m1) * Rmax));
  const tS = SOMM.table(c, Rmin, Rmax, Math.PI / 2, { F: (r, Z) => SOMM.fieldsSS(c, SOMM.pointSS(c, r, Z)), lam: lamS, nt, q: 1.15, nl: 16 });
  // soil to air for wires down to 1.5 m and through the surface: every height-to-depth ratio close in
  const tX = SOMM.table3(c, 1e-3, Rmax, Math.PI / 2, 1.5, { lam: lamS, nt, q: 1.15, nl: 16 });
  const out = new Float64Array(10), rnd = rng(3);
  const err = (a, b, n) => { let d = 0, m = 0; for (let i = 0; i < n; i += 2) { d = Math.max(d, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1])); m = Math.max(m, Math.hypot(b[i], b[i + 1])); } return d / m; };
  let wS = 0, wX = 0;
  for (let i = 0; i < 60; i++) {
    const R = Rmin * Math.pow(Rmax / Rmin, rnd()), th = rnd() * Math.PI / 2, rho = R * Math.sin(th), Z = R * Math.cos(th);
    tS.evalF(rho, Z, out); wS = Math.max(wS, err(out, SOMM.fieldsSS(c, SOMM.pointSS(c, rho, Z)), 8));
    const sc = [0.01, 0.3, 5][i % 3], za = sc * rnd(), zs = Math.min(1.5, sc) * rnd(), rx = sc * rnd();
    tX.evalF(rx, za, zs, out); wX = Math.max(wX, err(out, SOMM.fieldsX(c, SOMM.pointX(c, rx, za, zs)), 10));
  }
  assert.ok(wS < 1e-2 && wX < 1e-2, `SS ${wS}, X ${wX}`);
});

test('soil equal to air: a buried dipole beside an elevated one is free space', () => {
  const wires = [dip(-5, 20, 21), dip(5, 20, 21, 0.001, 30)];
  const a = Zin({ ground: { type: 2, eps: 1, sigma: 0 }, wires }), b = Zin({ wires });
  assert.ok(relC(a, b) < 1e-9, String(relC(a, b)));
});

test('a deeply buried dipole tends to the same dipole in homogeneous soil (phase 1)', () => {
  for (const [soil, depths, tol] of [[{ eps: 13, sigma: 0.005 }, [0.5, 1, 2, 4], 1e-3], [{ eps: 30, sigma: 0.03 }, [1, 2], 2e-3]]) {
    const ref = Zin({ medium: soil, wires: [dip(0, 3, 0)] });
    const errs = depths.map(d => relC(Zin({ ground: Object.assign({ type: 2 }, soil), wires: [dip(-d, 3, 0)] }), ref));
    assert.ok(errs[errs.length - 1] < tol, JSON.stringify(errs));
    assert.ok(errs[0] > errs[errs.length - 1], JSON.stringify(errs));
  }
});

test('a short wire lowered through the surface: its coupling to a dipole above or below is continuous', () => {
  // horizontal currents just above and just below the surface give the same field, so the mutual impedance of a short
  // wire (whose current is triangular on either side) must approach the same value from both sides
  const z12 = (zA, zB) => {
    const r = MM.solve({ ground: { type: 2, eps: 13, sigma: 0.005 }, wires: [dip(zA, 10, 11), dip(zB, 0.6, 5, 0.001, 1)], sources: [{ pos: 'w1c' }, { pos: 'w2c', mag: 0 }] }, F, { zmatrix: true });
    return { z12: [r.zmat.zr[1], r.zmat.zi[1]], z21: [r.zmat.zr[2], r.zmat.zi[2]] };
  };
  const hs = [0.3, 0.1, 0.03, 0.01];
  const above = hs.map(h => relC(z12(2, h).z12, z12(2, -h).z12));
  for (let i = 1; i < hs.length; i++) assert.ok(above[i] < above[i - 1], JSON.stringify(above));
  assert.ok(above[3] < 0.06, JSON.stringify(above));
  const below = hs.map(h => relC(z12(-1, h).z12, z12(-1, -h).z12));
  assert.ok(below[0] > 0.2 && below[2] < 0.04 && below[3] < 0.04, JSON.stringify(below));
  // reciprocity: Z12 = Z21 within the method's own level for this pair of wires (2.6 % in free space)
  for (const [zA, zB] of [[2, -0.3], [-1, 0.3], [-1, -0.3]]) { const r = z12(zA, zB); assert.ok(relC(r.z21, r.z12) < 0.04, `${zA} ${zB}: ${relC(r.z21, r.z12)}`); }
});

test('buried wires are passive, segmented on the soil wavelength, and insulated with the soil outside the sheath', () => {
  const g = { type: 2, eps: 13, sigma: 0.005 };
  for (const m of [{ wires: [dip(-0.3, 20, 41)] }, { wires: [dip(5, 20, 21), dip(-0.3, 20, 41)] }, { wires: [dip(-0.3, 10, 0)], ins: { t: 1, er: 2.3, tand: 0.0005 } }]) {
    const r = MM.solve(Object.assign({ ground: g, sources: [{ pos: 'w1c' }] }, m), F);
    assert.ok(r.sources[0].R > 0 && r.Pin > r.loss.ins);
  }
  const nAir = MM.solve({ ground: g, wires: [dip(1, 10, 0)], sources: [{ pos: 'w1c' }] }, F).mesh.segs.length;
  const nSoil = MM.solve({ ground: g, wires: [dip(-1, 10, 0)], sources: [{ pos: 'w1c' }] }, F).mesh.segs.length;
  assert.ok(nSoil >= 3 * nAir, `${nAir} in air, ${nSoil} in soil`);
  // deep in the soil the insulated wire tends to the insulated wire in homogeneous soil (charge form with eps_c outside)
  const ins = { t: 1, er: 2.3, tand: 0.0005 };
  const ref = Zin({ medium: { eps: 13, sigma: 0.005 }, wires: [dip(0, 10, 0)], ins }), deep = Zin({ ground: g, wires: [dip(-6, 10, 0)], ins });
  assert.ok(relC(deep, ref) < 0.01, String(relC(deep, ref)));
  // a buried insulated wire always uses the charge form (the series form does not hold in soil)
  const a = Zin({ ground: g, wires: [dip(-0.3, 10, 0)], ins }), b = Zin({ ground: g, wires: [dip(-0.3, 10, 0)], ins: Object.assign({ mode: 'series' }, ins) });
  assert.deepEqual(a, b);
});

test('buried wires: what is refused, and why', () => {
  const buried = dip(-0.5, 10, 11);
  const solve = m => MM.solve(Object.assign({ sources: [{ pos: 'w1c' }] }, m), F);
  for (const nf of ['mininec', 'complex', 'somm-pec-test']) assert.throws(() => solve({ ground: { type: 2, nf }, wires: [buried] }), /only over real ground with the Sommerfeld model/);
  assert.throws(() => solve({ ground: { type: 1 }, wires: [buried] }), /Wire 1.*below ground.*unsupported/i);
  assert.throws(() => solve({ ground: { type: 2 }, wires: [buried, { x1: 0, y1: 0, z1: 0, x2: 0, y2: 0, z2: 5, r: 0.005, seg: 5 }] }), /Wire 2 ends on the ground surface from above while the model has wires in the soil/);
  // since phase 3 a wire through the surface is solved (here fed at the crossing itself)
  assert.ok(Number.isFinite(solve({ ground: { type: 2 }, wires: [{ x1: 0, y1: 0, z1: -1, x2: 0, y2: 0, z2: 1, r: 0.001, seg: 6 }] }).sources[0].R));
  // since phase 4 a buried wire has a far field too
  assert.ok(Number.isFinite(MM.analyze({ ground: { type: 2 }, wires: [buried], sources: [{ pos: 'w1c' }] }, F).gain));
  // a height offset that lifts a wire out of the soil makes it an ordinary wire again
  assert.ok(Number.isFinite(solve({ ground: { type: 2, height: 1 }, wires: [buried] }).sources[0].R));
});
