import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../public/js/shared/settings.js';
import { parseTime, formatTime, formatGap } from '../public/js/shared/time.js';
import { runTotalMs, runProgress, validateRunInput } from '../server/domain/runs.js';
import {
  computeQualiRanking, drawQualiPairs, buildRoundHeats, buildLastChanceHeats,
  lastChanceNeeds, timingColours, spreadHeats,
} from '../server/domain/qualifying.js';
import { seededRng, pairKey } from '../server/domain/rng.js';

const S = defaultSettings();
let runId = 0;
const fin = (teamId, half, raw, extra = {}) => ({ id: ++runId, teamId, half, status: 'finished', rawMs: raw, wallTouches: 0, inBox: 1, progress: 0, ...extra });
const dnf = (teamId, half, progress) => ({ id: ++runId, teamId, half, status: 'dnf', rawMs: null, wallTouches: 0, inBox: 0, progress });
const crossed = (teamId, half, progress = 5) => ({ id: ++runId, teamId, half, status: 'crossed', rawMs: null, wallTouches: 0, inBox: 0, progress });
const team = (id, number = id) => ({ id, number, withdrawn: 0 });
const order = (rows) => rows.map((r) => r.teamId);

// ------------------------------------------------------------ time helpers
test('parseTime accepts dots, commas, minutes', () => {
  assert.equal(parseTime('41.27'), 41270);
  assert.equal(parseTime('41,2'), 41200);
  assert.equal(parseTime('1:02.345'), 62345);
  assert.equal(parseTime('41'), 41000);
  assert.equal(parseTime(''), null);
  assert.equal(parseTime('abc'), null);
  assert.equal(parseTime('1:75'), null);
  assert.equal(formatTime(41270), '41.270');
  assert.equal(formatTime(62345), '1:02.345');
  assert.equal(formatTime(41275, 2), '41.28');
  assert.equal(formatGap(840), '+0.840');
});

// ------------------------------------------------------------ run scoring
test('penalties: +2 s per wall touch, +3 s outside the box', () => {
  assert.equal(runTotalMs(fin(1, 'white', 40000, { wallTouches: 2, inBox: 1 }), S), 44000);
  assert.equal(runTotalMs(fin(1, 'white', 40000, { wallTouches: 1, inBox: 0 }), S), 45000);
  assert.equal(runTotalMs(dnf(1, 'white', 3), S), null);
  assert.equal(runTotalMs(crossed(1, 'white'), S), null);
});

test('progress: finished = all bars, crossed counts as 0', () => {
  assert.equal(runProgress(fin(1, 'white', 40000), S), S.barsTotal);
  assert.equal(runProgress(dnf(1, 'white', 3), S), 3);
  assert.equal(runProgress(crossed(1, 'white', 5), S), 0);
});

test('validateRunInput rejects times over the limit and missing times', () => {
  assert.throws(() => validateRunInput({ status: 'finished', rawMs: 121000 }, S), /limit/);
  assert.throws(() => validateRunInput({ status: 'finished' }, S), /time/);
  assert.throws(() => validateRunInput({ status: 'weird' }, S));
  const r = validateRunInput({ status: 'dnf', progress: 99, inBox: true, rawMs: 5000 }, S);
  assert.equal(r.progress, S.barsTotal);
  assert.equal(r.rawMs, null);
  assert.equal(r.inBox, 0);
});

// ------------------------------------------------------------ ranking
test('ranking: both halves before one half before none', () => {
  const teams = [team(1), team(2), team(3)];
  const runs = [
    dnf(1, 'white', 4), dnf(1, 'black', 2),              // none
    fin(2, 'white', 30000), dnf(2, 'black', 1),           // one half (fast!)
    fin(3, 'white', 50000), fin(3, 'black', 50000),       // both halves (slow)
  ];
  const rows = computeQualiRanking({ teams, runs, settings: S });
  assert.deepEqual(order(rows), [3, 2, 1]);
  assert.deepEqual(rows.map((r) => r.group), [1, 2, 3]);
});

test('ranking group 1: sum of best white and best black, penalties included', () => {
  const teams = [team(1), team(2)];
  const runs = [
    fin(1, 'white', 40000), fin(1, 'black', 40000, { wallTouches: 1 }), // 82.000
    fin(2, 'white', 41000), fin(2, 'black', 40500),                     // 81.500
    fin(1, 'white', 45000),                                              // worse, ignored
  ];
  const rows = computeQualiRanking({ teams, runs, settings: S });
  assert.deepEqual(order(rows), [2, 1]);
  assert.equal(rows[0].total, 81500);
  assert.equal(rows[1].gapMs, 500);
});

test('ranking group 2: best time on the valid half, either half', () => {
  const teams = [team(1), team(2)];
  const runs = [fin(1, 'white', 42000), fin(2, 'black', 41000), crossed(1, 'black'), dnf(2, 'white', 3)];
  assert.deepEqual(order(computeQualiRanking({ teams, runs, settings: S })), [2, 1]);
});

test('ranking group 3: most progress; crossed progress ignored', () => {
  const teams = [team(1), team(2), team(3)];
  const runs = [dnf(1, 'white', 2), crossed(2, 'white', 5), dnf(2, 'black', 1), dnf(3, 'black', 4)];
  assert.deepEqual(order(computeQualiRanking({ teams, runs, settings: S })), [3, 1, 2]);
});

test('ties in group 1: faster best single run, then progress, then race number', () => {
  const teams = [team(1, 7), team(2, 3), team(3, 5)];
  const runs = [
    fin(1, 'white', 40000), fin(1, 'black', 42000), // total 82, best single 40
    fin(2, 'white', 41000), fin(2, 'black', 41000), // total 82, best single 41
    fin(3, 'white', 39000), fin(3, 'black', 43000), // total 82, best single 39
  ];
  assert.deepEqual(order(computeQualiRanking({ teams, runs, settings: S })), [3, 1, 2]);
});

test('ties: equal everything falls back to race number', () => {
  const teams = [team(1, 9), team(2, 4)];
  const runs = [fin(1, 'white', 40000), fin(1, 'black', 40000), fin(2, 'white', 40000), fin(2, 'black', 40000)];
  assert.deepEqual(order(computeQualiRanking({ teams, runs, settings: S })), [2, 1]);
});

test('ties in group 2: same best time, then race number (progress equal = all bars)', () => {
  const teams = [team(1, 2), team(2, 1)];
  const runs = [fin(1, 'white', 40000), fin(2, 'black', 40000)];
  assert.deepEqual(order(computeQualiRanking({ teams, runs, settings: S })), [2, 1]);
});

test('ties in group 3: equal progress, then race number; teams without runs last', () => {
  const teams = [team(1, 5), team(2, 2), team(3, 1)];
  const runs = [dnf(1, 'white', 3), dnf(2, 'black', 3)];
  assert.deepEqual(order(computeQualiRanking({ teams, runs, settings: S })), [2, 1, 3]);
});

// ------------------------------------------------------------ draws
function checkRound(teamIds, heats) {
  const white = new Map(), black = new Map();
  for (const h of heats) {
    if (h.white != null) white.set(h.white, (white.get(h.white) || 0) + 1);
    if (h.black != null) black.set(h.black, (black.get(h.black) || 0) + 1);
    assert.ok(h.white !== h.black, 'team cannot race itself');
  }
  for (const id of teamIds) {
    assert.equal(white.get(id), 1, `team ${id} runs once on white`);
    assert.equal(black.get(id), 1, `team ${id} runs once on black`);
  }
}

test('every team runs once on each half, for every team count 1..42', () => {
  for (let n = 1; n <= 42; n++) {
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    const draw = drawQualiPairs(ids, { rng: seededRng(n) });
    const heats = buildRoundHeats(draw, seededRng(n + 100));
    checkRound(ids, heats);
    assert.equal(heats.length, n % 2 === 0 ? n : n + 1);
    assert.equal(draw.alone != null, n % 2 === 1);
  }
});

test('pairs differ from earlier rounds and the alone team changes (3 rounds, 4..42 teams)', () => {
  for (let n = 4; n <= 42; n++) {
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    const prevPairs = new Set();
    const prevAlone = new Set();
    for (let round = 0; round < 3; round++) {
      const draw = drawQualiPairs(ids, { previousPairs: prevPairs, previousAlone: prevAlone, rng: seededRng(n * 10 + round) });
      // With 3 rounds and n >= 8 there is always a fresh perfect matching
      if (n >= 8) assert.equal(draw.repeats, 0, `n=${n} round=${round}`);
      for (const [a, b] of draw.pairs) {
        if (n >= 8) assert.ok(!prevPairs.has(pairKey(a, b)));
        prevPairs.add(pairKey(a, b));
      }
      if (draw.alone != null) {
        assert.ok(!prevAlone.has(draw.alone), 'alone twice');
        prevAlone.add(draw.alone);
      }
    }
  }
});

test('when a fresh pairing is impossible, the draw reports the repeats', () => {
  // 4 teams, 3 rounds use all 6 pairs; a 4th round must repeat.
  const ids = [1, 2, 3, 4];
  const prev = new Set(['1-2', '3-4', '1-3', '2-4', '1-4', '2-3']);
  const draw = drawQualiPairs(ids, { previousPairs: prev, rng: seededRng(1) });
  assert.equal(draw.repeats, 2);
  assert.equal(draw.pairs.length, 2);
});

test('last chance: one run per missing half, white paired with black', () => {
  const S2 = S;
  const runs = [
    fin(1, 'white', 40000), fin(1, 'black', 40000), // complete
    fin(2, 'white', 40000), dnf(2, 'black', 1),       // needs black
    dnf(3, 'white', 1), fin(3, 'black', 40000),       // needs white
    crossed(4, 'white'), dnf(4, 'black', 2),          // needs both
  ];
  const needs = lastChanceNeeds([1, 2, 3, 4], runs, S2);
  assert.deepEqual(needs.map((n) => `${n.teamId}${n.half[0]}`).sort(), ['2b', '3w', '4b', '4w']);
  const heats = buildLastChanceHeats(needs, { rng: seededRng(3) });
  const slots = heats.flatMap((h) => [h.white && `${h.white}w`, h.black && `${h.black}b`]).filter(Boolean).sort();
  assert.deepEqual(slots, ['2b', '3w', '4b', '4w']);
  assert.equal(heats.length, 2);
  for (const h of heats) assert.notEqual(h.white, h.black);
});

test('spreadHeats avoids back-to-back runs for the same team', () => {
  const heats = spreadHeats([{ white: 1, black: 2 }, { white: 2, black: 1 }, { white: 3, black: 4 }, { white: 4, black: 3 }]);
  for (let i = 1; i < heats.length; i++) {
    const a = [heats[i - 1].white, heats[i - 1].black];
    assert.ok(!a.includes(heats[i].white) && !a.includes(heats[i].black));
  }
});

// ------------------------------------------------------------ colours
test('timing colours: purple fastest of all, green personal best, yellow slower', () => {
  const r1 = fin(1, 'white', 42000);
  const r2 = fin(2, 'white', 41000);
  const r3 = fin(1, 'white', 43000);
  const r4 = fin(1, 'white', 41500);
  const { colours, fastestWhite, fastestRun } = timingColours([r1, r2, r3, r4], S);
  assert.equal(colours.get(r1.id), 'green');
  assert.equal(colours.get(r2.id), 'purple');
  assert.equal(colours.get(r3.id), 'yellow');
  assert.equal(colours.get(r4.id), 'green');
  assert.equal(fastestWhite.teamId, 2);
  assert.equal(fastestRun.total, 41000);
});
