// RDF (W8JI): maximum gain over the average gain over all directions, the average as EZNEC gives it (4 pi, nothing
// below the ground); and the mean gain at 5-30 and 60-90 degrees elevation over ground (after Joeri Van Dooren, PR #20).
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const dipole = (z, ground, material = 0) => ({ wires: [{ x1: 0, y1: -5.17, z1: z, x2: 0, y2: 5.17, z2: z, r: 0.0008, seg: 21 }],
  sources: [{ pos: 'w1c', mag: 1, phase: 0 }], loads: [], material, ground });

test('lossless: the average gain is 0 dB in free space and over perfect ground, so RDF equals the maximum gain', () => {
  for (const [z, g] of [[0, { type: 0 }], [10, { type: 1 }]]) {
    const a = MM.analyze(dipole(z, g), 14.05, { eff: true, hv: true });
    assert.ok(Math.abs(MM.dB(a.eff.avg)) < 0.01, 'average gain ' + MM.dB(a.eff.avg));
    assert.ok(Math.abs(a.rdf - (a.gain - MM.dB(a.eff.avg))) < 1e-9);
  }
  const fs = MM.analyze(dipole(0, { type: 0 }), 14.05, { eff: true, hv: true });
  assert.ok(fs.rdf > 2.1 && fs.rdf < 2.2, 'half-wave dipole directivity ' + fs.rdf);
  assert.equal(fs.eff.low, null, 'no elevation windows in free space');
});

test('the window means agree with a fine direct integration over 5-30 and 60-90 degrees', () => {
  const m = dipole(10, { type: 2, height: 0, eps: 13, sigma: 0.005 }, 1), res = MM.solve(m, 14.05), pat = MM.makePattern(res, m);
  const e = MM.efficiency(res, pat, m, true), r = Math.PI / 180;
  const direct = (e0, e1) => {
    let s = 0, w = 0; const de = 0.25, da = 2;
    for (let el = e0 + de / 2; el < e1; el += de) for (let az = da / 2; az < 360; az += da) { const c = Math.cos(el * r); s += pat.gain(el, az).tot * c; w += c; }
    return s / w;
  };
  assert.ok(Math.abs(e.low / direct(5, 30) - 1) < 0.005, 'low ' + e.low + ' vs ' + direct(5, 30));
  assert.ok(Math.abs(e.high / direct(60, 90) - 1) < 0.005, 'high ' + e.high + ' vs ' + direct(60, 90));
});

// windows of your own (GitHub issue #37): elevations and, optionally, azimuths counter-clockwise, wrapping through 0
test('a window of your own: all round it equals the DX and NVIS means; with azimuths it agrees with direct integration', () => {
  const m = dipole(10, { type: 2, height: 0, eps: 13, sigma: 0.005 }, 1), res = MM.solve(m, 14.05), pat = MM.makePattern(res, m);
  const wins = [{ el: [5, 30], az: null }, { el: [60, 90], az: null }, { el: [8, 22], az: [-25, 25] }, { el: [8, 22], az: [65, 115] }, { el: [10, 12], az: [350, 10] }];
  const e = MM.efficiency(res, pat, m, true, wins), r = Math.PI / 180;
  assert.ok(Math.abs(e.wins[0] / e.low - 1) < 1e-12 && Math.abs(e.wins[1] / e.high - 1) < 1e-12, e.wins + ' vs ' + e.low + ', ' + e.high);
  const direct = (e0, e1, a0, a1) => {
    let s = 0, w = 0; const de = 0.1, da = 0.5;
    for (let el = e0 + de / 2; el < e1; el += de) for (let az = a0 + da / 2; az < a1; az += da) { const c = Math.cos(el * r); s += pat.gain(el, (az + 360) % 360).tot * c; w += c; }
    return s / w;
  };
  for (const [i, ref] of [[2, direct(8, 22, -25, 25)], [3, direct(8, 22, 65, 115)], [4, direct(10, 12, -10, 10)]])
    assert.ok(Math.abs(e.wins[i] / ref - 1) < 0.005, 'window ' + i + ': ' + e.wins[i] + ' vs ' + ref);
  // the dipole lies along Y: broadside (along X) beats end-on (along Y)
  assert.ok(e.wins[2] > 2 * e.wins[3]);
  // through analyze, as the app asks for it; in free space a window may reach below the horizon
  const a = MM.analyze(m, 14.05, { eff: true, hv: true, wins: [{ el: [5, 30], az: null }] });
  assert.ok(Math.abs(a.eff.wins[0] / a.eff.low - 1) < 1e-12);
  const fs = MM.analyze(dipole(0, { type: 0 }), 14.05, { eff: true, hv: true, wins: [{ el: [-90, 90], az: null }] });
  // the window divides by its summed solid angle, the average by 4 pi exactly: the same within the ring sampling
  assert.ok(Math.abs(fs.eff.wins[0] / fs.eff.avg - 1) < 1e-3, 'whole sphere ' + fs.eff.wins[0] + ' vs average ' + fs.eff.avg);
});
