// The New dialog's log-periodic dipole array and axial-mode helix (GitHub issue #31) against nec2c, in free space:
// the same wires, the same segment counts, the LPDA's crossed feeder as NEC TL cards with a negative Z0.
// node validation/nec2c/scripts/neclpda.js [lpda|helix|both]
require(require('path').join(__dirname, '../../../engine.js'));
require(require('path').join(__dirname, '../../../startgen.js'));
const MM = globalThis.MM, S = globalThis.WMStart;
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path');
const NEC = process.env.NEC2C || path.join(__dirname, '../bin/nec2c'), DIR = require('./run-directory')(__filename);

function run(tag, kind, f0, opts, freqs, segLen) {
  const b = S.build(kind, Object.assign({ f: f0, ground: { type: 0 }, numbers: true }, opts)), lam0 = MM.lambdaOf(f0);
  const ev = v => MM.evalExpr(v, lam0);
  const W = b.wires.map(w => ({ a: [ev(w.x1), ev(w.y1), ev(w.z1)], b: [ev(w.x2), ev(w.y2), ev(w.z2)], r: ev(w.r) / 1000 }));
  // segments of about segLen wavelengths at the highest frequency, odd where a source or a line sits at the centre
  const lamHi = MM.lambdaOf(Math.max(...freqs)), centre = new Set();
  (b.tls || []).forEach(t => [t.p1, t.p2].forEach(x => centre.add(MM.parsePos(x).wire)));
  // NEC feeds the centre of a segment: a feed at a wire end (the helix, w1b) becomes, in both programs, the centre of
  // that short wire, so they are fed at the same place
  b.sources.forEach(s => centre.add(MM.parsePos(s.pos).wire));
  const ns = W.map((w, i) => { let n = Math.max(1, Math.round(Math.hypot(...w.a.map((v, k) => v - w.b[k])) / (segLen * lamHi))); if (centre.has(i) && n % 2 === 0) n++; return n; });
  const src = MM.parsePos(b.sources[0].pos), srcSeg = (ns[src.wire] + 1) / 2;
  const tl = (b.tls || []).map(t => { const p1 = MM.parsePos(t.p1).wire, p2 = MM.parsePos(t.p2).wire;
    return `TL ${p1 + 1} ${(ns[p1] + 1) / 2} ${p2 + 1} ${(ns[p2] + 1) / 2} ${t.rev ? -t.z0 : t.z0} ${ev(t.len)} 0 0 0 0`; });
  const out = [];
  for (const f of freqs) {
    const L = ['CM ' + kind, 'CE', ...W.map((w, i) => `GW ${i + 1} ${ns[i]} ${w.a.map(v => v.toFixed(6)).join(' ')} ${w.b.map(v => v.toFixed(6)).join(' ')} ${w.r}`),
      'GE 0', ...tl, `EX 0 ${src.wire + 1} ${srcSeg} 0 1 0`, `FR 0 1 0 0 ${f} 0`, 'RP 0 91 72 1001 0 0 2 5', 'EN'];
    const t = `${tag}-${f}`; fs.writeFileSync(path.join(DIR, t + '.nec'), L.join('\n') + '\n');
    execFileSync(NEC, ['-i' + t + '.nec', '-o' + t + '.out'], { cwd: DIR });
    const txt = fs.readFileSync(path.join(DIR, t + '.out'), 'utf8'), ia = txt.indexOf('ANTENNA INPUT PARAMETERS'); let Z;
    for (const l of txt.slice(ia).split('\n').slice(1, 12)) { const v = l.trim().split(/\s+/).map(Number); if (v.length >= 10 && v[0] === src.wire + 1) { Z = [v[6], v[7]]; break; } }
    let g = -999; txt.slice(txt.indexOf('RADIATION PATTERNS')).split('\n').forEach(l => { const v = l.trim().split(/\s+/).map(Number); if (v.length >= 8 && Number.isFinite(v[4])) g = Math.max(g, v[4]); });
    const avg = +(/AVERAGE POWER GAIN:\s*([\d.E+-]+)/.exec(txt) || [])[1];
    // NEC's polarization along +X (theta 90, phi 0): axial ratio and sense
    let pol = ''; txt.slice(txt.indexOf('RADIATION PATTERNS')).split('\n').forEach(l => { const v = l.trim().split(/\s+/); if (+v[0] === 90 && +v[1] === 0 && v.length >= 8) pol = ` (+X: axial ratio ${(1 / Math.max(1e-6, Math.abs(+v[5]))).toFixed(2)}, ${v[7]})`; });
    // Sommerwire on the same wires and segment counts (its feed and line ports sit on the centre node)
    const sm = { wires: W.map((w, i) => ({ x1: w.a[0], y1: w.a[1], z1: w.a[2], x2: w.b[0], y2: w.b[1], z2: w.b[2], r: w.r, seg: ns[i] + (centre.has(i) ? 1 : 0) })),
      sources: b.sources.map(s => Object.assign({}, s, { pos: 'w' + (MM.parsePos(s.pos).wire + 1) + 'c', ratio: 1 })), loads: [], tls: (b.tls || []).map(x => Object.assign({}, x, { len: ev(x.len) })),
      ground: { type: 0 }, seg: { dm1: 400, dm2: 40, sc: 2, ec: 1 }, material: 0, z0: 50 };
    // Sommerwire on the same grid as the NEC pattern: the highest gain and the power balance (lossless: 1)
    const res = MM.solve(sm, f), pat = MM.makePattern(res, sm), s0 = res.sources[0]; let gs = -999, sum = 0;
    for (let th = 0; th <= 180; th += 2) for (let ph = 0; ph < 360; ph += 5) {
      const G = pat.gain(90 - th, ph).tot; gs = Math.max(gs, 10 * Math.log10(G));
      if (th > 0 && th < 180) sum += G * Math.sin(th * Math.PI / 180) * (2 * Math.PI / 180) * (5 * Math.PI / 180);
    }
    const row = { f, nec: { R: Z[0], X: Z[1], gain: g, balance: avg }, sw: { R: s0.R, X: s0.X, gain: gs, balance: sum / (4 * Math.PI) } };
    out.push(row);
    console.log(`${tag} ${f} MHz: nec2c ${Z[0].toFixed(1)} ${Z[1] >= 0 ? '+' : '-'} j${Math.abs(Z[1]).toFixed(1)}, ${g.toFixed(2)} dBi, balance ${avg.toFixed(3)}${kind === 'helix' ? pol : ''} | Sommerwire ${s0.R.toFixed(1)} ${s0.X >= 0 ? '+' : '-'} j${Math.abs(s0.X).toFixed(1)}, ${gs.toFixed(2)} dBi, balance ${row.sw.balance.toFixed(3)}`);
  }
  fs.writeFileSync(path.join(DIR, tag + '.json'), JSON.stringify(out, null, 1));
  return out;
}
const which = process.argv[2] || 'both';
const band = [14, 15.5, 17, 18.5, 20, 21, 22, 24, 26, 28, 29.4];
if (which !== 'helix') { run('lpda200', 'lpda', 14, { r0: '200' }, band, 0.02); run('lpda50', 'lpda', 14, { r0: '50' }, band, 0.02); }
// the helix as the New dialog makes it (the helix 0.05 λ in front of the plate), and left-hand wound; then starting
// 0.02 λ in front of it, where NEC-2's power balance suffers from the short feed segment at the grid junction
if (which !== 'lpda') { run('helix', 'helix', 145, {}, [130, 145, 160], 0.035); run('helixL', 'helix', 145, { sense: 'left' }, [145], 0.035); run('helix02', 'helix', 145, { gap: 0.02 }, [130, 145, 160], 0.035); }
