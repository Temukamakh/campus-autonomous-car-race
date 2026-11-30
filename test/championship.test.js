// Whole-championship simulations through the real Store (database, validation, reruns, timeouts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { Store } from '../server/store.js';
import { INSPECTION_ITEMS } from '../server/domain/teams.js';
import { seededRng, pairKey } from '../server/domain/rng.js';
import { compareStandings } from '../server/domain/swiss.js';

const OP = 'Sim';

export function newChampionship(n, seed) {
  const store = new Store(openDb(':memory:'), { rng: seededRng(seed) });
  const csv = 'number,name\n' + Array.from({ length: n }, (_, i) => `${i + 1},Team ${i + 1}`).join('\n');
  assert.equal(store.importTeams(OP, csv, false).imported, n);
  for (const t of store.teamRows()) for (const item of INSPECTION_ITEMS) store.setInspection(OP, t.id, item, 'pass');
  return store;
}

function randomRun(rng, { allowHinder = true } = {}) {
  const x = rng();
  if (x < 0.72) return { status: 'finished', rawMs: 30000 + Math.floor(rng() * 40000), wallTouches: rng() < 0.3 ? 1 + Math.floor(rng() * 3) : 0, inBox: rng() < 0.8, restartUsed: rng() < 0.05, hindered: allowHinder && rng() < 0.03 };
  if (x < 0.9) return { status: 'dnf', progress: Math.floor(rng() * 6), wallTouches: Math.floor(rng() * 3) };
  return { status: 'crossed', progress: Math.floor(rng() * 6) };
}

/** Run every pending heat of a stage in queue order with random results (reruns are added to the front automatically). */
export function runPending(store, stage, rng, { timeouts = false } = {}) {
  let guard = 0;
  for (;;) {
    const heat = store.heatRows().filter((h) => h.status === 'pending').sort((a, b) => a.orderKey - b.orderKey)[0];
    if (!heat || heat.stage !== stage) return;
    if (++guard > 5000) throw new Error('runaway');
    // Occasionally a team is not ready: repair timeout (once per day), and later it does not start.
    if (timeouts && rng() < 0.04 && heat.kind === 'normal' && heat.white != null && heat.black != null) {
      const team = rng() < 0.5 ? heat.white : heat.black;
      const used = store.incidents().some((i) => i.teamId === team && i.day === 2);
      if (!used) {
        store.repairTimeout(OP, heat.id, team, heat.version);
        heat.notReady = team;
        continue;
      }
    }
    const fresh = store.heat(heat.id);
    const timedOut = store.incidents().find((i) => i.heatId === heat.id);
    const body = { version: fresh.version };
    for (const half of ['white', 'black']) {
      if (fresh[half] == null) continue;
      if (timedOut && timedOut.teamId === fresh[half] && rng() < 0.5) body[half] = { status: 'dns' };
      else body[half] = randomRun(rng, { allowHinder: fresh.white != null && fresh.black != null });
    }
    store.saveHeatResult(OP, heat.id, body);
  }
}

export function runQualifying(store, rng) {
  const rounds = ['A', 'B'];
  if (store.state().quali.suggestRoundC) rounds.push('C');
  for (const r of rounds) {
    store.confirmQualiRound(OP, r, store.previewQualiRound(r).heats);
    runPending(store, 'quali', rng);
  }
  const lc = store.previewQualiRound('LC');
  if (lc.heats.length) {
    store.confirmQualiRound(OP, 'LC', lc.heats);
    runPending(store, 'quali', rng);
  }
  store.publishQualifying(OP, false);
}

function checkSwissRules(store, n) {
  const swiss = store.heatRows('swiss').filter((h) => h.status !== 'cancelled' && h.kind !== 'rerun');
  const seenPairs = new Set();
  const byRound = new Map();
  for (const h of swiss) {
    if (!byRound.has(h.round)) byRound.set(h.round, []);
    byRound.get(h.round).push(h);
    if (h.white != null && h.black != null) {
      const k = pairKey(h.white, h.black);
      assert.ok(!seenPairs.has(k), `n=${n}: rematch ${k}`);
      seenPairs.add(k);
    }
  }
  const active = store.swissActiveIds();
  for (const [round, heats] of byRound) {
    const ids = heats.flatMap((h) => [h.white, h.black]).filter((x) => x != null);
    assert.equal(new Set(ids).size, ids.length, `n=${n} r=${round}: a team raced twice`);
    for (const id of active) assert.ok(ids.includes(id), `n=${n} r=${round}: team ${id} missing`);
    assert.ok(heats.filter((h) => h.kind === 'bye').length === n % 2, `n=${n} r=${round}: bye count`);
  }
  const st = store.swissStandings();
  for (const r of st) assert.ok(r.byes <= 1, `n=${n}: team ${r.teamId} got ${r.byes} byes`);
  for (let i = 1; i < st.length; i++) assert.ok(compareStandings(st[i - 1], st[i]) <= 0, `n=${n}: standings not sorted at ${i}`);
  return st;
}

function checkKnockout(store, n, size) {
  const s = store.state();
  const matches = s.ko.matches;
  assert.equal(matches.length, size === 8 ? 8 : 4, `n=${n}: match count`);
  for (const m of matches) {
    assert.ok(m.outcome.decided, `n=${n}: ${m.key} decided`);
    assert.equal(m.races.length, 2, `n=${n}: ${m.key} has two races`);
  }
  // Two races per match swap halves
  for (const m of matches) {
    const [r1, r2] = m.races.map((r) => store.heat(r.heatId));
    assert.equal(r1.white, r2.black, `n=${n}: ${m.key} halves swap`);
    assert.equal(r1.black, r2.white);
  }
  // Seeds 1 and 2 are in different halves: they cannot meet in a quarter- or semi-final
  // (they may still meet in the 3rd-place match if both lose their semi-final).
  const seeds = s.ko.seeds;
  for (const m of matches) if (m.round === 'QF' || m.round === 'SF') assert.ok(!(new Set([m.teamA, m.teamB]).has(seeds[0]) && new Set([m.teamA, m.teamB]).has(seeds[1])), `n=${n}: 1 and 2 met in ${m.key}`);
  const cls = s.classification;
  assert.equal(cls.complete, true);
  assert.deepEqual(cls.rows.map((r) => r.position), cls.rows.map((_, i) => i + 1));
  assert.equal(new Set(cls.rows.map((r) => r.teamId)).size, cls.rows.length, 'nobody classified twice');
  assert.equal(cls.rows.length, s.swiss.standings.length, 'every Swiss team classified');
  const final = matches.find((m) => m.key === 'F1');
  const third = matches.find((m) => m.key === '3P1');
  assert.deepEqual(cls.rows.slice(0, 4).map((r) => r.teamId), [final.winnerId, final.loserId, third.winnerId, third.loserId]);
  if (size === 8) {
    const qfLosers = matches.filter((m) => m.round === 'QF').map((m) => m.loserId);
    const pos = new Map(s.swiss.standings.map((r) => [r.teamId, r.position]));
    assert.deepEqual(cls.rows.slice(4, 8).map((r) => r.teamId), qfLosers.sort((a, b) => pos.get(a) - pos.get(b)));
  }
  const inKo = new Set(seeds);
  const rest = cls.rows.slice(size).map((r) => r.teamId);
  assert.deepEqual(rest, s.swiss.standings.filter((r) => !inKo.has(r.teamId)).map((r) => r.teamId), 'everyone else follows the Swiss standings');
  assert.ok(s.awards.fastestRun && s.awards.bestQualifier && s.awards.mostSwissPoints);
  return store.heatRows('ko').filter((h) => h.status === 'done').length;
}

test('full championships with random results for every team count 8..42', () => {
  const lines = [];
  for (let n = 8; n <= 42; n++) {
    const rng = seededRng(n * 31);
    const store = newChampionship(n, n);
    runQualifying(store, rng);
    const qualiHeats = store.heatRows('quali').filter((h) => h.status === 'done').length;
    const planned = store.state().swiss.planned;
    for (let r = 1; r <= planned; r++) {
      const p = store.previewSwissRound();
      assert.equal(p.round, r);
      assert.equal(p.relaxedHalves, false, `n=${n} r=${r}: halves relaxed`);
      store.confirmSwissRound(OP, p.round, p.heats);
      runPending(store, 'swiss', rng, { timeouts: true });
    }
    assert.throws(() => store.previewSwissRound(), /planned rounds/);
    const st = checkSwissRules(store, n);
    for (const row of st) assert.equal(row.whites, row.blacks, `n=${n}: team ${row.teamId} ran ${row.whites} white / ${row.blacks} black`);
    // Points add up: sum of points equals the sum awarded in all races.
    const totalPoints = st.reduce((s, r) => s + r.points, 0);
    const fromResults = st.reduce((s, r) => s + r.results.reduce((a, x) => a + x.points, 0), 0);
    assert.equal(totalPoints, fromResults);
    const swissHeats = store.heatRows('swiss').filter((h) => h.status === 'done').length;

    // Knockout
    const preview = store.previewKnockout();
    assert.equal(preview.size, n < 12 ? 4 : 8);
    assert.deepEqual(preview.seeds.map((s) => s.teamId), st.filter((r) => !r.withdrawn).slice(0, preview.size).map((r) => r.teamId), 'seeds are the top of the Swiss standings');
    store.confirmKnockout(OP, preview.seeds.map((s) => s.teamId));
    runPending(store, 'ko', rng, { timeouts: true });
    const koHeats = checkKnockout(store, n, preview.size);
    const minutes = (qualiHeats + swissHeats + koHeats) * store.settings().minutesPerHeat;
    lines.push(`${String(n).padStart(2)} teams: ${qualiHeats} qualifying + ${swissHeats} Swiss (${planned} rounds) + ${koHeats} knockout heats ≈ ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min at 3 min/heat`);
  }
  console.log('\n' + lines.join('\n'));
});

test('correction: changing a round-1 result after round 3 recalculates standings without re-pairing', () => {
  const rng = seededRng(77);
  const store = newChampionship(10, 5);
  runQualifying(store, rng);
  for (let r = 1; r <= 3; r++) {
    const p = store.previewSwissRound();
    store.confirmSwissRound(OP, p.round, p.heats);
    runPending(store, 'swiss', rng);
  }
  const pairsBefore = store.heatRows('swiss').map((h) => `${h.id}:${h.white}-${h.black}`).join(',');
  // Round 1, heat 1: make white a clear winner and black a DNF.
  const h1 = store.heatRows('swiss').find((h) => h.round === '1' && h.kind === 'normal');
  const white = h1.white;
  const before = store.swissStandings().find((r) => r.teamId === white);
  const r1 = before.results.find((x) => x.round === 1);
  store.saveHeatResult(OP, h1.id, { version: store.heat(h1.id).version, white: { status: 'finished', rawMs: 20000, inBox: true }, black: { status: 'dnf', progress: 0 } });
  const after = store.swissStandings().find((r) => r.teamId === white);
  assert.equal(after.points - before.points, 3 - r1.points, 'points recalculated from the corrected raw result');
  assert.equal(after.results.find((x) => x.round === 1).points, 3);
  const pairsAfter = store.heatRows('swiss').map((h) => `${h.id}:${h.white}-${h.black}`).join(',');
  assert.equal(pairsAfter, pairsBefore, 'pairings already raced are not regenerated');
  // Opponents' Buchholz also changes
  const opp = store.swissStandings().find((r) => r.teamId === h1.black);
  assert.ok(opp.opponents.includes(white));
  // The next round is paired from the corrected standings
  const p4 = store.previewSwissRound();
  assert.equal(p4.round, 4);
});

test('repair timeout: once per day, heat moves to the end of the round, not started = 0 and opponent alone', () => {
  const rng = seededRng(9);
  const store = newChampionship(8, 2);
  runQualifying(store, rng);
  const p = store.previewSwissRound();
  store.confirmSwissRound(OP, 1, p.heats);
  const [first] = store.heatRows('swiss').filter((h) => h.status === 'pending').sort((a, b) => a.orderKey - b.orderKey);
  const team = first.white;
  store.repairTimeout(OP, first.id, team, first.version);
  const queue = store.heatRows('swiss').filter((h) => h.status === 'pending').sort((a, b) => a.orderKey - b.orderKey);
  assert.equal(queue[queue.length - 1].id, first.id, 'moved to the end of the round');
  const again = store.heat(first.id);
  assert.throws(() => store.repairTimeout(OP, again.id, team, again.version), /already used/);
  // Run the others, then record the late team as not started.
  for (const h of queue.slice(0, -1)) store.saveHeatResult(OP, h.id, { version: h.version, white: { status: 'finished', rawMs: 40000, inBox: true }, black: { status: 'finished', rawMs: 41000, inBox: true } });
  store.saveHeatResult(OP, again.id, { version: again.version, white: { status: 'dns' }, black: { status: 'finished', rawMs: 90000, inBox: false, wallTouches: 3 } });
  const st = store.swissStandings();
  assert.equal(st.find((r) => r.teamId === team).points, 0);
  assert.equal(st.find((r) => r.teamId === again.black).points, 3);
});

test('half swap only when white counts are equal; withdrawn team leaves future rounds', () => {
  const rng = seededRng(4);
  const store = newChampionship(9, 3);
  runQualifying(store, rng);
  store.confirmSwissRound(OP, 1, store.previewSwissRound().heats);
  const h = store.heatRows('swiss').find((x) => x.kind === 'normal');
  const swapped = store.swapHalves(OP, h.id, h.version);
  assert.equal(swapped.white, h.black);
  runPending(store, 'swiss', rng);
  const p2 = store.previewSwissRound();
  store.confirmSwissRound(OP, 2, p2.heats);
  const h2 = store.heatRows('swiss').find((x) => x.round === '2' && x.kind === 'normal');
  assert.throws(() => store.swapHalves(OP, h2.id, h2.version), /fixed/);
  // Withdraw a team mid-round: its opponent runs alone, and it is not paired again.
  const gone = h2.white;
  store.setWithdrawn(OP, gone, true);
  const alone = store.heat(h2.id);
  assert.equal(alone.white, null);
  runPending(store, 'swiss', rng);
  const p3 = store.previewSwissRound();
  assert.ok(p3.heats.every((x) => x.white !== gone && x.black !== gone));
  assert.ok(store.swissStandings().find((r) => r.teamId === gone).withdrawn);
});

test('Swiss rounds setting must be even and not below the rounds already generated', () => {
  const rng = seededRng(5);
  const store = newChampionship(8, 1);
  runQualifying(store, rng);
  assert.throws(() => store.updateSettings(OP, { swissRounds: 3 }), /even/);
  for (let r = 1; r <= 3; r++) { store.confirmSwissRound(OP, r, store.previewSwissRound().heats); runPending(store, 'swiss', rng); }
  assert.throws(() => store.updateSettings(OP, { swissRounds: 2 }), /already been generated/);
  store.updateSettings(OP, { swissRounds: 4 }); // cut from 6 to 4 because the day runs late
  store.confirmSwissRound(OP, 4, store.previewSwissRound().heats);
  runPending(store, 'swiss', rng);
  assert.throws(() => store.previewSwissRound(), /planned rounds/);
  for (const r of store.swissStandings()) assert.equal(r.whites, r.blacks);
});

function toKnockout(n, seed) {
  const rng = seededRng(seed);
  const store = newChampionship(n, seed);
  runQualifying(store, rng);
  const planned = store.state().swiss.planned;
  for (let r = 1; r <= planned; r++) {
    store.confirmSwissRound(OP, r, store.previewSwissRound().heats);
    runPending(store, 'swiss', rng);
  }
  const p = store.previewKnockout();
  store.confirmKnockout(OP, p.seeds.map((s) => s.teamId));
  return { store, rng };
}
const win = (store, heat, winnerTeam) => {
  const h = store.heat(heat.id);
  const body = { version: h.version };
  for (const half of ['white', 'black']) body[half] = h[half] === winnerTeam ? { status: 'finished', rawMs: 40000, inBox: true } : { status: 'finished', rawMs: 50000, inBox: true };
  store.saveHeatResult(OP, h.id, body);
};

test('knockout correction: flipping a quarter-final updates the semi-final until it has been raced', () => {
  const { store } = toKnockout(16, 21);
  const m = () => store.state().ko.matches;
  // Play all quarter-finals: the "a" team (higher seed) wins both races.
  for (const qf of m().filter((x) => x.round === 'QF')) for (const r of qf.races) win(store, store.heat(r.heatId), qf.teamA);
  const qf1 = m().find((x) => x.key === 'QF1');
  assert.equal(qf1.winnerId, qf1.teamA);
  const sf1 = m().find((x) => x.key === 'SF1');
  assert.ok([sf1.teamA, sf1.teamB].includes(qf1.teamA));
  // Correct both QF1 races so the 8th seed wins instead.
  for (const r of qf1.races) win(store, store.heat(r.heatId), qf1.teamB);
  const sf1b = m().find((x) => x.key === 'SF1');
  assert.ok([sf1b.teamA, sf1b.teamB].includes(qf1.teamB), 'semi-final now has the corrected winner');
  const sfHeats = sf1b.races.map((r) => store.heat(r.heatId));
  assert.ok(sfHeats.every((h) => h.white === qf1.teamB || h.black === qf1.teamB), 'upcoming SF heats updated');
  // Race SF1 race 1, then try to flip QF1 back: refused, nothing changes.
  win(store, sfHeats[0], qf1.teamB);
  const r1 = store.heat(qf1.races[0].heatId);
  assert.throws(() => { win(store, r1, qf1.teamA); win(store, store.heat(qf1.races[1].heatId), qf1.teamA); }, /already been raced/);
  assert.equal(m().find((x) => x.key === 'QF1').winnerId, qf1.teamB);
});

test('knockout walkover: a withdrawn team loses its match and its remaining races are cancelled', () => {
  const { store, rng } = toKnockout(10, 8); // fewer than 12 teams: top 4
  const s = store.state();
  assert.equal(s.ko.size, 4);
  const sf1 = s.ko.matches.find((x) => x.key === 'SF1');
  store.setWithdrawn(OP, sf1.teamB, true);
  const after = store.state().ko.matches.find((x) => x.key === 'SF1');
  assert.equal(after.outcome.reason, 'walkover');
  assert.equal(after.winnerId, sf1.teamA);
  assert.ok(sf1.races.every((r) => store.heat(r.heatId).status === 'cancelled'));
  runPending(store, 'ko', rng);
  const fin = store.state();
  assert.equal(fin.classification.complete, true);
  assert.ok(fin.ko.matches.find((x) => x.key === '3P1').teamA === sf1.teamB || fin.ko.matches.find((x) => x.key === '3P1').teamB === sf1.teamB);
});

test('knockout halves: race 1 can be swapped before it runs, race 2 always uses the other halves', () => {
  const { store } = toKnockout(12, 3);
  const qf = store.state().ko.matches.find((x) => x.key === 'QF2');
  const [h1, h2] = qf.races.map((r) => store.heat(r.heatId));
  store.swapHalves(OP, h1.id, h1.version);
  const [n1, n2] = [store.heat(h1.id), store.heat(h2.id)];
  assert.deepEqual([n1.white, n1.black, n2.white, n2.black], [h1.black, h1.white, h2.black, h2.white]);
  assert.throws(() => store.swapHalves(OP, n2.id, n2.version), /before race 1/);
  assert.throws(() => store.cancelHeat(OP, n1.id, n1.version), /cannot be cancelled/);
});

test('backups: automatic after every round, restore on a fresh database gives the same championship', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { exportData } = await import('../server/backup.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-backup-'));
  try {
    const rng = seededRng(12);
    const store = new Store(openDb(':memory:'), { rng, backupDir: dir });
    const csv = 'number,name\n' + Array.from({ length: 6 }, (_, i) => `${i + 1},Team ${i + 1}`).join('\n');
    store.importTeams(OP, csv, false);
    for (const t of store.teamRows()) for (const item of INSPECTION_ITEMS) store.setInspection(OP, t.id, item, 'pass');
    assert.equal(store.backups().length, 0, 'no backup before any round finishes');
    store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
    runPending(store, 'quali', rng);
    const names = store.backups().map((b) => b.name);
    assert.equal(names.length, 1);
    assert.match(names[0], /quali-A-complete\.json$/);
    store.confirmQualiRound(OP, 'B', store.previewQualiRound('B').heats);
    runPending(store, 'quali', rng);
    assert.equal(store.backups().length, 2);

    // "Another laptop": a fresh database restores the downloaded file and computes the same results.
    const file = exportData(store.db, 'download');
    const other = new Store(openDb(':memory:'), { backupDir: null });
    other.restore('Restorer', JSON.parse(JSON.stringify(file)));
    assert.deepEqual(other.qualiRanking().rows.map((r) => [r.teamId, r.total]), store.qualiRanking().rows.map((r) => [r.teamId, r.total]));
    assert.equal(other.runRows().length, store.runRows().length);
    assert.ok(other.checkPin('1234'), 'the PIN comes with the backup');
    assert.ok(other.audit().some((a) => a.action === 'backup.restore'));

    // Restoring saves the current data first, so it can be undone
    const before = store.backups().length;
    const res = store.restore(OP, file);
    assert.ok(res.savedPrevious);
    assert.equal(store.backups().length, before + 1);
    // A broken file changes nothing
    assert.throws(() => store.restore(OP, { format: 'nope' }), /not a backup/);
    assert.equal(store.teamRows().length, 6);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CSV export: one row per car per heat, with penalties, totals and Swiss points', async () => {
  const { resultsCsv } = await import('../server/export.js');
  const rng = seededRng(3);
  const store = newChampionship(6, 3);
  runQualifying(store, rng);
  store.confirmSwissRound(OP, 1, store.previewSwissRound().heats);
  runPending(store, 'swiss', rng);
  const csv = resultsCsv(store);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0].replace('﻿', '').split(',')[0], 'stage');
  assert.equal(lines.length - 1, store.runRows().length);
  assert.ok(lines.some((l) => l.startsWith('Swiss,1,') && /,yes,[0-3],/.test(l)), 'Swiss rows carry points');
});
