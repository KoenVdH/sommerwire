/* Multiport qualification: the fixtures, states, refusal cases, label tables and gates (README.md beside this file).
 * Validation only: nothing here is loaded by the app. The fixtures are those of the fork's harness (Guru-RF/sommerwire
 * PR #102, 211aa56), carried over unchanged where they still apply; every expected code, label and refusal below was
 * re-derived on this repository's engine.js and index.html, and the changes are listed in README.md. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', '..');
const EXPECTED_VERSION = 'sw-multiport-upstream/1';

/* ---------- gates: the fork's port-level gates, values unchanged ---------- */
const GATES = Object.freeze({
  absI: 1e-12, absW: 1e-12,              // A, W
  relDrive: 1e-10, relLoad: 1e-9,        // relative to the reference peak (G2, G3)
  zExtra: 1e-12,                         // G4: 2 (abs + rel peak) / |I| + zExtra
  closedForm: 1e-12,                     // A1, A2
  reversal: 1e-9, image: 1e-9,           // A3, A5
  highR9: 1e-4, highRRatio: 1e-2,        // A6
  shortDipole: { rTol: 0.10, xOverR: 100 },   // A4 (the gain part needs a pattern: not here)
  floors: { absI: 1e-12, relI: 1e-10, absV: 1e-12, relV: 1e-10 }, workRel: 1e-9
});
const FROZEN_CAPS = Object.freeze({ ports: 6, wires: 16, states: 64, segPerWire: 400, autoSegBound: 6400, leaves: 20000, unknowns: 800 });
const FROZEN_LIMITS = Object.freeze({ cond: 1e10, passivity: 1e-10, reciprocityFlag: 1e-8, workRel: 1e-9, pointTol: 1e-9, dirTol: 1e-12, loadRel: 1e-10 });

/* ---------- models: exactly the shape of the page's numericModel() ---------- */
const SEG = { dm1: 400, dm2: 40, sc: 2, ec: 1 };
const GROUND = { free: { type: 0, height: 0, eps: 13, sigma: 0.005, nf: 'sommerfeld' }, pec: { type: 1, height: 0, eps: 13, sigma: 0.005, nf: 'sommerfeld' } };
const REAL = Object.freeze({ type: 2, height: 0, eps: 13, sigma: 0.005, nf: 'sommerfeld' });
const wire = (a, b, seg, r = 0.001) => ({ x1: a[0], y1: a[1], z1: a[2], x2: b[0], y2: b[1], z2: b[2], r, seg });
const model = (name, f, wires, medium = 'free', loads = []) =>
  ({ name, freq: f, wires, sources: [], loads, tls: [], boom: null, ins: null, seg: Object.assign({}, SEG), ground: Object.assign({}, GROUND[medium]), material: 0, z0: 50 });
const port = (id, at, point, dir = [1, 0, 0]) => ({ id, at, point, dir });
const copy = o => JSON.parse(JSON.stringify(o));

/* ---------- terms and states ---------- */
const drv = (mag, phase) => ({ kind: 'drive', mag, phase });
const SHORT = Object.freeze({ kind: 'short' }), OPEN = Object.freeze({ kind: 'open' });
const load = (R, X) => ({ kind: 'load', R, X });
const st = (id, terms) => ({ id, terms });
// a state whose named port voltage cancels that port's current (NZU) or leaves a part of it (NZN), resolved from the
// reference's own unit solves: proc.cancel is the port index, proc.base the other terms
const nz = (id, cancel, base, keep) => ({ id, proc: { cancel, base, keep } });
// the gate class of a state's terms: any open → 'open' (no stock representation); else any load → 'load' (G3); else every
// voltage zero → 'zero' (G7); exactly one drive 1∠0 and the rest zero → 'unit' (G1); otherwise 'drive' (G2)
function classOf(terms) {
  if (terms.some(t => t.kind === 'open')) return 'open';
  if (terms.some(t => t.kind === 'load')) return 'load';
  const v = terms.map(t => (t.kind === 'drive' ? phasor(t) : [0, 0]));
  if (v.every(z => z[0] === 0 && z[1] === 0)) return 'zero';
  const live = terms.filter((t, k) => !(v[k][0] === 0 && v[k][1] === 0));
  if (live.length === 1 && live[0].kind === 'drive' && live[0].mag === 1 && live[0].phase === 0) return 'unit';
  return 'drive';
}
// the complex phasor of a drive term, exactly as engine.js solve() forms a source
function phasor(t) { const ph = (+t.phase || 0) * Math.PI / 180, m = t.mag; return [m * Math.cos(ph), m * Math.sin(ph)]; }
function resolveNZ(def, Y) {
  const c = def.proc.cancel, terms = def.proc.base.slice();
  let sr = 0, si = 0;
  terms.forEach((t, q) => { if (q === c) return; const [vr, vi] = phasor(t), [yr, yi] = Y[c][q]; sr += yr * vr - yi * vi; si += yr * vi + yi * vr; });
  const [ar, ai] = Y[c][c], d = ar * ar + ai * ai;
  const qr = -(sr * ar + si * ai) / d * def.proc.keep, qi = -(si * ar - sr * ai) / d * def.proc.keep;
  terms[c] = drv(Math.hypot(qr, qi), Math.atan2(qi, qr) * 180 / Math.PI);
  return { id: def.id, terms };
}

/* ================= S1: free space and perfect ground, one to three wire-centre ports ================= */
function f1(mesh, n, f) {
  return { id: 'F1-' + mesh + '-' + f, group: 'F1', kind: 'primary', medium: 'free', mesh, f,
    model: model('F1-' + mesh + '-' + f, f, [wire([-5, 0, 0], [5, 0, 0], n)]),
    ports: [port('P1', 'w1c', [0, 0, 0])],
    states: [st('U1', [drv(1, 0)]), st('D', [drv(0.8, 35)]), st('NEG', [drv(-0.8, 35)]), st('ZERO', [drv(0, 0)])],
    checks: { neg: ['D', 'NEG'] } };
}
function f1p(mesh, n, f) {
  return { id: 'F1P-' + mesh + '-' + f, group: 'F1P', kind: 'primary', medium: 'pec', mesh, f,
    model: model('F1P-' + mesh + '-' + f, f, [wire([-5, 0, 5], [5, 0, 5], n)], 'pec'),
    ports: [port('P1', 'w1c', [0, 0, 5])],
    states: [st('U1', [drv(1, 0)]), st('D', [drv(0.8, 35)]), st('NEG', [drv(-0.8, 35)]), st('ZERO', [drv(0, 0)])],
    checks: { neg: ['D', 'NEG'] } };
}
function img(mesh, n, f) {   // A5: the free-space dipole and its antiphase image wire
  return { id: 'IMG-' + mesh + '-' + f, group: 'IMG', kind: 'control', medium: 'free', mesh, f,
    model: model('IMG-' + mesh + '-' + f, f, [wire([-5, 0, 5], [5, 0, 5], n), wire([-5, 0, -5], [5, 0, -5], n)]),
    ports: [port('P1', 'w1c', [0, 0, 5]), port('P2', 'w2c', [0, 0, -5])],
    states: [st('IMG', [drv(1, 0), drv(-1, 0)])], checks: {} };
}
const F2_STATES = () => [
  st('U1', [drv(1, 0), SHORT]), st('U2', [SHORT, drv(1, 0)]),
  st('D1', [drv(1, 0), drv(0.7, -110)]), st('D2', [drv(0.5, 30), drv(1.3, -160)]), st('NEG', [drv(-1, 0), drv(-0.7, -110)]),
  st('ZERO', [drv(0, 0), drv(0, 0)]), st('ZEROS', [SHORT, SHORT]),
  st('OPEN', [drv(1, 0), OPEN]), st('OPEN2', [OPEN, drv(0.6, 45)]), st('SHORT', [drv(1, 0), SHORT]),
  st('LOAD', [drv(1, 0), load(50, 50)]), st('LOADB', [load(25, -80), drv(0.6, 45)]), st('LOAD0', [drv(1, 0), load(0, 0)]),
  st('HIGHR6', [drv(1, 0), load(1e6, 0)]), st('HIGHR9', [drv(1, 0), load(1e9, 0)]),
  nz('NZU', 1, [drv(1, 0), null], 1), nz('NZN', 1, [drv(1, 0), null], 1 - 1e-6)
];
const F2_CHECKS = { neg: ['D1', 'NEG'], load0: ['LOAD0', 'SHORT'], open: { state: 'OPEN', r6: 'HIGHR6', r9: 'HIGHR9' },
  closedForm: { load: 'LOAD', open: 'OPEN' }, perm: [1, 0], reversal: { wire: 1, state: 'D1' }, nz: { undefined: 'NZU', near: 'NZN', port: 1 } };
function f2(mesh, n, f, kind = 'primary', states, checks, idSuffix = '') {
  return { id: 'F2-' + mesh + '-' + f + idSuffix, group: 'F2', kind, medium: 'free', mesh, f,
    model: model('F2-' + mesh + '-' + f, f, [wire([-5, 0, 0], [5, 0, 0], n), wire([-5, 1, 0], [5, 1, 0], n)]),
    ports: [port('P1', 'w1c', [0, 0, 0]), port('P2', 'w2c', [0, 1, 0])],
    states: states || F2_STATES(), checks: checks || F2_CHECKS };
}
const F3_STATES = () => [
  st('U1', [drv(1, 0), SHORT, SHORT]), st('U2', [SHORT, drv(1, 0), SHORT]), st('U3', [SHORT, SHORT, drv(1, 0)]),
  st('D1', [drv(1, 0), drv(0.6, 75), drv(0.35, -140)]), st('D2', [drv(0.8, -20), drv(1.1, 95), drv(0.45, 180)]),
  st('NEG', [drv(-1, 0), drv(-0.6, 75), drv(-0.35, -140)]), st('ZERO', [drv(0, 0), drv(0, 0), drv(0, 0)]),
  st('OPEN', [drv(1, 0), drv(0.6, 75), OPEN]), st('SHORT', [drv(1, 0), SHORT, drv(0.35, -140)]),
  st('LOAD', [drv(1, 0), load(50, 50), load(25, -80)]), st('MIXED', [drv(1, 0), OPEN, load(25, -80)]),
  st('SHORTL', [drv(1, 0), SHORT, load(25, -80)]), st('LOAD0', [drv(1, 0), load(0, 0), load(25, -80)]),
  st('HIGHR6', [drv(1, 0), drv(0.6, 75), load(1e6, 0)]), st('HIGHR9', [drv(1, 0), drv(0.6, 75), load(1e9, 0)]),
  nz('NZU', 2, [drv(1, 0), drv(0.6, 75), null], 1), nz('NZN', 2, [drv(1, 0), drv(0.6, 75), null], 1 - 1e-6)
];
const F3_CHECKS = { neg: ['D1', 'NEG'], load0: ['LOAD0', 'SHORTL'], open: { state: 'OPEN', r6: 'HIGHR6', r9: 'HIGHR9' },
  perm: [2, 0, 1], reversal: { wire: 2, state: 'D1' }, nz: { undefined: 'NZU', near: 'NZN', port: 2 } };
function f3(mesh, segs, f, kind = 'primary', z = [0, 0, 0.5], medium = 'free', states, checks, idSuffix = '') {
  return { id: 'F3' + (medium === 'pec' ? 'P' : '') + '-' + mesh + '-' + f + idSuffix, group: medium === 'pec' ? 'F3P' : 'F3', kind, medium, mesh, f,
    model: model('F3-' + mesh + '-' + f, f, [wire([-4.5, 0, z[0]], [4.5, 0, z[0]], segs[0]), wire([-5, 1.5, z[1]], [5, 1.5, z[1]], segs[1]),
      wire([-4.75, 4.25, z[2]], [6.25, 4.25, z[2]], segs[2])], medium),
    ports: [port('P1', 'w1c', [0, 0, z[0]]), port('P2', 'w2c', [0, 1.5, z[1]]), port('P3', 'w3c', [0.75, 4.25, z[2]])],
    states: states || F3_STATES(), checks: checks || F3_CHECKS };
}
const S1_PRIMARY = [
  f1('A', 20, 14.175), f1('B', 40, 14.175), f1('A', 20, 10.1), f1('B', 40, 10.1),
  f1p('A', 20, 14.175), f1p('B', 40, 14.175),
  f2('A', 20, 14.175), f2('B', 40, 14.175), f2('A', 20, 10.1), f2('B', 40, 10.1),
  f3('A', [18, 20, 22], 14.175), f3('B', [36, 40, 44], 14.175), f3('A', [18, 20, 22], 18.1), f3('B', [36, 40, 44], 18.1)
];
const S1_CONTROLS = [img('A', 20, 14.175), img('B', 40, 14.175)];
const S1_HOLDOUT = [
  f3('B', [36, 40, 44], 18.1, 'holdout', [6, 6, 6.5], 'pec', [
    st('U1', [drv(1, 0), SHORT, SHORT]), st('U2', [SHORT, drv(1, 0), SHORT]), st('U3', [SHORT, SHORT, drv(1, 0)]),
    st('HD', [drv(0.9, 50), drv(0.4, -95), drv(1.2, 160)]), st('HM', [drv(1, 0), load(35, 20), SHORT]), st('HO', [drv(0.7, -30), OPEN, drv(0.9, 110)])], {}, '-H1'),
  f2('C', 80, 10.1, 'holdout', [st('U1', [drv(1, 0), SHORT]), st('U2', [SHORT, drv(1, 0)]), st('HD', [drv(0.75, -45), drv(1, 120)]),
    st('HL', [drv(1, 0), load(50, 50)]), st('HO', [drv(1, 0), OPEN])], {}, '-H2'),
  f3('A', [18, 20, 22], 14.175, 'holdout', [0, 0, 0.5], 'free', [st('HD', [drv(0.25, 10), drv(1, -170), drv(0.8, 55)])], {}, '-H3')
];
// A4: the short dipole
const SHORT_DIPOLE = { id: 'A4-short-dipole', group: 'A4', kind: 'control', medium: 'free', mesh: 'A4', f: 14.175,
  model: model('A4-short-dipole', 14.175, [wire([-0.5, 0, 0], [0.5, 0, 0], 20)]), ports: [port('P1', 'w1c', [0, 0, 0])], states: [st('U1', [drv(1, 0)])], checks: {} };
// RCW: the recorded close-wire defect (validation/close-wire-passivity.md) and two accepted neighbours
const closeWires = (id, d, segs) => ({ id, group: 'RCW', kind: 'regression', medium: 'free', mesh: segs.join('/'), f: 14.175,
  model: model(id, 14.175, [wire([-5, 0, 0], [5, 0, 0], segs[0]), wire([-5, d, 0], [5, d, 0], segs[1])]),
  ports: [port('P1', 'w1c', [0, 0, 0]), port('P2', 'w2c', [0, d, 0])], states: [st('D1', [drv(1, 0), drv(0.7, -110)])], checks: {} });
const RCW = { bad: closeWires('RCW-BAD', 0.05, [20, 80]), ok: closeWires('RCW-OK', 0.05, [80, 80]), oneMetre: closeWires('RCW-1M', 1, [20, 80]) };

/* ================= S2: ground-contact ports, four and five ports, one fixed load ================= */
// class 1: two quarter-wave monopoles on perfect ground, ports at their ground contacts (w1b, w2b): w1 at the origin
// (r 1 mm), w2 at (3, 4) (r 2 mm), both 5 m. Mesh A: 10 segments, B: 20, C: 40.
const MONO_BASE = [[0, 0], [3, 4]], MONO_R = [0.001, 0.002], MONO_H = 5;
const monoWire = (k, n, up = true) => { const [x, y] = MONO_BASE[k]; return up ? wire([x, y, 0], [x, y, MONO_H], n, MONO_R[k]) : wire([x, y, MONO_H], [x, y, 0], n, MONO_R[k]); };
const monoPort = (k, up = true) => port('P' + (k + 1), 'w' + (k + 1) + (up ? 'b' : 'e'), [MONO_BASE[k][0], MONO_BASE[k][1], 0], [0, 0, up ? 1 : -1]);
const M2_CHECKS = { neg: ['D1', 'NEG'], load0: ['LOAD0', 'SHORT'], open: { state: 'OPEN', r6: 'HIGHR6', r9: 'HIGHR9' },
  closedForm: { load: 'LOAD', open: 'OPEN' }, perm: [1, 0], nz: { undefined: 'NZU', near: 'NZN', port: 1 } };
const M2_S2 = { attach: true, sign: ['U1', 'U2'], orient: { wire: 0, state: 'D1' }, image: ['U1', 'U2', 'D1'] };
function m2(mesh, n, f, kind = 'primary', states, checks, idSuffix = '', s2) {
  const id = 'M2-' + mesh + '-' + f + idSuffix;
  return { id, group: 'M2', s2class: 1, kind, medium: 'pec', mesh, f,
    model: model(id, f, [monoWire(0, n), monoWire(1, n)], 'pec'),
    ports: [monoPort(0), monoPort(1)], states: states || F2_STATES(), checks: checks || M2_CHECKS, s2: s2 || M2_S2, segs: n };
}
const M1 = { id: 'M1-A-15', group: 'M1', s2class: 1, kind: 'primary', medium: 'pec', mesh: 'A', f: 15,
  model: model('M1-A-15', 15, [monoWire(0, 10)], 'pec'), ports: [monoPort(0)],
  states: [st('U1', [drv(1, 0)]), st('D', [drv(0.8, 35)]), st('NEG', [drv(-0.8, 35)]), st('ZERO', [drv(0, 0)])],
  checks: { neg: ['D', 'NEG'] }, s2: { attach: true, sign: ['U1'] }, segs: 10 };
// the image control: each monopole and its mirror image as one free-space dipole (2 × 5 m, 2n segments), fed at the
// centre with twice the monopole's voltage: the same port current
function m2img(mesh, n, f) {
  const id = 'M2IMG-' + mesh + '-' + f;
  const dip = k => { const [x, y] = MONO_BASE[k]; return wire([x, y, -MONO_H], [x, y, MONO_H], 2 * n, MONO_R[k]); };
  return { id, group: 'M2IMG', s2class: 1, kind: 'control', medium: 'free', mesh, f,
    model: model(id, f, [dip(0), dip(1)]),
    ports: [port('P1', 'w1c', [0, 0, 0], [0, 0, 1]), port('P2', 'w2c', [3, 4, 0], [0, 0, 1])],
    states: [st('U1', [drv(2, 0), SHORT]), st('U2', [SHORT, drv(2, 0)]), st('D1', [drv(2, 0), drv(1.4, -110)])],
    checks: {}, segs: 2 * n };
}
// class 2: the asymmetric five-port free-space array (five wires, three directions, one wire reversed)
const P5_SEGS = { A: [16, 20, 18, 16, 14], B: [32, 40, 36, 32, 28], C: [64, 80, 72, 64, 56] };
const p5Wires = s => [wire([-4, 0, 0], [4, 0, 0], s[0]), wire([-5, 2.5, 0.5], [5, 2.5, 0.5], s[1]), wire([4.5, 5.5, -0.25], [-4.5, 5.5, -0.25], s[2], 0.0015),
  wire([-3, 8.5, -2], [3, 8.5, 6], s[3]), wire([6.5, 4, -3.5], [6.5, 4, 3.5], s[4])];
const P5_PORTS = () => [port('P1', 'w1c', [0, 0, 0]), port('P2', 'w2c', [0, 2.5, 0.5]), port('P3', 'w3c', [0, 5.5, -0.25], [-1, 0, 0]),
  port('P4', 'w4c', [0, 8.5, 2], [0.6, 0, 0.8]), port('P5', 'w5c', [6.5, 4, 0], [0, 0, 1])];
const D1_5 = [drv(1, 0), drv(0.7, -110), drv(0.45, 65), drv(0.9, 150), drv(0.3, -35)];
const P5_STATES = () => [
  ...[0, 1, 2, 3, 4].map(j => st('U' + (j + 1), [0, 1, 2, 3, 4].map(k => (k === j ? drv(1, 0) : SHORT)))),
  st('D1', D1_5.slice()), st('D2', [drv(0.5, 30), drv(1.2, -160), drv(0.8, 10), drv(0.25, 95), drv(1.1, -75)]),
  st('D3', [drv(0.9, -50), SHORT, drv(0.6, 120), SHORT, drv(1, 0)]),
  st('NEG', [drv(-1, 0), drv(-0.7, -110), drv(-0.45, 65), drv(-0.9, 150), drv(-0.3, -35)]),
  st('ZERO', [0, 1, 2, 3, 4].map(() => drv(0, 0))), st('ZEROS', [SHORT, SHORT, SHORT, SHORT, SHORT]),
  st('SHORT', [drv(1, 0), SHORT, drv(0.45, 65), SHORT, SHORT]),
  st('LOAD', [drv(1, 0), load(50, 50), drv(0.45, 65), load(25, -80), load(75, 0)]),
  st('LOADB', [load(35, 20), drv(0.6, 45), load(100, -30), drv(0.8, -120), SHORT]),
  st('LOAD0', [drv(1, 0), load(0, 0), drv(0.45, 65), SHORT, SHORT]),
  st('OPEN', [drv(1, 0), drv(0.7, -110), OPEN, drv(0.9, 150), drv(0.3, -35)]),
  st('MIXED', [drv(1, 0), OPEN, load(25, -80), SHORT, drv(0.3, -35)]),
  st('HIGHR6', [drv(1, 0), drv(0.7, -110), load(1e6, 0), drv(0.9, 150), drv(0.3, -35)]),
  st('HIGHR9', [drv(1, 0), drv(0.7, -110), load(1e9, 0), drv(0.9, 150), drv(0.3, -35)]),
  nz('NZU', 3, [drv(1, 0), drv(0.7, -110), drv(0.45, 65), null, drv(0.3, -35)], 1),
  nz('NZN', 3, [drv(1, 0), drv(0.7, -110), drv(0.45, 65), null, drv(0.3, -35)], 1 - 1e-6)
];
const P5_CHECKS = { neg: ['D1', 'NEG'], load0: ['LOAD0', 'SHORT'], open: { state: 'OPEN', r6: 'HIGHR6', r9: 'HIGHR9' },
  perm: [3, 0, 4, 2, 1], reversal: { wire: 1, state: 'D1' }, nz: { undefined: 'NZU', near: 'NZN', port: 3 } };
function p5(mesh, f, kind = 'primary', states, checks, idSuffix = '') {
  const id = 'P5-' + mesh + '-' + f + idSuffix;
  return { id, group: 'P5', s2class: 2, kind, medium: 'free', mesh, f, model: model(id, f, p5Wires(P5_SEGS[mesh])),
    ports: P5_PORTS(), states: states || P5_STATES(), checks: checks || P5_CHECKS, s2: {} };
}
// the four-port control: the same five wires, w5 without a port (a continuous wire is a shorted gap: E8)
const P4_STATES = () => [
  ...[0, 1, 2, 3].map(j => st('U' + (j + 1), [0, 1, 2, 3].map(k => (k === j ? drv(1, 0) : SHORT)))),
  st('D1', D1_5.slice(0, 4)), st('SHORTX', [drv(1, 0), SHORT, drv(0.45, 65), SHORT]),
  st('LOAD', [drv(1, 0), load(50, 50), drv(0.45, 65), load(25, -80)]), st('ZERO', [0, 1, 2, 3].map(() => drv(0, 0)))
];
function p4(mesh, f) {
  const id = 'P4-' + mesh + '-' + f;
  return { id, group: 'P4', s2class: 2, kind: 'control', medium: 'free', mesh, f, model: model(id, f, p5Wires(P5_SEGS[mesh])),
    ports: P5_PORTS().slice(0, 4), states: P4_STATES(), checks: { perm: [2, 3, 0, 1] }, s2: { e8: ['U1', 'U2', 'U3', 'U4', 'D1', 'SHORTX', 'LOAD', 'ZERO'] } };
}
// class 3: F3 plus a passive wire w4 with a fixed 30 − j40 Ω load at its centre (0.5, −2.25, 0.25)
const W4_SEGS = { A: 16, B: 32, C: 64 }, F3_SEGS = { A: [18, 20, 22], B: [36, 40, 44], C: [72, 80, 88] };
const W4 = n => wire([-3.5, -2.25, 0.25], [4.5, -2.25, 0.25], n);
const W4_CENTRE = [0.5, -2.25, 0.25];
const fixedLoad = (R, X, pos = 'w4c') => ({ pos, type: 1, L: 0, C: 0, Q: 0, Qc: 0, Cp: 0, R, X });
const F3_WIRES = s => [wire([-4.5, 0, 0], [4.5, 0, 0], s[0]), wire([-5, 1.5, 0], [5, 1.5, 0], s[1]), wire([-4.75, 4.25, 0.5], [6.25, 4.25, 0.5], s[2])];
const F3_PORTS = () => [port('P1', 'w1c', [0, 0, 0]), port('P2', 'w2c', [0, 1.5, 0]), port('P3', 'w3c', [0.75, 4.25, 0.5])];
const F3L_S2 = { stamp: true, revLoaded: { wire: 3, state: 'D1' } };
// variant 'L': the fixed load (R, X); 'U': no load (unloaded control); 'P4': w4c as a fourth port, no fixed load
function f3x(variant, mesh, f, kind = 'primary', states, checks, idSuffix = '', RX = [30, -40], s2) {
  const tag = variant === 'L' ? (RX[0] === 0 && RX[1] === 0 ? 'F3L0' : 'F3L') : variant === 'U' ? 'F3U' : 'F3P4';
  const id = tag + '-' + mesh + '-' + f + idSuffix;
  const loads = variant === 'L' ? [fixedLoad(RX[0], RX[1])] : [];
  const ports = F3_PORTS().concat(variant === 'P4' ? [port('P4', 'w4c', W4_CENTRE)] : []);
  return { id, group: tag, s2class: 3, kind, medium: 'free', mesh, f, model: model(id, f, F3_WIRES(F3_SEGS[mesh]).concat([W4(W4_SEGS[mesh])]), 'free', loads),
    ports, states: states || F3_STATES(), checks: checks || (variant === 'L' ? F3_CHECKS : {}), s2: s2 || (variant === 'L' ? F3L_S2 : {}), fixedRX: variant === 'L' ? RX : null };
}
const CTRL_STATES = () => F3_STATES().filter(s => ['U1', 'D1', 'LOAD', 'SHORTL', 'ZERO'].includes(s.id));
const P4SUB = (states, RX) => states.map(s => st(s.id, s.terms.concat([load(RX[0], RX[1])])));
const S2_PRIMARY = [
  m2('A', 10, 14.175), m2('B', 20, 14.175), m2('A', 10, 15), m2('B', 20, 15), M1,
  p5('A', 14.175), p5('B', 14.175), p5('A', 10.1), p5('B', 10.1),
  f3x('L', 'A', 14.175), f3x('L', 'B', 14.175), f3x('L', 'A', 18.1), f3x('L', 'B', 18.1)
];
const S2_CONTROLS = [m2img('A', 10, 14.175), m2img('B', 20, 14.175), m2img('A', 10, 15), m2img('B', 20, 15), p4('A', 14.175), p4('B', 10.1)];
// class 3 controls with unchanged geometry, for every primary F3L fixture: unloaded, a 0 Ω fixed load, the port substitution
const F3_CONTROLS = S2_PRIMARY.filter(fx => fx.group === 'F3L').map(fx => ({
  of: fx.id,
  unloaded: f3x('U', fx.mesh, fx.f, 'control', CTRL_STATES(), {}),
  zero: f3x('L', fx.mesh, fx.f, 'control', CTRL_STATES(), {}, '', [0, 0], {}),
  portSub: f3x('P4', fx.mesh, fx.f, 'control', P4SUB(CTRL_STATES().filter(s => s.id !== 'ZERO'), fx.fixedRX), {})
}));
const S2_HOLDOUT = [
  m2('C', 40, 14.6, 'holdout', [st('U1', [drv(1, 0), SHORT]), st('U2', [SHORT, drv(1, 0)]), st('HD', [drv(0.85, 25), drv(1.1, -140)]),
    st('HL', [drv(1, 0), load(36, -12)]), st('HO', [drv(0.6, -60), OPEN])], {}, '-H1', { attach: true, sign: ['U1', 'U2'] }),
  m2('A', 10, 15, 'holdout', [st('U1', [drv(1, 0), SHORT]), st('U2', [SHORT, drv(1, 0)]), st('HD', [drv(0.4, 170), drv(0.95, 15)]),
    st('HS', [SHORT, drv(0.7, -95)]), st('HL', [load(18, 44), drv(1.25, 60)])], {}, '-H2', { attach: true }),
  p5('C', 14.175, 'holdout', [...[0, 1, 2, 3, 4].map(j => st('U' + (j + 1), [0, 1, 2, 3, 4].map(k => (k === j ? drv(1, 0) : SHORT)))),
    st('HD', [drv(0.35, -15), drv(0.95, 40), drv(1.15, -130), drv(0.55, 175), drv(0.8, 70)]),
    st('HL', [load(60, -25), drv(1, 0), SHORT, drv(0.4, -90), load(15, 35)])], {}, '-H1'),
  p5('A', 18.1, 'holdout', [...[0, 1, 2, 3, 4].map(j => st('U' + (j + 1), [0, 1, 2, 3, 4].map(k => (k === j ? drv(1, 0) : SHORT)))),
    st('HD', [drv(1.05, 100), drv(0.2, -20), drv(0.65, -150), drv(1, 45), drv(0.5, 0)]),
    st('HM', [drv(1, 0), load(80, 40), SHORT, OPEN, drv(0.6, -100)]), st('HZ', [0, 1, 2, 3, 4].map(() => drv(0, 0)))], {}, '-H2'),
  f3x('L', 'C', 14.175, 'holdout', [st('U1', [drv(1, 0), SHORT, SHORT]), st('U2', [SHORT, drv(1, 0), SHORT]), st('U3', [SHORT, SHORT, drv(1, 0)]),
    st('HD', [drv(0.7, 140), drv(1, -30), drv(0.55, 80)]), st('HL', [drv(1, 0), load(40, 30), load(10, -60)])], {}, '-H1', [30, -40], { stamp: true }),
  f3x('L', 'A', 10.1, 'holdout', [st('U1', [drv(1, 0), SHORT, SHORT]), st('U2', [SHORT, drv(1, 0), SHORT]), st('U3', [SHORT, SHORT, drv(1, 0)]),
    st('HD', [drv(0.9, -75), drv(0.3, 45), drv(1.2, 10)]), st('HO', [drv(1, 0), OPEN, drv(0.5, 90)])], {}, '-H2', [30, -40], { stamp: true }),
  f3x('L', 'A', 14.175, 'holdout', [st('U1', [drv(1, 0), SHORT, SHORT]), st('U2', [SHORT, drv(1, 0), SHORT]), st('U3', [SHORT, SHORT, drv(1, 0)]),
    st('HD', [drv(0.6, -20), drv(0.8, 110), drv(1, -150)]), st('HL', [load(20, 20), drv(1, 0), SHORT])], {}, '-H3', [120, 75], { stamp: true })
];
const ENVELOPE_OF = { F1: 'S1', F1P: 'S1', F2: 'S1', F3: 'S1', F3P: 'S1', IMG: 'S1', A4: 'S1', RCW: 'S1',
  M2: 'S2-1', M1: 'S2-1', M2IMG: 'S1', P5: 'S2-2', P4: 'S2-2', F3L: 'S2-3', F3L0: 'S2-3', F3U: 'S1', F3P4: 'S2-2' };

/* ---------- refusal cases: named code and stage ---------- */
const inp = (fx, mutate, nStates) => { const o = { model: copy(fx.model), f: fx.f, ports: copy(fx.ports), states: copy(fx.states.filter(s => s.terms).slice(0, nStates || undefined)), opts: {} }; mutate(o); return o; };
const S1_BASE = () => f1('A', 20, 14.175);
const S1_REFUSALS = [
  ['spec-w0c', 'unresolved', 'admission', o => { o.ports[0].at = 'w0c'; }],
  ['spec-w9c', 'unresolved', 'admission', o => { o.model.wires.push(wire([-5, 3, 0], [5, 3, 0], 20), wire([-5, 6, 0], [5, 6, 0], 20)); o.ports[0].at = 'w9c'; }],
  ['spec-x1c', 'unresolved', 'admission', o => { o.ports[0].at = 'x1c'; }],
  ['spec-w1m', 'unresolved', 'admission', o => { o.ports[0].at = 'w1m'; }],
  ['spec-W1C', 'unresolved', 'admission', o => { o.ports[0].at = 'W1C'; }],
  ['duplicate', 'duplicate', 'admission', o => { o.ports.push(port('P2', 'w1c', [0, 0, 0])); o.states = [st('U', [drv(1, 0), SHORT])]; }],
  ['joint', 'junction', 'mesh', o => { o.model.wires = [wire([-5, 0, 0], [0, 0, 0], 10), wire([0, 0, 0], [5, 0, 0], 10)]; o.ports = [port('P1', 'w1e', [0, 0, 0]), port('P2', 'w2b', [0, 0, 0])]; o.states = [st('U', [drv(1, 0), SHORT])]; }],
  ['free-end', 'free-end', 'mesh', o => { o.ports[0] = port('P1', 'w1b', [-5, 0, 0]); }],
  ['t-junction', 'junction', 'mesh', o => { o.model.wires.push(wire([0, 0, 0], [0, 0, 2], 4)); }],
  ['point', 'port-point', 'mesh', o => { o.ports[0].point = [0.1, 0, 0]; }],
  ['polarity', 'port-polarity', 'mesh', o => { o.ports[0].dir = [-1, 0, 0]; }],
  ['remesh', 'remesh', 'mesh', o => { o.model.wires[0].seg = 21; }],
  ['model-sources', 'model-sources', 'admission', o => { o.model.sources = [{ pos: 'w1c', phase: 0, mag: 1, ratio: 1 }]; }],
  ['line', 'unsupported-network', 'admission', o => { o.model.wires.push(wire([-5, 3, 0], [5, 3, 0], 20)); o.model.tls = [{ p1: 'w1c', p2: 'w2c', z0: 50, vf: 1, len: 3, rev: false, loss: 0, lossF: 0 }]; }],
  ['load-type', 'unsupported-load', 'admission', o => { o.model.loads = [{ pos: 'w1b', type: 2, L: 1, C: 10, Q: 0, Qc: 0, Cp: 0, R: 0, X: 0 }]; }],
  ['load-offwire', 'fixed-load-unresolved', 'mesh', o => { o.model.loads = [{ pos: 'w9c', type: 1, L: 0, C: 0, Q: 0, Qc: 0, Cp: 0, R: 10, X: 0 }]; }],
  ['ground2', 'unqualified-ground', 'admission', o => { o.model.ground = Object.assign({}, REAL); o.model.wires[0].z1 = 5; o.model.wires[0].z2 = 5; o.ports[0].point = [0, 0, 5]; }],
  ['mag-nan', 'non-finite', 'admission', o => { o.states[0].terms[0] = drv(NaN, 0); }],
  ['mag-inf', 'non-finite', 'admission', o => { o.states[0].terms[0] = drv(Infinity, 0); }],
  ['coord-nan', 'non-finite', 'admission', o => { o.model.wires[0].x1 = NaN; }],
  ['negative-R', 'non-passive-termination', 'admission', o => { o.ports.push(port('P2', 'w2c', [0, 1, 0])); o.model.wires.push(wire([-5, 1, 0], [5, 1, 0], 20)); o.states = [st('L', [drv(1, 0), load(-1, 0)])]; }],
  ['kind', 'bad-term', 'admission', o => { o.states[0].terms[0] = { kind: 'match' }; }],
  ['term-count', 'bad-term', 'admission', o => { o.states[0].terms = []; }],
  ['ports-cap', 'budget', 'admission', o => { o.model.wires = Array.from({ length: 7 }, (_, i) => wire([-5, 2 * i, 0], [5, 2 * i, 0], 20)); o.ports = o.model.wires.map((w, i) => port('P' + (i + 1), 'w' + (i + 1) + 'c', [0, 2 * i, 0])); o.states = [st('Z', o.ports.map(() => SHORT))]; }],
  ['states-cap', 'budget', 'admission', o => { o.states = Array.from({ length: 65 }, (_, i) => st('S' + i, [drv(1, 0)])); }],
  ['wires-cap', 'budget', 'admission', o => { o.model.wires = Array.from({ length: 100000 }, (_, i) => wire([i, 0, 0], [i + 0.5, 0, 0], 1)); }],
  ['seg-cap', 'budget', 'admission', o => { o.model.wires[0].seg = 1e9; }],
  ['auto-cap', 'budget', 'admission', o => { o.model.wires[0] = wire([-5e4, 0, 0], [5e4, 0, 0], -1); }],
  ['unknowns-cap', 'budget', 'mesh', o => { o.model.wires = [0, 1, 2].map(i => wire([-5, 2 * i, 0], [5, 2 * i, 0], 300)); }],
  ['zero-length', 'mesh-warning', 'mesh', o => { o.model.wires.push(wire([3, 3, 0], [3, 3, 0], 1)); }],
  ['unknown-option', 'bad-input', 'admission', o => { o.opts = { dirs: [[0, 0]] }; }],
  ['unknown-field', 'unsupported-model', 'admission', o => { o.model.objects = []; }],
  // a second wire lying on w1 from x = 1 to 3 m (its nodes merge with those of w1): the stock factorization fails
  ['overlap', 'singular', 'matrix', o => { o.model.wires.push(wire([1, 0, 0], [3, 0, 0], 4)); }]
].map(([id, code, stage, mutate]) => ({ id, codes: [code], stage, input: () => inp(S1_BASE(), mutate) }));
// the recorded close-wire defect: this repository's solver now warns about it (engine.js buildMesh), so the candidate
// stops at the mesh stage; the fork refused it later, as non-passive
S1_REFUSALS.push({ id: 'close-wire-bad', codes: ['mesh-warning'], stage: 'mesh', input: () => inp(RCW.bad, () => {}) });
const s2Base = cls => (cls === 1 ? S2_PRIMARY.find(fx => fx.id === 'M2-A-15') : cls === 2 ? S2_PRIMARY.find(fx => fx.id === 'P5-A-14.175') : S2_PRIMARY.find(fx => fx.id === 'F3L-A-14.175'));
const S2_REFUSALS = [
  ['mono-free', 'free-end', 'mesh', 1, o => { o.model.ground = Object.assign({}, GROUND.free); }],
  ['mono-real', 'unqualified-ground', 'admission', 1, o => { o.model.ground = Object.assign({}, REAL); }],
  ['mono-lifted', 'free-end', 'mesh', 1, o => { o.model.wires[0].z1 = 0.001; o.ports[0].point = [0, 0, 0.001]; }],
  ['mono-below', 'mesh-warning', 'mesh', 1, o => { o.model.wires[0].z1 = -0.5; o.ports[0].point = [0, 0, -0.5]; }],
  ['mono-radial', 'junction', 'mesh', 1, o => { o.model.wires.push(wire([0, 0, 0], [1, 0, 1], 4)); }],
  ['mono-top', 'free-end', 'mesh', 1, o => { o.ports[0] = port('P1', 'w1e', [0, 0, 5], [0, 0, 1]); }],
  ['mono-polarity', 'port-polarity', 'mesh', 1, o => { o.ports[0].dir = [0, 0, -1]; }],
  ['mono-point', 'port-point', 'mesh', 1, o => { o.ports[0].point = [0, 0, 0.25]; }],
  ['five-polarity', 'port-polarity', 'mesh', 2, o => { o.ports[2].dir = [1, 0, 0]; }],
  ['five-point', 'port-point', 'mesh', 2, o => { o.ports[3].point = [0, 8.5, 2.001]; }],
  ['five-duplicate', 'duplicate', 'admission', 2, o => { o.ports[4] = port('P5', 'w2c', [0, 2.5, 0.5]); }],
  ['five-remesh', 'remesh', 'mesh', 2, o => { o.model.wires[0].seg = 15; }],
  ['seven-ports', 'budget', 'admission', 2, o => { o.model.wires.push(wire([-4, -3, 1], [4, -3, 1], 16), wire([-4, -6, 1], [4, -6, 1], 16)); o.ports.push(port('P6', 'w6c', [0, -3, 1]), port('P7', 'w7c', [0, -6, 1])); o.states = [st('Z', o.ports.map(() => SHORT))]; }],
  ['fixed-negR', 'non-passive-termination', 'admission', 3, o => { o.model.loads[0].R = -30; }],
  ['fixed-nan', 'non-finite', 'admission', 3, o => { o.model.loads[0].X = NaN; }],
  ['fixed-type0', 'unsupported-load', 'admission', 3, o => { o.model.loads[0].type = 0; o.model.loads[0].L = 1; }],
  ['fixed-type3', 'unsupported-load', 'admission', 3, o => { o.model.loads[0].type = 3; o.model.loads[0].zf = [[14, 30, -40], [15, 30, -40]]; }],
  ['fixed-type4', 'unsupported-load', 'admission', 3, o => { o.model.loads[0].type = 4; o.model.loads[0].zf = [[14, 30, -40], [15, 30, -40]]; }],
  ['fixed-line', 'unsupported-network', 'admission', 3, o => { o.model.tls = [{ p1: 'w3c', p2: 'w4c', z0: 50, vf: 0.66, len: 2, rev: false, loss: 0, lossF: 0 }]; }],
  ['fixed-source', 'model-sources', 'admission', 3, o => { o.model.sources = [{ pos: 'w4c', phase: 0, mag: 1, ratio: 1 }]; }],
  ['fixed-free-end', 'fixed-load-unresolved', 'mesh', 3, o => { o.model.loads[0].pos = 'w4b'; }],
  ['fixed-offwire', 'fixed-load-unresolved', 'mesh', 3, o => { o.model.loads[0].pos = 'w9c'; }]
].map(([id, code, stage, cls, mutate]) => ({ id, codes: [code], stage, s2class: cls, input: () => inp(s2Base(cls), mutate, 2) }));

/* ---------- S2 label table: the envelope per case ---------- */
const asInput = fx => ({ model: copy(fx.model), f: fx.f, ports: copy(fx.ports), states: [st('Z', fx.ports.map(() => SHORT))], opts: Object.assign({}, fx.opts || {}) });
const lift = (o, dz, medium) => { o.model.wires.forEach(w => { w.z1 += dz; w.z2 += dz; }); o.ports.forEach(p => { p.point = [p.point[0], p.point[1], p.point[2] + dz]; }); o.model.ground = Object.assign({}, GROUND[medium]); return o; };
const reshape = (fx, mutate) => () => { const o = asInput(fx); mutate(o); o.states = [st('Z', o.ports.map(() => SHORT))]; return o; };
const controlFx = id => { for (const c of F3_CONTROLS) for (const k of ['unloaded', 'zero', 'portSub']) if (c[k].id === id) return c[k]; return null; };
const fxById = id => S1_PRIMARY.concat(S1_CONTROLS, S1_HOLDOUT, S2_PRIMARY, S2_CONTROLS, S2_HOLDOUT).find(fx => fx.id === id) || controlFx(id) || null;
const S2_LABELS = [
  ['M2-A-15', true, 'S2-1', []], ['M2-B-14.175', true, 'S2-1', []], ['M1-A-15', true, 'S2-1', []],
  ['P5-A-14.175', true, 'S2-2', []], ['P5-B-10.1', true, 'S2-2', []], ['P4-A-14.175', true, 'S2-2', []],
  ['F3L-A-14.175', true, 'S2-3', []], ['F3L-B-18.1', true, 'S2-3', []],
  ['F3L0-A-14.175', true, 'S2-3', []], ['F3U-A-14.175', true, 'S1', []], ['F3P4-A-14.175', true, 'S2-2', []],
  ['M2IMG-A-15', true, 'S1', []], ['F2-A-14.175', true, 'S1', []], ['F3P-B-18.1-H1', true, 'S1', []],
  ['mono-centre-port', false, null, ['ground-contact-centre'], reshape(m2('A', 10, 15), o => { o.ports = [port('P1', 'w1c', [0, 0, 2.5], [0, 0, 1])]; })],
  ['six-ports', false, null, ['ports-6'], reshape(p5('A', 14.175), o => { o.model.wires.push(wire([-4, -3, 1], [4, -3, 1], 16)); o.ports.push(port('P6', 'w6c', [0, -3, 1])); })],
  ['five-pec', false, null, ['many-ports-pec'], reshape(p5('A', 14.175), o => lift(o, 10, 'pec'))],
  ['four-pec', false, null, ['many-ports-pec'], reshape(p4('A', 14.175), o => lift(o, 10, 'pec'))],
  ['mono-three', false, null, ['ground-ports-3'], reshape(m2('A', 10, 15), o => { o.model.wires.push(wire([-4, 1, 0], [-4, 1, 5], 10)); o.ports.push(port('P3', 'w3b', [-4, 1, 0], [0, 0, 1])); })],
  ['mono-mixed', false, null, ['ground-centre-mixed'], reshape(m2('A', 10, 15), o => { o.model.wires.push(wire([-5, -3, 6], [5, -3, 6], 20)); o.ports.push(port('P3', 'w3c', [0, -3, 6])); })],
  ['mono-real-unq', false, null, ['real-ground', 'ground-port-real'], reshape(m2('A', 10, 15), o => { o.model.ground = Object.assign({}, REAL); o.opts = { unqualified: true }; })],
  ['mono-fixed', false, null, ['ground-contact-unported', 'fixed-load-pec', 'fixed-load-ground-port'], reshape(m2('A', 10, 15), o => { o.model.wires.push(wire([-3, 2, 0], [-3, 2, 5], 10)); o.model.loads = [fixedLoad(30, -40, 'w3c')]; })],
  ['fixed-in-gap', false, null, ['fixed-load-many-ports', 'fixed-load-in-port-gap', 'fixed-load-on-port-wire'], reshape(f3x('L', 'A', 14.175), o => { o.ports.push(port('P4', 'w4c', W4_CENTRE)); })],
  ['fixed-two', false, null, ['fixed-loads-2'], reshape(f3x('L', 'A', 14.175), o => { o.model.wires.push(wire([-3, 7, 0.5], [3, 7, 0.5], 12)); o.model.loads.push(fixedLoad(10, 25, 'w5c')); })],
  ['fixed-pec', false, null, ['fixed-load-pec'], reshape(f3x('L', 'A', 14.175), o => lift(o, 5, 'pec'))],
  ['fixed-five', false, null, ['fixed-load-many-ports'], reshape(p5('A', 14.175), o => { o.model.wires.push(wire([-4, -3, 1], [4, -3, 1], 16)); o.model.loads = [fixedLoad(30, -40, 'w6c')]; })],
  ['fixed-pos', false, null, ['fixed-load-position'], reshape(f3x('L', 'A', 14.175), o => { o.model.loads[0].pos = 'W4C'; })]
].map(([id, qualified, envelope, codes, input]) => ({ id, want: { qualified, envelope, codes }, input: input || (() => asInput(fxById(id))) }));

/* ================= label rows: ground contact (/3), the S2-1 contact bound (/4), one conductor (/5) ================= */
// one call: a unit state per port (U<k>) plus a short-everything state (Z)
const unitStates = ports => ports.map((_, j) => st('U' + (j + 1), ports.map((__, k) => (k === j ? drv(1, 0) : SHORT)))).concat([st('Z', ports.map(() => SHORT))]);
const call = (id, f, wires, medium, ports, extra = {}) => Object.assign({ id, f, model: model(id, f, wires, medium), ports, states: unitStates(ports), opts: {} }, extra);
const fromFixture = (id, fx, mutate) => { const o = { id, f: fx.f, model: copy(fx.model), ports: copy(fx.ports), states: unitStates(fx.ports), opts: Object.assign({}, fx.opts || {}) }; if (mutate) mutate(o); return o; };
const fromS2Row = id => { const o = S2_LABELS.find(l => l.id === id).input(); return { id: 'row-' + id, f: o.f, model: o.model, ports: o.ports, states: unitStates(o.ports), opts: o.opts || {} }; };
const MONO = (up = true) => monoWire(0, 10, up);

// /3: a wire touching the ground with wire-centre ports only: ground-contact-centre. want.ends: the wire ends the mesh
// puts on the ground (w<k>b: a wire's first node, w<k>e: its last)
const CONTACT = [
  ['gc-row', 'the S2 label row mono-centre-port: two earthed monopoles, one centre port on w1', () => fromS2Row('mono-centre-port'), { codes: ['ground-contact-centre'], ends: ['w1b', 'w2b'] }],
  ['gc-forward', 'one monopole written bottom up, port at its centre', () => call('gc-forward', 15, [MONO(true)], 'pec', [port('P1', 'w1c', [0, 0, 2.5], [0, 0, 1])]), { codes: ['ground-contact-centre'], ends: ['w1b'] }],
  ['gc-reversed', 'the same monopole written top down: the contact is the wire\'s last node, the port direction is reversed',
    () => call('gc-reversed', 15, [MONO(false)], 'pec', [port('P1', 'w1c', [0, 0, 2.5], [0, 0, -1])]), { codes: ['ground-contact-centre'], ends: ['w1e'] }],
  ['gc-offset', 'ground height 1.5 m, the wire from z = −1.5 m: in contact only after the height offset',
    () => { const o = call('gc-offset', 15, [wire([0, 0, -1.5], [0, 0, 3.5], 10)], 'pec', [port('P1', 'w1c', [0, 0, 2.5], [0, 0, 1])]); o.model.ground.height = 1.5; return o; }, { codes: ['ground-contact-centre'], ends: ['w1b'] }],
  ['gc-tolerance', 'the wire starts 5e-5 m above the ground: inside the engine\'s 1e-4 m contact tolerance',
    () => call('gc-tolerance', 15, [wire([0, 0, 5e-5], [0, 0, 5], 10)], 'pec', [port('P1', 'w1c', undefined, [0, 0, 1])]), { codes: ['ground-contact-centre'], ends: ['w1b'] }],
  ['gc-inverted-l', 'an inverted L: the port is at the centre of the top wire, which is clear of the ground; the vertical touches it',
    () => call('gc-inverted-l', 15, [MONO(true), wire([0, 0, 5], [6, 0, 5], 12)], 'pec', [port('P1', 'w2c', [3, 0, 5], [1, 0, 0])]), { codes: ['ground-contact-centre'], ends: ['w1b'] }],
  ['gc-separate', 'the S1 dipole F1P-A-14.175, 5 m above perfect ground, with a separate earthed monopole that carries no port',
    () => fromFixture('gc-separate', fxById('F1P-A-14.175'), o => { o.model.wires.push(wire([3, 4, 0], [3, 4, 5], 10)); }), { codes: ['ground-contact-centre'], ends: ['w2b'] }],
  ['gc-two-centre', 'the two S2 monopoles, each with a port at its centre',
    () => call('gc-two-centre', 15, [monoWire(0, 10), monoWire(1, 10)], 'pec', [port('P1', 'w1c', [0, 0, 2.5], [0, 0, 1]), port('P2', 'w2c', [3, 4, 2.5], [0, 0, 1])]), { codes: ['ground-contact-centre'], ends: ['w1b', 'w2b'] }],
  ['gc-real', 'the forward monopole over real ground (opts.unqualified): real-ground and the contact code',
    () => { const o = call('gc-real', 15, [MONO(true)], 'pec', [port('P1', 'w1c', [0, 0, 2.5], [0, 0, 1])], { opts: { unqualified: true } }); o.model.ground = Object.assign({}, REAL); return o; }, { codes: ['real-ground', 'ground-contact-centre'], ends: ['w1b'] }]
].map(([id, what, input, want]) => ({ id, what, input, want: Object.assign({ qualified: false, envelope: null }, want) }));
const NO_CONTACT = [
  ['nc-lifted', 'the forward monopole with ground height 0.5 m: its lowest node is 0.5 m up (no contact)',
    () => { const o = call('nc-lifted', 15, [MONO(true)], 'pec', [port('P1', 'w1c', [0, 0, 3], [0, 0, 1])]); o.model.ground.height = 0.5; return o; }, { qualified: true, envelope: 'S1', codes: [], ends: [] }],
  ['nc-gap', 'the wire starts 2e-4 m above the ground: outside the 1e-4 m contact tolerance (the label rule only: S1 has no evidence that close to the ground)',
    () => call('nc-gap', 15, [wire([0, 0, 2e-4], [0, 0, 5], 10)], 'pec', [port('P1', 'w1c', undefined, [0, 0, 1])]), { qualified: true, envelope: 'S1', codes: [], ends: [] }],
  ['nc-free', 'the forward monopole in free space', () => call('nc-free', 15, [MONO(true)], 'free', [port('P1', 'w1c', [0, 0, 2.5], [0, 0, 1])]), { qualified: true, envelope: 'S1', codes: [], ends: [] }],
  ['nc-F1P', 'the S1 fixture F1P-A-14.175 (a dipole 5 m above perfect ground)', () => fromFixture('nc-F1P', fxById('F1P-A-14.175')), { qualified: true, envelope: 'S1', codes: [], ends: [] }],
  ['nc-M2', 'the S2 class 1 fixture M2-A-15: ports at the ground contacts (S2-1)', () => fromFixture('nc-M2', fxById('M2-A-15')), { qualified: true, envelope: 'S2-1', codes: [], ends: ['w1b', 'w2b'] }],
  ['nc-mixed', 'the S2 label row mono-mixed: a ground-contact port with a centre port is ground-centre-mixed only', () => fromS2Row('mono-mixed'), { qualified: false, envelope: null, codes: ['ground-centre-mixed'], ends: ['w1b', 'w2b'] }]
].map(([id, what, input, want]) => ({ id, what, input, want }));
// lossy: a finite-conductivity material, admitted only with opts.unqualified
const LOSSY = [
  ['lossy-copper', 'F1-A-14.175 in copper (material 1)', () => fromFixture('lossy-copper', fxById('F1-A-14.175'), o => { o.model.material = 1; o.opts = { unqualified: true }; })],
  ['lossy-steel', 'F2-A-14.175 in galvanised steel (material 4)', () => fromFixture('lossy-steel', fxById('F2-A-14.175'), o => { o.model.material = 4; o.opts = { unqualified: true }; })]
].map(([id, what, input]) => ({ id, what, input, want: { qualified: false, envelope: null, codes: ['lossy'], ends: [] } }));
const LOSSY_REFUSED = { id: 'lossy-copper-no-flag', stage: 'admission', code: 'unsupported-model', input: () => { const o = LOSSY[0].input(); o.opts = {}; return o; } };
// fixed-load-junction: F3L-A-14.175 with a fifth, passive wire meeting w4 at its centre, where the fixed load is
const F3L_A = () => fxById('F3L-A-14.175');
const JUNCTION = [
  ['flj-tee', 'F3L-A-14.175 with a passive wire from the load node up 2 m (w5, 4 segments): three segments meet at the load',
    () => fromFixture('flj-tee', F3L_A(), o => { o.model.wires.push(wire(W4_CENTRE, [0.5, -2.25, 2.25], 4)); }), 3],
  ['flj-cross', 'F3L-A-14.175 with a passive wire crossing w4 at the load node (w5, 8 segments): four segments meet there',
    () => fromFixture('flj-cross', F3L_A(), o => { o.model.wires.push(wire([0.5, -2.25, -1.75], [0.5, -2.25, 2.25], 8)); }), 4]
].map(([id, what, input, incident]) => ({ id, what, input, incident, want: { qualified: false, envelope: null, codes: ['fixed-load-junction'], ends: [] } }));

// /4: with a ground-contact port present, every other contact must be a declared single-segment end: else
// ground-contact-unported. contacts: `ends|segments|port` per contact node (- for none)
const BASES = [[0, 0], [3, 4], [-3, 2], [1, -4]];
const monos = n => [monoWire(0, 10), monoWire(1, 10)].concat(BASES.slice(2, n).map(([x, y]) => wire([x, y, 0], [x, y, 5], 10)));
const gport = (id, k) => port(id, 'w' + (k + 1) + 'b', [BASES[k][0], BASES[k][1], 0], [0, 0, 1]);
const BAND = [[0, 0, 0], [5, 0, 9e-5]];
const band = (rev = false) => (rev ? wire(BAND[1], BAND[0], 10) : wire(BAND[0], BAND[1], 10));
const INNER = Array(9).fill('-|2|-');
const pcall = (id, wires, ports) => call(id, 15, wires, 'pec', ports);
const UNPORTED = [
  ['u-two-one', 'M2-A-15 with one port, at w1b: the contact w2b carries no port', () => pcall('u-two-one', monos(2), [gport('P1', 0)]), ['w1b|1|P1', 'w2b|1|-']],
  ['u-two-one-w2', 'the same with the one port at w2b', () => pcall('u-two-one-w2', monos(2), [gport('P1', 1)]), ['w1b|1|-', 'w2b|1|P1']],
  ['u-three-two', 'M2 with a third earthed monopole at (−3, 2), ports at w1b and w2b', () => pcall('u-three-two', monos(3), [gport('P1', 0), gport('P2', 1)]), ['w1b|1|P1', 'w2b|1|P2', 'w3b|1|-']],
  ['u-four-two', 'M2 with earthed monopoles at (−3, 2) and (1, −4), ports at w1b and w2b', () => pcall('u-four-two', monos(4), [gport('P1', 0), gport('P2', 1)]), ['w1b|1|P1', 'w2b|1|P2', 'w3b|1|-', 'w4b|1|-']],
  ['u-four-one', 'the same four monopoles with one port, at w1b', () => pcall('u-four-one', monos(4), [gport('P1', 0)]), ['w1b|1|P1', 'w2b|1|-', 'w3b|1|-', 'w4b|1|-']],
  ['u-band', 'one wire from (0, 0, 0) to (5, 0, 9e-5) m, port at w1b: every node is a contact, nine inside the wire with two segments each',
    () => pcall('u-band', [band()], [{ id: 'P1', at: 'w1b', point: [0, 0, 0] }]), INNER.concat(['w1b|1|P1', 'w1e|1|-'])],
  ['u-band-rev', 'the same wire written from (5, 0, 9e-5) to (0, 0, 0), port at w1e', () => pcall('u-band-rev', [band(true)], [{ id: 'P1', at: 'w1e', point: [0, 0, 0] }]), INNER.concat(['w1b|1|-', 'w1e|1|P1'])]
].map(([id, what, input, contacts]) => ({ id, what, input, want: { qualified: false, envelope: null, codes: ['ground-contact-unported'], contacts } }));
const PORTED = [
  ['p-M1', 'the S2 fixture M1-A-15: one monopole, its contact the one port', () => fromFixture('p-M1', fxById('M1-A-15')), ['w1b|1|P1']],
  ['p-M2', 'the S2 fixture M2-A-15: two monopoles, each contact its own port', () => fromFixture('p-M2', fxById('M2-A-15')), ['w1b|1|P1', 'w2b|1|P2']]
].map(([id, what, input, contacts]) => ({ id, what, input, want: { qualified: true, envelope: 'S2-1', codes: [], contacts } }));
const contactRow = id => UNPORTED.concat(PORTED).find(c => c.id === id) || null;
// an undeclared contact against the same contact declared as a shorted port: the same network, bit for bit
const DECLARED = [
  ['k-two', 'u-two-one', () => contactRow('p-M2').input(), { qualified: true, envelope: 'S2-1', codes: [] }],
  ['k-three', 'u-three-two', () => pcall('k-three-all', monos(3), [0, 1, 2].map(k => gport('P' + (k + 1), k))), { qualified: false, envelope: null, codes: ['ground-ports-3'] }],
  ['k-four', 'u-four-one', () => pcall('k-four-all', monos(4), [0, 1, 2, 3].map(k => gport('P' + (k + 1), k))), { qualified: false, envelope: null, codes: ['ground-ports-3', 'many-ports-pec'] }]
].map(([id, undeclared, declared, want]) => ({ id, undeclared, declared, want }));
// wire order, wire direction and port order: every variant keeps its label
const asEnds = ws => ws.map(w => [[w.x1, w.y1, w.z1], [w.x2, w.y2, w.z2], w.seg, w.r]);
const UNQ4 = { qualified: false, envelope: null, codes: ['ground-contact-unported'] }, S21 = { qualified: true, envelope: 'S2-1', codes: [] };
const FAMILIES = [
  { id: 'o-M2', wires: () => asEnds(monos(2)), ports: [0, 1], count: 16, want: S21 },
  { id: 'o-two-one', wires: () => asEnds(monos(2)), ports: [0], count: 8, want: UNQ4 },
  { id: 'o-three-two', wires: () => asEnds(monos(3)), ports: [0, 1], count: 96, want: UNQ4 },
  { id: 'o-four-one', wires: () => asEnds(monos(4)), ports: [0], count: 384, want: UNQ4 },
  { id: 'o-band', wires: () => asEnds([band()]), ports: [0], count: 2, want: UNQ4 }
];
const perms = a => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms(a.slice(0, i).concat(a.slice(i + 1))).map(p => [x].concat(p))));
function familyVariants(fam) {
  const W = fam.wires(), n = W.length, out = [];
  for (const order of perms([...Array(n).keys()]))
    for (let mask = 0; mask < (1 << n); mask++)
      for (const flip of fam.ports.length > 1 ? [false, true] : [false]) {
        const down = i => ((mask >> i) & 1) === 1;
        const wires = order.map(i => { const [g, o, seg, r] = W[i]; return down(i) ? wire(o, g, seg, r) : wire(g, o, seg, r); });
        const ports = fam.ports.map((i, j) => ({ id: 'P' + (j + 1), at: 'w' + (order.indexOf(i) + 1) + (down(i) ? 'e' : 'b'), point: W[i][0].slice() }));
        out.push({ key: order.join('') + ':' + mask.toString(2).padStart(n, '0') + (flip ? ':ports-reversed' : ''), input: pcall(fam.id, wires, flip ? ports.reverse() : ports) });
      }
  return out;
}

// /5: two ground-contact ports on one conductor: ground-ports-one-conductor. conductors: `ports|wires` (wires 1-based)
const ncall = (id, f, wires, ports) => ({ id, f, model: model(id, f, wires, 'pec'), ports, states: unitStates(ports), opts: {} });
const samePt = (p, q) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
function atPoint(wires, pt, offset = 0) {
  for (let j = 0; j < wires.length; j++) {
    const w = wires[j];
    if (samePt([w.x1, w.y1, w.z1], pt)) return 'w' + (j + 1 + offset) + 'b';
    if (samePt([w.x2, w.y2, w.z2], pt)) return 'w' + (j + 1 + offset) + 'e';
  }
  return null;
}
const CONDUCTOR = [
  ['n1a', 'a 5 m wire 1e-5 m above perfect ground at 50 MHz, one segment, ports P1 at w1b and P2 at w1e', 50, [[[0, 0, 1e-5], [5, 0, 1e-5], 1]], ['P1+P2|w1']],
  ['n1b', 'a 5 m wire crossing the ground plane, from 5e-5 m below to 5e-5 m above, at 15 MHz, one segment, both ends ported', 15, [[[0, 0, -5e-5], [5, 0, 5e-5], 1]], ['P1+P2|w1']],
  ['n1c', 'a 5 m wire 9e-5 m below the ground plane (inside the tolerance) at 30 MHz, one segment, both ends ported', 30, [[[0, 0, -9e-5], [5, 0, -9e-5], 1]], ['P1+P2|w1']],
  ['n1a-split', 'n1a\'s conductor written as two wires, its middle raised to 1e-3 m, one segment each, a port at each foot', 50,
    [[[0, 0, 1e-5], [2.5, 0, 1e-3], 1], [[2.5, 0, 1e-3], [5, 0, 1e-5], 1]], ['P1+P2|w1+w2']],
  ['half-loop', 'a half loop of two wires, 4 m high and 4 m wide, a port at each foot, 15 MHz', 15, [[[0, 0, 0], [2, 0, 4], 10], [[2, 0, 4], [4, 0, 0], 10]], ['P1+P2|w1+w2']],
  ['inv-u', 'an inverted U of three wires, 3 m high and 3 m wide, a port at each foot, 15 MHz', 15,
    [[[0, 0, 0], [0, 0, 3], 6], [[0, 0, 3], [3, 0, 3], 6], [[3, 0, 3], [3, 0, 0], 6]], ['P1+P2|w1+w2+w3']]
].map(([id, what, f, wires, conductors]) => {
  const feet = [wires[0][0], wires[wires.length - 1][1]];
  const input = () => { const ws = wires.map(([a, b, n]) => wire(a, b, n)); return ncall(id, f, ws, [{ id: 'P1', at: atPoint(ws, feet[0]) }, { id: 'P2', at: atPoint(ws, feet[1]) }]); };
  return { id, what, f, wires, feet, input, count: wires.length === 1 ? 24 : wires.length === 2 ? 32 : 192, want: { qualified: false, envelope: null, codes: ['ground-ports-one-conductor'], conductors } };
});
const DIP = () => wire([-1, 3, 6], [1, 3, 6], 10);
const cperms = k => (k === 1 ? [[0]] : k === 2 ? [[0, 1], [1, 0]] : [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]);
function conductorVariants(row) {
  const k = row.wires.length, out = [];
  for (const perm of cperms(k)) for (let mask = 0; mask < (1 << k); mask++) for (const ctx of (k === 1 ? ['alone', 'first', 'second'] : ['alone'])) for (const flip of [false, true]) for (const swap of [false, true]) {
    const ws = perm.map(i => { const [a, b, n] = row.wires[i]; return mask & (1 << i) ? wire(b, a, n) : wire(a, b, n); });
    const wires = ctx === 'alone' ? ws : ctx === 'first' ? ws.concat([DIP()]) : [DIP()].concat(ws), off = ctx === 'second' ? 1 : 0;
    const atA = atPoint(ws, row.feet[0], off), atB = atPoint(ws, row.feet[1], off);
    let ports = swap ? [{ id: 'P1', at: atB }, { id: 'P2', at: atA }] : [{ id: 'P1', at: atA }, { id: 'P2', at: atB }];
    if (flip) ports = ports.slice().reverse();
    const key = 'order=' + perm.join('') + ':reversed=' + perm.filter(i => mask & (1 << i)).join('') + ':' + ctx + (flip ? ':ports-reversed' : '') + (swap ? ':ids-swapped' : '');
    out.push({ key, input: ncall(row.id, row.f, wires, ports) });
  }
  return out;
}
const CONDUCTOR_CONTROLS = [
  ['c-M1', 'M1-A-15: one monopole, its contact the one port', () => contactRow('p-M1').input(), S21],
  ['c-M2', 'M2-A-15: two monopoles, each contact its own port', () => contactRow('p-M2').input(), S21],
  ['c-F1a', 'the review\'s F1a (u-three-two): a third earthed monopole behind two ports', () => contactRow('u-three-two').input(), UNQ4],
  ['c-F1b', 'the review\'s F1b (u-band): the band wire with its one port at w1b', () => contactRow('u-band').input(), UNQ4],
  ['c-half-loop-one', 'the half loop with one port, at w1b: the other foot unported', () => ncall('c-half-loop-one', 15, CONDUCTOR.find(r => r.id === 'half-loop').input().model.wires, [{ id: 'P1', at: 'w1b' }]), UNQ4],
  ['c-tophat-pair', 'two conductors, each with its own ground-contact port: a monopole with a 2 m top wire, and a plain monopole, 15 MHz',
    () => ncall('c-tophat-pair', 15, [wire([0, 0, 0], [0, 0, 5], 10), wire([0, 0, 5], [2, 0, 5], 4), wire([3, 4, 0], [3, 4, 5], 10, 0.002)], [{ id: 'P1', at: 'w1b' }, { id: 'P2', at: 'w3b' }]), S21]
].map(([id, what, input, want]) => ({ id, what, input: () => Object.assign(input(), { id }), want }));
// the refusals a label must not mask: provably non-passive port networks. min: λmin of (Y + Yᴴ)/2 in S, 5 significant
// digits, as this repository's solver gives it (the same five digits the fork recorded)
const NONPASSIVE = [
  { id: 'r-n1d-seg2', what: 'the n1a wire with two segments, both ends ported: its middle node is a contact with two segments', min: '-1.6161',
    input: () => ncall('r-n1d-seg2', 50, [wire([0, 0, 1e-5], [5, 0, 1e-5], 2)], [{ id: 'P1', at: 'w1b' }, { id: 'P2', at: 'w1e' }]) },
  { id: 'r-band-both', what: 'the F1b wire (u-band) with both ends declared as ports (P1 w1b, P2 w1e)', min: '-169.55',
    input: () => pcall('r-band-both', [band()], [{ id: 'P1', at: 'w1b' }, { id: 'P2', at: 'w1e' }]) }
];

// the review geometries (the fork's contact-fixtures.js REVIEW, its 41 inputs unchanged): the label or the refusal this
// repository gives, re-derived; rows whose outcome differs from the fork's are marked `changed` with the fork's outcome
const rmodel = (wires, type = 1, height = 0) => ({ name: 'p', freq: 15, wires, sources: [], loads: [], tls: [], boom: null, ins: null, seg: Object.assign({}, SEG),
  ground: { type, height, eps: 13, sigma: 0.005, nf: 'sommerfeld' }, material: 0, z0: 50 });
const rcall = (m, ats, opts = {}) => { const ports = ats.map((at, i) => ({ id: 'P' + (i + 1), at })); return { f: 15, model: m, ports, states: unitStates(ports), opts }; };
const RMONO = (x = 0, y = 0, up = true, n = 10) => (up ? wire([x, y, 0], [x, y, 5], n) : wire([x, y, 5], [x, y, 0], n));
const L = (q, e, c) => ({ qualified: q, envelope: e, codes: c });
const R = r => ({ refused: r });
const REVIEW = [
  ['A0-mono', () => rcall(rmodel([RMONO()]), ['w1b']), L(true, 'S2-1', [])],
  ['A1-extra-earthed', () => rcall(rmodel([RMONO(), RMONO(3, 4)]), ['w1b']), L(false, null, ['ground-contact-unported'])],
  ['A1r-extra-earthed-rev', () => rcall(rmodel([RMONO(), RMONO(3, 4, false)]), ['w1b']), L(false, null, ['ground-contact-unported'])],
  ['A2-extra-lying', () => rcall(rmodel([RMONO(), wire([2, -3, 0], [2, 3, 0], 10)]), ['w1b']), R('matrix/singular')],
  // the fork refused this as matrix/ill-conditioned (κ₁ of the impedance matrix ≥ 1e10), a check this candidate cannot
  // make (README): it is answered, and labelled unqualified
  ['A2b-extra-lying-5e-5', () => rcall(rmodel([RMONO(), wire([2, -3, 5e-5], [2, 3, 5e-5], 10)]), ['w1b']), L(false, null, ['ground-contact-unported']), R('matrix/ill-conditioned')],
  ['A3-port-on-lying', () => rcall(rmodel([wire([0, 0, 0], [5, 0, 0], 10)]), ['w1b']), R('matrix/singular')],
  ['A3b-port-on-sloped-in-band', () => rcall(rmodel([wire([0, 0, 0], [5, 0, 9e-5], 10)]), ['w1b']), L(false, null, ['ground-contact-unported'])],
  ['A4-loop-to-ground', () => rcall(rmodel([RMONO(), wire([0, 0, 5], [4, 0, 5], 8), wire([4, 0, 5], [4, 0, 0], 10)]), ['w1b']), L(false, null, ['ground-contact-unported'])],
  ['A5-both-ends', () => rcall(rmodel([wire([0, 0, 0], [2, 0, 4], 10), wire([2, 0, 4], [4, 0, 0], 10)]), ['w1b']), L(false, null, ['ground-contact-unported'])],
  ['A6-port-tol', () => rcall(rmodel([wire([0, 0, 5e-5], [0, 0, 5], 10)]), ['w1b']), L(true, 'S2-1', [])],
  ['A7-port-below', () => rcall(rmodel([wire([0, 0, -5e-5], [0, 0, 5], 10)]), ['w1b']), L(true, 'S2-1', [])],
  ['A8-two-ports-plus-earthed', () => rcall(rmodel([RMONO(), RMONO(3, 4), RMONO(-3, 2)]), ['w1b', 'w2b']), L(false, null, ['ground-contact-unported'])],
  ['A9-port-e-reversed', () => rcall(rmodel([RMONO(0, 0, false), RMONO(3, 4)]), ['w1e']), L(false, null, ['ground-contact-unported'])],
  ['A10-top-hat-elevated', () => rcall(rmodel([RMONO(), wire([-3, 3, 6], [3, 3, 6], 10)]), ['w1b']), L(true, 'S2-1', [])],
  ['A11-offset', () => rcall(rmodel([wire([0, 0, -1.5], [0, 0, 3.5], 10), wire([3, 4, -1.5], [3, 4, 3.5], 10)], 1, 1.5), ['w1b']), L(false, null, ['ground-contact-unported'])],
  ['B0-control', () => rcall(rmodel([RMONO()]), ['w1c']), L(false, null, ['ground-contact-centre'])],
  ['B1-at-tol', () => rcall(rmodel([wire([0, 0, 1e-4], [0, 0, 5], 10)]), ['w1c']), L(true, 'S1', [])],
  ['B1b-just-out', () => rcall(rmodel([wire([0, 0, 1.00001e-4], [0, 0, 5], 10)]), ['w1c']), L(true, 'S1', [])],
  ['B1c-just-in', () => rcall(rmodel([wire([0, 0, 0.99999e-4], [0, 0, 5], 10)]), ['w1c']), L(false, null, ['ground-contact-centre'])],
  ['B2-merge-nonground-first', () => rcall(rmodel([wire([0, 0, 1.04e-4], [4, 0, 3], 10), wire([0, 0, 9.6e-5], [0, 0, 5], 10)]), ['w2c']), L(true, 'S1', [])],
  ['B2r-merge-ground-first', () => rcall(rmodel([wire([0, 0, 9.6e-5], [0, 0, 5], 10), wire([0, 0, 1.04e-4], [4, 0, 3], 10)]), ['w1c']), L(false, null, ['ground-contact-centre'])],
  ['B3-lying-centre', () => rcall(rmodel([wire([-2.5, 0, 0], [2.5, 0, 0], 10)]), ['w1c']), R('mesh/junction')],
  ['B4-lying-other', () => rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], 14), wire([2, -3, 0], [2, 3, 0], 10)]), ['w1c']), R('matrix/singular')],
  ['B5-mid-contact', () => rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], 14), wire([1, 3, 3], [2, 3, 0], 6), wire([2, 3, 0], [3, 3, 3], 6)]), ['w1c']), L(false, null, ['ground-contact-centre'])],
  ['B6-reversed-other', () => rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], 14), RMONO(3, 4, false)]), ['w1c']), L(false, null, ['ground-contact-centre'])],
  ['B7-below-in-tol', () => rcall(rmodel([wire([0, 0, -9.9e-5], [0, 0, 5], 10)]), ['w1c']), L(false, null, ['ground-contact-centre'])],
  ['B8-offset-neg', () => rcall(rmodel([wire([-5, 0, 7], [5, 0, 7], 14), wire([-2, 3, 2], [2, 3, 2], 8)], 1, -2), ['w1c']), R('matrix/singular')],
  ['B9-free-space-z0', () => rcall(rmodel([wire([-5, 0, 0], [5, 0, 0], 14)], 0), ['w1c']), L(true, 'S1', [])],
  ['B10-height-string', () => { const c = rcall(rmodel([RMONO()]), ['w1c']); c.model.ground.height = '0'; return c; }, R('admission/non-finite')],
  ['B11-height-absent', () => { const c = rcall(rmodel([RMONO()]), ['w1c']); delete c.model.ground.height; return c; }, L(false, null, ['ground-contact-centre'])],
  ['B12-type-true', () => { const c = rcall(rmodel([RMONO()]), ['w1c']); c.model.ground.type = true; return c; }, R('admission/bad-input')],
  ['B13-ground-absent-z0', () => { const c = rcall(rmodel([RMONO()]), ['w1c']); delete c.model.ground; return c; }, L(true, 'S1', [])],
  ['B14-three-centre-contact', () => rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], 14), wire([-5, 3, 6], [5, 3, 6], 14), RMONO(3, 8)]), ['w1c', 'w2c', 'w3c']), L(false, null, ['ground-contact-centre'])],
  ['B15-auto-seg', () => rcall(rmodel([wire([0, 0, 0], [0, 0, 5], 0)]), ['w1c']), R('mesh/remesh')],
  ['B16-auto-seg-other', () => rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], -1), wire([3, 4, 0], [3, 4, 5], 0)]), ['w1c']), R('mesh/remesh')],
  ['C1-mixed-plus-earthed', () => rcall(rmodel([RMONO(), wire([-5, 3, 6], [5, 3, 6], 14), RMONO(3, 8)]), ['w1b', 'w2c']), L(false, null, ['ground-centre-mixed', 'ground-contact-unported'])],
  ['C2-real-ground-port', () => rcall(rmodel([RMONO(), RMONO(3, 4)], 2), ['w1b'], { unqualified: true }), L(false, null, ['real-ground', 'ground-port-real', 'ground-contact-unported'])],
  ['C3-real-centre-contact', () => rcall(rmodel([RMONO()], 2), ['w1c'], { unqualified: true }), L(false, null, ['real-ground', 'ground-contact-centre'])],
  ['C4-fixed-load-contact', () => { const c = rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], 14), RMONO(3, 4)]), ['w1c']); c.model.loads = [{ pos: 'w2c', type: 1, R: 50, X: 0 }]; return c; }, L(false, null, ['ground-contact-centre', 'fixed-load-pec'])],
  ['C5-fixed-load-at-contact', () => { const c = rcall(rmodel([RMONO(), RMONO(3, 4)]), ['w1b']); c.model.loads = [{ pos: 'w2b', type: 1, R: 50, X: 0 }]; return c; },
    L(false, null, ['ground-contact-unported', 'fixed-load-pec', 'fixed-load-ground-port', 'fixed-load-position', 'fixed-load-junction'])],
  ['C6-four-centre-contact', () => rcall(rmodel([wire([-5, 0, 5], [5, 0, 5], 14), wire([-5, 3, 6], [5, 3, 6], 14), wire([-5, 6, 7], [5, 6, 7], 14), wire([-5, 9, 8], [5, 9, 8], 14), RMONO(3, 12)]), ['w1c', 'w2c', 'w3c', 'w4c']),
    L(false, null, ['ground-contact-centre', 'many-ports-pec'])]
].map(([id, input, want, fork]) => ({ id: 'rv-' + id, input: () => Object.assign(input(), { id: 'rv-' + id }), want: want.refused ? null : want, refused: want.refused || null, changed: fork || null }));
// Z11 = 1/Y11 to 5 significant digits (P1 driven, every other port shorted), as the fork archived it (211aa56,
// contact-fixtures.js `z11`, conductor-fixtures.js `before`) and as this repository reproduces it: the reviewed
// geometries, pinned. The fork also archived κ₁ of the impedance matrix, which engine.js does not expose (README).
const REVIEW_Z11 = {
  'rv-A0-mono': '39.233,21.138', 'rv-A1-extra-earthed': '43.181,36.398',
  'rv-A1r-extra-earthed-rev': '43.181,36.398', 'rv-A3b-port-on-sloped-in-band': '0.000022587,-0.00035146',
  'rv-A4-loop-to-ground': '819.54,557.46', 'rv-A5-both-ends': '80.316,-222.87', 'rv-A6-port-tol': '38.929,20.954',
  'rv-A7-port-below': '39.537,21.321', 'rv-A8-two-ports-plus-earthed': '20.812,45.884',
  'rv-A9-port-e-reversed': '43.181,36.398', 'rv-A10-top-hat-elevated': '39.251,21.164',
  'rv-A11-offset': '43.181,36.398', 'rv-B0-control': '74.711,41.616', 'rv-B1-at-tol': '24.118,-775.24',
  'rv-B1b-just-out': '24.118,-775.24', 'rv-B1c-just-in': '74.788,41.578',
  'rv-B2-merge-nonground-first': '16.488,-133.31', 'rv-B2r-merge-ground-first': '280.12,-19.086',
  'rv-B5-mid-contact': '94.711,73.409', 'rv-B6-reversed-other': '94.176,67.843',
  'rv-B7-below-in-tol': '74.638,41.651', 'rv-B9-free-space-z0': '77.960,42.005',
  'rv-B11-height-absent': '74.711,41.616', 'rv-B13-ground-absent-z0': '13.102,-810.95',
  'rv-B14-three-centre-contact': '32.836,93.285', 'rv-C1-mixed-plus-earthed': '46.449,16.762',
  'rv-C2-real-ground-port': '43.181,36.398', 'rv-C3-real-centre-contact': '74.711,41.616',
  'rv-C4-fixed-load-contact': '94.874,69.709', 'rv-C5-fixed-load-at-contact': '38.770,28.720',
  'rv-C6-four-centre-contact': '32.562,93.127'
};
const CONDUCTOR_BEFORE = {
  'n1a': { z11: '1.0986e-8,0.014471', min: '0.000047758' },
  'n1b': { z11: '2.8230e-8,0.16960', min: '5.6659e-8' },
  'n1c': { z11: '9.2562e-8,0.56070', min: '1.7859e-7' },
  'n1a-split': { z11: '0.0000075334,-8.5828', min: '4.6680e-8' },
  'half-loop': { z11: '80.316,-222.87', min: '0.000029731' },
  'inv-u': { z11: '77.117,-201.78', min: '0.000041863' }
};

/* ---------- the page side: a state as the page receives it from a share link ---------- */
// the stock numeric model of a state: every port a stock series source (ratio 1), port loads appended as type-1 loads
function stockModel(fx, terms) {
  const m = copy(fx.model);
  m.sources = fx.ports.map((p, k) => { const t = terms[k]; return t.kind === 'drive' ? { pos: p.at, phase: t.phase, mag: t.mag, ratio: 1 } : { pos: p.at, phase: 0, mag: 0, ratio: 1 }; });
  fx.ports.forEach((p, k) => { const t = terms[k]; if (t.kind === 'load') m.loads.push({ pos: p.at, type: 1, L: 0, C: 0, Q: 0, Qc: 0, Cp: 0, R: t.R, X: t.X }); });
  return m;
}
// the page's model (S.model) for a numeric model: wires as text, radius in millimetres
function pageModel(m) {
  return { name: m.name, freq: m.freq,
    wires: m.wires.map(w => ({ x1: String(w.x1), y1: String(w.y1), z1: String(w.z1), x2: String(w.x2), y2: String(w.y2), z2: String(w.z2), r: String(w.r * 1000), seg: String(w.seg) })),
    sources: (m.sources || []).map(s => Object.assign({}, s)), loads: (m.loads || []).map(l => Object.assign({}, l)), tls: [],
    ground: Object.assign({}, m.ground), material: m.material, z0: m.z0, seg: Object.assign({}, m.seg) };
}
let APP = null;
// index.html's own normalize(), numericModel(), maaFile() and modelFromMAA(), sliced from the page as the repository's
// tests slice it (validation/stale-sweep.test.js), run in their own context with the page's globals
function pageApp() {
  if (APP) return APP;
  require(path.join(ROOT, 'engine.js'));
  require(path.join(ROOT, 'structgen.js'));
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sec = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error('index.html marker missing: ' + a); return html.slice(i, j); };
  const ctx = vm.createContext({ MM: globalThis.MM, WMStruct: globalThis.WMStruct });
  vm.runInContext(sec('const NF_MODES', '\n') + '\nconst S = { model: null };\n' +
    sec('function xfmrNumeric(x) {', '/* ---------------- state ---------------- */') +
    sec('function numObjects() {', '/* ---------------- worker ---------------- */') +
    sec('function modelFromMAA(text) {', '/* a new design:') +
    sec('function maaFile() {', 'function downloadMaa(f) {') +
    '\nglobalThis.__app = { S, normalize, numericModel, modelFromMAA, maaFile };', ctx, { filename: 'index.html (sliced)' });
  const A = ctx.__app;
  // the .maa text the page's Share link button writes for a page model
  const maaText = pm => { A.S.model = A.normalize(JSON.parse(JSON.stringify(pm))); return A.maaFile().text; };
  // what the page opens from that text and sends to its worker: modelFromMAA → normalize (loadModel) → numericModel()
  const received = text => { A.S.model = A.normalize(A.modelFromMAA(text)); return { model: JSON.parse(JSON.stringify(A.numericModel())), calcFreq: +A.S.model.freq }; };
  // the worker's own source, evaluated as the page evaluates its template literal; startWorker() runs engine.js and it
  // in one Blob worker
  const lit = html.match(/const WORKER_SRC = (`[\s\S]*?`);\n/);
  if (!lit) throw new Error('index.html WORKER_SRC missing');
  const workerSrc = vm.runInNewContext(lit[1], {}, { filename: 'index.html WORKER_SRC' });
  APP = { maaText, received, workerSrc };
  return APP;
}
// the page's worker as startWorker() builds it (engine.js, '\n', WORKER_SRC) in one fresh context; a job is answered
// synchronously with the messages the worker posts (structured clones, as postMessage makes them)
function pageWorker() {
  const src = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8') + '\n' + pageApp().workerSrc;
  const ctx = vm.createContext({});
  vm.runInContext('globalThis.self = globalThis;', ctx);
  const msgs = [];
  ctx.postMessage = m => msgs.push(structuredClone(m));
  vm.runInContext(src, ctx, { filename: 'page worker (engine.js + WORKER_SRC)' });
  return job => { msgs.length = 0; ctx.self.onmessage({ data: job }); return msgs.filter(m => m.progress === undefined); };
}
// a share link's fragment for a numeric model, exactly as the page's Share link button builds it: '#m=' and the .maa
// text, deflate-raw compressed, base64url
function shareFragment(m) {
  const text = pageApp().maaText(pageModel(m));
  const b64 = zlib.deflateRawSync(Buffer.from(text, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { fragment: '#m=' + b64, text };
}
// the parts of a numeric model the solver reads for type-1 loads and series sources (the page adds defaults the
// solver ignores for these load types, such as a choke's core)
function solverView(m) {
  const pick = (o, ks) => ks.reduce((a, k) => { a[k] = o[k]; return a; }, {});
  return JSON.stringify({ wires: m.wires.map(w => pick(w, ['x1', 'y1', 'z1', 'x2', 'y2', 'z2', 'r', 'seg'])), sources: (m.sources || []).map(s => pick(s, ['pos', 'phase', 'mag', 'ratio'])),
    loads: (m.loads || []).map(l => pick(l, ['pos', 'type', 'R', 'X'])), tls: m.tls || [], seg: m.seg, ground: m.ground, material: m.material, z0: m.z0,
    boom: m.boom || null, ins: m.ins || null, feed: m.feed || null, xfmr: m.xfmr || null, tuner: m.tuner || null, freq: m.freq });
}
// the candidate's input for a model the page solved: its sources become the ports (ids P1…, in source order)
function portsFromSources(m) {
  const ports = (m.sources || []).map((s, k) => ({ id: 'P' + (k + 1), at: s.pos }));
  const model = Object.assign({}, m, { sources: [] });
  const terms = (m.sources || []).map(s => (s.mag === 0 ? SHORT : drv(s.mag, s.phase)));
  return { model, ports, terms };
}

/* ---------- Calculate cases: a state of a fixture, solved by the page's own worker ----------
 * The share link carries the .maa text, which writes a source's magnitude and phase with one decimal: only states that
 * survive it unchanged are used (checked in the tests). Where the fork's case had a magnitude with two decimals, a
 * state with the nearest one-decimal magnitude stands in for it, the rest unchanged: CD for F3 D1 and F3L D1 (0.4∠−140°
 * for 0.35∠−140°), CD5 for P5 D1 and CL5 for P5 LOAD (0.5∠65° and 0.4∠65° for 0.45∠65°). */
const CALC_EXTRA = {
  'F3-A-14.175': [st('CD', [drv(1, 0), drv(0.6, 75), drv(0.4, -140)])],
  'F3L-A-14.175': [st('CD', [drv(1, 0), drv(0.6, 75), drv(0.4, -140)])],
  'P5-A-14.175': [st('CD5', [drv(1, 0), drv(0.7, -110), drv(0.5, 65), drv(0.9, 150), drv(0.3, -35)]),
    st('CL5', [drv(1, 0), load(50, 50), drv(0.4, 65), load(25, -80), load(75, 0)])]
};
const CALC = [['C1', 'F1-A-14.175', 'U1'], ['C2', 'F1-A-14.175', 'D'], ['C3', 'F1P-A-14.175', 'U1'], ['C4', 'F2-A-14.175', 'D1'],
  ['C5', 'F2-A-14.175', 'LOAD'], ['C6', 'F3-A-14.175', 'CD'], ['C7', 'F3-A-14.175', 'SHORTL'],
  ['S2C1', 'M2-A-14.175', 'D1'], ['S2C2', 'M2-A-15', 'LOAD'], ['S2C3', 'P5-A-14.175', 'CD5'], ['S2C4', 'P5-A-14.175', 'CL5'],
  ['S2C5', 'F3L-A-14.175', 'CD'], ['S2C6', 'F3L-A-14.175', 'SHORTL']].map(([id, fixture, state]) => ({ id, fixture, state }));
function calcState(c) {
  const fx = fxById(c.fixture), s = fx.states.concat(CALC_EXTRA[c.fixture] || []).find(x => x.id === c.state);
  if (!s || !s.terms) throw new Error('no state ' + c.state + ' in ' + c.fixture);
  return { fx, st: s };
}
// label rows carried through the page: each opened from a share link with every port a 0 V source
const LABEL_PARITY = ['gc-forward', 'gc-reversed', 'gc-inverted-l', 'u-three-two', 'u-band', 'n1a', 'n1a-split', 'nc-M2'];
const labelRow = id => CONTACT.concat(NO_CONTACT, LOSSY, JUNCTION, UNPORTED, PORTED, CONDUCTOR, CONDUCTOR_CONTROLS).find(r => r.id === id) || null;

module.exports = { ROOT, EXPECTED_VERSION, GATES, FROZEN_CAPS, FROZEN_LIMITS, SEG, GROUND, REAL, wire, model, port, drv, SHORT, OPEN, load, st, copy,
  classOf, phasor, resolveNZ, S1_PRIMARY, S1_CONTROLS, S1_HOLDOUT, SHORT_DIPOLE, RCW, S2_PRIMARY, S2_CONTROLS, F3_CONTROLS, S2_HOLDOUT, ENVELOPE_OF,
  S1_REFUSALS, S2_REFUSALS, S2_LABELS, CONTACT, NO_CONTACT, LOSSY, LOSSY_REFUSED, JUNCTION, UNPORTED, PORTED, DECLARED, FAMILIES, familyVariants,
  CONDUCTOR, conductorVariants, CONDUCTOR_CONTROLS, NONPASSIVE, REVIEW, REVIEW_Z11, CONDUCTOR_BEFORE, unitStates, contactRow, labelRow, fxById, monoWire, W4_CENTRE,
  stockModel, pageModel, pageApp, pageWorker, shareFragment, solverView, portsFromSources, CALC, CALC_EXTRA, calcState, LABEL_PARITY };
