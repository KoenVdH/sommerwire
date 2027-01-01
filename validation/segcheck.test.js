// Check segmentation: the same model with every segment about half as long (after Joeri Van Dooren, PR #26).
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const dipole = { wires: [{ x1: 0, y1: -5, z1: 1, x2: 0, y2: 5, z2: 1, r: 0.001, seg: 8 }, { x1: 0, y1: -5, z1: 3, x2: 0, y2: 5, z2: 3, r: 0.001, seg: -1 }],
  sources: [{ pos: 'w1c', mag: 1, phase: 0 }], loads: [], ground: { type: 0 }, material: 1, seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 } };

test('the finer model doubles DM1, DM2 and fixed counts, and keeps taper modes and SC', () => {
  const m = MM.finerModel(dipole);
  assert.deepEqual([m.seg.dm1, m.seg.dm2, m.seg.sc], [800, 80, 2]);
  assert.deepEqual(m.wires.map(w => w.seg), [16, -1]);
  assert.equal(dipole.wires[0].seg, 8, 'the model itself is unchanged');
});

test('a 10 m dipole at 14.15 MHz: 8 to 16 segments, as in PR #26', () => {
  const c = MM.segCheck({ ...dipole, wires: [dipole.wires[0]] }, 14.15);
  assert.deepEqual([c.base.nseg, c.fine.nseg], [8, 16]);
  assert.ok(Math.abs(c.base.R - 64.80) < 0.01 && Math.abs(c.base.X + 41.30) < 0.01, c.base.R + ' ' + c.base.X);
  assert.ok(Math.abs(c.fine.R - 65.94) < 0.01 && Math.abs(c.fine.X + 43.74) < 0.01, c.fine.R + ' ' + c.fine.X);
  assert.ok(c.base.eff > 0.9 && c.fine.eff > 0.9);
});

test('the worker runs the check', () => {
  const html = readFileSync(require.resolve('../classic.html'), 'utf8');
  const src = html.match(/const WORKER_SRC = `([\s\S]*?)`;/)[1];
  let reply; const self = { postMessage: x => { reply = x; } };
  new Function('self', 'MM', src)(self, MM);
  self.onmessage({ data: { id: 1, kind: 'segcheck', f: 14.15, model: dipole } });
  assert.ok(reply.ok, reply.error);
  assert.equal(reply.data.dm1, 800);
  assert.ok(reply.data.fine.nseg > reply.data.base.nseg);
});
