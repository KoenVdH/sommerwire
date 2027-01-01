// Calculate sends the impedance part before it samples the far field (after Joeri Van Dooren, PR #15), and the far
// field is evaluated a ring of equal elevation at a time.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const model = {
  ground: { type: 2, height: 6, eps: 13, sigma: 0.005 }, material: 1, z0: 50,
  wires: [{ x1: 0, y1: -5, z1: 8, x2: 0, y2: 5, z2: 8, r: 0.001, seg: 21 }],
  sources: [{ pos: 'w1c', phase: 0, mag: 1 }], loads: [],
  xfmr: { ...MM.XFMR_PRESETS[0] }, feed: { cable: 'RG-58', len: 20 },
  tuner: { type: 'L', at: 'radio', qL: 100, qC: 1000, lmax: 25, cmax: 1000 }
};

test('a ring gives the same gains as single directions, for every ground', () => {
  for (const type of [0, 1, 2]) {
    const m = { ...model, ground: { ...model.ground, type } }, res = MM.solve(m, 14.15), pat = MM.makePattern(res, m);
    const azs = [0, 17, 90, 181.5, 300];
    for (const el of [-30, 0, 12, 45, 89]) {
      const got = []; pat.ring(el, azs, (j, G) => got.push({ ...G }));
      azs.forEach((az, j) => { const G = pat.gain(el, az); for (const k of ['tot', 'h', 'v']) assert.ok(Math.abs(got[j][k] - G[k]) <= 1e-12 * (1 + G[k]), type + ' ' + el + ' ' + az + ' ' + k); });
    }
  }
});

for (const at of ['antenna', 'radio']) {
  test('the impedance part arrives before the far field and matches the result, tuner at the ' + at, () => {
    const m = { ...model, tuner: { ...model.tuner, at } };
    let early = null;
    const a = MM.analyze(m, 14.15, { eff: true, early: e => { early = e; } });
    assert.ok(early);
    for (const k of ['R', 'X', 'swr', 'z0', 'feed', 'xfmr', 'tuner']) assert.deepEqual(early[k], a[k], k);
  });
}

test('the worker posts the impedance first, then the whole result', () => {
  const html = readFileSync(require.resolve('../classic.html'), 'utf8');
  const src = html.match(/const WORKER_SRC = `([\s\S]*?)`;/)[1];
  const msgs = [], self = { postMessage: x => msgs.push(x) };
  new Function('self', 'MM', src)(self, MM);
  self.onmessage({ data: { id: 1, kind: 'calc', f: 14.15, model } });
  assert.equal(msgs.length, 2);
  const [z, done] = [msgs[0].progress, msgs[1].data];
  assert.ok(z.early && !z.cutAz && msgs[1].ok);
  for (const k of ['R', 'X', 'swr', 'nseg', 'feed', 'tuner', 'heights', 'wireSegments']) assert.deepEqual(z[k], done[k], k);
});
