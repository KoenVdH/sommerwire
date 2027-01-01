// The bands of the band strip travel in the .maa file (and so in share links), and the strip's figures are the readout's.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
require('../engine.js');
const html = readFileSync(require.resolve('../classic.html'), 'utf8');

const base = {
  name: 'Bands', freq: 7.1, z0: 50, seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, comment: 'Keep this note.', material: 1,
  ground: { type: 2, height: 0, eps: 13, sigma: 0.005 },
  wires: [{ x1: 0, y1: -10, z1: 8, x2: 0, y2: 10, z2: 8, r: 0.001, seg: 21 }],
  sources: [{ pos: 'w1c', phase: 0, mag: 1 }], loads: []
};

test('bands survive a .maa round trip, and the comment stays as it was', () => {
  const file = MM.toMAA({ ...base, bands: [14.175, 7.1, 3.65] });
  assert.match(file, /^Sommerwire BANDS: 3\.65, 7\.1, 14\.175\r$/m);
  const back = MM.parseMAA(file);
  assert.deepEqual(back.bands, [3.65, 7.1, 14.175]);
  assert.equal(back.comment, base.comment);
  assert.doesNotMatch(MM.toMAA(base), /BANDS/);
});

test('a damaged list keeps what is a frequency: ascending, each once, at most 16', () => {
  assert.deepEqual(MM.bandList(['28.5', 'x', -7, 0, 7.1, '7.10', Infinity, null]), [7.1, 28.5]);
  assert.deepEqual(MM.bandList('7.1'), []);
  assert.equal(MM.bandList(Array.from({ length: 40 }, (_, i) => i + 1)).length, 16);
});

test('a band solved in the background gives the figures of a full calculation, for each place of the tuner', () => {
  const worker = html.slice(html.indexOf('const WORKER_SRC = `') + 20, html.indexOf('}`;\nlet worker') + 1);
  const shown = html.slice(html.indexOf('function shownZ'), html.indexOf('// early: the impedance part of'));
  const row = html.match(/^const bandRowOf = .*$/m)[0];
  for (const extra of [{}, { feed: { cable: 'RG-58', len: 20 } }, { feed: { cable: 'RG-58', len: 20 }, tuner: { type: 'L', at: 'radio', qL: 100, qC: 1000, lmax: 25, cmax: 1000 } },
    { feed: { cable: 'RG-58', len: 20 }, tuner: { type: 'L', at: 'antenna', qL: 100, qC: 1000, lmax: 25, cmax: 1000 } }]) {
    const out = [], self = { postMessage: m => out.push(m) }, ctx = { self, MM };
    vm.runInNewContext(worker + '\n' + shown + row + '\nself.row = bandRowOf;', ctx);
    const model = { ...base, ...extra };
    self.onmessage({ data: { id: 1, kind: 'sweep', model, freqs: [7.1] } });
    const pt = out[0].progress.pt;
    out.length = 0;
    self.onmessage({ data: { id: 2, kind: 'calc', model, f: 7.1, wins: [] } });
    const r = out.at(-1).data, a = self.row(pt, pt.tun), b = self.row(r, r.tuner);
    for (const k of ['R', 'X', 'swr', 'fb', 'rdf']) { assert.ok(Number.isFinite(a[k]), k); assert.ok(Math.abs(a[k] - b[k]) <= 1e-9 * (1 + Math.abs(b[k])), k); }
  }
});
