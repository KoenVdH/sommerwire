// Speed of models with wires in the soil (v1.17.0): the soil-to-air table evaluates all depths of a column in one pass
// over the spectrum, the Sommerfeld tables are kept between calculations on extents rounded outward, and many buried
// radials are cut coarser, all alike, when they would exceed the limit of unknowns.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const F = 7.1, K0 = 2 * Math.PI * F / 299.792458;
const real = { type: 2, height: 0, eps: 13, sigma: 0.005, nf: 'sommerfeld' };
// a quarter-wave vertical fed 5 cm up, a stub from the hub at depth z, and n radials of 10 m at that depth
const gvert = (n, z, top = 10.05, seg = -1) => ({ ground: real, material: 1, seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 },
  wires: [{ x1: 0, y1: 0, z1: 0.05, x2: 0, y2: 0, z2: top, r: 0.005, seg: -1 }, { x1: 0, y1: 0, z1: z, x2: 0, y2: 0, z2: 0.05, r: 0.001, seg: -1 }].concat(
    Array.from({ length: n }, (_, i) => ({ x1: 0, y1: 0, z1: z, x2: +(10 * Math.cos(2 * Math.PI * i / n)).toFixed(3), y2: +(10 * Math.sin(2 * Math.PI * i / n)).toFixed(3), z2: z, r: 0.001, seg }))),
  sources: [{ pos: 'w1b' }] });

test('all depths in one pass over the spectrum give the integrals of one depth at a time', () => {
  const eps0 = 8.854187817e-12, c = SOMM.context(K0, 13, 0.005 / (2 * Math.PI * F * 1e6 * eps0));
  for (const [rho, H] of [[0.5, 1e-4], [5, 0.2], [30, 1], [480, 10], [0.01, 0.3], [2, 0.05]]) {
    const zs = Array.from({ length: 9 }, (_, l) => l / 8 * Math.min(H, 0.3)), all = SOMM.pointXn(c, rho, H, zs);
    let d = 0, m = 0;
    zs.forEach((z, l) => SOMM.pointX(c, rho, H - z, z).forEach((x, q) => { d = Math.max(d, Math.abs(x - all[12 * l + q])); m = Math.max(m, Math.abs(x)); }));
    assert.ok(d < 1e-9 * m, rho + ' ' + H + ': ' + d / m);
  }
});

test('a kept table gives the same result as a new one, whatever was calculated before', () => {
  const z = m => { const s = MM.solve(m, F).sources[0]; return [s.R, s.X]; };
  const a = z(gvert(4, -0.05));
  z(gvert(4, -0.05, 10.2));            // a little taller: the same rounded extents, the tables are reused
  z(gvert(4, -0.3, 14));               // deeper and taller: other tables
  z(Object.assign(gvert(4, -0.05), { ground: Object.assign({}, real, { eps: 5 }) }));   // other soil: the first tables are dropped
  assert.deepEqual(z(gvert(4, -0.05)), a);
  // and moving the radiator top within the same rounded extent changes only the radiator, smoothly
  const b = z(gvert(4, -0.05, 10.1));
  assert.ok(Math.abs(b[1] - a[1]) > 0.5 && Math.abs(b[1] - a[1]) < 5, String(b[1] - a[1]));
});

test('many buried radials are cut coarser, all alike, to stay within the unknowns', () => {
  const r = MM.solve(gvert(60, -0.05), F), mesh = r.mesh;
  assert.ok(r.N <= 2500 && r.N > 1000, String(r.N));
  const counts = new Set(mesh.wireSegs.slice(2).map(s => s.length));
  assert.equal(counts.size, 1);
  assert.ok(r.warnings.some(w => w.includes('w3–w62') && w.includes('in the soil') && w.includes('segments each')), r.warnings.join(' | '));
  // about the same as 20 segments per radial set by hand
  const s = r.sources[0], h = MM.solve(gvert(60, -0.05, 10.05, 20), F).sources[0];
  assert.ok(Math.hypot(s.R - h.R, s.X - h.X) < 0.3, s.R + ' ' + s.X + ' / ' + h.R + ' ' + h.X);
});
