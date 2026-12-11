/* Sommerwire multiport qualification: the port-network candidate, on the source matrix the solver already computes.
 * Validation only: nothing in the app loads this file. The contract is README.md beside it.
 *
 * One call (model, frequency, port set): the ports become stock series sources at their positions, and one ordinary
 * MM.solve(model, f, { zmatrix: true }) returns the short-circuit admittance Y between them (engine.js sourceMatrix:
 * one fill, one factorization, a unit right-hand side per source; for one port, the source current at 1 V). Nothing in
 * engine.js or index.html is changed or copied. A state is a reduction on that port network (drive and short: known
 * voltage; open: I = 0; load: V = −Z_L I), done here with compensated arithmetic and a small local LU. Only port
 * quantities are computed: voltages, currents, works and impedances at the ports. The antenna currents, fields and the
 * work of fixed model loads of a state are what an ordinary Calculate of that state gives; they are not recomputed
 * here. Nothing is symmetrized, clipped or rounded; what cannot be given is returned as unavailable with the reason. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
require(path.join(ROOT, 'engine.js'));
const MM = globalThis.MM;

const VERSION = 'sw-multiport-upstream/1';
const CAPS = Object.freeze({ ports: 6, wires: 16, states: 64, segPerWire: 400, autoSegBound: 6400, leaves: 20000, unknowns: 800 });
const LIMITS = Object.freeze({ cond: 1e10, passivity: 1e-10, reciprocityFlag: 1e-8, workRel: 1e-9, pointTol: 1e-9, dirTol: 1e-12, loadRel: 1e-10 });
const FLOORS = Object.freeze({ absI: 1e-12, relI: 1e-10, absV: 1e-12, relV: 1e-10 });
// warnings of the solve that do not stop a call: over real ground (admitted only unqualified) the stock switches a model
// with an earthed wire to the perfect mirror and says so; a negative feed resistance can only come from the one-port
// extraction drive (1 V), where it means Re Y11 < 0, which the passivity check below refuses by name
const GROUND_WARNING = /^Wires touching the ground \(/;
const NEGATIVE_FEED = /^Negative feed resistance:/;
const SPEC = /^w([1-9]\d*)([bce])$/;
const KINDS = new Set(['drive', 'short', 'open', 'load']);
const WHERE = { b: 0, c: 1, e: 2 };
const SEG_DEFAULT = { dm1: 400, dm2: 40, sc: 2, ec: 1 };
// the fields of the page's numeric model (index.html numericModel()); the radio side, boom, insulation and lines are
// refused by name, any other field is refused rather than ignored
const MODEL_KEYS = new Set(['name', 'freq', 'wires', 'sources', 'loads', 'xfmr', 'tuner', 'tls', 'boom', 'feed', 'ins', 'seg', 'ground', 'material', 'z0']);
const OPT_KEYS = new Set(['unqualified']);
const now = () => performance.now();
let ENGINE_SHA = null;
function provenance() {
  if (!ENGINE_SHA) ENGINE_SHA = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'engine.js'))).digest('hex');
  return { engineSha256: ENGINE_SHA, path: 'MM.solve(model, f, { zmatrix: true })' };
}

class Refusal extends Error { constructor(stage, code, why, detail) { super(why); this.stage = stage; this.code = code; this.detail = detail || null; } }
const refuse = (stage, code, why, detail) => { throw new Refusal(stage, code, why, detail); };

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = v => typeof v === 'number' && Number.isFinite(v);
const cabs = z => Math.hypot(z[0], z[1]);
// a drive phasor exactly as engine.js solve() forms a source (peak volts, exp(+jωt))
const phasor = (mag, phaseDeg) => { const ph = (+phaseDeg || 0) * Math.PI / 180, m = +mag; return [m * Math.cos(ph), m * Math.sin(ph)]; };

// the size of the input: every value visited (arrays, objects and leaves; a shared reference counts each time it is
// reached), with an early stop, so a huge, deeply shared or cyclic input is refused after at most `limit` steps
function valuesOver(v, limit) {
  let n = 0;
  const stack = [v];
  while (stack.length) {
    const x = stack.pop();
    if (++n > limit) return true;
    if (x && typeof x === 'object') {
      const kids = Array.isArray(x) ? x : Object.values(x);
      if (kids.length > limit - n - stack.length) return true;
      for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
    }
  }
  return false;
}

/* ---------- admission: no mesh, no matrix ---------- */
function admit(input) {
  if (!isObj(input) || !isObj(input.model) || !Array.isArray(input.ports) || !Array.isArray(input.states) || !Array.isArray(input.model.wires))
    refuse('admission', 'bad-input', 'The input needs a model with wires, a list of ports and a list of states.');
  const { model, ports, states } = input, opts = input.opts === undefined ? {} : input.opts;
  if (model.wires.length > CAPS.wires) refuse('admission', 'budget', 'The model has ' + model.wires.length + ' wires; at most ' + CAPS.wires + '.');
  if (ports.length > CAPS.ports) refuse('admission', 'budget', ports.length + ' ports; at most ' + CAPS.ports + '.');
  if (states.length > CAPS.states) refuse('admission', 'budget', states.length + ' states; at most ' + CAPS.states + '.');
  if (!model.wires.length || !ports.length || !states.length) refuse('admission', 'bad-input', 'At least one wire, one port and one state are needed.');
  if (valuesOver(input, CAPS.leaves)) refuse('admission', 'budget', 'The input has more than ' + CAPS.leaves + ' values (arrays, objects and numbers counted).');
  if (!isObj(opts)) refuse('admission', 'bad-input', 'opts must be an object.');
  const badOpt = Object.keys(opts).find(k => !OPT_KEYS.has(k));
  if (badOpt) refuse('admission', 'bad-input', 'opts.' + badOpt + ' is not an option of this candidate (only opts.unqualified).');
  const f = input.f;
  if (typeof f !== 'number') refuse('admission', 'bad-input', 'The frequency is not a number.');
  if (!Number.isFinite(f)) refuse('admission', 'non-finite', 'The frequency is not finite.');
  if (!(f > 0)) refuse('admission', 'bad-input', 'The frequency must be positive.');
  const unq = opts.unqualified === true;
  if (model.sources !== undefined && !Array.isArray(model.sources)) refuse('admission', 'bad-input', 'model.sources must be a list.');
  if (model.sources && model.sources.length) refuse('admission', 'model-sources', 'The model has its own sources; the drive is declared on the ports.');
  if (model.tls !== undefined && !Array.isArray(model.tls)) refuse('admission', 'bad-input', 'model.tls must be a list.');
  if (model.tls && model.tls.length) refuse('admission', 'unsupported-network', 'Transmission lines join the ports into one network; the source matrix is not defined with them (engine.js sourceMatrix).');
  for (const k of ['boom', 'ins', 'feed', 'xfmr', 'tuner']) if (model[k] !== undefined && model[k] !== null) refuse('admission', 'unsupported-model', 'model.' + k + ' is not part of this candidate.');
  const unknown = Object.keys(model).filter(k => !MODEL_KEYS.has(k) && model[k] !== undefined);
  if (unknown.length) refuse('admission', 'unsupported-model', 'The model has a field this candidate does not know (' + unknown.slice(0, 3).join(', ') + '); it is refused rather than ignored.');
  const mat = model.material === undefined ? 0 : model.material;
  if (!fin(mat)) refuse('admission', 'non-finite', 'The wire material is not a number.');
  if ((mat | 0) !== 0 && !unq) refuse('admission', 'unsupported-model', 'A lossy conductor (material ' + mat + ') is not qualified: admitted only with opts.unqualified.');
  const g = model.ground === undefined ? { type: 0 } : model.ground;
  if (!isObj(g) || ![0, 1, 2].includes(g.type)) refuse('admission', 'bad-input', 'ground.type must be 0, 1 or 2.');
  if (g.type === 2 && !unq) refuse('admission', 'unqualified-ground', 'Real ground is not qualified: admitted only with opts.unqualified.');
  if (g.type > 0 && g.height !== undefined && !fin(g.height)) refuse('admission', 'non-finite', 'The ground height is not finite.');
  const segCfg = Object.assign({}, SEG_DEFAULT, model.seg === undefined ? {} : model.seg);
  if (model.seg !== undefined && !isObj(model.seg)) refuse('admission', 'bad-input', 'model.seg must be an object.');
  for (const k of ['dm1', 'dm2', 'sc', 'ec']) if (!fin(segCfg[k]) || !(segCfg[k] > 0)) refuse('admission', 'bad-input', 'model.seg.' + k + ' must be a positive number.');
  // wires and a bound on the segments, before any mesh is built
  const lambda = MM.lambdaOf(f);
  let bound = 0;
  model.wires.forEach((w, i) => {
    if (!isObj(w)) refuse('admission', 'bad-input', 'Wire ' + (i + 1) + ' is not an object.');
    for (const k of ['x1', 'y1', 'z1', 'x2', 'y2', 'z2', 'r', 'seg']) {
      if (typeof w[k] !== 'number') refuse('admission', 'bad-input', 'Wire ' + (i + 1) + ' ' + k + ' is not a number.');
      if (!Number.isFinite(w[k])) refuse('admission', 'non-finite', 'Wire ' + (i + 1) + ' ' + k + ' is not finite.');
    }
    if (!(w.r > 0)) refuse('admission', 'bad-input', 'Wire ' + (i + 1) + ' needs a positive radius.');
    if (Math.abs(w.seg) > CAPS.segPerWire) refuse('admission', 'budget', 'Wire ' + (i + 1) + ' asks for ' + w.seg + ' segments; at most ' + CAPS.segPerWire + '.');
    const mode = w.seg | 0;
    if (mode > 0) bound += mode + 1;
    else {
      const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1, w.z2 - w.z1), dmax = lambda / segCfg.dm2;
      const dmin = Math.min(dmax, Math.max(lambda / (segCfg.sc * segCfg.dm1), 2 * w.r));
      bound += Math.ceil(2 * L / dmin) + 2;
    }
    if (!(bound <= CAPS.autoSegBound)) refuse('admission', 'budget', 'The wires would make more than ' + CAPS.autoSegBound + ' segments.');
  });
  // fixed model loads: type 1 (R + jX) only, finite and passive
  const loads = model.loads === undefined ? [] : model.loads;
  if (!Array.isArray(loads)) refuse('admission', 'bad-input', 'model.loads must be a list.');
  loads.forEach((ld, i) => {
    if (!isObj(ld) || typeof ld.pos !== 'string') refuse('admission', 'bad-input', 'Load ' + (i + 1) + ' needs a position.');
    if (ld.type !== 1) refuse('admission', 'unsupported-load', 'Load ' + (i + 1) + ' is type ' + ld.type + '; only R + jX loads (type 1) are taken.');
    for (const k of ['R', 'X']) {
      if (ld[k] === undefined) continue;
      if (typeof ld[k] !== 'number') refuse('admission', 'bad-input', 'Load ' + (i + 1) + ' ' + k + ' is not a number.');
      if (!Number.isFinite(ld[k])) refuse('admission', 'non-finite', 'Load ' + (i + 1) + ' ' + k + ' is not finite.');
    }
    if ((+ld.R || 0) < 0) refuse('admission', 'non-passive-termination', 'Load ' + (i + 1) + ' has a negative resistance.');
  });
  // ports
  const ids = new Set(), ats = new Set();
  const P = ports.map((p, k) => {
    if (!isObj(p) || typeof p.id !== 'string' || !p.id || ids.has(p.id)) refuse('admission', 'bad-input', 'Port ' + (k + 1) + ' needs a unique id.');
    ids.add(p.id);
    const m = typeof p.at === 'string' ? SPEC.exec(p.at) : null;
    if (!m || +m[1] > model.wires.length) refuse('admission', 'unresolved', 'Port ' + p.id + ' (' + p.at + ') names no wire position (w<wire><b|c|e>).');
    if (ats.has(p.at)) refuse('admission', 'duplicate', 'Two ports at ' + p.at + '.');
    ats.add(p.at);
    const vec = (v, what) => {
      if (v === undefined) return null;
      if (!Array.isArray(v) || v.length !== 3 || !v.every(x => typeof x === 'number')) refuse('admission', 'bad-input', 'Port ' + p.id + ' ' + what + ' must be three numbers.');
      if (!v.every(Number.isFinite)) refuse('admission', 'non-finite', 'Port ' + p.id + ' ' + what + ' is not finite.');
      return v.slice();
    };
    const point = vec(p.point, 'point'), dir = vec(p.dir, 'dir');
    if (dir && Math.abs(Math.hypot(dir[0], dir[1], dir[2]) - 1) > LIMITS.dirTol) refuse('admission', 'bad-input', 'Port ' + p.id + ' dir is not a unit vector.');
    return { user: k, id: p.id, at: p.at, wire: +m[1] - 1, where: m[2], point, dir };
  });
  // the physical order (wire, then b, c, e): the sources of the solve and every sum over ports run in this order
  const canon = P.slice().sort((a, b) => a.wire - b.wire || WHERE[a.where] - WHERE[b.where]);
  const toCanon = new Array(P.length);
  canon.forEach((p, c) => { toCanon[p.user] = c; });
  // states
  const sids = new Set();
  const S = states.map((s, k) => {
    if (!isObj(s) || typeof s.id !== 'string' || !s.id || sids.has(s.id)) refuse('admission', 'bad-input', 'State ' + (k + 1) + ' needs a unique id.');
    sids.add(s.id);
    if (!Array.isArray(s.terms) || s.terms.length !== P.length) refuse('admission', 'bad-term', 'State ' + s.id + ' needs one termination per port.');
    const terms = s.terms.map((t, p) => {
      if (!isObj(t) || !KINDS.has(t.kind)) refuse('admission', 'bad-term', 'State ' + s.id + ', port ' + P[p].id + ': the termination must be drive, short, open or load.');
      if (t.kind === 'drive') {
        if (typeof t.mag !== 'number' || typeof t.phase !== 'number') refuse('admission', 'bad-term', 'State ' + s.id + ', port ' + P[p].id + ': a drive needs mag and phase numbers.');
        if (!Number.isFinite(t.mag) || !Number.isFinite(t.phase)) refuse('admission', 'non-finite', 'State ' + s.id + ', port ' + P[p].id + ': the drive is not finite.');
        return { kind: 'drive', mag: t.mag, phase: t.phase };
      }
      if (t.kind === 'load') {
        if (typeof t.R !== 'number' || typeof t.X !== 'number') refuse('admission', 'bad-term', 'State ' + s.id + ', port ' + P[p].id + ': a load needs R and X numbers.');
        if (!Number.isFinite(t.R) || !Number.isFinite(t.X)) refuse('admission', 'non-finite', 'State ' + s.id + ', port ' + P[p].id + ': the load is not finite.');
        if (t.R < 0) refuse('admission', 'non-passive-termination', 'State ' + s.id + ', port ' + P[p].id + ': a negative resistance is not a passive termination.');
        return { kind: 'load', R: t.R, X: t.X };
      }
      return { kind: t.kind };
    });
    return { id: s.id, terms };
  });
  return { model, f, ports: P, canon, toCanon, states: S, unq, medium: g.type === 0 ? 'free' : g.type === 1 ? 'pec' : 'real' };
}

/* ---------- mesh stage: the stock mesh with and without the ports, the port attachment; no matrix ---------- */
function sameMesh(a, b) {
  return a.bases.length === b.bases.length && a.segs.length === b.segs.length && a.halves.length === b.halves.length && a.nodes.length === b.nodes.length &&
    a.segs.every((s, i) => { const t = b.segs[i]; return s.wire === t.wire && s.n0 === t.n0 && s.n1 === t.n1 && s.len === t.len && s.a === t.a && s.p0.every((x, c) => x === t.p0[c]) && s.p1.every((x, c) => x === t.p1[c]); });
}
// the mesh node a position names, by the identity of the point MM.portPoint returns (a node's own coordinate array)
function nodeAt(mesh, spec) {
  const pt = MM.portPoint(mesh, spec);
  if (!pt) return -1;
  for (let i = 0; i < mesh.nodes.length; i++) if (mesh.nodes[i].p === pt) return i;
  return -1;
}
function meshStage(adm, counters) {
  const model = adm.model, f = adm.f;
  counters.meshes++;
  const m0 = MM.buildMesh(model, f);
  if (m0.bases.length > CAPS.unknowns) refuse('mesh', 'budget', 'The mesh has ' + m0.bases.length + ' unknowns; at most ' + CAPS.unknowns + '.');
  // the ports as stock series sources, in the canonical order; 0 V each (the matrix does not depend on the drive)
  const withSrc = Object.assign({}, model, { sources: adm.canon.map(p => ({ pos: p.at, phase: 0, mag: 0, ratio: 1 })) });
  counters.meshes++;
  const m1 = MM.buildMesh(withSrc, f);
  if (m1.bases.length > CAPS.unknowns) refuse('mesh', 'budget', 'The mesh has ' + m1.bases.length + ' unknowns; at most ' + CAPS.unknowns + '.');
  if (m1.warnings.length || m0.warnings.length) refuse('mesh', 'mesh-warning', 'The mesh came with a warning: ' + (m1.warnings[0] || m0.warnings[0]));
  if (!sameMesh(m0, m1)) refuse('mesh', 'remesh', 'A port would change the mesh (' + m0.segs.length + ' segments without it, ' + m1.segs.length + ' with it); the candidate never remeshes.');
  // fixed loads: each at a node with a current path
  const fixedInfo = [];
  (model.loads || []).forEach((ld, i) => {
    const node = nodeAt(m1, ld.pos);
    if (node < 0) refuse('mesh', 'fixed-load-unresolved', 'Load ' + (i + 1) + ' (' + ld.pos + ') is not a position on a wire.');
    if (!m1.bases.some(b => b.node === node)) refuse('mesh', 'fixed-load-unresolved', 'Load ' + (i + 1) + ' (' + ld.pos + ') sits on a free wire end.');
    const nd = m1.nodes[node], wire = MM.parsePos(ld.pos).wire;
    fixedInfo.push({ index: i, pos: ld.pos, R: +ld.R || 0, X: +ld.X || 0, wire, node, incident: nd.inc.length, wiresAt: new Set(nd.inc.map(e => m1.segs[e.seg].wire)).size, ground: !!nd.ground });
  });
  // where a wire touches the ground, for the labels only: every node the engine itself marks as a ground contact
  // (engine.js buildMesh: node.ground, within GROUND_CONTACT_TOL of the ground after the height offset), with the
  // wires at it and the wire ends on it (w<k>b: the wire's first node, w<k>e: its last), read from the mesh
  const firstNode = m1.wireSegs.map(l => (l.length ? m1.segs[l[0]].n0 : -1)), lastNode = m1.wireSegs.map(l => (l.length ? m1.segs[l[l.length - 1]].n1 : -1));
  const groundContact = [];
  m1.nodes.forEach((nd, i) => {
    if (!nd.ground) return;
    const wires = [...new Set(nd.inc.map(e => m1.segs[e.seg].wire))].sort((a, b) => a - b), ends = [];
    wires.forEach(w => { if (firstNode[w] === i) ends.push('w' + (w + 1) + 'b'); if (lastNode[w] === i) ends.push('w' + (w + 1) + 'e'); });
    groundContact.push({ node: i, point: nd.p.slice(), wires, ends });
  });
  // ports: an interior node of one wire (c) or a ground contact with one segment (b, e); one unknown across the gap
  const seen = new Map();
  const ports = adm.canon.map(p => {
    const nodeId = nodeAt(m1, p.at);
    if (nodeId < 0) refuse('mesh', 'unresolved', 'Port ' + p.id + ' (' + p.at + ') is not a position on this mesh.');
    const node = m1.nodes[nodeId], wiresAt = new Set(node.inc.map(e => m1.segs[e.seg].wire));
    if (wiresAt.size > 1) refuse('mesh', 'junction', 'Port ' + p.id + ' (' + p.at + ') sits where ' + wiresAt.size + ' wires meet.');
    let kind;
    if (node.ground) {
      if (node.inc.length !== 1 || p.where === 'c') refuse('mesh', 'junction', 'Port ' + p.id + ' (' + p.at + ') is a ground contact with ' + node.inc.length + ' segments.');
      kind = 'ground';
    } else {
      if (node.inc.length === 1) refuse('mesh', 'free-end', 'Port ' + p.id + ' (' + p.at + ') is a free wire end: no current can flow through it.');
      if (node.inc.length !== 2 || p.where !== 'c') refuse('mesh', 'junction', 'Port ' + p.id + ' (' + p.at + ') is not an interior node of one wire.');
      kind = 'centre';
    }
    const across = [];
    m1.bases.forEach((b, i) => { if (b.node === nodeId) across.push(i); });
    if (across.length !== 1) refuse('mesh', 'junction', 'Port ' + p.id + ' (' + p.at + ') has ' + across.length + ' unknowns across its gap.');
    if (seen.has(nodeId)) refuse('mesh', 'coincident', 'Ports ' + seen.get(nodeId) + ' and ' + p.id + ' share one gap.');
    seen.set(nodeId, p.id);
    // the source's reference direction is the direction of the wire's segments (engine.js locate)
    const pt = node.p.slice(), dir = m1.segs[m1.wireSegs[p.wire][0]].dir.slice();
    if (p.point && !(Math.hypot(pt[0] - p.point[0], pt[1] - p.point[1], pt[2] - p.point[2]) <= LIMITS.pointTol))
      refuse('mesh', 'port-point', 'Port ' + p.id + ' resolves to (' + pt.join(', ') + '), not the declared (' + p.point.join(', ') + ').', { resolved: pt, declared: p.point });
    if (p.dir && !(dir[0] * p.dir[0] + dir[1] * p.dir[1] + dir[2] * p.dir[2] >= 1 - LIMITS.dirTol))
      refuse('mesh', 'port-polarity', 'Port ' + p.id + ' runs along (' + dir.join(', ') + '), not the declared (' + p.dir.join(', ') + ').', { resolved: dir, declared: p.dir });
    const inGap = fixedInfo.filter(l => l.node === nodeId).map(l => ({ index: l.index, R: l.R, X: l.X }));
    return Object.assign({}, p, { kind, node: nodeId, nodePoint: pt, segDir: dir, basis: across[0], fixedLoadInGap: inGap.length ? inGap : null });
  });
  // for the labels only: each contact's segment count and the declared port on it, if any
  groundContact.forEach(c => { c.segments = m1.nodes[c.node].inc.length; const q = ports.find(p => p.kind === 'ground' && p.node === c.node); c.port = q ? q.id : null; });
  // for the labels only: every conductor of the mesh (its nodes joined by its segments; the ground plane joins nothing)
  // that carries two or more ground-contact ports, read from the node each port resolves to
  const root = m1.nodes.map((_, i) => i), find = i => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  m1.segs.forEach(s => { const a = find(s.n0), b = find(s.n1); if (a !== b) root[Math.max(a, b)] = Math.min(a, b); });
  const onConductor = new Map(), sharedGround = [];
  ports.forEach(p => { if (p.kind !== 'ground') return; const k = find(p.node); if (!onConductor.has(k)) onConductor.set(k, []); onConductor.get(k).push(p); });
  onConductor.forEach((ps, k) => {
    if (ps.length < 2) return;
    const ends = ps.map(p => { const w = p.wire; return 'w' + (w + 1) + (p.node === firstNode[w] ? 'b' : 'e'); });
    const wires = [...new Set(m1.segs.filter(s => find(s.n0) === k).map(s => s.wire))].sort((a, b) => a - b);
    sharedGround.push({ ports: ps.map(p => p.id), ends, wires });
  });
  return { m0, m1, withSrc, ports, fixedInfo, groundContact, sharedGround };
}

/* ---------- small complex linear algebra (row-major re/im arrays): LU with partial pivoting, as engine.js does it ---------- */
function luFactor(n, Ar, Ai) {
  const piv = new Int32Array(n);
  for (let c = 0; c < n; c++) {
    let p = c, best = -1;
    for (let r = c; r < n; r++) { const m = Ar[r * n + c] ** 2 + Ai[r * n + c] ** 2; if (m > best) { best = m; p = r; } }
    if (!(best > 0) || !Number.isFinite(best)) throw new Error('singular');
    piv[c] = p;
    if (p !== c) for (let j = 0; j < n; j++) { let t = Ar[c * n + j]; Ar[c * n + j] = Ar[p * n + j]; Ar[p * n + j] = t; t = Ai[c * n + j]; Ai[c * n + j] = Ai[p * n + j]; Ai[p * n + j] = t; }
    const rc = c * n, pr = Ar[rc + c], pi = Ai[rc + c], pm = pr * pr + pi * pi;
    for (let r = c + 1; r < n; r++) {
      const rr = r * n, xr = Ar[rr + c], xi = Ai[rr + c];
      if (xr === 0 && xi === 0) continue;
      const fr = (xr * pr + xi * pi) / pm, fi = (xi * pr - xr * pi) / pm;
      Ar[rr + c] = fr; Ai[rr + c] = fi;
      for (let j = c + 1; j < n; j++) { const ar = Ar[rc + j], ai = Ai[rc + j]; Ar[rr + j] -= fr * ar - fi * ai; Ai[rr + j] -= fr * ai + fi * ar; }
    }
  }
  return { n, Ar, Ai, piv };
}
function luSolve(fac, br0, bi0) {
  const { n, Ar, Ai, piv } = fac, br = Float64Array.from(br0), bi = Float64Array.from(bi0);
  for (let c = 0; c < n; c++) {
    const p = piv[c];
    if (p !== c) { let t = br[c]; br[c] = br[p]; br[p] = t; t = bi[c]; bi[c] = bi[p]; bi[p] = t; }
    for (let r = c + 1; r < n; r++) { const fr = Ar[r * n + c], fi = Ai[r * n + c]; if (fr === 0 && fi === 0) continue; br[r] -= fr * br[c] - fi * bi[c]; bi[r] -= fr * bi[c] + fi * br[c]; }
  }
  for (let r = n - 1; r >= 0; r--) {
    let sr = br[r], si = bi[r];
    for (let j = r + 1; j < n; j++) { const ar = Ar[r * n + j], ai = Ai[r * n + j]; sr -= ar * br[j] - ai * bi[j]; si -= ar * bi[j] + ai * br[j]; }
    const dr = Ar[r * n + r], di = Ai[r * n + r], dm = dr * dr + di * di;
    br[r] = (sr * dr + si * di) / dm; bi[r] = (si * dr - sr * di) / dm;
  }
  return [br, bi];
}
function norm1(n, re, im) { let best = 0; for (let j = 0; j < n; j++) { let s = 0; for (let i = 0; i < n; i++) s += Math.hypot(re[i * n + j], im[i * n + j]); if (s > best) best = s; } return best; }
function invNorm1(fac, n) {
  let best = 0;
  for (let j = 0; j < n; j++) {
    const br = new Float64Array(n), bi = new Float64Array(n); br[j] = 1;
    const [xr, xi] = luSolve(fac, br, bi);
    let s = 0; for (let i = 0; i < n; i++) s += Math.hypot(xr[i], xi[i]);
    if (!Number.isFinite(s)) return NaN;
    if (s > best) best = s;
  }
  return best;
}
// κ₁ of an n × n complex matrix (Infinity when singular)
function cond1(n, re, im) {
  try { const fac = luFactor(n, Float64Array.from(re), Float64Array.from(im)); const k = norm1(n, re, im) * invNorm1(fac, n); return Number.isFinite(k) ? k : Infinity; }
  catch (e) { return Infinity; }
}

/* ---------- passivity and reciprocity of Y ----------
 * The eigenvalues of the Hermitian part H = (Y + Yᴴ)/2 come from cyclic Jacobi on its real symmetric embedding
 * [[Re H, −Im H], [Im H, Re H]], which holds every eigenvalue of H twice. checked: Jacobi converged, the eigenvalues
 * pair up and their sum is the trace. pass: λmin ≥ −1e-10 max|λ|. */
function passivity(Y) {
  const n = Y.length, m = 2 * n, A = Array.from({ length: m }, () => new Float64Array(m));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const hr = 0.5 * (Y[i][j][0] + Y[j][i][0]), hi = 0.5 * (Y[i][j][1] - Y[j][i][1]);
    A[i][j] = hr; A[i + n][j + n] = hr; A[i][j + n] = -hi; A[i + n][j] = hi;
  }
  let trace = 0; for (let i = 0; i < m; i++) trace += A[i][i];
  let scale = 0; for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) scale = Math.max(scale, Math.abs(A[i][j]));
  let sweeps = 0, converged = scale === 0;
  for (; !converged && sweeps < 100; sweeps++) {
    let off = 0; for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) off = Math.max(off, Math.abs(A[i][j]));
    if (off <= 1e-15 * scale) { converged = true; break; }
    for (let p = 0; p < m; p++) for (let q = p + 1; q < m; q++) {
      const apq = A[p][q]; if (apq === 0) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * apq), t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < m; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
      for (let k = 0; k < m; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
    }
  }
  const all = Array.from({ length: m }, (_, i) => A[i][i]).sort((a, b) => a - b);
  const eig = [], pairErr = [];
  for (let i = 0; i < m; i += 2) { eig.push(0.5 * (all[i] + all[i + 1])); pairErr.push(Math.abs(all[i + 1] - all[i])); }
  const big = Math.max(...eig.map(Math.abs)), min = eig[0];
  const pe = Math.max(...pairErr), te = Math.abs(all.reduce((a, x) => a + x, 0) - trace);
  const checked = converged && eig.every(Number.isFinite) && pe <= 1e-9 * (big || 1) && te <= 1e-9 * (big || 1) * m;
  return { eig, min, pass: min >= -LIMITS.passivity * big, checked, pairErr: pe, traceErr: te, sweeps };
}
function reciprocity(Y) {
  let abs = 0, top = 0;
  for (let i = 0; i < Y.length; i++) for (let j = 0; j < Y.length; j++) { abs = Math.max(abs, Math.hypot(Y[i][j][0] - Y[j][i][0], Y[i][j][1] - Y[j][i][1])); top = Math.max(top, cabs(Y[i][j])); }
  const rel = top > 0 ? abs / top : 0;
  return { abs, rel, flagged: rel > LIMITS.reciprocityFlag };
}

/* ---------- matrix stage: one ordinary solve with the source matrix, Y and its diagnostics ---------- */
function matrixStage(adm, msh, counters, timing) {
  const P = adm.canon.length, t0 = now();
  // the ports as stock series sources in the canonical order; with two or more ports every source is 0 V (the matrix
  // needs no drive), with one port the source is 1 V and its current is Y11
  const extract = Object.assign({}, msh.withSrc, { sources: adm.canon.map(p => ({ pos: p.at, phase: 0, mag: P === 1 ? 1 : 0, ratio: 1 })) });
  let res;
  counters.solves++;
  try { res = MM.solve(extract, adm.f, { zmatrix: true }); }
  catch (e) { const why = String((e && e.message) || e); refuse('matrix', /^Singular/.test(why) ? 'singular' : 'solver-refused', why); }
  const t1 = now();
  if (res.N !== res.mesh.bases.length || !sameMesh(res.mesh, msh.m1)) refuse('matrix', 'remesh', 'The solve used another mesh than the one checked.');
  const warns = res.warnings.filter(w => !(adm.unq && GROUND_WARNING.test(w)) && !(P === 1 && NEGATIVE_FEED.test(w)));
  if (warns.length) refuse('matrix', 'mesh-warning', 'The solver warned: ' + warns[0]);
  if (res.sources.length !== P || !res.sources.every((s, c) => s.spec === adm.canon[c].at)) refuse('matrix', 'source-mismatch', 'The solve did not keep one source per port, in order.');
  let Y, nativeZ = null, note = null;
  if (P === 1) {
    const s = res.sources[0];
    Y = [[[s.Ir, s.Ii]]];
  } else {
    const z = res.zmat;
    if (!z || !Array.isArray(z.specs) || z.specs.length !== P || !z.specs.every((s, c) => s === adm.canon[c].at)) refuse('matrix', 'native-unavailable', 'The solve gave no source matrix for these ports.');
    if (!z.yr || !z.yi) refuse('matrix', 'native-unavailable', 'The solve gave no source matrix: ' + (z.note || 'no reason given'));
    Y = Array.from({ length: P }, (_, i) => Array.from({ length: P }, (_, j) => [z.yr[i * P + j], z.yi[i * P + j]]));
    if (z.zr && z.zi) nativeZ = Array.from({ length: P }, (_, i) => Array.from({ length: P }, (_, j) => [z.zr[i * P + j], z.zi[i * P + j]]));
    else note = z.note || null;
  }
  if (!Y.every(row => row.every(z => Number.isFinite(z[0]) && Number.isFinite(z[1])))) refuse('matrix', 'non-finite', 'The source matrix has a non-finite entry.');
  const pas = passivity(Y), rec = reciprocity(Y);
  if (!pas.checked) refuse('matrix', 'passivity-unchecked', 'The passivity check did not converge.', pas);
  if (!pas.pass) refuse('matrix', 'non-passive', 'The port network is provably not passive: λmin of (Y + Yᴴ)/2 = ' + pas.min.toExponential(6) + ' S.', pas);
  // the open-circuit impedance matrix Z = Y⁻¹ as the solve gives it (engine.js sourceMatrix), when Y is well conditioned
  const yr = new Float64Array(P * P), yi = new Float64Array(P * P);
  Y.forEach((row, i) => row.forEach((z, j) => { yr[i * P + j] = z[0]; yi[i * P + j] = z[1]; }));
  counters.portFactorizations++;
  const cond1Y = cond1(P, yr, yi);
  let Zoc = null, ZocWhy, inverse = null;
  if (!(cond1Y < LIMITS.cond)) ZocWhy = 'Y is ill-conditioned (κ₁ = ' + (Number.isFinite(cond1Y) ? cond1Y.toExponential(2) : 'singular') + '): no Y⁻¹';
  else if (P === 1) { const [a, b] = Y[0][0], d = a * a + b * b; Zoc = [[[a / d, -b / d]]]; ZocWhy = '1/Y11: the open-circuit impedance, unqualified (an open gap has no stock form)'; }
  else if (!nativeZ) ZocWhy = 'the solve gave no Y⁻¹: ' + (note || 'no reason given');
  else {
    Zoc = nativeZ; ZocWhy = 'Y⁻¹ as the solve gives it (engine.js sourceMatrix): open-circuit impedances, unqualified (an open gap has no stock form)';
    // how well the solve's Z inverts Y: max |ZY − 1| entrywise
    let e = 0;
    for (let i = 0; i < P; i++) for (let j = 0; j < P; j++) {
      let r = 0, m = 0; for (let k = 0; k < P; k++) { r += nativeZ[i][k][0] * Y[k][j][0] - nativeZ[i][k][1] * Y[k][j][1]; m += nativeZ[i][k][0] * Y[k][j][1] + nativeZ[i][k][1] * Y[k][j][0]; }
      e = Math.max(e, Math.hypot(r - (i === j ? 1 : 0), m));
    }
    inverse = e;
  }
  timing.solveMs = t1 - t0; timing.diagnosticsMs = now() - t1;
  return { res, mesh: res.mesh, N: res.N, Y, Zoc, ZocWhy, native: { specs: res.zmat ? res.zmat.specs.slice() : [res.sources[0].spec], note, given: !!nativeZ }, diag: { cond1Y, inverse, passivity: pas, reciprocity: rec } };
}

/* ---------- compensated arithmetic for the port network (Dekker's exact product, Ogita–Rump–Oishi Dot2) ----------
 * A sum of products is formed as if in twice the working precision and rounded once: the current of a near-open port
 * is a small difference of large currents, which plain summation leaves with an error larger than the port relation
 * it must satisfy. One product with a unit factor is exact, so a unit state is the stock unit drive bit for bit; every
 * operation is sign-symmetric, so a negated drive gives exactly negated currents. */
const SPLITTER = 134217729;   // 2^27 + 1
function prodErr(a, b, p) {   // a·b − p exactly, for p = fl(a·b) (no FMA; |a|, |b| < 1e300)
  let c = SPLITTER * a; const ah = c - (c - a), al = a - ah;
  c = SPLITTER * b; const bh = c - (c - b), bl = b - bh;
  return ((ah * bh - p) + ah * bl + al * bh) + al * bl;
}
class Acc {   // s + c: a running sum and its compensation
  constructor() { this.s = 0; this.c = 0; }
  add(t) { const s = this.s + t, z = s - this.s; this.c += (this.s - (s - z)) + (t - z); this.s = s; }
  prod(a, b) { if (a === 0 || b === 0) { this.add(a * b); return; } const p = a * b; this.add(p); this.c += prodErr(a, b, p); }
  dd() { const h = this.s + this.c; return [h, this.c - (h - this.s)]; }
}
// a port voltage as two double-double numbers: [re hi, re lo, im hi, im lo]
const ddOf = z => [z[0], 0, z[1], 0];
const ddZero = v => v[0] === 0 && v[1] === 0 && v[2] === 0 && v[3] === 0;
const ddRound = v => [v[0] + v[1], v[2] + v[3]];
function ddAddTo(v, k, d) {   // v[k], v[k+1] += d, renormalized
  const s = v[k] + d, z = s - v[k], e = (v[k] - (s - z)) + (d - z), lo = v[k + 1] + e, h = s + lo;
  v[k] = h; v[k + 1] = lo - (h - s);
}
// Σ_q Y[p][q] V_q for one port p, as a double-double pair per part
function yv(Yp, Vd) {
  const re = new Acc(), im = new Acc();
  for (let q = 0; q < Vd.length; q++) {
    const v = Vd[q]; if (ddZero(v)) continue;
    const [yr, yi] = Yp[q];
    re.prod(yr, v[0]); re.prod(-yi, v[2]); im.prod(yr, v[2]); im.prod(yi, v[0]);
    if (v[1] !== 0 || v[3] !== 0) { re.prod(yr, v[1]); re.prod(-yi, v[3]); im.prod(yr, v[3]); im.prod(yi, v[1]); }
  }
  return [...re.dd(), ...im.dd()];
}
// the relation a port of U must satisfy, in twice the precision: open: I_p = 0; load: V_p + Z_L I_p = 0
function relation(t, Vp, Ip) {
  if (t.kind === 'open') return Ip;
  const re = new Acc(), im = new Acc();
  re.add(Vp[0]); re.add(Vp[1]); im.add(Vp[2]); im.add(Vp[3]);
  re.prod(t.R, Ip[0]); re.prod(t.R, Ip[1]); re.prod(-t.X, Ip[2]); re.prod(-t.X, Ip[3]);
  im.prod(t.R, Ip[2]); im.prod(t.R, Ip[3]); im.prod(t.X, Ip[0]); im.prod(t.X, Ip[1]);
  return [...re.dd(), ...im.dd()];
}
/* The reduction on the unknown-voltage ports U (open, load): rows equilibrated by their largest entry, solved with the
 * local LU, its κ₁ checked, then refined (residual of the exact relations in twice the precision) until the correction
 * no longer changes the voltages. Vd is changed in place. */
function reduce(Y, terms, Vd, counters) {
  const P = terms.length, U = [], isU = terms.map(t => t.kind === 'open' || t.kind === 'load');
  isU.forEach((u, p) => { if (u) U.push(p); });
  if (!U.length) return null;
  const n = U.length, Ar = new Float64Array(n * n), Ai = new Float64Array(n * n), br = new Float64Array(n), bi = new Float64Array(n), m = new Float64Array(n);
  U.forEach((p, r) => {
    let sr = 0, si = 0;
    for (let q = 0; q < P; q++) if (!isU[q]) { const [yr, yi] = Y[p][q], vr = Vd[q][0], vi = Vd[q][2]; sr += yr * vr - yi * vi; si += yr * vi + yi * vr; }
    const t = terms[p];
    if (t.kind === 'open') {
      U.forEach((q, c) => { Ar[r * n + c] = Y[p][q][0]; Ai[r * n + c] = Y[p][q][1]; });
      br[r] = -sr; bi[r] = -si;
    } else {
      const zr = t.R, zi = t.X;
      U.forEach((q, c) => { const [yr, yi] = Y[p][q]; Ar[r * n + c] = (p === q ? 1 : 0) + zr * yr - zi * yi; Ai[r * n + c] = zr * yi + zi * yr; });
      br[r] = -(zr * sr - zi * si); bi[r] = -(zr * si + zi * sr);
    }
    let mm = 0; for (let c = 0; c < n; c++) mm = Math.max(mm, Math.hypot(Ar[r * n + c], Ai[r * n + c]));
    if (!(mm > 0) || !Number.isFinite(mm)) refuse('state', 'ill-conditioned-state', 'A port relation of the reduction is empty or not finite.');
    m[r] = mm;
    for (let c = 0; c < n; c++) { Ar[r * n + c] /= mm; Ai[r * n + c] /= mm; }
    br[r] /= mm; bi[r] /= mm;
  });
  counters.reductions++; counters.portFactorizations++;
  let fac, cond;
  try { fac = luFactor(n, Ar.slice(), Ai.slice()); cond = norm1(n, Ar, Ai) * invNorm1(fac, n); } catch (e) { cond = Infinity; }
  if (!(cond < LIMITS.cond)) refuse('state', 'ill-conditioned-state', 'The port reduction is ill-conditioned (κ₁ = ' + (Number.isFinite(cond) ? cond.toExponential(2) : 'singular') + ').', { cond1: cond });
  const [vr, vi] = luSolve(fac, br, bi);
  U.forEach((p, r) => { Vd[p] = [vr[r], 0, vi[r], 0]; });
  // refinement: r = relation(V) in twice the precision, δ = −A⁻¹ r (same equilibration), V += δ
  let steps = 0, last = Infinity;
  for (; steps < 6; steps++) {
    const rr = new Float64Array(n), ri = new Float64Array(n);
    U.forEach((p, r) => { const g = relation(terms[p], Vd[p], yv(Y[p], Vd)); rr[r] = -(g[0] + g[1]) / m[r]; ri[r] = -(g[2] + g[3]) / m[r]; });
    const [dr, di] = luSolve(fac, rr, ri);
    let big = 0, size = 0;
    U.forEach((p, r) => { big = Math.max(big, Math.hypot(dr[r], di[r])); size = Math.max(size, Math.hypot(Vd[p][0], Vd[p][2])); });
    if (!Number.isFinite(big)) refuse('state', 'non-finite', 'The port reduction did not stay finite.');
    if (big === 0) break;
    U.forEach((p, r) => { ddAddTo(Vd[p], 0, dr[r]); ddAddTo(Vd[p], 2, di[r]); });
    last = big / (size || 1);
    if (last <= 1e-30) { steps++; break; }
  }
  // what is left of each relation, relative to its own scale (|V| + |Z_L||I| for a load, Σ|Y_pq||V_q| for an open)
  const left = U.map(p => {
    const I = yv(Y[p], Vd), g = relation(terms[p], Vd[p], I), t = terms[p];
    const sc = t.kind === 'open' ? Y[p].reduce((a, y, q) => a + cabs(y) * Math.hypot(Vd[q][0], Vd[q][2]), 0)
      : Math.hypot(Vd[p][0], Vd[p][2]) + Math.hypot(t.R, t.X) * Math.hypot(I[0], I[2]);
    const g0 = Math.hypot(g[0] + g[1], g[2] + g[3]);
    return sc > 0 ? g0 / sc : g0;
  });
  return { U, cond1: cond, refined: { steps, lastStep: last, relation: left } };
}

/* ---------- one state: port voltages, currents, works and impedances ---------- */
function stateOf(st, adm, mat, counters, cache, unqualifiedWhy) {
  const { Y } = mat, P = Y.length;
  const terms = adm.canon.map(p => st.terms[p.user]);   // canonical order
  const Vd = terms.map(t => ddOf(t.kind === 'drive' ? phasor(t.mag, t.phase) : [0, 0]));
  const red = reduce(Y, terms, Vd, counters);
  const V = Vd.map(ddRound);
  if (!V.every(z => Number.isFinite(z[0]) && Number.isFinite(z[1]))) refuse('state', 'non-finite', 'State ' + st.id + ': a port voltage is not finite.');
  // the port currents I = Y V, each part rounded once
  const I = Y.map(row => ddRound(yv(row, Vd)));
  if (!I.every(z => Number.isFinite(z[0]) && Number.isFinite(z[1]))) refuse('state', 'non-finite', 'State ' + st.id + ': a port current is not finite.');
  const peakI = Math.max(0, ...I.map(cabs)), peakV = Math.max(0, ...V.map(cabs));
  const floorI = Math.max(FLOORS.absI, FLOORS.relI * peakI), floorV = Math.max(FLOORS.absV, FLOORS.relV * peakV);
  const openI = [], loadRel = [];
  terms.forEach((t, p) => {
    if (t.kind === 'open') { openI.push(cabs(I[p])); if (!(cabs(I[p]) <= floorI)) refuse('state', 'open-constraint', 'State ' + st.id + ', port ' + adm.canon[p].id + ': the open gap carries ' + cabs(I[p]).toExponential(3) + ' A.'); }
    if (t.kind === 'load') {
      const er = V[p][0] + (t.R * I[p][0] - t.X * I[p][1]), ei = V[p][1] + (t.R * I[p][1] + t.X * I[p][0]);
      const r = Math.hypot(er, ei), scale = cabs(V[p]) + Math.hypot(t.R, t.X) * cabs(I[p]);
      loadRel.push(scale > 0 ? r / scale : 0);
      if (!(r <= LIMITS.loadRel * scale + 1e-18)) refuse('state', 'load-constraint', 'State ' + st.id + ', port ' + adm.canon[p].id + ': V + Z_L I = ' + r.toExponential(3) + ' V.');
    }
  });
  // works: signed port work ½ Re(V I*), source work over the driven ports, load work ½ R |I|²
  const wPort = V.map((v, p) => 0.5 * (v[0] * I[p][0] + v[1] * I[p][1]));
  let wSrc = 0; terms.forEach((t, p) => { if (t.kind === 'drive') wSrc += wPort[p]; });
  const wLoad = terms.map((t, p) => (t.kind === 'load' ? 0.5 * t.R * (I[p][0] * I[p][0] + I[p][1] * I[p][1]) : null));
  const apparent = V.reduce((a, v, p) => a + cabs(v) * cabs(I[p]) / 2, 0);
  const loadTotal = wLoad.reduce((a, w) => a + (w || 0), 0);
  const zero = V.every(z => z[0] === 0 && z[1] === 0);
  // drive impedance at the gap of each driven port, as engine.js forms a source's Z
  const Z = [], Zwhy = [];
  terms.forEach((t, p) => {
    if (t.kind !== 'drive') { Z.push(null); Zwhy.push('not a driven port'); return; }
    if (!(cabs(V[p]) > floorV)) { Z.push(null); Zwhy.push('no drive voltage'); return; }
    if (!(cabs(I[p]) > floorI)) { Z.push(null); Zwhy.push('no current through the gap (|I| ≤ ' + floorI.toExponential(2) + ' A)'); return; }
    const [ir, ii] = I[p], [vr, vi] = V[p], den = ir * ir + ii * ii;
    Z.push([(vr * ir + vi * ii) / den, (vi * ir - vr * ii) / den]); Zwhy.push(null);
  });
  // terminal impedance at each port: +1 V there, every other drive and short at 0 V, opens and loads as in the state
  const Zth = [], ZthWhy = [], ZthQualified = [];
  terms.forEach((t, p) => {
    const sig = p + '|' + terms.map((u, q) => (q === p ? 'D' : u.kind === 'open' ? 'O' : u.kind === 'load' ? 'L' + u.R + ',' + u.X : 'S')).join(';');
    if (!cache.has(sig)) {
      const tt = terms.map((u, q) => (q === p ? { kind: 'drive', mag: 1, phase: 0 } : u.kind === 'open' || u.kind === 'load' ? u : { kind: 'short' }));
      const VV = tt.map(u => ddOf(u.kind === 'drive' ? [1, 0] : [0, 0]));
      reduce(Y, tt, VV, counters);
      const II = Y.map(row => ddRound(yv(row, VV)));
      const [a, b] = II[p], den = a * a + b * b, fl = Math.max(FLOORS.absI, FLOORS.relI * Math.max(...II.map(cabs)));
      cache.set(sig, Math.hypot(a, b) > fl ? { z: [a / den, -b / den], why: null } : { z: null, why: 'no current through the gap for 1 V at this port (|I| ≤ ' + fl.toExponential(2) + ' A)' });
    }
    const c = cache.get(sig); Zth.push(c.z); ZthWhy.push(c.why);
    // with another port open the configuration has no stock form: the value is the network's, not Calculate parity
    ZthQualified.push(!unqualifiedWhy.length && !terms.some((u, q) => q !== p && u.kind === 'open'));
  });
  // back to the user's port order
  const u = adm.toCanon, pick = arr => adm.ports.map((_, k) => arr[u[k]]);
  const open = terms.some(t => t.kind === 'open');
  return {
    id: st.id, terms: st.terms, zero,
    qualified: !unqualifiedWhy.length && !open,
    unqualifiedWhy: unqualifiedWhy.concat(open ? ['an open port: I = 0 at the gap has no stock Calculate representation; checked by its own constraints and closed-form circuit relations, not by Calculate parity'] : []),
    V: pick(V), I: pick(I), Z: pick(Z), Zwhy: pick(Zwhy), Zth: pick(Zth), ZthWhy: pick(ZthWhy), ZthQualified: pick(ZthQualified),
    work: { port: pick(wPort), load: pick(wLoad), source: wSrc, loadTotal, apparent,
      fixed: null, fixedWhy: 'the work of fixed model loads needs the antenna currents: an ordinary Calculate of the state gives it (loss.loads)' },
    floors: { I: floorI, V: floorV }, peakI, peakV,
    checks: { openI, loadRel, reduction: red ? { n: red.U.length, cond1: red.cond1, refined: red.refined } : null }
  };
}

/* ---------- labels: what the qualified evidence covers; nothing here changes a number ----------
 * Envelopes, each for the tested combinations only: S1 (free space or perfect ground with every wire clear of the
 * ground, one to three ports at wire centres, no fixed load), S2-1 (perfect ground, one or two ports, each at a ground
 * contact of a conductor of its own, and no other ground contact, no fixed load), S2-2 (free space, four or five ports
 * at wire centres, no fixed load), S2-3 (free space, one to three ports at wire centres, exactly one type-1 fixed load at
 * the strict centre w<k>c of a wire without a port, at an interior node of that wire only). Everything else the core
 * accepts is answered but labelled unqualified: one code, one reason each. */
const FIXED_CENTRE = /^w([1-9]\d*)c$/;
const andList = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
function labelsOf(adm, msh) {
  const codes = [], why = [];
  const add = (code, text) => { if (!codes.includes(code)) { codes.push(code); why.push(text); } };
  const ports = msh.ports, P = ports.length, nG = ports.filter(p => p.kind === 'ground').length, nC = P - nG;
  const pec = adm.medium === 'pec', real = adm.medium === 'real';
  if (real) add('real-ground', 'real ground: admitted only with opts.unqualified (regression); the port network is solved as the stock solves it');
  if (((adm.model.material === undefined ? 0 : adm.model.material) | 0) !== 0) add('lossy', 'lossy conductor: admitted only with opts.unqualified; no qualified fixture has wire loss');
  if (P >= 6) add('ports-6', P + ' ports: admitted up to the cap of ' + CAPS.ports + ', but no qualified fixture has more than five');
  if (nG > 0) {
    if (real) add('ground-port-real', 'a port at a ground contact over real ground: ground-contact ports are qualified over perfect ground only (S2-1)');
    if (nG > 2) add('ground-ports-3', nG + ' ports at ground contacts: S2-1 covers one or two');
    if (nC > 0) add('ground-centre-mixed', 'ground-contact and wire-centre ports in one call: no qualified fixture mixes them');
  }
  // a wire on the ground with wire-centre ports only: no S1 or S2 fixture has one (the S1 ground fixtures are 5 to 6.5 m
  // above perfect ground; S2-1 qualifies ports at the contacts themselves)
  const gc = msh.groundContact;
  if (nG === 0 && gc.length) add('ground-contact-centre', 'a wire touches the ground (' + gc.map(c => (c.ends.length ? c.ends.join(', ') : 'mesh node ' + c.node)).join('; ') +
    ') and every port is a wire-centre port: S1 qualifies centre ports only with every wire clear of the ground, S2-1 only ports at the ground contacts');
  // a ground contact without a declared port while a ground-contact port is present: S2-1's evidence is one or two
  // contacts, each the single-segment end of a wire with its own declared port
  if (nG > 0) {
    const loose = gc.filter(c => !(c.port !== null && c.segments === 1 && c.ends.length === 1));
    if (loose.length) add('ground-contact-unported', loose.length + (loose.length > 1 ? ' ground contacts carry' : ' ground contact carries') + ' no declared port (' +
      loose.map(c => (c.ends.length ? c.ends.join('+') : 'mesh node ' + c.node) + (c.segments !== 1 ? ' (' + c.segments + ' segments)' : '')).join(', ') +
      '): S2-1 qualifies one or two ground contacts, each a wire end with one segment and its own ground-contact port');
  }
  // two ground-contact ports on one conductor: S2-1's evidence puts each ground-contact port on a conductor of its own
  if (msh.sharedGround.length) add('ground-ports-one-conductor', msh.sharedGround.map(s => 'ports ' + andList(s.ports.map((id, i) => id + ' (' + s.ends[i] + ')')) +
    ' are ground contacts of one conductor (' + s.wires.map(w => 'w' + (w + 1)).join(', ') + ')').join('; ') + ': S2-1\'s evidence puts each ground-contact port on a conductor of its own');
  if (P >= 4 && pec) add('many-ports-pec', P + ' ports over perfect ground: four and five ports are qualified in free space only (S2-2)');
  const fixed = msh.fixedInfo;
  if (fixed.length) {
    if (fixed.length > 1) add('fixed-loads-2', fixed.length + ' fixed model loads: S2-3 covers exactly one');
    if (pec) add('fixed-load-pec', 'a fixed model load over perfect ground: S2-3 covers free space only');
    if (nG > 0) add('fixed-load-ground-port', 'a fixed model load with a ground-contact port: no qualified fixture combines them');
    if (P > 3) add('fixed-load-many-ports', 'a fixed model load with ' + P + ' ports: S2-3 covers one to three');
    fixed.forEach(l => {
      const name = 'load ' + (l.index + 1) + ' (' + l.pos + ')';
      if (typeof l.pos !== 'string' || !FIXED_CENTRE.test(l.pos)) add('fixed-load-position', name + ' is not at the strict wire-centre position w<k>c');
      if (ports.some(p => p.node === l.node)) add('fixed-load-in-port-gap', name + ' is in a port gap, in series with the source plane');
      if (ports.some(p => p.wire === l.wire)) add('fixed-load-on-port-wire', name + ' is on a wire that carries a port: S2-3 covers a load on a passive wire');
      if (!(l.wiresAt === 1 && l.incident === 2 && !l.ground)) add('fixed-load-junction', name + ' is not at an interior node of one wire');
    });
  }
  const envelope = codes.length ? null : fixed.length === 1 ? 'S2-3' : nG > 0 ? 'S2-1' : P >= 4 ? 'S2-2' : 'S1';
  return { codes, why, envelope };
}

/* ---------- the call ---------- */
function solve(input) {
  const counters = { meshes: 0, solves: 0, portFactorizations: 0, reductions: 0 };
  const timing = {}, t0 = now();
  try {
    const adm = admit(input);
    const msh = meshStage(adm, counters);
    const mat = matrixStage(adm, msh, counters, timing);
    const t1 = now(), cache = new Map();
    const lab = labelsOf(adm, msh), unqualifiedWhy = lab.why;
    const states = adm.states.map(st => stateOf(st, adm, mat, counters, cache, unqualifiedWhy));
    timing.statesMs = now() - t1; timing.totalMs = now() - t0;
    const u = adm.toCanon, n = adm.ports.length;
    const userM = M => (M ? Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => M[u[a]][u[b]].slice())) : null);
    const mesh = mat.mesh;
    return {
      ok: true, version: VERSION, qualified: !unqualifiedWhy.length, envelope: lab.envelope, unqualifiedCodes: lab.codes, unqualifiedWhy, medium: adm.medium, f: adm.f, lambda: mesh.lambda, N: mat.N,
      segments: mesh.segs.length, wireSegments: mesh.wireSegs.map(a => a.length),
      ports: adm.ports.map((_, k) => {
        const p = msh.ports[u[k]];
        return { id: p.id, at: p.at, wire: p.wire, where: p.where, kind: p.kind, node: p.node, point: p.nodePoint, dir: p.segDir, basis: p.basis,
          fixedLoadInGap: p.fixedLoadInGap, plane: p.fixedLoadInGap ? 'the source terminals in series with the fixed load in this gap' : 'the gap terminals' };
      }),
      Y: userM(mat.Y), Zoc: userM(mat.Zoc), ZocWhy: mat.ZocWhy, native: mat.native,
      diag: mat.diag, groundContact: msh.groundContact,
      fixedLoads: msh.fixedInfo.map(l => ({ index: l.index, pos: l.pos, node: l.node, R: l.R, X: l.X, port: (msh.ports.find(p => p.node === l.node) || {}).id || null })),
      mesh: { N: mesh.bases.length, halves: mesh.halves.length, segs: mesh.segs.map(s => [s.wire, s.len, s.a, s.p0[0], s.p0[1], s.p0[2], s.p1[0], s.p1[1], s.p1[2]]) },
      states, counters, timing, provenance: provenance()
    };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, refused: { stage: e.stage, code: e.code, why: e.message, detail: e.detail }, counters, timing };
    return { ok: false, refused: { stage: 'internal', code: 'internal-error', why: String((e && e.stack) || e), detail: null }, counters, timing };
  }
}

module.exports = { VERSION, CAPS, LIMITS, FLOORS, solve, provenance, passivity, cond1 };
