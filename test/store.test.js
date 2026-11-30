import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { Store } from '../server/store.js';
import { INSPECTION_ITEMS } from '../server/domain/teams.js';
import { seededRng } from '../server/domain/rng.js';

const OP = 'Tester';

function setup(n = 6, seed = 1) {
  const store = new Store(openDb(':memory:'), { rng: seededRng(seed) });
  const csv = 'number,name,robot,member1,member2\n' + Array.from({ length: n }, (_, i) => `${i + 1},Team ${String.fromCharCode(65 + i)}${String.fromCharCode(75 + i)}x,Bot${i + 1},Ana,Gio`).join('\n');
  const res = store.importTeams(OP, csv, false);
  assert.equal(res.imported, n);
  for (const t of store.teamRows()) for (const item of INSPECTION_ITEMS) store.setInspection(OP, t.id, item, 'pass');
  return store;
}

function runRound(store, round, resultFor) {
  const preview = store.previewQualiRound(round);
  store.confirmQualiRound(OP, round, preview.heats);
  for (const h of store.heatRows('quali').filter((x) => x.round === round && x.status === 'pending')) {
    const body = { version: h.version };
    for (const half of ['white', 'black']) if (h[half] != null) body[half] = resultFor(h[half], half);
    store.saveHeatResult(OP, h.id, body);
  }
}
const finished = (ms) => ({ status: 'finished', rawMs: ms, wallTouches: 0, inBox: true });

test('CSV import validates and assigns codes and colours', () => {
  const store = new Store(openDb(':memory:'));
  const r = store.importTeams(OP, 'number;name;code\n1;Volta;VLT\n2;Volta;\n3;;\n', true);
  assert.equal(r.errors.length, 1); // missing name on line 4
  assert.equal(r.errors[0].line, 4);
  assert.equal(r.preview[1].code.length, 3);
  assert.notEqual(r.preview[1].code, 'VLT');
  assert.equal(store.teamRows().length, 0, 'dry run saves nothing');
  const bad = store.importTeams(OP, 'number,name\n1,A\n1,B\n', false);
  assert.equal(bad.imported, 0, 'nothing imported when any row fails');
});

test('only teams that passed all inspection items can be drawn', () => {
  const store = setup(4);
  const t = store.teamRows()[0];
  store.setInspection(OP, t.id, 'battery', 'fail');
  const p = store.previewQualiRound('A');
  const ids = p.heats.flatMap((h) => [h.white, h.black]).filter((x) => x != null);
  assert.ok(!ids.includes(t.id));
  assert.equal(store.state().teams.find((x) => x.id === t.id).status, 'failed');
});

test('full qualifying: rounds A, B, last chance, ranking and publish', () => {
  const store = setup(7);
  const teams = store.teamRows();
  const slow = teams[6].id;
  // Team 7 never finishes on black; everyone else finishes.
  const result = (id, half) => (id === slow && half === 'black' ? { status: 'dnf', progress: 3 } : finished(40000 + id * 100 + (half === 'black' ? 50 : 0)));
  runRound(store, 'A', result);
  runRound(store, 'B', result);
  assert.throws(() => store.previewQualiRound('A'), /already/);
  const lc = store.previewQualiRound('LC');
  assert.deepEqual(lc.needs, [{ teamId: slow, half: 'black' }]);
  store.confirmQualiRound(OP, 'LC', lc.heats);
  const lcHeat = store.heatRows('quali').find((h) => h.round === 'LC');
  store.saveHeatResult(OP, lcHeat.id, { version: lcHeat.version, black: finished(45000) });
  const { rows } = store.qualiRanking();
  assert.equal(rows[0].teamId, teams[0].id);
  assert.ok(rows.every((r) => r.group === 1));
  store.publishQualifying(OP, false);
  assert.equal(store.state().quali.published.outdated, false);
});

test('hindered run creates a rerun at the front of the queue and does not count', () => {
  const store = setup(4);
  const p = store.previewQualiRound('A');
  store.confirmQualiRound(OP, 'A', p.heats);
  const [h1, h2] = store.heatRows('quali');
  store.saveHeatResult(OP, h1.id, { version: h1.version, white: { status: 'crossed', progress: 2 }, black: { ...finished(50000), hindered: true } });
  const state = store.state();
  const rerun = state.heats.find((h) => h.id === state.queue.current);
  assert.equal(rerun.kind, 'rerun');
  assert.equal(rerun.black, h1.black);
  assert.equal(rerun.white, null);
  assert.equal(state.queue.onDeck, h2.id);
  // The hindered run must not count
  assert.equal(store.qualiRanking().rows.find((r) => r.teamId === h1.black).bestBlack, null);
  store.saveHeatResult(OP, rerun.id, { version: rerun.version, black: finished(41000) });
  assert.equal(store.qualiRanking().rows.find((r) => r.teamId === h1.black).bestBlack, 41000);
});

test('removing "hindered" cancels a pending rerun; a raced rerun blocks it', () => {
  const store = setup(4);
  store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
  const h1 = store.heatRows('quali')[0];
  store.saveHeatResult(OP, h1.id, { version: h1.version, white: finished(40000), black: { status: 'dnf', progress: 1, hindered: true } });
  let h = store.heat(h1.id);
  store.saveHeatResult(OP, h1.id, { version: h.version, white: finished(40000), black: { status: 'dnf', progress: 1 } });
  assert.equal(store.heatRows('quali').filter((x) => x.kind === 'rerun' && x.status === 'pending').length, 0);
  h = store.heat(h1.id);
  store.saveHeatResult(OP, h1.id, { version: h.version, white: finished(40000), black: { status: 'dnf', progress: 1, hindered: true } });
  const rerun = store.heatRows('quali').find((x) => x.kind === 'rerun' && x.status === 'pending');
  store.saveHeatResult(OP, rerun.id, { version: rerun.version, black: finished(42000) });
  h = store.heat(h1.id);
  assert.throws(() => store.saveHeatResult(OP, h1.id, { version: h.version, white: finished(40000), black: { status: 'dnf', progress: 1 } }), /already been raced/);
});

test('two operators: a stale version is refused, data stays intact', () => {
  const store = setup(4);
  store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
  const h = store.heatRows('quali')[0];
  store.saveHeatResult('Op1', h.id, { version: h.version, white: finished(40000), black: finished(41000) });
  assert.throws(() => store.saveHeatResult('Op2', h.id, { version: h.version, white: finished(39000), black: finished(41000) }), /changed by someone else/);
  const runs = store.runRows().filter((r) => r.heatId === h.id);
  assert.equal(runs.find((r) => r.half === 'white').rawMs, 40000);
});

test('corrections recalculate the ranking and are audited', () => {
  const store = setup(4);
  runRound(store, 'A', (id) => finished(40000 + id * 1000));
  const firstBefore = store.qualiRanking().rows[0].teamId;
  const lastTeam = store.qualiRanking().rows[3].teamId;
  // Correct only lastTeam's two runs; the opponents keep their original times.
  for (const half of ['white', 'black']) {
    const heat = store.heatRows('quali').find((h) => h[half] === lastTeam);
    const other = half === 'white' ? 'black' : 'white';
    const body = { version: heat.version, [half]: finished(30000) };
    if (heat[other] != null) body[other] = finished(40000 + heat[other] * 1000);
    store.saveHeatResult(OP, heat.id, body);
  }
  assert.equal(store.qualiRanking().rows[0].teamId, lastTeam);
  assert.notEqual(firstBefore, lastTeam);
  const corrections = store.audit().filter((a) => a.action === 'heat.correct');
  assert.equal(corrections.length, 2);
  assert.ok(corrections[0].before && corrections[0].after);
});

test('withdrawing keeps results and removes the team from upcoming heats', () => {
  const store = setup(4);
  store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
  const [h1] = store.heatRows('quali');
  store.saveHeatResult(OP, h1.id, { version: h1.version, white: finished(40000), black: finished(41000) });
  const gone = h1.white;
  const r = store.setWithdrawn(OP, gone, true);
  assert.equal(r.removedFromHeats, 1);
  assert.ok(store.heatRows('quali').filter((h) => h.status === 'pending').every((h) => h.white !== gone && h.black !== gone));
  const row = store.qualiRanking().rows.find((x) => x.teamId === gone);
  assert.equal(row.bestWhite, 40000);
  assert.equal(row.withdrawn, true);
  assert.throws(() => store.previewQualiRound('B').heats.forEach((h) => { if (h.white === gone || h.black === gone) throw new Error('drawn'); }) || (() => { throw new Error('ok'); })(), /ok/);
});

test('a round with results cannot be discarded; one without can', () => {
  const store = setup(4);
  store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
  store.discardQualiRound(OP, 'A');
  assert.equal(store.heatRows('quali').length, 0);
  store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
  const h = store.heatRows('quali')[0];
  store.saveHeatResult(OP, h.id, { version: h.version, white: finished(40000), black: finished(41000) });
  assert.throws(() => store.discardQualiRound(OP, 'A'), /already has results/);
});

test('PIN: default works, wrong PIN refused, change signs out other devices', () => {
  const store = new Store(openDb(':memory:'));
  assert.throws(() => store.login('0000', 'Ana'), /Wrong PIN/);
  const a = store.login('1234', 'Ana');
  const b = store.login('1234', 'Gio');
  store.changePin('Ana', '1234', '4321', a.token);
  assert.ok(store.session(a.token));
  assert.equal(store.session(b.token), null);
  assert.throws(() => store.login('1234', 'Gio'), /Wrong PIN/);
  assert.ok(store.login('4321', 'Gio').token);
});

test('big screen cues: fastest run, penalty and crossed banners after a new result; none for corrections', () => {
  const store = setup(4);
  const cues = [];
  store.onCue = (c) => cues.push(c);
  store.confirmQualiRound(OP, 'A', store.previewQualiRound('A').heats);
  const [h1, h2] = store.heatRows('quali');
  store.saveHeatResult(OP, h1.id, { version: h1.version, white: { status: 'finished', rawMs: 40000, wallTouches: 1, inBox: true }, black: { status: 'crossed', progress: 3 } });
  assert.deepEqual(cues.map((c) => c.banner).sort(), ['crossed', 'fastest', 'penalty']);
  assert.equal(cues.find((c) => c.banner === 'penalty').penaltyMs, 2000);
  cues.length = 0;
  store.saveHeatResult(OP, h2.id, { version: h2.version, white: { status: 'finished', rawMs: 45000, inBox: true }, black: { status: 'finished', rawMs: 50000, inBox: true } });
  assert.deepEqual(cues, [], 'slower clean runs: no banner');
  const h1b = store.heat(h1.id);
  store.saveHeatResult(OP, h1.id, { version: h1b.version, white: { status: 'finished', rawMs: 30000, inBox: true }, black: { status: 'crossed', progress: 3 } });
  assert.deepEqual(cues, [], 'corrections do not trigger banners');
  store.setScreenView(OP, 'standings');
  assert.equal(store.state().screen.view, 'standings');
  assert.throws(() => store.setScreenView(OP, 'nope'), /Unknown view/);
});

test('a forgotten PIN is reset to the default only from the laptop, and every device is signed out', () => {
  const store = setup(2);
  const { token } = store.login('1234', 'A');
  store.changePin('A', '1234', '9876', token);
  assert.throws(() => store.login('1234', 'B'));
  store.resetPin();
  assert.equal(store.session(token), null, 'old sessions end');
  assert.ok(store.login('1234', 'B').defaultPin);
  assert.ok(store.audit().some((a) => a.action === 'pin.reset'), 'the reset is in the audit log');
});

test('more teams than palette colours: colours cycle evenly instead of repeating the first one', async () => {
  const { TEAM_PALETTE, nextColor } = await import('../server/domain/teams.js');
  const used = [];
  for (let i = 0; i < TEAM_PALETTE.length * 2 - 7; i++) used.push(nextColor(used));
  const counts = TEAM_PALETTE.map((c) => used.filter((u) => u === c).length);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, counts.join(','));
});
