// index.html is built from classic.html: it must be the build of what is in the repository now.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { build } = require('../tools/make_workbench.js');
const page = readFileSync(path.join(__dirname, '../index.html'), 'utf8');

test('index.html is up to date with classic.html and tools/workbench', () => {
  assert.ok(page === build(), 'run: node tools/make_workbench.js');
});
test('every input of the classic page is in the workbench, once', () => {
  const classic = readFileSync(path.join(__dirname, '../classic.html'), 'utf8');
  const ids = s => [...s.slice(s.indexOf('</style>'), s.search(/<script (src="engine|id="srcEngine)/)).matchAll(/<(?:input|select|textarea|button|canvas|table)\b[^>]* id="([\w-]+)"/g)].map(m => m[1]);
  const have = ids(page);
  assert.equal(new Set(have).size, have.length);
  assert.deepEqual(ids(classic).filter(x => !have.includes(x)), []);
});
test('the old address workbench.html leads to the workbench, with the shared model', () => {
  const old = readFileSync(path.join(__dirname, '../workbench.html'), 'utf8');
  const to = []; new Function('location', old.match(/<script>([\s\S]*?)<\/script>/)[1])({ search: '?a=1', hash: '#m=abc', replace: u => to.push(u) });
  assert.deepEqual(to, ['index.html?a=1#m=abc']);
});
