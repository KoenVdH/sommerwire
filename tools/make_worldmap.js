#!/usr/bin/env node
/* Packs the coasts and borders of Natural Earth 1:110m (public domain) into the two data lines of worldmap.js.
 *
 *   npm pack world-atlas@2.0.2 && tar xzf world-atlas-2.0.2.tgz
 *   node tools/make_worldmap.js package/countries-110m.json
 *
 * Only needed when the map itself changes. Positions are rounded to 0.1° (about 11 km, below a pixel in the plot).
 */
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const topo = JSON.parse(readFileSync(process.argv[2], 'utf8')), { scale, translate } = topo.transform;
const arcs = topo.arcs.map(a => { let x = 0, y = 0; return a.map(p => [(x += p[0]) * scale[0] + translate[0], (y += p[1]) * scale[1] + translate[1]]); });
const arc = i => (i < 0 ? arcs[~i].slice().reverse() : arcs[i]);
const polys = g => (g.type === 'GeometryCollection' ? g.geometries.flatMap(polys) : g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []);

function pack(pts) {
  let s = '', px = 0, py = 0, n = 0;
  const put = v => { let z = v < 0 ? -2 * v - 1 : 2 * v; do { const k = z & 31; z >>= 5; s += String.fromCharCode(35 + k + (z ? 32 : 0)); } while (z); };
  pts.forEach(([a, b]) => { const x = Math.round(a * 10), y = Math.round(b * 10); if (n && x === px && y === py) return; put(x - px); put(y - py); px = x; py = y; n++; });
  return n > 1 ? s : '';
}
const land = polys(topo.objects.land).flat().map(r => r.flatMap((i, k) => arc(i).slice(k ? 1 : 0)));
// a border is an arc that two countries share
const uses = new Map(); polys(topo.objects.countries).flat(2).forEach(i => { const k = i < 0 ? ~i : i; uses.set(k, (uses.get(k) || 0) + 1); });
const borders = [...uses].filter(([, n]) => n > 1).map(([k]) => arcs[k]);

const file = path.join(__dirname, '../worldmap.js'); let src = readFileSync(file, 'utf8');
for (const [name, lines] of [['LAND', land], ['BORDERS', borders]]) {
  const t = lines.map(pack).filter(Boolean).join(' ').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  src = src.replace(new RegExp('^  const ' + name + " = '.*';$", 'm'), () => '  const ' + name + " = '" + t + "';");
}
writeFileSync(file, src);
console.log('worldmap.js, ' + src.length + ' characters, ' + land.length + ' coasts, ' + borders.length + ' borders');
