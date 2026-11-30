// The browser version (docs/, published on GitHub Pages). The full championship in a browser is in e2e.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scryptSync, timingSafeEqual, randomInt } from '../web/node/crypto.js';
import { Buffer as WebBuffer } from '../web/node/buffer.js';
import { build } from '../scripts/build-web.mjs';
import { openDb } from '../server/db.js';
import { Store } from '../server/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const list = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => path.relative(dir, path.join(f.parentPath, f.name)).split(path.sep).join("/")).sort();

test('PIN hashes are identical to the laptop version, so backups work in both', () => {
  for (const [pin, salt] of [['1234', 'abcd'], ['98765432', 'f'.repeat(32)], ['', ''], ['0000', crypto.randomBytes(16).toString('hex')], ['x'.repeat(100), 'ქართული']]) {
    assert.equal(scryptSync(pin, salt, 32).toString('hex'), crypto.scryptSync(pin, salt, 32).toString('hex'), `${pin} / ${salt}`);
  }
  const a = WebBuffer.from('00ff10', 'hex');
  assert.deepEqual([...a], [0, 255, 16]);
  assert.ok(timingSafeEqual(a, WebBuffer.from('00ff10', 'hex')));
  assert.ok(!timingSafeEqual(a, WebBuffer.from('00ff11', 'hex')));
  for (let i = 0; i < 200; i++) { const n = randomInt(3, 7); assert.ok(Number.isInteger(n) && n >= 3 && n < 7); }
});

test('the published team list is valid, and the only personal data in it is members\' names', () => {
  const teams = JSON.parse(fs.readFileSync(path.join(root, 'web', 'teams.json'), 'utf8'));
  for (const t of teams) {
    assert.deepEqual(Object.keys(t), ['number', 'name', 'code', 'color', 'university', 'members']);
    for (const m of t.members) assert.doesNotMatch(m, /@|\d/, 'a name, not an e-mail address or phone number');
  }
  const store = new Store(openDb(':memory:'));
  for (const t of teams) store.createTeam('test', t); // throws on a duplicate number, a bad code or colour
  assert.equal(store.teamRows().length, teams.length);
});

test('the built site has no Node imports and no addresses that break inside a GitHub Pages folder', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-web-'));
  try {
    build(out);
    for (const f of list(out).filter((x) => /\.(js|html|css)$/.test(x) && !x.includes('vendor/'))) {
      const text = fs.readFileSync(path.join(out, f), 'utf8');
      assert.doesNotMatch(text, /from 'node:|public\/js\//, f);
      if (/\.(html|css)$/.test(f)) assert.doesNotMatch(text, /(href|src)="\/|url\(['"]?\//, f);
      for (const m of text.matchAll(/(?:from|import\() ?'(\.[^']+)'/g)) {
        assert.ok(fs.existsSync(path.join(out, path.dirname(f), m[1])), `${f} imports ${m[1]}, which does not exist`);
      }
    }
    // What is published must match the source: run "npm run build:web" after changing the app.
    const docs = path.join(root, 'docs');
    const norm = (dir, f) => { const b = fs.readFileSync(path.join(dir, f)); return /\.(js|html|css|json|svg)$/.test(f) ? b.toString('utf8').replaceAll('\r\n', '\n') : b.toString('base64'); };
    assert.deepEqual(list(docs), list(out), 'docs/ is out of date: run npm run build:web');
    for (const f of list(out)) assert.ok(norm(docs, f) === norm(out, f), `docs/${f} is out of date: run npm run build:web`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
