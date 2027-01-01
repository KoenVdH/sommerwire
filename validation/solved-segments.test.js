// The segment count each wire was solved with, as the Calculate tab shows it (after Joeri Van Dooren, PR #18):
// a zero-length wire is skipped, a centre source makes an odd count even, a long passive wire is coarsened.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const html = readFileSync(require.resolve('../classic.html'), 'utf8');
const src = new Function(html.slice(html.indexOf('const WORKER_SRC ='), html.indexOf('let worker =')) + '\nreturn WORKER_SRC;')();
function calculate(model) {
  let reply;
  const self = { postMessage: msg => { reply = msg; } };
  new Function('self', 'MM', src)(self, MM);
  self.onmessage({ data: { id: 1, kind: 'calc', f: 14.15, model } });
  assert.equal(reply.ok, true, reply.error);
  return reply.data;
}

const wire = { x1: 0, y1: -5, z1: 1, x2: 0, y2: 5, z2: 2, r: 0.001, seg: 5 };
for (const ground of [{ type: 0 }, { type: 1 }, { type: 2, height: -1 }]) {
  test('skipped wires keep their number and a centre source adds a segment, ground ' + ground.type, () => {
    const r = calculate({ wires: [{ ...wire, r: 0 }, wire, { ...wire, y2: -5, z2: 1 }], sources: [{ pos: 'w2c' }], ground });
    assert.deepEqual(r.wireSegments, [0, 6, 0]);
    assert.equal(r.nseg, 6);
  });
}

test('a long passive wire reports the coarsened count named in its warning', () => {
  const r = calculate({ wires: [wire, { ...wire, x1: 1, x2: 1, y1: 0, y2: 30, seg: 2600 }], sources: [{ pos: 'w1c' }], ground: { type: 0 } });
  const expected = Math.ceil(30 * 20 / MM.lambdaOf(14.15));
  assert.ok(r.warnings.some(w => w.includes('passive wire w2 ') && w.includes('(' + expected + ' segments)')), r.warnings.join(' | '));
  assert.deepEqual(r.wireSegments, [6, expected]);
  assert.equal(r.wireSegments.reduce((a, b) => a + b), r.nseg);
});
