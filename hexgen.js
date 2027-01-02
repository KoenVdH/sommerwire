/* Sommerwire — Copyright (c) 2026 ON9PK Koen Van den Heuvel and contributors. MIT License (see LICENSE). */
/* Hexbeam geometry from a G3TXQ-style dimension table.
 * Every wire of a band lies on that band's hexagon (corners at 30°, 90°, ... 330°, radius R).
 * Front is +X. Driver ("W"): centre post -> 30° corner (length R) -> along the edge toward 90° (length d).
 * Reflector ("M"): corners 90° -> 150° -> 210° -> 270°, plus tails from the 90°/270° corners back along the
 * edge toward the front (length t). Driver tip and reflector tail sit on the same edge, gap g apart.
 *   A = R + d,   B = 3R + 2t,   d + g + t = R   =>   R = (A + g + B/2) / 3.5
 * centre: 'twin' = 2-wire line inside the centre post (as in the original file),
 *         'coax' = a 15 mm bridge at every driver, linked by transmission lines (z0, vf).
 */
(function (root) {
  const fm = v => String(+v.toFixed(4));
  function hexbeamFromTable(bands, opts) {
    const o = Object.assign({ base: 0.15, spacing: 0.0075, rElem: 0.8, rPost: 1, centre: 'twin', z0: 50, vf: 0.66 }, opts || {});
    const deg = Math.PI / 180, S = o.spacing;
    const corner = (R, a, z) => [R * Math.cos(a * deg), R * Math.sin(a * deg), z];
    const wires = [], geo = [];
    const add = (p, q, r) => wires.push({ x1: fm(p[0]), y1: fm(p[1]), z1: fm(p[2]), x2: fm(q[0]), y2: fm(q[1]), z2: fm(q[2]), r: String(r), seg: '-1' });
    // bands sorted from the top (largest) down; heights relative to the lowest band
    const B = bands.slice().sort((a, b) => b.up - a.up);
    B.forEach(b => {
      const R = (b.A + b.g + b.B / 2) / 3.5, d = b.A - R, t = (b.B - 3 * R) / 2, z = o.base + b.up;
      if (!(d > 0 && t > 0)) throw new Error(b.name + ': the dimensions do not fit a hexbeam (driver edge ' + d.toFixed(3) + ' m, tail ' + t.toFixed(3) + ' m).');
      geo.push({ name: b.name, R, d, t, z });
      [1, -1].forEach(sg => {
        const c30 = corner(R, 30 * sg, z), c90 = corner(R, 90 * sg, z), c150 = corner(R, 150 * sg, z);
        const u = [(c90[0] - c30[0]) / R, (c90[1] - c30[1]) / R, 0];
        add([0, S * sg, z], c30, o.rElem);                                            // driver: post -> 30° corner
        add(c30, [c30[0] + u[0] * d, c30[1] + u[1] * d, z], o.rElem);                  // driver: along the edge
        add(c150, c90, o.rElem);                                                      // reflector side
        add(c90, [c90[0] - u[0] * t, c90[1] - u[1] * t, z], o.rElem);                  // reflector tail
      });
      add(corner(R, -150, z), corner(R, 150, z), o.rElem);                            // reflector back side
    });
    const zs = geo.map(g => g.z);                                                     // top first
    const nElem = wires.length;
    const sources = [], tls = [];
    if (o.centre === 'twin') {
      // feed bridge at the top driver, 2-wire line down the post
      add([0, -S, zs[0]], [0, S, zs[0]], o.rPost);
      sources.push({ pos: 'w' + wires.length + 'c', phase: 0, mag: 1 });
      for (let i = 0; i < zs.length - 1; i++) [1, -1].forEach(sg => add([0, S * sg, zs[i]], [0, S * sg, zs[i + 1]], o.rPost));
    } else {
      zs.forEach(z => add([0, -S, z], [0, S, z], o.rPost));
      sources.push({ pos: 'w' + (nElem + 1) + 'c', phase: 0, mag: 1 });
      for (let i = 0; i < zs.length - 1; i++) tls.push({ p1: 'w' + (nElem + 1 + i) + 'c', p2: 'w' + (nElem + 2 + i) + 'c', z0: o.z0, vf: o.vf, len: '', rev: false });
    }
    return { wires, sources, tls, geo };
  }
  /* The same wires, in the same order, as expressions of design parameters: the height, and per band the driver half-length
   * A (Drv20), the reflector length B (Ref20) and the radius R (R20), which follows from A, B and the gap as above. With
   * cos 30° and the edges at 60° to them, the driver ends at ((2R − A) cos 30°, A/2), the tail at (t cos 30°, (7R − B)/4). */
  function hexbeamExprs(bands, opts) {
    const o = Object.assign({ base: 0.15, spacing: 0.0075, rElem: 0.8, rPost: 1, centre: 'twin', height: 0 }, opts || {}), S = o.spacing;
    const B = bands.slice().sort((a, b) => b.up - a.up), wires = [], zs = B.map(b => 'Hgt+' + fm(o.base + b.up));
    const params = [{ name: 'Hgt', value: fm(o.height), kind: 'length', note: 'height of the base plate; the wires start 15 cm higher' }];
    const add = (p, q, z, r, z2) => wires.push({ x1: p[0], y1: p[1], z1: z, x2: q[0], y2: q[1], z2: z2 || z, r: String(r), seg: '-1' });
    B.forEach((b, i) => {
      const n = parseInt(b.name, 10), A = 'Drv' + n, M = 'Ref' + n, R = 'R' + n, z = zs[i], c = R + '*cos(30)';
      params.push({ name: A, value: fm(b.A), kind: 'length', note: 'length of each half of the ' + n + ' m driver' }, { name: M, value: fm(b.B), kind: 'length', note: 'length of the ' + n + ' m reflector' },
        { name: R, value: '(' + A + '+' + fm(b.g) + '+' + M + '/2)/3.5', kind: 'length', note: 'radius of the ' + n + ' m hexagon, for a gap of ' + fm(b.g) + ' m between the tips' });
      ['', '-'].forEach(sg => {
        add(['0', sg + S], [c, sg + R + '/2'], z, o.rElem);
        add([c, sg + R + '/2'], ['(2*' + R + '-' + A + ')*cos(30)', sg + A + '/2'], z, o.rElem);
        add(['-' + c, sg + R + '/2'], ['0', sg + R], z, o.rElem);
        add(['0', sg + R], ['(' + M + '-3*' + R + ')/2*cos(30)', sg + '(7*' + R + '-' + M + ')/4'], z, o.rElem);
      });
      add(['-' + c, '-' + R + '/2'], ['-' + c, R + '/2'], z, o.rElem);
    });
    if (o.centre === 'twin') {
      add(['0', '-' + S], ['0', String(S)], zs[0], o.rPost);
      for (let i = 0; i < zs.length - 1; i++) ['', '-'].forEach(sg => add(['0', sg + S], ['0', sg + S], zs[i], o.rPost, zs[i + 1]));
    } else zs.forEach(z => add(['0', '-' + S], ['0', String(S)], z, o.rPost));
    return { params, wires };
  }
  root.hexbeamFromTable = hexbeamFromTable;
  root.hexbeamExprs = hexbeamExprs;
})(typeof globalThis !== 'undefined' ? globalThis : self);
