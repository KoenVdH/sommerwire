/* Sommerwire — Copyright (c) 2026 ON9PK Koen Van den Heuvel and contributors. MIT License (see LICENSE). */
/* Sommerwire engine — thin-wire method-of-moments solver in the MININEC style.
 * Pulse current expansion centred on nodes, constant charge per segment,
 * reduced thin-wire kernel, point matching at nodes, image theory for ground.
 * Written from the published method; not derived from MMANA-GAL source.
 */

/* Sommerfeld half-space ground, NEC-2 style.
 * Source: current element (unit I dl) at height zs in air above a homogeneous ground (eps_c = er - j ei).
 * Reflected field = Gamma x (perfect-mirror image field)  +  remainder,  Gamma = (eps_c - 1) / (eps_c + 1).
 * The remainder comes from Sommerfeld integrals (Hertz potentials, e^{jwt}, u_i = sqrt(lambda^2 - k_i^2)):
 *   VED:  Pi_z^r = int Rv e^{-u0 Z} J0 lam/u0          Rv = (k1^2 u0 - k0^2 u1) / (k1^2 u0 + k0^2 u1)
 *   HED:  Pi_x^r = int Rh e^{-u0 Z} J0 lam/u0          Rh = (u0 - u1) / (u0 + u1)
 *         Pi_z^r = d/dx int P e^{-u0 Z} J0 lam          P  = 2 (u0 - u1) / (k1^2 u0 + k0^2 u1)
 * E = k0^2 Pi + grad div Pi, times I dl / (4 pi j w eps0). With Gamma subtracted (Rv -> Rv - Gamma,
 * Rh -> Rh + Gamma) the remainder is only weakly singular (~1/R' at the image point), so R' e^{jkR'} x remainder
 * is smooth and is tabulated on a grid in (R', theta) around the image point.
 * Field of a source with direction s, seen at offset (rho_vec, Z = z + zs), rho_hat horizontal unit, phi_hat = z x rho_hat:
 *   E = sz (A1 z + A2 rho) + (s.rho)(Hr rho - A2 z) + (s.phi) Hf phi
 *   A1 = int (Rv-G) e J0 lam^3/u0,  A2 = int (Rv-G) e J1 lam^2,
 *   Hr = k0^2 I3 - I4 + I5,  Hf = k0^2 I3 - I5,  I3 = int (Rh+G)/u0 e J0 lam,
 *   I4 = int g e J0 lam^3,  I5 = int g e (J1/rho) lam^2,  g = (Rh+G)/u0 - u0 P.            */
(function (root) {
  // Bessel J0, J1 of real argument (rational approximations, about 1e-8)
  function bj0(x) {
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      return (57568490574.0 + y * (-13362590354.0 + y * (651619640.7 + y * (-11214424.18 + y * (77392.33017 + y * (-184.9052456)))))) /
        (57568490411.0 + y * (1029532985.0 + y * (9494680.718 + y * (59272.64853 + y * (267.8532712 + y)))));
    }
    const z = 8 / ax, y = z * z, xx = ax - 0.785398164;
    const p1 = 1 + y * (-0.1098628627e-2 + y * (0.2734510407e-4 + y * (-0.2073370639e-5 + y * 0.2093887211e-6)));
    const p2 = -0.1562499995e-1 + y * (0.1430488765e-3 + y * (-0.6911147651e-5 + y * (0.7621095161e-6 - y * 0.934935152e-7)));
    return Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * p1 - z * Math.sin(xx) * p2);
  }
  function bj1(x) {
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      return x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.48260 + y * (-30.16036606)))))) /
        (144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y)))));
    }
    const z = 8 / ax, y = z * z, xx = ax - 2.356194491;
    const p1 = 1 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * (-0.240337019e-6))));
    const p2 = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
    const a = Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * p1 - z * Math.sin(xx) * p2);
    return x < 0 ? -a : a;
  }
  const GLc = {};
  function gauss(n) {
    if (GLc[n]) return GLc[n];
    const x = new Float64Array(n), w = new Float64Array(n);
    for (let i = 0; i < (n + 1) >> 1; i++) {
      let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), pp = 1;
      for (let it = 0; it < 100; it++) {
        let p1 = 1, p2 = 0;
        for (let j = 0; j < n; j++) { const p3 = p2; p2 = p1; p1 = ((2 * j + 1) * z * p2 - j * p3) / (j + 1); }
        pp = n * (z * p1 - p2) / (z * z - 1);
        const z1 = z; z = z1 - p1 / pp; if (Math.abs(z - z1) < 1e-15) break;
      }
      x[i] = -z; x[n - 1 - i] = z; w[i] = w[n - 1 - i] = 2 / ((1 - z * z) * pp * pp);
    }
    return (GLc[n] = { x, w });
  }
  function csqrt(a, b) {            // principal root, Re >= 0
    const m = Math.hypot(a, b);
    const r = Math.sqrt((m + a) / 2); let i = Math.sqrt(Math.max(0, (m - a) / 2)); if (b < 0) i = -i;
    return [r, i];
  }

  // ground context: k0 (rad/m), eps_c = er - j ei.   mode 'pec': full mirror-image integrals (for tests)
  function context(k0, er, ei, mode) {
    const k1r = k0 * k0 * er, k1i = -k0 * k0 * ei;
    const dr = er + 1, di = -ei, nr = er - 1, ni = -ei, dd = dr * dr + di * di;
    const G = mode === 'pec' ? [0, 0] : [(nr * dr + ni * di) / dd, (ni * dr - nr * di) / dd];
    const k1 = csqrt(k1r, k1i);
    const fine = 0.05 / Math.sqrt(Math.hypot(er, ei));
    const km1r = k0 * k0 * (er - 1), km1i = -k0 * k0 * ei;            // k0^2 (eps_c - 1) = k1^2 - k0^2
    const ed = er * er + ei * ei, td = dr * dr + di * di;
    return { k0, k1r, k1i, k1re: Math.abs(k1[0]), k1im: Math.abs(k1[1]), G, pec: mode === 'pec', fine, er, eim: -ei, ep1r: er + 1, ep1i: -ei, km1r, km1i,
      ier: er / ed, iei: ei / ed, taur: 2 * dr / td, taui: -2 * di / td };   // 1/eps_c and tau = 2/(eps_c + 1)
  }

  // integrand at real lam with given u0, weight w (includes dlam/dt); adds 5 complex values to acc.
  // Written without cancellation, using delta = u0 - u1 = k0^2 (eps_c - 1) / (u0 + u1) and W = eps_c u0 + u1:
  //   Rv - G = 2 eps_c delta / ((eps_c + 1) W),   Rh + G = delta / (u0 + u1) + G,
  //   g = (Rh + G)/u0 - u0 P = 2 delta / ((eps_c + 1) u0 W).
  function integrand(c, lam, u0r, u0i, w, rho, Z, acc) {
    const ud = u0r * u0r + u0i * u0i, iur = u0r / ud, iui = -u0i / ud;            // 1/u0
    let dvr, dvi, dhr, dhi, gr, gi;
    if (c.pec) { dvr = 1; dvi = 0; dhr = -1; dhi = 0; gr = -iur; gi = -iui; }
    else {
      const [u1r, u1i] = csqrt(lam * lam - c.k1r, -c.k1i);
      const sr = u0r + u1r, si = u0i + u1i, sd = sr * sr + si * si, isr = sr / sd, isi = -si / sd;   // 1/s
      const dr = c.km1r * isr - c.km1i * isi, di = c.km1r * isi + c.km1i * isr;                  // delta
      const Wr = c.er * u0r - c.eim * u0i + u1r, Wi = c.er * u0i + c.eim * u0r + u1i;           // W
      // q = 2 delta / ((eps_c + 1) W)
      const pr = c.ep1r * Wr - c.ep1i * Wi, pi = c.ep1r * Wi + c.ep1i * Wr, pd = pr * pr + pi * pi;
      const qr = 2 * (dr * pr + di * pi) / pd, qi = 2 * (di * pr - dr * pi) / pd;
      dvr = c.er * qr - c.eim * qi; dvi = c.er * qi + c.eim * qr;                                // eps_c q
      dhr = dr * isr - di * isi + c.G[0]; dhi = dr * isi + di * isr + c.G[1];
      gr = qr * iur - qi * iui; gi = qr * iui + qi * iur;                                        // q / u0
    }
    const ea = Math.exp(-u0r * Z), er = ea * Math.cos(u0i * Z) * w, ei = -ea * Math.sin(u0i * Z) * w;   // w e^{-u0 Z}
    const x = lam * rho, J0 = bj0(x), J1 = bj1(x), J1r = rho > 1e-12 ? J1 / rho : lam / 2;
    const l2 = lam * lam, l3 = l2 * lam;
    const hr = dhr * iur - dhi * iui, hi = dhr * iui + dhi * iur;     // dh/u0
    const vr = dvr * iur - dvi * iui, vi = dvr * iui + dvi * iur;     // dv/u0
    let f, fr, fi;
    fr = vr * er - vi * ei; fi = vr * ei + vi * er; f = J0 * l3; acc[0] += fr * f; acc[1] += fi * f;          // I1
    fr = dvr * er - dvi * ei; fi = dvr * ei + dvi * er; f = J1 * l2; acc[2] += fr * f; acc[3] += fi * f;      // I2
    fr = hr * er - hi * ei; fi = hr * ei + hi * er; f = J0 * lam; acc[4] += fr * f; acc[5] += fi * f;         // I3
    fr = gr * er - gi * ei; fi = gr * ei + gi * er; f = J0 * l3; acc[6] += fr * f; acc[7] += fi * f;          // I4
    f = J1r * l2; acc[8] += fr * f; acc[9] += fi * f;                                                       // I5
  }

  // Wynn epsilon extrapolation of a real sequence (returns best estimate)
  function wynn(s) {
    const n = s.length; if (n < 3) return s[n - 1];
    let e0 = new Float64Array(n + 1), e1 = Float64Array.from(s);
    let best = s[n - 1];
    for (let k = 1; k < n; k++) {
      const e2 = new Float64Array(n - k);
      for (let i = 0; i < n - k; i++) {
        const d = e1[i + 1] - e1[i];
        if (Math.abs(d) <= 1e-15 * Math.abs(e1[i + 1]) + 1e-300) return (k - 1) % 2 === 0 ? e1[i + 1] : best;   // converged column
        e2[i] = e0[i + 1] + 1 / d;
      }
      if (k % 2 === 0) best = e2[n - k - 1];
      e0 = e1; e1 = e2;
    }
    return best;
  }

  // the five integrals at (rho, Z); returns Float64Array(10). Integrated by pointG, which resolves the square root
  // at lam = Re k1 (lossless or nearly lossless soil) and the spectrum up to 12 |k1| before the extrapolated tail;
  // its own quadrature (until v1.16) was only 1e-4 to 3e-3 accurate over lossless soil and close to a lossy one.
  function point(c, rho, Z) {
    return pointG(c, rho, Z, (l, ur, ui, w, acc) => integrand(c, l, ur, ui, w, rho, Z, acc), 10);
  }

  // field quantities [A1, A2, Hr, Hf] as 8 reals from the five integrals
  function fields(c, I) {
    const k0s = c.k0 * c.k0;
    return [I[0], I[1], I[2], I[3],
      k0s * I[4] - I[6] + I[8], k0s * I[5] - I[7] + I[9],
      k0s * I[4] - I[8], k0s * I[5] - I[9]];
  }

  /* Interpolation table of the remainder fields around the image point.
   * T(R', theta) = R' e^{j k0 R'} F(rho = R' sin theta, Z = R' cos theta), F = [A1, A2, Hr, Hf] (complex).
   * The R' grid is uniform in xi = ln R' + R'/Rc: geometric (ratio q) close to the image, steps of lambda/nl far
   * away. Theta is uniform. Both directions use 4-point Lagrange interpolation with closed-form weights. */
  function table(c, Rmin, Rmax, thMax, opt) {
    opt = opt || {};
    const dx = Math.log(opt.q || 1.12), Rc = (opt.lam || 2 * Math.PI / c.k0) / (opt.nl || 24) / dx, nt = Math.max(3, opt.nt || 18);
    const xiOf = R => Math.log(R) + R / Rc;
    const x0 = xiOf(Rmin * 0.999) - dx, nr = Math.max(4, Math.ceil((xiOf(Rmax * 1.001) - x0) / dx) + 2);
    const th = Math.min(Math.PI / 2, thMax * 1.0001), dth = th / nt;
    const T = new Float64Array(nr * (nt + 1) * 8);
    let R = Rmin;
    for (let i = 0; i < nr; i++) {
      const xi = x0 + i * dx;
      for (let it = 0; it < 50; it++) { const d = (Math.log(R) + R / Rc - xi) / (1 / R + 1 / Rc); R -= d; if (R <= 0) R = 1e-12; if (Math.abs(d) < 1e-14 * R) break; }
      for (let j = 0; j <= nt; j++) {
        const t = j * dth, F = opt.F ? opt.F(R * Math.sin(t), R * Math.cos(t)) : fields(c, point(c, R * Math.sin(t), R * Math.cos(t)));
        const cr = R * Math.cos(c.k0 * R), ci = R * Math.sin(c.k0 * R), o = (i * (nt + 1) + j) * 8;
        for (let m = 0; m < 4; m++) { T[o + 2 * m] = F[2 * m] * cr - F[2 * m + 1] * ci; T[o + 2 * m + 1] = F[2 * m] * ci + F[2 * m + 1] * cr; }
      }
    }
    const k0 = c.k0, NT = nt + 1;
    const w4 = (u, w) => { w[0] = -u * (u - 1) * (u - 2) / 6; w[1] = (u + 1) * (u - 1) * (u - 2) / 2; w[2] = -(u + 1) * u * (u - 2) / 2; w[3] = (u + 1) * u * (u - 1) / 6; };
    const wR = new Float64Array(4), wT = new Float64Array(4);
    function evalF(rho, Z, out) {
      const R = Math.sqrt(rho * rho + Z * Z), t = Math.atan2(rho, Z);
      const fx = (Math.log(R) + R / Rc - x0) / dx; let i0 = Math.floor(fx) - 1; if (i0 < 0) i0 = 0; else if (i0 > nr - 4) i0 = nr - 4;
      const ft = t / dth; let j0 = Math.floor(ft) - 1; if (j0 < 0) j0 = 0; else if (j0 > nt - 3) j0 = nt - 3;
      w4(fx - i0 - 1, wR); w4(ft - j0 - 1, wT);
      let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0;
      for (let a = 0; a < 4; a++) {
        let o = ((i0 + a) * NT + j0) * 8;
        for (let b = 0; b < 4; b++, o += 8) {
          const w = wR[a] * wT[b];
          a0 += w * T[o]; a1 += w * T[o + 1]; a2 += w * T[o + 2]; a3 += w * T[o + 3];
          a4 += w * T[o + 4]; a5 += w * T[o + 5]; a6 += w * T[o + 6]; a7 += w * T[o + 7];
        }
      }
      const cr = Math.cos(k0 * R) / R, ci = -Math.sin(k0 * R) / R;     // e^{-jk0R'}/R'
      out[0] = a0 * cr - a1 * ci; out[1] = a0 * ci + a1 * cr; out[2] = a2 * cr - a3 * ci; out[3] = a2 * ci + a3 * cr;
      out[4] = a4 * cr - a5 * ci; out[5] = a4 * ci + a5 * cr; out[6] = a6 * cr - a7 * ci; out[7] = a6 * ci + a7 * cr;
      return out;
    }
    return { evalF, points: nr * NT, nr, nt };
  }

  /* Buried wires (plans/buried-radials.md, phase 2). Normalisation as above: fields of a unit current element, times
   * I dl / (4 pi j w eps0), with E = (k^2 Pi + grad div Pi) / eps of the observer's medium folded into the integrals.
   * Shorthand: delta = u0 - u1, W = eps_c u0 + u1, q = 2 delta / ((eps_c + 1) W), tau = 2 / (eps_c + 1).
   *
   * Soil to soil (source and observer both below, Z = |z| + |z'|). The static part is the perfect-mirror image scaled
   * by -Gamma (charge image +Gamma q, as a Kelvin image in the denser medium), with k1 and the charge over eps_c. The
   * remainder has the same shape as in air, E = sz (A1 z + A2 rho) + (s.rho)(Hr rho - A2 z) + (s.phi) Hf phi, with
   *   A1 = S1,  A2 = S2,  Hr = k1^2 S3 - eps_c S1 + eps_c S5,  Hf = k1^2 S3 - eps_c S5,
   *   S1 = int -q/u1 e J0 lam^3,  S2 = int q e J1 lam^2,  S3 = int -(Rh + Gamma)/(eps_c u1) e J0 lam,
   *   S5 = int -q/u1 e (J1/rho) lam^2,  e = e^{-u1 Z}.
   *
   * Soil to air (source at depth zs > 0, observer at height za > 0; air to soil follows by reciprocity). The static
   * part is the source seen through the surface at its true position: kernel with k1, current factor 1, charge
   * factor tau and no 1/eps_c (the potential of a charge in the soil seen from the air). With e = e^{-u0 za - u1 zs}
   * and es = e^{-u1 (za + zs)} (the static part's own spectrum):
   *   E = sz (X1 z + X2 rho) + (s.rho)(Hr rho - X6 z) + (s.phi) Hf phi,  Hr = k0^2 X3 - X4 + X5,  Hf = k0^2 X3 - X5,
   *   X1 = int J0 [2 lam^3/W e - lam (k0^2/u1 + tau u1) es],   X2 = int J1 lam^2 [2 u0/W e - tau es],
   *   X3 = int J0 lam [2/(u0 + u1) e - es/u1],   X4 = int J0 lam^3 [2/W e - tau/u1 es],
   *   X5 = int (J1/rho) lam^2 [2/W e - tau/u1 es],  X6 = int J1 lam^2 [tau es - 2 u1/W e].
   * All vanish for eps_c = 1. */
  // principal square root without cancellation: for large lam, u1 = sqrt(lam^2 - k1^2) has an imaginary part far below
  // the rounding of lam^2, which the cross integrands multiply by lam
  function csqrtS(a, b) {
    const m = Math.hypot(a, b);
    if (a >= 0) { const r = Math.sqrt((m + a) / 2); return r > 0 ? [r, b / (2 * r)] : [0, 0]; }
    let i = Math.sqrt((m - a) / 2); if (b < 0) i = -i;
    return [b / (2 * i), i];
  }
  function soilParts(c, lam, u0r, u0i) {
    const [u1r, u1i] = csqrtS(lam * lam - c.k1r, -c.k1i);
    const sr = u0r + u1r, si = u0i + u1i, sd = sr * sr + si * si, isr = sr / sd, isi = -si / sd;     // 1/(u0 + u1)
    const dr = c.km1r * isr - c.km1i * isi, di = c.km1r * isi + c.km1i * isr;                    // delta
    const Wr = c.er * u0r - c.eim * u0i + u1r, Wi = c.er * u0i + c.eim * u0r + u1i, wd = Wr * Wr + Wi * Wi;
    const ud = u1r * u1r + u1i * u1i;
    return { u1r, u1i, isr, isi, dr, di, iWr: Wr / wd, iWi: -Wi / wd, iur: u1r / ud, iui: -u1i / ud };
  }
  function integSS(c, lam, u0r, u0i, w, rho, Z, acc) {
    const p = soilParts(c, lam, u0r, u0i);
    // q = 2 delta / ((eps_c + 1) W) = tau delta / W
    const tdr = c.taur * p.dr - c.taui * p.di, tdi = c.taur * p.di + c.taui * p.dr;
    const qr = tdr * p.iWr - tdi * p.iWi, qi = tdr * p.iWi + tdi * p.iWr;
    const q1r = -(qr * p.iur - qi * p.iui), q1i = -(qr * p.iui + qi * p.iur);                     // -q/u1
    const hr = p.dr * p.isr - p.di * p.isi + c.G[0], hi = p.dr * p.isi + p.di * p.isr + c.G[1];    // Rh + Gamma
    const tr = hr * p.iur - hi * p.iui, ti = hr * p.iui + hi * p.iur;                             // (Rh + Gamma)/u1
    const q3r = -(tr * c.ier - ti * c.iei), q3i = -(tr * c.iei + ti * c.ier);
    const ea = Math.exp(-p.u1r * Z), er = ea * Math.cos(p.u1i * Z) * w, ei = -ea * Math.sin(p.u1i * Z) * w;
    const x = lam * rho, J0 = bj0(x), J1 = bj1(x), J1r = rho > 1e-12 ? J1 / rho : lam / 2, l2 = lam * lam, l3 = l2 * lam;
    let fr = q1r * er - q1i * ei, fi = q1r * ei + q1i * er, f = J0 * l3; acc[0] += fr * f; acc[1] += fi * f;
    f = J1r * l2; acc[6] += fr * f; acc[7] += fi * f;
    fr = qr * er - qi * ei; fi = qr * ei + qi * er; f = J1 * l2; acc[2] += fr * f; acc[3] += fi * f;
    fr = q3r * er - q3i * ei; fi = q3r * ei + q3i * er; f = J0 * lam; acc[4] += fr * f; acc[5] += fi * f;
  }
  function fieldsSS(c, I) {
    const cm = (ar, ai, br, bi) => [ar * br - ai * bi, ar * bi + ai * br];
    const [k3r, k3i] = cm(c.k1r, c.k1i, I[4], I[5]), [e1r, e1i] = cm(c.er, c.eim, I[0], I[1]), [e5r, e5i] = cm(c.er, c.eim, I[6], I[7]);
    return [I[0], I[1], I[2], I[3], k3r - e1r + e5r, k3i - e1i + e5i, k3r - e5r, k3i - e5i];
  }
  function integX(c, lam, u0r, u0i, w, rho, za, zs, acc, asy) {
    const p = soilParts(c, lam, u0r, u0i);
    const xa = Math.exp(-u0r * za - p.u1r * zs) * w, ph = -(u0i * za + p.u1i * zs), er = xa * Math.cos(ph), ei = xa * Math.sin(ph);
    const H = za + zs, xs = Math.exp(-p.u1r * H) * w, ps = -p.u1i * H, sr = xs * Math.cos(ps), si = xs * Math.sin(ps);
    const ar = 2 * (p.iWr * er - p.iWi * ei), ai = 2 * (p.iWr * ei + p.iWi * er);                 // 2 e / W
    const bur = p.iur * sr - p.iui * si, bui = p.iur * si + p.iui * sr;                           // es / u1
    const tsr = c.taur * sr - c.taui * si, tsi = c.taur * si + c.taui * sr;                       // tau es
    const tbr = c.taur * bur - c.taui * bui, tbi = c.taur * bui + c.taui * bur;                   // tau es / u1
    const x = lam * rho, J0 = bj0(x), J1 = bj1(x), J1r = rho > 1e-12 ? J1 / rho : lam / 2, l2 = lam * lam, l3 = l2 * lam, k2 = c.k0 * c.k0;
    // X1
    const tur = c.taur * p.u1r - c.taui * p.u1i, tui = c.taur * p.u1i + c.taui * p.u1r;           // tau u1
    let vr = l3 * ar - lam * (k2 * bur + (tur * sr - tui * si)), vi = l3 * ai - lam * (k2 * bui + (tur * si + tui * sr));
    acc[0] += J0 * vr; acc[1] += J0 * vi;
    // X2
    vr = u0r * ar - u0i * ai - tsr; vi = u0r * ai + u0i * ar - tsi; acc[2] += J1 * l2 * vr; acc[3] += J1 * l2 * vi;
    // X3
    vr = 2 * (p.isr * er - p.isi * ei) - bur; vi = 2 * (p.isr * ei + p.isi * er) - bui; acc[4] += J0 * lam * vr; acc[5] += J0 * lam * vi;
    // X4, X5
    vr = ar - tbr; vi = ai - tbi; acc[6] += J0 * l3 * vr; acc[7] += J0 * l3 * vi; acc[8] += J1r * l2 * vr; acc[9] += J1r * l2 * vi;
    // X6
    vr = tsr - (p.u1r * ar - p.u1i * ai); vi = tsi - (p.u1r * ai + p.u1i * ar); acc[10] += J1 * l2 * vr; acc[11] += J1 * l2 * vi;
    if (asy) {
      // minus the large-lam asymptote (asyX), which pointX adds back in closed form
      const ex = Math.exp(-lam * H) * w, Ar = asy.ar * lam, Ai = asy.ai * lam;
      const pr = (Ar + asy.br) * ex, pi = (Ai + asy.bi) * ex, qr = (Ar + asy.cr) * ex, qi = (Ai + asy.ci) * ex;
      acc[0] -= J0 * pr; acc[1] -= J0 * pi; acc[2] -= J1 * pr; acc[3] -= J1 * pi;
      acc[6] -= J0 * qr; acc[7] -= J0 * qi; acc[8] -= J1r * asy.ar * ex; acc[9] -= J1r * asy.ai * ex;
      acc[10] += J1 * qr; acc[11] += J1 * qi;
    }
  }
  /* For large lam the soil-to-air integrands tend to (from a series expansion in 1/lam)
   *   X1 ~ J0 e^{-lam H} (a lam + bA),  X2 ~ J1 e^{-lam H} (a lam + bA),  X3 ~ 0,  X4 ~ J0 e^{-lam H} (a lam + bB),
   *   X5 ~ (J1/rho) e^{-lam H} a,  X6 ~ -J1 e^{-lam H} (a lam + bB),
   *   a = -k0^2 za (eps_c - 1)/(eps_c + 1),  P = k0^2 za (eps_c + 1) ((eps_c + 1) za + 2 eps_c zs),
   *   bA = -k0^2 (eps_c - 1)(P - 4) / (4 (eps_c + 1)^2),  bB = -k0^2 (eps_c - 1)(P + 4 eps_c) / (4 (eps_c + 1)^2).
   * The a lam term (from the different decay above and below the surface) grows until lam ~ 1/H, which the tail
   * extrapolation cannot sum when H is much smaller than rho, so it is integrated in closed form:
   *   int J0 e = 1/R,  int lam J0 e = H/R^3,  int J1 e = rho/(R (R + H)),  int lam J1 e = rho/R^3,  int (J1/rho) e = 1/(R (R + H)). */
  function asyX(c, za, zs) {
    const er = c.er, ei = c.eim, k2 = c.k0 * c.k0;
    const cm = (ar, ai, br, bi) => [ar * br - ai * bi, ar * bi + ai * br];
    const cd = (ar, ai, br, bi) => { const d = br * br + bi * bi; return [(ar * br + ai * bi) / d, (ai * br - ar * bi) / d]; };
    const [g1r, g1i] = cd(er - 1, ei, er + 1, ei);                                       // (eps_c - 1)/(eps_c + 1)
    const [P1r, P1i] = cm(er + 1, ei, (er + 1) * za + 2 * er * zs, ei * (za + 2 * zs));
    const Pr = k2 * za * P1r, Pi = k2 * za * P1i;
    const [q2r, q2i] = cd(g1r, g1i, er + 1, ei);                                         // (eps_c - 1)/(eps_c + 1)^2
    const [bAr, bAi] = cm(q2r, q2i, Pr - 4, Pi), [bBr, bBi] = cm(q2r, q2i, Pr + 4 * er, Pi + 4 * ei);
    return { ar: -k2 * za * g1r, ai: -k2 * za * g1i, br: -k2 * bAr / 4, bi: -k2 * bAi / 4, cr: -k2 * bBr / 4, ci: -k2 * bBi / 4 };
  }
  // [X1, X2, X6, Hr, Hf] as 10 reals
  function fieldsX(c, I) {
    const k2 = c.k0 * c.k0;
    return [I[0], I[1], I[2], I[3], I[10], I[11], k2 * I[4] - I[6] + I[8], k2 * I[5] - I[7] + I[9], k2 * I[4] - I[8], k2 * I[5] - I[9]];
  }

  // point() for any integrand fn(lam, u0r, u0i, w, acc) with nOut reals; Z is the total distance the spectrum decays
  // over. Breakpoints are also graded toward lam = Re k1, where 1/u1 peaks (sharply in soil with little loss).
  function pointG(c, rho, Z, fn, nOut) {
    const acc = new Float64Array(nOut), k0 = c.k0;
    const quad = (a, b, n, f) => { const g = gauss(n), h = (b - a) / 2, m = (a + b) / 2; for (let q = 0; q < n; q++) f(m + h * g.x[q], h * g.w[q]); };
    const osc = Math.max(1, Math.ceil(k0 * rho / 2));
    const graded = (len, n) => {
      const br = []; for (let s = 0; s <= n; s++) br.push(len * s / n);
      let w = len / n; while (w > c.fine) { w /= 4; br.push(w); }
      return br;
    };
    const sorted = br => [...new Set(br)].sort((x, y) => x - y);
    const b1 = sorted(graded(Math.PI / 2, 2 + osc));
    for (let s = 0; s + 1 < b1.length; s++) quad(b1[s], b1[s + 1], 10, (tau, w) => {
      const ct = Math.sin(tau); fn(k0 * Math.cos(tau), 0, k0 * ct, w * k0 * ct, acc);
    });
    // Near lam = Re k1 the soil spectrum has 1/u1 = 1/sqrt(lam^2 - k1^2): an inverse square root in lossless soil, a
    // narrow peak in soil with little loss. On both sides of it the variable v (lam, or s in region ii) is replaced by
    // v = p -+ x^2, which removes the square root; geometric grading alone would leave an error of order sqrt(width).
    const step = Math.min(rho > 0 ? Math.PI / rho : Infinity, Z > 0 ? 2 / Z : Infinity, k0);
    const side = (p, D, sgn, n, g) => {
      if (!(D > 0)) return;
      const X = Math.sqrt(D), br = []; for (let s = 0; s <= n; s++) br.push(X * s / n);
      for (let q = 1; q <= 3; q++) br.push(X / n / Math.pow(4, q));
      const b = sorted(br);
      for (let s = 0; s + 1 < b.length; s++) quad(b[s], b[s + 1], 10, (x, w) => g(p + sgn * x * x, w * 2 * x));
    };
    // k1 well inside region (ii) is handled there; near 2 k0 the boundary between (ii) and (iii) moves down to keep clear of it
    const k1 = c.k1re, inII = k1 > k0 && k1 < 1.8 * k0;
    const lamb = !inII && k1 >= 1.8 * k0 && k1 < 2.5 * k0 ? (k0 + k1) / 2 : 2 * k0, sb = Math.acosh(lamb / k0);
    const g2 = (t, w) => { const sh = Math.sinh(t); fn(k0 * Math.cosh(t), k0 * sh, 0, w * k0 * sh, acc); };
    const plain2 = top => { const b = sorted(graded(sb, 2 + osc).filter(x => x < top).concat([top])); for (let s = 0; s + 1 < b.length; s++) quad(b[s], b[s + 1], 10, g2); };
    if (inII) {
      const p2 = Math.acosh(k1 / k0), Dl = p2 / 2;
      plain2(p2 - Dl); side(p2, Dl, -1, 4, g2); side(p2, sb - p2, 1, 4, g2);
    } else plain2(sb);
    let lamB = Math.max(3 * k0, Math.min(1.5 * c.k1re, Z > 0 ? 45 / Z : Infinity));
    const g3 = (l, w) => fn(l, Math.sqrt(l * l - k0 * k0), 0, w, acc);
    const plain3 = (a0, a1) => { const n = Math.max(1, Math.ceil((a1 - a0) / step)); for (let s = 0; s < n; s++) quad(a0 + (a1 - a0) * s / n, a0 + (a1 - a0) * (s + 1) / n, 10, g3); };
    if (!inII && k1 > lamb && k1 < lamB) {
      const Dr = Math.min(lamB - k1, k1 / 2);
      side(k1, k1 - lamb, -1, Math.max(4, Math.ceil((k1 - lamb) / step)), g3); side(k1, Dr, 1, Math.max(4, Math.ceil(Dr / step)), g3);
      if (k1 + Dr < lamB) plain3(k1 + Dr, lamB);
    } else plain3(lamb, lamB);
    // up to about 12 |k1| the integrand still changes on the scale of lam itself (u1 = sqrt(lam^2 - k1^2)); with a
    // small rho the tail's first interval (pi / rho) would jump over that, so resolve it on a geometric grid first
    const lamC = Math.min(Z > 0 ? 45 / Z : Infinity, 12 * Math.max(k0, Math.sqrt(Math.hypot(c.k1r, c.k1i))));
    const stepC = Math.min(rho > 0 ? Math.PI / rho : Infinity, Z > 0 ? 2 / Z : Infinity);
    while (lamB < lamC) {
      const a0 = lamB, a1 = Math.min(lamC, lamB * 1.5), n = Math.max(1, Math.ceil((a1 - a0) / stepC));
      for (let s = 0; s < n; s++) quad(a0 + (a1 - a0) * s / n, a0 + (a1 - a0) * (s + 1) / n, 10, (l, w) => fn(l, Math.sqrt(l * l - k0 * k0), 0, w, acc));
      lamB = a1;
    }
    const dl = Math.min(rho > 0 ? Math.PI / rho : Infinity, Z > 0 ? 3 / Z : Infinity);
    const seq = Array.from({ length: nOut }, () => []);
    const part = new Float64Array(nOut);
    // With the source and observer both close to the surface (Z << rho) the extrapolated estimate settles to 1e-5 or
    // better within some ten intervals and then drifts as more are added; keep the estimate that changed least and stop
    // once a dozen more intervals have not improved on it.
    let a = lamB, prev = null, stable = 0, best = null, bestD = Infinity, bestIt = 0;
    for (let it = 0; it < 300; it++) {
      quad(a, a + dl, 10, (l, w) => fn(l, Math.sqrt(l * l - k0 * k0), 0, w, part));
      a += dl;
      let pm = 0; for (let q = 0; q < nOut; q++) { seq[q].push(part[q]); pm = Math.max(pm, Math.abs(part[q])); }
      if (Math.exp(-a * Z) * a * a * a < 1e-14 * (1 + pm)) { prev = Array.from(part); best = null; break; }
      if (it >= 4) {
        const est = seq.map(s => wynn(s.slice(-14)));
        if (prev) {
          let d = 0, m = 0; for (let q = 0; q < nOut; q++) { d = Math.max(d, Math.abs(est[q] - prev[q])); m = Math.max(m, Math.abs(est[q]) + Math.abs(acc[q])); }
          stable = d < 1e-9 * m ? stable + 1 : 0;
          if (d < bestD * m) { bestD = d / m; best = est; bestIt = it; }
        }
        prev = est;
        if (stable >= 2) { best = null; break; }
        if (it - bestIt >= 12 && bestD < 1e-5) break;
      }
    }
    if (best) prev = best;
    for (let q = 0; q < nOut; q++) acc[q] += prev ? prev[q] : part[q];
    return acc;
  }
  const pointSS = (c, rho, Z) => pointG(c, rho, Z, (l, ur, ui, w, acc) => integSS(c, l, ur, ui, w, rho, Z, acc), 8);
  function pointX(c, rho, za, zs) {
    const asy = asyX(c, za, zs), out = pointG(c, rho, za + zs, (l, ur, ui, w, acc) => integX(c, l, ur, ui, w, rho, za, zs, acc, asy), 12);
    const H = za + zs, R = Math.hypot(rho, H), iR = 1 / R, iR3 = iR * iR * iR, iRH = 1 / (R * (R + H));
    out[0] += asy.ar * H * iR3 + asy.br * iR; out[1] += asy.ai * H * iR3 + asy.bi * iR;
    out[2] += asy.ar * rho * iR3 + asy.br * rho * iRH; out[3] += asy.ai * rho * iR3 + asy.bi * rho * iRH;
    out[6] += asy.ar * H * iR3 + asy.cr * iR; out[7] += asy.ai * H * iR3 + asy.ci * iR;
    out[8] += asy.ar * iRH; out[9] += asy.ai * iRH;
    out[10] -= asy.ar * rho * iR3 + asy.cr * rho * iRH; out[11] -= asy.ai * rho * iR3 + asy.ci * rho * iRH;
    return out;
  }

  /* Table of the soil-to-air remainder: it depends on the height za and the depth zs separately, so the grid is 3-D,
   * in R = sqrt(rho^2 + (za + zs)^2) (the true distance), theta = atan(rho / (za + zs)) and w = zs / m(za + zs),
   * m(H) = H up to D, the deepest point of a wire, and D (1 + ln(H / D)) above (smooth at D: a sharp min(H, D) puts a
   * kink in the grid along R that the interpolation does not follow). Far from the surface w is the depth scaled to
   * about D, along which the field changes on the soil wavelength and decay length, so the grid in w follows |k1| D;
   * close to the crossing of a wire (za + zs below D) it spans every ratio of height to depth. Stored as R e^{j k0 R} F like the 2-D tables, 4-point Lagrange in
   * all three directions. */
  /* pointX at several depths zs[l] of the source below the surface with the same rho and H = za + zs: the breakpoints of
   * pointG depend only on rho and H, so one pass over the spectrum serves them all. The soil quantities and the Bessel
   * functions are shared; per depth only e^{-u0 za - u1 zs} and the asymptote differ. Returns 12 reals per depth. */
  function pointXn(c, rho, H, zs) {
    const n = zs.length, asy = zs.map(z => asyX(c, H - z, z)), k2 = c.k0 * c.k0;
    const fn = (lam, u0r, u0i, w, acc) => {
      const p = soilParts(c, lam, u0r, u0i);
      const xs = Math.exp(-p.u1r * H) * w, ps = -p.u1i * H, sr = xs * Math.cos(ps), si = xs * Math.sin(ps);
      const bur = p.iur * sr - p.iui * si, bui = p.iur * si + p.iui * sr;
      const tsr = c.taur * sr - c.taui * si, tsi = c.taur * si + c.taui * sr;
      const tbr = c.taur * bur - c.taui * bui, tbi = c.taur * bui + c.taui * bur;
      const tur = c.taur * p.u1r - c.taui * p.u1i, tui = c.taur * p.u1i + c.taui * p.u1r;
      const x = lam * rho, J0 = bj0(x), J1 = bj1(x), J1r = rho > 1e-12 ? J1 / rho : lam / 2, l2 = lam * lam, l3 = l2 * lam;
      const c1r = lam * (k2 * bur + (tur * sr - tui * si)), c1i = lam * (k2 * bui + (tur * si + tui * sr));
      const ex = Math.exp(-lam * H) * w, dur = p.u1r - u0r, dui = p.u1i - u0i;
      // e = e^{-u0 H} e^{-(u1 - u0) zs}
      const e0 = Math.exp(-u0r * H) * w, e0r = e0 * Math.cos(u0i * H), e0i = -e0 * Math.sin(u0i * H);
      for (let l = 0, o = 0; l < n; l++, o += 12) {
        const z = zs[l], ea = Math.exp(-dur * z), er0 = ea * Math.cos(dui * z), ei0 = -ea * Math.sin(dui * z);
        const er = e0r * er0 - e0i * ei0, ei = e0r * ei0 + e0i * er0;
        const ar = 2 * (p.iWr * er - p.iWi * ei), ai = 2 * (p.iWr * ei + p.iWi * er);
        let vr = l3 * ar - c1r, vi = l3 * ai - c1i;
        acc[o] += J0 * vr; acc[o + 1] += J0 * vi;
        vr = u0r * ar - u0i * ai - tsr; vi = u0r * ai + u0i * ar - tsi; acc[o + 2] += J1 * l2 * vr; acc[o + 3] += J1 * l2 * vi;
        vr = 2 * (p.isr * er - p.isi * ei) - bur; vi = 2 * (p.isr * ei + p.isi * er) - bui; acc[o + 4] += J0 * lam * vr; acc[o + 5] += J0 * lam * vi;
        vr = ar - tbr; vi = ai - tbi; acc[o + 6] += J0 * l3 * vr; acc[o + 7] += J0 * l3 * vi; acc[o + 8] += J1r * l2 * vr; acc[o + 9] += J1r * l2 * vi;
        vr = tsr - (p.u1r * ar - p.u1i * ai); vi = tsi - (p.u1r * ai + p.u1i * ar); acc[o + 10] += J1 * l2 * vr; acc[o + 11] += J1 * l2 * vi;
        const a = asy[l], Ar = a.ar * lam, Ai = a.ai * lam;
        const pr = (Ar + a.br) * ex, pi = (Ai + a.bi) * ex, qr = (Ar + a.cr) * ex, qi = (Ai + a.ci) * ex;
        acc[o] -= J0 * pr; acc[o + 1] -= J0 * pi; acc[o + 2] -= J1 * pr; acc[o + 3] -= J1 * pi;
        acc[o + 6] -= J0 * qr; acc[o + 7] -= J0 * qi; acc[o + 8] -= J1r * a.ar * ex; acc[o + 9] -= J1r * a.ai * ex;
        acc[o + 10] += J1 * qr; acc[o + 11] += J1 * qi;
      }
    };
    const out = pointG(c, rho, H, fn, 12 * n);
    const R = Math.hypot(rho, H), iR = 1 / R, iR3 = iR * iR * iR, iRH = 1 / (R * (R + H));
    for (let l = 0, o = 0; l < n; l++, o += 12) {
      const a = asy[l];
      out[o] += a.ar * H * iR3 + a.br * iR; out[o + 1] += a.ai * H * iR3 + a.bi * iR;
      out[o + 2] += a.ar * rho * iR3 + a.br * rho * iRH; out[o + 3] += a.ai * rho * iR3 + a.bi * rho * iRH;
      out[o + 6] += a.ar * H * iR3 + a.cr * iR; out[o + 7] += a.ai * H * iR3 + a.ci * iR;
      out[o + 8] += a.ar * iRH; out[o + 9] += a.ai * iRH;
      out[o + 10] -= a.ar * rho * iR3 + a.cr * rho * iRH; out[o + 11] -= a.ai * rho * iR3 + a.ci * rho * iRH;
    }
    return out;
  }

  function table3(c, Rmin, Rmax, thMax, Dmax, opt) {
    opt = opt || {};
    const dx = Math.log(opt.q || 1.12), Rc = (opt.lam || 2 * Math.PI / c.k0) / (opt.nl || 24) / dx, nt = Math.max(3, opt.nt || 18);
    const xiOf = R => Math.log(R) + R / Rc;
    const x0 = xiOf(Rmin * 0.999) - dx, nr = Math.max(4, Math.ceil((xiOf(Rmax * 1.001) - x0) / dx) + 2);
    const th = Math.min(Math.PI / 2, thMax * 1.0001), dth = th / nt;
    const D = Math.max(Dmax, 1e-6), nz = Math.max(4, Math.min(40, opt.nz || Math.ceil(Math.hypot(c.k1r, c.k1i) ** 0.5 * D / 0.25) + 3));
    const dz = 1 / nz, z0 = 0, sm = H => (H <= D ? H : D * (1 + Math.log(H / D)));
    const NT = nt + 1, NZ = nz + 1, NC = 10;
    const T = new Float64Array(nr * NT * NZ * NC);
    let R = Rmin;
    for (let i = 0; i < nr; i++) {
      const xi = x0 + i * dx;
      for (let it = 0; it < 50; it++) { const d = (Math.log(R) + R / Rc - xi) / (1 / R + 1 / Rc); R -= d; if (R <= 0) R = 1e-12; if (Math.abs(d) < 1e-14 * R) break; }
      const cr = R * Math.cos(c.k0 * R), ci = R * Math.sin(c.k0 * R);
      for (let j = 0; j < NT; j++) {
        const t = j * dth, rho = R * Math.sin(t), H = R * Math.cos(t);
        const zs = Array.from({ length: NZ }, (_, l) => l * dz * sm(H)), P = pointXn(c, rho, H, zs);
        for (let l = 0; l < NZ; l++) {
          const F = fieldsX(c, P.subarray(12 * l, 12 * l + 12)), o = ((i * NT + j) * NZ + l) * NC;
          for (let m = 0; m < 5; m++) { T[o + 2 * m] = F[2 * m] * cr - F[2 * m + 1] * ci; T[o + 2 * m + 1] = F[2 * m] * ci + F[2 * m + 1] * cr; }
        }
      }
    }
    const k0 = c.k0;
    const w4 = (u, w) => { w[0] = -u * (u - 1) * (u - 2) / 6; w[1] = (u + 1) * (u - 1) * (u - 2) / 2; w[2] = -(u + 1) * u * (u - 2) / 2; w[3] = (u + 1) * u * (u - 1) / 6; };
    const wR = new Float64Array(4), wT = new Float64Array(4), wZ = new Float64Array(4), a = new Float64Array(NC);
    function evalF(rho, za, zs, out) {
      const H = za + zs, R = Math.sqrt(rho * rho + H * H), t = Math.atan2(rho, H), zeta = H > 0 ? zs / sm(H) : 0.5;
      const fx = (Math.log(R) + R / Rc - x0) / dx; let i0 = Math.floor(fx) - 1; if (i0 < 0) i0 = 0; else if (i0 > nr - 4) i0 = nr - 4;
      const ft = t / dth; let j0 = Math.floor(ft) - 1; if (j0 < 0) j0 = 0; else if (j0 > nt - 3) j0 = nt - 3;
      const fz = (zeta - z0) / dz; let l0 = Math.floor(fz) - 1; if (l0 < 0) l0 = 0; else if (l0 > nz - 3) l0 = nz - 3;
      w4(fx - i0 - 1, wR); w4(ft - j0 - 1, wT); w4(fz - l0 - 1, wZ);
      a.fill(0);
      for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) {
        const wpq = wR[p] * wT[q];
        let o = (((i0 + p) * NT + j0 + q) * NZ + l0) * NC;
        for (let r = 0; r < 4; r++, o += NC) { const w = wpq * wZ[r]; for (let m = 0; m < NC; m++) a[m] += w * T[o + m]; }
      }
      const cr = Math.cos(k0 * R) / R, ci = -Math.sin(k0 * R) / R;
      for (let m = 0; m < 5; m++) { out[2 * m] = a[2 * m] * cr - a[2 * m + 1] * ci; out[2 * m + 1] = a[2 * m] * ci + a[2 * m + 1] * cr; }
      return out;
    }
    return { evalF, points: nr * NT * NZ, nr, nt, nz };
  }

  root.SOMM = { bj0, bj1, gauss, context, point, fields, wynn, table, integrand, integSS, integX, fieldsSS, fieldsX, pointG, pointSS, pointX, pointXn, table3 };
})(typeof globalThis !== 'undefined' ? globalThis : self);

(function (root) {
  'use strict';
  const C0 = 299.792458;          // speed of light, m/us  -> lambda(m) = C0 / f(MHz)
  const ETA = 376.730313668;      // free-space impedance
  const MU0 = 4e-7 * Math.PI;
  const GL_X = [-0.9602898564975363, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498,
                 0.1834346424956498,  0.5255324099163290,  0.7966664774136267,  0.9602898564975363];
  const GL_W = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.3626837833783620,
                0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
  const MATERIALS = [
    { name: 'Lossless', sigma: Infinity },
    { name: 'Copper', sigma: 5.8e7 },
    { name: 'Aluminium', sigma: 3.5e7 },
    { name: 'Iron (as MMANA, non-magnetic)', sigma: 1.0e7 },
    { name: 'Steel, galvanised (µr 100)', sigma: 6.0e6, mu: 100 },
    { name: 'Stainless steel', sigma: 1.4e6 },
    { name: 'Brass', sigma: 1.5e7 }
  ];

  const lambdaOf = f => C0 / f;

  /* ---------- expression evaluator ----------
     Numbers, + - * / ^ ( ), the constants R (λ at the design frequency), I (inch) and F (foot), in either case, the
     functions sqrt, abs, sin, cos, tan and atan (angles in degrees), pi, and named design parameters (GitHub issue #31):
     env maps a name of two or more characters to its value. Names are case-sensitive. NaN for anything else. */
  const EXPR_FUNCS = {
    sqrt: Math.sqrt, abs: Math.abs,
    sin: d => Math.sin(d * Math.PI / 180), cos: d => Math.cos(d * Math.PI / 180), tan: d => Math.tan(d * Math.PI / 180),
    atan: x => Math.atan(x) * 180 / Math.PI
  };
  const EXPR_RESERVED = Object.keys(EXPR_FUNCS).concat('pi');
  // why a parameter name cannot be used, or '' when it can
  function paramNameError(name, taken) {
    const n = String(name ?? '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) return 'a name starts with a letter and has only letters, digits and _';
    if (n.length < 2) return 'a name has two characters or more (R, I and F are λ, inch and foot)';
    if (EXPR_RESERVED.includes(n.toLowerCase())) return '"' + n + '" is the name of a function';
    if (taken && taken.includes(n)) return 'the name "' + n + '" is used twice';
    return '';
  }
  function evalExpr(str, lambda, env) {
    if (typeof str === 'number') return str;
    const s = String(str).replace(/\s+/g, '');
    if (s === '') return NaN;
    let i = 0;
    const consts = { R: lambda, r: lambda, I: 0.0254, i: 0.0254, F: 0.3048, f: 0.3048 };
    function primary() {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (m) { i += m[0].length; return parseFloat(m[0]); }
      if (s[i] === '(') { i++; const v = expr(); if (s[i] !== ')') throw new Error('Missing )'); i++; return v; }
      const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (!id) throw new Error('Unexpected "' + (s[i] || 'end') + '"');
      const name = id[0]; i += name.length;
      if (name.length === 1) { if (name in consts) return consts[name]; throw new Error('Unknown "' + name + '"'); }
      const fn = EXPR_FUNCS[name.toLowerCase()];
      if (fn) { if (s[i] !== '(') throw new Error(name + ' needs ( )'); i++; const v = expr(); if (s[i] !== ')') throw new Error('Missing )'); i++; return fn(v); }
      if (name.toLowerCase() === 'pi') return Math.PI;
      if (env && Object.prototype.hasOwnProperty.call(env, name)) return env[name];
      throw new Error('Unknown "' + name + '"');
    }
    // a ^ b ^ c is a ^ (b ^ c), and -2^2 is -(2^2)
    function power() { const b = primary(); if (s[i] === '^') { i++; return Math.pow(b, factor()); } return b; }
    function factor() {
      if (s[i] === '-') { i++; return -factor(); }
      if (s[i] === '+') { i++; return factor(); }
      return power();
    }
    function term() {
      let v = factor();
      while (s[i] === '*' || s[i] === '/') { const op = s[i++]; const w = factor(); v = op === '*' ? v * w : v / w; }
      return v;
    }
    function expr() {
      let v = term();
      while (s[i] === '+' || s[i] === '-') { const op = s[i++]; const w = term(); v = op === '+' ? v + w : v - w; }
      return v;
    }
    try { const v = expr(); if (i !== s.length) return NaN; return v; } catch (e) { return NaN; }
  }
  /* The values of the design parameters, in order: each may use R, I, F and the parameters above it.
     params = [{ name, value, kind }]; returns { env, values, errors } with an error text (or '') per parameter. */
  function paramValues(params, lambda) {
    const env = {}, values = [], errors = [], seen = [];
    (params || []).forEach(p => {
      const name = String(p.name ?? '').trim(), bad = paramNameError(name, seen);
      seen.push(name);
      const v = evalExpr(p.value, lambda, env);
      values.push(v);
      if (bad) errors.push(bad);
      else if (!Number.isFinite(v)) errors.push('not a number or valid expression (it may use R, I, F and the parameters above it)');
      else { errors.push(''); env[name] = v; }
    });
    return { env, values, errors };
  }

  /* The number cells of sources (s), loads (l) and transmission lines (t), with what an empty cell means. Each takes an
     expression like a wire cell does (GitHub issue #38). cellNumber gives NaN for a cell that is neither empty nor a
     valid expression: the callers report it, it never counts as 0. A value outside its range (a ratio of 0) falls back
     to the empty cell's, as it always did. */
  const CELL_EMPTY = {
    s: { phase: 0, mag: 1, ratio: 1 },
    l: { L: 0, C: 0, Q: 0, Qc: 0, Cp: 0, R: 0, X: 0, stack: 1, N: 12, Cs: 3 },
    t: { z0: 50, vf: 1, len: '', loss: 0, lossF: 0 }
  };
  // the cells a load of this type uses: 0 series L/C, 2 parallel L/C, 1 R + jX, 3 ferrite choke, 4 measured table
  const loadFields = type => (+type === 1 ? ['R', 'X'] : +type === 3 ? ['stack', 'N', 'Cs'] : +type === 4 ? [] : ['L', 'C', 'Q', 'Qc', 'Cp']);
  function cellNumber(t, field, v, lambda, env) {
    const empty = CELL_EMPTY[t][field];
    if (v === undefined || v === null || String(v).trim() === '') return empty;
    const x = evalExpr(v, lambda, env);
    if (!Number.isFinite(x)) return NaN;
    if (['ratio', 'len', 'loss', 'lossF'].includes(field)) return x > 0 ? x : empty;
    if (field === 'Cs') return x >= 0 ? x : empty;
    return x || (field === 'mag' ? 0 : empty);
  }

  /* ---------- vector helpers ---------- */
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = a => Math.hypot(a[0], a[1], a[2]);

  /* ---------- position spec "w3c" / "w3b" / "w3e" ---------- */
  function parsePos(spec) {
    const m = /^\s*w\s*(\d+)\s*([bce])/i.exec(String(spec));
    if (!m) return null;
    return { wire: parseInt(m[1], 10) - 1, where: m[2].toLowerCase() };
  }

  /* ---------- segmentation ---------- */
  function segmentLengths(L, mode, lambda, seg, radius, needCenter) {
    const dmax = lambda / seg.dm2;
    const dmin = Math.min(dmax, Math.max(lambda / (seg.sc * seg.dm1), 2 * radius));
    let lens;
    if (mode > 0) {
      let n = Math.round(mode); if (needCenter && n % 2) n++;
      lens = new Array(n).fill(L / n);
    } else if (mode === 0 || L <= 2 * dmin) {
      let n = Math.max(1, Math.ceil(L / dmax - 1e-9)); if (needCenter && n % 2) n++;
      lens = new Array(n).fill(L / n);
    } else {
      const both = mode === -1 || mode < -3;
      const taper = [];
      for (let d = dmin; d < dmax * 0.999; d *= 2) taper.push(d);
      const sides = both ? 2 : 1;
      let k = taper.length;
      const sumT = n => taper.slice(0, n).reduce((a, b) => a + b, 0);
      while (k > 0 && sides * sumT(k) > L) k--;
      let rem, n;
      for (;;) {
        rem = L - sides * sumT(k);
        n = rem > 1e-9 ? Math.ceil(rem / dmax - 1e-9) : 0;
        if (both && needCenter && n % 2) n++;
        if (k > 0 && n > 0 && rem / n < 0.5 * taper[k - 1]) { k--; continue; }
        break;
      }
      const T = taper.slice(0, k);
      const mid = n > 0 ? new Array(n).fill(rem / n) : [];
      if (mode === -1 || mode < -3) lens = T.concat(mid, T.slice().reverse());
      else if (mode === -2) lens = T.concat(mid);
      else lens = mid.concat(T.slice().reverse());
      const tot = lens.reduce((a, b) => a + b, 0);
      lens = lens.map(x => x * L / tot);
    }
    return lens;
  }

  /* ---------- mesh build ---------- */
  const GROUND_CONTACT_TOL = 1e-4; // metres
  function buildMesh(model, f) {
    const lambda = lambdaOf(f);
    const g = model.ground || { type: 0, height: 0 };
    const hasGround = g.type > 0;
    const H = hasGround ? (+g.height || 0) : 0;
    const segCfg = Object.assign({ dm1: 400, dm2: 40, sc: 2, ec: 1 }, model.seg || {});
    const warnings = [];
    // in a medium, segments follow its shorter wavelength (and decay length): lambda / |sqrt(eps_c)|
    const med = mediumOf(model, lambda), segLambda = med ? lambda / Math.max(1, Math.hypot(med.nr, med.ni)) : lambda;
    // wires in the soil likewise follow the soil wavelength; a wire through the surface gets a node at z = 0, and its
    // parts above and below are segmented each on its own wavelength. With wires in the soil a node on the surface is
    // an ordinary junction between the two media, not a ground connection.
    const inSoil = hasGround && soilModel(model);
    let soilLambda = lambda;
    if (inSoil) { const sm = mediumOf({ medium: soilOf(g, lambda) }, lambda); if (sm) soilLambda = lambda / Math.max(1, Math.hypot(sm.nr, sm.ni)); }

    const centerWires = new Set();
    (model.sources || []).concat(model.loads || []).forEach(s => {
      const p = parsePos(s.pos); if (p && p.where === 'c') centerWires.add(p.wire);
    });
    // a transmission line needs the centre node too: with an odd number of segments it would sit half a segment to one
    // side, and rounding would choose which
    (model.tls || []).forEach(t => [t.p1, t.p2].forEach(x => { const p = parsePos(x); if (p && p.where === 'c') centerWires.add(p.wire); }));

    const nodes = [];      // {p:[x,y,z], inc:[{seg, isEnd}], ground:bool}
    const nodeMap = new Map();
    const tol = 1e-5;
    function nodeId(p) {
      const key = Math.round(p[0] / tol) + ',' + Math.round(p[1] / tol) + ',' + Math.round(p[2] / tol);
      let id = nodeMap.get(key);
      if (id === undefined) {
        id = nodes.length;
        nodes.push({ p: p.slice(), inc: [], ground: hasGround && !inSoil && Math.abs(p[2]) < GROUND_CONTACT_TOL });
        nodeMap.set(key, id);
      }
      return id;
    }

    const segs = [];       // {n0, n1, p0, p1, len, dir, a, wire}
    const wireSegs = [];
    model.wires.forEach((w, wi) => {
      const A = [w.x1, w.y1, w.z1 + H], B = [w.x2, w.y2, w.z2 + H];
      // with wires in the soil, an end on the surface (within the contact tolerance) is put exactly on it
      if (inSoil) { if (Math.abs(A[2]) < GROUND_CONTACT_TOL) A[2] = 0; if (Math.abs(B[2]) < GROUND_CONTACT_TOL) B[2] = 0; }
      const L = len(sub(B, A));
      const a = Math.abs(w.r);
      wireSegs.push([]);
      if (!(L > 0) || !(a > 0)) { if (!(L > 0)) warnings.push('Wire ' + (wi + 1) + ' has zero length.'); return; }
      if (hasGround && !inSoil && (A[2] < -GROUND_CONTACT_TOL || B[2] < -GROUND_CONTACT_TOL)) warnings.push('Wire ' + (wi + 1) + ' goes below ground.');
      let lens;
      const cross = inSoil && ((A[2] <= -GROUND_CONTACT_TOL && B[2] >= GROUND_CONTACT_TOL) || (B[2] <= -GROUND_CONTACT_TOL && A[2] >= GROUND_CONTACT_TOL));
      if (!cross) lens = segmentLengths(L, w.seg | 0, inSoil && A[2] + B[2] < 0 ? soilLambda : segLambda, segCfg, a, centerWires.has(wi));
      else {
        // pieces between the ends, the crossing point and (for a source, load or line at the centre) the centre
        const t0 = L * A[2] / (A[2] - B[2]), cuts = [0, t0, L];
        if (centerWires.has(wi) && Math.abs(L / 2 - t0) > 1e-6 * L) cuts.push(L / 2);
        cuts.sort((x, y) => x - y);
        const mode = w.seg | 0;
        lens = [];
        for (let k = 0; k + 1 < cuts.length; k++) {
          const Lp = cuts[k + 1] - cuts[k], zm = A[2] + (B[2] - A[2]) * (cuts[k] + cuts[k + 1]) / 2 / L;
          const m = mode > 0 ? Math.max(1, Math.round(mode * Lp / L)) : mode;
          lens.push(...segmentLengths(Lp, m, zm < 0 ? soilLambda : segLambda, segCfg, a, false));
        }
      }
      const u = scl(sub(B, A), 1 / L);
      let t = 0, prev = nodeId(A);
      lens.forEach((dl, k) => {
        t += dl;
        const pt = k === lens.length - 1 ? B : add(A, scl(u, t));
        if (cross && k < lens.length - 1 && Math.abs(pt[2]) < 1e-9 * L) pt[2] = 0;
        const nx = nodeId(pt);
        const si = segs.length;
        segs.push({ n0: prev, n1: nx, len: dl, dir: u, a, wire: wi });
        nodes[prev].inc.push({ seg: si, isEnd: false });
        nodes[nx].inc.push({ seg: si, isEnd: true });
        wireSegs[wi].push(si);
        prev = nx;
      });
    });
    segs.forEach(s => { s.p0 = nodes[s.n0].p; s.p1 = nodes[s.n1].p; s.mid = scl(add(s.p0, s.p1), 0.5); });

    // halves: index 2*s is the half touching n0, 2*s+1 touches n1
    const halves = [];
    segs.forEach(s => {
      halves.push({ seg: s, p0: s.p0, p1: s.mid, len: s.len / 2, mid: scl(add(s.p0, s.mid), 0.5) });
      halves.push({ seg: s, p0: s.mid, p1: s.p1, len: s.len / 2, mid: scl(add(s.mid, s.p1), 0.5) });
    });

    // basis functions
    const bases = [];
    nodes.forEach((nd, ni) => {
      const inc = nd.inc;
      const part = (e, into) => {
        const s = segs[e.seg];
        // flow direction: into node, or out of node
        const towardNode = e.isEnd ? s.dir : scl(s.dir, -1);
        const d = into ? towardNode : scl(towardNode, -1);
        return { seg: e.seg, half: 2 * e.seg + (e.isEnd ? 1 : 0), d, c: (into ? -1 : 1) / s.len };
      };
      if (nd.ground) {
        inc.forEach(e => bases.push({ node: ni, a: part(e, true), b: null }));
      } else if (inc.length >= 2) {
        for (let k = 1; k < inc.length; k++) bases.push({ node: ni, a: part(inc[0], true), b: part(inc[k], false) });
      }
    });

    // Parallel wires much closer together than a segment is long, whose segment ends do not line up: the
    // transmission-line mode between them then loses its power balance (Guru-RF, validation/close-wire-passivity.md):
    // its tiny resistance can come out wrong, even negative. NEC's guidelines say the same: give such wires equal,
    // aligned segments.
    const close = [];
    const ends = list => list.map(k => segs[k].p1).slice(0, -1);
    for (let i = 0; i < wireSegs.length && close.length < 8; i++) {
      const si = wireSegs[i]; if (!si.length) continue;
      const a0 = segs[si[0]].p0, u = segs[si[0]].dir, La = dot(sub(segs[si[si.length - 1]].p1, a0), u);
      for (let j = i + 1; j < wireSegs.length && close.length < 8; j++) {
        const sj = wireSegs[j]; if (!sj.length || Math.abs(dot(u, segs[sj[0]].dir)) < 0.995) continue;
        const b0 = segs[sj[0]].p0, b1 = segs[sj[sj.length - 1]].p1;
        const perp = q => { const d = sub(q, a0); return len(sub(d, scl(u, dot(d, u)))); };
        const gap = Math.max(perp(b0), perp(b1));
        const tb = [dot(sub(b0, a0), u), dot(sub(b1, a0), u)].sort((x, y) => x - y);
        const lo = Math.max(0, tb[0]), hi = Math.min(La, tb[1]);
        if (hi - lo <= 0) continue;
        const seg = (si.reduce((t, k) => t + segs[k].len, 0) + sj.reduce((t, k) => t + segs[k].len, 0)) / (si.length + sj.length);
        if (!(gap > 0) || gap >= 0.5 * seg || gap >= lambda / 50) continue;
        const along = list => ends(list).map(q => dot(sub(q, a0), u)).filter(t => t > lo + 1e-9 && t < hi - 1e-9);
        const ba = along(si), bb = along(sj), tol = 0.1 * seg;
        if (ba.some(x => !bb.some(y => Math.abs(x - y) < tol)) || bb.some(y => !ba.some(x => Math.abs(x - y) < tol))) close.push([i + 1, j + 1, gap]);
      }
    }
    if (close.length) warnings.push('Parallel wires ' + close.map(([i, j, g]) => 'w' + i + ' and w' + j + ' (' + +(g * 100).toFixed(g < 0.1 ? 1 : 0) + ' cm apart)').join(', ') +
      ' are closer together than half a segment, and their segment ends do not line up. The current that runs between them as on a transmission line then loses its power balance: its small resistance, and with it the power and loss of that mode, can come out wrong, even negative. The feed impedance is hardly affected. Where you can, segment these wires so their segment ends line up where they run side by side: the same segment length on both, starting from the same point (Seg on the Geometry tab).');

    return { lambda, f, segs, nodes, halves, bases, wireSegs, hasGround, H, warnings, soilLambda: inSoil ? soilLambda : 0 };
  }

  /* ---------- kernel integral psi(r) = int e^{-jkR}/R dl over a straight piece ----------
   * Far pieces (centre > 8 lengths away): midpoint rule. Medium (> 2.5 lengths): 4-point Gauss.
   * Near: exact static part (asinh) plus 8-point Gauss on the smooth remainder. */
  const G4_X = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526];
  const G4_W = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];
  function psi(r, p0, p1, a, k, out, o) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const L2 = dx * dx + dy * dy + dz * dz, L = Math.sqrt(L2);
    const mx = (p0[0] + p1[0]) / 2 - r[0], my = (p0[1] + p1[1]) / 2 - r[1], mz = (p0[2] + p1[2]) / 2 - r[2];
    const R0sq = mx * mx + my * my + mz * mz;
    if (R0sq > 64 * L2) {
      const R = Math.sqrt(R0sq + a * a), kr = k * R;
      out[o] = L * Math.cos(kr) / R; out[o + 1] = -L * Math.sin(kr) / R; return;
    }
    const ux = dx / L, uy = dy / L, uz = dz / L;
    const wx = r[0] - p0[0], wy = r[1] - p0[1], wz = r[2] - p0[2];
    const t0 = wx * ux + wy * uy + wz * uz;
    let rho2 = wx * wx + wy * wy + wz * wz - t0 * t0; if (rho2 < 0) rho2 = 0; rho2 += a * a;
    const h = L / 2;
    let re = 0, im = 0;
    if (R0sq > 6.25 * L2) {
      for (let q = 0; q < 4; q++) {
        const t = h + h * G4_X[q], R = Math.sqrt((t - t0) * (t - t0) + rho2), kr = k * R;
        re += G4_W[q] * h * Math.cos(kr) / R; im -= G4_W[q] * h * Math.sin(kr) / R;
      }
      out[o] = re; out[o + 1] = im; return;
    }
    const rho = Math.sqrt(rho2);
    re = Math.asinh((L - t0) / rho) + Math.asinh(t0 / rho);
    for (let q = 0; q < 8; q++) {
      const t = h + h * GL_X[q];
      const R = Math.sqrt((t - t0) * (t - t0) + rho2);
      const kr = k * R;
      // (e^{-jkR} - 1)/R
      re += GL_W[q] * h * (Math.cos(kr) - 1) / R;
      im -= GL_W[q] * h * Math.sin(kr) / R;
    }
    out[o] = re; out[o + 1] = im;
  }
  /* psi with a complex wavenumber k = kr + j ki (ki < 0 in a lossy medium, so e^{-jkR} = e^{ki R} e^{-j kr R} decays).
   * Same rules as psi(); kept apart so the free-space kernel stays as fast as it is. */
  function psiC(r, p0, p1, a, kr, ki, out, o) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const L2 = dx * dx + dy * dy + dz * dz, L = Math.sqrt(L2);
    const mx = (p0[0] + p1[0]) / 2 - r[0], my = (p0[1] + p1[1]) / 2 - r[1], mz = (p0[2] + p1[2]) / 2 - r[2];
    const R0sq = mx * mx + my * my + mz * mz;
    if (R0sq > 64 * L2) {
      const R = Math.sqrt(R0sq + a * a), e = Math.exp(ki * R) / R;
      out[o] = L * e * Math.cos(kr * R); out[o + 1] = -L * e * Math.sin(kr * R); return;
    }
    const ux = dx / L, uy = dy / L, uz = dz / L;
    const wx = r[0] - p0[0], wy = r[1] - p0[1], wz = r[2] - p0[2];
    const t0 = wx * ux + wy * uy + wz * uz;
    let rho2 = wx * wx + wy * wy + wz * wz - t0 * t0; if (rho2 < 0) rho2 = 0; rho2 += a * a;
    const h = L / 2;
    let re = 0, im = 0;
    if (R0sq > 6.25 * L2) {
      for (let q = 0; q < 4; q++) {
        const t = h + h * G4_X[q], R = Math.sqrt((t - t0) * (t - t0) + rho2), e = G4_W[q] * h * Math.exp(ki * R) / R;
        re += e * Math.cos(kr * R); im -= e * Math.sin(kr * R);
      }
      out[o] = re; out[o + 1] = im; return;
    }
    const rho = Math.sqrt(rho2);
    re = Math.asinh((L - t0) / rho) + Math.asinh(t0 / rho);
    for (let q = 0; q < 8; q++) {
      const t = h + h * GL_X[q];
      const R = Math.sqrt((t - t0) * (t - t0) + rho2), e = Math.exp(ki * R);
      // (e^{-jkR} - 1)/R
      re += GL_W[q] * h * (e * Math.cos(kr * R) - 1) / R;
      im -= GL_W[q] * h * e * Math.sin(kr * R) / R;
    }
    out[o] = re; out[o + 1] = im;
  }
  /* A homogeneous medium filling all space (engine only, a test bed for buried wires): eps_c = eps_r - j 60 lambda sigma,
   * k1 = k0 sqrt(eps_c). Returns null for vacuum. Fields: eps_c (er, ei with ei <= 0), k1 / k0 (nr, ni with ni <= 0),
   * 1 / eps_c (ir, ii). */
  function mediumOf(model, lambda) {
    const md = model.medium; if (!md) return null;
    const er = +md.eps > 0 ? +md.eps : 1, ei = -60 * lambda * (+md.sigma > 0 ? +md.sigma : 0);
    if (er === 1 && ei === 0) return null;
    let [nr, ni] = csqrtE(er, ei); if (ni > 0) ni = -ni;
    const d = er * er + ei * ei;
    return { er, ei, nr, ni, ir: er / d, ii: -ei / d };
  }
  // the soil of real ground as a medium { eps, sigma } (the defaults the ground models use)
  function soilOf(g, lambda) {
    return { eps: +g.eps || 13, sigma: Number.isFinite(+g.sigma) && g.sigma !== '' && g.sigma !== undefined ? +g.sigma : 0.005 };
  }
  function csqrtE(a, b) {
    const m = Math.hypot(a, b);
    const r = Math.sqrt((m + a) / 2); let i = Math.sqrt(Math.max(0, (m - a) / 2)); if (b < 0) i = -i;
    return [r, i];
  }
  const mirror = p => [p[0], p[1], -p[2]];

  /* ---------- real ground for the impedance: complex image (Wait / Bannister) ----------
   * Lossy ground reflects roughly like a perfect mirror buried at a complex depth
   *   d = 1 / (j k0 sqrt(eps_c - 1)),   eps_c = eps_r - j 60 lambda sigma,
   * so the image of a point at height z sits at z' = -(z + 2d). Image currents and charges keep the
   * perfect-mirror signs. Good ground -> d -> 0 (perfect mirror); eps_c -> 1 -> d -> infinity (free space). */
  function complexDepth(eps, sigma, lambda) {
    const er = eps - 1, ei = -60 * lambda * sigma;            // eps_c - 1
    const m = Math.hypot(er, ei);
    if (m < 1e-9) return null;                                 // no ground at all
    let sr = Math.sqrt((m + er) / 2), si = Math.sqrt(Math.max(0, (m - er) / 2)); if (ei < 0) si = -si;
    const k0 = 2 * Math.PI / lambda;
    const gr = -k0 * si, gi = k0 * sr;                         // gamma = j k0 sqrt(eps_c - 1)
    const den = gr * gr + gi * gi;
    return [gr / den, -gi / den];                              // d = 1 / gamma
  }
  // psi of the image of piece p0-p1 at complex depth d = (dr, di), seen from r
  function psiImg(r, p0, p1, a, k, dr, di, out, o) {
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1], ez = p1[2] - p0[2];
    const L = Math.sqrt(ex * ex + ey * ey + ez * ez), h = L / 2;
    const one = (t, w) => {
      const sx = p0[0] + ex * t, sy = p0[1] + ey * t, sz = p0[2] + ez * t;
      const dx = r[0] - sx, dy = r[1] - sy, dzr = r[2] + sz + 2 * dr, dzi = 2 * di;
      const R2r = dx * dx + dy * dy + dzr * dzr - dzi * dzi + a * a, R2i = 2 * dzr * dzi;
      const m = Math.hypot(R2r, R2i);
      const Rr = Math.sqrt((m + R2r) / 2); let Ri = Math.sqrt(Math.max(0, (m - R2r) / 2)); if (R2i < 0) Ri = -Ri;
      const amp = Math.exp(k * Ri), er = amp * Math.cos(k * Rr), ei = -amp * Math.sin(k * Rr);
      const den = Rr * Rr + Ri * Ri;
      return [w * (er * Rr + ei * Ri) / den, w * (ei * Rr - er * Ri) / den];
    };
    // far pieces: one point; otherwise 8-point Gauss (the image is never singular: it lies at least |2d| away)
    const cx = r[0] - (p0[0] + p1[0]) / 2, cy = r[1] - (p0[1] + p1[1]) / 2, cz = r[2] + (p0[2] + p1[2]) / 2 + 2 * dr;
    if (cx * cx + cy * cy + cz * cz + 4 * di * di > 64 * L * L) { const v = one(0.5, L); out[o] = v[0]; out[o + 1] = v[1]; return; }
    let re = 0, im = 0;
    for (let q = 0; q < 8; q++) { const v = one(0.5 + 0.5 * GL_X[q], GL_W[q] * h); re += v[0]; im += v[1]; }
    out[o] = re; out[o + 1] = im;
  }

  /* ---------- complex LU factorisation with partial pivoting (row-major, in place) ----------
   * Factor once, then solve for as many right-hand sides as needed (sources and line ports).
   * Blocked: a panel of NB columns is factored first (the same pivots as one column at a time), then the rows to its
   * right (U12 = L11^-1 A12), then the rest of the matrix in one pass, four panel rows at a time (A22 -= L21 U12). The
   * matrix is read once per panel instead of once per column: 1.6 times as fast at 2000 unknowns. */
  function luFactor(n, Ar, Ai) {
    const piv = new Int32Array(n), NB = 64;
    for (let k0 = 0; k0 < n; k0 += NB) {
      const k1 = Math.min(n, k0 + NB);
      for (let c = k0; c < k1; c++) {
        let p = c, best = -1;
        for (let r = c; r < n; r++) { const o = r * n + c, m = Ar[o] * Ar[o] + Ai[o] * Ai[o]; if (m > best) { best = m; p = r; } }
        if (best === 0) throw new Error('Singular matrix — check that wires connect properly.');
        piv[c] = p;
        if (p !== c) {
          for (let j = 0, a = c * n, b = p * n; j < n; j++) {
            let t = Ar[a + j]; Ar[a + j] = Ar[b + j]; Ar[b + j] = t;
            t = Ai[a + j]; Ai[a + j] = Ai[b + j]; Ai[b + j] = t;
          }
        }
        const rc = c * n, pr = Ar[rc + c], pi = Ai[rc + c], pm = pr * pr + pi * pi;
        for (let r = c + 1; r < n; r++) {
          const rr = r * n, xr = Ar[rr + c], xi = Ai[rr + c];
          if (xr === 0 && xi === 0) continue;
          const fr = (xr * pr + xi * pi) / pm, fi = (xi * pr - xr * pi) / pm;
          Ar[rr + c] = fr; Ai[rr + c] = fi;            // keep the multiplier (L part)
          for (let j = c + 1; j < k1; j++) {
            const ar = Ar[rc + j], ai = Ai[rc + j];
            Ar[rr + j] -= fr * ar - fi * ai; Ai[rr + j] -= fr * ai + fi * ar;
          }
        }
      }
      if (k1 >= n) break;
      for (let i = k0 + 1; i < k1; i++) {
        const ri = i * n;
        for (let t = k0; t < i; t++) {
          const fr = Ar[ri + t], fi = Ai[ri + t];
          if (fr === 0 && fi === 0) continue;
          const rt = t * n;
          for (let j = k1; j < n; j++) { const ar = Ar[rt + j], ai = Ai[rt + j]; Ar[ri + j] -= fr * ar - fi * ai; Ai[ri + j] -= fr * ai + fi * ar; }
        }
      }
      for (let r = k1; r < n; r++) {
        const rr = r * n;
        let t = k0;
        for (; t + 3 < k1; t += 4) {
          const a0 = Ar[rr + t], b0 = Ai[rr + t], a1 = Ar[rr + t + 1], b1 = Ai[rr + t + 1];
          const a2 = Ar[rr + t + 2], b2 = Ai[rr + t + 2], a3 = Ar[rr + t + 3], b3 = Ai[rr + t + 3];
          if (a0 === 0 && b0 === 0 && a1 === 0 && b1 === 0 && a2 === 0 && b2 === 0 && a3 === 0 && b3 === 0) continue;
          const r0 = t * n, r1 = r0 + n, r2 = r1 + n, r3 = r2 + n;
          for (let j = k1; j < n; j++) {
            const u0 = Ar[r0 + j], v0 = Ai[r0 + j], u1 = Ar[r1 + j], v1 = Ai[r1 + j], u2 = Ar[r2 + j], v2 = Ai[r2 + j], u3 = Ar[r3 + j], v3 = Ai[r3 + j];
            Ar[rr + j] -= a0 * u0 - b0 * v0 + a1 * u1 - b1 * v1 + a2 * u2 - b2 * v2 + a3 * u3 - b3 * v3;
            Ai[rr + j] -= a0 * v0 + b0 * u0 + a1 * v1 + b1 * u1 + a2 * v2 + b2 * u2 + a3 * v3 + b3 * u3;
          }
        }
        for (; t < k1; t++) {
          const a0 = Ar[rr + t], b0 = Ai[rr + t];
          if (a0 === 0 && b0 === 0) continue;
          const r0 = t * n;
          for (let j = k1; j < n; j++) { const u0 = Ar[r0 + j], v0 = Ai[r0 + j]; Ar[rr + j] -= a0 * u0 - b0 * v0; Ai[rr + j] -= a0 * v0 + b0 * u0; }
        }
      }
    }
    return { n, Ar, Ai, piv };
  }
  function luSolve(F, br0, bi0) {
    const { n, Ar, Ai, piv } = F;
    const br = Float64Array.from(br0), bi = Float64Array.from(bi0);
    for (let c = 0; c < n; c++) { const p = piv[c]; if (p !== c) { let t = br[c]; br[c] = br[p]; br[p] = t; t = bi[c]; bi[c] = bi[p]; bi[p] = t; } }
    for (let c = 0; c < n; c++) {
      const vr = br[c], vi = bi[c]; if (vr === 0 && vi === 0) continue;
      for (let r = c + 1; r < n; r++) {
        const fr = Ar[r * n + c], fi = Ai[r * n + c];
        if (fr === 0 && fi === 0) continue;
        br[r] -= fr * vr - fi * vi; bi[r] -= fr * vi + fi * vr;
      }
    }
    const xr = new Float64Array(n), xi = new Float64Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let sr = br[r], si = bi[r];
      for (let j = r + 1; j < n; j++) {
        const ar = Ar[r * n + j], ai = Ai[r * n + j];
        sr -= ar * xr[j] - ai * xi[j]; si -= ar * xi[j] + ai * xr[j];
      }
      const pr = Ar[r * n + r], pi = Ai[r * n + r], pm = pr * pr + pi * pi;
      xr[r] = (sr * pr + si * pi) / pm; xi[r] = (si * pr - sr * pi) / pm;
    }
    return [xr, xi];
  }

  /* ---------- locate a feed/load gap: returns {seg, half, wireDir} ---------- */
  function locate(mesh, spec) {
    const p = parsePos(spec);
    if (!p) return null;
    const list = mesh.wireSegs[p.wire];
    if (!list || !list.length) return null;
    let si, atEnd;
    if (p.where === 'b') { si = list[0]; atEnd = false; }
    else if (p.where === 'e') { si = list[list.length - 1]; atEnd = true; }
    else {
      // node nearest the wire centre
      let tot = 0; list.forEach(s => tot += mesh.segs[s].len);
      let t = 0, best = 0, bd = Infinity;
      for (let k = 0; k < list.length - 1; k++) { t += mesh.segs[list[k]].len; const d = Math.abs(t - tot / 2); if (d < bd) { bd = d; best = k; } }
      if (list.length === 1) { si = list[0]; atEnd = false; } else { si = list[best]; atEnd = true; }
    }
    return { seg: si, half: 2 * si + (atEnd ? 1 : 0), dir: mesh.segs[si].dir };
  }

  /* basis participation in a half: returns sign (+1/-1) of flow vs. dir, or 0 */
  function partSign(b, half, dir) {
    let s = 0;
    if (b.a && b.a.half === half) s += dot(b.a.d, dir) > 0 ? 1 : -1;
    if (b.b && b.b.half === half) s += dot(b.b.d, dir) > 0 ? 1 : -1;
    return s;
  }

  /* Sommerfeld tables depend only on the soil, the frequency and their extents. The extents are rounded outward to
   * fixed steps (R by a factor 2^(1/4), angles to pi/32), so a table also serves the next calculation when wires move a
   * little (tuning, optimizing, dragging), and a result never depends on what was calculated before it. */
  const tabCache = [];
  const qUp = x => Math.pow(2, Math.ceil(4 * Math.log2(x) - 1e-9) / 4), qDown = x => Math.pow(2, Math.floor(4 * Math.log2(x) + 1e-9) / 4);
  const qTh = t => Math.min(Math.PI / 2, Math.ceil(t / (Math.PI / 32) - 1e-9) * Math.PI / 32);
  function cachedTable(kind, sctx, args, make) {
    const key = [kind, sctx.k0, sctx.k1r, sctx.k1i, sctx.G[0], sctx.G[1]].concat(args).join(',');
    const i = tabCache.findIndex(e => e.key === key);
    const e = i >= 0 ? tabCache.splice(i, 1)[0] : { key, tab: make.apply(null, args) };
    tabCache.push(e); if (tabCache.length > 6) tabCache.shift();
    return e.tab;
  }

  /* ---------- main solve ---------- */
  /* Sommerfeld remainder: for every pair of half segments (test i, source j), with unit directions u,
   *   G_ij = int_i int_j u_i . E_rem(r_i; r_j, u_j) dl dl,   E_rem from the interpolation table,
   * then Z_mn += (eta / 4 pi) (j / k) sum s s' G over the pieces of test basis m and source basis n.
   * Reciprocity makes G symmetric, so only j >= i is computed. */
  function sommerfeldFill(mesh, sctx, k, pre, Zr, Zi) {
    const { halves, bases } = mesh, Hn = halves.length, N = bases.length;
    let zmin = Infinity, zmax = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, Lmax = 0;
    halves.forEach(h => [h.p0, h.p1].forEach(p => {
      zmin = Math.min(zmin, p[2]); zmax = Math.max(zmax, p[2]);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    }));
    halves.forEach(h => { Lmax = Math.max(Lmax, h.len); });
    const rhoMax = Math.hypot(x1 - x0, y1 - y0), Rmin = Math.max(2 * zmin, 1e-4);
    const tab = cachedTable('A', sctx, [qDown(Rmin), qUp(Math.hypot(rhoMax, 2 * zmax) + 1e-6), qTh(Math.max(0.2, Math.atan2(rhoMax, Rmin)))],
      (a, b, t) => SOMM.table(sctx, a, b, t));
    mesh.sommPoints = tab.points;
    const used = new Uint8Array(Hn);
    bases.forEach(b => [b.a, b.b].forEach(pp => { if (pp) used[pp.half] = 1; }));
    const list = []; for (let h = 0; h < Hn; h++) if (used[h]) list.push(h);
    const idx = new Int32Array(Hn).fill(-1); list.forEach((h, i) => { idx[h] = i; });
    const M = list.length, Gr = new Float64Array(M * M), Gi = new Float64Array(M * M);
    const F = new Float64Array(8);
    const GQ = { 1: { x: [0], w: [2] } }; [2, 3, 4, 6].forEach(n => { GQ[n] = SOMM.gauss(n); });
    const field = (r, s, t, out) => {      // t . E at r from unit element s at source point (s carries the point)
      const dx = r[0] - s[0], dy = r[1] - s[1], rho = Math.hypot(dx, dy), Z = r[2] + s[2];
      tab.evalF(rho, Z, F);
      let cx = 1, cy = 0; if (rho > 1e-9) { cx = dx / rho; cy = dy / rho; }
      const u = s[3], v = s[4], w = s[5];
      const sr = u * cx + v * cy, sf = -u * cy + v * cx, tr = t[0] * cx + t[1] * cy, tf = -t[0] * cy + t[1] * cx, tz = t[2];
      const a1 = w * tz, a2 = w * tr - sr * tz, hr = sr * tr, hf = sf * tf;
      out[0] += a1 * F[0] + a2 * F[2] + hr * F[4] + hf * F[6];
      out[1] += a1 * F[1] + a2 * F[3] + hr * F[5] + hf * F[7];
    };
    const acc = new Float64Array(2), sp = new Float64Array(6), rp = [0, 0, 0];
    for (let a = 0; a < M; a++) {
      const hi = halves[list[a]], ui = hi.seg.dir, mi = hi.mid;
      for (let b = a; b < M; b++) {
        const hj = halves[list[b]], uj = hj.seg.dir, mj = hj.mid;
        const Rimg = Math.hypot(mi[0] - mj[0], mi[1] - mj[1], mi[2] + mj[2]), L = Math.max(hi.len, hj.len);
        const nq = Rimg > 4 * L ? 1 : Rimg > 2 * L ? 2 : Rimg > 1 * L ? 3 : Rimg > 0.5 * L ? 4 : 6;
        const g = GQ[nq];
        acc[0] = 0; acc[1] = 0;
        sp[3] = uj[0]; sp[4] = uj[1]; sp[5] = uj[2];
        for (let p = 0; p < nq; p++) {
          const tp = (1 + g.x[p]) / 2, wp = g.w[p] / 2 * hi.len;
          rp[0] = hi.p0[0] + (hi.p1[0] - hi.p0[0]) * tp; rp[1] = hi.p0[1] + (hi.p1[1] - hi.p0[1]) * tp; rp[2] = hi.p0[2] + (hi.p1[2] - hi.p0[2]) * tp;
          for (let q = 0; q < nq; q++) {
            const tq = (1 + g.x[q]) / 2, wq = g.w[q] / 2 * hj.len;
            sp[0] = hj.p0[0] + (hj.p1[0] - hj.p0[0]) * tq; sp[1] = hj.p0[1] + (hj.p1[1] - hj.p0[1]) * tq; sp[2] = hj.p0[2] + (hj.p1[2] - hj.p0[2]) * tq;
            const a0 = acc[0], a1 = acc[1];
            field(rp, sp, ui, acc);
            acc[0] = a0 + (acc[0] - a0) * wp * wq; acc[1] = a1 + (acc[1] - a1) * wp * wq;
          }
        }
        Gr[a * M + b] = Gr[b * M + a] = acc[0]; Gi[a * M + b] = Gi[b * M + a] = acc[1];
      }
    }
    // assemble: Z += pre (j/k) G  ->  Zr += -pre Gi / k, Zi += pre Gr / k
    const c = pre / k, pI = new Int32Array(2 * N).fill(-1), pS = new Float64Array(2 * N);
    bases.forEach((b, n) => [b.a, b.b].forEach((x, q) => { if (x) { pI[2 * n + q] = idx[x.half]; pS[2 * n + q] = Math.sign(dot(x.d, halves[x.half].seg.dir)); } }));
    for (let m = 0; m < N; m++) for (let qa = 0; qa < 2; qa++) {
      const oa = pI[2 * m + qa]; if (oa < 0) continue;
      const sa = pS[2 * m + qa] * c, row = m * N, oM = oa * M;
      for (let n = 0; n < N; n++) for (let qb = 0; qb < 2; qb++) {
        const ob = pI[2 * n + qb]; if (ob < 0) continue;
        const o = oM + ob, w = sa * pS[2 * n + qb];
        Zr[row + n] -= w * Gi[o]; Zi[row + n] += w * Gr[o];
      }
    }
  }

  /* The Sommerfeld remainder with wires in the soil: as sommerfeldFill, with one table per pair of media.
   *   air-air:   the existing table in (rho, z + z');
   *   soil-soil: SOMM.integSS in (rho, |z| + |z'|), its R grid on the soil wavelength;
   *   crossing:  SOMM.table3 in (rho, height, depth), always evaluated with the soil half as the source and the air
   *              half as the observer (reciprocity gives the other order, as G is symmetric).
   * Every table stores R e^{jk0R} F with R the distance to the image point (or the true distance for the crossing). */
  function sommerfeldFillBuried(mesh, sctx, k, pre, Zr, Zi, xk0) {
    const { halves, bases } = mesh, Hn = halves.length, N = bases.length;
    const used = new Uint8Array(Hn);
    bases.forEach(b => [b.a, b.b].forEach(pp => { if (pp) used[pp.half] = 1; }));
    const list = []; for (let h = 0; h < Hn; h++) if (used[h]) list.push(h);
    const idx = new Int32Array(Hn).fill(-1); list.forEach((h, i) => { idx[h] = i; });
    const soil = h => halves[h].mid[2] < 0;
    // extents per medium (heights for air, depths for soil)
    const ext = () => ({ z0: Infinity, z1: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });
    const eA = ext(), eS = ext(), eAll = ext();
    list.forEach(h => [halves[h].p0, halves[h].p1].forEach(p => {
      const z = Math.abs(p[2]);
      for (const e of [soil(h) ? eS : eA, eAll]) {
        e.z0 = Math.min(e.z0, z); e.z1 = Math.max(e.z1, z);
        e.x0 = Math.min(e.x0, p[0]); e.x1 = Math.max(e.x1, p[0]); e.y0 = Math.min(e.y0, p[1]); e.y1 = Math.max(e.y1, p[1]);
      }
    }));
    const rhoOf = e => Math.hypot(e.x1 - e.x0, e.y1 - e.y0);
    const hasA = eA.z1 > 0, hasS = eS.z1 > 0;
    const m1 = Math.hypot(sctx.k1r, sctx.k1i), lamS = 2 * Math.PI / Math.sqrt((m1 + sctx.k1r) / 2), kS = 2 * Math.PI / lamS;
    // The soil tables are coarser than the air table: their grids follow the soil wavelength and |k1| R in theta, and
    // at that spacing the feed impedance is already stable to 1e-5 (twice as fine in every direction changes it less
    // than 0.001 ohm for wires 2 cm from the surface in wet soil at 14 MHz and for buried radials at 3.6 MHz).
    // The soil-to-air table, the costliest, takes coarser steps in R (ratio 1.2, lambda/12; 0.0002 ohm) but not in theta.
    const ntS = R => Math.max(12, Math.min(48, Math.ceil(m1 ** 0.5 * R))), q = 1.15, nl = 16;
    let tA = null, tS = null, tX = null, pts = 0;
    if (hasA) {
      const Rmin = Math.max(2 * eA.z0, 1e-4), rho = rhoOf(eA);
      tA = cachedTable('A', sctx, [qDown(Rmin), qUp(Math.hypot(rho, 2 * eA.z1) + 1e-6), qTh(Math.max(0.2, Math.atan2(rho, Rmin)))],
        (a, b, t) => SOMM.table(sctx, a, b, t)); pts += tA.points;
    }
    if (hasS) {
      const Rmin = Math.max(2 * eS.z0, 1e-4), rho = rhoOf(eS), Rmax = qUp(Math.hypot(rho, 2 * eS.z1) + 1e-6);
      tS = cachedTable('S', sctx, [qDown(Rmin), Rmax, qTh(Math.max(0.2, Math.atan2(rho, Rmin)))], (a, b, t) => SOMM.table(sctx, a, b, t,
        { F: (r, Z) => SOMM.fieldsSS(sctx, SOMM.pointSS(sctx, r, Z)), lam: Math.min(lamS, 2 * Math.PI / k), nt: ntS(b), q, nl }));
      pts += tS.points;
    }
    if (hasA && hasS) {
      const Hmin = Math.max(eA.z0 + eS.z0, 1e-4), rho = rhoOf(eAll), Rmax = qUp(Math.hypot(rho, eA.z1 + eS.z1) + 1e-6);
      tX = cachedTable('X', sctx, [qDown(Hmin), Rmax, qTh(Math.max(0.2, Math.atan2(rho, Hmin))), qUp(eS.z1)],
        (a, b, t, d) => SOMM.table3(sctx, a, b, t, d, { lam: Math.min(lamS, 2 * Math.PI / k), nt: ntS(b), q: 1.2, nl: 12 }));
      pts += tX.points;
    }
    mesh.sommPoints = pts;
    const M = list.length, Gr = new Float64Array(M * M), Gi = new Float64Array(M * M);
    const F = new Float64Array(10);
    const GQ = { 1: { x: [0], w: [2] } }; [2, 3, 4, 6].forEach(n => { GQ[n] = SOMM.gauss(n); });
    // t . E at r from a unit element (direction s[3..5]) at s[0..2]; kind 0 air-air, 1 soil-soil, 2 soil source to air observer
    const field = (kind, r, s, t, out) => {
      const dx = r[0] - s[0], dy = r[1] - s[1], rho = Math.hypot(dx, dy);
      let x6r, x6i, hr0, hi0, hfr, hfi;
      if (kind === 2) { tX.evalF(rho, r[2], -s[2], F); x6r = F[4]; x6i = F[5]; hr0 = F[6]; hi0 = F[7]; hfr = F[8]; hfi = F[9]; }
      else { (kind === 0 ? tA : tS).evalF(rho, Math.abs(r[2] + s[2]), F); x6r = F[2]; x6i = F[3]; hr0 = F[4]; hi0 = F[5]; hfr = F[6]; hfi = F[7]; }
      let cx = 1, cy = 0; if (rho > 1e-9) { cx = dx / rho; cy = dy / rho; }
      const u = s[3], v = s[4], w = s[5];
      const sr = u * cx + v * cy, sf = -u * cy + v * cx, tr = t[0] * cx + t[1] * cy, tf = -t[0] * cy + t[1] * cx, tz = t[2];
      const a1 = w * tz, a2 = w * tr, a6 = -sr * tz, hr = sr * tr, hf = sf * tf;
      out[0] += a1 * F[0] + a2 * F[2] + a6 * x6r + hr * hr0 + hf * hfr;
      out[1] += a1 * F[1] + a2 * F[3] + a6 * x6i + hr * hi0 + hf * hfi;
      // validation option crossStatic 'k0': the static soil-to-air term then has k0, so its remainder gains the difference
      if (xk0 && kind === 2) { const d1 = dipX(r, s, t, kr1, ki1), d0 = dipX(r, s, t, k, 0); out[0] += d1[0] - d0[0]; out[1] += d1[1] - d0[1]; }
    };
    const m1x = Math.hypot(sctx.k1r, sctx.k1i), kr1 = Math.sqrt((m1x + sctx.k1r) / 2), ki1 = -Math.sqrt(Math.max(0, (m1x - sctx.k1r) / 2));
    // t . (k0^2 s g + tau grad grad g . s) at r from a unit element at s[0..2] along s[3..5], g = e^{-jkR}/R, k = kr + j ki
    function dipX(r, s, t, kr, ki) {
      const dx = r[0] - s[0], dy = r[1] - s[1], dz = r[2] - s[2], R = Math.hypot(dx, dy, dz), ux = dx / R, uy = dy / R, uz = dz / R;
      const e = Math.exp(ki * R), er = e * Math.cos(kr * R), ei = -e * Math.sin(kr * R), R3 = R * R * R;
      const jr = -ki * R, ji = kr * R, k2r = (kr * kr - ki * ki) * R * R, k2i = 2 * kr * ki * R * R;      // jkR, (kR)^2
      const ar = 3 + 3 * jr - k2r, ai = 3 * ji - k2i, br = 1 + jr, bi = ji;
      const ts = s[3] * t[0] + s[4] * t[1] + s[5] * t[2], tu = t[0] * ux + t[1] * uy + t[2] * uz, su = s[3] * ux + s[4] * uy + s[5] * uz;
      const cr = (ar * tu * su - br * ts) / R3, ci = (ai * tu * su - bi * ts) / R3;                    // times e^{-jkR}
      const gr = cr * er - ci * ei, gi = cr * ei + ci * er;
      return [k * k * ts * er / R + sctx.taur * gr - sctx.taui * gi, k * k * ts * ei / R + sctx.taur * gi + sctx.taui * gr];
    }
    const acc = new Float64Array(2), sp = new Float64Array(6), rp = [0, 0, 0];
    for (let a = 0; a < M; a++) {
      for (let b = a; b < M; b++) {
        let hi = halves[list[a]], hj = halves[list[b]];
        const sa = soil(list[a]), sb = soil(list[b]);
        let kind = 0, dist;
        if (sa && sb) kind = 1;
        else if (sa !== sb) { kind = 2; if (sa) { const x = hi; hi = hj; hj = x; } }   // hi: air observer, hj: soil source
        const mi = hi.mid, mj = hj.mid, ui = hi.seg.dir, uj = hj.seg.dir;
        dist = kind === 2 ? Math.hypot(mi[0] - mj[0], mi[1] - mj[1], mi[2] - mj[2]) : Math.hypot(mi[0] - mj[0], mi[1] - mj[1], mi[2] + mj[2]);
        const L = Math.max(hi.len, hj.len);
        const nq = dist > 4 * L ? 1 : dist > 2 * L ? 2 : dist > 1 * L ? 3 : dist > 0.5 * L ? 4 : 6;
        const g = GQ[nq];
        acc[0] = 0; acc[1] = 0;
        sp[3] = uj[0]; sp[4] = uj[1]; sp[5] = uj[2];
        for (let p = 0; p < nq; p++) {
          const tp = (1 + g.x[p]) / 2, wp = g.w[p] / 2 * hi.len;
          rp[0] = hi.p0[0] + (hi.p1[0] - hi.p0[0]) * tp; rp[1] = hi.p0[1] + (hi.p1[1] - hi.p0[1]) * tp; rp[2] = hi.p0[2] + (hi.p1[2] - hi.p0[2]) * tp;
          for (let q = 0; q < nq; q++) {
            const tq = (1 + g.x[q]) / 2, wq = g.w[q] / 2 * hj.len;
            sp[0] = hj.p0[0] + (hj.p1[0] - hj.p0[0]) * tq; sp[1] = hj.p0[1] + (hj.p1[1] - hj.p0[1]) * tq; sp[2] = hj.p0[2] + (hj.p1[2] - hj.p0[2]) * tq;
            const a0 = acc[0], a1 = acc[1];
            field(kind, rp, sp, ui, acc);
            acc[0] = a0 + (acc[0] - a0) * wp * wq; acc[1] = a1 + (acc[1] - a1) * wp * wq;
          }
        }
        Gr[a * M + b] = Gr[b * M + a] = acc[0]; Gi[a * M + b] = Gi[b * M + a] = acc[1];
      }
    }
    const c = pre / k, pI = new Int32Array(2 * N).fill(-1), pS = new Float64Array(2 * N);
    bases.forEach((b, n) => [b.a, b.b].forEach((x, q) => { if (x) { pI[2 * n + q] = idx[x.half]; pS[2 * n + q] = Math.sign(dot(x.d, halves[x.half].seg.dir)); } }));
    for (let m = 0; m < N; m++) for (let qa = 0; qa < 2; qa++) {
      const oa = pI[2 * m + qa]; if (oa < 0) continue;
      const sa = pS[2 * m + qa] * c, row = m * N, oM = oa * M;
      for (let n = 0; n < N; n++) for (let qb = 0; qb < 2; qb++) {
        const ob = pI[2 * n + qb]; if (ob < 0) continue;
        const o = oM + ob, w = sa * pS[2 * n + qb];
        Zr[row + n] -= w * Gi[o]; Zi[row + n] += w * Gr[o];
      }
    }
  }

  /* If a model has more unknowns than the solver allows, long passive wires (longer than one wavelength,
   * carrying no source, load or transmission line, such as a mast or a long boom) are cut into coarser
   * segments, longest first: first lambda/20, then lambda/10. Their current usually varies slowly, so this
   * mostly changes the results little, but a passive wire close to the antenna carries induced current and
   * the effect depends on that coupling; the warning gives the counts so it can be checked. Models that fit are untouched. */
  const MAX_UNKNOWNS = 2500;
  function fitMesh(model, f) {
    const mesh = buildMesh(model, f);
    if (mesh.bases.length <= MAX_UNKNOWNS) return mesh;
    const lambda = lambdaOf(f);
    const active = new Set();
    (model.sources || []).concat(model.loads || []).forEach(s => { const p = parsePos(s.pos); if (p) active.add(p.wire); });
    (model.tls || []).forEach(t => [t.p1, t.p2].forEach(x => { const p = parsePos(x); if (p) active.add(p.wire); }));
    const lenOf = w => Math.hypot(w.x2 - w.x1, w.y2 - w.y1, w.z2 - w.z1);
    // long passive wires in the air, and passive wires in the soil longer than a quarter of the wavelength there (many
    // buried radials: the soil segmentation follows its much shorter wavelength); lengths in wavelengths of the medium
    const lamS = mesh.soilLambda, inSoil = w => lamS > 0 && w.z1 + w.z2 < 0 && Math.max(w.z1, w.z2) <= GROUND_CONTACT_TOL;
    const cand = (model.wires || []).map((w, i) => { const lam = inSoil(w) ? lamS : lambda; return { i, L: lenOf(w), lam }; })
      .filter(o => !active.has(o.i) && o.L > (o.lam < lambda ? o.lam / 4 : lambda)).sort((a, b) => b.L / b.lam - a.L / a.lam);
    if (!cand.length) return mesh;
    // wires of the same length in the same medium (a set of radials) are coarsened together, so they stay alike
    const groups = [];
    cand.forEach(c => { const g = groups.find(g => Math.abs(g[0].L - c.L) < 1e-3 && g[0].lam === c.lam); if (g) g.push(c); else groups.push([c]); });
    // w3–w62 for runs of consecutive wires
    const names = ids => { const a = ids.slice().sort((x, y) => x - y), out = []; for (let k = 0; k < a.length; ) { let e = k; while (e + 1 < a.length && a[e + 1] === a[e] + 1) e++; out.push(e - k >= 2 ? 'w' + (a[k] + 1) + '–w' + (a[e] + 1) : a.slice(k, e + 1).map(x => 'w' + (x + 1)).join(', ')); k = e + 1; } return out.join(', '); };
    const segs = (model.wires || []).map(w => w.seg), done = [];
    for (const per of [20, 10]) {
      for (const g of groups) {
        g.forEach(c => { segs[c.i] = Math.max(2, Math.ceil(c.L / (c.lam / per))); if (!done.includes(c.i)) done.push(c.i); });
        const m2 = Object.assign({}, model, { wires: model.wires.map((w, i) => (segs[i] === w.seg ? w : Object.assign({}, w, { seg: segs[i] }))) });
        const mesh2 = buildMesh(m2, f);
        if (mesh2.bases.length <= MAX_UNKNOWNS) {
          const counts = [...new Set(done.map(i => mesh2.wireSegs[i].length))], many = done.length > 1;
          mesh2.warnings.push('To stay within ' + MAX_UNKNOWNS + ' unknowns, the ' + (cand.some(c => c.lam < lambda) ? '' : 'long ') + 'passive wire' + (many ? 's ' : ' ') +
            names(done) + ' (no source, load or line on ' + (many ? 'them' : 'it') + ') ' + (many ? 'were' : 'was') +
            ' cut into coarser segments, about λ/' + per + ' at ' + f + ' MHz' + (done.some(i => cand.find(c => c.i === i).lam < lambda) ? ' (in the soil: of the wavelength there)' : '') + ' (' +
            (counts.length === 1 ? counts[0] + ' segments' + (many ? ' each' : '') : done.map(i => 'w' + (i + 1) + ': ' + mesh2.wireSegs[i].length + ' segments').join(', ')) +
            '). This usually changes the results little, but a passive wire close to the antenna carries induced current. To check, set Seg on those wires to these counts, then try finer counts on one wire at a time and compare impedance and gain.');
          return mesh2;
        }
      }
    }
    return mesh;
  }

  /* Junctions the geometry suggests but the mesh may not have (after Joeri Van Dooren, PR #24). Points join only where
     they round to the same 0.01 mm, and a point inside a wire is a node only at some segment counts, so:
     - a wire end lying on another wire is joined only if that wire has a node there;
     - with automatic segmentation (Seg 0 or less) such a node moves with the frequency, so a join can open in a sweep;
     - wire ends, or wires crossing, closer than their two radii (at least 1 mm) but not at the same point are not joined.
     Checked on the mesh that is solved, so a join that coarsening removed is caught too. Wires generated from the same
     kind of object (a house) are not checked against each other. Geometry cannot tell an intended gap or an insulated
     crossing from a slip: the warnings name places to look. */
  function junctionWarnings(mesh, model) {
    const { segs, nodes, wireSegs } = mesh, wires = model.wires || [], nW = wireSegs.length, out = [];
    if (nW > 3000) return out;
    const gen = i => wires[i] && wires[i].obj != null;
    const W = [];
    for (let i = 0; i < nW; i++) {
      const l = wireSegs[i]; if (!l.length) continue;
      const a = segs[l[0]].p0, b = segs[l[l.length - 1]].p1, r = segs[l[0]].a, L = len(sub(b, a));
      W.push({ i, a, b, r, L, n0: segs[l[0]].n0, n1: segs[l[l.length - 1]].n1, auto: !((wires[i] || {}).seg > 0),
        lo: [0, 1, 2].map(k => Math.min(a[k], b[k]) - Math.max(r, 0.0005)), hi: [0, 1, 2].map(k => Math.max(a[k], b[k]) + Math.max(r, 0.0005)) });
    }
    // a centre node that a source, load or line keeps at every segmentation
    const sure = new Set();
    (model.sources || []).concat(model.loads || []).map(x => x.pos).concat(...(model.tls || []).map(t => [t.p1, t.p2])).forEach(x => { const q = parsePos(x); if (q && q.where === 'c') sure.add(q.wire); });
    const on = (ni, w) => nodes[ni].inc.some(e => segs[e.seg].wire === w);
    // two nodes joined through a short wire (a feed gap) are not a miss
    const linked = (n0, n1, reach) => nodes[n0].inc.some(e => { const sg = segs[e.seg], m = sg.n0 === n0 ? sg.n1 : sg.n0; return sg.len <= reach && (m === n1 || nodes[m].inc.some(f => { const s2 = segs[f.seg]; return s2.len <= reach && (s2.n0 === n1 || s2.n1 === n1); })); });
    const mm = d => (d * 1000 < 0.1 ? (d * 1000).toFixed(3) : (d * 1000).toFixed(2));
    const xyz = q => [q[0], q[1], q[2] - (mesh.H || 0)].map(v => +(+v).toFixed(4)).join(', ');
    const open = [], moving = [], near = [], cross = [], seenEnds = new Set();
    const box = (A, B) => A.lo[0] <= B.hi[0] && B.lo[0] <= A.hi[0] && A.lo[1] <= B.hi[1] && B.lo[1] <= A.hi[1] && A.lo[2] <= B.hi[2] && B.lo[2] <= A.hi[2];
    for (let x = 0; x < W.length; x++) for (let y = x + 1; y < W.length; y++) {
      const A = W[x], B = W[y];
      if ((gen(A.i) && gen(B.i)) || !box(A, B)) continue;
      const thr = Math.max(A.r + B.r, 0.001);
      // wire ends close to each other
      for (const na of [A.n0, A.n1]) for (const nb of [B.n0, B.n1]) {
        if (na === nb) continue;
        const d = len(sub(nodes[na].p, nodes[nb].p)), k = Math.min(na, nb) + ',' + Math.max(na, nb);
        if (d > thr || seenEnds.has(k) || linked(na, nb, thr)) continue;
        seenEnds.add(k); near.push('w' + (A.i + 1) + (na === A.n0 ? 'b' : 'e') + ' and w' + (B.i + 1) + (nb === B.n0 ? 'b' : 'e') + ' (' + mm(d) + ' mm)');
      }
      // a wire end lying on the other wire, away from its ends
      for (const [E, H] of [[A, B], [B, A]]) for (const ne of [E.n0, E.n1]) {
        const q = nodes[ne].p, d = sub(H.b, H.a), t = dot(sub(q, H.a), d) / (H.L * H.L);
        if (t * H.L <= thr || (1 - t) * H.L <= thr) continue;
        const dist = len(sub(q, add(H.a, scl(d, t))));
        if (dist > thr) continue;
        const lab = 'w' + (E.i + 1) + (ne === E.n0 ? 'b' : 'e') + ' on w' + (H.i + 1);
        if (!on(ne, H.i)) open.push(lab + ' (at ' + xyz(q) + ')');
        else if (H.auto && !(sure.has(H.i) && Math.abs(t - 0.5) < 1e-6)) moving.push(lab);
      }
      // wires crossing away from their ends
      const c = (() => {
        const d1 = sub(A.b, A.a), d2 = sub(B.b, B.a), r0 = sub(A.a, B.a), a = dot(d1, d1), e = dot(d2, d2), b = dot(d1, d2), cc = dot(d1, r0), ff = dot(d2, r0), den = a * e - b * b;
        if (den <= 1e-12 * a * e) return null;   // parallel: the close-wire check covers them
        const sP = (b * ff - cc * e) / den, tQ = (a * ff - b * cc) / den;
        if (sP * A.L <= thr || (1 - sP) * A.L <= thr || tQ * B.L <= thr || (1 - tQ) * B.L <= thr) return null;
        const P = add(A.a, scl(d1, sP)), Q = add(B.a, scl(d2, tQ));
        return { P, d: len(sub(P, Q)) };
      })();
      if (c && c.d <= thr) {
        const shared = nodes.some((nd, ni) => len(sub(nd.p, c.P)) <= thr && on(ni, A.i) && on(ni, B.i));
        const lab = 'w' + (A.i + 1) + ' × w' + (B.i + 1);
        if (!shared) cross.push(lab + ' (at ' + xyz(c.P) + ')');
        else if (A.auto || B.auto) moving.push(lab);
      }
    }
    const few = a => a.slice(0, 6).join(', ') + (a.length > 6 ? ' and ' + (a.length - 6) + ' more' : '');
    if (open.length) out.push('Not joined: ' + few(open) + '. A wire end that lies on another wire is joined only where that wire has a segment end, and here it has none, so the end is open, as if the wires did not touch. Split the other wire at that point (two wires meeting there); if they should not touch, move the end off the wire.');
    if (moving.length) out.push('Joined only by chance of the segmentation: ' + few(moving) + '. The join falls on a segment end inside a wire with automatic segmentation (Seg 0 or less), which moves with the frequency, so at other frequencies, as in a sweep, the wires can come apart. Split the wire at that point, or give it a fixed segment count that keeps a segment end there.');
    if (near.length) out.push('Wire ends close together but not joined: ' + few(near) + '. Points are joined only where their coordinates agree to 0.01 mm. If they should connect, give them the same coordinates; an intended gap needs no change.');
    if (cross.length) out.push('Wires crossing without a junction: ' + few(cross) + '. They have no common segment end there, so they are not connected. If they should be, split both at the crossing; an insulated crossing should be modelled with the wires a little apart.');
    return out;
  }

  /* Wires below the ground surface. Wholly buried wires are solved over real ground with the Sommerfeld model
   * (buried-wire integrals, plans/buried-radials.md phase 2). Wires crossing the surface, and wires touching it while
   * others are buried, come in phase 3; every other ground model refuses buried wires. */
  function sommGround(g) { return g && g.type === 2 && (g.nf === undefined || g.nf === '' || g.nf === 'sommerfeld'); }
  // a model with wires in the soil: real ground and any wire end below the surface
  function soilModel(model) {
    const g = model.ground; if (!g || g.type !== 2) return false;
    const h = +g.height || 0;
    return (model.wires || []).some(w => w.z1 + h <= -GROUND_CONTACT_TOL || w.z2 + h <= -GROUND_CONTACT_TOL);
  }
  function checkGroundGeometry(model) {
    if (!model.ground || !(model.ground.type > 0)) return;
    const height = +model.ground.height || 0, g = model.ground, T = GROUND_CONTACT_TOL;
    const z = v => v + height, below = v => z(v) <= -T, onSurf = v => Math.abs(z(v)) < T;
    const i = model.wires.findIndex(w => below(w.z1) || below(w.z2));
    if (i === -1) return;
    if (!sommGround(g)) {
      if (below(model.wires[i].z1) && below(model.wires[i].z2)) throw new Error('Wire ' + (i + 1) + ' lies below ground after the height offset. Wires in the soil are solved only over real ground with the Sommerfeld model for the impedance; with this ground model they are unsupported.');
      throw new Error('Wire ' + (i + 1) + ' extends below ground after the height offset. Wires in or through the soil are solved only over real ground with the Sommerfeld model for the impedance; with this ground model they are unsupported.');
    }
    // With wires in the soil, a point on the surface must join wires on both sides of it: thin-wire theory cannot put
    // a wire in the surface itself, or end one there (it would need the perfect mirror, which cannot be mixed in).
    const key = (x, y) => Math.round(x / 1e-5) + ',' + Math.round(y / 1e-5);
    const sides = new Map(), seen = (x, y, side, i) => { const k = key(x, y); if (!sides.has(k)) sides.set(k, { air: false, soil: false, wire: i }); sides.get(k)[side] = true; };
    model.wires.forEach((w, i) => {
      // an end off the surface but closer to it than the wire's radius: the wire would cut through the surface there
      const r = Math.abs(+w.r) || 0;
      for (const v of [w.z1, w.z2]) if (!onSurf(v) && Math.abs(z(v)) < r) throw new Error('Wire ' + (i + 1) + ' ends ' + +(Math.abs(z(v)) * 1000).toPrecision(2) + ' mm ' + (z(v) < 0 ? 'below' : 'above') + ' the ground surface, closer than its radius (' + +(r * 1000).toPrecision(3) + ' mm), while the model has wires in the soil. Put that end on the surface (to join a wire on the other side) or move it at least a radius away.');
      if (onSurf(w.z1) && onSurf(w.z2)) throw new Error('Wire ' + (i + 1) + ' lies in the ground surface. A thin wire cannot run in the surface itself: raise it a little above the ground or bury it a little (a few millimetres to centimetres; the closer to the surface, the finer the segments it needs).');
      const ends = [[w.x1, w.y1, w.z1], [w.x2, w.y2, w.z2]];
      ends.forEach((e, k) => { if (onSurf(e[2])) { const o = ends[1 - k]; seen(e[0], e[1], z(o[2]) > 0 ? 'air' : 'soil', i); } });
      if ((below(w.z1) && z(w.z2) >= T) || (below(w.z2) && z(w.z1) >= T)) {
        const t = z(w.z1) / (z(w.z1) - z(w.z2)), x = w.x1 + (w.x2 - w.x1) * t, y = w.y1 + (w.y2 - w.y1) * t;
        seen(x, y, 'air', i); seen(x, y, 'soil', i);
      }
    });
    for (const v of sides.values()) if (!(v.air && v.soil)) throw new Error('Wire ' + (v.wire + 1) + ' ends on the ground surface ' + (v.air ? 'from above' : 'from below') + ' while the model has wires in the soil. ' + (v.air ? 'A wire standing on the ground needs a connection into the soil: continue it below the surface (a ground rod or buried radials joined to it), or raise it a little.' : 'Bury it a little deeper, or continue it above the surface.'));
  }

  /* ---------- boom correction ----------
   * An element mounted through a metal boom resonates as if it were shorter than it is, so it must be cut longer
   * than its free-space length. DL6WU's measurements, curve-fitted by G3SEK: for a round boom bonded to the element,
   * the correction to the total element length is BC * boom diameter with
   *   BC = 733 B (0.055 - B) - 504 B (0.03 - B),  B = boom diameter in wavelengths (valid up to about 0.055),
   * and about half of that for an element insulated from the boom. The element length is not a parameter.
   * Sommerwire takes the entered lengths as built (through the boom) and shortens each element electrically by the
   * correction, so the boom itself is not drawn. Elements are straight open chains of wires square to the boom. */
  function straightGroups(wires) {
    const key = (x, y, z) => Math.round(x / 1e-5) + ',' + Math.round(y / 1e-5) + ',' + Math.round(z / 1e-5);
    const ends = new Map(), add = (k, i, e) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push([i, e]); };
    const ok = wires.map(w => Math.hypot(w.x2 - w.x1, w.y2 - w.y1, w.z2 - w.z1) > 0);
    wires.forEach((w, i) => { if (!ok[i]) return; add(key(w.x1, w.y1, w.z1), i, 0); add(key(w.x2, w.y2, w.z2), i, 1); });
    const dirOf = w => { const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1, w.z2 - w.z1); return [(w.x2 - w.x1) / L, (w.y2 - w.y1) / L, (w.z2 - w.z1) / L]; };
    const seen = new Set(), groups = [];
    wires.forEach((w0, i0) => {
      if (!ok[i0] || seen.has(i0)) return;
      const d0 = dirOf(w0), members = [i0]; seen.add(i0); let straight = true;
      const queue = [i0];
      while (queue.length) {
        const i = queue.pop(), w = wires[i];
        for (const k of [key(w.x1, w.y1, w.z1), key(w.x2, w.y2, w.z2)]) {
          const at = ends.get(k);
          if (at.length > 2) straight = false;
          for (const [j] of at) if (!seen.has(j)) {
            seen.add(j); members.push(j); queue.push(j);
            const d = dirOf(wires[j]); if (Math.abs(Math.abs(d[0] * d0[0] + d[1] * d0[1] + d[2] * d0[2]) - 1) > 1e-6) straight = false;
          }
        }
      }
      if (straight) groups.push({ members, dir: d0 });
    });
    return groups;
  }
  function boomFraction(B) { return 733 * B * (0.055 - B) - 504 * B * (0.03 - B); }
  function applyBoom(model, f) {
    const bm = model.boom;
    if (!bm || !(+bm.d > 0) || !(bm.mount === 'bonded' || bm.mount === 'insulated')) return model;
    const lambda = lambdaOf(f), D = +bm.d / 1000, B = D / lambda;
    const axis = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[bm.axis] || [1, 0, 0];
    const notes = [];
    let frac = boomFraction(Math.min(B, 0.055));
    if (B > 0.055) notes.push('The boom is ' + B.toFixed(3) + ' λ thick, beyond the 0.055 λ the DL6WU/G3SEK correction covers; the correction for 0.055 λ was used.');
    if (bm.mount === 'insulated') frac *= 0.5;
    const corr = Math.max(0, frac * D);          // metres off the total element length
    if (!(corr > 0)) return model;
    const m = Object.assign({}, model, { wires: model.wires.map(w => Object.assign({}, w)) });
    const done = [];
    for (const g of straightGroups(model.wires)) {
      if (Math.abs(g.dir[0] * axis[0] + g.dir[1] * axis[1] + g.dir[2] * axis[2]) > 0.05) continue;   // not square to the boom
      // the two outer ends of the chain: the extreme projections on its direction
      let lo = Infinity, hi = -Infinity;
      const proj = (x, y, z) => x * g.dir[0] + y * g.dir[1] + z * g.dir[2];
      g.members.forEach(i => { const w = model.wires[i]; for (const t of [proj(w.x1, w.y1, w.z1), proj(w.x2, w.y2, w.z2)]) { lo = Math.min(lo, t); hi = Math.max(hi, t); } });
      if (hi - lo <= 2 * corr) continue;
      const moveEnd = (w, e, sgn) => { const k = e ? ['x2', 'y2', 'z2'] : ['x1', 'y1', 'z1']; k.forEach((c, q) => { w[c] += sgn * g.dir[q] * corr / 2; }); };
      g.members.forEach(i => {
        const w0 = model.wires[i], w = m.wires[i];
        if (Math.abs(proj(w0.x1, w0.y1, w0.z1) - lo) < 1e-6) moveEnd(w, 0, 1); else if (Math.abs(proj(w0.x1, w0.y1, w0.z1) - hi) < 1e-6) moveEnd(w, 0, -1);
        if (Math.abs(proj(w0.x2, w0.y2, w0.z2) - lo) < 1e-6) moveEnd(w, 1, 1); else if (Math.abs(proj(w0.x2, w0.y2, w0.z2) - hi) < 1e-6) moveEnd(w, 1, -1);
      });
      done.push(g.members.slice().sort((a, b) => a - b)[0]);
    }
    if (done.length) notes.push('Boom correction (' + (bm.mount === 'insulated' ? 'insulated' : 'bonded') + ' through a ' + (+bm.d) + ' mm boom): ' + done.length + ' element' + (done.length > 1 ? 's' : '') + ' (starting at ' + done.slice(0, 6).map(i => 'w' + (i + 1)).join(', ') + (done.length > 6 ? ' …' : '') + ') solved ' + (corr * 1000).toFixed(1) + ' mm shorter than drawn, so the lengths you entered are the lengths to cut.');
    else notes.push('Boom correction is on, but no straight element square to the ' + (bm.axis || 'x').toUpperCase() + ' axis was found.');
    m._boomNotes = notes;
    return m;
  }

  /* The impedances between the source gaps (after an idea of Joeri Van Dooren, PR #28): one more solve per source
     with 1 V across its gap and the others shorted gives the admittance matrix Y (I = Y V, any load at a gap
     included); its inverse Z gives the voltages a wanted set of currents needs, V = Z I. Not with transmission lines:
     their ports make the sources part of a network. */
  function sourceMatrix(fac, N, srcs, P) {
    const specs = srcs.map(s => s.spec), n = srcs.length;
    if (P) return { specs, note: 'Not with transmission lines in the model: they connect the sources into one network.' };
    const yr = new Float64Array(n * n), yi = new Float64Array(n * n);
    srcs.forEach((sj, j) => {
      const [xr, xi] = luSolve(fac, sj.sg, new Float64Array(N));
      srcs.forEach((si, i) => { let a = 0, b = 0; for (let q = 0; q < N; q++) if (si.sg[q]) { a += si.sg[q] * xr[q]; b += si.sg[q] * xi[q]; } yr[i * n + j] = a; yi[i * n + j] = b; });
    });
    try {
      const F = luFactor(n, Float64Array.from(yr), Float64Array.from(yi)), zr = new Float64Array(n * n), zi = new Float64Array(n * n);
      for (let j = 0; j < n; j++) {
        const e = new Float64Array(n); e[j] = 1;
        const [cr, ci] = luSolve(F, e, new Float64Array(n));
        for (let i = 0; i < n; i++) { zr[i * n + j] = cr[i]; zi[i * n + j] = ci[i]; }
      }
      if (![...zr, ...zi].every(Number.isFinite) || Math.max(...zr.map(Math.abs), ...zi.map(Math.abs)) > 1e12) throw new Error();
      return { specs, yr, yi, zr, zi };
    } catch (e) { return { specs, yr, yi, note: 'Two sources share a feed gap, so the impedances between them are not defined.' }; }
  }
  /* The voltages for wanted currents I (one [re, im] per source, in the order of zmat.specs), and with them each
     source's drive impedance and power (peak phasors, so P = Re(V I*)/2; negative: the source takes power back). */
  function voltagesFor(zmat, I) {
    const n = zmat.specs.length, top = Math.max(...I.map(c => Math.hypot(c[0], c[1])));
    return I.map((_, i) => {
      let vr = 0, vi = 0;
      for (let j = 0; j < n; j++) { const a = zmat.zr[i * n + j], b = zmat.zi[i * n + j]; vr += a * I[j][0] - b * I[j][1]; vi += a * I[j][1] + b * I[j][0]; }
      const [ir, ii] = I[i], d = ir * ir + ii * ii, on = Math.sqrt(d) > 1e-9 * top;
      return { Vr: vr, Vi: vi, R: on ? (vr * ir + vi * ii) / d : null, X: on ? (vi * ir - vr * ii) / d : null, P: 0.5 * (vr * ir + vi * ii) };
    });
  }
  function solve(model, f, opts) {
    checkGroundGeometry(model);
    model = applyBoom(model, f);
    const mesh = fitMesh(model, f);
    if (model._boomNotes) mesh.warnings.push(...model._boomNotes);
    mesh.warnings.push(...junctionWarnings(mesh, model));
    const { segs, nodes, halves, bases, hasGround } = mesh;
    const N = bases.length;
    if (!segs.length) throw new Error('No wires defined.');
    if (!N) throw new Error('No connected current paths — every wire has two free ends and no source can drive it.');
    if (N > MAX_UNKNOWNS) throw new Error('Model too large (' + N + ' unknowns, maximum ' + MAX_UNKNOWNS + '), even with long passive wires cut into λ/10 segments. Reduce segment density.');
    const k = 2 * Math.PI / mesh.lambda;
    const omega = 2 * Math.PI * f * 1e6;
    const S = segs.length, Hn = halves.length;
    // a homogeneous medium around everything (engine only, the test bed for buried wires): kernel with k1 = k0 sqrt(eps_c),
    // charge potentials over eps_c; mu is mu0 everywhere, so the vector-potential term keeps k0
    const med = mediumOf(model, mesh.lambda);
    if (med && hasGround) throw new Error('A medium around the antenna can only be combined with free space (no ground) for now.');
    const k1r = med ? k * med.nr : k, k1i = med ? k * med.ni : 0;

    // Kernel tables are built one row at a time: all half pieces seen from a node, and all segments
    // seen from a test point. Bases are ordered by node and run along the wires, so rows are reused.
    const nNodes = nodes.length;
    const pt = i => (i < nNodes ? nodes[i].p : segs[i - nNodes].mid);
    const segM0 = segs.map(s => mirror(s.p0)), segM1 = segs.map(s => mirror(s.p1));
    // real ground (type 2): complex image unless the perfect mirror (as MININEC) was chosen
    const gnd = model.ground || {};
    // real ground (type 2) for the impedance: Sommerfeld (default), complex image, or perfect mirror (as MININEC)
    const wantSomm = hasGround && gnd.type === 2 && (gnd.nf === undefined || gnd.nf === '' || gnd.nf === 'sommerfeld' || gnd.nf === 'somm-pec-test');
    const wantComplex = hasGround && gnd.type === 2 && gnd.nf === 'complex';
    const earthed = new Set();
    // Structures connected to a ground node (found through the wire junctions). If there are any, the whole
    // model uses the perfect image: a perfect image for some wires and a complex one for others is not
    // energy-consistent (the feed resistance can even go negative), and a complex image cannot carry current
    // into the soil.
    {
      const par = nodes.map((_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
      segs.forEach(sg => { const a = find(sg.n0), b = find(sg.n1); if (a !== b) par[a] = b; });
      const gc = new Set(); nodes.forEach((nd, i) => { if (nd.ground) gc.add(find(i)); });
      if (gc.size) segs.forEach(sg => { if (gc.has(find(sg.n0))) earthed.add(sg.wire); });
    }
    if ((wantComplex || wantSomm) && earthed.size) mesh.warnings.push('Wires touching the ground (' + [...earthed].map(w => 'w' + (w + 1)).slice(0, 6).join(', ') + (earthed.size > 6 ? ' …' : '') + '): the impedance is solved over perfect ground for the whole model, as MMANA does, because the complex image cannot carry current into the soil and mixing the two images is not energy-consistent. The far field still uses the real ground. Ground loss at those wires is only the load you place at their base (house downpipes include their earth resistance). This applies even to a wire far away or not connected to the antenna: if such a wire is not part of what you want to model, raise it off the ground or remove it.');
    const cdepth = wantComplex ? complexDepth(+gnd.eps || 13, Number.isFinite(+gnd.sigma) && gnd.sigma !== '' ? +gnd.sigma : 0.005, mesh.lambda) : null;
    const noImage = wantComplex && !cdepth;
    const allPec = earthed.size > 0;
    const somm = wantSomm && !allPec;
    // wires in the soil (checkGroundGeometry allows them only with Sommerfeld, wholly below and with nothing touching)
    const buried = somm && segs.some(sg => sg.mid[2] < 0);
    // validation only (validation/buried-cross.test.js): the static soil-to-air term with k0 instead of k1, its difference
    // moved into the remainder; the result must not depend on this choice
    const xk0 = !!(buried && opts && opts.crossStatic === 'k0');
    // Sommerfeld ground: quasi-static image (perfect-mirror geometry scaled by Gamma) plus the tabulated remainder
    let gR = 1, gI = 0, sctx = null;
    if (somm) {
      const epsr = +gnd.eps || 13, epsi = 60 * mesh.lambda * (Number.isFinite(+gnd.sigma) && gnd.sigma !== '' ? +gnd.sigma : 0.005);
      sctx = SOMM.context(k, epsr, epsi, gnd.nf === 'somm-pec-test' ? 'pec' : undefined);
      gR = sctx.G[0]; gI = sctx.G[1];
    }
    if (cdepth && !allPec) {
      // the single complex image is an approximation that degrades toward the soil: for a 20 m dipole it reads
      // 0.7 dB too high at 0.14 lambda, 3.5 dB at 0.05 lambda and 5.9 dB at 0.014 lambda (against Sommerfeld)
      const lowW = new Set(); segs.forEach(sg => { if (Math.min(sg.p0[2], sg.p1[2]) < 0.2 * mesh.lambda) lowW.add(sg.wire); });
      if (lowW.size) mesh.warnings.push('Wires ' + [...lowW].map(w => 'w' + (w + 1)).slice(0, 6).join(', ') + (lowW.size > 6 ? ' …' : '') + ' run less than 0.2 λ (' + (0.2 * mesh.lambda).toFixed(1) + ' m) above real ground. The complex image underestimates ground loss there, so the feed resistance comes out too low and the gain too high (for a 20 m dipole about 0.7 dB at 3 m, 3.5 dB at 1 m), and very close to the soil the resistance can even go negative. Choose Sommerfeld for the impedance over real ground.');
    }
    /* Insulated wire, charge form. The sheath (radius a to b = a + t, eps_ins) replaces the surrounding medium
     * (eps_out: 1 in air, eps_c in a medium) close to the wire, so a line charge q sees an extra potential across it,
     *   dphi = q ln(b/a) / (2 pi eps0) (1/eps_ins - 1/eps_out),
     * added at the segment's own midpoint as dpsi = 2 (eps_out/eps_ins - 1) ln(b/a) in psi units (charge over eps_out).
     * The series form below follows from this one by assuming the current varies as e^{-jkz} with k of the outer
     * medium. In air that holds well (the propagation constants of the two agree within 0.1 %), but in soil the current
     * on an insulated wire travels much more as in the insulation: for 1 mm of PE on a 1 mm wire in average soil
     * (7.1 MHz) the series form gives a sixth of the attenuation of the exact mode, the charge form agrees with it
     * (validation/medium.test.js). On a finite antenna in air the charge form also handles the charge piling up at the
     * ends and at the feed, so it shortens a dipole a little more (1 mm PE on a 10 m dipole: resonance 14.15 instead of
     * 14.19 MHz). It is the default since 1.16.0; ins.mode 'series' keeps the series form for comparison. */
    let insQ = null;
    {
      const ins = model.ins;
      if (ins && +ins.t > 0 && +ins.er >= 1 && (med || buried || ins.mode !== 'series')) {
        const er = +ins.er, td = +ins.tand > 0 ? +ins.tand : 0, dd = er * (1 + td * td);
        // 1/eps_ins = (1 + j td) / dd;  eps_out / eps_ins
        const oR = med ? med.er : 1, oI = med ? med.ei : 0, qR = (oR - oI * td) / dd, qI = (oR * td + oI) / dd;
        const set = Array.isArray(ins.wires) ? new Set(ins.wires) : null;
        const dr = new Float64Array(S), di = new Float64Array(S), lnba = new Float64Array(S);
        // a buried segment has the soil outside its sheath
        const sR = buried ? (sctx.er - sctx.eim * td) / dd : 0, sI = buried ? (sctx.er * td + sctx.eim) / dd : 0;
        segs.forEach((sg, q) => {
          if (set && !set.has(sg.wire)) return;
          const l = Math.log((sg.a + ins.t / 1000) / sg.a); lnba[q] = l;
          const soil = buried && sg.mid[2] < 0;
          dr[q] = 2 * ((soil ? sR : qR) - 1) * l; di[q] = 2 * (soil ? sI : qI) * l;
        });
        insQ = { dr, di, lnba, imInv: td / dd };
      }
    }
    const halfM0 = halves.map(h => mirror(h.p0)), halfM1 = halves.map(h => mirror(h.p1));
    let hNode = -1;
    const hRow = new Float64Array(Hn * 2), hRowI = hasGround ? new Float64Array(Hn * 2) : null;
    function halfRow(ni) {
      if (ni === hNode) return;
      hNode = ni; const r = nodes[ni].p;
      for (let hh = 0; hh < Hn; hh++) {
        const hv = halves[hh];
        if (med) psiC(r, hv.p0, hv.p1, hv.seg.a, k1r, k1i, hRow, 2 * hh); else psi(r, hv.p0, hv.p1, hv.seg.a, k, hRow, 2 * hh);
        if (hasGround) { const pec = allPec; if (cdepth && !pec) psiImg(r, hv.p0, hv.p1, hv.seg.a, k, cdepth[0], cdepth[1], hRowI, 2 * hh); else if (noImage && !pec) { hRowI[2 * hh] = 0; hRowI[2 * hh + 1] = 0; } else psi(r, halfM0[hh], halfM1[hh], hv.seg.a, k, hRowI, 2 * hh); }
      }
    }
    const fullCache = new Map();
    function fullRow(pi) {
      let e = fullCache.get(pi); if (e) return e;
      const r = pt(pi), row = new Float64Array(S * 2), rowI = hasGround ? new Float64Array(S * 2) : null;
      for (let q = 0; q < S; q++) {
        const sg = segs[q];
        if (med) psiC(r, sg.p0, sg.p1, sg.a, k1r, k1i, row, 2 * q); else psi(r, sg.p0, sg.p1, sg.a, k, row, 2 * q);
        if (hasGround) { const pec = allPec; if (cdepth && !pec) psiImg(r, sg.p0, sg.p1, sg.a, k, cdepth[0], cdepth[1], rowI, 2 * q); else if (noImage && !pec) { rowI[2 * q] = 0; rowI[2 * q + 1] = 0; } else psi(r, segM0[q], segM1[q], sg.a, k, rowI, 2 * q); }
      }
      // insulation (charge form): the extra potential of a segment's own charge across its sheath, at its own midpoint
      if (insQ && pi >= nNodes) { const q = pi - nNodes; row[2 * q] += insQ.dr[q]; row[2 * q + 1] += insQ.di[q]; }
      e = [row, rowI]; fullCache.set(pi, e);
      if (fullCache.size > 8) fullCache.delete(fullCache.keys().next().value);
      return e;
    }
    const bH = new Int32Array(N * 2).fill(-1), bS = new Int32Array(N * 2), bC = new Float64Array(N * 2), bD = new Float64Array(N * 6);
    bases.forEach((b, n) => [b.a, b.b].forEach((pp, q) => {
      if (!pp) return;
      bH[2 * n + q] = pp.half; bS[2 * n + q] = pp.seg; bC[2 * n + q] = pp.c;
      bD[6 * n + 3 * q] = pp.d[0]; bD[6 * n + 3 * q + 1] = pp.d[1]; bD[6 * n + 3 * q + 2] = pp.d[2];
    }));

    const Zr = new Float64Array(N * N), Zi = new Float64Array(N * N);
    const pre = ETA / (4 * Math.PI);
    if (buried) fillBuried();
    // (with buried wires, fillBuried has done this part)
    for (let m = 0, mEnd = buried ? 0 : N; m < mEnd; m++) {
      const bm = bases[m];
      halfRow(bm.node);
      const t = add(scl(bm.a.d, segs[bm.a.seg].len / 2), bm.b ? scl(bm.b.d, segs[bm.b.seg].len / 2) : [0, 0, 0]);
      const tx = t[0], ty = t[1], tz = t[2];
      const [FA, FAi] = fullRow(nNodes + bm.a.seg);
      const [FB, FBi] = fullRow(bm.b ? nNodes + bm.b.seg : bm.node);
      const row = m * N;
      for (let n = 0; n < N; n++) {
        // vector potential jk t_m . sum d psi_half(P_m) and scalar potential (1/jk) sum c [psi(pb) - psi(pa)]
        let ar = 0, ai = 0, sr = 0, si = 0, iar = 0, iai = 0, isr = 0, isi = 0;
        for (let q = 0; q < 2; q++) {
          const hh = bH[2 * n + q]; if (hh < 0) continue;
          const od = 6 * n + 3 * q, dx = bD[od], dy = bD[od + 1], dz = bD[od + 2];
          const td = tx * dx + ty * dy + tz * dz;
          ar += td * hRow[2 * hh]; ai += td * hRow[2 * hh + 1];
          const s2 = 2 * bS[2 * n + q], c = bC[2 * n + q];
          sr += c * (FB[s2] - FA[s2]); si += c * (FB[s2 + 1] - FA[s2 + 1]);
          if (hasGround) {
            // image current (-Jx, -Jy, Jz), image charge negated
            const ti = -tx * dx - ty * dy + tz * dz;
            iar += ti * hRowI[2 * hh]; iai += ti * hRowI[2 * hh + 1];
            isr -= c * (FBi[s2] - FAi[s2]); isi -= c * (FBi[s2 + 1] - FAi[s2 + 1]);
          }
        }
        let zr, zi;
        if (med) { zr = pre * (-k * ai + (si * med.ir + sr * med.ii) / k); zi = pre * (k * ar + (si * med.ii - sr * med.ir) / k); }
        else { zr = pre * (-k * ai + si / k); zi = pre * (k * ar - sr / k); }
        if (hasGround) {
          const yr = pre * (-k * iai + isi / k), yi = pre * (k * iar - isr / k);
          zr += gR * yr - gI * yi; zi += gR * yi + gI * yr;
        }
        Zr[row + n] = zr; Zi[row + n] = zi;
      }
    }

    if (somm) (buried ? sommerfeldFillBuried : sommerfeldFill)(mesh, sctx, k, pre, Zr, Zi, xk0);

    /* Free-space and quasi-static parts with wires in the soil. Per pair of media (observer, source):
     *   air-air:   kernel k0, plus the perfect-mirror image times Gamma (as without buried wires);
     *   soil-soil: kernel k1, plus the mirror image times -Gamma, every charge term over eps_c;
     *   crossing:  kernel k1 at the true position, charge times tau = 2/(eps_c + 1), no image.
     * The vector potential keeps k0 in front (mu0 everywhere). The Sommerfeld remainders are added by
     * sommerfeldFillBuried, in field form over pairs of half segments, each half in one medium.
     * A basis at a node on the surface has one half in the air and one in the soil. Its test path then runs in both
     * media, and each part takes the static terms of its own medium (the remainder of that medium completes exactly
     * those): the vector potential at the node is taken per half, t_air . A_air + t_soil . A_soil, and the scalar part
     * is [phi_soil(mid_b) - phi_soil(node)] + [phi_air(node) - phi_air(mid_a)]. The static potentials of the two media
     * differ at the node (k0 with the image above, k1 with tau below; only the full fields match across the surface),
     * so this jump has to be kept: without it the potential difference along the path would be off by it.
     * The same holds the other way round for a basis at such a node as a source. Its air half and its soil half each end
     * in a point charge at the node; the two cancel in the full fields (which the remainders carry), but their static
     * stand-ins do not: seen from the soil both give tau e^{-jk1R}/R, seen from the air the air half gives
     * e^{-jk0R}/R - Gamma e^{-jk0R'}/R' = tau e^{-jk0R}/R (R' = R on the surface) and the soil half tau e^{-jk1R}/R. So such
     * a source adds the potential of a point charge at its node, D(R) = tau (e^{-jk0R} - e^{-jk1R})/R, seen from the
     * air only. It is the transpose of the jump (which is D integrated over the air charges), and keeps Z reciprocal. */
    function fillBuried() {
      const soilN = nodes.map(nd => nd.p[2] < 0), soilS = segs.map(sg => sg.mid[2] < 0);
      const m1 = Math.hypot(sctx.k1r, sctx.k1i);
      const kr1 = Math.sqrt((m1 + sctx.k1r) / 2), ki1 = -Math.sqrt(Math.max(0, (m1 - sctx.k1r) / 2));      // k1, Im < 0
      const mulAt = (v, o, cr, ci) => { const a = v[o], b = v[o + 1]; v[o] = a * cr - b * ci; v[o + 1] = a * ci + b * cr; };
      const ier = sctx.ier, iei = sctx.iei, sgr = -gR * ier + gI * iei, sgi = -gR * iei - gI * ier;      // -Gamma / eps_c
      const hCache = new Map();
      // all half pieces seen from node ni by an observer in medium o (true: soil); [direct, image with its factor]
      const halfRowB = (ni, o) => {
        const key = 2 * ni + (o ? 1 : 0);
        let e = hCache.get(key); if (e) return e;
        const hD = new Float64Array(Hn * 2), hI = new Float64Array(Hn * 2);
        const r = nodes[ni].p;
        for (let hh = 0; hh < Hn; hh++) {
          const hv = halves[hh], a = hv.seg.a, s = soilS[hh >> 1];
          if (o !== s) { if (xk0) psi(r, hv.p0, hv.p1, a, k, hD, 2 * hh); else psiC(r, hv.p0, hv.p1, a, kr1, ki1, hD, 2 * hh); hI[2 * hh] = 0; hI[2 * hh + 1] = 0; }
          else if (!o) { psi(r, hv.p0, hv.p1, a, k, hD, 2 * hh); psi(r, halfM0[hh], halfM1[hh], a, k, hI, 2 * hh); mulAt(hI, 2 * hh, gR, gI); }
          else { psiC(r, hv.p0, hv.p1, a, kr1, ki1, hD, 2 * hh); psiC(r, halfM0[hh], halfM1[hh], a, kr1, ki1, hI, 2 * hh); mulAt(hI, 2 * hh, -gR, -gI); }
        }
        e = [hD, hI]; hCache.set(key, e);
        if (hCache.size > 4) hCache.delete(hCache.keys().next().value);
        return e;
      };
      const cache = new Map();
      // all segment charges seen from point pi (a node, or nNodes + segment for its midpoint) by an observer in medium
      // o (default: the medium of the point)
      const fullRowB = (pi, oo) => {
        const o = oo === undefined ? (pi < nNodes ? soilN[pi] : soilS[pi - nNodes]) : oo, key = 2 * pi + (o ? 1 : 0);
        let e = cache.get(key); if (e) return e;
        const r = pt(pi), own = pi - nNodes;
        const row = new Float64Array(S * 2), rowI = new Float64Array(S * 2);
        for (let q = 0; q < S; q++) {
          const sg = segs[q], s = soilS[q];
          if (o !== s) { if (xk0) psi(r, sg.p0, sg.p1, sg.a, k, row, 2 * q); else psiC(r, sg.p0, sg.p1, sg.a, kr1, ki1, row, 2 * q); mulAt(row, 2 * q, sctx.taur, sctx.taui); continue; }
          if (!o) {
            psi(r, sg.p0, sg.p1, sg.a, k, row, 2 * q);
            if (insQ && q === own) { row[2 * q] += insQ.dr[q]; row[2 * q + 1] += insQ.di[q]; }
            psi(r, segM0[q], segM1[q], sg.a, k, rowI, 2 * q); mulAt(rowI, 2 * q, gR, gI);
          } else {
            psiC(r, sg.p0, sg.p1, sg.a, kr1, ki1, row, 2 * q);
            if (insQ && q === own) { row[2 * q] += insQ.dr[q]; row[2 * q + 1] += insQ.di[q]; }
            mulAt(row, 2 * q, ier, iei);
            psiC(r, segM0[q], segM1[q], sg.a, kr1, ki1, rowI, 2 * q); mulAt(rowI, 2 * q, sgr, sgi);
          }
        }
        e = [row, rowI]; cache.set(key, e);
        if (cache.size > 8) cache.delete(cache.keys().next().value);
        return e;
      };
      const zero = new Float64Array(S * 2);
      for (let m = 0; m < N; m++) {
        const bm = bases[m];
        const oa = soilS[bm.a.seg], ob = bm.b ? soilS[bm.b.seg] : oa, crossing = oa !== ob;
        const ta = scl(bm.a.d, segs[bm.a.seg].len / 2), tb = bm.b ? scl(bm.b.d, segs[bm.b.seg].len / 2) : [0, 0, 0];
        // per medium: its part of the test vector and the half rows seen from the node by an observer in it
        const parts = crossing ? [[ta, ...halfRowB(bm.node, oa)], [tb, ...halfRowB(bm.node, ob)]] : [[add(ta, tb), ...halfRowB(bm.node, oa)]];
        const [FA, FAi] = fullRowB(nNodes + bm.a.seg);
        const [FB, FBi] = fullRowB(bm.b ? nNodes + bm.b.seg : bm.node);
        // the jump of the static potential at the node: phi_a(node) - phi_b(node)
        const [JA, JAi] = crossing ? fullRowB(bm.node, oa) : [zero, zero], [JB, JBi] = crossing ? fullRowB(bm.node, ob) : [zero, zero];
        const row = m * N;
        for (let n = 0; n < N; n++) {
          let ar = 0, ai = 0, sr = 0, si = 0;
          for (let q = 0; q < 2; q++) {
            const hh = bH[2 * n + q]; if (hh < 0) continue;
            const od = 6 * n + 3 * q, dx = bD[od], dy = bD[od + 1], dz = bD[od + 2];
            // direct current, and the image current (-Jx, -Jy, Jz) with its factor already in hI
            for (const [t, hD, hI] of parts) {
              const td = t[0] * dx + t[1] * dy + t[2] * dz, ti = -t[0] * dx - t[1] * dy + t[2] * dz;
              ar += td * hD[2 * hh] + ti * hI[2 * hh]; ai += td * hD[2 * hh + 1] + ti * hI[2 * hh + 1];
            }
            // charges, the image charge negated
            const s2 = 2 * bS[2 * n + q], c = bC[2 * n + q];
            sr += c * (FB[s2] - FA[s2] - FBi[s2] + FAi[s2] + JA[s2] - JB[s2] - JAi[s2] + JBi[s2]);
            si += c * (FB[s2 + 1] - FA[s2 + 1] - FBi[s2 + 1] + FAi[s2 + 1] + JA[s2 + 1] - JB[s2 + 1] - JAi[s2 + 1] + JBi[s2 + 1]);
          }
          Zr[row + n] = pre * (-k * ai + si / k); Zi[row + n] = pre * (k * ar - sr / k);
        }
      }
      // crossing sources: the static potential of the uncancelled node charge, seen from the air (see above)
      const cross = [];
      bases.forEach((b, n) => {
        if (!b.b || soilS[b.a.seg] === soilS[b.b.seg]) return;
        const air = soilS[b.a.seg] ? b.b : b.a, kap = -Math.sign(air.c);      // +1 if the air half's current flows into the node
        cross.push({ n, p: nodes[b.node].p, a: segs[air.seg].a, kap });
      });
      if (!cross.length) return;
      const tr = sctx.taur, ti = sctx.taui;
      const D = (r, x) => {      // kap D(R) with R from the node, the wire radius added
        const R = Math.sqrt((r[0] - x.p[0]) ** 2 + (r[1] - x.p[1]) ** 2 + (r[2] - x.p[2]) ** 2 + x.a * x.a);
        const e1 = Math.exp(ki1 * R), dr = (Math.cos(k * R) - e1 * Math.cos(kr1 * R)) / R, di = (-Math.sin(k * R) + e1 * Math.sin(kr1 * R)) / R;
        return [x.kap * (tr * dr - ti * di), x.kap * (tr * di + ti * dr)];
      };
      for (let m = 0; m < N; m++) {
        const bm = bases[m];
        const oa = soilS[bm.a.seg], ob = bm.b ? soilS[bm.b.seg] : oa, pN = nodes[bm.node].p;
        const pA = segs[bm.a.seg].mid, pB = bm.b ? segs[bm.b.seg].mid : pN;
        for (const x of cross) {
          // [phi_b(B) - phi_b(node)] + [phi_a(node) - phi_a(A)], with phi zero for an observer in the soil
          let sr = 0, si = 0;
          if (ob === xk0) { const u = D(pB, x), v = D(pN, x); sr += u[0] - v[0]; si += u[1] - v[1]; }
          if (oa === xk0) { const u = D(pN, x), v = D(pA, x); sr += u[0] - v[0]; si += u[1] - v[1]; }
          Zr[m * N + x.n] += pre * si / k; Zi[m * N + x.n] -= pre * sr / k;
        }
      }
    }

    // conductor loss (skin effect) on shared halves
    let hMap = null;
    const byHalf = () => {
      if (hMap) return hMap; hMap = new Map();
      bases.forEach((b, i) => [b.a, b.b].forEach(pp => { if (pp) { if (!hMap.has(pp.half)) hMap.set(pp.half, []); hMap.get(pp.half).push([i, pp.d]); } }));
      return hMap;
    };
    // series loss resistance per half, kept to account for the power lost in wires and insulation
    const hRw = new Float64Array(Hn), hRi = new Float64Array(Hn);
    const mat = MATERIALS[model.material | 0] || MATERIALS[0];
    if (isFinite(mat.sigma)) {
      const Rs = Math.sqrt(omega * MU0 * (mat.mu || 1) / (2 * mat.sigma));
      // a magnetic wire also has internal inductance equal to its skin resistance
      const Xs = mat.mu > 1 ? Rs : 0;
      byHalf().forEach((list, hi) => {
        const h = halves[hi]; const r = Rs / (2 * Math.PI * h.seg.a) * h.len, x = Xs / (2 * Math.PI * h.seg.a) * h.len;
        hRw[hi] += r;
        for (const [i, di] of list) for (const [j, dj] of list) { const d = dot(di, dj); Zr[i * N + j] += r * d; Zi[i * N + j] += x * d; }
      });
    }
    // insulated wire, series form (only with ins.mode 'series', in air; the charge form above is the default):
    // a distributed series impedance per metre, the thin-sheath approximation NEC-4's insulated-wire option uses,
    //   Z' = j omega mu0/(2 pi) (1 - 1/eps*) ln(b/a),  eps* = eps_r (1 - j tan d)
    const ins = model.ins;
    if (ins && +ins.t > 0 && +ins.er >= 1 && !insQ) {
      const er = +ins.er, td = +ins.tand > 0 ? +ins.tand : 0, dd = er * (1 + td * td);
      const A = 1 - 1 / dd, B = td / dd, set = Array.isArray(ins.wires) ? new Set(ins.wires) : null;
      byHalf().forEach((list, hi) => {
        const h = halves[hi]; if (set && !set.has(h.seg.wire)) return;
        const a = h.seg.a, b = a + ins.t / 1000;
        const X0 = omega * MU0 / (2 * Math.PI) * Math.log(b / a) * h.len;
        const r = X0 * B, x = X0 * A;
        hRi[hi] += r;
        for (const [i, di] of list) for (const [j, dj] of list) { const d = dot(di, dj); Zr[i * N + j] += r * d; Zi[i * N + j] += x * d; }
      });
    }

    // lumped loads
    const loadsUsed = [];
    (model.loads || []).forEach((ld, li) => {
      const loc = locate(mesh, ld.pos); if (!loc) return;
      let zr, zi;
      if (ld.type === 1) { zr = +ld.R || 0; zi = +ld.X || 0; }
      else if (ld.type === 3) [zr, zi] = chokeZ(ld, f * 1e6);
      else if (ld.type === 4) {
        const label = 'Load ' + (li + 1) + ' (' + ld.pos + ')';
        zfCheck(ld, label);
        const m = measuredZ(ld, f); [zr, zi] = m.z;
        if (m.out) mesh.warnings.push(label + ': ' + +f.toFixed(4) + ' MHz is outside its measured table (' + +ld.zf[0][0].toFixed(4) + (ld.zf.length > 1 ? '–' + +ld.zf[ld.zf.length - 1][0].toFixed(4) : '') + ' MHz). The nearest measured value is used; measured data is not extrapolated.');
      }
      else {
        // coil: omega*L/Q in series with jwL, optionally across its own self-capacitance Cp;
        // capacitor: -j/(wC) with loss 1/(wC Qc) in series. Type 0 puts them in series, type 2 in parallel (trap).
        const L = (+ld.L || 0) * 1e-6, Cc = (+ld.C || 0) * 1e-12, Cp = (+ld.Cp || 0) * 1e-12;
        const par = (ar, ai, br, bi) => { const nr = ar * br - ai * bi, ni = ar * bi + ai * br, [qr, qi] = divC(nr, ni, ar + br, ai + bi); return [qr, qi]; };
        let lr = L > 0 && ld.Q > 0 ? omega * L / ld.Q : 0, li = omega * L;
        if (L > 0 && Cp > 0) [lr, li] = par(lr, li, 0, -1 / (omega * Cp));
        const cr = Cc > 0 && ld.Qc > 0 ? 1 / (omega * Cc * ld.Qc) : 0, ci = Cc > 0 ? -1 / (omega * Cc) : 0;
        if (ld.type === 2) {
          if (!(Cc > 0)) { zr = lr; zi = li; }
          else if (!(L > 0)) { zr = cr; zi = ci; }
          else [zr, zi] = par(lr, li, cr, ci);
        } else { zr = lr + cr; zi = li + ci; }
        if (+ld.R) zr += +ld.R;
      }
      const sg = bases.map(b => partSign(b, loc.half, loc.dir));
      for (let i = 0; i < N; i++) if (sg[i]) for (let j = 0; j < N; j++) if (sg[j]) { Zr[i * N + j] += zr * sg[i] * sg[j]; Zi[i * N + j] += zi * sg[i] * sg[j]; }
      loadsUsed.push({ li, ld, sg, zr, zi });
    });

    // ---- transmission lines ----
    // Like NEC's TL card: each line end is connected in parallel across a feed gap ("port").
    // The antenna is solved once per port (unit gap voltage); the ports then form a small network
    //   (Y_antenna + Y_lines) V = J,
    // where J is non-zero only at ports driven by a source. Sources elsewhere stay ordinary series sources.
    const fac = luFactor(N, Zr, Zi);
    const ports = [], portByHalf = new Map();
    const gapOf = spec => {
      const loc = locate(mesh, spec); if (!loc) return null;
      const sg = new Float64Array(N); let any = false;
      bases.forEach((b, i) => { const sv = partSign(b, loc.half, loc.dir); if (sv) { sg[i] = sv; any = true; } });
      if (!any) return null;
      const sgm = segs[loc.seg];
      return { loc, sg, pt: loc.half % 2 ? sgm.p1 : sgm.p0 };
    };
    const portIndex = g => {
      if (portByHalf.has(g.loc.half)) return portByHalf.get(g.loc.half);
      ports.push({ sg: g.sg, pt: g.pt, src: null }); portByHalf.set(g.loc.half, ports.length - 1);
      return ports.length - 1;
    };
    const lines = [];
    (model.tls || []).forEach((t, ti) => {
      const ga = gapOf(t.p1), gb = gapOf(t.p2);
      if (!ga || !gb || ga.loc.half === gb.loc.half) {
        mesh.warnings.push('Transmission line ' + (ti + 1) + ' (' + t.p1 + ' to ' + t.p2 + ') needs two different points on wires, not free wire ends. It was left out.');
        return;
      }
      const a = portIndex(ga), b = portIndex(gb);
      const L = +t.len > 0 ? +t.len : len(sub(ga.pt, gb.pt));
      if (!(L > 0)) { mesh.warnings.push('Transmission line ' + (ti + 1) + ' has zero length. It was left out.'); return; }
      // matched loss in dB per 100 m, given at lossF MHz and scaled with sqrt(f) (skin effect), or as is without lossF
      const dbm = +t.loss > 0 ? +t.loss / 100 * (+t.lossF > 0 ? Math.sqrt(f / +t.lossF) : 1) : 0;
      lines.push({ a, b, z0: +t.z0 > 0 ? +t.z0 : 50, vf: +t.vf > 0 ? Math.min(1, +t.vf) : 1, L, rev: !!t.rev, alpha: dbm / (20 / Math.LN10) });
    });

    // ---- sources: on a line port they drive the network, elsewhere they are series gap sources ----
    const br = new Float64Array(N), bi = new Float64Array(N);
    const srcs = [];
    (model.sources || []).forEach(sc => {
      const loc = locate(mesh, sc.pos); if (!loc) return;
      const ph = (+sc.phase || 0) * Math.PI / 180, mag = (sc.mag === undefined || sc.mag === '') ? 1 : +sc.mag;
      const vr = mag * Math.cos(ph), vi = mag * Math.sin(ph);
      if (portByHalf.has(loc.half)) {
        const k = portByHalf.get(loc.half);
        if (ports[k].src) { mesh.warnings.push('Two sources on the same feed point ' + sc.pos + '; only the first is used.'); return; }
        ports[k].src = { vr, vi }; srcs.push({ spec: sc.pos, vr, vi, port: k, ratio: +sc.ratio > 0 ? +sc.ratio : 1 }); return;
      }
      const sg = bases.map(b => partSign(b, loc.half, loc.dir));
      if (!sg.some(x => x)) { mesh.warnings.push('Source ' + sc.pos + ' sits on a free wire end and cannot be fed.'); return; }
      sg.forEach((sv, i) => { if (sv) { br[i] += sv * vr; bi[i] += sv * vi; } });
      srcs.push({ spec: sc.pos, vr, vi, sg, ratio: +sc.ratio > 0 ? +sc.ratio : 1 });
    });
    if (!srcs.length) throw new Error('No valid source. Add a source such as "w1c" (wire 1 centre).');

    const [x0r, x0i] = luSolve(fac, br, bi);
    let Ir = x0r, Ii = x0i;
    const zmat = opts && opts.zmatrix && srcs.length > 1 ? sourceMatrix(fac, N, srcs, ports.length) : null;
    const P = ports.length;
    const Ytr = new Float64Array(P * P), Yti = new Float64Array(P * P);
    const g0r = new Float64Array(P), g0i = new Float64Array(P), Vr = new Float64Array(P), Vi = new Float64Array(P);
    if (P) {
      const dotS = (sg, vr, vi) => { let a = 0, b = 0; for (let i = 0; i < N; i++) if (sg[i]) { a += sg[i] * vr[i]; b += sg[i] * vi[i]; } return [a, b]; };
      const Xr = [], Xi = [];
      ports.forEach(pt => { const [r, im] = luSolve(fac, pt.sg, new Float64Array(N)); Xr.push(r); Xi.push(im); });
      for (let a = 0; a < P; a++) {
        for (let b = 0; b < P; b++) { const [yr, yi] = dotS(ports[a].sg, Xr[b], Xi[b]); Ytr[a * P + b] = yr; Yti[a * P + b] = yi; }
        const [gr, gi] = dotS(ports[a].sg, x0r, x0i); g0r[a] = gr; g0i[a] = gi;
      }
      // line with gamma = alpha + j beta: Y11 = Y22 = coth(gamma l)/Z0, Y12 = Y21 = -csch(gamma l)/Z0
      // (sign flipped when reversed); lossless this is -j cot(bl)/Z0 and +j csc(bl)/Z0
      const k0 = 2 * Math.PI * f / C0;
      lines.forEach(l => {
        const al = l.alpha * l.L;
        let th = k0 / l.vf * l.L; if (al < 1e-9 && Math.abs(Math.sin(th)) < 1e-9) th += 1e-6;
        const shr = Math.sinh(al) * Math.cos(th), shi = Math.cosh(al) * Math.sin(th);
        const chr = Math.cosh(al) * Math.cos(th), chi = Math.sinh(al) * Math.sin(th);
        const [ctr, cti] = divC(chr, chi, shr, shi), [csr, csi] = divC(1, 0, shr, shi), sg = l.rev ? -1 : 1;
        l.y = [ctr / l.z0, cti / l.z0, -sg * csr / l.z0, -sg * csi / l.z0];
        Ytr[l.a * P + l.a] += ctr / l.z0; Yti[l.a * P + l.a] += cti / l.z0;
        Ytr[l.b * P + l.b] += ctr / l.z0; Yti[l.b * P + l.b] += cti / l.z0;
        Ytr[l.a * P + l.b] -= sg * csr / l.z0; Yti[l.a * P + l.b] -= sg * csi / l.z0;
        Ytr[l.b * P + l.a] -= sg * csr / l.z0; Yti[l.b * P + l.a] -= sg * csi / l.z0;
      });
      const U = [], F = [];
      ports.forEach((pt, kk) => { if (pt.src) { F.push(kk); Vr[kk] = pt.src.vr; Vi[kk] = pt.src.vi; } else U.push(kk); });
      if (U.length) {
        const n = U.length, Ar = new Float64Array(n * n), Ai = new Float64Array(n * n), rr = new Float64Array(n), ri = new Float64Array(n);
        U.forEach((pu, r) => {
          U.forEach((qu, c) => { Ar[r * n + c] = Ytr[pu * P + qu]; Ai[r * n + c] = Yti[pu * P + qu]; });
          let sr = -g0r[pu], si = -g0i[pu];
          F.forEach(qf => { const yr = Ytr[pu * P + qf], yi = Yti[pu * P + qf]; sr -= yr * Vr[qf] - yi * Vi[qf]; si -= yr * Vi[qf] + yi * Vr[qf]; });
          rr[r] = sr; ri[r] = si;
        });
        const [vr, vi] = luSolve(luFactor(n, Ar, Ai), rr, ri);
        U.forEach((pu, r) => { Vr[pu] = vr[r]; Vi[pu] = vi[r]; });
      }
      Ir = Float64Array.from(x0r); Ii = Float64Array.from(x0i);
      for (let kk = 0; kk < P; kk++) {
        const vr = Vr[kk], vi = Vi[kk]; if (vr === 0 && vi === 0) continue;
        const XR = Xr[kk], XI = Xi[kk];
        for (let i = 0; i < N; i++) { Ir[i] += XR[i] * vr - XI[i] * vi; Ii[i] += XR[i] * vi + XI[i] * vr; }
      }
    }

    // source results
    let Pin = 0;
    const sourceResults = srcs.map(sr => {
      let ir = 0, ii = 0;
      if (sr.port !== undefined) {
        // current delivered by the source = current into the antenna gap + current into the lines
        const kk = sr.port; ir = g0r[kk]; ii = g0i[kk];
        for (let q = 0; q < P; q++) { const yr = Ytr[kk * P + q], yi = Yti[kk * P + q]; ir += yr * Vr[q] - yi * Vi[q]; ii += yr * Vi[q] + yi * Vr[q]; }
      } else sr.sg.forEach((g, i) => { if (g) { ir += g * Ir[i]; ii += g * Ii[i]; } });
      const den = ir * ir + ii * ii;
      const zr = (sr.vr * ir + sr.vi * ii) / den, zi = (sr.vi * ir - sr.vr * ii) / den;
      const pw = 0.5 * (sr.vr * ir + sr.vi * ii);
      Pin += pw;
      // an ideal feed transformer (balun / unun, impedance ratio n:1) divides the impedance seen by the feeder
      return { spec: sr.spec, R: zr / sr.ratio, X: zi / sr.ratio, Rant: zr, Xant: zi, ratio: sr.ratio, Ir: ir, Ii: ii, V: Math.hypot(sr.vr, sr.vi), P: pw };
    });

    // half currents along segment direction
    const hr = new Float64Array(Hn), hiA = new Float64Array(Hn);
    bases.forEach((b, i) => [b.a, b.b].forEach(pp => {
      if (!pp) return;
      const sg = dot(pp.d, segs[pp.seg].dir) > 0 ? 1 : -1;
      hr[pp.half] += sg * Ir[i]; hiA[pp.half] += sg * Ii[i];
    }));
    const segCur = segs.map((s, i) => {
      const r = 0.5 * (hr[2 * i] + hr[2 * i + 1]), im = 0.5 * (hiA[2 * i] + hiA[2 * i + 1]);
      return { re: r, im, mag: Math.hypot(r, im) };
    });

    // power lost in wires, insulation, loads and lines (peak phasors, so P = |I|^2 R / 2)
    let pW = 0, pI = 0;
    for (let h = 0; h < Hn; h++) { const m2 = hr[h] * hr[h] + hiA[h] * hiA[h]; pW += 0.5 * hRw[h] * m2; pI += 0.5 * hRi[h] * m2; }
    if (insQ && insQ.imInv > 0) {
      // charge form: P = (omega/2) Im K sum |q_s|^2 L_s, K = ln(b/a) / (2 pi eps0 eps_ins) (the sheath's own loss only),
      // with q_s = (dI/dl)_s / (j omega)
      const Dr = new Float64Array(S), Di = new Float64Array(S);
      bases.forEach((b, i) => [b.a, b.b].forEach(pp => { if (pp) { Dr[pp.seg] += pp.c * Ir[i]; Di[pp.seg] += pp.c * Ii[i]; } }));
      const EPS0 = 1 / (MU0 * 299792458 * 299792458);
      for (let q = 0; q < S; q++) if (insQ.lnba[q]) pI += 0.5 * insQ.lnba[q] / (2 * Math.PI * EPS0) * insQ.imInv * segs[q].len * (Dr[q] * Dr[q] + Di[q] * Di[q]) / omega;
    }
    const loadLoss = loadsUsed.map(u => {
      let ir = 0, ii = 0; for (let i = 0; i < N; i++) if (u.sg[i]) { ir += u.sg[i] * Ir[i]; ii += u.sg[i] * Ii[i]; }
      return { index: u.li, pos: u.ld.pos, R: u.zr, X: u.zi, P: 0.5 * u.zr * (ir * ir + ii * ii), I: Math.hypot(ir, ii), Z: Math.hypot(u.zr, u.zi), choke: u.ld.type === 3 ? { core: u.ld.core, mix: u.ld.mix, stack: u.ld.stack, N: u.ld.N } : null };
    });
    const lineLoss = lines.map(l => {
      if (!l.y) return 0;
      const [y1r, y1i, y2r, y2i] = l.y, end = (a, b) => {
        const ir = y1r * Vr[a] - y1i * Vi[a] + y2r * Vr[b] - y2i * Vi[b], ii = y1r * Vi[a] + y1i * Vr[a] + y2r * Vi[b] + y2i * Vr[b];
        return 0.5 * (Vr[a] * ir + Vi[a] * ii);
      };
      return end(l.a, l.b) + end(l.b, l.a);
    });
    const loss = { wire: pW, ins: pI, loads: loadLoss, lines: lineLoss };

    if (sourceResults.some(sr => sr.R < 0)) mesh.warnings.push('Negative feed resistance: this result is not physical. Usually a ground approximation is stretched too far (see any ground warning) or the segmentation is too coarse.');
    // currents solved over a perfect mirror while the pattern uses real-ground (Fresnel) reflection, as MMANA does:
    // the two do not conserve energy, and close to the ground the gain comes out too high
    const mirrorMix = hasGround && gnd.type === 2 && (allPec || (!wantSomm && !wantComplex) || gnd.nf === 'somm-pec-test');
    return { f, lambda: mesh.lambda, k, mesh, sources: sourceResults, Pin, loss, halfRe: hr, halfIm: hiA, segCur, N, warnings: mesh.warnings, mirrorMix, earthed: [...earthed].sort((a, b) => a - b), zmat };
  }

  /* ---------- far field ---------- */
  function sqrtC(re, im) {
    const m = Math.hypot(re, im);
    let r = Math.sqrt((m + re) / 2), i = Math.sqrt(Math.max(0, (m - re) / 2));
    if (im < 0) i = -i;
    return [r, i];
  }
  function divC(ar, ai, br, bi) { const d = br * br + bi * bi; return [(ar * br + ai * bi) / d, (ai * br - ar * bi) / d]; }

  function makePattern(res, model) {
    const { mesh, k } = res;
    const g = model.ground || { type: 0 };
    const H = mesh.halves;
    const n = H.length;
    const X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    const Jr = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    const Ji = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    H.forEach((h, i) => {
      X[i] = h.mid[0]; Y[i] = h.mid[1]; Z[i] = h.mid[2];
      const d = h.seg.dir;
      for (let c = 0; c < 3; c++) { Jr[c][i] = res.halfRe[i] * h.len * d[c]; Ji[c][i] = res.halfIm[i] * h.len * d[c]; }
    });
    const lambda = mesh.lambda;
    const epsC = [(+g.eps || 13), -60 * lambda * (Number.isFinite(+g.sigma) && g.sigma !== '' ? +g.sigma : 0.005)];
    const Pin = res.Pin;
    const K = ETA * k * k / (32 * Math.PI * Math.PI);

    // Directions are evaluated a ring of equal elevation at a time: around a ring the height term of every phase,
    // k z sin(el), and the ground reflection coefficients stay the same, so they are worked out once per ring.
    // Currents in the soil (real ground, z < 0) reach the sky through the surface. By reciprocity their far field is
    // the plane wave from that direction transmitted into the soil, at the element: with q = sqrt(eps_c - cos^2 el)
    // its phase below the surface is e^{j k q z} (decaying with depth), the horizontal field is the TE transmission
    // Th = 2 sin el / (sin el + q) and the TM field is A (q rho - cos el z) with A = 2 sin el / (eps_c sin el + q)
    // (tangential E and normal D continuous). There is no reflected wave in the soil.
    const soilH = new Uint8Array(n);
    let anySoil = false;
    if (g.type === 2) for (let i = 0; i < n; i++) if (Z[i] < 0) { soilH[i] = 1; anySoil = true; }
    const CZ = new Float64Array(n), SZ = new Float64Array(n);
    let ringE = NaN, ce = 1, se = 0, rvr = 0, rvi = 0, rhr = 0, rhi = 0, qr = 0, qi = 0, tar = 0, tai = 0, thr = 0, thi = 0;
    function setRing(elDeg) {
      if (elDeg === ringE) return;
      ringE = elDeg;
      const e = elDeg * Math.PI / 180; ce = Math.cos(e); se = Math.sin(e);
      if (g.type === 2) {
        [qr, qi] = sqrtC(epsC[0] - ce * ce, epsC[1]);
        [rvr, rvi] = divC(epsC[0] * se - qr, epsC[1] * se - qi, epsC[0] * se + qr, epsC[1] * se + qi);
        [rhr, rhi] = divC(se - qr, -qi, se + qr, qi);
        if (anySoil) { [tar, tai] = divC(2 * se, 0, epsC[0] * se + qr, epsC[1] * se + qi); [thr, thi] = divC(2 * se, 0, se + qr, qi); }
      }
      for (let i = 0; i < n; i++) {
        if (soilH[i]) { const b = k * qr * Z[i], a = Math.exp(-k * qi * Z[i]); CZ[i] = a * Math.cos(b); SZ[i] = a * Math.sin(b); }
        else { const b = k * se * Z[i]; CZ[i] = Math.cos(b); SZ[i] = Math.sin(b); }
      }
    }
    // gains at azimuth azDeg on the current ring, linear (relative to isotropic), written into out: {tot, v, h}
    function onRing(azDeg, out) {
      const a = azDeg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), kx = k * ce * ca, ky = k * ce * sa;
      const t0 = se * ca, t1 = se * sa, t2 = -ce, p0 = -sa, p1 = ca;
      let dtr = 0, dti = 0, dpr = 0, dpi = 0, itr = 0, iti = 0, ipr = 0, ipi = 0;
      // soil sums: horizontal current along rho, vertical current, and along phi, each with its transmitted phase
      let srr = 0, sri = 0, szr = 0, szi = 0, spr = 0, spi = 0;
      const img = g.type > 0;
      for (let i = 0; i < n; i++) {
        const q = kx * X[i] + ky * Y[i], c0 = Math.cos(q), s0 = Math.sin(q), cz = CZ[i], sz = SZ[i];
        // direct wave: phase q + kz sin(el)
        const c = c0 * cz - s0 * sz, s = s0 * cz + c0 * sz;
        const jxr = Jr[0][i], jyr = Jr[1][i], jzr = Jr[2][i], jxi = Ji[0][i], jyi = Ji[1][i], jzi = Ji[2][i];
        if (soilH[i]) {
          const ur = jxr * ca + jyr * sa, ui = jxi * ca + jyi * sa, wr = jxr * p0 + jyr * p1, wi = jxi * p0 + jyi * p1;
          srr += ur * c - ui * s; sri += ur * s + ui * c;
          szr += jzr * c - jzi * s; szi += jzr * s + jzi * c;
          spr += wr * c - wi * s; spi += wr * s + wi * c;
          continue;
        }
        const hr = jxr * t0 + jyr * t1, hi = jxi * t0 + jyi * t1, vr = jzr * t2, vi = jzi * t2;
        const atr = hr + vr, ati = hi + vi;
        const apr = jxr * p0 + jyr * p1, api = jxi * p0 + jyi * p1;
        dtr += atr * c - ati * s; dti += atr * s + ati * c;
        dpr += apr * c - api * s; dpi += apr * s + api * c;
        if (img) {
          // image current (-Jx,-Jy,Jz), phase q - kz sin(el)
          const c2 = c0 * cz + s0 * sz, s2 = s0 * cz - c0 * sz;
          const btr = vr - hr, bti = vi - hi;
          itr += btr * c2 - bti * s2; iti += btr * s2 + bti * c2;
          ipr -= apr * c2 - api * s2; ipi -= apr * s2 + api * c2;
        }
      }
      if (g.type === 1) { dtr += itr; dti += iti; dpr += ipr; dpi += ipi; }
      else if (g.type === 2) {
        dtr += rvr * itr - rvi * iti; dti += rvr * iti + rvi * itr;
        // horizontal: -Rh * image
        dpr += -(rhr * ipr - rhi * ipi); dpi += -(rhr * ipi + rhi * ipr);
        if (anySoil) {
          // theta: A (q S_rho - cos(el) S_z); phi: Th S_phi
          const xr = qr * srr - qi * sri - ce * szr, xi = qr * sri + qi * srr - ce * szi;
          dtr += tar * xr - tai * xi; dti += tar * xi + tai * xr;
          dpr += thr * spr - thi * spi; dpi += thr * spi + thi * spr;
        }
      }
      const f = 4 * Math.PI * K / Pin * scale;
      out.v = f * (dtr * dtr + dti * dti); out.h = f * (dpr * dpr + dpi * dpi); out.tot = out.v + out.h;
      return out;
    }
    // returns gains in linear (relative to isotropic): {tot, v, h}
    function gain(elDeg, azDeg) {
      if (g.type > 0 && elDeg < 0) return { tot: 0, v: 0, h: 0 };
      setRing(elDeg);
      return onRing(azDeg, { tot: 0, v: 0, h: 0 });
    }
    // a whole ring: fn(j, gain) for every azimuth in azs (degrees); the gain object is reused between calls
    function ring(elDeg, azs, fn) {
      const out = { tot: 0, v: 0, h: 0 };
      if (g.type > 0 && elDeg < 0) { for (let j = 0; j < azs.length; j++) fn(j, out); return; }
      setRing(elDeg);
      for (let j = 0; j < azs.length; j++) fn(j, onRing(azs[j], out));
    }

    // Radiated power over input power: the mean gain over the sphere (hemisphere above ground), midpoint rule
    function powerRatio() {
      const de = 2, da = 5, e0 = g.type > 0 ? 0 : -90, r = Math.PI / 180;
      let sum = 0;
      const azs = []; for (let a = da / 2; a < 360; a += da) azs.push(a);
      for (let e = e0 + de / 2; e < 90; e += de) {
        let rs = 0; ring(e, azs, (j, G) => { rs += G.tot; });
        sum += rs * Math.cos(e * r) * de * r * da * r;
      }
      return sum / (4 * Math.PI);
    }
    // With mirror currents and real-ground reflection the pattern can hold more power than the feed supplies.
    // Then scale it down so radiated power equals input power: still optimistic, but no longer impossible.
    let scale = 1, ratio = null;
    if (res.mirrorMix && Pin > 0) { ratio = powerRatio(); if (ratio > 1) scale = 1 / ratio; }

    function findMax() {
      const e0 = g.type > 0 ? 0 : -90;
      let best = { g: -1, el: 0, az: 0 };
      const els = [];
      for (let el = e0; el <= 90; el += 5) els.push(el);
      els.sort((x, y) => Math.abs(x) - Math.abs(y));   // ties resolve toward the horizon
      const azs = []; for (let az = 0; az < 360; az += 5) azs.push(az);
      for (const el of els) ring(el, azs, (j, G) => { if (G.tot > best.g * (1 + 1e-9)) best = { g: G.tot, el, az: azs[j] }; });
      for (let step of [1.5, 0.5, 0.25]) {
        const c = best;
        for (let el = c.el - 3 * step; el <= c.el + 3 * step; el += step) {
          if (el < e0 || el > 90) continue;
          for (let az = c.az - 3 * step; az <= c.az + 3 * step; az += step) {
            const G = gain(el, az).tot; if (G > best.g * (1 + 1e-9)) best = { g: G, el, az: (az + 360) % 360 };
          }
        }
      }
      return best;
    }
    return { gain, ring, findMax, powerRatio, ratio, scale };
  }

  const dB = x => (x > 1e-30 ? 10 * Math.log10(x) : -300);

  /* ---------- ferrite: ununs, baluns and chokes ----------
     Based on the work of Owen Duffy (VK1OD, owenduffy.net): a winding of N turns on a toroid has
     Zw = j w mu0 N^2 (A/l) (mu' - j mu''), so any voltage across it loses |V|^2 Re(1/Zw) in the core.
     Complex permeability: Fair-Rite "Complex Permeability vs. Frequency" data for 31, 43, 52 and 61 material
     (small signal, B < 1 mT, 25 degC), 0.1-120 MHz, interpolated linearly in log f. Toroid sizes: Fair-Rite nominal. */
  const FERRITE = {
    '31': [
    [1.00e5,1401.93,41.61],[2.00e5,1386.57,72.67],[3.00e5,1387.50,106.76],[5.00e5,1390.55,183.07],
    [6.67e5,1390.14,260.16],[1.00e6,1400.65,463.22],[2.00e6,980.76,734.77],[2.33e6,854.67,752.33],
    [2.68e6,757.67,728.33],[3.09e6,668.67,696.33],[3.56e6,590.00,657.67],[4.09e6,520.67,616.00],
    [4.71e6,460.33,571.33],[5.43e6,409.00,527.00],[6.25e6,365.67,484.33],[7.20e6,329.0,444.33],
    [8.29e6,299.0,408.33],[9.54e6,272.0,375.33],[1.10e7,248.0,346.67],[1.26e7,227.0,321.67],
    [1.46e7,206.0,299.00],[1.68e7,187.0,278.67],[1.93e7,168.0,260.00],[2.22e7,149.67,242.33],
    [2.56e7,132.33,226.33],[2.95e7,115.67,210.33],[3.39e7,100.7,195.0],[3.91e7,86.2,180.0],
    [4.50e7,73.33,165.33],[5.18e7,61.8,151.67],[5.96e7,51.27,138.67],[6.87e7,43.0,130.0],
    [7.56e7,39.06,125.0],[1.24e8,14.7,86.5],
    ],
    '43': [
    [1.17e5,788.0,6.0],[3.00e5,790.6,10.9],[5.48e5,795.1,17.9],[7.00e5,787.8,24.9],
    [1.00e6,747.1,62.8],[1.17e6,713.5,83.0],[1.36e6,673.6,107.3],[1.60e6,637.4,131.6],
    [1.84e6,608.7,155.2],[2.15e6,572.3,176.3],[2.50e6,544.2,194.4],[2.92e6,513.4,208.9],
    [3.40e6,480.6,219.6],[3.96e6,446.9,226.8],[4.62e6,413.5,230.6],[5.38e6,380.8,231.5],
    [6.27e6,349.2,230.3],[7.31e6,318.9,227.4],[8.51e6,289.8,223.5],[9.92e6,261.7,218.7],
    [1.16e7,234.3,212.7],[1.35e7,207.7,205.8],[1.57e7,182.0,197.6],[1.83e7,157.5,188.2],
    [2.13e7,134.6,177.5],[2.48e7,113.8,165.8],[2.89e7,94.9,153.5],[3.37e7,78.7,140.9],
    [3.93e7,64.2,128.3],[4.58e7,51.9,116.0],[5.34e7,41.5,104.2],[6.22e7,32.8,92.9],
    [7.25e7,25.7,82.3],[8.44e7,19.9,72.6],[9.84e7,15.3,63.8],[1.15e8,11.6,55.9],
    ],
    '52': [
    [1.00e5,268.08,3.14],[3.00e5,266.51,2.74],[5.00e5,265.73,2.74],[9.60e5,265.25,3.01],
    [3.00e6,268.44,5.62],[5.00e6,293.51,18.88],[5.29e6,290.76,24.42],[5.74e6,295.23,33.27],
    [6.19e6,298.26,43.80],[6.64e6,299.66,55.65],[7.16e6,298.92,70.27],[7.77e6,295.43,87.04],
    [8.38e6,288.51,103.16],[8.99e6,278.83,117.07],[9.69e6,265.16,129.99],[1.05e7,249.12,139.81],
    [1.13e7,233.44,145.57],[1.22e7,217.14,148.73],[1.32e7,200.97,149.32],[1.42e7,186.96,148.17],
    [1.53e7,174.90,145.94],[1.65e7,162.89,142.49],[1.79e7,151.28,137.95],[1.93e7,141.63,133.21],
    [2.07e7,133.64,128.53],[2.23e7,126.05,123.35],[2.41e7,119.14,118.07],[2.59e7,113.54,113.46],
    [2.80e7,108.44,108.87],[3.04e7,103.41,104.39],[3.27e7,99.30,100.66],[3.51e7,95.63,97.55],
    [3.79e7,91.73,94.55],[4.11e7,87.85,91.53],[4.43e7,84.32,89.01],[4.75e7,81.03,86.86],
    [5.13e7,77.51,84.65],[5.55e7,73.90,82.51],[6.43e7,67.17,78.73],[7.53e7,60.20,75.03],
    [8.71e7,53.85,71.85],[1.02e8,47.02,68.63],[1.18e8,40.44,65.52],
    ],
    '61': [
    [1.00e6,123.63,0.497],[1.49e6,123.60,0.520],[2.06e6,123.69,0.490],[3.07e6,123.83,0.567],
    [4.06e6,124.19,0.644],[5.16e6,124.68,0.758],[6.06e6,125.19,0.842],[7.11e6,125.98,0.953],
    [8.02e6,126.72,1.080],[9.04e6,127.70,1.230],[1.02e7,129.10,1.492],[1.11e7,129.14,1.758],
    [1.23e7,130.88,2.191],[1.34e7,132.62,2.704],[1.44e7,134.62,3.359],[1.55e7,136.86,4.233],
    [1.66e7,139.62,5.515],[1.80e7,143.43,7.752],[1.94e7,147.58,10.923],[2.08e7,151.80,15.316],
    [2.16e7,154.11,18.431],[2.25e7,156.53,22.544],[2.34e7,158.61,27.286],[2.43e7,160.14,32.535],
    [2.52e7,161.01,38.278],[2.62e7,161.11,44.287],[2.71e7,160.39,50.416],[2.81e7,158.30,57.409],
    [2.93e7,154.55,64.979],[3.05e7,149.89,71.434],[3.17e7,144.33,76.886],[3.29e7,138.30,81.204],
    [3.41e7,132.23,84.361],[3.53e7,126.29,86.575],[3.65e7,120.52,88.059],[3.79e7,114.38,88.922],
    [3.95e7,108.09,89.144],[4.27e7,97.31,88.268],[4.59e7,88.67,86.347],[4.93e7,81.28,83.851],
    [5.35e7,74.11,80.710],[5.77e7,68.43,77.844],[6.66e7,59.39,72.861],[7.77e7,50.96,67.713],
    [9.01e7,44.08,63.044],[1.01e8,39.42,59.682],[1.17e8,33.81,55.538],
    ],
    };
  // Curie temperature (degC, Fair-Rite minimum)
  const CURIE = { '31': 130, '43': 130, '52': 250, '61': 300 };
  /* Extra core loss at high flux. The permeability tables hold for very weak flux (B < 1 mT), where the loss goes with B^2.
     At high flux hysteresis adds a part that goes with B^3 (Rayleigh), so the loss is the small-signal loss times
     (1 + s B), B the peak flux in mT. For 61, s comes from Fair-Rite's own "B vs Pv at 25C" measurements (2-20 MHz), fitted
     per frequency together with the small-signal loss of the table above; the fit is within about 15 % of their points up to
     15 MHz. At 20 MHz they need no extra part (within a third). Rows: [Hz, s per mT, highest flux measured in mT].
     The other materials have no such rows: for them no correction is known here. */
  const HIFLUX = { '61': [[2e6, 0.176, 26.7], [5e6, 0.179, 15.7], [7e6, 0.167, 13.9], [1e7, 0.252, 8.9], [1.5e7, 0.117, 6.4], [2e7, 0, 4.7]] };
  // factor on the small-signal core loss at a peak flux of B mT; out: outside the measured flux or frequency
  function fluxLoss(mix, fHz, B) {
    const t = HIFLUX[mix]; if (!t) return { s: 0, factor: 1, known: false, out: false };
    const n = t.length - 1, i = t.findIndex(r => r[0] >= fHz);
    let s, top;
    if (i === 0) [, s, top] = t[0];
    else if (i < 0) [, s, top] = t[n];
    else {
      const [f1, s1, b1] = t[i - 1], [f2, s2, b2] = t[i], u = Math.log(fHz / f1) / Math.log(f2 / f1);
      s = s1 + u * (s2 - s1); top = b1 + u * (b2 - b1);
    }
    // 160 m lies just below the first row; the small-signal range needs no measurement
    return { s, factor: 1 + s * B, known: true, out: B > 1 && (B > top || fHz < 1.8e6 || fHz > t[n][0]) };
  }
  // toroid OD, ID, height in mm
  const TOROIDS = { FT50: [12.70, 7.15, 4.90], FT82: [21.00, 13.20, 6.35], FT114: [29.00, 19.00, 7.50], FT140: [35.55, 22.90, 12.70], FT240: [61.00, 35.55, 12.70] };
  const MU0F = 4e-7 * Math.PI, RHO_CU = 1.72e-8;
  function ferriteMu(mix, fHz) {
    const d = FERRITE[mix] || FERRITE['43'];
    if (fHz <= d[0][0]) return [d[0][1], -d[0][2]];
    if (fHz >= d[d.length - 1][0]) return [d[d.length - 1][1], -d[d.length - 1][2]];
    for (let i = 0; i < d.length - 1; i++) {
      const [f1, a1, b1] = d[i], [f2, a2, b2] = d[i + 1];
      if (f1 <= fHz && fHz <= f2) { const t = Math.log(fHz / f1) / Math.log(f2 / f1); return [a1 + t * (a2 - a1), -(b1 + t * (b2 - b1))]; }
    }
    return [d[0][1], -d[0][2]];
  }
  function toroid(size, mix, stack) {
    const [OD, ID, h] = (TOROIDS[size] || TOROIDS.FT240).map(x => x * 1e-3), n = Math.max(1, Math.round(+stack || 1));
    const odc = OD * 100, idc = ID * 100, H = h * 100 * n;
    return {
      size, mix: FERRITE[mix] ? mix : '43', stack: n,
      k: n * h * Math.log(OD / ID) / (2 * Math.PI),          // A/l, m
      Ae: n * (OD - ID) / 2 * h,                              // m^2
      surface: 2 * Math.PI / 4 * (odc * odc - idc * idc) + Math.PI * (odc + idc) * H,   // cm^2
      turn: 2 * (h * n + (OD - ID) / 2) + 0.006               // m of wire per turn
    };
  }
  // winding impedance (series form) of N turns at fHz, as [re, im]
  function windingZ(core, N, fHz) { const w = 2 * Math.PI * fHz, m = ferriteMu(core.mix, fHz), s = w * MU0F * N * N * core.k; return [-s * m[1], s * m[0]]; }
  // AC resistance of round copper wire with skin effect, times a proximity factor
  function rAC(len, dmm, fHz, prox = 2) {
    const d = dmm * 1e-3, del = Math.sqrt(RHO_CU / (Math.PI * fHz * MU0F));
    return prox * RHO_CU * len / (d > 2 * del ? Math.PI * d * del : Math.PI * d * d / 4);
  }
  const cadd = (...z) => z.reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
  const cinv = a => cdiv([1, 0], a);
  const cpar = (...z) => cinv(cadd(...z.map(cinv)));
  const cabs2 = a => a[0] * a[0] + a[1] * a[1];
  const capC = (fHz, C) => [0, -1 / (2 * Math.PI * fHz * C)];
  // ABCD of a short line: Z0 (real), length, velocity factor, matched loss in dB/m at 10 MHz scaled with sqrt(f)
  function lineABCD(fHz, z0, len, vf, lossDbM10) {
    const al = lossDbM10 / 8.686 * Math.sqrt(fHz / 10e6), be = 2 * Math.PI * fHz / (C0 * 1e6 * vf);
    const ep = cexp([al * len, be * len]), em = cexp([-al * len, -be * len]);
    const ch = [(ep[0] + em[0]) / 2, (ep[1] + em[1]) / 2], sh = [(ep[0] - em[0]) / 2, (ep[1] - em[1]) / 2];
    return [ch, [z0 * sh[0], z0 * sh[1]], [sh[0] / z0, sh[1] / z0], ch];
  }
  /* One transformer at fHz loaded by ZL ([R, X]); RMS convention with 1 V at the input.
     Returns the input impedance, the share of the input power that reaches the load, the shares lost in core, copper
     and line, and what is needed to scale flux and heating to a real power. */
  function xfmrAnalyze(x, fHz, ZL) {
    const core = toroid(x.core, x.mix, x.stack), w = 2 * Math.PI * fHz;
    let Zin, Pin, Pload, Pcore, Pcu = 0, Pline = 0, Vc, Nc;
    if (x.topo === 'auto') {
      const n = x.Ns / x.Np, Lk = (+x.lleak || 70) * 1e-9 * x.Np * x.Np;
      const Zm = windingZ(core, x.Np, fHz);
      const Rcu = rAC(core.turn * x.Np, +x.wire || 1, fHz) + rAC(core.turn * x.Ns, +x.wire || 1, fHz) / (n * n);
      const Zser = [Rcu, w * Lk];
      const Zsec = +x.cs > 0 ? cpar(ZL, capC(fHz, x.cs * 1e-12)) : ZL;
      const ZM = cpar(Zm, [Zsec[0] / (n * n), Zsec[1] / (n * n)]), Zb = cadd(Zser, ZM);
      const Cc = x.ccomp === 'auto' ? Lk / 2500 : (+x.ccomp || 0) * 1e-12;
      Zin = Cc > 0 ? cpar(Zb, capC(fHz, Cc)) : Zb;
      const I = cinv(Zb), VM = cmul(I, ZM);
      Pcu = cabs2(I) * Rcu; Pcore = cabs2(VM) * cinv(Zm)[0];
      const Vs = [VM[0] * n, VM[1] * n]; Pload = cabs2(Vs) * cinv(ZL)[0];
      Pin = cinv(Zin)[0]; Vc = Math.sqrt(cabs2(VM)); Nc = x.Np;
    } else {
      const L = +x.len > 0 ? +x.len : x.N * core.turn, z0 = +x.z0 || 50, vf = +x.vf || 0.7, lo = +x.lineLoss >= 0 ? +x.lineLoss : 0.05;
      const [A, B, C, D] = lineABCD(fHz, z0, L, vf, lo), Zch = windingZ(core, x.N, fHz);
      if (x.topo === 'ruthroff') {
        const I2 = cdiv([1 + A[0], A[1]], cadd(cmul(A, ZL), B));
        const V2 = cadd(cmul(I2, ZL), [-1, 0]);
        const I1 = cadd(cmul(C, V2), cmul(D, I2));
        const Is = cadd(I1, I2, cinv(Zch));
        Zin = cinv(Is); Pin = Is[0]; Pload = cabs2(I2) * ZL[0]; Pcore = cinv(Zch)[0]; Vc = 1;
      } else {   // guanella: two lines in parallel at the input, in series at the output
        const Zh = [ZL[0] / 2, ZL[1] / 2];
        const Z1 = cdiv(cadd(cmul(A, Zh), B), cadd(cmul(C, Zh), D));
        const I1 = cinv(Z1), I2 = cinv(cadd(cmul(A, Zh), B)), V2 = cmul(I2, Zh);
        Pcore = cabs2(V2) * cinv(Zch)[0];
        const Is = cadd([2 * I1[0], 2 * I1[1]], cdiv(V2, Zch));
        Zin = cinv(Is); Pin = Is[0]; Pload = cabs2(I2) * ZL[0]; Vc = Math.sqrt(cabs2(V2));
      }
      Pline = Math.max(0, Pin - Pload - Pcore); Nc = x.N;
    }
    const fr = v => (Pin > 0 ? v / Pin : 0);
    // flux at 1 W into the transformer, peak, mT: B = sqrt(2) Vrms / (w N Ae)
    const B1 = Math.sqrt(2) * Vc / Math.sqrt(Math.max(Pin, 1e-30)) / (w * Nc * core.Ae) * 1e3;
    // rms volts at the input at 1 W in (the voltage across the input capacitor)
    const V1 = 1 / Math.sqrt(Math.max(Pin, 1e-30));
    return { R: Zin[0], X: Zin[1], eta: fr(Pload), core: fr(Pcore), cu: fr(Pcu), line: fr(Pline), B1, V1, surface: core.surface, curie: CURIE[core.mix], mix: core.mix };
  }
  const xfmrRatio = x => (x.topo === 'auto' ? (x.Ns / x.Np) * (x.Ns / x.Np) : 4);
  /* Temperature rise of a core in still air, steady state: natural convection from its whole surface,
     dT = P / (h A), with h = 10 W/m2K (Owen Duffy's figure, as used by N1FD / K1FQL; the US Army Research Laboratory
     measured up to about 14 W/m2K, ARL-MR-595). This reproduces N1FD's limits: 6.17 W for an FT240 and 2.79 W for an
     FT140 between a 50 degC enclosure and the 130 degC Curie point of 43 material. The ferrite-industry rule
     (P_mW / A_cm2)^0.833 gives about half this rise at tens of watts, which is too optimistic for a closed box. */
  const HTC = 10;
  const coreRise = (P, surface) => (P > 0 ? P / (HTC * surface * 1e-4) : 0);
  // the average power a core can dissipate before it reaches its Curie temperature, at an ambient temperature
  const coreLimit = (surface, curie, amb) => Math.max(0, HTC * surface * 1e-4 * (curie - amb));
  // the power P at which share * P * (1 + s B1 sqrt(P)) reaches W: share is the small-signal loss, B1 the peak flux in mT at 1 W
  function fluxLimit(W, share, s, B1) {
    if (!(share > 0)) return Infinity;
    let lo = 0, hi = W / share; if (!(s * B1 > 0)) return hi;
    for (let i = 0; i < 60; i++) { const P = (lo + hi) / 2; if (share * P * (1 + s * B1 * Math.sqrt(P)) > W) hi = P; else lo = P; }
    return (lo + hi) / 2;
  }
  /* Measured Z(f) load: a table of [f MHz, R ohm, X ohm] rows, for example a choke or a matching unit measured with a
     VNA. R and X are each linear in frequency between two rows; outside the table the nearest end row is held, and the
     solve says so. The rows must be finite numbers with rising frequencies; a slightly negative measured R is held at 0
     (a load cannot deliver power). The file format follows the 'Sommerwire ZF' lines of Joeri Van Dooren's edition. */
  function zfCheck(ld, label) {
    const t = ld.zf;
    if (!Array.isArray(t) || !t.length) throw new Error(label + ' is a measured Z(f) load without a table: add one with the Table button in the Loads table.');
    t.forEach((r, k) => {
      if (!Array.isArray(r) || r.length !== 3 || !r.every(Number.isFinite)) throw new Error(label + ': row ' + (k + 1) + ' of its measured table must be three numbers, MHz, R and X.');
      if (!(r[0] > 0)) throw new Error(label + ': row ' + (k + 1) + ' of its measured table has a frequency of ' + r[0] + ' MHz.');
      if (k && !(r[0] > t[k - 1][0])) throw new Error(label + ': the frequencies of its measured table must rise (row ' + (k + 1) + ').');
    });
  }
  // [R, X] at f MHz, and whether f lies outside the measured range
  function measuredZ(ld, f) {
    const t = ld.zf, n = t.length;
    if (f <= t[0][0] || n === 1) return { z: [Math.max(0, t[0][1]), t[0][2]], out: f < t[0][0] * (1 - 1e-9) || (n === 1 && Math.abs(f - t[0][0]) > 1e-9 * f) };
    if (f >= t[n - 1][0]) return { z: [Math.max(0, t[n - 1][1]), t[n - 1][2]], out: f > t[n - 1][0] * (1 + 1e-9) };
    let k = 1; while (t[k][0] < f) k++;
    const [f0, r0, x0] = t[k - 1], [f1, r1, x1] = t[k], u = (f - f0) / (f1 - f0);
    return { z: [Math.max(0, r0 + u * (r1 - r0)), x0 + u * (x1 - x0)], out: false };
  }
  /* A Touchstone one-port (.s1p, or a .z1p of impedances) or plain rows of 'MHz R X' to a table of [f MHz, R, X].
     Touchstone's option line ('# MHz S RI R 50') sets the frequency unit, S or Z, the number format (RI, MA, DB) and
     the reference impedance; S11 becomes Z = Z0 (1 + S) / (1 - S). Plain rows: MHz, R, X separated by spaces, tabs,
     commas or semicolons. */
  function parseZTable(text) {
    const lines = String(text).replace(/\r/g, '').split('\n');
    let ts = null; const rows = [];
    for (const raw of lines) {
      const l = raw.replace(/!.*$/, '').trim(); if (!l) continue;
      if (l[0] === '#') {
        const w = l.slice(1).trim().toUpperCase().split(/\s+/);
        ts = { unit: 1e9, par: 'S', fmt: 'MA', z0: 50 };
        w.forEach((x, i) => {
          if (['HZ', 'KHZ', 'MHZ', 'GHZ'].includes(x)) ts.unit = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 }[x];
          else if (['S', 'Z', 'Y'].includes(x)) ts.par = x;
          else if (['RI', 'MA', 'DB'].includes(x)) ts.fmt = x;
          else if (x === 'R' && w[i + 1]) ts.z0 = +w[i + 1];
        });
        continue;
      }
      const v = l.split(/[\s,;]+/).map(Number);
      if (v.length < 3 || !v.slice(0, 3).every(Number.isFinite)) throw new Error('This line is not three numbers: "' + raw.trim().slice(0, 60) + '".');
      if (!ts) { rows.push([v[0], v[1], v[2]]); continue; }
      let [a, b] = [v[1], v[2]];
      if (ts.fmt === 'MA') { const ph = b * Math.PI / 180; [a, b] = [a * Math.cos(ph), a * Math.sin(ph)]; }
      else if (ts.fmt === 'DB') { const m = Math.pow(10, a / 20), ph = b * Math.PI / 180; [a, b] = [m * Math.cos(ph), m * Math.sin(ph)]; }
      // Touchstone 1.x: S against R; Z and Y normalised to R
      const Z = ts.par === 'S' ? cmul([ts.z0, 0], cdiv([1 + a, b], [1 - a, -b])) : ts.par === 'Z' ? [a * ts.z0, b * ts.z0] : cinv([a / ts.z0, b / ts.z0]);
      rows.push([v[0] * ts.unit / 1e6, Z[0], Z[1]]);
    }
    if (!rows.length) throw new Error('No measured rows found.');
    rows.sort((x, y) => x[0] - y[0]);
    return rows.filter((r, k) => !k || r[0] > rows[k - 1][0]);
  }
  // ferrite choke on a wire: the winding impedance across its own capacitance
  function chokeZ(ld, fHz) {
    const core = toroid(ld.core, ld.mix, ld.stack), Zw = windingZ(core, Math.max(1, +ld.N || 1), fHz);
    return +ld.Cs > 0 ? cpar(Zw, capC(fHz, ld.Cs * 1e-12)) : Zw;
  }
  // twelve common designs (1:1 chokes are a choke load on the shield wire instead)
  const XFMR_PRESETS = [
    { id: 'EFHW 49:1, FT240-43, 2:14, 100 pF', topo: 'auto', core: 'FT240', mix: '43', stack: 1, Np: 2, Ns: 14, ccomp: 100 },
    { id: 'EFHW 49:1, FT240-43, 3:21, auto C', topo: 'auto', core: 'FT240', mix: '43', stack: 1, Np: 3, Ns: 21, ccomp: 'auto', lleak: 35 },
    { id: 'EFHW 49:1, 2 × FT240-43, 2:14, 100 pF', topo: 'auto', core: 'FT240', mix: '43', stack: 2, Np: 2, Ns: 14, ccomp: 100, lleak: 90 },
    { id: 'EFHW 49:1, FT240-52, 3:21, auto C', topo: 'auto', core: 'FT240', mix: '52', stack: 1, Np: 3, Ns: 21, ccomp: 'auto', lleak: 35 },
    { id: 'EFHW 49:1, FT240-61, 4:28, auto C', topo: 'auto', core: 'FT240', mix: '61', stack: 1, Np: 4, Ns: 28, ccomp: 'auto', lleak: 20 },
    { id: 'EFHW 64:1, FT140-43, 2:16 (QRP 25 W)', topo: 'auto', core: 'FT140', mix: '43', stack: 1, Np: 2, Ns: 16, ccomp: 'auto', lleak: 50, wire: 0.6 },
    { id: 'EFHW 49:1, FT82-43, 3:21 (QRP 10 W)', topo: 'auto', core: 'FT82', mix: '43', stack: 1, Np: 3, Ns: 21, ccomp: 'auto', lleak: 20, wire: 0.4 },
    { id: '9:1 auto, FT240-43, 9 t trifilar', topo: 'auto', core: 'FT240', mix: '43', stack: 1, Np: 9, Ns: 27, lleak: 8, cs: 10 },
    { id: '9:1 auto, FT140-43, 7 t trifilar', topo: 'auto', core: 'FT140', mix: '43', stack: 1, Np: 7, Ns: 21, lleak: 10, cs: 8, wire: 0.8 },
    { id: '4:1 Ruthroff, FT140-43, 10 t bifilar', topo: 'ruthroff', core: 'FT140', mix: '43', stack: 1, N: 10, z0: 50 },
    { id: '4:1 Ruthroff, FT240-61, 12 t (Z0 100)', topo: 'ruthroff', core: 'FT240', mix: '61', stack: 1, N: 12, z0: 100 },
    { id: '4:1 Guanella, FT240-31, 8 t (Z0 100)', topo: 'guanella', core: 'FT240', mix: '31', stack: 1, N: 8, z0: 100 }
  ].map(p => Object.assign({ lleak: 70, cs: p.topo === 'auto' ? 4 : 0, ccomp: 0, wire: 1, vf: 0.7, lineLoss: 0.05, len: 0 }, p));

  /* ---------- antenna tuner ----------
     Matches the impedance at its output to the reference z0 at its input, with lossy parts: a coil is wL/Q + jwL, a
     capacitor 1/(wC Qc) - j/(wC). "L network": one series and one shunt part, the shunt either at the load or at the
     input, each a coil or a capacitor (up to four solutions; the one that loses least is used). "T network": the usual
     high-pass C-L-C of amateur tuners (series C at the input, shunt coil, series C at the output); for every input
     capacitance on a sweep up to the largest one it has, the coil and output capacitor that match are found, and the
     setting with the least loss is used. The lossless solution is the starting point and Newton's method then finds
     the exact match with the lossy parts. */
  const zCoil = (w, L, Q) => [Q > 0 ? w * L / Q : 0, w * L];
  const zCap = (w, C, Q) => [Q > 0 ? 1 / (w * C * Q) : 0, -1 / (w * C)];
  // a part from its reactance (series) or susceptance (shunt): kind 'L' or 'C' and value in H or F
  const partFromX = (w, X) => (X >= 0 ? { k: 'L', v: Math.max(X, 1e-9) / w } : { k: 'C', v: -1 / (w * X) });
  const partFromB = (w, B) => (B >= 0 ? { k: 'C', v: Math.max(B, 1e-12) / w } : { k: 'L', v: -1 / (w * B) });
  const zPart = (w, p, t) => (p.k === 'L' ? zCoil(w, p.v, t.qL) : zCap(w, p.v, t.qC));
  // input impedance and power flow of a network given as a list of steps from the load toward the input
  function netEval(w, t, steps, ZL) {
    // work from the load back: series adds, shunt goes in parallel; keep each part's impedance for the losses
    let Z = ZL; const zs = [];
    for (const st of steps) { const zp = zPart(w, st.p, t); zs.push(zp); Z = st.shunt ? cpar(Z, zp) : cadd(Z, zp); }
    // forward from 1 A rms... use 1 V at the input: walk back toward the load and collect the dissipation
    let V = [1, 0], I = cinv(Z), Pin = cmul(V, [I[0], -I[1]])[0], loss = 0, Zr = Z;
    const vParts = [];
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i], zp = zs[i];
      // impedance seen at the load side of this step
      let Zl = ZL; for (let j = 0; j < i; j++) Zl = steps[j].shunt ? cpar(Zl, zs[j]) : cadd(Zl, zs[j]);
      if (st.shunt) { const Ip = cdiv(V, zp); loss += cabs2(Ip) * zp[0]; vParts.push({ p: st.p, V: Math.sqrt(cabs2(V)), I: Math.sqrt(cabs2(Ip)) }); I = cdiv(V, Zl); }
      else { const Vp = cmul(I, zp); loss += cabs2(I) * zp[0]; vParts.push({ p: st.p, V: Math.sqrt(cabs2(Vp)), I: Math.sqrt(cabs2(I)) }); V = cmul(I, Zl); }
      Zr = Zl;
    }
    const Pload = cabs2(I) * ZL[0];
    return { Z, Pin, Pload, loss, parts: vParts.reverse() };
  }
  // Newton on the values of the parts listed in `free` (log scale, so they stay positive) for Zin = z0
  function netSolve(w, t, steps, ZL, z0, free) {
    const F = () => { const z = netEval(w, t, steps, ZL).Z; return [z[0] - z0, z[1]]; };
    for (let it = 0; it < 40; it++) {
      const f0 = F(); if (Math.hypot(f0[0], f0[1]) < 1e-7 * z0) return true;
      const J = free.map(k => { const p = steps[k].p, v = p.v; p.v = v * (1 + 1e-6); const f1 = F(); p.v = v; return [(f1[0] - f0[0]) / 1e-6, (f1[1] - f0[1]) / 1e-6]; });
      const det = J[0][0] * J[1][1] - J[1][0] * J[0][1]; if (!Number.isFinite(det) || Math.abs(det) < 1e-30) return false;
      let d0 = (-f0[0] * J[1][1] + f0[1] * J[1][0]) / det, d1 = (-J[0][0] * f0[1] + J[0][1] * f0[0]) / det;
      const m = Math.max(Math.abs(d0), Math.abs(d1)); if (m > 0.5) { d0 *= 0.5 / m; d1 *= 0.5 / m; }
      steps[free[0]].p.v *= Math.exp(d0); steps[free[1]].p.v *= Math.exp(d1);
      if (!steps.every(st => Number.isFinite(st.p.v) && st.p.v > 0)) return false;
    }
    const f = F(); return Math.hypot(f[0], f[1]) < 1e-4 * z0;
  }
  function tunerL(w, t, ZL, z0) {
    const cands = [], [R, X] = ZL, Y = cinv(ZL), G = Y[0], Bl = Y[1];
    // shunt at the load, then series toward the input
    if (G > 0 && G <= 1 / z0) for (const sg of [1, -1]) {
      const B = -Bl + sg * Math.sqrt(Math.max(0, G / z0 - G * G)), Zp = cinv([G, Bl + B]);
      cands.push([{ shunt: true, p: partFromB(w, B), name: 'across the antenna side' }, { shunt: false, p: partFromX(w, -Zp[1]), name: 'in series' }]);
    }
    // series at the load, then shunt across the input
    if (R > 0 && R <= z0) for (const sg of [1, -1]) {
      const Xs = -X + sg * Math.sqrt(Math.max(0, R * z0 - R * R)), Yp = cinv([R, X + Xs]);
      cands.push([{ shunt: false, p: partFromX(w, Xs), name: 'in series' }, { shunt: true, p: partFromB(w, -Yp[1]), name: 'across the radio side' }]);
    }
    let best = null; const cmax = (+t.cmax > 0 ? +t.cmax : 2000) * 1e-12, lmax = (+t.lmax > 0 ? +t.lmax : 25) * 1e-6;
    for (const st of cands) {
      if (!netSolve(w, t, st, ZL, z0, [0, 1])) continue;
      if (st.some(x => x.p.v > (x.p.k === 'C' ? cmax : lmax) * 1.0001)) continue;
      const e = netEval(w, t, st, ZL), eta = e.Pin > 0 ? e.Pload / e.Pin : 0;
      if (!best || eta > best.eta) best = { steps: st, e, eta };
    }
    return best;
  }
  function tunerT(w, t, ZL, z0) {
    const cmax = (+t.cmax > 0 ? +t.cmax : 250) * 1e-12, lmax = (+t.lmax > 0 ? +t.lmax : 30) * 1e-6, cmin = Math.min(5e-12, cmax / 2);
    // the best match for one input capacitance C1, or null
    const atC1 = C1 => {
      const X1 = 1 / (w * C1), Yb = cinv([z0, X1]), Ga = Yb[0], Ba = Yb[1], [R, X] = ZL;
      if (!(R > 0) || R > 1 / Ga) return null;
      let best = null;
      for (const sg of [1, -1]) {
        // lossless: the output C and the coil must make the impedance after them R0 + jX1
        const Xa = sg * Math.sqrt(Math.max(0, R / Ga - R * R)), xc2 = X - Xa;
        if (!(xc2 > 0)) continue;
        const C2 = 1 / (w * xc2), Ya = cinv([R, Xa]), bl = Ya[1] - Ba;
        if (!(bl > 0)) continue;
        const st = [{ shunt: false, p: { k: 'C', v: C2 }, name: 'output (antenna side)' }, { shunt: true, p: { k: 'L', v: 1 / (w * bl) }, name: 'to ground' }, { shunt: false, p: { k: 'C', v: C1 }, name: 'input (radio side)' }];
        if (!netSolve(w, t, st, ZL, z0, [0, 1])) continue;
        if (st[0].p.v > cmax * 1.0001 || st[1].p.v > lmax * 1.0001) continue;
        const e = netEval(w, t, st, ZL), eta = e.Pin > 0 ? e.Pload / e.Pin : 0;
        if (!best || eta > best.eta) best = { steps: st, e, eta };
      }
      return best;
    };
    // a coarse sweep of C1, then a golden-section search between the neighbours of the best one
    const n = 30, u = i => cmin * Math.pow(cmax / cmin, i / n);
    let best = null, bi = -1;
    for (let i = 0; i <= n; i++) { const r = atC1(u(i)); if (r && (!best || r.eta > best.eta)) { best = r; bi = i; } }
    if (!best) return null;
    let lo = Math.max(0, bi - 1), hi = Math.min(n, bi + 1);
    const val = x => { const r = atC1(u(x)); return r ? r : null; };
    const g = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), r1 = val(x1), r2 = val(x2);
    for (let it = 0; it < 18; it++) {
      const e1 = r1 ? r1.eta : -1, e2 = r2 ? r2.eta : -1;
      if (e1 > e2) { hi = x2; x2 = x1; r2 = r1; x1 = hi - g * (hi - lo); r1 = val(x1); }
      else { lo = x1; x1 = x2; r1 = r2; x2 = lo + g * (hi - lo); r2 = val(x2); }
    }
    for (const r of [r1, r2]) if (r && r.eta > best.eta) best = r;
    return best;
  }
  // one tuner: type 'none' (a 50 ohm radio straight into the load), 'ideal', 'L' or 'T'
  function tunerMatch(t, fMHz, ZL, z0) {
    const w = 2 * Math.PI * fMHz * 1e6, g = Math.hypot(ZL[0] - z0, ZL[1]) / Math.hypot(ZL[0] + z0, ZL[1]);
    if (t.type === 'none') return { ok: true, R: ZL[0], X: ZL[1], eta: Math.max(0, 1 - g * g), mismatch: true, parts: [] };
    if (t.type === 'ideal') return { ok: true, R: z0, X: 0, eta: 1, parts: [] };
    const sol = t.type === 'T' ? tunerT(w, t, ZL, z0) : tunerL(w, t, ZL, z0);
    if (!sol) return { ok: false, R: ZL[0], X: ZL[1], eta: Math.max(0, 1 - g * g), mismatch: true, parts: [] };
    // parts listed from the radio side; V1 and I1 are rms volts and amps at 1 W into the tuner
    return { ok: true, R: sol.e.Z[0], X: sol.e.Z[1], eta: sol.eta, parts: sol.e.parts.map((q, i) => ({ k: q.p.k, v: q.p.v, name: sol.steps[i].name, V1: q.V / Math.sqrt(sol.e.Pin), I1: q.I / Math.sqrt(sol.e.Pin) })).reverse() };
  }

  /* ---------- feed line from the radio ----------
     Matched loss in dB/100 m = k1 sqrt(f) + k2 f (f in MHz): the first term is conductor loss (skin effect), the second
     dielectric loss. Fitted to published tables: W2VA (qsl.net/w2va/coax.htm, converted from dB/100 ft), VK5BAR
     (qsl.net/vk5bar) for LMR-400, SV1BSX (qsl.net/sv1bsx/coaxial_data.htm, 50 MHz and up) for the Messi & Paoloni
     and Ecoflex cables; within about 7 % of the tables from 10 MHz up. Velocity factors are typical datasheet values. */
  const CABLES = [
    { id: 'RG-58', z0: 50, vf: 0.66, k1: 1.3138, k2: 0.02874 },
    { id: 'RG-8X', z0: 50, vf: 0.78, k1: 1.1595, k2: 0.00688 },
    { id: 'RG-213', z0: 50, vf: 0.66, k1: 0.6455, k2: 0.006926 },
    { id: 'H155', z0: 50, vf: 0.79, k1: 0.9113, k2: 0.001702 },
    { id: 'Aircell 7', z0: 50, vf: 0.83, k1: 0.6487, k2: 0.001898 },
    { id: 'LMR-400', z0: 50, vf: 0.85, k1: 0.3897, k2: 0.001279 },
    { id: 'Ecoflex 10', z0: 50, vf: 0.86, k1: 0.3737, k2: 0.002405 },
    { id: 'H2000 Flex', z0: 50, vf: 0.83, k1: 0.3732, k2: 0.001766 },
    { id: 'Ecoflex 15', z0: 50, vf: 0.86, k1: 0.2669, k2: 0.001357 },
    { id: 'RG-174', z0: 50, vf: 0.66, k1: 3.1369, k2: 0 },
    { id: 'RG-6', z0: 75, vf: 0.82, k1: 0.6464, k2: 0.000628 },
    { id: 'RG-11', z0: 75, vf: 0.78, k1: 0.4717, k2: 0.003877 }
  ];
  // matched loss in dB/100 m at f MHz
  const cableLoss = (c, fMHz) => (+c.k1 || 0) * Math.sqrt(fMHz) + (+c.k2 || 0) * fMHz;
  // k1, k2 from the matched loss at two frequencies (dB/100 m), for a cable the user describes
  function cableFit(a1, f1, a2, f2) {
    const s1 = Math.sqrt(f1), s2 = Math.sqrt(f2), d = s1 * f2 - s2 * f1;
    let k1 = (a1 * f2 - a2 * f1) / d, k2 = (s1 * a2 - s2 * a1) / d;
    if (k2 < 0) { k2 = 0; k1 = (a1 * s1 + a2 * s2) / (f1 + f2); }
    if (k1 < 0) { k1 = 0; k2 = (a1 * f1 + a2 * f2) / (f1 * f1 + f2 * f2); }
    return { k1, k2 };
  }
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const cdiv = (a, b) => divC(a[0], a[1], b[0], b[1]);
  const csqrt = a => sqrtC(a[0], a[1]);
  const cexp = a => { const e = Math.exp(a[0]); return [e * Math.cos(a[1]), e * Math.sin(a[1])]; };
  /* A lossy line of length len (m) loaded by ZL = [R, X]. R, L, G, C per metre follow from Z0, the velocity factor and
     the split of the matched loss into conductor (R = 2 Z0 alpha_c) and dielectric (G = 2 alpha_d / Z0) parts, so the
     characteristic impedance turns slightly complex at low frequencies, as in real coax. */
  function feedLineAtLoad(line, fMHz, ZL) {
    const w = 2 * Math.PI * fMHz * 1e6, z0 = +line.z0 > 0 ? +line.z0 : 50, v = C0 * 1e6 * Math.min(1, Math.max(0.1, +line.vf || 0.66));
    const np = 1 / (20 / Math.LN10) / 100;   // dB/100 m to Np/m
    const ac = (+line.k1 || 0) * Math.sqrt(fMHz) * np, ad = (+line.k2 || 0) * fMHz * np;
    const Zs = [2 * z0 * ac, w * z0 / v], Yp = [2 * ad / z0, w / (z0 * v)];
    const g = csqrt(cmul(Zs, Yp)), Zc = csqrt(cdiv(Zs, Yp)), gl = [g[0] * line.len, g[1] * line.len];
    // cosh and sinh of gamma*l
    const ep = cexp(gl), em = cexp([-gl[0], -gl[1]]);
    const ch = [(ep[0] + em[0]) / 2, (ep[1] + em[1]) / 2], sh = [(ep[0] - em[0]) / 2, (ep[1] - em[1]) / 2];
    // load end: V2 = ZL, I2 = 1; input: V1 = ch V2 + Zc sh I2, I1 = sh/Zc V2 + ch I2
    const chV = cmul(ch, ZL), t = cmul(Zc, sh), V1 = [chV[0] + t[0], chV[1] + t[1]];
    const u = cmul(cdiv(sh, Zc), ZL), I1 = [u[0] + ch[0], u[1] + ch[1]];
    const Zin = cdiv(V1, I1);
    const Pin = 0.5 * (V1[0] * I1[0] + V1[1] * I1[1]), Pout = 0.5 * ZL[0];
    const eta = Pin > 0 ? Math.max(0, Math.min(1, Pout / Pin)) : 0;
    const lossAt1A = line.k1 || line.k2 ? Math.max(0, Pin - Pout) : 0;
    return { R: Zin[0], X: Zin[1], eta, Zc, lossAt1A };
  }
  function feedLine(line, fMHz, ZL) {
    const { R, X, eta, Zc } = feedLineAtLoad(line, fMHz, ZL);
    return { R, X, eta, matchedDb: cableLoss(line, fMHz) * line.len / 100, Zc };
  }
  const fmtZ = (R, X) => R.toFixed(1) + (X >= 0 ? ' + j' : ' − j') + Math.abs(X).toFixed(1) + ' Ω';
  const swrOf = (R, X, z0) => { const g = Math.hypot(R - z0, X) / Math.hypot(R + z0, X); return g >= 1 ? Infinity : (1 + g) / (1 - g); };
  // the feed line described on the model, or null when there is none
  function feedOf(model) {
    const fd = model.feed; if (!fd || !fd.cable || !(+fd.len > 0)) return null;
    const c = CABLES.find(x => x.id === fd.cable);
    return c && !fd.custom ? { id: c.id, z0: c.z0, vf: c.vf, k1: c.k1, k2: c.k2, len: +fd.len }
      : { id: fd.cable || 'custom', z0: +fd.z0 || 50, vf: +fd.vf || 0.66, k1: +fd.k1 || 0, k2: +fd.k2 || 0, len: +fd.len };
  }

  /* Where the input power goes: wires, insulation, loads, lines, ground, and what radiates.
     Free space and perfect ground: radiated = input minus the losses the solver accounts for (exact).
     Real ground: radiated = the space-wave pattern integrated over the hemisphere; the rest is ground loss,
     which then includes the power carried off in the ground wave. */
  /* Mean gain over the upper hemisphere (= radiated / input power). The step follows the antenna: with height h the
     ground-reflection lobes repeat every lambda/(2h) in elevation, and four samples per lobe keep the midpoint rule
     accurate. Around a ring of equal elevation the pattern is periodic, and the midpoint rule is then exact once it has
     more samples than the pattern has azimuth harmonics: a horizontal size D gives lobes about lambda/(D cos el) apart,
     and two samples per lobe are enough (four give the same result to 1e-12 on every example). The number of
     directions is capped so that directions x wire halves stays below about 1e7 (a few seconds); beyond that the
     result is flagged coarse. */
  // full: the whole sphere (free space), otherwise the upper half. h is the share of the radiated power whose electric
  // field lies horizontal in space, from the same samples (after an idea of Joeri Van Dooren, PR #13). The theta
  // component is vertical in space only at the horizon; toward the zenith it turns horizontal, so a low dipole's
  // upward radiation counts as horizontal, as it is.
  // wins: extra windows [{ el: [e1, e2], az: [a1, a2] or null for all round }], each returned with its mean gain
  function radiatedRatio(res, pat, full, wins) {
    const lam = res.mesh.lambda; let zmax = 0, rmax = 0;
    res.mesh.halves.forEach(h => { zmax = Math.max(zmax, Math.abs(h.mid[2])); rmax = Math.max(rmax, Math.hypot(h.mid[0], h.mid[1])); });
    const r2d = 180 / Math.PI;
    let de = Math.min(2, lam / (8 * Math.max(zmax, 1e-9)) * r2d), da = Math.min(10, lam / (4 * Math.max(rmax, 1e-9)) * r2d);
    const span = full ? 180 : 90, e0 = full ? -90 : 0;
    // azimuth lobes widen as 1/cos(el) toward the zenith, so a ring needs only cos(el) of the azimuths of the horizon
    // ring (at least 16): about 2/pi of a full grid
    const ne0 = Math.ceil(span / de), na0 = Math.ceil(360 / da), cap = Math.max(3240, Math.min(60000, 1e7 / Math.max(1, res.mesh.halves.length))) * (full ? 2 : 1);
    let ne = ne0, na = na0; if (ne * na * 2 / Math.PI > cap) { const q = Math.sqrt(ne * na * 2 / Math.PI / cap); ne = Math.max(full ? 90 : 45, Math.ceil(ne / q)); na = Math.max(36, Math.ceil(cap * Math.PI / 2 / ne)); }
    de = span / ne;
    const r = Math.PI / 180; let sum = 0, sh = 0, sv = 0;
    // over ground, the mean gain at low (5-30 deg) and high (60-90 deg) elevation: power summed in linear gain over the
    // window and divided by its solid angle (after an idea of Joeri Van Dooren, PR #20)
    const win = full ? null : { low: [5, 30, 0, 0], high: [60, 90, 0, 0] };
    const extra = (wins || []).map(x => ({ e: x.el, az: x.az || null, p: 0, s: 0 }));
    for (let i = 0; i < ne; i++) {
      const e = e0 + (i + 0.5) * de, ce = Math.cos(e * r), m = Math.max(16, Math.ceil(na * ce)), dm = 360 / m;
      const azs = new Float64Array(m); for (let j = 0; j < m; j++) azs[j] = (j + 0.5) * dm;
      // the theta field leans with the elevation: only cos(el) of it is vertical in space, the rest is horizontal
      const c2 = ce * ce; let rh = 0, rv = 0;
      // the windows this ring reaches into, with the part of the ring's elevation band inside each
      const inX = extra.map(x => [x, Math.max(0, Math.min(e + de / 2, x.e[1]) - Math.max(e - de / 2, x.e[0])) / de]).filter(q => q[1] > 0);
      const w = ce * de * r * dm * r;
      pat.ring(e, azs, (j, g) => {
        rh += g.h + g.v * (1 - c2); rv += g.v * c2;
        for (const [x, ov] of inX) if (!x.az) { x.p += ov * g.tot * w; x.s += ov * w; }
      });
      // a window with azimuth limits gets its own samples, at most 1 degree apart, so its edges and nulls are resolved
      for (const [x, ov] of inX) {
        if (!x.az) continue;
        const span = ((x.az[1] - x.az[0]) % 360 + 360) % 360 || 360, n = Math.max(4, Math.ceil(span / Math.min(1, dm))), da2 = span / n;
        const a2 = new Float64Array(n); for (let j = 0; j < n; j++) a2[j] = ((x.az[0] + (j + 0.5) * da2) % 360 + 360) % 360;
        const w2 = ov * ce * de * r * da2 * r;
        pat.ring(e, a2, (j, g) => { x.p += g.tot * w2; x.s += w2; });
      }
      sum += (rh + rv) * w; sh += rh * w; sv += rv * w;
      // a ring that straddles a window edge counts for the part of it inside the window
      if (win) for (const x of [win.low, win.high]) {
        const ov = Math.max(0, Math.min(e + de / 2, x[1]) - Math.max(e - de / 2, x[0])) / de;
        if (ov > 0) { x[2] += ov * (rh + rv) * w; x[3] += ov * 2 * Math.PI * ce * de * r; }
      }
    }
    const mean = x => x && x[3] > 0 ? x[2] / x[3] : null;
    return { ratio: sum / (4 * Math.PI), coarse: ne < ne0 || na < na0, h: sh + sv > 0 ? sh / (sh + sv) : null,
      low: mean(win && win.low), high: mean(win && win.high), wins: extra.map(x => (x.s > 0 ? x.p / x.s : null)) };
  }
  function efficiency(res, pat, model, wantHV, wins) {
    const Pin = res.Pin, L = res.loss || { wire: 0, ins: 0, loads: [], lines: [] };
    const pl = L.loads.reduce((a, x) => a + x.P, 0), pt = L.lines.reduce((a, x) => a + x, 0);
    const lossed = L.wire + L.ins + pl + pt, rest = Pin - lossed;
    const gt = (model.ground || {}).type | 0;
    let rad = rest, ground = 0, intRatio = null, coarse = false, hShare = null;
    // the sky integral, when it is needed for the ground loss, or for the H/V split of a single calculation
    const sky = Pin > 0 && ((gt === 2 && !(res.mirrorMix && pat.ratio !== null)) || wantHV) ? radiatedRatio(res, pat, gt === 0, wins) : null;
    if (sky) hShare = sky.h;
    if (gt === 2 && Pin > 0) {
      // with mirror currents the answer is approximate anyway: reuse the power check the pattern already made
      const q = res.mirrorMix && pat.ratio !== null ? { ratio: pat.ratio * pat.scale, coarse: false } : sky;
      intRatio = q.ratio; coarse = q.coarse;
      rad = Math.min(intRatio * Pin, rest);
      ground = Math.max(0, rest - rad);
    }
    const fr = x => (Pin > 0 ? x / Pin : 0);
    return { Pin, eff: fr(rad), rad: fr(rad), wire: fr(L.wire), ins: fr(L.ins), loads: L.loads.map(x => ({ pos: x.pos, f: fr(x.P), I: x.I, Z: x.Z, choke: x.choke })),
      load: fr(pl), line: fr(pt), ground: fr(ground), approx: !!res.mirrorMix || coarse, coarse, realGround: gt === 2, hShare,
      // the average gain over all directions (4 pi, nothing below the ground), and the mean gains of two elevation windows
      avg: sky ? sky.ratio : null, low: sky ? sky.low : null, high: sky ? sky.high : null, wins: sky ? sky.wins : null };
  }

  // opts.early(a): called with the impedance, feed line, unun and tuner as soon as they are known, before the far
  // field is sampled, so a slow pattern does not hold back the SWR (after an idea of Joeri Van Dooren, PR #15)
  function analyze(model, f, opts) {
    if (model.medium) throw new Error('A medium around the antenna is an engine test bed: it has an impedance but no far field.');
    const res = solve(model, f, opts && opts.zmatrix ? { zmatrix: true } : undefined);
    const s0 = res.sources[0];
    // a transformer with losses at the first source replaces its ideal ratio: the feed sees its input impedance
    let xfmr = null; const X = model.xfmr && model.xfmr.topo ? model.xfmr : null;
    if (X && res.sources.length === 1) {
      const xa = xfmrAnalyze(X, f * 1e6, [s0.Rant, s0.Xant]);
      xfmr = Object.assign({ name: X.id || 'Transformer', ratio: xfmrRatio(X) }, xa);
      s0.R = xa.R; s0.X = xa.X; s0.ratio = xfmr.ratio;
    } else if (X) res.warnings.push('The unun or balun is left out because the model has ' + res.sources.length + ' sources; it applies to a single source only. Use the ideal Balun ratio on each source instead.');
    // the Fair-Rite tables stop at 120 MHz; above that the ferrite results use the 120 MHz values
    if (f > 120 && (xfmr || (model.loads || []).some(l => +l.type === 3))) res.warnings.push('Ferrite data (Fair-Rite) only go up to 120 MHz; at ' + +f.toFixed(1) + ' MHz the unun, balun or choke uses the 120 MHz permeability, so its loss and impedance are rough guesses.');
    const z0 = +(model.z0 || 50);
    const gr = divC(s0.R - z0, s0.X, s0.R + z0, s0.X);
    const gm = Math.hypot(gr[0], gr[1]);
    const swr = gm >= 1 ? Infinity : (1 + gm) / (1 - gm);
    // feed line from the radio: it starts after the balun of the first source; with several sources it is left out
    const tn = model.tuner && model.tuner.type ? model.tuner : null;
    let tuner = null, Zf = [s0.R, s0.X];
    if (tn && res.sources.length !== 1) res.warnings.push('The tuner is left out because the model has ' + res.sources.length + ' sources; a tuner applies to a single source only. The feed line is given to every source.');
    const tun = tn && res.sources.length === 1 ? Object.assign({}, tn, { at: tn.type === 'none' ? 'radio' : tn.at === 'antenna' ? 'antenna' : 'radio' }) : null;
    if (tun && tun.at === 'antenna') { const m = tunerMatch(tun, f, Zf, z0); tuner = Object.assign({ type: tun.type, at: 'antenna', inR: Zf[0], inX: Zf[1], swrIn: swrOf(Zf[0], Zf[1], z0) }, m); if (m.ok) Zf = [m.R, m.X]; }
    let feed = null; const line = feedOf(model);
    if (line) {
      // every source gets its own line of this cable and length, as in a phased array fed from a combiner or a
      // phasing box; the first source's line is what the readout shows, and the share passed on is for all lines
      const single = res.sources.length === 1, first = feedLineAtLoad(line, f, Zf);
      const lossDb = eta => eta > 0 ? -10 * Math.log10(eta) : null;
      // Only a matched antenna-side tuner is in circuit at the load end of the coax.
      const loadTuner = tuner && tuner.at === 'antenna' && tuner.ok ? tuner : null;
      const tunerEta = loadTuner ? loadTuner.eta : 1;
      const lines = res.sources.map((sr, i) => {
        const fl = i === 0 ? first : feedLineAtLoad(line, f, [sr.R, sr.X]);
        let Pa = sr.P, Pr = null, eta = null;
        if (single && Pa > 0 && fl.eta > 0 && (!xfmr || xfmr.eta > 0) && tunerEta > 0 && Number.isFinite(tunerEta)) {
          if (xfmr) Pa /= xfmr.eta;
          Pa /= tunerEta;
          Pr = Pa / fl.eta;
          eta = fl.eta;
        } else if (!xfmr && !loadTuner) {
          // The solved peak current is at the antenna. An ideal n:1 impedance ratio multiplies |I|² by n
          // at the coax. Its passive dissipation adds to signed Pa even when another source drives this port.
          const current2 = (sr.Ir * sr.Ir + sr.Ii * sr.Ii) * sr.ratio;
          Pr = Pa + (current2 === 0 && sr.V === 0 ? 0 : current2 * fl.lossAt1A);
          if (Pr > 0 && Pa >= 0) eta = line.k1 || line.k2 ? fl.eta : 1;
          else if (Pr <= 0 && Pa < 0) eta = Pr / Pa;
        }
        // A network's forward efficiency cannot recover the current on its input side at zero or reverse power.
        if (!Number.isFinite(Pr) || !Number.isFinite(Pa)) Pa = Pr = eta = null;
        return { spec: sr.spec, R: fl.R, X: fl.X, swr: swrOf(fl.R, fl.X, z0), eta, lossDb: lossDb(eta), Pa, Pr };
      });
      const l0 = lines[0];
      let eta = first.eta;
      if (!single && lines.every(l => l.Pr !== null)) {
        const Pa = lines.reduce((sum, l) => sum + l.Pa, 0), Pr = lines.reduce((sum, l) => sum + l.Pr, 0);
        eta = Pr > 0 ? Math.max(0, Math.min(1, Pa / Pr)) : lines.every(l => l.Pr === l.Pa) ? 1 : 0;
      }
      feed = { cable: line.id, len: line.len, z0line: line.z0, R: l0.R, X: l0.X, swr: l0.swr, eta, lossDb: lossDb(eta), matchedDb: line.k1 || line.k2 ? cableLoss(line, f) * line.len / 100 : 0, n: lines.length, lines };
    }
    if (tun && tun.at === 'radio') {
      const Zr = feed ? [feed.R, feed.X] : Zf, m = tunerMatch(tun, f, Zr, z0);
      tuner = Object.assign({ type: tun.type, at: 'radio', inR: Zr[0], inX: Zr[1], swrIn: swrOf(Zr[0], Zr[1], z0) }, m);
    }
    if (tuner && !tuner.ok) res.warnings.push('The ' + (tuner.type === 'T' ? 'T-network' : 'L-network') + ' tuner cannot match ' + fmtZ(tuner.inR, tuner.inX) + ' with its largest coil and capacitor; it is treated as a radio without a tuner, so the reflected power counts as a loss. Raise the largest coil or capacitor, or choose the other network.');
    if (opts && opts.early) opts.early({ res, f, R: s0.R, X: s0.X, swr, z0, feed, xfmr, tuner });
    const pat = makePattern(res, model);
    const mx = pat.findMax();
    const front = pat.gain(mx.el, mx.az), back = pat.gain(mx.el, (mx.az + 180) % 360);
    const capDb = pat.scale < 1 ? -dB(pat.scale) : 0;
    if (res.mirrorMix) res.warnings.push(capDb > 0
      ? 'Gain is approximate and was limited: the currents are solved over a perfect mirror while the pattern uses real-ground reflection. The pattern held ' + pat.ratio.toFixed(2) + ' times the input power, which is impossible, so all gains were lowered by ' + capDb.toFixed(1) + ' dB to make radiated power equal input power. The real gain is lower still, because the soil absorbs power. Impedance and SWR are those over the perfect mirror.'
      : 'Gain is approximate: the currents are solved over a perfect mirror while the pattern uses real-ground reflection, as MMANA-GAL does. Close to the ground this overstates gain.');
    const eff = opts && opts.eff ? efficiency(res, pat, model, !!opts.hv, opts.wins) : null;
    return {
      res, pat, f, R: s0.R, X: s0.X, swr, z0, approx: !!res.mirrorMix, capDb, eff, feed, xfmr, tuner,
      // receiving directivity factor (W8JI): maximum gain over the average gain over all directions, as EZNEC's average
      rdf: eff && eff.avg > 0 ? dB(mx.g) - dB(eff.avg) : null,
      gain: dB(mx.g), el: mx.el, az: mx.az, fb: (fbRaw => (Math.abs(fbRaw) < 1e-9 ? 0 : fbRaw))(dB(front.tot) - dB(back.tot)),
      pol: front.h >= front.v ? 'Horizontal' : 'Vertical',
      gainH: dB(front.h), gainV: dB(front.v)
    };
  }

  /* ---------- segmentation check ----------
     The same model with every segment about k times shorter: DM1 and DM2 times k, fixed Seg counts times k, taper
     modes and SC kept. Comparing the two shows whether the segmentation is fine enough (after an idea of Joeri Van
     Dooren, PR #26). Impedance at the antenna terminals, before balun, feed line and tuner. */
  function finerModel(model, k = 2) {
    const seg = Object.assign({ dm1: 400, dm2: 40, sc: 2, ec: 1 }, model.seg || {});
    return Object.assign({}, model, { seg: Object.assign({}, seg, { dm1: seg.dm1 * k, dm2: seg.dm2 * k }),
      wires: model.wires.map(w => (+w.seg > 0 ? Object.assign({}, w, { seg: Math.round(+w.seg * k) }) : w)) });
  }
  function segCheck(model, f) {
    const pick = a => { const s = a.res.sources[0]; return { R: s.Rant, X: s.Xant, gain: a.gain, eff: a.eff ? a.eff.rad : null, nseg: a.res.mesh.segs.length, N: a.res.N, warnings: a.res.warnings }; };
    const seg = Object.assign({ dm1: 400, dm2: 40 }, model.seg || {});
    return { f, dm1: 2 * seg.dm1, dm2: 2 * seg.dm2, base: pick(analyze(model, f, { eff: true })), fine: pick(analyze(finerModel(model), f, { eff: true })) };
  }

  /* ---------- MAA files ---------- */
  // the impedance methods over real ground (the Calculate tab's NF_MODES)
  const GROUND_METHODS = ['sommerfeld', 'complex', 'perfect'];
  function parseMAA(text) {
    const lines = text.replace(/\r/g, '').split('\n');
    let i = 0;
    const next = () => (i < lines.length ? lines[i++] : null);
    const isHdr = l => /^\s*\*\*\*|^\s*###/.test(l);
    const nums = l => l.split(/[,\t]+/).map(s => s.trim()).filter(s => s !== '');
    // a section's row count: never more rows than the file has left (a truncated file, or a wrong count, would
    // otherwise be filled up with empty rows, and a large count would take all the memory)
    const rowCount = (value, section) => {
      const n = parseInt(value, 10) || 0;
      if (n > lines.length - i) throw new Error('The .maa ' + section + ' section ends before its declared row count.');
      return n;
    };
    const model = { name: (next() || 'Untitled').trim(), wires: [], sources: [], loads: [], seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 },
      ground: { type: 0, height: 0, eps: 13, sigma: 0.005 }, material: 0, z0: 50, comment: '', tls: [], objects: [] };
    let l;
    while ((l = next()) !== null) {
      if (/^\s*\*\s*$/.test(l)) continue;
      if (!isHdr(l) && !model.freq && parseFloat(l) > 0) { model.freq = parseFloat(l); continue; }
      const h = l.toLowerCase();
      if (/wire/.test(h)) {
        const n = rowCount(next(), 'wire');
        for (let k = 0; k < n; k++) {
          const v = nums(next() || '');
          model.wires.push({ x1: v[0], y1: v[1], z1: v[2], x2: v[3], y2: v[4], z2: v[5], r: v[6], seg: parseInt(v[7], 10) || 0 });
        }
      } else if (/source/.test(h)) {
        const n = rowCount(nums(next() || '0')[0], 'source');
        for (let k = 0; k < n; k++) { const v = nums(next() || ''); model.sources.push({ pos: v[0], phase: +v[1] || 0, mag: v[2] !== undefined ? +v[2] : 1, ratio: 1 }); }
      } else if (/load/.test(h)) {
        const n = rowCount(nums(next() || '0')[0], 'load');
        for (let k = 0; k < n; k++) {
          const v = nums(next() || '');
          const type = parseInt(v[1], 10) || 0;
          if (type === 1) model.loads.push({ pos: v[0], type: 1, R: +v[2] || 0, X: +v[3] || 0 });
          else model.loads.push({ pos: v[0], type: type === 2 ? 2 : 0, L: +v[2] || 0, C: +v[3] || 0, Q: +v[4] || 0, R: 0 });
        }
      } else if (/segment/.test(h)) {
        const v = nums(next() || '');
        model.seg = { dm1: +v[0] || 400, dm2: +v[1] || 40, sc: +v[2] || 2, ec: +v[3] || 1 };
      } else if (/g\/h/.test(h)) {
        const v = nums(next() || '');
        model.ground.type = Math.min(2, Math.max(0, parseInt(v[0], 10) || 0));
        model.ground.height = +v[1] || 0;
        // MMANA material numbers above 3 have no match here and were always lossless; Sommerwire's own
        // materials 4 and up come from a 'Sommerwire MAT' line instead
        model.material = (m => (m >= 0 && m <= 3 ? m : 0))(parseInt(v[2], 10) || 0);
        model.z0 = +v[3] || 50;
      } else if (/comment/.test(h)) {
        const rest = []; let c; while ((c = next()) !== null) rest.push(c);
        const keep = [], extra = [];
        rest.forEach(line => {
          const hh = /^\s*(?:Sommerwire|WireModel) HOUSE:\s*(.*)$/i.exec(line);
          if (hh) {
            const v = hh[1].split(/[,\t]+/).map(x => x.trim());
            model.objects.push({ type: 'house', x: +v[0] || 0, y: +v[1] || 0, len: +v[2] || 10, wid: +v[3] || 8, eave: +v[4] || 0, ridge: +v[5] || 0, rot: +v[6] || 0, roof: v[7] === 'metal' ? 'metal' : 'none', grid: +v[8] || 1, gutters: v[9] === 'metal' ? 'metal' : 'none', pipes: +v[10] || 0, rEarth: v[11] !== undefined ? +v[11] || 0 : 50 });
            return;
          }
          const zp = /^\s*Sommerwire ZFPLANE:\s*([^,]*)(?:,(.*))?$/i.exec(line);
          if (zp) { extra.push(['ZFPLANE', [zp[1].trim(), (zp[2] || '').trim()], line]); return; }
          const ex = /^\s*Sommerwire (SRC|LOAD|INS|MAT|BOOM|FEED|CHOKE|XFMR|DUTY|TUNER|ZF|GND|PAR|EXPR|BANDS):\s*(.*)$/i.exec(line);
          if (ex) { extra.push([ex[1].toUpperCase(), ex[2].split(/[,\t]+/).map(x => x.trim()), line]); return; }
          const mm = /^\s*(?:Sommerwire|WireModel) TL:\s*(.*)$/i.exec(line);
          if (!mm) { keep.push(line); return; }
          const v = mm[1].split(/[,\t]+/).map(x => x.trim());
          model.tls.push({ p1: v[0], p2: v[1], z0: +v[2] || 50, vf: +v[3] || 1, len: +v[4] > 0 ? +v[4] : '', rev: v[5] === '1', loss: +v[6] > 0 ? +v[6] : '', lossF: +v[7] > 0 ? +v[7] : '' });
        });
        model.comment = keep.join('\n').trim();
        // Sommerwire extensions that MMANA's own sections have no room for
        extra.forEach(([kind, v, raw]) => {
          if (kind === 'SRC') { const s = model.sources[(+v[0] || 0) - 1]; if (s) s.ratio = +v[1] > 0 ? +v[1] : 1; }
          else if (kind === 'LOAD') { const d = model.loads[(+v[0] || 0) - 1]; if (d) { d.Qc = +v[1] || 0; d.Cp = +v[2] || 0; } }
          else if (kind === 'INS') model.ins = { t: +v[0] || 0, er: +v[1] || 1, tand: +v[2] || 0, wires: v.slice(3).join(',') };
          else if (kind === 'BOOM') model.boom = { d: +v[0] || 0, mount: ['bonded', 'insulated'].includes(v[1]) ? v[1] : 'none', axis: ['x', 'y', 'z'].includes(v[2]) ? v[2] : 'x' };
          else if (kind === 'FEED') {
            const c = CABLES.find(x => x.id === v[0]);
            model.feed = Object.assign(model.feed || {}, { cable: v[0] || 'custom', len: +v[1] || 0, z0: +v[2] || (c ? c.z0 : 50), vf: +v[3] || (c ? c.vf : 0.66), k1: +v[4] || 0, k2: +v[5] || 0, custom: !c || v[6] === 'custom', pw: maaWatts(v[7]) ?? 100 });
          }
          else if (kind === 'ZF' || kind === 'ZFPLANE') {
            // a measured table belongs to an R + jX row of this file; a line that names anything else is kept as text
            const d = model.loads[(parseInt(v[0], 10) || 0) - 1];
            if (!d || (d.type !== 1 && d.type !== 4)) { model.comment = (model.comment ? model.comment + '\n' : '') + raw; return; }
            if (kind === 'ZF') { const r = v.slice(1, 4).map(Number); if (r.length === 3 && r.every(Number.isFinite)) { d.type = 4; (d.zf = d.zf || []).push(r); } }
            else if (v[1]) d.plane = v[1];
          }
          else if (kind === 'CHOKE') {
            const d = model.loads[(+v[0] || 0) - 1];
            if (d) Object.assign(d, { type: 3, core: TOROIDS[v[1]] ? v[1] : 'FT240', mix: FERRITE[v[2]] ? v[2] : '31', stack: +v[3] || 1, N: +v[4] || 12, Cs: +v[5] >= 0 ? +v[5] : 3, R: 0, X: 0 });
          }
          else if (kind === 'XFMR') {
            const n = i => +v[i] || 0;
            model.xfmr = { topo: ['auto', 'ruthroff', 'guanella'].includes(v[0]) ? v[0] : 'auto', core: TOROIDS[v[1]] ? v[1] : 'FT240', mix: FERRITE[v[2]] ? v[2] : '43', stack: n(3) || 1,
              Np: n(4), Ns: n(5), N: n(6), lleak: n(7), cs: n(8), ccomp: v[9] === 'auto' ? 'auto' : n(9), wire: n(10) || 1, z0: n(11) || 50, vf: n(12) || 0.7, lineLoss: n(13), len: n(14), id: v.slice(15).join(', ').replace(/;/g, ',') || 'Transformer' };
          }
          else if (kind === 'TUNER') model.tuner = { type: ['none', 'ideal', 'L', 'T'].includes(v[0]) ? v[0] : '', at: v[1] === 'antenna' ? 'antenna' : 'radio', qL: +v[2] || 0, qC: +v[3] || 0, cmax: +v[4] || 0, lmax: +v[5] || 0 };
          else if (kind === 'DUTY') {
            const fd = model.feed ||= {};
            fd.duty = +v[0] > 0 ? Math.min(1, +v[0]) : 1;
            if (v[1] !== undefined && v[1] !== '' && Number.isFinite(+v[1])) fd.amb = +v[1];
            const pw = maaWatts(v[2]);
            if (!fd.cable && pw !== undefined) fd.pw = pw;
          }
          else if (kind === 'GND') {
            const sig = parseFloat(v[1]);
            model.ground.eps = +v[0] > 0 ? +v[0] : 13;
            model.ground.sigma = Number.isFinite(sig) && sig >= 0 ? sig / 1000 : 0.005;
            model.ground.nf = GROUND_METHODS.includes(String(v[2] || '').toLowerCase()) ? String(v[2]).toLowerCase() : 'sommerfeld';
          }
          else if (kind === 'BANDS') model.bands = bandList(v);
          else if (kind === 'MAT') { const m = parseInt(v[0], 10); if (m >= 0 && m < MATERIALS.length) model.material = m; }
          else if (kind === 'PAR') {
            const note = /^\s*Sommerwire PAR:\s*[^,]*,[^,]*,[^,]*,\s*(.*)$/i.exec(raw);
            (model.params ||= []).push({ name: v[0] || '', kind: ['length', 'number', 'angle'].includes(v[1]) ? v[1] : 'number', value: v[2] || '', note: note ? note[1].trim() : '' });
          }
          else if (kind === 'EXPR') {
            // a wire cell is set by the caller (its radius is stored in mm there); sources, loads, lines and houses here
            const ref = /^([wslth])(\d+)$/i.exec(v[0] || ''), ex = v[2] || '';
            if (!ref || !ex) { model.comment = (model.comment ? model.comment + '\n' : '') + raw; return; }
            const n = +ref[2] - 1, t = ref[1].toLowerCase();
            if (t === 'w' && n < model.wires.length && ['x1', 'y1', 'z1', 'x2', 'y2', 'z2', 'r', 'seg'].includes(v[1])) (model.exprs ||= []).push([n, v[1], ex]);
            else if (CELL_EMPTY[t] && Object.keys(CELL_EMPTY[t]).includes(v[1])) { const x = (t === 's' ? model.sources : t === 'l' ? model.loads : model.tls)[n]; if (x) x[v[1]] = ex; }
            else if (t === 'h' && model.objects[n] && ['x', 'y', 'len', 'wid', 'eave', 'ridge', 'rot', 'grid', 'rEarth'].includes(v[1])) model.objects[n][v[1]] = ex;
          }
        });
      }
    }
    if (!model.freq) model.freq = 14.0;
    return model;
  }

  function toMAA(model) {
    const L = [];
    const f = x => (typeof x === 'number' ? (+x.toFixed(6)).toString() : String(x));
    L.push(model.name || 'Untitled', '*', (+model.freq).toFixed(3), '***Wires***', String(model.wires.length));
    model.wires.forEach(w => L.push([w.x1, w.y1, w.z1, w.x2, w.y2, w.z2].map(f).join(',\t') + ',\t' + (+w.r).toExponential(3) + ',\t' + (w.seg | 0)));
    L.push('*** Source ***', model.sources.length + ',\t1');
    // volts and phase in full, with at least one decimal as MMANA writes them: a phased array depends on the rest
    const dec = x => (+x).toFixed(10).replace(/(\.\d+?)0+$/, '$1');
    model.sources.forEach(s => L.push(s.pos + ',\t' + dec(s.phase) + ',\t' + dec(s.mag)));
    L.push('*** Load ***', model.loads.length + ',\t1');
    model.loads.forEach(d => {
      if (+d.type === 3) { const z = chokeZ(d, (+model.freq || 14) * 1e6); L.push(d.pos + ',\t1,\t' + +z[0].toFixed(3) + ',\t' + +z[1].toFixed(3)); return; }
      if (+d.type === 4 && Array.isArray(d.zf) && d.zf.length) { const z = measuredZ(d, +model.freq || 14).z; L.push(d.pos + ',\t1,\t' + +z[0].toFixed(3) + ',\t' + +z[1].toFixed(3)); return; }
      L.push(d.type === 1 ? d.pos + ',\t1,\t' + d.R + ',\t' + d.X : d.pos + ',\t' + (d.type === 2 ? 2 : 0) + ',\t' + d.L + ',\t' + d.C + ',\t' + (d.Q || 0));
    });
    L.push('*** Segmentation ***', [model.seg.dm1, model.seg.dm2, model.seg.sc, model.seg.ec].join(',\t'));
    // MMANA gets its nearest material (steel as iron, brass as copper); Sommerwire's own is named in a separate line
    const mat = model.material | 0;
    L.push('*** G/H/M/R/AzEl/X ***', [model.ground.type, (+model.ground.height).toFixed(2), [0, 1, 2, 3, 3, 3, 1][mat] ?? 0, (+model.z0).toFixed(1), 120, 60, 0.0].join(',\t'));
    const tl = (model.tls || []).map(t => 'Sommerwire TL: ' + [t.p1, t.p2, +t.z0 || 50, +t.vf || 1, +t.len > 0 ? +t.len : 0, t.rev ? 1 : 0].concat(+t.loss > 0 ? [+t.loss, +t.lossF > 0 ? +t.lossF : 0] : []).join(', '));
    const ext = [];
    if (mat > 3) ext.push('Sommerwire MAT: ' + mat);
    model.sources.forEach((s, i) => { if (+s.ratio > 0 && +s.ratio !== 1) ext.push('Sommerwire SRC: ' + (i + 1) + ', ' + +s.ratio); });
    model.loads.forEach((d, i) => { if (d.type !== 1 && (+d.Qc > 0 || +d.Cp > 0)) ext.push('Sommerwire LOAD: ' + (i + 1) + ', ' + (+d.Qc || 0) + ', ' + (+d.Cp || 0)); });
    const bm = model.boom; if (bm && +bm.d > 0 && (bm.mount === 'bonded' || bm.mount === 'insulated')) ext.push('Sommerwire BOOM: ' + [+bm.d, bm.mount, bm.axis || 'x'].join(', '));
    model.loads.forEach((d, i) => {
      if (+d.type !== 4 || !Array.isArray(d.zf)) return;
      d.zf.forEach(r => ext.push('Sommerwire ZF: ' + (i + 1) + ', ' + r.map(v => +(+v).toPrecision(10)).join(', ')));
      const plane = String(d.plane || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
      if (plane) ext.push('Sommerwire ZFPLANE: ' + (i + 1) + ', ' + plane);
    });
    model.loads.forEach((d, i) => { if (+d.type === 3) ext.push('Sommerwire CHOKE: ' + [i + 1, d.core || 'FT240', d.mix || '31', +d.stack || 1, +d.N || 12, +d.Cs >= 0 ? +d.Cs : 3].join(', ')); });
    const xm = model.xfmr; if (xm && xm.topo) ext.push('Sommerwire XFMR: ' + [xm.topo, xm.core, xm.mix, +xm.stack || 1, +xm.Np || 0, +xm.Ns || 0, +xm.N || 0, +xm.lleak || 0, +xm.cs || 0, String(xm.ccomp).trim().toLowerCase() === 'auto' ? 'auto' : +xm.ccomp || 0, +xm.wire || 1, +xm.z0 || 50, +xm.vf || 0.7, +xm.lineLoss || 0, +xm.len || 0].join(', ') + ', ' + String(xm.id || '').replace(/,/g, ';'));
    const tu = model.tuner; if (tu && tu.type) ext.push('Sommerwire TUNER: ' + [tu.type, tu.at === 'antenna' ? 'antenna' : 'radio', +tu.qL || 0, +tu.qC || 0, +tu.cmax || 0, +tu.lmax || 0].join(', '));
    if (model.feed) {
      const fd = model.feed, fl = feedOf(model), pw = maaWatts(fd.pw) ?? 100;
      const duty = +fd.duty > 0 ? +fd.duty : 1, amb = fd.amb !== '' && Number.isFinite(+fd.amb) ? +fd.amb : 50;
      // Older readers use the first two DUTY fields. FEED already carries watts for an active cable.
      const settings = [duty, amb];
      if (!fl && pw !== 100) settings.push(pw);
      if (duty !== 1 || amb !== 50 || settings.length === 3) ext.push('Sommerwire DUTY: ' + settings.join(', '));
      if (fl) ext.push('Sommerwire FEED: ' + [fl.id, fl.len, fl.z0, fl.vf, fl.k1, fl.k2, fd.custom ? 'custom' : 'lib', pw].join(', '));
    }
    // MMANA keeps no real-ground figures in its file: Sommerwire's own line, εr, σ in mS/m and the method over real ground
    const gr = model.ground || {};
    if (+gr.type === 2) {
      const eps = +gr.eps > 0 ? +gr.eps : 13, sig = Number.isFinite(+gr.sigma) && gr.sigma !== '' && +gr.sigma >= 0 ? +gr.sigma : 0.005;
      ext.push('Sommerwire GND: ' + [+eps.toPrecision(10), +(sig * 1000).toPrecision(10), GROUND_METHODS.includes(gr.nf) ? gr.nf : 'sommerfeld'].join(', '));
    }
    const bands = bandList(model.bands); if (bands.length) ext.push('Sommerwire BANDS: ' + bands.join(', '));
    const ins = model.ins; if (ins && +ins.t > 0) ext.push('Sommerwire INS: ' + [+ins.t, +ins.er || 1, +ins.tand || 0].join(', ') + (ins.wires && String(ins.wires).trim() ? ', ' + String(ins.wires).trim() : ''));
    const ho = (model.objects || []).filter(o => o.type === 'house').map(o => 'Sommerwire HOUSE: ' + [o.x, o.y, o.len, o.wid, o.eave, o.ridge, o.rot, o.roof, o.grid, o.gutters || 'none', +o.pipes || 0, +o.rEarth || 0].map(v => (typeof v === 'number' ? +(+v).toFixed(4) : v)).join(', '));
    // design parameters and the cells written as expressions (wires w, sources s, loads l, lines t, houses h), which the sections above
    // only hold as numbers; MMANA-GAL keeps these lines as comment text
    (model.params || []).forEach(q => ext.push('Sommerwire PAR: ' + [String(q.name).trim(), q.kind || 'number', String(q.value).replace(/[\s,]+/g, '')].join(', ') +
      (String(q.note || '').trim() ? ', ' + String(q.note).replace(/[\r\n]+/g, ' ').trim() : '')));
    (model.exprs || []).forEach(([ref, field, ex]) => ext.push('Sommerwire EXPR: ' + ref + ', ' + field + ', ' + String(ex).replace(/[\s,]+/g, '')));
    L.push('### Comment ###', [model.comment || ''].concat(tl, ho, ext).filter(x => x !== '').join('\r\n'));
    return L.join('\r\n') + '\r\n';
  }

  // the band strip's frequencies in MHz: positive numbers, ascending, each once, at most 16
  function bandList(list) {
    const fl = (Array.isArray(list) ? list : []).map(v => +(+v).toFixed(6)).filter(f => f > 0 && Number.isFinite(f)).sort((a, b) => a - b);
    return fl.filter((f, i) => !i || f !== fl[i - 1]).slice(0, 16);
  }

  function maaWatts(value) {
    return value != null && String(value).trim() !== '' && Number.isFinite(+value) ? +value : undefined;
  }

  /* ---------- optimizer variables ----------
   * var = { type: 'len-c'|'len-b'|'pos'|'end'|'load', idx, axis:'x'|'y'|'z', end:'b'|'e', field:'L'|'C'|'R'|'X', min, max }
   * len-c: wire length, centre fixed · len-b: wire length, begin fixed · pos: wire centre coordinate
   * end: one end point coordinate · load: a load value. Moved points drag every wire end that touches them.
   */
  const AX = { x: 0, y: 1, z: 2 };
  const wirePts = w => [[w.x1, w.y1, w.z1], [w.x2, w.y2, w.z2]];
  function setPt(w, k, p) { if (k === 0) { w.x1 = p[0]; w.y1 = p[1]; w.z1 = p[2]; } else { w.x2 = p[0]; w.y2 = p[1]; w.z2 = p[2]; } }
  function movePoint(m, old, np) {
    const t = 1e-6;
    m.wires.forEach(w => wirePts(w).forEach((p, k) => {
      if (Math.abs(p[0] - old[0]) < t && Math.abs(p[1] - old[1]) < t && Math.abs(p[2] - old[2]) < t) setPt(w, k, np);
    }));
  }
  /* Design parameters as optimizer variables (GitHub issue #31). The numeric model then carries m.ptmpl =
     { params: [{ name, value, kind }], lambda, cells: [['w' | 's' | 'l' | 't', index, field, expression]] }: the
     parameters and every wire, source, load or line cell written as an expression. A trial gives some parameters a number; the parameters after them and
     the cells are evaluated again, so everything that uses a parameter follows it (both halves of an element, all the
     elements of an array), as it does when the value is changed by hand. */
  function paramRebuild(m, set) {
    const T = m.ptmpl; if (!T) return;
    const ps = T.params.map((q, i) => (set.has(i) ? Object.assign({}, q, { value: set.get(i) }) : q));
    const env = paramValues(ps, T.lambda).env;
    T.cells.forEach(([t, i, c, ex]) => {
      const v = evalExpr(ex, T.lambda, env);
      if (t === 'w') { const w = m.wires[i]; if (w) w[c] = c === 'r' ? v / 1000 : c === 'seg' ? Math.round(v) || 0 : v; }
      else {
        const x = (t === 's' ? m.sources : t === 'l' ? m.loads : m.tls)[i], n = cellNumber(t, c, ex, T.lambda, env);
        // such a trial has no meaning, and must not pass for one without the load or line: the optimizer rules it out
        if (Number.isNaN(n)) throw new Error('With these parameter values ' + ex + ' is not a number.');
        if (x) x[c] = n;
      }
    });
  }
  function varValue(m, v) {
    if (v.type === 'param') return m.ptmpl ? paramValues(m.ptmpl.params, m.ptmpl.lambda).values[v.idx] ?? NaN : NaN;
    if (v.type === 'load') { const l = m.loads[v.idx]; return l ? +l[v.field] || 0 : NaN; }
    const w = m.wires[v.idx]; if (!w) return NaN;
    const [A, B] = wirePts(w);
    if (v.type === 'len-c' || v.type === 'len-b') return len(sub(B, A));
    if (v.type === 'pos') return (A[AX[v.axis]] + B[AX[v.axis]]) / 2;
    if (v.type === 'end') return (v.end === 'b' ? A : B)[AX[v.axis]];
    return NaN;
  }
  function applyVar(m, v, val) {
    if (v.type === 'load') { if (m.loads[v.idx]) m.loads[v.idx][v.field] = val; return; }
    const w = m.wires[v.idx]; if (!w) return;
    const [A, B] = wirePts(w);
    const L = len(sub(B, A)); const u = L > 0 ? scl(sub(B, A), 1 / L) : [0, 0, 0];
    if (v.type === 'len-c') {
      const c = scl(add(A, B), 0.5);
      movePoint(m, A, sub(c, scl(u, val / 2))); movePoint(m, B, add(c, scl(u, val / 2)));
    } else if (v.type === 'len-b') {
      movePoint(m, B, add(A, scl(u, val)));
    } else if (v.type === 'pos') {
      const k = AX[v.axis], d = val - (A[k] + B[k]) / 2;
      const nA = A.slice(), nB = B.slice(); nA[k] += d; nB[k] += d;
      movePoint(m, A, nA); movePoint(m, B, nB);
    } else if (v.type === 'end') {
      const P = v.end === 'b' ? A : B, nP = P.slice(); nP[AX[v.axis]] = val;
      movePoint(m, P, nP);
    }
  }
  function applyVars(model, vars, vals) {
    const m = JSON.parse(JSON.stringify(model));
    // parameters first: they set the cells that use them; then the variables that move wires or change loads
    const set = new Map();
    vars.forEach((v, i) => { if (v.type === 'param') set.set(v.idx, vals[i]); });
    if (set.size) paramRebuild(m, set);
    vars.forEach((v, i) => { if (v.type !== 'param') applyVar(m, v, vals[i]); });
    return m;
  }

  /* The feed-point impedance the Results table shows (R, jX, SWR): the first source after its ideal Balun ratio, or
     at the input of a real unun or balun when one is chosen. Without the far field, so the optimizer and Find resonance
     can use it cheaply and score the same impedance that Calculate reports. */
  function feedImpedance(model, f, res) {
    res = res || solve(model, f);
    const s = res.sources[0], X = model.xfmr && model.xfmr.topo ? model.xfmr : null;
    let R = s.R, Xr = s.X;
    if (X && res.sources.length === 1) { const xa = xfmrAnalyze(X, f * 1e6, [s.Rant, s.Xant]); R = xa.R; Xr = xa.X; }
    const z0 = +model.z0 || 50, g = divC(R - z0, Xr, R + z0, Xr), gm = Math.hypot(g[0], g[1]);
    return { R, X: Xr, swr: gm >= 1 ? Infinity : (1 + gm) / (1 - gm), res };
  }
  // the frequency near f where that impedance has no reactance (secant search, within half to one and a half times f)
  function findResonance(model, f) {
    let f0 = f * 0.98, f1 = f * 1.02, x0 = feedImpedance(model, f0).X, x1 = feedImpedance(model, f1).X;
    for (let it = 0; it < 30 && Math.abs(x1) > 0.01 && x1 !== x0; it++) {
      const f2 = Math.min(Math.max(f1 - x1 * (f1 - f0) / (x1 - x0), f * 0.5), f * 1.5);
      f0 = f1; x0 = x1; f1 = f2; x1 = feedImpedance(model, f1).X;
    }
    return { f: f1, X: x1 };
  }

  /* goals = { swr:{w,target}, jx:{w}, gain:{w}, fb:{w,cap}, el:{w,target} } — cost is minimised */
  function evalGoals(model, freqs, goals) {
    const needPat = goals.gain.w > 0 || goals.fb.w > 0 || goals.el.w > 0;
    const z0 = +model.z0 || 50;
    let cost = 0; const per = [];
    for (const f of freqs) {
      let r;
      if (needPat) { const a = analyze(model, f); r = { f, R: a.R, X: a.X, swr: a.swr, gain: a.gain, fb: a.fb, el: a.el, approx: a.approx }; }
      else {
        const fz = feedImpedance(model, f);
        r = { f, R: fz.R, X: fz.X, swr: fz.swr, gain: NaN, fb: NaN, el: NaN, approx: !!fz.res.mirrorMix };
      }
      let c = 0;
      if (goals.swr.w) c += goals.swr.w * Math.max(0, Math.min(r.swr, 50) - goals.swr.target);
      if (goals.jx.w) c += goals.jx.w * Math.abs(r.X) / z0;
      if (goals.gain.w) c -= goals.gain.w * r.gain / 3;
      if (goals.fb.w) c -= goals.fb.w * Math.min(r.fb, goals.fb.cap) / 10;
      if (goals.el.w) c += goals.el.w * Math.abs(r.el - goals.el.target) / 5;
      cost += c; per.push(r);
    }
    return { cost: cost / freqs.length, per, approx: per.some(r => r.approx) };
  }

  /* Bounded Nelder–Mead on variables scaled to [0,1], restarted with smaller steps. step() runs one evaluation. */
  function makeOptimizer(model, vars, goals, freqs, maxEval) {
    checkGroundGeometry(model);
    const n = vars.length;
    const lo = vars.map(v => +v.min), hi = vars.map(v => +v.max);
    const clamp = t => Math.min(1, Math.max(0, t));
    const toVals = x => x.map((t, i) => lo[i] + (hi[i] - lo[i]) * clamp(t));
    const x0 = vars.map((v, i) => clamp((varValue(model, v) - lo[i]) / ((hi[i] - lo[i]) || 1)));
    const st = { evals: 0, best: null, start: null, history: [], steps: [], done: false };
    function f(x) {
      st.evals++;
      const vals = toVals(x);
      let r;
      try { r = evalGoals(applyVars(model, vars, vals), freqs, goals); if (!Number.isFinite(r.cost)) r.cost = 1e6; }
      catch (e) {
        if (!st.start) throw e;
        r = { cost: 1e6, per: [] };
      }
      let pen = x.reduce((s, t) => s + (t < 0 ? -t : t > 1 ? t - 1 : 0), 0) * 10;
      // A trial that makes a wire touch the ground switches the whole model to the perfect mirror (approximate
      // impedance, and over real ground an approximate, often too high gain). That is a change of model, not an
      // improvement, so when the start was a proper solve such trials are ruled out.
      if (st.start && !st.start.approx && r.approx) { pen += 1000; st.switched = (st.switched || 0) + 1; }
      const c = r.cost + pen;
      if (!st.start) st.start = { cost: c, vals, per: r.per, approx: !!r.approx };
      if (!st.best || c < st.best.cost) { st.best = { cost: c, vals, per: r.per, x: x.map(clamp) }; st.steps.push({ at: st.evals, cost: c, vals, per: r.per }); }
      st.history.push(st.best.cost);
      return c;
    }
    function* nm(xs, step) {
      let S = [xs.slice()];
      for (let i = 0; i < n; i++) { const p = xs.slice(); p[i] += p[i] + step <= 1 ? step : -step; S.push(p); }
      let F = [];
      for (const p of S) { F.push(f(p)); yield; }
      while (st.evals < maxEval) {
        const idx = F.map((v, i) => i).sort((a, b) => F[a] - F[b]);
        S = idx.map(i => S[i]); F = idx.map(i => F[i]);
        let spread = 0;
        for (let i = 1; i <= n; i++) for (let j = 0; j < n; j++) spread = Math.max(spread, Math.abs(S[i][j] - S[0][j]));
        if (spread < 2e-4 || F[n] - F[0] < 1e-10) return;
        const c = new Array(n).fill(0);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i][j] / n;
        const W = S[n];
        const xr = c.map((v, j) => v + (v - W[j])); const fr = f(xr); yield;
        if (fr < F[0]) {
          const xe = c.map((v, j) => v + 2 * (v - W[j])); const fe = f(xe); yield;
          if (fe < fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; }
        } else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
        else {
          const outside = fr < F[n];
          const xc = outside ? c.map((v, j) => v + 0.5 * (xr[j] - v)) : c.map((v, j) => v + 0.5 * (W[j] - v));
          const fc = f(xc); yield;
          if (fc < (outside ? fr : F[n])) { S[n] = xc; F[n] = fc; }
          else {
            for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, j) => S[0][j] + 0.5 * (v - S[0][j])); F[i] = f(S[i]); yield; }
          }
        }
      }
    }
    function* run() {
      let x = x0, step = 0.15;
      for (let round = 0; round < 4 && st.evals < maxEval; round++) { yield* nm(x, step); x = st.best.x; step *= 0.35; }
    }
    const gen = run();
    st.step = () => { if (st.done) return true; const r = gen.next(); if (r.done || st.evals >= maxEval) st.done = true; return st.done; };
    return st;
  }

  function portPoint(mesh, spec) {
    const loc = locate(mesh, spec); if (!loc) return null;
    const sg = mesh.segs[loc.seg]; return loc.half % 2 ? sg.p1 : sg.p0;
  }

  root.MM = { bandList, cellNumber, loadFields, CELL_EMPTY, paramValues, paramNameError, EXPR_RESERVED, psiC, mediumOf, measuredZ, zfCheck, parseZTable, efficiency, tunerMatch, FERRITE, TOROIDS, CURIE, XFMR_PRESETS, ferriteMu, toroid, windingZ, xfmrAnalyze, xfmrRatio, coreRise, coreLimit, fluxLoss, fluxLimit, HIFLUX, HTC, chokeZ, CABLES, cableLoss, cableFit, feedLine, feedOf, boomFraction, straightGroups, complexDepth, portPoint, evalExpr, buildMesh, solve, makePattern, analyze, finerModel, segCheck, voltagesFor, parseMAA, toMAA, parsePos, MATERIALS, lambdaOf, dB, C0,
    varValue, applyVars, evalGoals, makeOptimizer, feedImpedance, findResonance };
})(typeof globalThis !== 'undefined' ? globalThis : self);
