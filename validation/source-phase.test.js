// The current at each source gap, relative to a reference source (after an idea of Joeri Van Dooren, PR #27):
// the 4-square example's voltages give equal currents at 0, -90, -90 and -180 degrees, and the phase is that of the
// current from the wire's start to its end, so a wire drawn the other way reads 180 degrees off.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const V = (x, y) => ({ x1: x, y1: y, z1: 0, x2: x, y2: y, z2: 10.13, r: 0.0125, seg: -1 });
const model = flip => ({
  wires: [V(0, 0), V(10.56, 0), V(0, 10.56), flip ? { ...V(10.56, 10.56), z1: 10.13, z2: 0 } : V(10.56, 10.56)],
  sources: [{ pos: 'w2b', phase: -50.89, mag: 3.0118 }, { pos: 'w1b', phase: 0, mag: 1 }, { pos: 'w3b', phase: -50.89, mag: 3.0118 },
    { pos: flip ? 'w4e' : 'w4b', phase: flip ? 98.58 : -81.42, mag: 5.0628 }],
  loads: ['w1b', 'w2b', 'w3b', flip ? 'w4e' : 'w4b'].map(pos => ({ pos, type: 1, L: 0, C: 0, Q: 0, R: 10, X: 0 })),
  ground: { type: 2, height: 0, eps: 13, sigma: 0.005 }, material: 2, z0: 50
});
const relative = m => {
  const s = MM.solve(m, 7.1).sources, ref = s.find(x => x.spec === 'w1b');
  const mag = x => Math.hypot(x.Ir, x.Ii), ang = x => Math.atan2(x.Ii, x.Ir) * 180 / Math.PI;
  return Object.fromEntries(s.map(x => [x.spec, [mag(x) / mag(ref), ((ang(x) - ang(ref)) % 360 + 540) % 360 - 180]]));
};

test('the 4-square currents are equal and in quadrature', () => {
  const r = relative(model(false));
  for (const [spec, ph] of [['w1b', 0], ['w2b', -90], ['w3b', -90], ['w4b', -180]]) {
    assert.ok(Math.abs(r[spec][0] - 1) < 0.01, spec + ' |I| rel ' + r[spec][0]);
    const d = ((r[spec][1] - ph) % 360 + 540) % 360 - 180;
    assert.ok(Math.abs(d) < 0.5, spec + ' phase ' + r[spec][1]);
  }
});

test('a wire drawn top to bottom, fed with the voltage reversed, has the same currents but reads 180 degrees off', () => {
  const a = relative(model(false)), b = relative(model(true));
  assert.ok(Math.abs(b.w4e[0] - a.w4b[0]) < 1e-3);
  const d = ((b.w4e[1] - a.w4b[1]) % 360 + 540) % 360 - 180;
  assert.ok(Math.abs(Math.abs(d) - 180) < 0.5, 'difference ' + d);
});

test('the Calculate tab offers the reference choice and both columns', () => {
  const html = readFileSync(require.resolve('../classic.html'), 'utf8');
  for (const t of ['id="phRef"', '|I| rel</th>', 'Phase °</th>']) assert.ok(html.includes(t), t);
});
