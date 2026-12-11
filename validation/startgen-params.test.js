// The New dialog writes its designs with design parameters (GitHub issue #31, phase 3): the wires are expressions
// of a few named values (height, element lengths, spacings). Evaluated, they give the same wires as the numbers,
// wire ends that meet still meet exactly, and a parameter is offered only where every coordinate follows it.
const assert = require('node:assert/strict');
const test = require('node:test');
require('../engine.js');
require('../startgen.js');
const S = globalThis.WMStart;

const f = 14.175, lam = MM.lambdaOf(f), C = ['x1', 'y1', 'z1', 'x2', 'y2', 'z2'];
const ground = kind => (kind === 'gvert' ? { type: 1 } : { type: 0 });
const points = (ws, env) => ws.flatMap(w => [[w.x1, w.y1, w.z1], [w.x2, w.y2, w.z2]].map(q => q.map(v => MM.evalExpr(v, lam, env))));
const EXPECT = {
  dipole: 'Hgt Len', invv: 'Hgt Len', ocf: 'Hgt Len', efhw: 'Hgt Len', efrw: 'Hgt Cpoise', vertical: 'Hgt Len', fiveeighth: 'Hgt Len',
  jpole: 'Hgt Len Tap Gap', gvert: 'Len Radial', invl: 'Top Base Len', loop: 'Hgt Side', delta: 'Hgt Side',
  yagi: 'Hgt Ref Drv Dir Sdrv Sdir', moxon: 'Hgt', hexbeam: 'Hgt Scale', quad: 'Hgt Side Space', lpda: 'Hgt Len Tau Sig', helix: 'Hgt Circ', vee: 'Hgt Leg', rhombic: 'Hgt'
};

for (const kind of S.ORDER.filter(k => k !== 'empty')) {
  test(kind + ': the parameters give the same wires as the numbers, joined where they were', () => {
    const b = S.build(kind, { f, ground: ground(kind) }), n = S.build(kind, { f, ground: ground(kind), numbers: true });
    assert.equal(b.params.map(q => q.name).join(' '), EXPECT[kind]);
    assert.equal(n.params.length, 0);
    const ps = MM.paramValues(b.params, lam);
    assert.ok(ps.errors.every(e => e === ''), ps.errors.join('; '));
    b.params.forEach(q => { assert.ok(q.note.length > 5); assert.ok(['length', 'number'].includes(q.kind)); });
    // feeder lines (the LPDA) have the same lengths
    (n.tls || []).forEach((t, i) => assert.ok(Math.abs(MM.evalExpr(t.len, lam) - MM.evalExpr(b.tls[i].len, lam, ps.env)) < 1e-4, kind + ' line ' + (i + 1)));
    const A = points(n.wires), B = points(b.wires, ps.env);
    A.forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(v - B[i][k]) < 1e-4, kind + ' point ' + i + ': ' + v + ' vs ' + B[i][k])));
    for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) {
      if (Math.hypot(...A[i].map((v, k) => v - A[j][k])) < 1e-5) assert.ok(Math.hypot(...B[i].map((v, k) => v - B[j][k])) < 1e-9, kind + ': ends ' + i + ' and ' + j + ' come apart');
    }
  });
}

test('a Yagi reads as its design: elements of Ref, Drv and Dir at Sdrv and Sdir, at height Hgt', () => {
  const b = S.build('yagi', { f, ground: { type: 0 } });
  assert.deepEqual(b.wires.map(w => C.map(c => w[c]).join(' ')), [
    '0 -Ref/2 Hgt 0 Ref/2 Hgt', 'Sdrv -Drv/2 Hgt Sdrv Drv/2 Hgt', 'Sdir -Dir/2 Hgt Sdir Dir/2 Hgt']);
  assert.equal(S.build('yagi', { f, ground: { type: 0 }, els: '2' }).params.map(q => q.name).join(' '), 'Hgt Ref Drv Sdrv');
});

test('a parameter that would bend the design is left out', () => {
  // an EFHW sloping to a higher far end: its length and the slope trade off, so Len is no plain multiple
  assert.equal(S.build('efhw', { f, ground: { type: 0 }, far: 14 }).params.map(q => q.name).join(' '), 'Hgt');
  // a rhombic with its angle given has legs that scale; with the best angle for the length they do not
  assert.equal(S.build('rhombic', { f, ground: { type: 0 }, angle: 40 }).params.map(q => q.name).join(' '), 'Hgt Leg');
});

test('changing a parameter moves the design as the setting would', () => {
  const b = S.build('dipole', { f, ground: { type: 0 }, h: 10 }), n = S.build('dipole', { f, ground: { type: 0 }, h: 14, numbers: true });
  const env = MM.paramValues(b.params.map(q => (q.name === 'Hgt' ? Object.assign({}, q, { value: '14' }) : q)), lam).env;
  assert.deepEqual(points(b.wires, env).map(p => p.map(v => +v.toFixed(4))), points(n.wires).map(p => p.map(v => +v.toFixed(4))));
});
