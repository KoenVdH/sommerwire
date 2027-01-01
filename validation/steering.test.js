// The steering line under the sources table: Calculate's own azimuth cut (at the elevation of maximum gain, 1° steps)
// read for heading, F/B and deepest null, relative to the maximum. Nothing is solved or sampled for it.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
require('../engine.js');

const html = readFileSync(require.resolve('../classic.html'), 'utf8');
function section(start, end) {
  const i = html.indexOf(start), j = html.indexOf(end, i);
  assert.ok(i >= 0 && j > i, start);
  return html.slice(i, j);
}
// the readout on its own: fmt as the page has it, S.dirty as given, and no MM, worker or document in reach
function readout(dirty = false) {
  const ctx = { S: { dirty } };
  vm.runInNewContext(html.match(/^const fmt = .*$/m)[0] + '\n' + html.match(/^const STEER_STALE = .*$/m)[0] + '\n' + section('/* Steering of the drive as calculated', 'function renderResults()') +
    '\nObject.assign(globalThis, { STEER, STEER_STALE, steerOf, steerText, steerHtml });', ctx);
  return ctx;
}
const V = (x, y) => ({ x1: x, y1: y, z1: 0, x2: x, y2: y, z2: 10.13, r: 0.0125, seg: -1 });
const square = {
  wires: [V(0, 0), V(10.56, 0), V(0, 10.56), V(10.56, 10.56)],
  sources: [{ pos: 'w2b', phase: -50.89, mag: 3.0118 }, { pos: 'w1b', phase: 0, mag: 1 }, { pos: 'w3b', phase: -50.89, mag: 3.0118 }, { pos: 'w4b', phase: -81.42, mag: 5.0628 }],
  loads: ['w1b', 'w2b', 'w3b', 'w4b'].map(pos => ({ pos, type: 1, L: 0, C: 0, Q: 0, R: 10, X: 0 })),
  ground: { type: 2, height: 0, eps: 13, sigma: 0.005 }, material: 2, z0: 50
};
function calc(model, f) {
  const src = html.match(/const WORKER_SRC = `([\s\S]*?)`;/)[1], msgs = [], self = { postMessage: x => msgs.push(x) };
  new Function('self', 'MM', src)(self, MM);
  self.onmessage({ data: { id: 1, kind: 'calc', f, model } });
  return msgs.at(-1).data;
}
// a made-up result: one lobe of shape g(az) on the cut, dB at whole degrees, maximum gain at (el, az)
function made(g, o = {}) {
  const cut = []; for (let d = 0; d <= 360; d++) cut.push([d, g(d % 360), 0, 0]);
  return Object.assign({ cutAz: cut, el: 20, az: 0, gain: g(0), fb: g(0) - g(180), Pin: 1 }, o);
}
const lobe = (az0, depth) => d => { const x = ((d - az0) % 360 + 360) % 360 * Math.PI / 180; return 10 * Math.log10(Math.max(1e-30, (1 + Math.cos(x)) / 2 * (1 - depth) + depth)); };

test('the 4-square: heading and F/B are Calculate\'s own, the two nulls within a degree and never deeper than they are', () => {
  const r = calc(square, 7.1), R = readout(), s = R.steerOf(r);
  assert.equal(R.steerText(s), 'Steering as calculated, at 24.5° elevation (that of maximum gain): strongest toward 45.0° azimuth, front-to-back 25.8 dB against 225.0°, deepest null 29.8 dB below the strongest toward 187° and 263°.');
  assert.equal(s.az, r.az); assert.equal(s.fb, r.fb); assert.equal(s.el, r.el);
  // a fresh solve's pattern at that elevation, every 0.01°: the true nulls
  const a = MM.analyze(square, 7.1), g = [], mins = [];
  assert.equal(a.el, r.el); assert.equal(a.az, r.az); assert.equal(a.fb, r.fb);
  a.pat.ring(a.el, Array.from({ length: 36000 }, (_, k) => k / 100), (k, G) => g.push(G.tot));
  g.forEach((q, k) => { if (q <= g[(k + 35999) % 36000] && q < g[(k + 1) % 36000]) mins.push([k / 100, a.gain - MM.dB(q)]); });
  assert.equal(mins.length, 2);
  mins.forEach(([az, db], i) => { assert.ok(Math.abs(az - s.nulls[i]) < 1, az + ' vs ' + s.nulls[i]); assert.ok(db >= s.deep - 1e-9 && db - s.deep < 0.01, db + ' vs ' + s.deep); });
});

test('the rules: one lobe gives figures; flat, rival, lesser-lobe, steep, powerless and unreadable cuts give none', () => {
  const R = readout(), st = r => R.steerOf(r).state;
  assert.equal(st(made(lobe(0, 0.001))), 'figures');
  assert.equal(st(made(d => 0.45 * Math.cos(d * Math.PI / 180))), 'flat', 'varies 0.9 dB');
  assert.equal(st(made(d => 0.55 * Math.cos(d * Math.PI / 180))), 'figures', 'varies 1.1 dB');
  // two lobes 180° apart: equal or 0.4 dB apart, no heading; 0.6 dB apart, a heading
  const two = k => d => Math.max(lobe(0, 1e-4)(d), lobe(180, 1e-4)(d) - k);
  assert.equal(st(made(two(0))), 'rival'); assert.equal(st(made(two(0.4))), 'rival'); assert.equal(st(made(two(0.6))), 'figures');
  // two equal maxima 20° apart are one lobe, toward the one the search found
  assert.equal(st(made(d => Math.max(lobe(10, 1e-3)(d), lobe(350, 1e-3)(d)), { az: 10, gain: lobe(10, 1e-3)(10) })), 'figures');
  // a sample 0.02 dB above the maximum found: the search took a lesser lobe
  assert.equal(st(made(lobe(0, 1e-3), { gain: lobe(0, 1e-3)(0) - 0.02 })), 'off-max');
  assert.equal(st(made(lobe(0, 1e-3), { gain: lobe(0, 1e-3)(0) - 0.005 })), 'figures');
  assert.equal(st(made(lobe(0, 1e-3), { el: 80 })), 'figures'); assert.equal(st(made(lobe(0, 1e-3), { el: 80.25 })), 'steep'); assert.equal(st(made(lobe(0, 1e-3), { el: -81 })), 'steep');
  for (const Pin of [0, -1e-6, NaN, undefined]) assert.equal(st(made(lobe(0, 1e-3), { Pin })), 'no-power');
  assert.equal(st(made(() => -300, { gain: -300, fb: 0 })), 'no-field');
  const bad = made(lobe(0, 1e-3)); bad.cutAz[17][1] = NaN;
  for (const r of [null, {}, made(lobe(0, 1e-3), { cutAz: made(lobe(0, 1e-3)).cutAz.slice(1) }), made(lobe(0, 1e-3), { el: NaN }), made(lobe(0, 1e-3), { fb: Infinity }), bad]) assert.equal(st(r), 'unreadable');
  const shifted = made(lobe(0, 1e-3)); shifted.cutAz = shifted.cutAz.map(([d, ...x]) => [d + 1, ...x]);
  assert.equal(st(shifted), 'unreadable');
  // Calculate samples 0° to 360° inclusive: a cut of another length is not read
  assert.equal(st(made(lobe(0, 1e-3), { cutAz: made(lobe(0, 1e-3)).cutAz.slice(0, 360) })), 'unreadable');
});

test('nulls: ties 30° or more apart and within 0.5 dB are named, close dips are one, 40 dB is the floor', () => {
  const R = readout(), base = lobe(0, 0.1);
  // a broad lobe toward 0° with single-sample notches { azimuth: dB } on it
  const notched = n => R.steerOf(made(d => (n[d] !== undefined ? n[d] : base(d))));
  assert.deepEqual(Array.from(notched({ 150: -30, 210: -30.4 }).nulls), [150, 210]);
  assert.deepEqual(Array.from(notched({ 150: -30, 210: -30.6 }).nulls), [210]);
  // equal dips 20° apart are one null, the first in azimuth, whichever way the rounding goes
  for (const e of [0, 1e-12, -1e-12]) assert.deepEqual(Array.from(notched({ 170: -30, 190: -30 - e }).nulls), [170]);
  // three equal nulls: several directions
  assert.equal(notched({ 120: -30, 180: -30, 240: -30 }).nulls, null);
  assert.match(R.steerText(notched({ 120: -30, 180: -30, 240: -30 })), /deepest null 30\.0 dB below the strongest in several directions\.$/);
  // the floor: 40.0 dB is shown, deeper reads "more than 40 dB", and two nulls deeper than that are both named
  assert.match(R.steerText(notched({ 180: -40 })), /deepest null 40\.0 dB below the strongest toward 180°\.$/);
  assert.match(R.steerText(notched({ 180: -40.2 })), /deepest null more than 40 dB below the strongest toward 180°\.$/);
  assert.deepEqual(Array.from(notched({ 150: -45, 210: -60 }).nulls), [150, 210]);
  // azimuths in the model frame, 0 to 360: a heading at 359.75° faces 179.75°
  const s = R.steerOf(made(lobe(359.75, 0.1), { az: 359.75, gain: 0, fb: -lobe(359.75, 0.1)(179.75) }));
  assert.match(R.steerText(s), /strongest toward 359\.8° azimuth, front-to-back 10\.0 dB against 179\.8°/);
});

test('several sources only; the line keeps to the voltages calculated and says when the model changed', () => {
  // in the results: after the sources table, before the impedances between the sources
  assert.ok(html.includes("'</tbody></table></div>' +\n      (many ? steerHtml(r) : '') + (many && r.zmat ? zmatHtml(r, ref, esc) : '')"));
  const r = calc(square, 7.1), fresh = readout(false).steerHtml(r), stale = readout(true).steerHtml(r), R = readout();
  assert.match(fresh, /strongest toward 45\.0° azimuth/); assert.match(fresh, /wanted currents below count once Use these voltages has calculated them/);
  assert.ok(stale.includes(R.STEER_STALE) && !/strongest toward/.test(stale));
  const tl = calc({ ...square, tls: [{ p1: 'w1c', p2: 'w4c', z0: 50, vf: 0.66, len: 10 }] }, 7.1);
  assert.ok(tl.zmat.note && !/wanted currents/.test(R.steerHtml(tl)));
  // the verticals stand on real ground: currents over the perfect mirror, so the figures are approximate like the gain
  assert.equal(r.approx, true); assert.match(fresh, /Approximate, like the gain: the currents come from the perfect mirror \(see the warning above\)\./);
  const pg = calc({ ...square, ground: { ...square.ground, type: 1 } }, 7.1);
  assert.equal(pg.approx, false); assert.doesNotMatch(R.steerHtml(pg), /Approximate/);
  // an edit marks the line at once, before any new calculation; the edits section stands on its own, as the sweep
  // tests evaluate it, with any element there or not
  const nodes = { '#steerOut': { textContent: 'figures' } }, $ = id => nodes[id] ||= { contains: () => false };
  const ctx = { $, S: {}, document: {}, invalidateSweep() {}, validateCells() {}, setStatus() {}, drawView() {}, staleBands() {}, renderBands() {}, renderVars() {} };
  vm.runInNewContext(section('let calcTimer', "document.addEventListener('input'") + '\nchanged();', ctx);
  assert.equal(nodes['#steerOut'].textContent, R.STEER_STALE); assert.equal(ctx.S.dirty, true);
  // so does dragging a wire end in the 3D editor, where live calculations leave the results below untouched
  nodes['#steerOut'].textContent = 'figures';
  const drag = { $: id => nodes[id], S: { model: {} }, STEER_STALE: R.STEER_STALE, PLANES: { xy: { k: 'z' } }, ED: { plane: 'xy', drag: { kind: 'end', orig: [0, 0, 0], group: [[0, 1]], snap: '{"w":[{}]}' } },
    hitEnd: () => ({ p: [1, 0, 0] }), same: () => true, setEnd() {}, drawView() {}, staleBands() {} };
  vm.runInNewContext(section('function dragMove(', 'function dragEnd(') + '\ndragMove(0, 0);', drag);
  assert.equal(nodes['#steerOut'].textContent, R.STEER_STALE); assert.equal(drag.S.dirty, true);
  // Calculate itself sends nothing new: the worker has no part in the line
  assert.ok(!/steer/i.test(html.match(/const WORKER_SRC = `([\s\S]*?)`;/)[1]));
});
