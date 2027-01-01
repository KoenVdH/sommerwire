// Lengths shown and typed in feet (GitHub issue #35): the model stays in metres, and an expression is converted by
// scaling only its numbers that stand for a length. R (λ), I (inch) and F (foot) keep their meaning in both units.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../engine.js');

const html = readFileSync(require.resolve('../classic.html'), 'utf8');
const scaleExpr = new Function(html.slice(html.indexOf('const SCALE_FUNCS'), html.indexOf('// the design parameters of the model')) + '\nreturn scaleExpr;')();
const FT = 0.3048, toFt = s => scaleExpr(s, 1 / FT, 4), toM = s => scaleExpr(s, FT, 6);

test('plain numbers and length terms are scaled, factors and constants are not', () => {
  assert.equal(toFt('10'), '32.8084');
  assert.equal(toFt('-0.05'), '-0.164');
  assert.equal(toFt('R/4'), 'R/4');
  assert.equal(toFt('-R/4'), '-R/4');
  assert.equal(toFt('0.244411*R'), '0.244411*R');
  assert.equal(toFt('2+0.1*R'), '6.5617+0.1*R');
  assert.equal(toFt('(2+R)/2'), '(6.5617+R)/2');
  assert.equal(toFt('0.5*(R-3)'), '0.5*(R-9.8425)');
  assert.equal(toFt('33*F'), '33*F');
  assert.equal(toFt('12*I'), '12*I');
  assert.equal(toFt('2*3'), '6.5617*3');
});

test('expressions that are no length are left alone', () => {
  for (const s of ['R*R', 'abc', '2+', 'x+1']) assert.equal(toFt(s), null);
  assert.equal(toFt(''), '');
  // 3/R is a length when 3 is an area: it is scaled by the square of the factor
  assert.equal(toFt('3/R'), '32.2917/R');
});

test('an expression typed in feet means the same length in metres', () => {
  const lam = MM.lambdaOf(14.1);
  const lamFt = lam / FT;
  assert.equal(toM('33*F'), '33*F');
  for (const ft of ['33', '16.4+0.1*R', '(R-3)/2', '-R/4', '1.5e1']) {
    const inFeet = MM.evalExpr(ft.replace(/R/g, '(' + lamFt + ')'), 1) * FT;
    const viaMetres = MM.evalExpr(toM(ft), lam);
    assert.ok(Math.abs(inFeet - viaMetres) < 1e-5, ft + ': ' + inFeet + ' vs ' + viaMetres);
  }
});

test('metres to feet and back returns the stored value', () => {
  const lam = MM.lambdaOf(7.1);
  for (const m of ['10.0584', '2+0.1*R', 'R/4', '-5.17', '0.5*(R-3)']) {
    assert.ok(Math.abs(MM.evalExpr(toM(toFt(m)), lam) - MM.evalExpr(m, lam)) < 1e-4, m); // feet are shown to 4 decimals (15 µm)
  }
});
