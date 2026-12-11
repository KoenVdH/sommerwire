/* Sommerwire — Copyright (c) 2026 ON9PK Koen Van den Heuvel and contributors. MIT License (see LICENSE). */
/* Starting antennas for the New dialog.
 * Every type has its own settings (height, wire, shape) and a builder that lays out the wires. Lengths are
 * written with R (one wavelength at the design frequency), so they follow the design frequency afterwards;
 * heights stay in metres. A coordinate is a pair [a, b]: a metres plus b wavelengths.
 * When a design is created, the tuner calculates it at the design frequency, over the chosen ground, and
 * scales its resonant lengths until the reactance at the feed point is zero; beams tune their driven element
 * with the parasitic elements sized from a lone dipole of the same wire. So every combination of wire,
 * height, angle or radials starts close to resonance.
 */
(function (root) {
  const rad = d => d * Math.PI / 180;
  const P = v => (Array.isArray(v) ? v : [v, 0]);
  const add = (...v) => v.map(P).reduce((s, q) => [s[0] + q[0], s[1] + q[1]], [0, 0]);
  const mul = (v, k) => { const q = P(v); return [q[0] * k, q[1] * k]; };
  const wl = b => [0, b];
  // a wire between two points, each [x, y, z] of coordinates
  const W = (p1, p2) => ({ p1: p1.map(P), p2: p2.map(P) });
  const lam = (p, v) => P(v)[0] + P(v)[1] * p._lam;

  const BANDS = [['160 m', 1.84], ['80 m', 3.65], ['60 m', 5.36], ['40 m', 7.1], ['30 m', 10.12], ['20 m', 14.175], ['17 m', 18.12],
    ['15 m', 21.2], ['12 m', 24.94], ['10 m', 28.5], ['6 m', 50.15], ['2 m', 145], ['70 cm', 435]];
  const MAT_COPPER = 1, MAT_ALU = 2;

  // the settings every type can show; a type lists the ones it uses, with its own label and default
  const num = (id, label, def, min, max, step) => ({ id, label, def, min, max, step: step || 'any' });
  const sel = (id, label, def, options) => ({ id, label, def, options });

  // a fan of radials from a hub, each len long, sloping down by slope degrees
  function radials(hub, n, len, slope, turn) {
    const out = [], c = Math.cos(rad(slope)), s = Math.sin(rad(slope));
    for (let i = 0; i < n; i++) {
      const a = rad(turn + 360 * i / n);
      out.push(W(hub, [add(hub[0], mul(len, c * Math.cos(a))), add(hub[1], mul(len, c * Math.sin(a))), add(hub[2], mul(len, -s))]));
    }
    return out;
  }
  // a square loop, side a, standing in the Y–Z plane with its bottom at h (or lying flat at h)
  function square(a, h, x, flat) {
    const s = mul(a, 0.5), n = mul(a, -0.5);
    if (flat) return [W([n, n, h], [n, s, h]), W([n, s, h], [s, s, h]), W([s, s, h], [s, n, h]), W([s, n, h], [n, n, h])];
    const top = add(h, a);
    return [W([x, n, h], [x, s, h]), W([x, s, h], [x, s, top]), W([x, s, top], [x, n, top]), W([x, n, top], [x, n, h])];
  }

  // long-wire beams: the gap of the feed (and termination) wire across the apex, in wavelengths, and the angle that
  // lines up the main lobes of the legs. A long wire of L wavelengths has its main lobe at cos θ = 1 − k/L from its
  // axis, with k = 0.371 for a travelling wave (the rhombic's legs; J. D. Kraus, Antennas) and about 0.3 for the
  // standing wave on the unterminated vee; both agree with Sommerwire's own scans of the gain over average ground
  const GAP = 0.01;
  const rhombicAngle = L => Math.acos(1 - 0.371 / L) * 180 / Math.PI;
  const veeAngle = L => 2 * Math.acos(1 - 0.3 / L) * 180 / Math.PI;

  // design parameters a type offers (GitHub issue #31): a name, the setting it stands for ('t' and 't0' are the tuned
  // scales of the resonant and the parasitic lengths; several settings move together), its value as a coordinate
  // pair, and a note. Lengths in wavelengths get lam: true; heights are metres.
  const K = (name, s, note, v) => ({ name, s, note, v });
  const Kh = (note, s = 'h') => K('Hgt', s, note, p => [p[Array.isArray(s) ? s[0] : s], 0]);
  const Kt = (name, k, note) => K(name, 't', note, (p, t) => wl(k * t));
  const Kl = (name, s, note) => K(name, s, note, p => wl(+p[s]));

  /* Log-periodic dipole array after R. L. Carrel, "Analysis and design of the log-periodic dipole antenna" (1961), with
     the corrections of P. C. Butson and G. T. Thompson (1976), as the ARRL Antenna Book gives them: elements Ln = L1·τⁿ
     and spacings dn = 2σ·Ln, the longest half a wavelength at the lowest frequency, as many elements as the structure
     bandwidth needs, Bs = B·(1.1 + 7.7(1 − τ)²·cot α) with cot α = 4σ/(1 − τ), and the feeder impedance that gives the
     wanted input resistance R0 from the mean impedance of the elements, Za = 120(ln(L/d) − 2.25), with σ' = σ/√τ. */
  const sigmaOpt = tau => Math.max(0.03, 0.258 * tau - 0.066);
  function lpdaDesign(p) {
    const tau = +p.tau, sig = +p.sigma > 0 ? +p.sigma : sigmaOpt(tau), B = Math.max(1.05, +p.fhi / p._f);
    const cot = 4 * sig / (1 - tau), Bs = B * (1.1 + 7.7 * (1 - tau) * (1 - tau) * cot);
    const n = Math.min(40, Math.max(3, Math.ceil(1 + Math.log(Bs) / Math.log(1 / tau))));
    const Lmid = 0.5 * p._lam * Math.pow(tau, (n - 1) / 2), Za = 120 * (Math.log(Lmid / p._d) - 2.25), R0 = +p.r0 || 50;
    const k = R0 / (8 * (sig / Math.sqrt(tau)) * Za), z0 = R0 * k + R0 * Math.sqrt(k * k + 1);
    return { tau, sig, n, z0: Math.round(z0 * 10) / 10, R0 };
  }
  const TYPES = {
    dipole: {
      group: 'Dipoles', label: 'Half-wave dipole',
      height: num('h', 'Height (m)', 10, 0.1), tune: true,
      knobs: [Kh('height of the wire'), Kt('Len', 0.5, 'length of the wire, tuned to resonance')],
      hint: 'A straight wire fed at its centre, horizontal at the height you set, tuned to resonance: about 60–75 Ω at half a wavelength or more above real ground, less when it is low.',
      build(p, t) { const a = wl(0.25 * t); return { wires: [W([0, mul(a, -1), p.h], [0, a, p.h])], src: 'w1c' }; }
    },
    invv: {
      group: 'Dipoles', label: 'Inverted V',
      height: num('h', 'Apex height (m)', 12, 0.1), tune: true,
      knobs: [Kh('height of the apex'), Kt('Len', 0.5, 'length of the two legs together, tuned to resonance')],
      fields: [num('angle', 'Angle between the legs (°)', 120, 60, 180, 1)],
      hint: 'A dipole hung from one support, fed at the apex, its legs sloping down: about 40–60 Ω at 90–120° between the legs, which suits 50 Ω coax. A narrower angle lowers the impedance and the resonant length.',
      build(p, t) {
        const g = wl(0.25 * t), h = Math.sin(rad(p.angle / 2)), v = Math.cos(rad(p.angle / 2));
        return { wires: [W([0, 0, p.h], [0, mul(g, -h), add(p.h, mul(g, -v))]), W([0, 0, p.h], [0, mul(g, h), add(p.h, mul(g, -v))])], src: 'w1b' };
      }
    },
    ocf: {
      group: 'Dipoles', label: 'Off-centre-fed dipole (OCF)',
      height: num('h', 'Height (m)', 10, 0.1), tune: true, ratio: 4,
      knobs: [Kh('height of the wire'), Kt('Len', 0.5, 'length of the wire, tuned to resonance')],
      fields: [num('off', 'Feed point from one end (% of the length)', 33, 5, 50, 1)],
      hint: 'A half-wave dipole fed off centre through a 4:1 balun, ideal and lossless (Balun 4 on the source). Fed a third of the way along (FD4 or Windom style) it works on several even harmonics too; on the fundamental the wire shows about 100 Ω there, 25 Ω after the balun. Fed at 20 % it shows about 200 Ω, 50 Ω after the balun. Choose a real 4:1 under Unun or balun on the Calculate tab for its losses.',
      build(p, t) {
        const a = wl(0.5 * t), f = p.off / 100;
        return { wires: [W([0, mul(a, -f), p.h], [0, 0, p.h]), W([0, 0, p.h], [0, mul(a, 1 - f), p.h])], src: 'w2b' };
      }
    },
    efhw: {
      group: 'End-fed wires', label: 'End-fed half-wave (EFHW)',
      height: num('h', 'Feed point height (m)', 10, 0.1), tune: 'swr', ratio: 49,
      knobs: [Kh('height of the feed point; the far end and the counterpoise move with it', ['h', 'far']),
        K('Len', 't', 'length of the wire, trimmed for the lowest SWR', (p, t) => [0.5 * t * p._lam, 0])],
      fields: [num('far', 'Far end height (m)', 10, 0.1)],
      hint: 'A half-wave wire fed at one end through a 49:1 unun, ideal and lossless (Balun 49 on the source), its length trimmed for the lowest SWR (an end-fed wire against a short counterpoise never quite reaches zero reactance). Below the feed point a wire of 0.05 λ stands for the outside of the coax up to a choke, the counterpoise the unun works against. Set the far end lower or higher to make it a sloper. Choose a real 49:1 under Unun or balun on the Calculate tab for its core and copper loss.',
      build(p, t) {
        const L = 0.5 * t * p._lam, dz = Math.max(-L, Math.min(L, p.far - p.h)), dy = Math.sqrt(L * L - dz * dz);
        return { wires: [W([0, 0, add(p.h, wl(-0.05))], [0, 0, p.h]), W([0, 0, p.h], [0, dy, p.far])], src: 'w2b' };
      }
    },
    efrw: {
      group: 'End-fed wires', label: 'End-fed random wire',
      height: num('h', 'Far end height (m)', 8, 0.1), ratio: 9,
      knobs: [Kh('height of the far end; the feed point moves with it', ['h', 'fh']), Kl('Cpoise', 'cp', 'length of the counterpoise')],
      fields: [num('fh', 'Feed point height (m)', 1, 0.1), num('len', 'Wire length (λ)', 0.37, 0.1, 2), num('cp', 'Counterpoise length (λ)', 0.1, 0.02, 1)],
      hint: 'A wire of no particular resonant length, fed at one end through a 9:1 unun (ideal, Balun 9 on the source) against a counterpoise wire along the ground, sloping up from the unun to the far end. It is not tuned to resonance: it is meant for a tuner, and a length that is no multiple of half a wavelength keeps the impedance within reach on several bands.',
      build(p) {
        const L = p.len * p._lam, dz = Math.max(-L, Math.min(L, p.h - p.fh)), dy = Math.sqrt(L * L - dz * dz);
        return { wires: [W([0, wl(-p.cp), p.fh], [0, 0, p.fh]), W([0, 0, p.fh], [0, dy, p.h])], src: 'w2b' };
      }
    },
    vertical: {
      group: 'Verticals', label: 'Ground plane, elevated radials',
      height: num('h', 'Base height (m)', 3, 0.1), tune: true,
      knobs: [Kh('height of the base and the radials'), Kt('Len', 0.25, 'length of the radiator and of each radial, tuned to resonance')],
      fields: [num('n', 'Number of radials', 4, 2, 32, 1), num('slope', 'Radials slope down (°)', 0, 0, 60, 1)],
      hint: 'A quarter-wave radiator above a fan of quarter-wave radials, fed at the base: about 25–35 Ω with horizontal radials, near 50 Ω with radials sloping down some 40–45°.',
      build(p, t) {
        const q = wl(0.25 * t), hub = [0, 0, p.h];
        return { wires: [W(hub, [0, 0, add(p.h, q)])].concat(radials(hub, p.n, q, p.slope, 0)), src: 'w1b' };
      }
    },
    fiveeighth: {
      group: 'Verticals', label: '5/8-wave vertical, elevated radials',
      height: num('h', 'Base height (m)', 3, 0.1), tune: 'coil',
      knobs: [Kh('height of the base and the radials'), Kt('Len', 1, 'length of the radiator, chosen for 50 Ω with the base coil')],
      fields: [num('n', 'Number of radials', 4, 2, 32, 1), num('slope', 'Radials slope down (°)', 0, 0, 60, 1)],
      hint: 'A radiator of about 5/8 wavelength over quarter-wave radials, with a series coil at the base (Q 200): the radiator alone is strongly capacitive, the coil cancels that. Its length is chosen between 0.60 and 0.66 λ for close to 50 Ω, so it matches 50 Ω coax directly; the coil (in the Loads table) is sized for the design frequency. Over good ground it sends more power to low angles than a quarter-wave, about 1.5–2 dB on the horizon; with only a few radials they radiate too and the lobe tilts up.',
      build(p, t) {
        const hub = [0, 0, p.h];
        return { wires: [W(hub, [0, 0, add(p.h, wl(t))])].concat(radials(hub, p.n, wl(0.24), p.slope, 0)), src: 'w1b',
          loads: p._coil ? [{ pos: 'w1b', type: 0, L: p._coil, C: 0, Q: 200, R: 0, X: 0 }] : [] };
      }
    },
    jpole: {
      group: 'Verticals', label: 'J-pole',
      height: num('h', 'Height of the bottom (m)', 5, 0.1), tune: 'tap',
      knobs: [Kh('height of the bottom'), Kt('Len', 0.75, 'length of the long conductor (stub and radiator), tuned'), Kl('Tap', '_tap', 'feed point above the short, tuned for 50 Ω'),
        Kl('Gap', 'sp', 'spacing of the two conductors')],
      fields: [num('sp', 'Spacing of the two conductors (λ)', 0.012, 0.004, 0.05)],
      hint: 'A half-wave radiator on top of a quarter-wave matching stub, shorted at the bottom and fed across the stub a little above the short, so it needs no radials. On Start the lengths are tuned to resonance and the feed point is moved up or down the stub for 50 Ω. Coax fed straight onto it carries current on its outside, which a choke at the feed point stops.',
      build(p, t) {
        const stub = wl(0.25 * t), top = add(p.h, wl(0.75 * t)), tap = add(p.h, wl(p._tap || 0.03)), sp = wl(p.sp), sh = add(p.h, stub);
        return { wires: [
          W([0, 0, p.h], [0, sp, p.h]),          // the short at the bottom
          W([0, 0, p.h], [0, 0, tap]), W([0, 0, tap], [0, 0, top]),     // the long conductor: stub and radiator
          W([0, sp, p.h], [0, sp, tap]), W([0, sp, tap], [0, sp, sh]),  // the short conductor of the stub
          W([0, 0, tap], [0, sp, tap])           // the feed across the stub
        ], src: 'w6c' };
      }
    },
    gvert: {
      group: 'Verticals', label: 'Ground-mounted vertical with radials',
      tune: true,
      knobs: [Kt('Len', 0.25, 'length of the radiator, tuned to resonance'), Kl('Radial', 'rlen', 'length of each radial')],
      fields: [num('n', 'Number of radials', 16, 2, 64, 1), num('rlen', 'Radial length (λ)', 0.25, 0.02, 0.5),
        num('rz', 'Radial height (m, below 0: buried, experimental)', 0.05, -3, 30), sel('rins', 'Radial wire', 'bare', [['bare', 'Bare'], ['pvc', 'Insulated (1 mm PVC)']])],
      hint: 'A quarter-wave vertical at ground level, fed 5 cm above the ground against radials at the height you set: 0.05 m or more raises them; below 0 buries them at that depth (for example −0.02), joined to the feed by a short wire through the surface. Radials lying in the grass behave like buried ones, so model those buried a centimetre or two; 5 cm up they are a different antenna, which loses much less with few radials. Buried radials need Real ground; each calculation then takes a second or more, and tuning several seconds (longer with many radials on the low bands). The soil takes part of the power: a few buried radials lose a lot, 16 to 32 or more lose little. At resonance about 35–45 Ω with 16 or more quarter-wave radials; fewer or shorter radials lose more power in the soil and raise the impedance.',
      build(p, t) {
        // the feed at the radials; buried radials join a feed 5 cm up by a stub through the surface
        const base = p.rz >= 0 ? p.rz : 0.05, hub = [0, 0, p.rz], stub = p.rz < 0 ? [W(hub, [0, 0, base])] : [];
        const wires = [W([0, 0, base], [0, 0, add(base, wl(0.25 * t))])].concat(stub, radials(hub, p.n, wl(p.rlen), 0, 0));
        // insulation on the radials (and the stub), not on the radiator
        const ins = p.rins === 'pvc' ? { t: 1, er: 3.5, tand: 0.02, wires: '2-' + wires.length } : null;
        return { wires, src: 'w1b', ins, buried: p.rz < 0 };
      }
    },
    invl: {
      group: 'Verticals', label: 'Inverted L, elevated radials',
      height: num('h', 'Top of the vertical part (m)', 15, 0.2), tune: true,
      knobs: [K('Top', 'h', 'height of the top of the vertical part', p => [p.h, 0]), K('Base', 'base', 'height of the base and the radials', p => [p.base, 0]),
        Kt('Len', 0.25, 'length of the vertical and horizontal parts together, and of each radial, tuned to resonance')],
      fields: [num('base', 'Base and radial height (m)', 2.5, 0.1), num('n', 'Number of radials', 4, 2, 32, 1)],
      hint: 'A vertical wire that bends over into a horizontal one, a quarter wavelength in all, above quarter-wave radials: the usual 160 and 80 m antenna for an ordinary garden. About 10–25 Ω at resonance, depending on how much of it is vertical; often it is made a little longer and tuned with a series capacitor to 50 Ω.',
      build(p, t) {
        const q = wl(0.25 * t), up = p.h - p.base, hub = [0, 0, p.base];
        return { wires: [W(hub, [0, 0, p.h]), W([0, 0, p.h], [add(q, -up), 0, p.h])].concat(radials(hub, p.n, q, 0, 45)), src: 'w1b' };
      }
    },
    loop: {
      group: 'Loops', label: 'Full-wave square loop',
      height: num('h', 'Height of the bottom side (m)', 10, 0.1), tune: true,
      knobs: [Kh('height of the bottom side (the centre, lying flat)'), Kt('Side', 0.25, 'side of the square, tuned to resonance')],
      fields: [sel('lay', 'Layout', 'bottom', [['bottom', 'Standing, fed at the bottom (horizontal polarization)'], ['side', 'Standing, fed at a side (vertical polarization)'], ['flat', 'Lying flat, horizontal']])],
      hint: 'A square of one wavelength around: about 120–145 Ω, fed through a quarter-wave 75 Ω line or a 2:1 transformer to suit 50 Ω coax. Lying flat (a sky loop) it radiates mostly upwards unless it is high.',
      build(p, t) { return { wires: square(wl(0.25 * t), p.h, 0, p.lay === 'flat'), src: p.lay === 'side' ? 'w2c' : 'w1c' }; }
    },
    delta: {
      group: 'Loops', label: 'Delta loop',
      height: num('h', 'Height of the bottom side (m)', 10, 0.1), tune: true,
      knobs: [Kh('height of the bottom side'), Kt('Side', 1 / 3, 'side of the triangle, tuned to resonance')],
      fields: [sel('feed', 'Feed point', 'bottom', [['bottom', 'Bottom centre (horizontal polarization)'], ['side', 'A quarter up a side (vertical polarization)']])],
      hint: 'A triangle of one wavelength around, apex up, on a single support: about 110–140 Ω, fed at the bottom centre for horizontal polarization, or a quarter of the way up a side, where it radiates vertically at low angles.',
      build(p, t) {
        const s = wl(t / 3), hs = mul(s, 0.5), top = add(p.h, mul(s, Math.sqrt(3) / 2));
        const A = [0, mul(hs, -1), p.h], B = [0, hs, p.h], C = [0, 0, top];
        if (p.feed !== 'side') return { wires: [W(A, B), W(B, C), W(C, A)], src: 'w1c' };
        const Q = [0, mul(hs, 0.75), add(mul(p.h, 0.75), mul(top, 0.25))];
        return { wires: [W(A, B), W(B, Q), W(Q, C), W(C, A)], src: 'w3b' };
      }
    },
    yagi: {
      group: 'Beams', label: 'Yagi',
      height: num('h', 'Boom height (m)', 10, 0.1), tune: true, lone: true,
      knobs: [Kh('height of the boom'), K('Ref', '_kr', 'length of the reflector', (p, t, t0) => wl(0.5 * t0 * p._kr)),
        Kt('Drv', 0.5, 'length of the driven element, tuned to resonance'), K('Dir', '_kd', 'length of the director', (p, t, t0) => wl(0.5 * t0 * p._kd)),
        Kl('Sdrv', '_s1', 'spacing of the driven element from the reflector'), Kl('Sdir', '_s2', 'spacing of the director from the reflector')],
      fields: [sel('els', 'Elements', '3', [['2', '2 elements: reflector and driven element'], ['3', '3 elements: reflector, driven element, director']])],
      hint: 'A Yagi with its boom along X, beaming towards +X. The parasitic elements are sized from a resonant dipole of the same wire, and the driven element is tuned to resonance: about 50–60 Ω with 2 elements (spacing 0.15 λ), 35–50 Ω with 3 (0.2 and 0.15 λ), often close enough for 50 Ω coax; a hairpin or gamma match does the rest.',
      build(p, t, t0) {
        const el = (x, half) => W([x, mul(half, -1), p.h], [x, half, p.h]);
        if (p.els === '2') return { wires: [el(0, wl(0.25 * t0 * p._kr)), el(wl(p._s1), wl(0.25 * t))], src: 'w2c' };
        return { wires: [el(0, wl(0.25 * t0 * p._kr)), el(wl(p._s1), wl(0.25 * t)), el(wl(p._s2), wl(0.25 * t0 * p._kd))], src: 'w2c' };
      }
    },
    moxon: {
      group: 'Beams', label: 'Moxon rectangle',
      height: num('h', 'Height (m)', 10, 0.1),
      knobs: [Kh('height')],
      hint: 'Two elements folded towards each other into a rectangle, beaming towards +X, with the dimensions from L. B. Cebik\'s formulas for this wire diameter: about 53 Ω in free space and some 35 dB front-to-back, less when it is low over real ground.',
      build(p, t) {
        // L. B. Cebik's regressions (W4RNL), in wavelengths, from the wire diameter in wavelengths
        const d1 = Math.log10(Math.max(1e-6, p._d / p._lam));
        const A = -0.0008571428571 * d1 * d1 - 0.009571428571 * d1 + 0.3398571429;
        const B = -0.002142857143 * d1 * d1 - 0.02035714286 * d1 + 0.008285714286;
        const C = 0.001809523381 * d1 * d1 + 0.01780952381 * d1 + 0.05164285714;
        const D = 0.001 * d1 + 0.07178571429, E = B + C + D;
        const a = wl(A / 2), fx = wl(E / 2), rx = wl(-E / 2), h = p.h;
        return { wires: [
          W([fx, mul(a, -1), h], [fx, a, h]), W([fx, a, h], [wl(E / 2 - B), a, h]), W([fx, mul(a, -1), h], [wl(E / 2 - B), mul(a, -1), h]),
          W([rx, mul(a, -1), h], [rx, a, h]), W([rx, a, h], [wl(-E / 2 + D), a, h]), W([rx, mul(a, -1), h], [wl(-E / 2 + D), mul(a, -1), h])
        ], src: 'w1c' };
      }
    },
    lpda: {
      group: 'Beams', label: 'Log-periodic dipole array (LPDA)',
      height: num('h', 'Boom height (m)', 10, 0.1),
      fields: [num('fhi', 'Highest frequency (MHz)', 30, 0.1), num('tau', 'Scale factor τ (each element this times the one behind it)', 0.9, 0.8, 0.97),
        num('sigma', 'Spacing factor σ (0 = optimum for τ)', 0.06, 0, 0.22), sel('r0', 'Feed', '200', [['200', '200 Ω, through a 4:1 balun'], ['50', '50 Ω, direct']])],
      hint: 'A broadband beam from the design frequency (its lowest) to the highest frequency you set, after Carrel\'s design method as the ARRL Antenna Book gives it: dipoles that shrink by τ from the back to the front, spaced 2σ times their length, fed at the shortest element and joined by a feeder line that crosses over between neighbours (transmission lines with Reversed set). The boom runs along X and it beams towards +X. Larger τ and σ give more gain and a longer boom; σ = 0 takes Carrel\'s optimum for the τ. The feeder impedance is chosen for 200 Ω through a 4:1 balun (ideal, Balun 4 on the source), which gives a feeder of some 250–350 Ω and an SWR below about 1.6 over the band; fed directly for 50 Ω, thin wire elements need a feeder near 55 Ω, and then the array shows deep dips in its impedance at some frequencies (NEC-2 finds the same). Sweep it over the band: impedance and gain stay roughly level, with ripples.',
      build(p) {
        const D = lpdaDesign(p), wires = [], tls = [];
        for (let k = 0; k < D.n; k++) {
          const L = 0.5 * Math.pow(D.tau, k), x = wl(2 * D.sig * 0.5 * (1 - Math.pow(D.tau, k)) / (1 - D.tau));
          wires.push(W([x, wl(-L / 2), p.h], [x, wl(L / 2), p.h]));
          if (k) tls.push({ p1: 'w' + k + 'c', p2: 'w' + (k + 1) + 'c', z0: D.z0, vf: 1, len: wl(2 * D.sig * 0.5 * Math.pow(D.tau, k - 1)), rev: true });
        }
        return { wires, tls, src: 'w' + D.n + 'c', ratio: D.R0 / 50 };
      },
      // written by hand: the element lengths and spacings are powers of τ, which no straight-line fit can find
      paramOut(p) {
        const D = lpdaDesign(p), wires = [], tls = [];
        const xs = k => (k === 0 ? '0' : k === 1 ? '2*Sig*Len' : '2*Sig*Len*(1-Tau^' + k + ')/(1-Tau)'), hl = k => (k === 0 ? 'Len/2' : k === 1 ? 'Len*Tau/2' : 'Len*Tau^' + k + '/2');
        for (let k = 0; k < D.n; k++) {
          wires.push({ x1: xs(k), y1: '-' + hl(k), z1: 'Hgt', x2: xs(k), y2: hl(k), z2: 'Hgt' });
          if (k) tls.push({ p1: 'w' + k + 'c', p2: 'w' + (k + 1) + 'c', z0: D.z0, vf: 1, len: k === 1 ? '2*Sig*Len' : k === 2 ? '2*Sig*Len*Tau' : '2*Sig*Len*Tau^' + (k - 1), rev: true });
        }
        return { wires, tls, params: [
          { name: 'Hgt', value: String(r4(p.h)), kind: 'length', note: 'height of the boom' },
          { name: 'Len', value: '0.5*R', kind: 'length', note: 'length of the longest element (half a wavelength at the lowest frequency)' },
          { name: 'Tau', value: String(r6(D.tau)), kind: 'number', note: 'scale factor: each element is Tau times the one behind it' },
          { name: 'Sig', value: String(r6(D.sig)), kind: 'number', note: 'spacing factor: the spacing behind an element is 2·Sig times its length' }] };
      }
    },
    helix: {
      group: 'Beams', label: 'Axial-mode helix',
      height: num('h', 'Height of the axis (m)', 5, 0.1), ratio: 4,
      // segments of at most λ/20, no tapering: two per turn segment and per grid line, which NEC-2 shows is within 0.2 dB of finer ones
      seg: { dm1: 20, dm2: 20, sc: 1, ec: 1 },
      knobs: [Kh('height of the axis'), Kl('Circ', 'circ', 'circumference of the helix; the turn spacing (same pitch angle) and the ground plate follow')],
      fields: [num('turns', 'Turns', 10, 2, 30, 1), num('circ', 'Circumference (λ)', 1.1, 0.75, 1.33), num('pitch', 'Pitch angle (°)', 12.5, 5, 20, 0.5),
        num('gp', 'Ground plate size (λ, square)', 0.8, 0.5, 1.5), num('gap', 'Start of the helix in front of the plate (λ)', 0.05, 0.01, 0.15), sel('sense', 'Winding', 'right', [['right', 'Right-hand (right-hand circular polarization)'], ['left', 'Left-hand']])],
      hint: 'A helix of wire in front of a ground plate, after J. D. Kraus: with a circumference near one wavelength (0.75–1.33 λ) it radiates along its axis (+X here) in circular polarization, right-hand for a right-hand winding. The ground plate is a square wire grid; a short straight wire runs from it to the start of the helix and is fed at the plate, and its length (the start of the helix in front of the plate) sets much of the feed impedance. 10 turns of 0.008 λ conductor at 1.1 λ circumference and 12.5° give about 12.8 dBi and a beamwidth near 30°, as NEC-2 finds too; Kraus\'s simple gain formula promises some 3–4 dB more. More turns and a thicker conductor give more gain. The feed is about 160 − j80 Ω, so a quarter-wave transformer or a flattened first turn brings it to 50 Ω: Balun 4 on the source stands for that (ideal). Polarization here reads Mixed H+V, as a circularly polarized wave has equal H and V. About 800 segments.',
      // the grid keeps its number of lines when the circumference is varied, so the wires stay a straight-line function of it
      prep(p) { p._gn = Math.max(2, Math.round(p.gp / 2 / (p.circ / (4 * Math.PI)))); },
      build(p) {
        const a = p.circ / (2 * Math.PI), S = p.circ * Math.tan(rad(p.pitch)), g = +p.gap || 0.05, per = 16, sg = p.sense === 'left' ? -1 : 1;
        const pt = phi => [wl(g + S * phi / (2 * Math.PI)), wl(a * Math.cos(phi)), add(p.h, wl(sg * a * Math.sin(phi)))];
        const wires = [W([0, wl(a), p.h], pt(0))];
        for (let i = 0; i < p.turns * per; i++) wires.push(W(pt(2 * Math.PI * i / per), pt(2 * Math.PI * (i + 1) / per)));
        // the ground plate: a square grid in the plane x = 0 with lines a/2 apart, so the start of the helix sits on a node
        const hh = a / 2, n = p._gn || Math.max(2, Math.round(p.gp / 2 / hh)), q = (i, j) => [0, wl(i * hh), add(p.h, wl(j * hh))];
        for (let i = -n; i <= n; i++) for (let j = -n; j < n; j++) wires.push(W(q(i, j), q(i, j + 1)), W(q(j, i), q(j + 1, i)));
        return { wires, src: 'w1b' };
      }
    },
    hexbeam: {
      group: 'Beams', label: 'Hexbeam',
      height: num('h', 'Height (m)', 10, 0.1), tune: true, lone: 'free',
      knobs: [Kh('height'), K('Scale', 't', 'length of the driven element relative to the G3TXQ table, tuned to resonance', (p, t) => t)],
      hint: 'A broadband hexbeam for one band, after G3TXQ: a driven element (W) and a reflector (M) of wire on a hexagonal frame of six spreaders, beaming towards +X, fed at the centre post. The dimensions come from G3TXQ\'s 20 m table expressed in wavelengths and corrected for the wire diameter, and the tips of the driven element are tuned to resonance (G3TXQ\'s own lengths resonate there already). On one band alone it shows about 35 Ω, SWR about 1.4 on 50 Ω coax, with some 5.3 dBi in free space and 18 dB front-to-back. For the five-band version, see the hexbeam example.',
      build(p, t, t0) {
        // G3TXQ 20 m: driver half-length A, reflector length B, tip gap g, at 14.175 MHz, scaled by kr for the wire
        const lam0 = 299.792458 / 14.175, kr = t0 / (p._t0ref || t0);
        const A = 5.537 / lam0 * kr, B = 10.465 / lam0 * kr, g = 0.610 / lam0 * kr;
        const R = (A + g + B / 2) / 3.5, d = A * t - R, tail = (B - 3 * R) / 2, S = 0.0004, h = p.h;
        const c = (a, sg) => [wl(R * Math.cos(rad(a * sg))), wl(R * Math.sin(rad(a * sg))), h];
        const along = (q, a, sg, k) => { const u = [Math.cos(rad(90 * sg)) - Math.cos(rad(30 * sg)), Math.sin(rad(90 * sg)) - Math.sin(rad(30 * sg))]; return [add(q[0], wl(u[0] * k)), add(q[1], wl(u[1] * k)), h]; };
        const wires = [];
        [1, -1].forEach(sg => {
          const c30 = c(30, sg), c90 = c(90, sg), c150 = c(150, sg);
          wires.push(W([0, wl(S * sg), h], c30), W(c30, along(c30, 30, sg, d)), W(c150, c90), W(c90, along(c90, 90, sg, -tail)));
        });
        wires.push(W(c(-150, 1), c(150, 1)), W([0, wl(-S), h], [0, wl(S), h]));
        return { wires, src: 'w10c' };
      }
    },
    quad: {
      group: 'Beams', label: 'Two-element quad',
      height: num('h', 'Height of the lower sides (m)', 10, 0.1), tune: true,
      knobs: [Kh('height of the lower side of the driven loop'), Kt('Side', 0.25, 'side of the driven loop, tuned to resonance (the reflector is 4.5 % larger)'),
        Kl('Space', '_sp', 'spacing of the two loops')],
      hint: 'A driven square loop and a reflector loop 4.5 % larger, 0.1 λ behind it, beaming towards +X, fed at the bottom centre: about 60–65 Ω, a good match for 50 Ω coax, some 7.3 dBi in free space and 17 dB front-to-back.',
      build(p, t) {
        const ad = 0.25 * t, ar = ad * 1.045;
        // both loops centred on the same height: the reflector reaches a little lower
        const hr = add(p.h, wl((ad - ar) / 2));
        return { wires: square(wl(ar), hr, 0).concat(square(wl(ad), p.h, wl(p._sp))), src: 'w5c' };
      }
    },
    vee: {
      group: 'Long-wire beams', label: 'Vee beam',
      height: num('h', 'Height (m)', 15, 0.1), tune: 'vee', ratio: 4,
      knobs: [Kh('height'), K('Leg', 't', 'length of each leg, tuned', (p, t) => wl((+p.legs + 0.25) * t))],
      fields: [sel('legs', 'Leg length', '2', [['1', '1¼ λ per leg'], ['2', '2¼ λ per leg'], ['3', '3¼ λ per leg'], ['4', '4¼ λ per leg']]),
        num('angle', 'Angle between the legs (°, 0 = best for the length)', 0, 0, 150, 1)],
      hint: 'Two long horizontal wires from one feed point, spreading towards +X: a bidirectional beam along the X axis, without termination. The angle between the legs lines up the main lobes of the two wires (about 80° for 1¼ λ, 60° for 2¼ λ, 50° for 3¼ λ, 43° for 4¼ λ). Each leg is tuned to resonance a little short of a whole number of wavelengths plus a quarter: about 150–170 Ω at the apex, so a 4:1 balun suits 50 Ω coax. Half a wavelength up over average ground, 2¼ λ legs give about 11.4 dBi; longer legs give more gain and a narrower beam. On other bands the impedance is very different: feed it with open-wire line and a tuner there.',
      build(p, t) {
        const L = (+p.legs + 0.25) * t, a = rad((p.angle > 0 ? p.angle : veeAngle(+p.legs + 0.25)) / 2), g = wl(GAP / 2), ng = wl(-GAP / 2);
        const end = s => [wl(L * Math.cos(a)), wl(s * (GAP / 2 + L * Math.sin(a))), p.h];
        return { wires: [W([0, ng, p.h], [0, g, p.h]), W([0, ng, p.h], end(-1)), W([0, g, p.h], end(1))], src: 'w1c' };
      }
    },
    rhombic: {
      group: 'Long-wire beams', label: 'Rhombic',
      height: num('h', 'Height (m)', 15, 0.1), ratio: 16,
      knobs: [Kh('height'), Kl('Leg', 'legs', 'length of each leg (when the angle of the legs is given)')],
      fields: [sel('legs', 'Leg length', '2', [['1.5', '1½ λ per leg'], ['2', '2 λ per leg'], ['3', '3 λ per leg']]),
        num('angle', 'Angle of the legs to the axis (°, 0 = best for the length)', 0, 0, 70, 1),
        num('rt', 'Termination at the far corner (Ω)', 700, 0, 5000)],
      hint: 'Four long horizontal wires in a diamond along the X axis, fed at the near corner and terminated with a resistor at the far corner: a travelling-wave beam towards +X, with about 20 dB front-to-back over a wide band. The angle of the legs to the axis lines up their main lobes (about 41° for 1½ λ legs, 36° for 2 λ, 29° for 3 λ). 600–800 Ω at the far corner is usual; the resistor absorbs the wave that would otherwise run back, about half of the input power, and must be rated for it. Half a wavelength up over average ground, 2 λ legs give about 13 dBi and 23 dB front-to-back. The feed point sees about 650–750 Ω: a 16:1 transformer suits 50 Ω coax. 0 Ω leaves it unterminated, which makes it bidirectional.',
      build(p) {
        const L = +p.legs, a = rad(p.angle > 0 ? p.angle : rhombicAngle(L)), cx = wl(L * Math.cos(a)), far = wl(2 * L * Math.cos(a));
        const side = s => [cx, wl(s * (GAP / 2 + L * Math.sin(a))), p.h], g = wl(GAP / 2), ng = wl(-GAP / 2);
        const wires = [W([0, ng, p.h], [0, g, p.h]), W([0, ng, p.h], side(-1)), W(side(-1), [far, ng, p.h]), W([0, g, p.h], side(1)), W(side(1), [far, g, p.h]), W([far, ng, p.h], [far, g, p.h])];
        return { wires, src: 'w1c', loads: p.rt > 0 ? [{ pos: 'w6c', type: 1, L: 0, C: 0, Q: 0, R: +p.rt, X: 0 }] : [] };
      }
    },
    empty: {
      group: '', label: 'Nothing: draw it yourself', noWire: true,
      hint: 'No wires yet: add them on the Geometry tab, or draw them in the 3D editor (and add a source there).',
      build() { return { wires: [], src: null }; }
    }
  };
  const ORDER = ['dipole', 'invv', 'ocf', 'efhw', 'efrw', 'vertical', 'fiveeighth', 'jpole', 'gvert', 'invl', 'loop', 'delta', 'yagi', 'moxon', 'hexbeam', 'quad', 'lpda', 'helix', 'vee', 'rhombic', 'empty'];

  // the settings of a type, with their defaults (some depend on the wavelength)
  function settings(kind) {
    const T = TYPES[kind]; if (!T) return [];
    return (T.height ? [T.height] : []).concat(T.fields || []);
  }
  function defaults(kind, f) {
    const p = {}, L = 299.792458 / f;
    settings(kind).forEach(s => { p[s.id] = s.def; });
    if (kind === 'invl') p.h = Math.min(15, Math.round(0.12 * L * 10) / 10 + p.base);
    if (kind === 'efhw') p.far = p.h;
    // long-wire beams: half a wavelength up, as high as most masts allow on the low bands
    if (kind === 'vee' || kind === 'rhombic') p.h = Math.min(30, Math.round(0.5 * L * 10) / 10);
    // a random wire slopes up to its far end, which a short wire on the higher bands cannot reach at 8 m
    if (kind === 'efrw') p.h = Math.min(8, Math.round((p.fh + 0.5 * p.len * L) * 10) / 10);
    // beams on VHF and UHF are usually aluminium tube, everything else copper wire
    const beam = ['yagi', 'moxon', 'quad'].includes(kind) && L < 7;
    p.d = beam ? 6 : 2; p.mat = beam ? MAT_ALU : MAT_COPPER;
    if (kind === 'lpda') { p.fhi = Math.round(2.1 * f * 100) / 100; p.d = L < 7 ? 6 : 2; p.mat = L < 7 ? MAT_ALU : MAT_COPPER; p.h = Math.min(10, Math.max(3, Math.round(L * 10) / 10)); }
    if (kind === 'helix') { p.d = Math.max(0.5, Math.round(L * 8 * 2) / 2); p.mat = MAT_COPPER; p.h = Math.min(10, Math.max(2, Math.round(L * 10) / 10)); }
    // the fixed proportions of the beams, as settings so that they can become design parameters
    if (kind === 'yagi') Object.assign(p, { _kr: 1.05, _kd: 0.945, _s1: p.els === '2' ? 0.15 : 0.2, _s2: 0.35 });
    if (kind === 'quad') p._sp = 0.1;
    // a J-pole for VHF and UHF is usually copper pipe
    if (kind === 'jpole' && L < 7) { p.d = 12; p.mat = MAT_COPPER; }
    return p;
  }

  // the wires as numbers (metres) for the solver, or as Sommerwire table text with R
  const r4 = v => Math.round(v * 1e4) / 1e4, r6 = v => Math.round(v * 1e6) / 1e6;
  function text(c) {
    const a = r4(c[0]), b = r6(c[1]);
    if (!b) return String(a);
    if (!a) return b + '*R';
    return a + (b < 0 ? '-' : '+') + Math.abs(b) + '*R';
  }
  function layout(kind, p, t, t0) {
    const g = TYPES[kind].build(p, t, t0);
    return g;
  }
  function numericModel(kind, p, t, t0, ground) {
    const g = layout(kind, p, t, t0), v = c => lam(p, c);
    return {
      wires: g.wires.map(w => ({ x1: v(w.p1[0]), y1: v(w.p1[1]), z1: v(w.p1[2]), x2: v(w.p2[0]), y2: v(w.p2[1]), z2: v(w.p2[2]), r: p._d / 2, seg: -1 })),
      sources: g.src ? [{ pos: g.src, phase: 0, mag: 1, ratio: 1 }] : [], loads: (g.loads || []).map(l => Object.assign({}, l)),
      tls: (g.tls || []).map(x => Object.assign({}, x, { len: lam(p, x.len) })),
      seg: TYPES[kind].seg || { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: p.mat | 0, ground,
      ins: g.ins ? Object.assign({}, g.ins, { wires: insList(g.ins.wires, g.wires.length) }) : null
    };
  }
  // "2-17" -> [1, ..., 16] (wire indices from 0)
  function insList(spec, n) {
    const m = /^(\d+)-(\d+)$/.exec(spec); if (!m) return [];
    const out = []; for (let k = +m[1]; k <= Math.min(+m[2], n); k++) out.push(k - 1);
    return out;
  }
  // the lowest point of the design above the ground (m), to refuse one that would reach into it
  function lowest(kind, p, t, t0) {
    const g = layout(kind, p, t, t0);
    return Math.min(...g.wires.flatMap(w => [lam(p, w.p1[2]), lam(p, w.p2[2])]));
  }

  // the reactance at the feed point for scale t; zero is resonance
  function reactance(kind, p, f, t, t0, ground) {
    const r = root.MM.solve(numericModel(kind, p, t, t0, ground), f);
    return r.sources[0];
  }
  // a zero of the reactance near the middle of lo..hi: step outwards from the middle until the sign changes
  // between neighbours, then refine by false position (Illinois)
  function findZero(fx, lo, hi) {
    const c = (lo + hi) / 2, h = 0.02, pts = [[c, fx(c)]];
    let a = null, b = null;
    for (let k = 1; k <= 9 && !a; k++) {
      for (const t of [c + k * h, c - k * h]) {
        const ft = fx(t), near = pts.reduce((m, q) => (Math.abs(q[0] - t) < Math.abs(m[0] - t) ? q : m));
        pts.push([t, ft]);
        if (Math.sign(ft) !== Math.sign(near[1])) { [a, b] = t < near[0] ? [[t, ft], near] : [near, [t, ft]]; break; }
      }
    }
    if (!a) return null;
    let [x0, f0] = a, [x1, f1] = b, side = 0, x = x0;
    for (let i = 0; i < 40; i++) {
      x = (x0 * f1 - x1 * f0) / (f1 - f0);
      const fxv = fx(x);
      if (Math.abs(fxv) < 0.05 || Math.abs(x1 - x0) < 1e-5) break;
      if (Math.sign(fxv) === Math.sign(f1)) { x1 = x; f1 = fxv; if (side === -1) f0 /= 2; side = -1; }
      else { x0 = x; f0 = fxv; if (side === 1) f1 /= 2; side = 1; }
    }
    return x;
  }
  // tune a design: the scale of its resonant lengths, and for beams the lone dipole factor of the same wire
  function tune(kind, p, f, ground) {
    const T = TYPES[kind];
    if (!T.tune) return { t: 1, t0: 1, tuned: true };
    if (T.tune === 'tap') {
      // two knobs together: the lengths and the feed point on the stub, for 50 + j0 Ω, by Newton steps with a
      // finite-difference Jacobian, from the usual start (lengths 0.975, feed 0.03 λ above the short)
      const F = (t, tap) => { p._tap = tap; const s = reactance(kind, p, f, t, 1, ground); return [s.Rant - 50, s.Xant]; };
      let t = 0.975, tap = 0.03, ok = false;
      for (let i = 0; i < 16; i++) {
        const z = F(t, tap);
        if (Math.hypot(z[0], z[1]) < 0.5) { ok = true; break; }
        const dt = 0.002, dq = 0.0005, zt = F(t + dt, tap), zq = F(t, tap + dq);
        const j11 = (zt[0] - z[0]) / dt, j12 = (zq[0] - z[0]) / dq, j21 = (zt[1] - z[1]) / dt, j22 = (zq[1] - z[1]) / dq, det = j11 * j22 - j12 * j21;
        if (!det) break;
        let st = (-z[0] * j22 + z[1] * j12) / det, sq = (-j11 * z[1] + j21 * z[0]) / det;
        // keep each step modest: the stub makes the impedance change fast near resonance
        const k = Math.min(1, 0.02 / Math.abs(st || 1e-9), 0.008 / Math.abs(sq || 1e-9));
        t += st * k; tap = Math.max(0.004, Math.min(0.12, tap + sq * k));
      }
      p._tap = Math.round(tap * 1e5) / 1e5;
      return { t, t0: 1, tuned: ok };
    }
    if (T.tune === 'coil') {
      // the radiator length for 50 Ω (R falls as it gets longer), kept within 0.60–0.66 λ; then the base coil
      // that cancels the reactance there, as a series inductance at the feed point
      const at = t => reactance(kind, p, f, t, 1, ground);
      let a = 0.60, b = 0.66, ra = at(a).Rant - 50, rb = at(b).Rant - 50, t;
      if (ra <= 0) t = a; else if (rb >= 0) t = b;
      else {
        for (let i = 0; i < 30; i++) { t = (a * rb - b * ra) / (rb - ra); const r = at(t).Rant - 50; if (Math.abs(r) < 0.2) break; if (r > 0) { a = t; ra = r; } else { b = t; rb = r; } }
      }
      const x = at(t).Xant;
      return { t, t0: 1, tuned: x < 0, coil: x < 0 ? -x / (2 * Math.PI * f) : 0 };
    }
    if (T.tune === 'vee') {
      // the legs a little short of n + ¼ wavelengths, at the low-impedance resonance (the high one is near n λ)
      const z = findZero(t => reactance(kind, p, f, t, 1, ground).Xant, 0.94, 1.0);
      return { t: z || 0.98, t0: 1, tuned: !!z };
    }
    if (T.tune === 'swr') {
      // the lowest SWR on 50 Ω through the ideal ratio: a coarse scan, then a golden-section search around the best
      const swr = t => { const s = reactance(kind, p, f, t, 1, ground), r = s.Rant / T.ratio, x = s.Xant / T.ratio, g = Math.hypot(r - 50, x) / Math.hypot(r + 50, x); return g; };
      let best = 0.9, bg = Infinity;
      for (let t = 0.8; t <= 1.08; t += 0.02) { const g = swr(t); if (g < bg) { bg = g; best = t; } }
      let a = best - 0.02, b = best + 0.02; const k = (Math.sqrt(5) - 1) / 2;
      let c = b - k * (b - a), d = a + k * (b - a), gc = swr(c), gd = swr(d);
      for (let i = 0; i < 14; i++) { if (gc < gd) { b = d; d = c; gd = gc; c = b - k * (b - a); gc = swr(c); } else { a = c; c = d; gc = gd; d = a + k * (b - a); gd = swr(d); } }
      return { t: (a + b) / 2, t0: 1, tuned: true };
    }
    let t0 = 1;
    if (T.lone) {
      const g0 = T.lone === 'free' ? { type: 0 } : ground;
      const z = findZero(t => reactance('dipole', Object.assign({}, p, { h: p.h }), f, t, 1, g0).Xant, 0.94, 1.0);
      t0 = z || 0.97;
      if (T.lone === 'free') {
        const f0 = 14.175, q = Object.assign({}, p, { _lam: 299.792458 / f0, _d: 0.0016, mat: MAT_COPPER, h: 10 });
        p._t0ref = findZero(t => reactance('dipole', q, f0, t, 1, g0).Xant, 0.94, 1.0) || t0;
      }
    }
    const lo = kind === 'loop' || kind === 'delta' || kind === 'quad' ? 1.0 : kind === 'hexbeam' ? 0.96 : 0.92, hi = lo + 0.08;
    const z = findZero(t => reactance(kind, p, f, t, t0, ground).Xant, lo, hi);
    return { t: z || (lo + hi) / 2, t0, tuned: !!z };
  }

  /* The wires as expressions of the type's design parameters. Each parameter is changed up and down by a few per
     cent and the design laid out again: a parameter is used only if every coordinate moves in proportion to it
     (none bends, such as a sloping wire whose length and height trade off), and then each coordinate is written as
     its constant part plus a multiple of each parameter. Evaluated with the parameter values, the expressions give
     the same wires as the numbers. */
  function parametric(kind, p, t, t0) {
    const T = TYPES[kind], base = layout(kind, p, t, t0).wires, flat = g => g.wires.flatMap(w => w.p1.concat(w.p2).map(P));
    const c0 = flat({ wires: base }), used = [];
    const lin = (k, d) => {
      const q = Object.assign({}, p), set = (dv) => {
        const tt = k.s === 't' ? t + dv : t, tt0 = k.s === 't0' ? t0 + dv : t0;
        (Array.isArray(k.s) ? k.s : [k.s]).forEach(id => { if (id !== 't' && id !== 't0') q[id] = +p[id] + dv; });
        return { c: flat(layout(kind, q, tt, tt0)), v: k.v(q, tt, tt0) };
      };
      return set(d);
    };
    (T.knobs || []).forEach(k => {
      const v0 = k.s === 't' ? t : k.s === 't0' ? t0 : +p[Array.isArray(k.s) ? k.s[0] : k.s];
      if (!Number.isFinite(v0)) return;
      const d = Math.max(Math.abs(v0) * 0.05, 1e-3), up = lin(k, d), dn = lin(k, -d);
      const num = typeof k.v(p, t, t0) === 'number', V = x => (num ? [x, 0] : P(x));
      const vU = V(up.v), vD = V(dn.v), dv = [(vU[0] - vD[0]) / (2 * d), (vU[1] - vD[1]) / (2 * d)];
      if (!dv[0] && !dv[1]) return;
      const coef = [];
      let ok = true, any = false;
      c0.forEach((c, i) => {
        const u = up.c[i], w = dn.c[i];
        for (let j = 0; j < 2; j++) if (Math.abs(u[j] + w[j] - 2 * c[j]) > 1e-9 * (1 + Math.abs(c[j]))) ok = false;
        const dc = [(u[0] - w[0]) / (2 * d), (u[1] - w[1]) / (2 * d)];
        if (num) { coef.push(dc.map(x => x / dv[0])); if (dc[0] || dc[1]) any = true; return; }
        // a length parameter: the coordinate must move by a plain multiple of it, metres with metres, λ with λ
        const j = dv[0] ? 0 : 1, c1 = dc[j] / dv[j];
        if (Math.abs(dc[1 - j] - c1 * dv[1 - j]) > 1e-9) ok = false;
        coef.push(c1); if (Math.abs(c1) > 1e-12) any = true;
      });
      if (ok && any) used.push({ k, num, coef, val: num ? k.v(p, t, t0) : P(k.v(p, t, t0)) });
    });
    const term = (c, name) => {
      const r = Math.round(c * 1e6) / 1e6; if (!r) return '';
      if (r === 1) return name; if (r === -1) return '-' + name;
      const n = Math.round(Math.abs(1 / c));
      if (n >= 2 && n <= 64 && Math.abs(Math.abs(1 / c) - n) < 1e-7) return (c < 0 ? '-' : '') + name + '/' + n;
      return r + '*' + name;
    };
    const join = parts => parts.filter(Boolean).reduce((s, x) => (s && x[0] !== '-' ? s + '+' + x : s + x), '') || '0';
    const exprs = c0.map((c, i) => {
      let rest = c.slice(); const parts = [];
      used.forEach(u => {
        if (u.num) {
          const cp = u.coef[i]; if (!cp[0] && !cp[1]) return;
          rest = [rest[0] - cp[0] * u.val, rest[1] - cp[1] * u.val];
          const ct = text(cp); parts.push(/[+-]/.test(ct.slice(1)) ? '(' + ct + ')*' + u.k.name : ct === '1' ? u.k.name : ct + '*' + u.k.name);
        } else {
          const c1 = u.coef[i]; if (Math.abs(c1) < 1e-12) return;
          rest = [rest[0] - c1 * u.val[0], rest[1] - c1 * u.val[1]];
          parts.push(term(c1, u.k.name));
        }
      });
      const rt = text(rest);
      return join(parts.concat(rt === '0' ? [] : [rt]));
    });
    const params = used.map(u => ({ name: u.k.name, value: u.num ? String(r6(u.val)) : text(u.val), kind: u.num ? 'number' : 'length', note: u.k.note }));
    return { params, wires: base.map((w, i) => ({ x1: exprs[6 * i], y1: exprs[6 * i + 1], z1: exprs[6 * i + 2], x2: exprs[6 * i + 3], y2: exprs[6 * i + 4], z2: exprs[6 * i + 5] })) };
  }

  // the model for the New dialog: p holds the settings plus f (MHz), d (wire diameter, mm), mat, ground
  function build(kind, p0) {
    const T = TYPES[kind], f = +p0.f, L = 299.792458 / f;
    const p = Object.assign(defaults(kind, f), p0, { _lam: L, _f: f });
    p._d = (+p.d || 2) / 1000;
    if (T.prep) T.prep(p);
    const ground = Object.assign({ type: 0, height: 0, eps: 13, sigma: 0.005, nf: 'sommerfeld' }, p0.ground || {});
    let t = 1, t0 = 1, tuned = false, coil = 0;
    if (!T.noWire) {
      // never below the ground (the radials of a ground-mounted vertical lie 5 cm above it), unless the design buries
      // them on purpose: then only over real ground with Sommerfeld, and not so close to the surface that thin-wire
      // theory breaks down
      const lowNow = lowest(kind, p, 1, 1), buried = !!layout(kind, p, 1, 1).buried;
      if (buried) {
        if (ground.type !== 2 || (ground.nf && ground.nf !== 'sommerfeld')) throw new Error('Buried radials need Real ground (with the Sommerfeld model on the Calculate tab): choose Real ground, or a radial height above 0.');
        if (lowNow > -0.01) throw new Error('Buried radials need a depth of at least 1 cm (a radial height of −0.01 m or lower); between −1 cm and +4 cm a wire is too close to the surface to model.');
      } else if (ground.type !== 0 && lowNow < 0.04) throw new Error('At ' + f + ' MHz part of this antenna would reach into the ground (its lowest point ' + r4(lowNow).toFixed(2) + ' m): raise it, or change the angle or slope.');
      if (kind === 'invl' && p.h - p.base > 0.25 * L) throw new Error('The vertical part is longer than a quarter wavelength (' + r4(0.25 * L) + ' m): lower the top of the vertical part.');
      // high above real ground the complex image agrees with Sommerfeld and is much faster to calculate
      const tg = ground.type === 2 && lowNow > 0.3 * L ? Object.assign({}, ground, { nf: 'complex' }) : ground;
      ({ t, t0, tuned, coil } = tune(kind, p, f, tg));
      if (coil) p._coil = Math.round(coil * 1e4) / 1e4;
      const low = lowest(kind, p, t, t0);
      if (!buried && ground.type !== 0 && low < 0.04) throw new Error('At ' + f + ' MHz part of this antenna would reach into the ground: raise it, or change the angle or slope.');
    }
    const g = layout(kind, p, t, t0), pm = T.noWire || p0.numbers ? null : T.paramOut ? T.paramOut(p, t, t0) : parametric(kind, p, t, t0);
    const wire = String(r4(p._d * 1000 / 2));
    return {
      tuned, params: pm ? pm.params : [],
      wires: pm ? pm.wires.map(w => Object.assign(w, { r: wire, seg: '-1' }))
        : g.wires.map(w => ({ x1: text(w.p1[0]), y1: text(w.p1[1]), z1: text(w.p1[2]), x2: text(w.p2[0]), y2: text(w.p2[1]), z2: text(w.p2[2]), r: wire, seg: '-1' })),
      sources: g.src ? [{ pos: g.src, phase: 0, mag: 1, ratio: g.ratio || T.ratio || 1 }] : [],
      loads: (g.loads || []).map(l => Object.assign({}, l)),
      tls: pm && pm.tls ? pm.tls : (g.tls || []).map(x => Object.assign({}, x, { len: text(P(x.len)) })),
      material: p.mat | 0, seg: T.seg ? Object.assign({}, T.seg) : undefined,
      ins: g.ins ? Object.assign({}, g.ins) : null
    };
  }

  root.WMStart = { TYPES, ORDER, BANDS, settings, defaults, build, numericModel, tune, parametric, layout };
})(typeof window !== 'undefined' ? window : globalThis);
