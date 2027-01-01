// Named design parameters (GitHub issue #31): the expression grammar with names, powers and functions, the
// parameter values in order, the feet conversion of expressions that use them, and the round trip through a .maa file.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const html = readFileSync(require.resolve('../classic.html'), 'utf8');
const scaleExpr = new Function(html.slice(html.indexOf('const SCALE_FUNCS'), html.indexOf('// the design parameters of the model')) + '\nreturn scaleExpr;')();
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
const FT = 0.3048;

test('powers, functions in degrees and names', () => {
  const e = MM.evalExpr;
  assert.equal(e('2^3'), 8);
  assert.equal(e('-2^2'), -4);
  assert.equal(e('2^3^2'), 512);
  assert.equal(e('2^-1'), 0.5);
  near(e('cos(60)+sin(30)'), 1);
  near(e('atan(1)'), 45);
  near(e('sqrt(16)*abs(-2)'), 8);
  near(e('2*pi'), 2 * Math.PI);
  near(e('R/4', 20), 5);
  near(e('Lmax*tau^3', 1, { Lmax: 10, tau: 0.9 }), 7.29);
  assert.ok(Number.isNaN(e('lmax', 1, { Lmax: 10 })), 'names are case-sensitive');
  assert.ok(Number.isNaN(e('H*2', 1, { H: 3 })), 'one-letter names other than R, I, F do not exist');
  assert.ok(Number.isNaN(e('sqrt 4')));
});

test('existing expressions keep their value', () => {
  for (const [s, v] of [['R/4', 5], ['33*F', 33 * FT], ['12*I', 0.3048], ['-0.5*(r-2)', -9], ['1e-3*R', 0.02], ['(2+R)/2', 11]]) near(MM.evalExpr(s, 20), v);
});

test('parameters are evaluated in order and checked', () => {
  const r = MM.paramValues([
    { name: 'Hgt', value: '12', kind: 'length' },
    { name: 'Len', value: '0.482*R', kind: 'length' },
    { name: 'Half', value: 'Len/2', kind: 'length' },
    { name: 'Late', value: 'Next+1', kind: 'length' },
    { name: 'Next', value: '1', kind: 'number' },
    { name: 'Hgt', value: '3', kind: 'length' },
    { name: 'cos', value: '1', kind: 'number' },
    { name: 'X', value: '1', kind: 'number' },
    { name: '9a', value: '1', kind: 'number' }
  ], 20);
  near(r.env.Hgt, 12); near(r.env.Len, 9.64); near(r.env.Half, 4.82); near(r.env.Next, 1);
  assert.equal(r.errors.slice(0, 3).join(''), '');
  assert.match(r.errors[3], /parameters above/);
  assert.match(r.errors[5], /twice/);
  assert.match(r.errors[6], /function/);
  assert.match(r.errors[7], /two characters/);
  assert.match(r.errors[8], /starts with a letter/);
});

test('feet: length parameters count as lengths, numbers and angles do not', () => {
  const k = 1 / FT, D = { Hgt: 1, Len: 1, tau: 0, Ang: 0 };
  assert.equal(scaleExpr('Hgt', k, 4, D), 'Hgt');
  assert.equal(scaleExpr('Hgt+2', k, 4, D), 'Hgt+6.5617');
  assert.equal(scaleExpr('-Len/2*cos(Ang/2)', k, 4, D), '-Len/2*cos(Ang/2)');
  assert.equal(scaleExpr('Hgt-2*cos(Ang/2)', k, 4, D), 'Hgt-6.5617*cos(Ang/2)');
  assert.equal(scaleExpr('sqrt(Hgt^2+4)', k, 4, D), 'sqrt(Hgt^2+43.0556)');
  assert.equal(scaleExpr('Len*tau^3', k, 4, D), 'Len*tau^3');
  assert.equal(scaleExpr('(Hgt+2)^2/Len', k, 4, D), '(Hgt+6.5617)^2/Len');
  for (const s of ['tau', 'Hgt*Len', 'Hgt+tau', 'sin(Hgt)', 'Unknown+1']) assert.equal(scaleExpr(s, k, 4, D), null, s);
  // an expression typed in feet means the same length once stored in metres
  const lam = MM.lambdaOf(14.1), envM = { Hgt: 12, Len: 10, tau: 0.9, Ang: 120 }, envF = { Hgt: 12 / FT, Len: 10 / FT, tau: 0.9, Ang: 120 };
  for (const s of ['Hgt-2*cos(Ang/2)', 'sqrt(Hgt^2+4)', '(Hgt+2)^2/Len', 'Len*tau^3+R/8']) {
    const inFeet = MM.evalExpr(s.replace(/R/g, '(' + lam / FT + ')'), 1, envF) * FT, inMetres = MM.evalExpr(scaleExpr(s, FT, 8, D), lam, envM);
    near(inFeet, inMetres, 1e-6);
  }
});

test('parameters and expression cells survive a .maa file, which keeps plain numbers for MMANA-GAL', () => {
  const model = {
    name: 'Param dipole', freq: 14.1, wires: [{ x1: 0, y1: -5, z1: 12, x2: 0, y2: 5, z2: 12, r: 0.001, seg: -1 }],
    sources: [{ pos: 'w1c', phase: 0, mag: 1, ratio: 1 }], loads: [], tls: [{ p1: 'w1b', p2: 'w1e', z0: 50, vf: 1, len: 5.3 }],
    objects: [{ type: 'house', x: 1, y: 2, len: 10, wid: 8, eave: 5, ridge: 8, rot: 0, roof: 'metal', grid: 1 }],
    seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, ground: { type: 0 }, material: 0, z0: 50, comment: 'kept',
    params: [{ name: 'Hgt', kind: 'length', value: '12', note: 'mast, top' }, { name: 'Ang', kind: 'angle', value: '120', note: '' }],
    exprs: [['w1', 'z1', 'Hgt'], ['w1', 'y1', '-Len/2*cos(Ang/2)'], ['w1', 'r', '1.5*sqrt(2)'], ['t1', 'len', 'R/4'], ['h1', 'ridge', 'Hgt-4']]
  };
  const text = MM.toMAA(model);
  assert.match(text, /0,\t-5,\t12,\t0,\t5,\t12/);
  const back = MM.parseMAA(text);
  assert.deepEqual(back.params, model.params);
  assert.deepEqual(back.exprs, [[0, 'z1', 'Hgt'], [0, 'y1', '-Len/2*cos(Ang/2)'], [0, 'r', '1.5*sqrt(2)']]);
  assert.equal(back.tls[0].len, 'R/4');
  assert.equal(back.objects[0].ridge, 'Hgt-4');
  assert.equal(back.comment, 'kept');
  assert.equal(back.wires[0].z1, '12');
});
