// The world map behind the azimuth plot: bearings and distances on it, land and sea, locators, and which way the plot is turned.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
require('../worldmap.js');
const W = globalThis.WorldMap, near = (a, b, d) => assert.ok(Math.abs(a - b) <= d, a + ' is not ' + b + ' ± ' + d);

test('bearing and distance on known paths', () => {
  let s = W.seen(0, 0, 0, 90); near(s.brg, 90, 1e-9); near(s.dist, 0.5, 1e-9);          // a quarter of the equator
  s = W.seen(51, 4, 90, 0); near(s.brg % 360, 0, 1e-9); near(s.dist * 180, 39, 1e-9);    // to the pole: 39 degrees of latitude
  s = W.seen(0, 0, -45, 0); near(s.brg, 180, 1e-9);
  // spherical law of cosines, worked separately, for Brussels to New York and to Tokyo
  for (const [la, lo] of [[40.71, -74.01], [35.68, 139.69]]) {
    const r = Math.PI / 180, a = 50.85 * r, b = la * r, d = (lo - 4.35) * r, c = Math.acos(Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d));
    const t = Math.acos((Math.sin(b) - Math.sin(a) * Math.cos(c)) / (Math.cos(a) * Math.sin(c))) / r;
    s = W.seen(50.85, 4.35, la, lo); near(s.dist * Math.PI, c, 1e-9); near(s.brg, d < 0 ? 360 - t : t, 1e-6);
  }
});
test('east is right and north is up on the map', () => {
  const [x, y] = W.project(51, 4, 51, 14), [u, v] = W.project(51, 4, 61, 4);
  assert.ok(x > 0 && Math.abs(y) < x / 5); assert.ok(v > 0 && Math.abs(u) < 1e-12);
});
test('land and sea are where they belong, also over the date line and at the poles', () => {
  for (const [n, lat, lon] of [['Brussels', 50.85, 4.35], ['Chicago', 41.9, -88.5], ['Chukotka, west of 180', 67, 179], ['Chukotka, east of 180', 67, -178], ['Canberra', -35.3, 149], ['South Pole', -89.9, 0], ['New Zealand', -40, 176]]) assert.ok(W.isLand(lat, lon), n);
  for (const [n, lat, lon] of [['Atlantic', 40, -40], ['Pacific', 0, -170], ['North Pole', 89.9, 0], ['Indian Ocean', -30, 80], ['Caspian Sea', 42, 51]]) assert.ok(!W.isLand(lat, lon), n);
});
test('the packed coasts and borders are whole', () => {
  const { land, borders } = W.world();
  assert.ok(land.length > 110 && borders.length > 300);
  for (const l of land.concat(borders)) for (const [x, y] of l) assert.ok(Math.abs(x) <= 180 && Math.abs(y) <= 90);
  for (const r of land) assert.deepEqual(r[0], r.at(-1));
});
test('locators and coordinates', () => {
  assert.equal(W.locator(50.85, 4.35), 'JO20eu'); assert.equal(W.locator(-41.3, 174.8), 'RE78jq');
  assert.equal(W.locator(90, 180).length, 6);
  for (const l of ['JO20eu', 'RE78jq', 'FN31pr', 'AA00aa', 'RR99xx']) { const p = W.parsePlace(l); assert.equal(W.locator(p.lat, p.lon), l); }
  let p = W.parsePlace('jo20'); near(p.lat, 50.5, 1e-9); near(p.lon, 5, 1e-9);
  for (const t of ['51.05, 3.72', '51.05 3.72', '51.05N 3.72E', '51,05; 3,72', '51,05 3,72', '51.05° N, 3.72° E']) { p = W.parsePlace(t); assert.ok(p, t); near(p.lat, 51.05, 1e-9); near(p.lon, 3.72, 1e-9); }
  p = W.parsePlace('33.9S 151.2W'); near(p.lat, -33.9, 1e-9); near(p.lon, -151.2, 1e-9);
  for (const t of ['', 'ZZ20', '95, 3', '12', 'Brussels', '51.05, 3.72, 8']) assert.equal(W.parsePlace(t), null, t);
});
test('azimuth in the model and compass bearing: counter-clockwise from +X', () => {
  assert.equal(W.bearing(0, 310), 310); assert.equal(W.bearing(90, 90), 0);               // +X east: +Y is north
  assert.equal(W.bearing(180, 310), 130);
  for (const a of [0, 37, 200, 359]) near(W.bearing(W.bearing(a, 310), 310), a, 1e-9);
  assert.equal(W.wind(310), 'NW'); assert.equal(W.wind(359), 'N');
});
test('the location stays out of files and share links', () => {
  const html = readFileSync(require.resolve('../classic.html'), 'utf8');
  const uses = html.split('\n').filter(l => /STATION\.(lat|lon|at)\b/.test(l)).join('\n');
  assert.doesNotMatch(uses, /S\.model|toMAA|fetch\(/);
});
