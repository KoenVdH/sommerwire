// Phase 4 of buried wires (plans/buried-radials.md): the far field of currents in the soil and the power balance.
// A current in the soil reaches the sky through the surface; by reciprocity its far field is the plane wave from that
// direction transmitted into the soil (Fresnel transmission, the decay to the element's depth). Checked against an exact
// limit (soil = air), against the far limit of the Sommerfeld soil-to-air field of phase 2, and for the power balance
// over lossless soil, where everything the feed supplies leaves either into the sky or into the soil.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const F = 7.1, LAM = 299.792458 / F, K0 = 2 * Math.PI / LAM, ETA = 376.730313668;
const V = (z1, z2, seg, r = 0.005, x = 0) => ({ x1: x, y1: 0, z1, x2: x, y2: 0, z2, r, seg });
const C = (r, i = 0) => [r, i], add = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], sc = (a, s) => [a[0] * s, a[1] * s];
const div = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
const cexp = (re, im) => { const a = Math.exp(re); return [a * Math.cos(im), a * Math.sin(im)]; };
const sqrtc = (re, im) => { const m = Math.hypot(re, im); let r = Math.sqrt((m + re) / 2), i = Math.sqrt(Math.max(0, (m - re) / 2)); if (im < 0) i = -i; return [r, i]; };

// a 10 m vertical fed 0.3 m above the ground, continuing into a rod down to -1.5 m
const rod = g => ({ ground: g, material: 0, wires: [V(0.3, 10.3, 20), V(-0.5, 0.3, 6), V(-1.5, -0.5, 6)], sources: [{ pos: 'w1b' }] });
// a sloping wire from 2 m above into the soil, fed where it meets a horizontal wire
const slant = g => ({ ground: g, material: 0, wires: [{ x1: 0, y1: 0, z1: 2, x2: 6, y2: 0, z2: -1, r: 0.001, seg: 30 }, { x1: 0, y1: 0, z1: 2, x2: -5, y2: 0, z2: 2, r: 0.001, seg: 20 }], sources: [{ pos: 'w1b' }] });
const buriedDipole = (g, d = 0.5) => ({ ground: g, material: 0, wires: [{ x1: 0, y1: -5, z1: -d, x2: 0, y2: 5, z2: -d, r: 0.001, seg: 21 }], sources: [{ pos: 'w1c' }] });
// a quarter-wave vertical fed 5 cm above the ground, with 10 m radials 5 cm below (joined by a stub through the surface)
// or 5 cm above
const radials = (g, nr, z, material = 1) => ({ ground: g, material, wires: [V(0.05, 10.25, 20), ...(z < 0 ? [V(z, 0.05, 2)] : []),
  ...Array.from({ length: nr }, (_, i) => ({ x1: 0, y1: 0, z1: z < 0 ? z : 0.05, x2: 10 * Math.cos(2 * Math.PI * i / nr), y2: 10 * Math.sin(2 * Math.PI * i / nr), z2: z < 0 ? z : 0.05, r: 0.001, seg: 20 }))],
  sources: [{ pos: 'w1b' }] });

test('soil equal to air: the pattern of wires in and through the soil is the free-space pattern', () => {
  const top = { x1: -3, y1: 0, z1: 2, x2: 0, y2: 0, z2: 2, r: 0.001, seg: 6 };
  const pairs = [
    // a wire through the surface; in free space the same mesh comes from two wires
    [{ ground: { type: 2, eps: 1, sigma: 0 }, wires: [top, V(2, -1, 6, 0.002)], sources: [{ pos: 'w1e' }] },
      { wires: [top, V(2, 0, 4, 0.002), V(0, -1, 2, 0.002)], sources: [{ pos: 'w1e' }] }],
    // a wire wholly in the soil
    [buriedDipole({ type: 2, eps: 1, sigma: 0 }), buriedDipole(undefined)],
  ];
  for (const [ms, mf] of pairs) {
    if (!mf.ground) delete mf.ground;
    const ps = MM.makePattern(MM.solve(ms, F), ms), pf = MM.makePattern(MM.solve(mf, F), mf);
    let worst = 0;
    for (let el = 1; el < 90; el += 7) for (let az = 0; az < 360; az += 23) {
      const a = ps.gain(el, az), b = pf.gain(el, az);
      worst = Math.max(worst, Math.abs(a.v - b.v) / b.tot, Math.abs(a.h - b.h) / b.tot);
    }
    assert.ok(worst < 1e-10, 'worst ' + worst);
  }
});

test('the transmitted far field is the far limit of the Sommerfeld soil-to-air field', () => {
  // The total field of a unit element in the soil seen from the air (static term with k1 at the true position, charge
  // times tau, plus the Sommerfeld remainder of phase 2), times R e^{jk0R} / k0^2, tends to the far-field coupling the
  // pattern uses. It has a 1/R near-field term (2-5 % at 10 wavelengths, half that at 20); extrapolated from 10 and 20
  // wavelengths (Richardson) the two agree within 1e-4 to 3e-3. (Far above a few tens of wavelengths the Sommerfeld
  // quadrature, built for the near zone, loses accuracy, and in wet soil already at 20 wavelengths and 70 degrees.)
  const cases = [[20, 30, 0.3, [1, 0, 0]], [45, 100, 1.0, [0.6, 0.8, 0]], [70, 200, 0.5, [0, 0, 1]], [30, 0, 0.2, [0.5, 0.5, Math.SQRT1_2]]];
  for (const [er, sg] of [[13, 0.005], [4, 0], [30, 0.03]]) {
    const c = SOMM.context(K0, er, 60 * LAM * sg), ec = [c.er, c.eim];
    const m1 = Math.hypot(c.k1r, c.k1i), k1 = [Math.sqrt((m1 + c.k1r) / 2), -Math.sqrt((m1 - c.k1r) / 2)];
    // t . (k0^2 s g + tau grad grad g . s), g = e^{-jk1R}/R
    const stat = (r, rp, s, t) => {
      const R = [0, 1, 2].map(i => r[i] - rp[i]), Rm = Math.hypot(...R), u = R.map(x => x / Rm);
      const jkR = mul([0, 1], sc(k1, Rm)), e = cexp(k1[1] * Rm, -k1[0] * Rm), e3 = sc(e, 1 / Rm ** 3), k2R2 = mul(sc(k1, Rm), sc(k1, Rm));
      const A = mul(add(add(C(3), sc(jkR, 3)), sc(k2R2, -1)), e3), B = mul(add(C(1), jkR), e3);
      const ts = s[0] * t[0] + s[1] * t[1] + s[2] * t[2], tu = t[0] * u[0] + t[1] * u[1] + t[2] * u[2], su = s[0] * u[0] + s[1] * u[1] + s[2] * u[2];
      return add(sc(e, K0 * K0 * ts / Rm), mul([c.taur, c.taui], add(sc(A, tu * su), sc(B, -ts))));
    };
    const total = (r, rp, s, t) => {
      const dx = r[0] - rp[0], dy = r[1] - rp[1], rho = Math.hypot(dx, dy), cx = dx / rho, cy = dy / rho;
      const I = SOMM.fieldsX(c, SOMM.pointX(c, rho, r[2], -rp[2])), Fc = [0, 1, 2, 3, 4].map(i => [I[2 * i], I[2 * i + 1]]);
      const sr = s[0] * cx + s[1] * cy, sf = -s[0] * cy + s[1] * cx, tr = t[0] * cx + t[1] * cy, tf = -t[0] * cy + t[1] * cx;
      return [s[2] * t[2], s[2] * tr, -sr * t[2], sr * tr, sf * tf].reduce((o, w, i) => add(o, sc(Fc[i], w)), stat(r, rp, s, t));
    };
    for (const [elD, azD, d, s] of cases) {
      if (sg === 0.03 && elD > 45) continue;
      const el = elD * Math.PI / 180, az = azD * Math.PI / 180, ce = Math.cos(el), se = Math.sin(el), ca = Math.cos(az), sa = Math.sin(az);
      const rp = [0.7, -0.4, -d], u = [ce * ca, ce * sa, se], th = [se * ca, se * sa, -ce], ph = [-sa, ca, 0];
      // the pattern's coupling: theta A (q s_rho - cos(el) s_z), phi Th s_phi, phase e^{jk0 cos(el) rho' . a} e^{jk0 q z'}
      const q = sqrtc(ec[0] - ce * ce, ec[1]);
      const A = div(C(2 * se), [ec[0] * se + q[0], ec[1] * se + q[1]]), Th = div(C(2 * se), [se + q[0], q[1]]);
      const f = mul(cexp(0, K0 * ce * (rp[0] * ca + rp[1] * sa)), cexp(-K0 * q[1] * rp[2], K0 * q[0] * rp[2]));
      const far = [mul(mul(A, add(sc(q, s[0] * ca + s[1] * sa), C(-ce * s[2]))), f), mul(sc(Th, -s[0] * sa + s[1] * ca), f)];
      const N = nl => { const R0 = nl * LAM, r = u.map(x => x * R0), p = cexp(0, K0 * R0); return [th, ph].map(t => sc(mul(total(r, rp, s, t), p), R0 / (K0 * K0))); };
      const err = v => Math.hypot(v[0][0] - far[0][0], v[0][1] - far[0][1], v[1][0] - far[1][0], v[1][1] - far[1][1]) / Math.hypot(...far[0], ...far[1]);
      const n10 = N(10), n20 = N(20), rich = [0, 1].map(i => add(sc(n20[i], 2), sc(n10[i], -1)));
      const e10 = err(n10), e20 = err(n20), eR = err(rich), tag = `eps ${er}, sigma ${sg}, el ${elD}, depth ${d}`;
      assert.ok(e10 < 0.06 && Math.abs(e20 / e10 - 0.5) < 0.1, `${tag}: near-field term ${e10} at 10, ${e20} at 20 wavelengths`);
      assert.ok(eR < 4e-3, `${tag}: extrapolated ${eR}`);
    }
  }
});

/* Power leaving into the lossless soil: the far field below the surface, written here from scratch. A plane wave in the
 * soil coming up from direction (el below the horizon, az) is reflected at the surface (TE R'h, TM R'v) and transmitted
 * into the air (T'h, T'v; evanescent beyond the critical angle cos el = 1/n). Radiation intensity n eta k0^2 / (32 pi^2)
 * |F|^2. Elevation in two parts split at the critical angle, where the field of currents in the air has a square-root
 * cusp: el = el_c -+ t^2 with the midpoint rule in t. */
function soilPower(res, model) {
  const er = +model.ground.eps, n = Math.sqrt(er), k = res.k, H = res.mesh.halves;
  let rmax = 0; H.forEach(h => { rmax = Math.max(rmax, Math.hypot(h.mid[0], h.mid[1])); });
  const na0 = Math.max(72, Math.ceil(360 / (LAM / n / (8 * Math.max(rmax, 1e-3)) * 180 / Math.PI)));
  const K = ETA * k * k / (32 * Math.PI * Math.PI) * n;
  const J = H.map((h, i) => ({ x: h.mid[0], y: h.mid[1], z: h.mid[2], j: [0, 1, 2].map(c => [res.halfRe[i] * h.len * h.seg.dir[c], res.halfIm[i] * h.len * h.seg.dir[c]]) }));
  const ecr = Math.acos(1 / n), E = [];
  for (const [a0, a1, sg] of [[0, ecr, -1], [ecr, Math.PI / 2, 1]]) {
    const L = Math.sqrt(a1 - a0), m0 = Math.ceil(800 * (a1 - a0) / (Math.PI / 2));
    for (let i = 0; i < m0; i++) { const t = (i + 0.5) / m0 * L; E.push([ecr + sg * t * t, 2 * t * L / m0]); }
  }
  let sum = 0;
  for (const [e, de] of E) {
    const ce = Math.cos(e), se = Math.sin(e), a = 1 - er * ce * ce, p = a >= 0 ? [Math.sqrt(a), 0] : [0, -Math.sqrt(-a)];
    const Rh = div([n * se - p[0], -p[1]], [n * se + p[0], p[1]]), Th = div(C(2 * n * se), [n * se + p[0], p[1]]);
    const Rv = div([se - n * p[0], -n * p[1]], [se + n * p[0], n * p[1]]), Tv = div(C(-2 * n * se), [se + n * p[0], n * p[1]]);
    const m = Math.max(16, Math.ceil(na0 * ce)), dm = 2 * Math.PI / m;
    let rs = 0;
    for (let ia = 0; ia < m; ia++) {
      const az = (ia + 0.5) * dm, ca = Math.cos(az), sa = Math.sin(az);
      let Ft = C(0), Fp = C(0);
      for (const h of J) {
        const jr = add(sc(h.j[0], ca), sc(h.j[1], sa)), jp = add(sc(h.j[0], -sa), sc(h.j[1], ca)), jz = h.j[2];
        const hp = k * n * ce * (h.x * ca + h.y * sa);
        if (h.z < 0) {
          // incident (theta: -se rho - ce z) and reflected (se rho - ce z)
          const up = cexp(0, hp - k * n * se * h.z), dn = cexp(0, hp + k * n * se * h.z);
          Ft = add(Ft, add(mul(add(sc(jr, -se), sc(jz, -ce)), up), mul(mul(Rv, add(sc(jr, se), sc(jz, -ce))), dn)));
          Fp = add(Fp, add(mul(jp, up), mul(mul(Rh, jp), dn)));
        } else {
          // transmitted into the air (theta: p rho + n ce z), phase e^{-j k p z}
          const f = cexp(k * p[1] * h.z, hp - k * p[0] * h.z);
          Ft = add(Ft, mul(mul(Tv, add(mul(p, jr), sc(jz, n * ce))), f));
          Fp = add(Fp, mul(mul(Th, jp), f));
        }
      }
      rs += K * (Ft[0] ** 2 + Ft[1] ** 2 + Fp[0] ** 2 + Fp[1] ** 2);
    }
    sum += rs * ce * de * dm;
  }
  return sum;
}

test('lossless soil: the input power leaves into the sky and into the soil', () => {
  // Lossless wires and soil (sigma = 0): the sky integral of the pattern plus the power radiated into the soil must
  // equal the input power. A dipole wholly in the air checks the soil integral against the validated pattern of
  // currents above the ground; the others check the transmitted far field of currents in the soil together with the
  // feed impedance of phases 2 and 3. Found: 0.999-1.0015 (the air dipole 0.9998-0.9999).
  const cases = [['dipole 3 m up', g => ({ ground: g, material: 0, wires: [{ x1: 0, y1: -10, z1: 3, x2: 0, y2: 10, z2: 3, r: 0.001, seg: 21 }], sources: [{ pos: 'w1c' }] })],
    ['buried dipole', g => buriedDipole(g)], ['vertical with a rod', rod], ['sloping wire', slant], ['4 buried radials', g => radials(g, 4, -0.05, 0)]];
  for (const er of [4, 10]) for (const [name, mk] of cases) {
    if (er === 4 && /radials|sloping/.test(name)) continue;
    const m = mk({ type: 2, eps: er, sigma: 0 }), res = MM.solve(m, F), pat = MM.makePattern(res, m);
    const eff = MM.efficiency(res, pat, m), sky = eff.avg, soil = soilPower(res, m) / res.Pin;
    assert.ok(Math.abs(sky + soil - 1) < 2e-3, `eps ${er}, ${name}: sky ${sky} + soil ${soil} = ${sky + soil}`);
    // the ground loss of the efficiency is then the power into the soil
    assert.ok(Math.abs(eff.ground - soil) < 2e-3, `eps ${er}, ${name}: ground loss ${eff.ground}, into the soil ${soil}`);
  }
});

test('buried radials in average soil: efficiency adds up, and buried radials lose more than raised ones, less so the more there are', () => {
  const g = { type: 2, eps: 13, sigma: 0.005 }, gap = [];
  let prev = 0;
  for (const nr of [4, 16, 60]) {
    const b = MM.analyze(radials(g, nr, -0.05), F, { eff: true }), r = MM.analyze(radials(g, nr, 0.05), F, { eff: true });
    for (const a of [b, r]) {
      const e = a.eff;
      assert.ok(Math.abs(e.rad + e.wire + e.ins + e.load + e.line + e.ground - 1) < 1e-9 && e.ground > 0.5 && e.ground < 0.9 && !e.approx);
    }
    assert.ok(b.eff.rad > prev, `${nr} buried radials: efficiency ${b.eff.rad} after ${prev}`);
    prev = b.eff.rad;
    gap.push(r.gain - b.gain);
  }
  // 4: 2.2 dB, 16: 0.6 dB, 60: -0.2 dB (buried a little better): the trend N6LF measured
  assert.ok(gap[0] > 1.5 && gap[1] > 0.2 && gap[1] < gap[0] / 2 && Math.abs(gap[2]) < 0.5, 'gain gaps ' + gap);
});

test('a buried wire radiates less into the sky the deeper it lies', () => {
  // Average soil at 7.1 MHz loses about 2 dB per metre. Straight up, every element of a horizontal buried dipole has the
  // same phase, so the zenith gain over the squared current moment falls with depth exactly as e^{-2 k0 Im(sqrt eps_c) d}
  // (relative to 0.1 m), whatever the current distribution; the efficiency falls with it.
  const g = { type: 2, eps: 13, sigma: 0.005 }, c = SOMM.context(K0, 13, 60 * LAM * 0.005), q = sqrtc(c.er, c.eim);
  let prev = 1, gz0 = 0;
  for (const d of [0.1, 0.5, 1, 2]) {
    const a = MM.analyze(buriedDipole(g, d), F, { eff: true });
    assert.ok(a.eff.rad < prev, `depth ${d}: efficiency ${a.eff.rad} after ${prev}`);
    prev = a.eff.rad;
    const H = a.res.mesh.halves, mr = H.reduce((x, h, i) => x + a.res.halfRe[i] * h.len * h.seg.dir[1], 0), mi = H.reduce((x, h, i) => x + a.res.halfIm[i] * h.len * h.seg.dir[1], 0);
    const gz = a.pat.gain(90, 0).tot * a.res.Pin / (mr * mr + mi * mi);
    if (d === 0.1) { gz0 = gz; continue; }
    const want = -2 * K0 * Math.abs(q[1]) * (d - 0.1) * 10 / Math.LN10, got = 10 * Math.log10(gz / gz0);
    assert.ok(Math.abs(got - want) < 1e-9, `depth ${d}: ${got} dB, decay ${want} dB`);
  }
});
