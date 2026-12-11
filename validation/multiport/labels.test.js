/* Multiport qualification: the labels. Every row of fixtures.js's label tables is answered with the label (or the
 * refusal) it lists, and the ground contacts and conductors behind a label are read again here from a fresh stock
 * mesh (engine.js buildMesh and portPoint), without the candidate's own reading. README.md lists the rows.
 * Run: node --test validation/multiport/ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('./fixtures.js');
const C = require('./compare.js');
const core = require('./core.js');
const MM = C.MM;
const LONG = { timeout: 600000 };

const labelOf = out => (out && out.ok ? { qualified: out.qualified, envelope: out.envelope, codes: out.unqualifiedCodes.slice().sort() } : { refused: out.refused.stage + '/' + out.refused.code });
const wantOf = w => ({ qualified: w.qualified, envelope: w.envelope, codes: w.codes.slice().sort() });
const run = inp => core.solve(inp);
// 1/Y11 to 5 significant digits: P1 driven, every other port shorted (the fork's archived Z11)
const z11Of = out => { const [a, b] = out.Y[0][0], d = a * a + b * b; return [a / d, -b / d].map(x => x.toPrecision(5)).join(','); };
const rec = C.recorder('labels');
function expect(id, out, want, note) {
  const got = labelOf(out), ok = JSON.stringify(got) === JSON.stringify(want);
  rec.gate('LABEL', id, ok, got, want, note);
  assert.deepEqual(got, want, id + (out && !out.ok ? ': ' + out.refused.why : ''));
}

/* ---------- the stock mesh, read here ---------- */
function stockMesh(inp) { return MM.buildMesh(Object.assign({}, inp.model, { sources: inp.ports.map(p => ({ pos: p.at, phase: 0, mag: 0, ratio: 1 })) }), inp.f); }
// every node the engine marks as a ground contact: the wire ends on it, its segments, the declared port on it
function stockContacts(inp) {
  const mesh = stockMesh(inp), first = mesh.wireSegs.map(l => (l.length ? mesh.segs[l[0]].n0 : -1)), last = mesh.wireSegs.map(l => (l.length ? mesh.segs[l[l.length - 1]].n1 : -1));
  const portNode = inp.ports.map(p => C.stockNode(mesh, p.at)), out = [];
  mesh.nodes.forEach((nd, i) => {
    if (!nd.ground) return;
    const ends = [];
    first.forEach((n, w) => { if (n === i) ends.push('w' + (w + 1) + 'b'); });
    last.forEach((n, w) => { if (n === i) ends.push('w' + (w + 1) + 'e'); });
    const k = portNode.indexOf(i);
    out.push({ node: i, ends: ends.sort(), segments: nd.inc.length, port: k >= 0 ? inp.ports[k].id : null });
  });
  return out;
}
const describeContacts = cs => cs.map(c => (c.ends.join(',') || '-') + '|' + c.segments + '|' + (c.port || '-')).sort();
// the conductors (nodes joined by segments; the ground plane joins nothing) that carry two or more ports at contacts
function stockConductors(inp) {
  const mesh = stockMesh(inp), root = mesh.nodes.map((_, i) => i), find = i => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  mesh.segs.forEach(s => { const a = find(s.n0), b = find(s.n1); if (a !== b) root[Math.max(a, b)] = Math.min(a, b); });
  const by = new Map();
  inp.ports.forEach(p => { const n = C.stockNode(mesh, p.at); if (n < 0 || !mesh.nodes[n].ground) return; const k = find(n); if (!by.has(k)) by.set(k, []); by.get(k).push(p.id); });
  const out = [];
  by.forEach((ids, k) => { if (ids.length < 2) return; out.push({ ports: ids.slice().sort(), wires: [...new Set(mesh.segs.filter(s => find(s.n0) === k).map(s => s.wire + 1))].sort((a, b) => a - b) }); });
  return out;
}
const describeConductors = cs => cs.map(c => c.ports.join('+') + '|' + c.wires.map(w => 'w' + w).join('+')).sort();
// the answer's groundContact against the stock reading
function sameContacts(out, s) {
  const a = (out.groundContact || []).map(c => ({ node: c.node, ends: c.ends.slice().sort(), segments: c.segments, port: c.port }));
  return JSON.stringify(a) === JSON.stringify(s.map(c => ({ node: c.node, ends: c.ends, segments: c.segments, port: c.port })));
}
// the /3, /4 and /5 rules again, from the stock reading only (as core.js labelsOf states them)
function derived(inp) {
  const mesh = stockMesh(inp), contacts = stockContacts(inp);
  const ground = inp.ports.filter(p => { const n = C.stockNode(mesh, p.at); return n >= 0 && mesh.nodes[n].ground; });
  return {
    centre: ground.length === 0 && contacts.length > 0,
    unported: ground.length > 0 && contacts.some(c => !(c.port !== null && c.segments === 1 && c.ends.length === 1)),
    conductor: stockConductors(inp).length > 0
  };
}
function crossCheck(id, inp, out) {
  if (!out || !out.ok) return;
  const d = derived(inp), codes = out.unqualifiedCodes;
  const ok = d.centre === codes.includes('ground-contact-centre') && d.unported === codes.includes('ground-contact-unported') && d.conductor === codes.includes('ground-ports-one-conductor');
  rec.gate('DERIVED', id, ok, { derived: d, codes }, 'the /3, /4 and /5 codes as read from the stock mesh');
  assert.ok(ok, id + ': ' + JSON.stringify({ derived: d, codes }));
}

test('S2 label table: every case\'s envelope or unqualified codes', LONG, () => {
  for (const row of F.S2_LABELS) { const inp = row.input(), out = run(inp); expect('s2:' + row.id, out, wantOf(row.want)); crossCheck('s2:' + row.id, inp, out); }
});

test('/3 ground-contact-centre: a wire on the ground with wire-centre ports only; the contacts read from the stock mesh', LONG, () => {
  for (const row of F.CONTACT.concat(F.NO_CONTACT)) {
    const inp = row.input(), out = run(inp), s = stockContacts(inp);
    expect(row.id, out, wantOf(row.want), row.what);
    assert.deepEqual(s.flatMap(c => c.ends).sort(), row.want.ends.slice().sort(), row.id + ': the wire ends on the ground (stock mesh)');
    assert.ok(sameContacts(out, s), row.id + ': the answer\'s groundContact = the stock reading');
    crossCheck(row.id, inp, out);
  }
});

test('lossy conductors are refused unless opts.unqualified, then labelled lossy', () => {
  for (const row of F.LOSSY) expect(row.id, run(row.input()), wantOf(row.want), row.what);
  expect(F.LOSSY_REFUSED.id, run(F.LOSSY_REFUSED.input()), { refused: F.LOSSY_REFUSED.stage + '/' + F.LOSSY_REFUSED.code });
});

test('fixed-load-junction: a fixed load where three or four segments meet', () => {
  for (const row of F.JUNCTION) {
    const inp = row.input(), out = run(inp);
    expect(row.id, out, wantOf(row.want), row.what);
    const mesh = stockMesh(inp), n = C.stockNode(mesh, inp.model.loads[0].pos);
    assert.equal(mesh.nodes[n].inc.length, row.incident, row.id + ': segments at the load node (stock mesh)');
  }
});

test('/4 ground-contact-unported: an undeclared contact beside a ground-contact port; S2-1 kept when every contact is a ported end', LONG, () => {
  for (const row of F.UNPORTED.concat(F.PORTED)) {
    const inp = row.input(), out = run(inp), s = stockContacts(inp);
    expect(row.id, out, wantOf(row.want), row.what);
    assert.deepEqual(describeContacts(s), row.want.contacts.slice().sort(), row.id + ': the contacts of the stock mesh');
    assert.ok(sameContacts(out, s), row.id + ': the answer\'s groundContact = the stock reading');
    crossCheck(row.id, inp, out);
  }
});

test('/4: an undeclared contact and the same contact declared as a shorted port give the same port network, bit for bit', () => {
  for (const d of F.DECLARED) {
    const a = run(F.contactRow(d.undeclared).input()), b = run(d.declared());
    assert.equal(a.ok && b.ok, true, d.id);
    expect(d.id + ':declared', b, wantOf(d.want));
    const n = a.Y.length;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) assert.deepEqual(a.Y[i][j], b.Y[i][j], d.id + ': Y[' + i + '][' + j + ']');
    for (let k = 0; k < n; k++) assert.deepEqual(a.states[k].I, b.states[k].I.slice(0, n), d.id + ': state U' + (k + 1));
  }
});

test('/4: wire order, wire direction and port order keep the label', LONG, () => {
  for (const fam of F.FAMILIES) {
    const vs = F.familyVariants(fam);
    assert.equal(vs.length, fam.count, fam.id + ': variants');
    for (const v of vs) { const out = run(v.input); expect(fam.id + ':' + v.key, out, wantOf(fam.want)); crossCheck(fam.id + ':' + v.key, v.input, out); }
  }
});

test('/5 ground-ports-one-conductor: two ground-contact ports on one conductor, in every wire order, direction and context', LONG, () => {
  for (const row of F.CONDUCTOR) {
    const inp = row.input(), out = run(inp);
    expect(row.id, out, wantOf(row.want), row.what);
    assert.deepEqual(describeConductors(stockConductors(inp)), row.want.conductors.slice().sort(), row.id + ': the conductors of the stock mesh');
    assert.deepEqual({ z11: z11Of(out), min: out.diag.passivity.min.toPrecision(5) }, F.CONDUCTOR_BEFORE[row.id], row.id + ': Z11 and λmin as the fork archived them');
    const vs = F.conductorVariants(row);
    assert.equal(vs.length, row.count, row.id + ': variants');
    for (const v of vs) {
      const o = run(v.input), s = stockConductors(v.input);
      expect(row.id + ':' + v.key, o, wantOf(row.want));
      assert.equal(s.length, 1, row.id + ':' + v.key + ': one conductor with two contact ports (stock mesh)');
      const why = o.unqualifiedWhy[o.unqualifiedCodes.indexOf('ground-ports-one-conductor')];
      assert.ok(s[0].ports.every(id => why.includes(id + ' (')), row.id + ':' + v.key + ': the reason names the ports: ' + why);
      crossCheck(row.id + ':' + v.key, v.input, o);
    }
  }
});

test('/5 controls: one port per conductor stays S2-1; an unported foot stays ground-contact-unported', () => {
  for (const row of F.CONDUCTOR_CONTROLS) {
    const inp = row.input(), out = run(inp);
    expect(row.id, out, wantOf(row.want), row.what);
    assert.deepEqual(stockConductors(inp), [], row.id + ': no conductor of the stock mesh carries two contact ports');
    crossCheck(row.id, inp, out);
  }
});

test('the refusals a label must not mask: provably non-passive port networks', () => {
  for (const row of F.NONPASSIVE) {
    const out = run(row.input());
    expect(row.id, out, { refused: 'matrix/non-passive' }, row.what);
    assert.equal(out.refused.detail.min.toPrecision(5), row.min, row.id + ': λmin');
  }
});

test('the review geometries (41 inputs of the fork\'s review): the label or refusal re-derived on this engine', LONG, () => {
  const changed = [];
  let pinned = 0;
  for (const row of F.REVIEW) {
    const inp = row.input(), out = run(inp);
    expect(row.id, out, row.refused ? { refused: row.refused } : wantOf(row.want), row.changed ? 'changed from the fork: ' + JSON.stringify(row.changed) : null);
    crossCheck(row.id, inp, out);
    if (row.changed) changed.push(row.id);
    if (F.REVIEW_Z11[row.id] !== undefined) { pinned++; assert.equal(z11Of(out), F.REVIEW_Z11[row.id], row.id + ': Z11 as the fork archived it'); }
  }
  assert.deepEqual(changed, ['rv-A2b-extra-lying-5e-5']);
  assert.equal(pinned, Object.keys(F.REVIEW_Z11).length, 'every archived Z11 checked');
  C.write('labels', rec);
});
