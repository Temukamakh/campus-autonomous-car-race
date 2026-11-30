import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../public/js/shared/settings.js';
import { matchOutcome, bracketPlan, knockoutSize, resolveBracket, finalClassification, computeAwards } from '../server/domain/knockout.js';

const S = defaultSettings(); // time limit 120 s
const fin = (raw, extra = {}) => ({ status: 'finished', rawMs: raw, wallTouches: 0, inBox: true, progress: 0, ...extra });
const dnf = (progress) => ({ status: 'dnf', rawMs: null, wallTouches: 0, inBox: false, progress });
const crossed = (progress = 3) => ({ status: 'crossed', rawMs: null, wallTouches: 0, inBox: false, progress });
const race = (runA, runB) => ({ runA, runB, complete: true });
const outcome = (r1, r2, posA = 1, posB = 2, extra = {}) => matchOutcome({ races: [r1, r2], posA, posB, ...extra }, S);

test('winning both races wins the match, even with a higher total', () => {
  // A: 40 + 119 = 159 s; B: 41 + DNF -> 41 + 120 = 161. A wins both anyway.
  const o = outcome(race(fin(40000), fin(41000)), race(fin(119000), dnf(2)));
  assert.equal(o.winner, 'a');
  assert.equal(o.reason, 'both');
});

test('split races: lower total time wins (penalties included)', () => {
  // Race 2: B's 44.0 + 2 wall touches (4 s) = 48.0 is slower than A's 45.0, so A wins both.
  const both = outcome(race(fin(40000), fin(42000)), race(fin(45000), fin(44000, { wallTouches: 2 })));
  assert.equal(both.reason, 'both');
  // A wins race 1 (40 v 46), B wins race 2 (43 v 45): totals 85.0 v 89.0 -> A.
  const split = outcome(race(fin(40000), fin(46000)), race(fin(45000), fin(43000)));
  assert.equal(split.reason, 'time');
  assert.equal(split.winner, 'a');
  assert.deepEqual(split.totals, [85000, 89000]);
});

test('a DNF or crossed race counts as the time limit', () => {
  // A: DNF + 40.0 = 160.0; B: 50.0 + crossed = 170.0 -> A
  const o = outcome(race(dnf(5), fin(50000)), race(fin(40000), crossed()));
  assert.equal(o.reason, 'time');
  assert.equal(o.winner, 'a');
  assert.deepEqual(o.totals, [160000, 170000]);
});

test('equal totals: more total progress wins', () => {
  // Both: one DNF, one 40.0 -> 160.0 each. A's DNF had 4 bars, B's 2.
  const o = outcome(race(dnf(4), fin(40000)), race(fin(40000), dnf(2)));
  assert.equal(o.reason, 'progress');
  assert.equal(o.winner, 'a');
});

test('still tied: the higher Swiss position wins', () => {
  const o = outcome(race(dnf(3), dnf(3)), race(dnf(3), dnf(3)), 5, 4);
  assert.equal(o.reason, 'seed');
  assert.equal(o.winner, 'b');
  const o2 = outcome(race(fin(40000), fin(40000)), race(fin(41000), fin(41000)), 2, 7);
  assert.equal(o2.winner, 'a');
});

test('a match is only decided after both races; a withdrawn team loses by walkover', () => {
  const o = matchOutcome({ races: [race(fin(40000), fin(41000)), { complete: false }], posA: 1, posB: 2 }, S);
  assert.equal(o.decided, false);
  const w = matchOutcome({ races: [], posA: 1, posB: 2, withdrawnA: true }, S);
  assert.deepEqual([w.decided, w.winner, w.reason], [true, 'b', 'walkover']);
});

test('not started counts as the time limit and a loss of that race', () => {
  const dns = { status: 'dns', rawMs: null, wallTouches: 0, inBox: false, progress: 0 };
  const o = outcome(race(dns, fin(90000)), race(fin(30000), fin(31000)));
  // A: 120 + 30 = 150; B: 90 + 31 = 121 -> B, races split
  assert.equal(o.winner, 'b');
  assert.equal(o.reason, 'time');
});

test('knockout size: top 8, or top 4 with fewer than 12 teams', () => {
  assert.equal(knockoutSize(42), 8);
  assert.equal(knockoutSize(12), 8);
  assert.equal(knockoutSize(11), 4);
  assert.equal(knockoutSize(8), 4);
  assert.equal(knockoutSize(3), 2);
});

test('bracket: 1v8, 4v5, 2v7, 3v6; seeds 1 and 2 can only meet in the final', () => {
  const p = bracketPlan(8);
  const qf = p.matches.filter((m) => m.round === 'QF').map((m) => [m.a.seed, m.b.seed]);
  assert.deepEqual(qf, [[1, 8], [4, 5], [2, 7], [3, 6]]);
  const sf1 = p.matches.find((m) => m.key === 'SF1');
  assert.deepEqual([sf1.a.winner, sf1.b.winner], ['QF1', 'QF2']); // seed 1's half
  const sf2 = p.matches.find((m) => m.key === 'SF2');
  assert.deepEqual([sf2.a.winner, sf2.b.winner], ['QF3', 'QF4']); // seed 2's half
  assert.deepEqual(bracketPlan(4).matches.filter((m) => m.round === 'SF').map((m) => [m.a.seed, m.b.seed]), [[1, 4], [2, 3]]);
});

/** Play a bracket where the team with the lower id always wins (both races). */
function playBracket(size, seeds, winnerOf = (a, b) => Math.min(a, b)) {
  const plan = bracketPlan(size);
  const matchRaces = new Map();
  const swissPos = new Map(seeds.map((id, i) => [id, i + 1]));
  let matches = [];
  for (let pass = 0; pass < 4; pass++) {
    matches = resolveBracket({ plan, seeds, matchRaces, swissPos, withdrawn: new Set(), settings: S });
    for (const m of matches) {
      if (m.teamA == null || m.teamB == null || matchRaces.has(m.key)) continue;
      const w = winnerOf(m.teamA, m.teamB);
      const l = w === m.teamA ? m.teamB : m.teamA;
      const r = { complete: true, runs: { [w]: fin(40000), [l]: fin(45000) } };
      matchRaces.set(m.key, [r, r]);
    }
  }
  return resolveBracket({ plan, seeds, matchRaces, swissPos, withdrawn: new Set(), settings: S });
}

test('final classification: 1–4 from the final and 3rd place, 5–8 QF losers by Swiss position, rest by Swiss', () => {
  // Swiss standings: teams 101..112 in order. Upsets: the lower seed (higher id) wins every match.
  const standings = Array.from({ length: 12 }, (_, i) => ({ teamId: 101 + i, position: i + 1, withdrawn: false }));
  const seeds = standings.slice(0, 8).map((r) => r.teamId);
  const matches = playBracket(8, seeds, (a, b) => Math.max(a, b));
  const cls = finalClassification({ standings, matches, size: 8 });
  assert.equal(cls.complete, true);
  const order = cls.rows.map((r) => r.teamId);
  // QF: 108 beat 101, 105 beat 104, 107 beat 102, 106 beat 103. SF: 108 v 105 -> 108; 107 v 106 -> 107.
  // Final 108 v 107 -> 108; 3rd: 105 v 106 -> 106.
  assert.deepEqual(order.slice(0, 4), [108, 107, 106, 105]);
  // QF losers ordered by Swiss position: 101, 102, 103, 104
  assert.deepEqual(order.slice(4, 8), [101, 102, 103, 104]);
  assert.deepEqual(order.slice(8), [109, 110, 111, 112]);
  assert.deepEqual(cls.rows.map((r) => r.position), Array.from({ length: 12 }, (_, i) => i + 1));
});

test('final classification with a top-4 knockout', () => {
  const standings = Array.from({ length: 9 }, (_, i) => ({ teamId: i + 1, position: i + 1, withdrawn: false }));
  const matches = playBracket(4, [1, 2, 3, 4]);
  const cls = finalClassification({ standings, matches, size: 4 });
  assert.deepEqual(cls.rows.map((r) => r.teamId), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(cls.rows[0].how, 'final');
  assert.equal(cls.rows[2].how, 'third');
});

test('provisional classification while the knockout runs keeps semi-finalists above quarter-final losers', () => {
  const standings = Array.from({ length: 12 }, (_, i) => ({ teamId: i + 1, position: i + 1, withdrawn: false }));
  const plan = bracketPlan(8);
  const seeds = standings.slice(0, 8).map((r) => r.teamId);
  const swissPos = new Map(seeds.map((id, i) => [id, i + 1]));
  // Only QF1 played: 8 beats 1.
  const matchRaces = new Map([['QF1', [{ complete: true, runs: { 8: fin(40000), 1: fin(50000) } }, { complete: true, runs: { 8: fin(40000), 1: fin(50000) } }]]]);
  const matches = resolveBracket({ plan, seeds, matchRaces, swissPos, withdrawn: new Set(), settings: S });
  const cls = finalClassification({ standings, matches, size: 8 });
  assert.equal(cls.complete, false);
  assert.ok(cls.rows.every((r) => r.provisional));
  const pos = (id) => cls.rows.find((r) => r.teamId === id).position;
  assert.ok(pos(8) < pos(1), 'the QF winner is above the QF loser');
  assert.ok(pos(1) <= 8, 'a QF loser is still in the top 8');
});

test('awards: fastest valid run, best qualifier, most Swiss points (ties listed)', () => {
  const runs = [
    { id: 1, teamId: 5, half: 'white', ...fin(40000) },
    { id: 2, teamId: 6, half: 'black', ...fin(36000, { wallTouches: 1 }) }, // 38.0
    { id: 3, teamId: 7, half: 'white', ...dnf(4) },
    { id: 4, teamId: 8, half: 'black', ...fin(37500) },
  ];
  const a = computeAwards({ runs, qualiRanking: [{ teamId: 9 }], standings: [{ teamId: 5, points: 12, played: 4 }, { teamId: 6, points: 12, played: 4 }, { teamId: 7, points: 3, played: 4 }], settings: S });
  assert.equal(a.fastestRun.teamId, 8);
  assert.equal(a.fastestRun.totalMs, 37500);
  assert.equal(a.bestQualifier.teamId, 9);
  assert.deepEqual(a.mostSwissPoints, { points: 12, teamIds: [5, 6] });
});
