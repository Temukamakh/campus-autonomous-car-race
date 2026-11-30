import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../public/js/shared/settings.js';
import { raceOutcome, aloneOutcome, computeStandings, pairSwissRound, suggestSwissRounds } from '../server/domain/swiss.js';
import { pairKey, seededRng } from '../server/domain/rng.js';

const S = defaultSettings();
const fin = (raw, extra = {}) => ({ status: 'finished', rawMs: raw, wallTouches: 0, inBox: true, progress: 0, ...extra });
const dnf = (progress) => ({ status: 'dnf', rawMs: null, wallTouches: 0, inBox: false, progress });
const crossed = (progress = 4) => ({ status: 'crossed', rawMs: null, wallTouches: 0, inBox: false, progress });
const dns = () => ({ status: 'dns', rawMs: null, wallTouches: 0, inBox: false, progress: 0 });
const pts = (a, b) => raceOutcome(a, b, S).map((o) => o.points);

// ------------------------------------------------------------ points
test('points: win 3, finished but lost 1, DNF 0', () => {
  assert.deepEqual(pts(fin(40000), fin(41000)), [3, 1]);
  assert.deepEqual(pts(fin(42000), fin(41000)), [1, 3]);
  assert.deepEqual(pts(fin(50000), dnf(5)), [3, 0]);
  assert.deepEqual(pts(crossed(), fin(90000)), [0, 3]);
});

test('points: penalties decide the winner', () => {
  // 40.0 + 2 wall touches = 44.0 loses to 43.0
  assert.deepEqual(pts(fin(40000, { wallTouches: 2 }), fin(43000)), [1, 3]);
  // 40.0 outside the box = 43.0 ties 43.0
  assert.deepEqual(pts(fin(40000, { inBox: false }), fin(43000)), [2, 2]);
});

test('points: exactly equal times give 2 each', () => {
  assert.deepEqual(pts(fin(41234), fin(41234)), [2, 2]);
});

test('points: both DNF, more progress gets 1, equal progress 0 each', () => {
  assert.deepEqual(pts(dnf(4), dnf(2)), [1, 0]);
  assert.deepEqual(pts(dnf(1), dnf(3)), [0, 1]);
  assert.deepEqual(pts(dnf(3), dnf(3)), [0, 0]);
});

test('points: both crossed 0 each; crossed vs DNF counts crossed progress as 0', () => {
  assert.deepEqual(pts(crossed(5), crossed(2)), [0, 0]);
  assert.deepEqual(pts(dnf(1), crossed(5)), [1, 0]);
  assert.deepEqual(pts(dnf(0), crossed(5)), [0, 0]);
});

test('points: not started (repair timeout) scores 0, the opponent scores as if alone', () => {
  assert.deepEqual(pts(dns(), fin(60000)), [0, 3]);
  assert.deepEqual(pts(dns(), dnf(5)), [0, 0]);
  assert.deepEqual(pts(dns(), dns()), [0, 0]);
});

test('bye: 3 if it finishes, else 0; a finished bye counts as a win', () => {
  assert.deepEqual(aloneOutcome(fin(70000), S), { points: 3, result: 'win', win: true });
  assert.equal(aloneOutcome(dnf(5), S).points, 0);
});

test('wins only count real wins, not 2-point ties or 1-point progress', () => {
  assert.equal(raceOutcome(fin(1000), fin(1000), S)[0].win, false);
  assert.equal(raceOutcome(dnf(3), dnf(1), S)[0].win, false);
  assert.equal(raceOutcome(fin(1000), fin(2000), S)[0].win, true);
});

// ------------------------------------------------------------ standings and tie-breaks
const teams = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, number: i + 1, withdrawn: false }));
const seeds = (n) => new Map(Array.from({ length: n }, (_, i) => [i + 1, i + 1]));
let hid = 0;
const race = (round, white, black, whiteRun, blackRun, kind = 'normal') => ({ heatId: ++hid, round, kind, white, black, whiteRun, blackRun, complete: true });

test('standings: points first, then wins', () => {
  // T1: 2+2 = 4 points, 0 wins. T3: 3+1 = 4 points, 1 win -> T3 ahead.
  const races = [
    race(1, 1, 2, fin(40000), fin(40000)),
    race(1, 3, 4, fin(40000), fin(41000)),
    race(2, 1, 4, fin(40000), fin(40000)),
    race(2, 3, 2, fin(45000), fin(41000)),
  ];
  const rows = computeStandings({ teams: teams(4), seeds: seeds(4), races, settings: S });
  const r = (id) => rows.find((x) => x.teamId === id);
  assert.equal(r(1).points, 4);
  assert.equal(r(3).points, 4);
  assert.ok(r(3).position < r(1).position);
});

test('standings: Buchholz breaks a tie on points and wins', () => {
  // T1 beats T2 (who then wins everything else); T3 beats T4 (who loses everything).
  const races = [
    race(1, 1, 2, fin(40000), fin(41000)),
    race(1, 3, 4, fin(40000), fin(41000)),
    race(2, 2, 4, fin(40000), fin(41000)),
    race(2, 1, 3, dnf(1), dnf(1)), // 0-0, no wins
  ];
  const rows = computeStandings({ teams: teams(4), seeds: seeds(4), races, settings: S });
  const r = (id) => rows.find((x) => x.teamId === id);
  assert.equal(r(1).points, r(3).points);
  assert.equal(r(1).wins, r(3).wins);
  assert.ok(r(1).buchholz > r(3).buchholz, 'T1 faced stronger opponents');
  assert.ok(r(1).position < r(3).position);
});

test('standings: best day-2 time, then qualifying rank', () => {
  const races = [
    race(1, 1, 2, fin(40000), fin(39000)), // T2 wins, best 39.0
    race(1, 3, 4, fin(38000), fin(42000)), // T3 wins, best 38.0
  ];
  const rows = computeStandings({ teams: teams(4), seeds: seeds(4), races, settings: S });
  // T2 and T3: 3 pts, 1 win, Buchholz 1 each -> T3 has the faster time
  assert.deepEqual(rows.slice(0, 2).map((r) => r.teamId), [3, 2]);
  // Same again with equal times: falls back to qualifying rank
  const rows2 = computeStandings({ teams: teams(4), seeds: seeds(4), races: [race(1, 1, 2, fin(40000), fin(39000)), race(1, 3, 4, fin(39000), fin(42000))], settings: S });
  assert.deepEqual(rows2.slice(0, 2).map((r) => r.teamId), [2, 3]);
});

test('standings: bye counts once, Buchholz ignores the bye', () => {
  const races = [race(1, 3, null, fin(50000), null, 'bye'), race(1, 1, 2, fin(40000), fin(41000))];
  const rows = computeStandings({ teams: teams(3), seeds: seeds(3), races, settings: S });
  const t3 = rows.find((x) => x.teamId === 3);
  assert.equal(t3.points, 3);
  assert.equal(t3.byes, 1);
  assert.equal(t3.buchholz, 0);
  assert.equal(t3.whites, 1);
});

// ------------------------------------------------------------ pairing
function standingsFrom(n, races) {
  return computeStandings({ teams: teams(n), seeds: seeds(n), races, settings: S });
}

test('round 1: top half against bottom half (1 v 22 ... 21 v 42)', () => {
  const p = pairSwissRound({ roundNumber: 1, standings: standingsFrom(42, []), activeIds: new Set(teams(42).map((t) => t.id)) });
  const pairs = p.heats.map((h) => [Math.min(h.white, h.black), Math.max(h.white, h.black)]);
  assert.deepEqual(pairs[0], [1, 22]);
  assert.deepEqual(pairs[1], [2, 23]);
  assert.deepEqual(pairs[20], [21, 42]);
  assert.equal(p.bye, null);
  assert.ok(p.heats.every((h) => h.choice), 'round 1: equal white counts, higher seed chooses');
  assert.ok(p.heats.every((h) => h.chooser === Math.min(h.white, h.black)), 'the higher seed is the one who chooses');
  const whites = p.heats.filter((h) => h.white < h.black).length;
  assert.ok(whites >= 9 && whites <= 12, 'suggested halves are mixed so round 2 can pair winners with winners');
});

test('round 1 with an odd count: the lowest-ranked team gets the bye', () => {
  const p = pairSwissRound({ roundNumber: 1, standings: standingsFrom(9, []), activeIds: new Set(teams(9).map((t) => t.id)) });
  assert.equal(p.bye, 9);
  assert.deepEqual(p.heats.filter((h) => !h.bye).map((h) => [Math.min(h.white, h.black), Math.max(h.white, h.black)]), [[1, 5], [2, 6], [3, 7], [4, 8]]);
});

test('later rounds: within a points group the top meets the middle', () => {
  // 8 teams after round 1 (1v5, 6v2, 3v7, 8v4: white first): winners 1..4 on 3 pts, losers 5..8 on 1 pt.
  const r1 = [[1, 5, 1], [6, 2, 2], [3, 7, 3], [8, 4, 4]].map(([w, b, winner]) => race(1, w, b, fin(winner === w ? 40000 : 41000), fin(winner === b ? 40000 : 41000)));
  const st = standingsFrom(8, r1);
  const p = pairSwissRound({ roundNumber: 2, standings: st, activeIds: new Set(teams(8).map((t) => t.id)) });
  const pairs = p.heats.map((h) => [Math.min(h.white, h.black), Math.max(h.white, h.black)]).sort((a, b) => a[0] - b[0]);
  // Ideal 1v3 / 2v4 would give 1 and 3 a second white run, so the next team in the group is used: 1v4, 2v3.
  assert.deepEqual(pairs, [[1, 4], [2, 3], [5, 8], [6, 7]]);
  // White goes to the team that ran black in round 1
  const ranWhite = new Set([1, 6, 3, 8]);
  for (const h of p.heats) assert.ok(!ranWhite.has(h.white) && ranWhite.has(h.black));
  assert.equal(p.relaxedHalves, false);
  assert.ok(p.heats.every((h) => !h.float), 'nobody had to float to another points group');
});

test('backtracking finds a pairing where greedy pairing gets stuck', () => {
  // 4 teams, everyone 0 points. 1 has played 2 and 3; greedy would pair 1-? only with 4, then 2-3 must be free.
  const races = [race(1, 1, 2, dnf(0), dnf(0)), race(1, 3, 4, dnf(0), dnf(0)), race(2, 3, 1, dnf(0), dnf(0)), race(2, 2, 4, dnf(0), dnf(0))];
  const st = standingsFrom(4, races);
  const p = pairSwissRound({ roundNumber: 3, standings: st, activeIds: new Set([1, 2, 3, 4]) });
  const pairs = p.heats.map((h) => pairKey(h.white, h.black)).sort();
  assert.deepEqual(pairs, ['1-4', '2-3']);
});

test('returns null when every pairing would be a rematch', () => {
  const races = [race(1, 1, 2, dnf(0), dnf(0)), race(1, 3, 4, dnf(0), dnf(0)), race(2, 1, 3, dnf(0), dnf(0)), race(2, 2, 4, dnf(0), dnf(0)), race(3, 1, 4, dnf(0), dnf(0)), race(3, 2, 3, dnf(0), dnf(0))];
  assert.equal(pairSwissRound({ roundNumber: 4, standings: standingsFrom(4, races), activeIds: new Set([1, 2, 3, 4]) }), null);
});

test('round count suggestion follows the brief and never forces a rematch', () => {
  assert.equal(suggestSwissRounds(42), 4);
  assert.equal(suggestSwissRounds(36), 4);
  assert.equal(suggestSwissRounds(31), 4);
  assert.equal(suggestSwissRounds(30), 6);
  assert.equal(suggestSwissRounds(24), 6);
  assert.equal(suggestSwissRounds(12), 6);
  assert.equal(suggestSwissRounds(8), 6);
  assert.equal(suggestSwissRounds(6), 4);
  assert.equal(suggestSwissRounds(4), 2);
});

/** Plays a whole Swiss event with random results and checks every pairing rule. Returns the number of relaxed rounds. */
function simulateSwiss(n, rounds, seed) {
  const rng = seededRng(seed);
  const races = [];
  const active = new Set(teams(n).map((t) => t.id));
  const randomRun = () => {
    const x = rng();
    if (x < 0.75) return fin(30000 + Math.floor(rng() * 30000));
    if (x < 0.9) return dnf(Math.floor(rng() * 6));
    return crossed();
  };
  let relaxed = 0;
  for (let round = 1; round <= rounds; round++) {
    const st = standingsFrom(n, races);
    const p = pairSwissRound({ roundNumber: round, standings: st, activeIds: active, roundsLeft: rounds - round });
    assert.ok(p, `n=${n} round=${round}: a pairing must be found`);
    if (p.relaxedHalves) relaxed++;
    const seen = new Set();
    const prev = new Set(races.filter((r) => r.white && r.black).map((r) => pairKey(r.white, r.black)));
    for (const h of p.heats) {
      for (const id of [h.white, h.black]) if (id != null) { assert.ok(!seen.has(id), 'a team races once per round'); seen.add(id); }
      if (h.white != null && h.black != null) assert.ok(!prev.has(pairKey(h.white, h.black)), `n=${n} round=${round}: rematch`);
      races.push(race(round, h.white, h.black, h.white != null ? randomRun() : null, h.black != null ? randomRun() : null, h.bye ? 'bye' : 'normal'));
    }
    assert.equal(seen.size, n, 'every team races every round');
  }
  const final = standingsFrom(n, races);
  for (const r of final) {
    assert.ok(r.byes <= 1, `n=${n}: team ${r.teamId} had ${r.byes} byes`);
    if (rounds % 2 === 0 && relaxed === 0) assert.equal(r.whites, r.blacks, `n=${n}: team ${r.teamId} halves ${r.whites}/${r.blacks}`);
  }
  return relaxed;
}

test('pairing rules hold for every team count 8..42 with the suggested number of rounds', () => {
  const report = [];
  for (let n = 8; n <= 42; n++) {
    let relaxed = 0;
    for (let s = 1; s <= 20; s++) relaxed += simulateSwiss(n, suggestSwissRounds(n), n * 100 + s);
    if (relaxed) report.push(`${n} teams: ${relaxed} relaxed round(s) in 20 events`);
  }
  assert.deepEqual(report, [], 'half balance had to be relaxed');
});
