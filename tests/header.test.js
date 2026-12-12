const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'pause-shorts.user.js'), 'utf8');

test("l'en-tête du userscript est en première ligne", () => {
  assert.ok(src.startsWith('// ==UserScript=='));
  assert.match(src, /\/\/ @version\s+\d+\.\d+\.\d+/);
});

test('chaque fonction du script est définie une seule fois', () => {
  const names = [...src.matchAll(/^\s*function (\w+)\(/gm)].map((m) => m[1]);
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  assert.deepEqual(dup, []);
});
