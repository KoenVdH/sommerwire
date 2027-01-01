// The impedances between the source gaps and the voltages wanted currents need (after an idea of Joeri Van Dooren,
// PR #28): one more solve per source with the matrix already factored, then V = Z I.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const V = (x, y) => ({ x1: x, y1: y, z1: 0, x2: x, y2: y, z2: 10.13, r: 0.0125, seg: -1 });
const square = {
  wires: [V(0, 0), V(10.56, 0), V(0, 10.56), V(10.56, 10.56)],
  sources: [{ pos: 'w2b', phase: -50.89, mag: 3.0118 }, { pos: 'w1b', phase: 0, mag: 1 }, { pos: 'w3b', phase: -50.89, mag: 3.0118 }, { pos: 'w4b', phase: -81.42, mag: 5.0628 }],
  loads: ['w1b', 'w2b', 'w3b', 'w4b'].map(pos => ({ pos, type: 1, L: 0, C: 0, Q: 0, R: 10, X: 0 })),
  ground: { type: 2, height: 0, eps: 13, sigma: 0.005 }, material: 2, z0: 50
};
const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, what + ': ' + a + ' vs ' + b);

test('asked for, the matrix comes with the solve, and the solve itself is unchanged', () => {
  const a = MM.solve(square, 7.1), b = MM.solve(square, 7.1, { zmatrix: true });
  assert.equal(a.zmat, null);
  assert.deepEqual(b.sources, a.sources);
  assert.deepEqual(b.zmat.specs, ['w2b', 'w1b', 'w3b', 'w4b']);
  // Y as a fresh solve with 1 V on one gap and 0 V on the others gives it (the PR's reference values)
  const n = 4, w1 = 1;
  close(b.zmat.yr[w1 * n + w1] * 1e3, 23.360253, 1e-6, 'Y11 re'); close(b.zmat.yi[w1 * n + w1] * 1e3, -12.242355, 1e-6, 'Y11 im');
  const unit = MM.solve({ ...square, sources: square.sources.map(s => ({ pos: s.pos, mag: s.pos === 'w4b' ? 1 : 0 })) }, 7.1);
  unit.sources.forEach((s, i) => { close(b.zmat.yr[i * n + 3], s.Ir, 1e-15, 'Y' + i + '4 re'); close(b.zmat.yi[i * n + 3], s.Ii, 1e-15, 'Y' + i + '4 im'); });
  // reciprocal, and Z is the inverse of Y
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    close(b.zmat.zr[i * n + j], b.zmat.zr[j * n + i], 1e-9, 'Z symmetric');
    let r = 0, m = 0; for (let k = 0; k < n; k++) { r += b.zmat.zr[i * n + k] * b.zmat.yr[k * n + j] - b.zmat.zi[i * n + k] * b.zmat.yi[k * n + j]; m += b.zmat.zr[i * n + k] * b.zmat.yi[k * n + j] + b.zmat.zi[i * n + k] * b.zmat.yr[k * n + j]; }
    close(r, i === j ? 1 : 0, 1e-12, 'ZY re'); close(m, 0, 1e-12, 'ZY im');
  }
});

test('the designed currents give the example\'s voltages, drive impedances and powers', () => {
  const r = MM.solve(square, 7.1, { zmatrix: true });
  const want = { w1b: [1, 0], w2b: [0, -1], w3b: [0, -1], w4b: [-1, 0] };
  const v = MM.voltagesFor(r.zmat, r.zmat.specs.map(sp => want[sp])), w1 = v[1];
  const rel = x => { const d = w1.Vr ** 2 + w1.Vi ** 2; return [Math.hypot(x.Vr, x.Vi) / Math.sqrt(d), Math.atan2(x.Vi * w1.Vr - x.Vr * w1.Vi, x.Vr * w1.Vr + x.Vi * w1.Vi) * 180 / Math.PI]; };
  r.zmat.specs.forEach((sp, i) => {
    const s = square.sources.find(x => x.pos === sp), [m, ph] = rel(v[i]);
    close(m, s.mag, 1e-4, sp + ' volts'); close(ph, s.phase, 0.01, sp + ' phase');
    close(v[i].R, r.sources[i].R, 0.01, sp + ' R'); close(v[i].X, r.sources[i].X, 0.01, sp + ' X');
  });
  // the solved currents give back the source voltages and powers exactly
  MM.voltagesFor(r.zmat, r.sources.map(s => [s.Ir, s.Ii])).forEach((x, i) => {
    const s = square.sources[i], a = s.phase * Math.PI / 180;
    close(x.Vr, s.mag * Math.cos(a), 1e-9, 'Vr'); close(x.Vi, s.mag * Math.sin(a), 1e-9, 'Vi'); close(x.P, r.sources[i].P, 1e-12, 'P');
  });
  // a source with no wanted current has no drive impedance
  assert.equal(MM.voltagesFor(r.zmat, [[1, 0], [0, 0], [0, 0], [0, 0]])[1].R, null);
});

test('not defined with transmission lines or two sources on one gap: a note instead', () => {
  const tl = MM.solve({ ...square, tls: [{ p1: 'w1c', p2: 'w2c', z0: 50, vf: 1, len: 5 }] }, 7.1, { zmatrix: true });
  assert.match(tl.zmat.note, /transmission lines/); assert.equal(tl.zmat.zr, undefined);
  const dup = MM.solve({ ...square, sources: [{ pos: 'w1b' }, { pos: 'w1b', phase: 90 }] }, 7.1, { zmatrix: true });
  assert.match(dup.zmat.note, /share a feed gap/);
  assert.equal(MM.solve({ ...square, sources: [{ pos: 'w1b' }] }, 7.1, { zmatrix: true }).zmat, null, 'one source: nothing');
});

test('Calculate sends the matrix to the page, the sweep does not compute it', () => {
  const html = readFileSync(require.resolve('../classic.html'), 'utf8');
  const src = html.match(/const WORKER_SRC = `([\s\S]*?)`;/)[1];
  const msgs = [], self = { postMessage: x => msgs.push(x) };
  new Function('self', 'MM', src)(self, MM);
  self.onmessage({ data: { id: 1, kind: 'calc', f: 7.1, model: square } });
  const d = msgs.at(-1).data;
  assert.deepEqual(d.zmat.specs, ['w2b', 'w1b', 'w3b', 'w4b']);
  assert.ok(html.includes('id="useVolts"') && html.includes('id="vforTbl"'));
  assert.equal(MM.analyze(square, 7.1, { eff: true }).res.zmat, null);
});
