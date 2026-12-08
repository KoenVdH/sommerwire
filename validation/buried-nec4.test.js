// Buried radials against NEC-4, from L. B. Cebik (W4RNL)'s published runs, where the two codes agree; and the
// insulated buried wire against its exact mode, where NEC-4 (as Cebik used it) and Sommerwire differ.
//  - "The Insulated Radial Question" (antenna2.github.io/cebik/content/gp/ir.html): 1.83 MHz, 40 m x 25 mm vertical,
//    4 radials of 40.955 m x 2 mm at -0.1638 m, very good soil (eps 20, 30.3 mS/m): NEC-4 47.52 + j13.97 ohm, 2.06 dBi.
//  - "Models with Buried Radials: A Small Compendium" (antenna2.github.io/cebik/content/gp/gr.html), Test 1: 2 MHz,
//    average soil, 16 radials sloping from +0.15 m at the hub through the surface at 7.5 m to -0.15 m, then level to
//    37.47 m: NEC-4 46.06 + j13.68 ohm, 0.42 dBi at 23 degrees.
// With 4 radials over average or poor soil Sommerwire finds 4-15 ohm more loss than these NEC-4 runs (open; see Help).
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

const radial = (a, pts) => pts.slice(1).map((q, j) => {
  const p = pts[j], P = ([d, z]) => [+(d * Math.cos(a)).toFixed(4), +(d * Math.sin(a)).toFixed(4), z];
  const [x1, y1, z1] = P(p), [x2, y2, z2] = P(q);
  return { x1, y1, z1, x2, y2, z2, r: 0.001, seg: -1 };
});
const model = (ground, vertical, n, path) => ({ ground: Object.assign({ type: 2, height: 0, nf: 'sommerfeld' }, ground), material: 1,
  seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, sources: [{ pos: 'w1b' }],
  wires: vertical.concat(...Array.from({ length: n }, (_, i) => radial(2 * Math.PI * i / n, path))) });

test('4 buried radials on 160 m over very good soil: within 1 ohm and 0.1 dB of NEC-4', () => {
  const D = 0.163821, m = model({ eps: 20, sigma: 0.0303 },
    [{ x1: 0, y1: 0, z1: 0, x2: 0, y2: 0, z2: 40, r: 0.0125, seg: -1 }, { x1: 0, y1: 0, z1: -D, x2: 0, y2: 0, z2: 0, r: 0.0125, seg: -1 }],
    4, [[0, -D], [40.955, -D]]);
  const a = MM.analyze(m, 1.83, {});
  assert.ok(Math.abs(a.R - 47.52) < 1, 'R ' + a.R);
  assert.ok(Math.abs(a.gain - 2.06) < 0.1, 'gain ' + a.gain);
});

test('16 radials through the surface at 2 MHz in average soil: within 1 ohm and 0.1 dB of NEC-4', () => {
  const m = model({ eps: 13, sigma: 0.005 }, [{ x1: 0, y1: 0, z1: 0.15, x2: 0, y2: 0, z2: 36.515, r: 0.005, seg: -1 }],
    16, [[0, 0.15], [7.5, 0], [15, -0.15], [37.47, -0.15]]);
  const a = MM.analyze(m, 2, {});
  assert.ok(Math.abs(a.R - 46.06) < 1, 'R ' + a.R);
  assert.ok(Math.abs(a.gain - 0.42) < 0.1, 'gain ' + a.gain);
});
