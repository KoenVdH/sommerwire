// Phase 1 of buried wires (plans/buried-radials.md): wires in a homogeneous lossy medium filling all space
// (model.medium = { eps, sigma }, engine only). Checked against exact limits, an exact scaling law, an independent
// Hallen solver written here, and the exact mode of an insulated wire in a lossy medium.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

/* ---- independent reference: Hallen's equation for a centre-fed straight dipole in a homogeneous medium ----
   Piecewise-linear current (zero at the ends), point matching at the nodes, reduced kernel e^{-jkR}/R with
   R = sqrt(dz^2 + a^2), e^{jwt}:  int I(z') K dz' = -j (4 pi / eta) [C cos kz + (V/2) sin k|z|]. */
const GX = [-0.9602898564975363, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498, 0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363];
const GW = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.3626837833783620, 0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
const cexp = z => { const e = Math.exp(z[0]); return [e * Math.cos(z[1]), e * Math.sin(z[1])]; };
const ccos = z => { const a = cexp([-z[1], z[0]]), b = cexp([z[1], -z[0]]); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
const csin = z => { const a = cexp([-z[1], z[0]]), b = cexp([z[1], -z[0]]); return [(a[1] - b[1]) / 2, -(a[0] - b[0]) / 2]; };
function csolve(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.hypot(...A[r][c]) > Math.hypot(...A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = cdiv(A[r][c], A[c][c]);
      for (let k = c; k < n; k++) { const t = cmul(f, A[c][k]); A[r][k] = [A[r][k][0] - t[0], A[r][k][1] - t[1]]; }
      const t = cmul(f, b[c]); b[r] = [b[r][0] - t[0], b[r][1] - t[1]];
    }
  }
  const x = new Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]; for (let k = r + 1; k < n; k++) { const t = cmul(A[r][k], x[k]); s = [s[0] - t[0], s[1] - t[1]]; }
    x[r] = cdiv(s, A[r][r]);
  }
  return x;
}
// integral over [p, q] of w(z') K(z - z') dz', w linear from wp at p to wq at q; graded toward z
function piece(p, q, wp, wq, z, a, k) {
  const brk = [p, q];
  if (z > p && z < q) brk.push(z);
  // geometric points around z: z +- a/2 * 2^n
  for (let d = a / 2; d < q - p; d *= 2) { for (const t of [z - d, z + d]) if (t > p && t < q) brk.push(t); }
  // also grade toward z when z lies outside [p, q] but close
  const near = z <= p ? p : z >= q ? q : null;
  if (near !== null) for (let d = a / 2; d < q - p; d *= 2) { const t = near === p ? p + d : q - d; if (t > p && t < q) brk.push(t); }
  brk.sort((x, y) => x - y);
  let sr = 0, si = 0;
  for (let s = 0; s + 1 < brk.length; s++) {
    const u0 = brk[s], u1 = brk[s + 1], h = (u1 - u0) / 2, m = (u0 + u1) / 2; if (h <= 0) continue;
    for (let g = 0; g < 8; g++) {
      const zp = m + h * GX[g], R = Math.sqrt((z - zp) ** 2 + a * a), w = wp + (wq - wp) * (zp - p) / (q - p);
      const e = cexp([k[1] * R, -k[0] * R]);           // e^{-jkR}, k = kr + j ki
      sr += GW[g] * h * w * e[0] / R; si += GW[g] * h * w * e[1] / R;
    }
  }
  return [sr, si];
}
function hallen(len, a, f, epsR = 1, sigma = 0, M = 60) {
  const lam = 299.792458 / f, k0 = 2 * Math.PI / lam, ec = [epsR, -60 * lam * sigma];
  const mag = Math.hypot(...ec); let nr = Math.sqrt((mag + ec[0]) / 2), ni = Math.sqrt(Math.max(0, (mag - ec[0]) / 2)); if (ec[1] < 0) ni = -ni;
  const k = [k0 * nr, k0 * ni], eta = cdiv([376.730313668, 0], [nr, ni]);
  const h = len / 2, dz = h / M, zn = i => i * dz;
  const n = M + 1, A = [], b = [];
  const c4 = cdiv([0, 4 * Math.PI], eta);                // j 4 pi / eta
  for (let j = 0; j <= M; j++) {
    const z = zn(j), row = [];
    for (let i = 0; i < M; i++) {
      // hat at +-z_i (centre hat i = 0 spans -dz..dz)
      let s = [0, 0];
      const add = v => { s = [s[0] + v[0], s[1] + v[1]]; };
      if (i === 0) { add(piece(-dz, 0, 0, 1, z, a, k)); add(piece(0, dz, 1, 0, z, a, k)); }
      else for (const sg of [1, -1]) {
        const c = sg * zn(i);
        add(piece(c - dz, c, 0, 1, z, a, k)); add(piece(c, c + dz, 1, 0, z, a, k));
      }
      row.push(s);
    }
    row.push(cmul(c4, ccos([k[0] * z, k[1] * z])));
    A.push(row);
    const rs = cmul(c4, csin([k[0] * z, k[1] * z])); b.push([-rs[0] / 2, -rs[1] / 2]);   // V = 1
  }
  const x = csolve(A, b);
  const Z = cdiv([1, 0], x[0]);
  return { R: Z[0], X: Z[1] };
}

/* ---- exact mode of a thin insulated wire in a medium (small-argument Bessel functions, |h b| << 1) ----
   kL^2 = k0^2 (ln(b/a) + G) / (ln(b/a)/eps_ins + G/eps_out),  G = ln(2/(h2 b)) - gammaE - j pi/2,  h2 = sqrt(k_out^2 - kL^2) */
const Cx = { add: (a, b) => [a[0] + b[0], a[1] + b[1]], sub: (a, b) => [a[0] - b[0], a[1] - b[1]], mul: cmul, div: cdiv,
  sqrt: a => { const m = Math.hypot(...a); const r = Math.sqrt((m + a[0]) / 2); let i = Math.sqrt(Math.max(0, (m - a[0]) / 2)); if (a[1] < 0) i = -i; return [r, i]; },
  log: a => [Math.log(Math.hypot(...a)), Math.atan2(a[1], a[0])] };
function modeK(f, a, b, epsIns, epsOut) {
  const k0 = 2 * Math.PI * f / 299.792458, kout2 = Cx.mul([k0 * k0, 0], epsOut), l = Math.log(b / a);
  let kL2 = Cx.mul(kout2, [1.05, 0.02]);
  for (let it = 0; it < 400; it++) {
    let h2 = Cx.sqrt(Cx.sub(kout2, kL2)); if (h2[1] > 0) h2 = [-h2[0], -h2[1]];
    const G = Cx.sub(Cx.log(Cx.div([2, 0], Cx.mul(h2, [b, 0]))), [0.5772156649, Math.PI / 2]);
    const nk = Cx.mul([k0 * k0, 0], Cx.div(Cx.add([l, 0], G), Cx.add(Cx.div([l, 0], [epsIns, 0]), Cx.div(G, epsOut))));
    kL2 = [0.5 * (kL2[0] + nk[0]), 0.5 * (kL2[1] + nk[1])];
  }
  const k = Cx.sqrt(kL2); return [Math.abs(k[0]) / k0, -Math.abs(k[1]) / k0];
}
// the propagation constant of the MoM current in the middle of a dipole arm: I(z-d) + I(z+d) = 2 cos(kL d) I(z)
function momK(f, L, a, medium, ins, n = 200) {
  const r = MM.solve(dipole(L, a, n, medium, ins), f), k0 = 2 * Math.PI * f / 299.792458, s = 3, d = L / n;
  const I = r.segCur.map(c => [c.re, c.im]), i = Math.round(n * 0.8);
  const w = Cx.div(Cx.add(I[i - s], I[i + s]), Cx.mul([2, 0], I[i]));
  const sq = Cx.sqrt(Cx.sub([1, 0], Cx.mul(w, w))), lg = Cx.log(Cx.add(w, [-sq[1], sq[0]]));   // acos w = -j ln(w + j sqrt(1 - w^2))
  return [Math.abs(lg[1]) / (s * d) / k0, -Math.abs(lg[0]) / (s * d) / k0];
}

function dipole(L, a, seg, medium, ins) {
  const m = { wires: [{ x1: 0, y1: 0, z1: -L / 2, x2: 0, y2: 0, z2: L / 2, r: a, seg }], sources: [{ pos: 'w1c', mag: 1, phase: 0 }], loads: [], material: 0, ground: { type: 0 } };
  if (medium) m.medium = medium;
  if (ins) m.ins = Object.assign({ wires: [0] }, ins);
  return m;
}
const Z = (m, f) => MM.solve(m, f).sources[0];
const soil = { eps: 13, sigma: 0.005 }, epsSoil = f => [13, -60 * 299.792458 / f * 0.005];

test('a medium of vacuum is free space, to the last digit', () => {
  const a = Z(dipole(10, 0.001, 41), 14.15), b = Z(dipole(10, 0.001, 41, { eps: 1, sigma: 0 }), 14.15);
  assert.equal(a.R, b.R); assert.equal(a.X, b.X);
});

test('in a lossless dielectric, a dipole scaled by 1/sqrt(eps) has 1/sqrt(eps) of the free-space impedance', () => {
  const free = Z(dipole(10, 0.001, 41), 14.15);
  for (const e of [4, 9]) {
    const s = Math.sqrt(e), m = Z(dipole(10 / s, 0.001 / s, 41, { eps: e, sigma: 0 }), 14.15);
    // exact for eps 4 (scaling by 1/2 is exact in floating point); for eps 9 a few pairs sit exactly on the distance
    // where psi() changes its quadrature, and rounding picks the other side there
    const tol = e === 4 ? 1e-12 : 1e-5;
    assert.ok(Math.abs(m.R * s - free.R) < tol * free.R && Math.abs(m.X * s - free.X) < tol * Math.abs(free.X), e + ': ' + m.R * s + ' ' + m.X * s);
  }
  // with insulation: the same holds when the insulation keeps its ratio to the medium (charge form in both)
  const ins = Z(dipole(10, 0.001, 41, null, { t: 1, er: 2.3, mode: 'charge' }), 14.15);
  const m = Z(dipole(5, 0.0005, 41, { eps: 4, sigma: 0 }, { t: 0.5, er: 9.2 }), 14.15);
  assert.ok(Math.abs(2 * m.R - ins.R) < 1e-9 * ins.R && Math.abs(2 * m.X - ins.X) < 1e-9 * Math.abs(ins.X));
});

test('dipoles in lossy media agree with an independent Hallen solution', () => {
  for (const [L, a, f, eps, sigma] of [[10, 0.001, 14.15, 1, 0], [5, 0.001, 7.1, 13, 0.005], [4, 0.002, 3.6, 20, 0.02], [2, 0.001, 7.1, 13, 0.005]]) {
    const h = hallen(L, a, f, eps, sigma, 80), m = Z(dipole(L, a, 201, eps === 1 ? null : { eps, sigma }), f);
    const err = Math.hypot(m.R - h.R, m.X - h.X) / Math.hypot(h.R, h.X);
    assert.ok(err < 0.012, `${L} m in ${eps}/${sigma}: engine ${m.R.toFixed(2)} ${m.X.toFixed(2)}, Hallen ${h.R.toFixed(2)} ${h.X.toFixed(2)}`);
  }
});

test('automatic segmentation follows the shorter wavelength of the medium', () => {
  const m = dipole(5, 0.001, -1, soil), r = MM.solve(m, 7.1), fine = Z(dipole(5, 0.001, 201, soil), 7.1), s = r.sources[0];
  assert.ok(r.N > 20, 'unknowns ' + r.N);
  assert.ok(Math.hypot(s.R - fine.R, s.X - fine.X) / Math.hypot(fine.R, fine.X) < 0.02);
});

test('the current on an insulated wire in soil travels as the exact mode of that wire', () => {
  for (const [t, er] of [[1, 2.3], [0.5, 3.5]]) {
    const th = modeK(7.1, 0.001, 0.001 + t / 1000, er, epsSoil(7.1)), mo = momK(7.1, 24, 0.001, soil, { t, er });
    assert.ok(Math.abs(mo[0] / th[0] - 1) < 0.003, `${t} mm: phase ${mo[0]} vs ${th[0]}`);
    assert.ok(Math.abs(mo[1] / th[1] - 1) < 0.03, `${t} mm: attenuation ${mo[1]} vs ${th[1]}`);
  }
  // a bare wire: close to the wavenumber of the soil itself
  const b = momK(7.1, 16, 0.001, soil), ks = modeK(7.1, 0.001, 0.0010001, 13, epsSoil(7.1));
  assert.ok(Math.abs(b[0] / ks[0] - 1) < 0.003, 'bare ' + b[0] + ' vs ' + ks[0]);
});

test('insulation in soil: the antenna stays passive and the sheath loss is a small, positive share', () => {
  for (const L of [2, 4, 6]) {
    const r = MM.solve(dipole(L, 0.001, -1, soil, { t: 1, er: 2.3, tand: 0.0005 }), 7.1), s = r.sources[0];
    assert.ok(s.R > 0 && r.loss.ins > 0 && r.loss.ins < 0.01 * r.Pin, L + ' m: R ' + s.R + ', sheath ' + r.loss.ins / r.Pin);
  }
  // in air the charge form (the default) gives about the series form's sheath loss
  const ser = MM.solve(dipole(10, 0.001, -1, null, { t: 1, er: 3.5, tand: 0.01, mode: 'series' }), 14.15), chg = MM.solve(dipole(10, 0.001, -1, null, { t: 1, er: 3.5, tand: 0.01 }), 14.15);
  const a = ser.loss.ins / ser.Pin, b = chg.loss.ins / chg.Pin;
  assert.ok(Math.abs(b / a - 1) < 0.2, a + ' vs ' + b);
});

test('a medium is refused with a ground or for the far field', () => {
  const up = dipole(5, 0.001, -1, soil); up.wires[0].z1 += 5; up.wires[0].z2 += 5; up.ground = { type: 1 };
  assert.throws(() => MM.solve(up, 7.1), /free space/);
  assert.throws(() => MM.analyze(dipole(5, 0.001, -1, soil), 7.1), /no far field/);
});
