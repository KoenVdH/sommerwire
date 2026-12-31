// workbench.html is built from index.html: it must be the build of what is in the repository now.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { build } = require('../tools/make_workbench.js');
const page = readFileSync(path.join(__dirname, '../workbench.html'), 'utf8');

test('workbench.html is up to date with index.html and tools/workbench', () => {
  assert.ok(page === build(), 'run: node tools/make_workbench.js');
});
test('every input of the classic page is in the workbench, once', () => {
  const index = readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const ids = s => [...s.slice(s.indexOf('</style>'), s.search(/<script (src="engine|id="srcEngine)/)).matchAll(/<(?:input|select|textarea|button|canvas|table)\b[^>]* id="([\w-]+)"/g)].map(m => m[1]);
  const have = ids(page);
  assert.equal(new Set(have).size, have.length);
  assert.deepEqual(ids(index).filter(x => !have.includes(x)), []);
});
