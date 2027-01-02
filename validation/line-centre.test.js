// A transmission line at the centre of a wire sits on a node at the centre, as a source or load does. With an odd number
// of segments it used to sit half a segment to one side, and rounding chose which: a model moved by 0.02 mm jumped.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');

// the 14-30 MHz LPDA of the examples in free space: eleven elements, a crossed 130 ohm feeder; d moves the wire ends
const lpda = (d, seg = -1) => { const x = k => 1.32 * (1 - 0.9 ** k) / 0.1, h = k => 5.5 * 0.9 ** k + d * Math.sin(77.7 * (k + 1)); const K = Array.from({ length: 11 }, (_, k) => k); return {
  name: 'LPDA', freq: 21.2, wires: K.map(k => ({ x1: x(k), y1: -h(k), z1: 0, x2: x(k), y2: h(k), z2: 0, r: 0.008, seg })),
  sources: [{ pos: 'w11c', phase: 0, mag: 1, ratio: 2 }], loads: [], tls: K.slice(1).map(k => ({ p1: 'w' + k + 'c', p2: 'w' + (k + 1) + 'c', z0: 130, vf: 1, len: '', rev: true })),
  ground: { type: 0, height: 0, eps: 13, sigma: 0.005 }, material: 2, z0: 50, seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 } }; };

test('every wire with a line at its centre has a node there, also with an odd number of segments asked for', () => {
  for (const seg of [-1, 0, 21]) for (const f of [14.175, 18.12, 21.2, 24.94, 28.5]) {
    const { mesh } = MM.solve(lpda(0, seg), f);
    mesh.wireSegs.forEach((l, i) => {
      const at = l.slice(0, -1).map(s => mesh.segs[s].p1[1]);
      assert.ok(Math.min(...at.map(Math.abs)) < 1e-9, 'wire ' + (i + 1) + ', Seg ' + seg + ', ' + f + ' MHz');
    });
  }
});

test('the impedance does not jump when the wires move by 0.02 mm', () => {
  for (const f of [18.12, 21.2, 24.94, 28.5]) {
    const a = MM.analyze(lpda(0), f, {});
    for (const d of [2e-5, -2e-5]) { const b = MM.analyze(lpda(d), f, {}); assert.ok(Math.hypot(a.R - b.R, a.X - b.X) < 0.05, f + ' MHz: ' + Math.hypot(a.R - b.R, a.X - b.X)); }
  }
});
