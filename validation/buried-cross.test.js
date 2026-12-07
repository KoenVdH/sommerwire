// Phase 3 of buried wires (plans/buried-radials.md): wires through the ground surface, over real ground with Sommerfeld.
// Checked against an exact limit (soil = air), against the classic ground-rod resistance at low frequency, for
// independence of the split between static terms and Sommerfeld remainder (which tests the terms at a node on the
// surface), and for reciprocity, convergence, smoothness and the trend N6LF measured for buried radials.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const F = 7.1;
const Zof = (m, f = F, opts) => { const r = MM.solve(m, f, opts); return [r.sources[0].R, r.sources[0].X]; };
const rel = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.hypot(b[0], b[1]);
const V = (z1, z2, seg, r = 0.005, x = 0) => ({ x1: x, y1: 0, z1, x2: x, y2: 0, z2, r, seg });
const SOILS = [{ type: 2, eps: 13, sigma: 0.005 }, { type: 2, eps: 4, sigma: 0 }, { type: 2, eps: 30, sigma: 0.03 }];
// a 10 m vertical fed 0.3 m above the ground, continuing into a rod down to -1.5 m (a junction at -0.5 m)
const rod = (g, n = 1) => ({ ground: g, wires: [V(0.3, 10.3, 20 * n), V(-0.5, 0.3, 6 * n), V(-1.5, -0.5, 6 * n)], sources: [{ pos: 'w1b' }] });
// a sloping wire from 2 m above into the soil, fed where it meets a horizontal wire
const slant = g => ({ ground: g, wires: [{ x1: 0, y1: 0, z1: 2, x2: 6, y2: 0, z2: -1, r: 0.001, seg: 30 }, { x1: 0, y1: 0, z1: 2, x2: -5, y2: 0, z2: 2, r: 0.001, seg: 20 }], sources: [{ pos: 'w1b' }] });
// a quarter-wave vertical fed 5 cm above the ground, with 10 m radials 5 cm below (joined by a stub through the surface)
// or 5 cm above
const radials = (g, nr, z) => ({ ground: g, wires: [V(0.05, 10.25, 20), ...(z < 0 ? [V(z, 0.05, 2)] : []),
  ...Array.from({ length: nr }, (_, i) => ({ x1: 0, y1: 0, z1: z < 0 ? z : 0.05, x2: 10 * Math.cos(2 * Math.PI * i / nr), y2: 10 * Math.sin(2 * Math.PI * i / nr), z2: z < 0 ? z : 0.05, r: 0.001, seg: 20 }))],
  sources: [{ pos: 'w1b' }] });

test('soil equal to air: a wire through the surface is the same wire in free space', () => {
  // the crossing wire gets a node at z = 0 and its parts are segmented separately (here 2 and 4 segments); in free
  // space the same mesh comes from two wires
  const top = { x1: -3, y1: 0, z1: 2, x2: 0, y2: 0, z2: 2, r: 0.001, seg: 6 };
  const soilAir = Zof({ ground: { type: 2, eps: 1, sigma: 0 }, wires: [top, V(2, -1, 6, 0.002)], sources: [{ pos: 'w1e' }] });
  const free = Zof({ wires: [top, V(2, 0, 4, 0.002), V(0, -1, 2, 0.002)], sources: [{ pos: 'w1e' }] });
  assert.ok(rel(soilAir, free) < 1e-8, `${soilAir} vs ${free}`);
});

test('the result does not depend on how the field is split into static terms and Sommerfeld remainder', () => {
  // With crossStatic 'k0' the static soil-to-air term uses k0 instead of k1 and the remainder takes the difference in
  // closed form. That moves the potential jump and the uncancelled node charge at a node on the surface from the air
  // side to the soil side, so this checks those terms: without them the two splits differ by 6 to 11 %.
  for (const g of SOILS) for (const [name, mk] of [['rod', rod], ['slant', slant], ...(g === SOILS[0] ? [['4 buried radials', g2 => radials(g2, 4, -0.05)]] : [])]) {
    const a = Zof(mk(g)), b = Zof(mk(g), F, { crossStatic: 'k0' });
    assert.ok(rel(b, a) < 2e-3, `${name}, eps ${g.eps}, sigma ${g.sigma}: ${a} vs ${b}`);
  }
});

test('two ground rods at low frequency: the resistance of the classic rod formula', () => {
  // Rods of 1.5 m and 16 mm diameter, 20 m apart, joined by a wire 1 m up, in 200 ohm m soil. Below 0.2 MHz the soil
  // is a conductor (sigma / (omega eps) > 100) and the skin depth (over 30 m) far exceeds the rods, so the resistance is
  // that of DC: twice Dwight's R = rho / (2 pi L) (ln(4L/a) - 1), less twice the mutual resistance rho / (2 pi d).
  const rho = 200, L = 1.5, a = 0.008, d = 20;
  const expect = 2 * rho / (2 * Math.PI * L) * (Math.log(4 * L / a) - 1) - 2 * rho / (2 * Math.PI * d);
  for (const n of [1, 2]) {
    const z = Zof({ ground: { type: 2, eps: 13, sigma: 1 / rho }, wires: [V(-L, 1, 8 * n, a), { x1: 0, y1: 0, z1: 1, x2: d, y2: 0, z2: 1, r: 0.001, seg: 10 * n }, V(1, -L, 8 * n, a, d)], sources: [{ pos: 'w2b' }] }, 0.05);
    assert.ok(Math.abs(z[0] / expect - 1) < 0.01, `segments x${n}: R ${z[0]} against ${expect}`);
    assert.ok(z[1] > 0 && z[1] < 20, `X ${z[1]} (the inductance of the 20 m wire)`);
  }
});

test('reciprocity with one port in the air and one in the soil', () => {
  const m = g => Object.assign(rod(g), { sources: [{ pos: 'w1b' }, { pos: 'w3e' }] });
  for (const g of SOILS) {
    const z = MM.solve(m(g), F, { zmatrix: true }).zmat, a = [z.zr[1], z.zi[1]], b = [z.zr[2], z.zi[2]];
    assert.ok(rel(a, b) < 3e-3, `eps ${g.eps}: Z12 ${a}, Z21 ${b}`);
  }
});

test('convergence with the segments, and the crossing moved along a wire', () => {
  // (steps of 0.47, 0.52 and 0.35 ohm per doubling, where the same wires 2 m up move by 9.8, 7.7 and 6.9 ohm: MININEC
  // converges slowly on an end-fed thick wire, and the crossing does not add to that)
  const g = SOILS[0], z = [1, 2, 4, 8].map(n => Zof(rod(g, n)));
  const d = [1, 2, 3].map(i => rel(z[i], z[i - 1]));
  assert.ok(Math.max(...d) < 0.006 && d[2] < d[0], String(d));
  // the structure lowered through the surface in steps of 5 cm (feed from 0.2 to 0.8 m): the impedance changes smoothly
  const zs = [];
  for (let h = -0.3; h <= 0.3001; h += 0.05) zs.push(Zof({ ground: Object.assign({ height: h }, g), wires: [V(0.5, 10.5, 20), V(-1, 0.5, 0)], sources: [{ pos: 'w1b' }] }));
  for (const c of [0, 1]) {
    const d = zs.slice(1).map((v, i) => v[c] - zs[i][c]), big = Math.max(...d.map(Math.abs));
    for (let i = 1; i < d.length; i++) assert.ok(Math.abs(d[i] - d[i - 1]) < 0.5 * big + 0.5, `${c ? 'X' : 'R'} steps ${d.map(x => x.toFixed(2))}`);
  }
});

test('buried radials lose more than raised ones, less so the more there are (as N6LF measured)', () => {
  const g = SOILS[0], diff = [];
  for (const nr of [4, 16, 32]) {
    const b = Zof(radials(g, nr, -0.05)), e = Zof(radials(g, nr, 0.05));
    assert.ok(b[0] > e[0], `${nr} radials: buried ${b} raised ${e}`);
    diff.push(b[0] - e[0]);
  }
  assert.ok(diff[0] > diff[1] && diff[1] > diff[2] && diff[2] < 0.25 * diff[0], String(diff));
});

test('wires through the surface are passive, insulated or not', () => {
  for (const g of SOILS) {
    assert.ok(Zof(rod(g))[0] > 0);
    assert.ok(Zof(Object.assign(rod(g), { ins: { t: 1, er: 2.3, tand: 0.001 } }))[0] > 0);
  }
});

test('wires through the surface: what is refused, and why', () => {
  const g = SOILS[0], solve = m => MM.solve(Object.assign({ sources: [{ pos: 'w1b' }] }, m), F);
  const rod2 = V(-1, 0, 4);
  assert.throws(() => solve({ ground: g, wires: [{ x1: 0, y1: 0, z1: 0, x2: 5, y2: 0, z2: 0, r: 0.001, seg: 5 }, rod2] }), /Wire 1 lies in the ground surface/);
  // a wire standing on the surface needs a wire continuing into the soil there, and one ending on it from below one above
  assert.throws(() => solve({ ground: g, wires: [V(0, 10, 10), V(-1, -0.5, 2, 0.005, 3)] }), /Wire 1 ends on the ground surface from above/);
  assert.throws(() => solve({ ground: g, wires: [V(0.5, 10, 10), V(-1, 0, 2, 0.005, 3)] }), /Wire 2 ends on the ground surface from below/);
  assert.ok(Number.isFinite(solve({ ground: g, wires: [V(0, 10, 10), rod2] }).sources[0].R));
  // an end closer to the surface than the wire's radius
  assert.throws(() => solve({ ground: g, wires: [V(-0.003, 10, 10)] }), /Wire 1 ends 3 mm below the ground surface, closer than its radius/);
  // other ground models
  for (const nf of ['complex', 'mininec']) assert.throws(() => solve({ ground: Object.assign({ nf }, g), wires: [V(-1, 10, 10)] }), /Wire 1 extends below ground.*Sommerfeld/);
});
