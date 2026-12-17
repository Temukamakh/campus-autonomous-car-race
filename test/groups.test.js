// Group stage (6 groups of 5) + Top 16 single-race knockout bracket tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { Store } from '../server/store.js';
import { createApp } from '../server/http.js';
import { defaultSettings } from '../public/js/shared/settings.js';
import { snakeSeedGroups, buildGroupHeats, computeGroupStandings } from '../server/domain/groups.js';
import { bracketPlan, matchOutcome } from '../server/domain/knockout.js';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const S = defaultSettings();

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('snakeSeedGroups splits 30 teams into 6 balanced groups of 5 in snake order', () => {
  const ids = Array.from({ length: 30 }, (_, i) => i + 1);
  const groups = snakeSeedGroups(ids, 6);
  assert.deepEqual(Object.keys(groups), ['A', 'B', 'C', 'D', 'E', 'F']);
  for (const idsInGroup of Object.values(groups)) assert.equal(idsInGroup.length, 5);
  assert.deepEqual(groups.A, [1, 12, 13, 24, 25]);
  assert.deepEqual(groups.F, [6, 7, 18, 19, 30]);
});

test('buildGroupHeats creates 60 interleaved round-robin heats with every intra-group pair once', () => {
  const ids = Array.from({ length: 30 }, (_, i) => i + 1);
  const groups = snakeSeedGroups(ids, 6);
  const seeds = new Map(ids.map((id, i) => [id, i + 1]));
  const heats = buildGroupHeats(groups, seeds);
  assert.equal(heats.length, 60);
  // First 6 heats are interleaved across groups A..F
  assert.deepEqual(heats.slice(0, 6).map((h) => h.group), ['A', 'B', 'C', 'D', 'E', 'F']);
  // Every group has 10 unique pairs (C(5,2) = 10)
  for (const name of Object.keys(groups)) {
    const pairs = new Set();
    for (const h of heats.filter((x) => x.group === name)) {
      const key = [h.white, h.black].sort((a, b) => a - b).join('-');
      pairs.add(key);
    }
    assert.equal(pairs.size, 10, `group ${name} should have 10 unique pairs`);
  }
});

test('bracketPlan(16) and single-race matchOutcome decide on 1 race', () => {
  const plan = bracketPlan(16);
  assert.equal(plan.matches.length, 16); // 8 R16 + 4 QF + 2 SF + 3P + F
  assert.deepEqual(
    plan.matches.filter((m) => m.round === 'R16').map((m) => [m.a.seed, m.b.seed]),
    [[1, 16], [8, 9], [4, 13], [5, 12], [2, 15], [7, 10], [3, 14], [6, 11]],
  );
  const fin = (raw) => ({ status: 'finished', rawMs: raw, wallTouches: 0, inBox: true, progress: 0 });
  const o = matchOutcome({ races: [{ runA: fin(38000), runB: fin(41000), complete: true }], posA: 1, posB: 16, racesPerMatch: 1 }, S);
  assert.equal(o.decided, true);
  assert.equal(o.winner, 'a');
  assert.equal(o.reason, 'time');
});

test('full 30-team championship: 6 groups -> 60 heats -> Top 16 single-race KO -> final classification', () => {
  const db = openDb(':memory:');
  const store = new Store(db);
  try {
    for (let i = 1; i <= 30; i++) {
      const c1 = String.fromCharCode(65 + Math.floor((i - 1) / 26));
      const c2 = String.fromCharCode(65 + ((i - 1) % 26));
      store.createTeam('op', {
        number: i,
        name: `Team ${i}`,
        code: `T${c1}${c2}`,
        color: '#3AB8FF',
        university: i % 2 ? 'Agrarian University' : 'Free University',
        members: [`Driver ${i}`],
      });
    }

    // Preview & confirm 6 groups of 5
    const preview = store.previewGroups(6);
    assert.equal(Object.keys(preview.groups).length, 6);
    assert.equal(preview.heats.length, 60);
    store.confirmGroups('op', preview.groups);

    const s1 = store.state();
    assert.equal(s1.groups.generated, true);
    assert.equal(Object.keys(s1.groups.groups).length, 6);
    assert.equal(s1.heats.filter((h) => h.stage === 'group').length, 60);

    // KO is blocked until all 60 group heats finish
    assert.match(store.koBlocker(), /group heats/i);

    // Run all 60 group heats: lower teamId always finishes faster
    const groupHeats = s1.heats.filter((h) => h.stage === 'group').sort((a, b) => a.orderKey - b.orderKey);
    for (const ht of groupHeats) {
      const wMs = 30000 + ht.white * 200;
      const bMs = 30000 + ht.black * 200;
      store.saveHeatResult('op', ht.id, {
        version: ht.version,
        white: { status: 'finished', rawMs: wMs, wallTouches: 0, inBox: true, progress: 0 },
        black: { status: 'finished', rawMs: bMs, wallTouches: 0, inBox: true, progress: 0 },
      });
    }

    const gs = store.groupStandings();
    assert.equal(gs.advancing.length, 16);
    assert.equal(Object.values(gs.tables).reduce((n, rows) => n + rows.filter((r) => r.qualified).length, 0), 16);

    // Confirm Top 16 single-race knockout
    assert.equal(store.koBlocker(), null);
    const koPrev = store.previewKnockout();
    assert.equal(koPrev.size, 16);
    assert.equal(koPrev.singleRace, true);
    store.confirmKnockout('op', koPrev.seeds.map((x) => x.teamId));

    // Test lane swap on a single-race R16 heat
    const firstKo = store.state().heats.find((h) => h.stage === 'ko' && h.status === 'pending');
    const origWhite = firstKo.white;
    const origBlack = firstKo.black;
    store.swapHalves('op', firstKo.id, firstKo.version);
    const swapped = store.state().heats.find((h) => h.id === firstKo.id);
    assert.equal(swapped.white, origBlack);
    assert.equal(swapped.black, origWhite);

    // Play through all KO rounds (R16 -> QF -> SF -> 3P & F = 16 matches, 1 race each)
    let koPlayed = 0;
    for (let guard = 0; guard < 30; guard++) {
      const pending = store.state().heats.filter((h) => h.stage === 'ko' && h.status === 'pending');
      if (!pending.length) break;
      for (const ht of pending) {
        store.saveHeatResult('op', ht.id, {
          version: ht.version,
          white: { status: 'finished', rawMs: 30000 + ht.white * 100, wallTouches: 0, inBox: true, progress: 0 },
          black: { status: 'finished', rawMs: 30000 + ht.black * 100, wallTouches: 0, inBox: true, progress: 0 },
        });
        koPlayed++;
      }
    }
    assert.equal(koPlayed, 16);

    const finalState = store.state();
    assert.equal(finalState.ko.size, 16);
    assert.equal(finalState.ko.singleRace, true);
    assert.equal(finalState.classification.complete, true);
    assert.equal(finalState.classification.rows.length, 30);
    assert.equal(finalState.classification.rows[0].how, 'final');
  } finally {
    db.close();
  }
});

test('public read-only server serves /qualifying, /groups, /bracket and blocks group mutations', async () => {
  const db = openDb(':memory:');
  const store = new Store(db);
  const pub = createApp({ store, publicDir, readOnly: true });
  const port = await listen(pub);
  const url = `http://127.0.0.1:${port}`;
  try {
    for (const p of ['/qualifying', '/groups', '/bracket']) {
      const r = await fetch(`${url}${p}`);
      assert.equal(r.status, 200, p);
    }
    for (const [method, p] of [['POST', '/api/groups/preview'], ['POST', '/api/groups'], ['DELETE', '/api/groups']]) {
      const r = await fetch(`${url}${p}`, { method });
      assert.equal(r.status, 403, `${method} ${p}`);
    }
  } finally {
    await new Promise((r) => pub.close(r));
    db.close();
  }
});
