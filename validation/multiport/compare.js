/* Multiport qualification: the comparator. For one fixture it runs the candidate (core.js) and, for every state, a
 * fresh ordinary engine.js MM.solve of the same state (every port a series source, a port load a type-1 load at the
 * port), and evaluates the port-level gates listed in README.md. It never changes a value it compares: nothing is
 * rounded, clipped or symmetrized. Each gate is a record { gate, state, pass, value, limit, note }; the tests assert
 * them and, when SW_MULTIPORT_RESULTS names a directory, every record is written there as JSON. Validation only. */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('./fixtures.js');
const core = require('./core.js');
const G = F.GATES;
require(path.join(F.ROOT, 'engine.js'));
const MM = globalThis.MM;

const cabs = z => Math.hypot(z[0], z[1]);
const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
const peak = list => list.reduce((m, z) => Math.max(m, cabs(z)), 0);
const maxDiff = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, cabs(csub(a[i], b[i]))); return d; };
const relOf = cls => (cls === 'load' ? G.relLoad : G.relDrive);
const exact = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const exactZ = (a, b) => a.length === b.length && a.every((z, i) => z[0] === b[i][0] && z[1] === b[i][1]);
const negZ = (a, b) => a.length === b.length && a.every((z, i) => z[0] === -b[i][0] && z[1] === -b[i][1]);
const now = () => performance.now();
const wireOf = p => +/^w(\d+)/.exec(p.at)[1] - 1;

function recorder(id) {
  const rec = { fixture: id, gates: [], states: {}, notes: [] };
  rec.gate = (g, state, pass, value, limit, note) => {
    rec.gates.push({ gate: g, state: state || null, pass: !!pass, value: value === undefined ? null : value, limit: limit === undefined ? null : limit, note: note || null });
    return !!pass;
  };
  return rec;
}
const refusalOf = c => (c && c.refused ? c.refused.stage + '/' + c.refused.code + ': ' + c.refused.why : 'no answer');
function describe(c) {
  if (!c || !c.ok) return { ok: false, refused: c && c.refused, counters: c && c.counters };
  return { ok: true, version: c.version, N: c.N, segments: c.segments, ports: c.ports, Y: c.Y, Zoc: c.Zoc, ZocWhy: c.ZocWhy, native: c.native, diag: c.diag,
    fixedLoads: c.fixedLoads, counters: c.counters, timing: c.timing, qualified: c.qualified, envelope: c.envelope, unqualifiedCodes: c.unqualifiedCodes, medium: c.medium };
}
const compactState = s => ({ V: s.V, I: s.I, work: s.work, Z: s.Z, Zwhy: s.Zwhy, Zth: s.Zth, ZthQualified: s.ZthQualified, floors: s.floors, checks: s.checks, qualified: s.qualified });
const solveC = (fx, states, opts) => core.solve({ model: fx.model, f: fx.f, ports: fx.ports, states, opts: Object.assign({}, fx.opts || {}, opts || {}) });

/* ---------- the stock reference: one ordinary MM.solve per state ---------- */
// every port a stock series source (ratio 1, a short a 0 V source), a port load a type-1 load at the port position
// (fixtures.js stockModel); the port current is the source's current, its work the source's ½ Re(V I*), a port
// load's work the engine's own loss.loads entry, fixed model loads likewise
function stockState(fx, terms) {
  const m = F.stockModel(fx, terms), t0 = now(), r = MM.solve(m, fx.f), ms = now() - t0;
  const nFixed = (fx.model.loads || []).length;
  let li = nFixed;
  const ports = fx.ports.map((p, k) => {
    const s = r.sources[k], t = terms[k];
    if (!s || s.spec !== p.at) throw new Error(fx.id + ': stock source ' + (k + 1) + ' is ' + (s && s.spec) + ', not ' + p.at);
    const I = [s.Ir, s.Ii], q = { I, P: s.P, R: s.R, X: s.X, WL: null, load: null };
    if (t.kind === 'load') {
      const l = r.loss.loads[li++];
      if (!l || l.pos !== p.at) throw new Error(fx.id + ': stock load for port ' + p.id + ' missing');
      q.WL = l.P; q.load = { pos: l.pos, Z: l.Z, I: l.I };
    }
    q.V = t.kind === 'drive' ? F.phasor(t) : t.kind === 'load' ? cmul([-t.R, -t.X], I) : [0, 0];
    return q;
  });
  const apparent = ports.reduce((a, q) => a + cabs(q.V) * cabs(q.I) / 2, 0);
  const fixed = r.loss.loads.slice(0, nFixed).map(l => ({ pos: l.pos, P: l.P, I: l.I, Z: l.Z }));
  return { ports, Pin: r.Pin, apparent, fixed, fixedWork: fixed.map(l => l.P), warnings: r.warnings.slice(), mesh: r.mesh, N: r.N, ms };
}
// the stock admittance matrix from one unit solve per port (an independent check of the candidate's native Y)
function stockY(fx) {
  const n = fx.ports.length, Y = Array.from({ length: n }, () => Array(n));
  for (let j = 0; j < n; j++) {
    const s = stockState(fx, fx.ports.map((_, k) => (k === j ? F.drv(1, 0) : F.SHORT)));
    for (let i = 0; i < n; i++) Y[i][j] = s.ports[i].I.slice();
  }
  return Y;
}
// the stock terminal impedance at port p for a state: +1 V at p, every other drive and short at 0 V, loads in place;
// none when another port is open (no stock form)
function stockTerminal(fx, terms, p) {
  if (terms.some((t, q) => q !== p && t.kind === 'open')) return null;
  const tt = terms.map((t, q) => (q === p ? F.drv(1, 0) : t.kind === 'load' ? t : F.SHORT));
  const s = stockState(fx, tt), I = s.ports[p].I;
  return { I, Z: cdiv([1, 0], I), peakI: peak(s.ports.map(q => q.I)), cls: tt.some(t => t.kind === 'load') ? 'load' : 'drive' };
}
const stockSegs = mesh => mesh.segs.map(s => [s.wire, s.len, s.a, s.p0[0], s.p0[1], s.p0[2], s.p1[0], s.p1[1], s.p1[2]]);
function sameMeshS(a, b) {
  if (a.bases.length !== b.bases.length || a.segs.length !== b.segs.length || a.halves.length !== b.halves.length || a.nodes.length !== b.nodes.length) return false;
  return a.segs.every((s, i) => { const t = b.segs[i]; return s.wire === t.wire && s.n0 === t.n0 && s.n1 === t.n1 && s.len === t.len && s.a === t.a && exact(s.p0, t.p0) && exact(s.p1, t.p1); });
}
// the node a position resolves to in a stock mesh (engine.js portPoint returns the node's own point array)
function stockNode(mesh, spec) { const pt = MM.portPoint(mesh, spec); if (!pt) return -1; return mesh.nodes.findIndex(n => n.p === pt); }

/* ---------- one fixture: every state against a fresh stock solve, then the fixture-level checks ---------- */
function runFixture(fx) {
  const t0 = now(), rec = recorder(fx.id);
  Object.assign(rec, { group: fx.group, kind: fx.kind, medium: fx.medium, mesh: fx.mesh, f: fx.f });
  const needY = fx.states.some(s => s.proc);
  const Yref = needY || fx.ports.length > 1 ? stockY(fx) : null;
  rec.referenceY = Yref;
  const states = fx.states.map(s => (s.proc ? F.resolveNZ(s, Yref) : s));
  rec.resolved = states.filter((s, i) => fx.states[i].proc).map(s => ({ id: s.id, terms: s.terms }));
  const cand = solveC(fx, states);
  rec.candidate = describe(cand);
  if (!rec.gate('ACCEPT', null, cand && cand.ok, cand && cand.ok ? 'accepted' : refusalOf(cand), 'accepted')) { rec.ms = now() - t0; return rec; }
  rec.gate('V', null, cand.version === F.EXPECTED_VERSION, cand.version, F.EXPECTED_VERSION, 'candidate version');
  const pas = cand.diag.passivity;
  rec.gate('P1', null, pas.checked && pas.pass, { min: pas.min, checked: pas.checked, sweeps: pas.sweeps }, -F.FROZEN_LIMITS.passivity * Math.max(...pas.eig.map(Math.abs)), 'λmin of (Y+Yᴴ)/2 ≥ −1e-10 max|λ| (eigenvalues checked)');
  rec.reciprocity = cand.diag.reciprocity;   // P3: reported, never gated
  // the work of one call: two meshes (without and with the ports), one stock solve for every port (engine.js
  // sourceMatrix: one fill, one factorization)
  const cn = cand.counters || {};
  rec.gate('W', null, cn.meshes === 2 && cn.solves === 1, cn, { meshes: 2, solves: 1 }, 'work per call');
  // N: the candidate's Y is the engine's own: for one port the unit source current, for several the native zmat
  if (Yref) {
    const same = Yref.every((row, i) => row.every((z, j) => z[0] === cand.Y[i][j][0] && z[1] === cand.Y[i][j][1]));
    rec.gate('N', null, same, same ? 'identical' : { d: maxDiff(Yref.flat(), cand.Y.flat()) }, 'bitwise', 'candidate Y (engine.js zmat) against one stock unit solve per port');
  }
  rec.native = cand.native;
  const byId = {};
  let meshDone = false;
  states.forEach((st, k) => {
    const cs = cand.states[k], cls = F.classOf(st.terms), srec = { class: cls, terms: st.terms, candidate: compactState(cs) };
    rec.states[st.id] = srec;
    byId[st.id] = { st, cs, cls };
    evalConstraints(rec, fx, st, cs);
    if (cls === 'open') { srec.reference = 'none: an open gap has no stock representation (unqualified; constraints and closed forms only)'; return; }
    const rs = stockState(fx, st.terms);
    byId[st.id].rs = rs;
    srec.reference = { Pin: rs.Pin, ports: rs.ports.map(p => ({ I: p.I, P: p.P, R: p.R, X: p.X, WL: p.WL })), apparent: rs.apparent, fixed: rs.fixed, warnings: rs.warnings, ms: rs.ms };
    if (!meshDone) { meshDone = true; meshGate(rec, fx, cand, rs); }
    if (cls === 'zero') { zeroGate(rec, st, cs, rs); return; }
    if (cls === 'unit') unitGate(rec, st, cs, rs);
    solveGate(rec, fx, st, cs, rs, cls);
    impedanceGate(rec, fx, st, cs, rs, cls);
  });
  fixtureChecks(rec, fx, cand, byId, states);
  rec.ms = now() - t0;
  return rec;
}

// E5 open constraint, E6 load relation and work identity (the candidate refuses a state that breaks them; recorded)
function evalConstraints(rec, fx, st, cs) {
  st.terms.forEach((t, p) => {
    if (t.kind === 'open') rec.gate('E5', st.id + ':' + fx.ports[p].id, cabs(cs.I[p]) <= cs.floors.I, cabs(cs.I[p]), cs.floors.I, '|I| at the open gap');
    if (t.kind === 'load') {
      const ZL = [t.R, t.X], V = cs.V[p], I = cs.I[p], r = cabs(cadd(V, cmul(ZL, I))), scale = cabs(V) + cabs(ZL) * cabs(I);
      rec.gate('E6', st.id + ':' + fx.ports[p].id + ':relation', r <= G.floors.relI * scale + 1e-18, r, G.floors.relI * scale + 1e-18, '|V + Z_L I| ≤ 1e-10 (|V| + |Z_L||I|)');
      const w = cs.work.port[p], WL = cs.work.load[p], lim = G.floors.relI * cs.work.apparent + 1e-18;
      rec.gate('E6', st.id + ':' + fx.ports[p].id + ':work', Math.abs(w + WL) <= lim && WL >= 0, Math.abs(w + WL), lim, 'w_p + W_L,p (W_L ≥ 0)');
    }
  });
}

// G6: the candidate's mesh against the stock solve's own mesh; the fixed loads at the stock mesh's nodes
function meshGate(rec, fx, cand, rs) {
  const a = cand.mesh, b = stockSegs(rs.mesh);
  const same = a.N === rs.mesh.bases.length && a.halves === rs.mesh.halves.length && a.segs.length === b.length && a.segs.every((s, i) => exact(s, b[i]));
  rec.gate('G6', 'mesh', same, 'N ' + a.N + '/' + rs.mesh.bases.length + ', segments ' + a.segs.length + '/' + b.length, 'identical', 'segments (wire, length, radius, ends) and unknowns');
  const fl = cand.fixedLoads, ml = fx.model.loads || [];
  const loadsOk = fl.length === ml.length && fl.every((l, i) => { const n = stockNode(rs.mesh, ml[i].pos); return l.index === i && l.pos === ml[i].pos && l.node === n && l.R === ml[i].R && l.X === ml[i].X; }) &&
    rs.fixed.length === ml.length && rs.fixed.every((l, i) => l.pos === ml[i].pos && l.Z === Math.hypot(ml[i].R, ml[i].X));
  rec.gate('G6', 'fixed-loads', loadsOk, { candidate: fl, stock: rs.fixed.map(l => ({ pos: l.pos, Z: l.Z })) }, 'same node, R and X', 'fixed loads as located (candidate) and as stamped (stock loss.loads)');
}

// G7: zero excitation
function zeroGate(rec, st, cs, rs) {
  const candZero = cs.I.every(z => z[0] === 0 && z[1] === 0) && cs.work.source === 0;
  const unavailable = cs.Z.every(z => z === null);
  const refZero = rs.ports.every(p => p.I[0] === 0 && p.I[1] === 0 && p.P === 0) && rs.Pin === 0;
  rec.gate('G7', st.id, candZero && unavailable && refZero, { candZero, unavailable, refZero }, 'all true', 'I ≡ 0 and no Z (candidate); I ≡ 0 and Pin 0 (stock)');
}

// G1: unit states, bit for bit against the fresh stock unit drive
function unitGate(rec, st, cs, rs) {
  const q = st.terms.findIndex(t => t.kind === 'drive' && t.mag === 1 && t.phase === 0);
  const ports = exactZ(cs.I, rs.ports.map(p => p.I));
  const works = cs.work.port.every((w, p) => w === rs.ports[p].P) && cs.work.source === rs.Pin;
  const z = cs.Z[q] !== null && cs.Z[q][0] === rs.ports[q].R && cs.Z[q][1] === rs.ports[q].X;
  rec.gate('G1', st.id, ports && works && z, { ports, works, z }, 'bitwise', 'unit column against the fresh stock unit drive: port currents, works, Z');
}

// G2 (drive, short) and G3 (load): port currents and works
function solveGate(rec, fx, st, cs, rs, cls) {
  const rel = relOf(cls), g = cls === 'load' ? 'G3' : 'G2';
  const Ir = rs.ports.map(p => p.I), pk = peak(Ir);
  const dI = maxDiff(cs.I, Ir), limI = G.absI + rel * pk;
  rec.gate(g, st.id + ':ports', dI <= limI, dI, limI, 'port currents');
  const A = rs.apparent, limW = G.absW + rel * A;
  let dW = 0;
  st.terms.forEach((t, p) => {
    if (t.kind === 'load') dW = Math.max(dW, Math.abs(cs.work.load[p] - rs.ports[p].WL));
    else dW = Math.max(dW, Math.abs(cs.work.port[p] - rs.ports[p].P));
  });
  dW = Math.max(dW, Math.abs(cs.work.source - rs.Pin));
  rec.gate(g, st.id + ':work', dW <= limW, dW, limW, 'per-port source and load work, total source work');
  if (cls === 'load') {
    const ok = st.terms.every((t, p) => t.kind !== 'load' || (rs.ports[p].load && rs.ports[p].load.pos === fx.ports[p].at && rs.ports[p].load.Z === Math.hypot(t.R, t.X)));
    rec.gate('G3', st.id + ':stamped', ok, rs.ports.map(p => p.load), '|Z_L| exact at the port position', 'the stock port load as stamped (loss.loads)');
  }
}

// G4: drive impedance at driven ports; terminal impedance at every port
function impedanceGate(rec, fx, st, cs, rs, cls) {
  const rel = relOf(cls), pk = peak(rs.ports.map(p => p.I)), floor = Math.max(G.floors.absI, G.floors.relI * pk);
  st.terms.forEach((t, p) => {
    if (t.kind !== 'drive') return;
    const V = F.phasor(t);
    if (V[0] === 0 && V[1] === 0) return;
    const Ir = rs.ports[p].I, Zr = [rs.ports[p].R, rs.ports[p].X];
    if (!(cabs(Ir) > floor)) { rec.gate('G4', st.id + ':' + fx.ports[p].id + ':drive', cs.Z[p] === null, cs.Z[p], 'unavailable', 'stock |I| ≤ floor: the candidate must say unavailable'); return; }
    if (cs.Z[p] === null) { rec.gate('G4', st.id + ':' + fx.ports[p].id + ':drive', false, null, 'available', 'stock |I| > floor but the candidate gave no Z'); return; }
    const d = cabs(csub(cs.Z[p], Zr)) / cabs(Zr), lim = 2 * (G.absI + rel * pk) / cabs(Ir) + G.zExtra;
    rec.gate('G4', st.id + ':' + fx.ports[p].id + ':drive', d <= lim, d, lim, 'drive impedance V/I at the gap');
  });
  st.terms.forEach((t, p) => {
    const tr = stockTerminal(fx, st.terms, p), c = cs.Zth[p];
    if (!tr) { rec.notes.push(st.id + ':' + fx.ports[p].id + ': terminal impedance not compared (another port is open: no stock representation)'); return; }
    const fl = Math.max(G.floors.absI, G.floors.relI * tr.peakI);
    if (!(cabs(tr.I) > fl)) { rec.gate('G4', st.id + ':' + fx.ports[p].id + ':terminal', c === null, c, 'unavailable'); return; }
    if (c === null) { rec.gate('G4', st.id + ':' + fx.ports[p].id + ':terminal', false, null, 'available'); return; }
    const d = cabs(csub(c, tr.Z)) / cabs(tr.Z), lim = 2 * (G.absI + relOf(tr.cls) * tr.peakI) / cabs(tr.I) + G.zExtra;
    rec.gate('G4', st.id + ':' + fx.ports[p].id + ':terminal', d <= lim, d, lim, 'terminal impedance (other drives shorted, loads in place)');
  });
}

/* ---------- fixture-level checks: E1 permutation, E2 negation, E3 load 0, A1/A2 closed forms, A6 open limit,
 * NZ near-zero impedance, A3 wire reversal ---------- */
function fixtureChecks(rec, fx, cand, byId, states) {
  const c = fx.checks || {};
  if (c.perm) {
    const perm = c.perm, ports = perm.map(i => fx.ports[i]), pst = states.map(s => ({ id: s.id, terms: perm.map(i => s.terms[i]) }));
    const pc = core.solve({ model: fx.model, f: fx.f, ports, states: pst, opts: Object.assign({}, fx.opts || {}) });
    let ok = !!(pc && pc.ok), why = ok ? '' : refusalOf(pc);
    if (ok) {
      ok = perm.every((i, a) => perm.every((j, b) => pc.Y[a][b][0] === cand.Y[i][j][0] && pc.Y[a][b][1] === cand.Y[i][j][1]));
      if (!ok) why = 'Y';
      states.forEach((s, k) => {
        const A = cand.states[k], B = pc.states[k];
        const same = perm.every((i, a) => B.I[a][0] === A.I[i][0] && B.I[a][1] === A.I[i][1] && B.V[a][0] === A.V[i][0] && B.V[a][1] === A.V[i][1] && B.work.port[a] === A.work.port[i]) &&
          B.work.source === A.work.source;
        if (!same) { ok = false; why += ' ' + s.id; }
      });
    }
    rec.gate('E1', null, ok, why || 'identical', 'bitwise', 'ports listed as ' + ports.map(p => p.id).join(', '));
  }
  if (c.neg) {
    const [a, b] = c.neg.map(id => byId[id].cs);
    const ok = negZ(b.I, a.I) && negZ(b.V, a.V) && b.work.port.every((w, p) => w === a.work.port[p]) && b.work.source === a.work.source;
    rec.gate('E2', c.neg.join('/'), ok, ok ? 'exactly negated' : 'differs', 'bitwise');
  }
  if (c.load0) {
    const [l0, sh] = c.load0.map(id => byId[id]);
    const rel = G.relLoad, pk = peak(sh.cs.I);
    const dI = maxDiff(l0.cs.I, sh.cs.I), limI = G.absI + rel * pk;
    const dW = Math.max(Math.abs(l0.cs.work.source - sh.cs.work.source), ...l0.cs.work.port.map((w, p) => Math.abs(w - sh.cs.work.port[p])));
    rec.gate('E3', c.load0.join('/'), dI <= limI && dW <= G.absW + rel * sh.cs.work.apparent, { dI, dW }, { limI, limW: G.absW + rel * sh.cs.work.apparent }, 'candidate: a 0 Ω load against a short');
    const stock = exactZ(l0.rs.ports.map(p => p.I), sh.rs.ports.map(p => p.I)) && l0.rs.Pin === sh.rs.Pin;
    rec.gate('E3', c.load0.join('/') + ':stock', stock, stock ? 'identical' : 'differs', 'bitwise', 'stock: a stamped 0 Ω load against a 0 V source only');
  }
  if (c.closedForm) {
    const Y = cand.Y, [Y11, Y12] = Y[0], [Y21, Y22] = Y[1];
    const L = byId[c.closedForm.load], t = L.st.terms[1], ZL = [t.R, t.X], V1 = F.phasor(L.st.terms[0]);
    const one = [1, 0], den = cadd(one, cmul(Y22, ZL));
    const Yin = csub(Y11, cdiv(cmul(cmul(Y12, Y21), ZL), den)), Zin = cdiv(one, Yin), IL = cdiv(cmul(Y21, V1), den);
    const Zc = L.cs.Z[0], dZ = Zc === null ? Infinity : cabs(csub(Zc, Zin)) / cabs(Zin), dIL = cabs(csub(L.cs.I[1], IL)) / cabs(IL);
    rec.gate('A1', c.closedForm.load, dZ <= G.closedForm && dIL <= G.closedForm, { dZ, dIL }, G.closedForm, 'two-port: Z_in = 1/(Y11 − Y12Y21Z_L/(1+Y22Z_L)), I_L = Y21V1/(1+Y22Z_L)');
    const O = byId[c.closedForm.open], W1 = F.phasor(O.st.terms[0]);
    const V2 = cdiv(cmul(Y21, W1), Y22).map(x => -x), I1 = cmul(csub(Y11, cdiv(cmul(Y12, Y21), Y22)), W1);
    const dV = cabs(csub(O.cs.V[1], V2)) / cabs(V2), dI1 = cabs(csub(O.cs.I[0], I1)) / cabs(I1);
    rec.gate('A2', c.closedForm.open, dV <= G.closedForm && dI1 <= G.closedForm, { dV, dI1 }, G.closedForm, 'two-port open: V2 = −Y21V1/Y22, I1 = (Y11 − Y12Y21/Y22)V1');
  }
  if (c.open) {
    // port-level (the fork compared the half-segment currents, which this candidate does not give)
    const O = byId[c.open.state].cs;
    const d = id => { const r = byId[id].rs.ports.map(p => p.I); return maxDiff(O.I, r) / peak(r); };
    const d6 = d(c.open.r6), d9 = d(c.open.r9);
    rec.gate('A6', c.open.state, d9 <= G.highR9 && d9 <= G.highRRatio * d6, { d6, d9 }, { d9: G.highR9, ratio: G.highRRatio }, 'open (candidate, unqualified) against stock series 1e6 and 1e9 Ω: port currents');
  }
  if (c.nz) {
    const U = byId[c.nz.undefined], N = byId[c.nz.near], p = c.nz.port;
    const rfl = Math.max(G.floors.absI, G.floors.relI * peak(U.rs.ports.map(x => x.I)));
    rec.gate('NZ', c.nz.undefined, U.cs.Z[p] === null && cabs(U.rs.ports[p].I) <= rfl && cabs(U.cs.I[p]) <= U.cs.floors.I,
      { cand: cabs(U.cs.I[p]), candFloor: U.cs.floors.I, stock: cabs(U.rs.ports[p].I), stockFloor: rfl }, 'unavailable', 'cancelled port current: no drive impedance');
    rec.gate('NZ', c.nz.near, N.cs.Z[p] !== null && cabs(N.cs.I[p]) > N.cs.floors.I, { cand: cabs(N.cs.I[p]), floor: N.cs.floors.I }, 'available', 'a part 1e-6 left: the drive impedance is given (and compared in G4)');
  }
  if (c.reversal) reversal(rec, fx, byId, c.reversal, 'A3');
}

// the fixture with one wire reversed: its port's dir flips (a b/e port moves to the other end) and the same physical
// drive needs the opposite voltage
function reversedFixture(fx, w) {
  const r = F.copy(fx), a = r.model.wires[w];
  [a.x1, a.y1, a.z1, a.x2, a.y2, a.z2] = [a.x2, a.y2, a.z2, a.x1, a.y1, a.z1];
  r.id = fx.id + '-rev' + (w + 1);
  r.ports.forEach(p => { if (wireOf(p) === w) { if (p.dir) p.dir = p.dir.map(x => -x); p.at = p.at.replace(/([be])$/, m => (m === 'b' ? 'e' : 'b')); } });
  r.flip = r.ports.map(p => (wireOf(p) === w ? -1 : 1));
  return r;
}
// the segment set of a stock mesh, endpoints rounded to 1e-9 m and unordered (the physical discretization)
const segKey = s => { const a = s.p0.map(x => Math.round(x * 1e9)).join(','), b = s.p1.map(x => Math.round(x * 1e9)).join(','); return a < b ? a + '|' + b : b + '|' + a; };
const sameDiscretization = (ma, mb) => { const A = new Set(ma.segs.map(segKey)), B = new Set(mb.segs.map(segKey)); return A.size === B.size && [...A].every(k => B.has(k)); };
// A3 (and M-ORI, L-A3): the port currents of the reversed fixture, sign-corrected, against the original, for the stock
// and the candidate; a changed discretization is reported apart, not gated (as the fork's preregistration had it)
function reversal(rec, fx, byId, rv, gate) {
  const base = byId[rv.state], rfx = reversedFixture(fx, rv.wire);
  const terms = base.st.terms.map((t, k) => (rfx.flip[k] < 0 && t.kind === 'drive' ? F.drv(-t.mag, t.phase) : t));
  const rr = stockState(rfx, terms), same = sameDiscretization(base.rs.mesh, rr.mesh);
  const flipI = (I, k) => [rfx.flip[k] * I[0], rfx.flip[k] * I[1]];
  const dS = maxDiff(rr.ports.map((p, k) => flipI(p.I, k)), base.rs.ports.map(p => p.I)) / peak(base.rs.ports.map(p => p.I));
  const rc = core.solve({ model: rfx.model, f: rfx.f, ports: rfx.ports, states: [{ id: rv.state + '-rev', terms }], opts: Object.assign({}, fx.opts || {}) });
  const out = { sameDiscretization: same, stock: dS };
  if (rc && rc.ok) out.candidate = maxDiff(rc.states[0].I.map(flipI), base.cs.I) / peak(base.cs.I);
  rec.reversal = Object.assign(rec.reversal || {}, { [gate + ':' + rv.state]: out });
  if (!same) { rec.notes.push(gate + ' ' + rv.state + ': the reversed wire changes the physical discretization; reported apart, not gated'); return; }
  rec.gate(gate, rv.state + ':reversal:stock', dS <= G.reversal, dS, G.reversal, 'stock: wire ' + (rv.wire + 1) + ' reversed, port currents sign-corrected');
  if (!rc || !rc.ok) { rec.gate(gate, rv.state + ':reversal:candidate', false, refusalOf(rc), G.reversal); return; }
  // the reversed port runs the other way, by the candidate's own polarity rule (engine.js rounds a slanted wire's unit
  // vector: 0.6000000000000001 for 0.6)
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const att = rfx.ports.every((p, k) => !p.dir || dot(rc.ports[k].dir, p.dir) >= 1 - F.FROZEN_LIMITS.dirTol);
  rec.gate(gate, rv.state + ':reversal:candidate', out.candidate <= G.reversal && att, { d: out.candidate, attachment: att }, G.reversal, 'candidate: wire ' + (rv.wire + 1) + ' reversed, port currents sign-corrected, port direction');
}

/* ---------- controls: A3 sign, A4 short dipole, A5 image ---------- */
// +1 V at the dipole: R > 0, Re I > 0, W > 0 (the fork also asked broadside ≫ endfire, a pattern: not here)
function signCheck(fx) {
  const rec = recorder('A3-sign-' + fx.id), st = fx.states.find(s => s.id === 'U1');
  const rs = stockState(fx, st.terms), p = rs.ports[0];
  rec.gate('A3', 'stock', p.R > 0 && p.I[0] > 0 && p.P > 0, { R: p.R, Ire: p.I[0], P: p.P }, 'R > 0, Re I > 0, W > 0');
  const c = solveC(fx, [st]);
  if (!c || !c.ok) { rec.gate('A3', 'candidate', false, refusalOf(c)); return rec; }
  const s = c.states[0];
  rec.gate('A3', 'candidate', s.Z[0][0] > 0 && s.I[0][0] > 0 && s.work.source > 0, { R: s.Z[0][0], Ire: s.I[0][0], W: s.work.source }, 'R > 0, Re I > 0, W > 0');
  return rec;
}
// the 1 m dipole at 14.175 MHz: R within 10 % of 20π²(L/λ)², X < −100 R (the fork's gain bound needs a pattern: not here)
function shortDipole() {
  const fx = F.SHORT_DIPOLE, rec = recorder(fx.id);
  const lambda = MM.lambdaOf(fx.f), L = 1, Rth = 20 * Math.PI * Math.PI * Math.pow(L / lambda, 2), S = G.shortDipole, st = fx.states[0];
  const ok = (R, X) => Math.abs(R / Rth - 1) <= S.rTol && X < -S.xOverR * R;
  const rs = stockState(fx, st.terms), p = rs.ports[0];
  rec.gate('A4', 'stock', ok(p.R, p.X), { R: p.R, X: p.X, Rth }, { rTol: S.rTol, xOverR: S.xOverR });
  const c = solveC(fx, [st]);
  if (!c || !c.ok) { rec.gate('A4', 'candidate', false, refusalOf(c)); return rec; }
  const s = c.states[0];
  rec.gate('A4', 'candidate', ok(s.Z[0][0], s.Z[0][1]), { R: s.Z[0][0], X: s.Z[0][1], Rth }, { rTol: S.rTol, xOverR: S.xOverR });
  return rec;
}
// the dipole over perfect ground (F1P, U1) against the free-space dipole and its antiphase image wire (IMG): port
// current (the fork also compared the half currents of the upper wire: not here)
function imageCheck(pecFx, imgFx) {
  const rec = recorder('A5-' + pecFx.id);
  const rp = stockState(pecFx, pecFx.states[0].terms), ri = stockState(imgFx, imgFx.states[0].terms);
  const dS = cabs(csub(rp.ports[0].I, ri.ports[0].I)) / cabs(rp.ports[0].I);
  rec.gate('A5', 'stock', dS <= G.image, dS, G.image, 'PEC against the free-space image pair: port current');
  const cp = solveC(pecFx, [pecFx.states[0]]), ci = solveC(imgFx, imgFx.states);
  if (!cp || !cp.ok || !ci || !ci.ok) { rec.gate('A5', 'candidate', false, refusalOf(cp && cp.ok ? ci : cp)); return rec; }
  const dC = cabs(csub(cp.states[0].I[0], ci.states[0].I[0])) / cabs(cp.states[0].I[0]);
  rec.gate('A5', 'candidate', dC <= G.image, dC, G.image, 'PEC against the free-space image pair: port current');
  return rec;
}

/* ---------- RCW: the recorded close-wire defect ---------- */
// validation/close-wire-passivity.md: two parallel wires 5 cm apart, 20 and 80 segments. This repository's engine.js
// now warns about that mesh (buildMesh): the candidate refuses it at the mesh stage. The two neighbours (80/80 at
// 5 cm, 20/80 at 1 m) stay passive and accepted.
function closeWire() {
  const rec = recorder('RCW');
  const bad = solveC(F.RCW.bad, F.RCW.bad.states), ok = solveC(F.RCW.ok, F.RCW.ok.states), one = solveC(F.RCW.oneMetre, F.RCW.oneMetre.states);
  const stockBad = MM.solve(F.stockModel(F.RCW.bad, F.RCW.bad.states[0].terms), F.RCW.bad.f);
  rec.gate('RCW', 'bad:stock-warning', stockBad.warnings.length > 0, stockBad.warnings, 'a warning', 'the stock solve of the defect mesh warns');
  rec.gate('RCW', 'bad:candidate', bad && !bad.ok && bad.refused.stage === 'mesh' && bad.refused.code === 'mesh-warning', bad && bad.ok ? 'accepted' : refusalOf(bad), 'mesh/mesh-warning');
  for (const [k, c] of [['ok', ok], ['one-metre', one]]) {
    if (!c || !c.ok) { rec.gate('RCW', k + ':candidate', false, refusalOf(c), 'accepted, passive'); continue; }
    rec.gate('RCW', k + ':candidate', c.diag.passivity.checked && c.diag.passivity.pass && c.diag.passivity.min > 0, c.diag.passivity.min, '> 0', 'accepted and passive');
  }
  return rec;
}

/* ---------- refusals (E7) ---------- */
function refusal(rc) {
  const rec = recorder('E7-' + rc.id);
  const out = core.solve(rc.input());
  const r = out && out.refused, cnt = (out && out.counters) || {};
  // no work past the refusing stage: admission before any mesh, mesh before any solve, matrix after the one solve
  const noWork = rc.stage === 'admission' ? cnt.meshes === 0 && cnt.solves === 0 : rc.stage === 'mesh' ? cnt.solves === 0 : rc.stage === 'matrix' ? cnt.solves === 1 : true;
  rec.gate('E7', rc.id, !!(out && !out.ok && r && rc.codes.includes(r.code) && r.stage === rc.stage && noWork),
    out && !out.ok ? { code: r && r.code, stage: r && r.stage, why: r && r.why, detail: r && r.detail, counters: cnt } : 'accepted', { codes: rc.codes, stage: rc.stage });
  return rec;
}

/* ================= S2 ================= */
const stateOf = (fx, id) => { const s = fx.states.find(x => x.id === id); if (!s || !s.terms) throw new Error(fx.id + ': no state ' + id); return s; };
// L: the fixture's own label, by group
function fixtureLabel(rec, fx, cand) {
  const want = F.ENVELOPE_OF[fx.group];
  if (!cand || !cand.ok) { rec.gate('L', null, false, refusalOf(cand), want); return; }
  rec.gate('L', null, cand.qualified === true && cand.envelope === want && cand.unqualifiedCodes.length === 0, { qualified: cand.qualified, envelope: cand.envelope, codes: cand.unqualifiedCodes }, want, 'the fixture\'s envelope');
}
// M-ATT: each port at a ground contact of the stock mesh: one segment, one unknown across, the wire's end node, the
// declared point and polarity, and the mesh with and without the ports identical
function attachGate(rec, fx, cand) {
  if (!cand || !cand.ok) { rec.gate('M-ATT', null, false, refusalOf(cand), 'an answer'); return; }
  const mWith = MM.buildMesh(F.stockModel(fx, fx.ports.map(() => F.SHORT)), fx.f), mNo = MM.buildMesh(fx.model, fx.f), same = sameMeshS(mWith, mNo);
  fx.ports.forEach((p, k) => {
    const cp = cand.ports[k], nodeId = stockNode(mWith, p.at), node = mWith.nodes[nodeId], list = mWith.wireSegs[wireOf(p)];
    const endNode = /b$/.test(p.at) ? mWith.segs[list[0]].n0 : mWith.segs[list[list.length - 1]].n1;
    const across = mWith.bases.filter(b => b.node === nodeId);
    const v = { kind: cp.kind, ground: node && node.ground, incident: node && node.inc.length, unknowns: across.length, halfBasis: across.length === 1 && across[0].b === null,
      node: cp.node, stockNode: nodeId, endNode, point: cp.point, dir: cp.dir, sameMesh: same };
    rec.gate('M-ATT', p.id, cp.kind === 'ground' && node && node.ground === true && node.inc.length === 1 && v.halfBasis && nodeId === endNode && cp.node === nodeId &&
      exact(cp.point, p.point) && exact(node.p, p.point) && exact(cp.dir, p.dir) && same, v, 'exact',
      'ground contact, one segment, one half-basis, the end node of the wire, declared point and polarity, the mesh with and without the ports identical');
  });
}
// M-SIGN: +1 V at a monopole: R > 0, Re I > 0, W > 0 into the antenna (the fork's pattern part: not here)
function signGate(rec, fx) {
  for (const id of fx.s2.sign) {
    const st = stateOf(fx, id), q = st.terms.findIndex(t => t.kind === 'drive' && t.mag === 1 && t.phase === 0);
    const rs = stockState(fx, st.terms), p = rs.ports[q];
    rec.gate('M-SIGN', id + ':stock', p.R > 0 && p.I[0] > 0 && p.P > 0, { R: p.R, X: p.X, Ire: p.I[0], P: p.P }, 'R > 0, Re I > 0, W > 0');
    const c = solveC(fx, [st]);
    if (!c || !c.ok) { rec.gate('M-SIGN', id + ':candidate', false, refusalOf(c)); continue; }
    const s = c.states[0];
    rec.gate('M-SIGN', id + ':candidate', s.Z[q] !== null && s.Z[q][0] > 0 && s.I[q][0] > 0 && s.work.port[q] > 0,
      { R: s.Z[q] && s.Z[q][0], X: s.Z[q] && s.Z[q][1], Ire: s.I[q][0], W: s.work.port[q] }, 'R > 0, Re I > 0, W > 0');
  }
}
// M-ORI: a monopole written top-down: its ground contact is the e end, its port w<k>e runs downwards
function orientGate(rec, fx) {
  const sid = fx.s2.orient.state, st = stateOf(fx, sid);
  const byId = { [sid]: { st, cs: solveC(fx, [st]).states[0], rs: stockState(fx, st.terms) } };
  reversal(rec, fx, byId, { wire: fx.s2.orient.wire, state: sid }, 'M-ORI');
  const rfx = reversedFixture(fx, fx.s2.orient.wire), rc = solveC(rfx, [{ id: 'Z', terms: rfx.ports.map(() => F.SHORT) }]);
  const att = !!(rc && rc.ok) && rfx.ports.every((p, k) => rc.ports[k].kind === 'ground' && exact(rc.ports[k].dir, p.dir) && exact(rc.ports[k].point, p.point));
  rec.gate('M-ORI', sid + ':attachment', att, rc && rc.ok ? rc.ports.map(p => ({ at: p.at, kind: p.kind, dir: p.dir })) : refusalOf(rc), 'ground contact at the e end, polarity downwards');
}
// M-IMG: perfect ground against its explicit image (the free-space dipole pair at twice the voltage): port currents
// equal (the fork also compared the upper-half currents and the flux: not here); Z_mono against Z_dip/2 reported
function imageGate(rec, fx) {
  const ifx = F.fxById('M2IMG-' + fx.mesh + '-' + fx.f), out = [];
  if (!ifx) { rec.gate('M-IMG', null, false, 'no image fixture for ' + fx.id); return; }
  for (const sid of fx.s2.image) {
    const st = stateOf(fx, sid), ist = stateOf(ifx, sid);
    const twice = st.terms.every((t, k) => { const u = ist.terms[k]; if (t.kind !== 'drive') return u.kind === t.kind; const a = F.phasor(t), b = F.phasor(u); return u.kind === 'drive' && b[0] === 2 * a[0] && b[1] === 2 * a[1]; });
    const rp = stockState(fx, st.terms), ri = stockState(ifx, ist.terms), Ip = rp.ports.map(p => p.I);
    const dS = maxDiff(Ip, ri.ports.map(p => p.I)) / peak(Ip);
    rec.gate('M-IMG', sid + ':stock', twice && dS <= G.image, { dI: dS, twice }, G.image, 'stock: PEC monopoles against the free-space dipoles at 2V: port currents');
    const cp = solveC(fx, [st]), ci = solveC(ifx, [ist]);
    if (!cp || !cp.ok || !ci || !ci.ok) { rec.gate('M-IMG', sid + ':candidate', false, refusalOf(cp && cp.ok ? ci : cp)); continue; }
    const a = cp.states[0], b = ci.states[0], dC = maxDiff(a.I, b.I) / peak(a.I);
    rec.gate('M-IMG', sid + ':candidate', twice && dC <= G.image, { dI: dC }, G.image, 'candidate: the same');
    out.push({ state: sid, Zrel: a.Z.map((z, k) => (z && b.Z[k] ? cabs(csub(z, [b.Z[k][0] / 2, b.Z[k][1] / 2])) / cabs(z) : null)), Zmono: a.Z, ZdipHalf: b.Z.map(z => (z ? [z[0] / 2, z[1] / 2] : null)) });
  }
  rec.image = out;
}
// E8: a port removed is a shorted gap: four ports against five with the fifth shorted
function e8Gate(rec, fx) {
  const ids = fx.s2.e8, five = F.fxById('P5-' + fx.mesh + '-' + fx.f);
  if (!five) { rec.gate('E8', null, false, 'no five-port fixture for ' + fx.id); return; }
  const fx5 = { id: fx.id + '-as5', model: fx.model, f: fx.f, ports: F.copy(five.ports), medium: fx.medium };
  const s4 = ids.map(id => stateOf(fx, id)), s5 = s4.map(s => ({ id: s.id, terms: s.terms.concat([F.SHORT]) }));
  const c4 = solveC(fx, s4), c5 = solveC(fx5, s5);
  if (!c4 || !c4.ok || !c5 || !c5.ok) { rec.gate('E8', null, false, refusalOf(c4 && c4.ok ? c5 : c4)); return; }
  const y = c4.Y.every((row, i) => row.every((z, j) => z[0] === c5.Y[i][j][0] && z[1] === c5.Y[i][j][1]));
  rec.gate('E8', 'Y', y, y ? 'identical' : 'differs', 'exact', 'candidate: the four-port Y is the leading block of the five-port Y');
  s4.forEach((s, k) => {
    const a = c4.states[k], b = c5.states[k];
    const ok = exactZ(a.I, b.I.slice(0, 4)) && exactZ(a.V, b.V.slice(0, 4)) && exact(a.work.port, b.work.port.slice(0, 4)) && a.work.source === b.work.source;
    rec.gate('E8', s.id, ok, ok ? 'identical' : { dI: maxDiff(a.I, b.I.slice(0, 4)) }, 'exact', 'candidate: four ports against five with the fifth shorted');
    const r4 = stockState(fx, s.terms), r5 = stockState(fx5, s5[k].terms);
    const okS = exactZ(r4.ports.map(p => p.I), r5.ports.slice(0, 4).map(p => p.I)) && r4.Pin === r5.Pin;
    rec.gate('E8', s.id + ':stock', okS, okS ? 'identical' : 'differs', 'exact', 'stock: no source against a 0 V source at w5c');
  });
}
// L-STAMP, L-MESH: the fixed load at the strict centre node of w4 (an interior node of w4 only), R and X exact, not in a
// port gap; the mesh with the load and the ports = the unloaded geometry's
function stampGate(rec, fx, cand) {
  if (!cand || !cand.ok) { rec.gate('L-STAMP', null, false, refusalOf(cand)); return; }
  const mWith = MM.buildMesh(F.stockModel(fx, fx.ports.map(() => F.SHORT)), fx.f), nodeId = stockNode(mWith, 'w4c'), node = mWith.nodes[nodeId];
  const fl = cand.fixedLoads, RX = fx.fixedRX;
  const v = { fixedLoads: fl, stockNode: nodeId, node: node && node.p, incident: node ? node.inc.map(e => mWith.segs[e.seg].wire) : null, portNodes: cand.ports.map(p => p.node) };
  rec.gate('L-STAMP', null, fl.length === 1 && fl[0].index === 0 && fl[0].node === nodeId && fl[0].R === RX[0] && fl[0].X === RX[1] && fl[0].port === null &&
    !!node && exact(node.p, F.W4_CENTRE) && node.inc.length === 2 && node.inc.every(e => mWith.segs[e.seg].wire === 3) && !cand.ports.some(p => p.node === nodeId), v, 'exact',
    'one load, R and X exactly, at the centre node of w4 (an interior node of w4 only), not in a port gap');
  const mNo = MM.buildMesh(Object.assign({}, fx.model, { loads: [] }), fx.f);
  rec.gate('L-MESH', null, sameMeshS(mWith, mNo), { N: [mWith.bases.length, mNo.bases.length], segs: [mWith.segs.length, mNo.segs.length] }, 'identical', 'the mesh with the load and the ports = the unloaded geometry');
}
// the class 3 controls with unchanged geometry: L-SUB0 (a 0 Ω fixed load against none), L-PORT (the fixed load against
// a fourth port terminated in the same impedance), L-UNL (reported: what the load does)
const CTRL_IDS = ['U1', 'D1', 'LOAD', 'SHORTL'];
function classThreeControls(ctl, fxL) {
  const rec = recorder('s2-F3-controls-' + ctl.of), U = ctl.unloaded, Z = ctl.zero, P = ctl.portSub, RX = fxL.fixedRX;
  const pick = (fx, list) => list.map(id => stateOf(fx, id));
  const ids0 = CTRL_IDS.concat(['ZERO']);
  const cU = solveC(U, pick(U, ids0)), cZ = solveC(Z, pick(Z, ids0)), cL = solveC(fxL, pick(fxL, CTRL_IDS)), cP = solveC(P, pick(P, CTRL_IDS));
  if (![cU, cZ, cL, cP].every(c => c && c.ok)) { rec.gate('L-SUB0', null, false, [cU, cZ, cL, cP].map(c => (c && c.ok ? 'ok' : refusalOf(c)))); return rec; }
  const hz = cZ.fixedLoads;
  rec.gate('L-SUB0', 'stamp', hz.length === 1 && hz[0].R === 0 && hz[0].X === 0 && cZ.N === cU.N, { fixedLoads: hz, N: [cZ.N, cU.N] }, 'R 0, X 0, same N');
  const effect = {};
  ids0.forEach((id, k) => {
    const a = cZ.states[k], b = cU.states[k];
    const ok = exactZ(a.I, b.I) && exact(a.work.port, b.work.port) && a.work.source === b.work.source;
    rec.gate('L-SUB0', id, ok, ok ? 'identical' : { dI: maxDiff(a.I, b.I) }, 'exact', 'candidate: a 0 Ω fixed load against no load');
    const sZ = stockState(Z, stateOf(Z, id).terms), sU = stockState(U, stateOf(U, id).terms);
    const okS = exactZ(sZ.ports.map(p => p.I), sU.ports.map(p => p.I)) && sZ.Pin === sU.Pin && sZ.fixedWork.length === 1 && sZ.fixedWork[0] === 0;
    rec.gate('L-SUB0', id + ':stock', okS, okS ? 'identical' : 'differs', 'exact', 'stock: a stamped 0 Ω load against no load');
  });
  CTRL_IDS.forEach((id, k) => {
    const l = cL.states[k], p = cP.states[k], cls = 'load';
    const sL = stockState(fxL, stateOf(fxL, id).terms), sP = stockState(P, stateOf(P, id).terms);
    const pk = peak(l.I), dI = maxDiff(l.I, p.I.slice(0, 3)), limI = G.absI + relOf(cls) * pk;
    const limW = G.absW + relOf(cls) * Math.max(l.work.apparent, p.work.apparent);
    const dW = Math.max(Math.abs(l.work.source - p.work.source), ...l.work.port.map((w, q) => Math.abs(w - p.work.port[q])), Math.abs(sL.fixedWork[0] - p.work.load[3]));
    const dG = Math.abs(sL.fixed[0].I - cabs(p.I[3]));
    rec.gate('L-PORT', id, dI <= limI && dW <= limW && dG <= limI, { dI, dW, dGap: dG }, { limI, limW },
      'candidate: the fixed load against port P4 at w4c terminated in ' + RX[0] + (RX[1] < 0 ? ' − j' + -RX[1] : ' + j' + RX[1]) + ' Ω; its work and |I| against the stock loss.loads of the fixed load');
    const okP = exactZ(sL.ports.map(q => q.I), sP.ports.slice(0, 3).map(q => q.I)) && sL.fixed[0].I === sP.ports[3].load.I;
    rec.gate('L-PORT', id + ':stock', okP, okP ? 'identical' : 'differs', 'exact', 'stock: the model load against a 0 V source with the same load as a port load');
    const u = cU.states[k];
    effect[id] = { portCurrentChangeRel: maxDiff(l.I, u.I) / peak(u.I), fixedLoadWorkStock: sL.fixedWork[0], sourceWorkLoaded: l.work.source, sourceWorkUnloaded: u.work.source };
  });
  rec.unloadedEffect = effect;
  return rec;
}
// one S2 fixture: the S1 gates, its label, the gates of its class
function runS2Fixture(fx) {
  const rec = runFixture(fx);
  rec.s2class = fx.s2class;
  const s2 = fx.s2 || {};
  const cand = solveC(fx, [{ id: 'Z', terms: fx.ports.map(() => F.SHORT) }]);
  fixtureLabel(rec, fx, cand);
  if (s2.attach) attachGate(rec, fx, cand);
  if (s2.sign) signGate(rec, fx);
  if (s2.orient) orientGate(rec, fx);
  if (s2.image) imageGate(rec, fx);
  if (s2.e8) e8Gate(rec, fx);
  if (s2.stamp) stampGate(rec, fx, cand);
  if (s2.revLoaded) {
    const st = stateOf(fx, s2.revLoaded.state);
    reversal(rec, fx, { [st.id]: { st, cs: solveC(fx, [st]).states[0], rs: stockState(fx, st.terms) } }, s2.revLoaded, 'L-A3');
  }
  return rec;
}

/* ---------- output ---------- */
function plain(v) {
  if (v instanceof Float64Array || v instanceof Int32Array) return Array.from(v);
  if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) if (typeof v[k] !== 'function') o[k] = plain(v[k]); return o; }
  return v;
}
function write(name, rec) {
  const dir = process.env.SW_MULTIPORT_RESULTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name.replace(/[^A-Za-z0-9._-]/g, '_') + '.json'), JSON.stringify(plain(rec), null, 1));
}
const failed = rec => rec.gates.filter(g => !g.pass);

module.exports = { recorder, refusalOf, describe, stockState, stockY, stockTerminal, stockNode, sameMeshS, runFixture, runS2Fixture, classThreeControls, signCheck, shortDipole,
  imageCheck, closeWire, refusal, reversedFixture, fixtureLabel, write, failed, plain, cabs, csub, maxDiff, peak, exactZ, MM };
