// Public read-only server mode (for exposing the championship safely via a tunnel while keeping editing local).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { Store } from '../server/store.js';
import { createApp } from '../server/http.js';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('read-only public server serves live views, blocks all writes/control, and receives SSE from admin server', async () => {
  const db = openDb(':memory:');
  const store = new Store(db);
  store.createTeam('test', { number: 1, name: 'Alpha', code: 'ALP', color: '#3AB8FF', university: 'Free University', members: ['Alice'] });

  const admin = createApp({ store, publicDir });
  const pub = createApp({ store, publicDir, readOnly: true });
  const adminPort = await listen(admin);
  const pubPort = await listen(pub);
  const adminUrl = `http://127.0.0.1:${adminPort}`;
  const pubUrl = `http://127.0.0.1:${pubPort}`;

  try {
    // Admin login works on admin server
    const login = await fetch(`${adminUrl}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234', name: 'Organiser' }),
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();

    // Public read-only routes work
    const stateRes = await fetch(`${pubUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.readOnly, true);
    assert.equal(state.teams.length, 1);

    for (const p of ['/', '/teams', '/team/1', '/screen']) {
      const r = await fetch(`${pubUrl}${p}`, { redirect: 'manual' });
      assert.equal(r.status, 200, p);
    }

    // Control and print pages are blocked on the public server
    for (const p of ['/control', '/control.html']) {
      const r = await fetch(`${pubUrl}${p}`, { redirect: 'manual' });
      assert.equal(r.status, 302, p);
      assert.equal(r.headers.get('location'), '/');
    }
    for (const p of ['/print', '/print.html', '/js/control/main.js']) {
      const r = await fetch(`${pubUrl}${p}`);
      assert.equal(r.status, 404, p);
    }

    // All login, read-control, and write API endpoints are rejected on the public server even with a valid admin token
    const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const blocked = [
      ['POST', '/api/login', { pin: '1234', name: 'Intruder' }],
      ['GET', '/api/control/state', null],
      ['GET', '/api/backups', null],
      ['GET', '/api/export/results.csv', null],
      ['PUT', '/api/settings', { eventName: 'Hacked' }],
      ['POST', '/api/teams', { name: 'Fake' }],
      ['POST', '/api/pin', { oldPin: '1234', newPin: '9999' }],
      ['DELETE', '/api/ko', null],
    ];
    for (const [method, p, body] of blocked) {
      const r = await fetch(`${pubUrl}${p}`, { method, headers: authHeaders, body: body ? JSON.stringify(body) : undefined });
      assert.equal(r.status, 403, `${method} ${p}`);
    }

    // Live SSE stream on the public server receives updates triggered via the admin server
    const ac = new AbortController();
    const sse = await fetch(`${pubUrl}/api/events`, { signal: ac.signal });
    assert.equal(sse.status, 200);
    const reader = sse.body.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    assert.match(first, /event: change/);

    // Trigger a change on the admin server
    const addRes = await fetch(`${adminUrl}/api/teams`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ number: 2, name: 'Beta', code: 'BET', color: '#FF5D8F', university: 'Agrarian University', members: ['Bob'] }),
    });
    assert.equal(addRes.status, 200);

    const next = decoder.decode((await reader.read()).value);
    assert.match(next, /event: change/);
    ac.abort();

    // Public state now immediately reflects the new team
    const updated = await (await fetch(`${pubUrl}/api/state`)).json();
    assert.equal(updated.teams.length, 2);
  } finally {
    await new Promise((r) => admin.close(r));
    await new Promise((r) => pub.close(r));
    db.close();
  }
});
