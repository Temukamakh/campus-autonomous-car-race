import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../public/js/shared/settings.js';
import {
  buildPlan, suggestRounds, plannedHeatTimes, liveDelay, estimateHeatTimes, fmtMin, toMin,
  qualiRoundHeats, swissRoundHeats,
} from '../public/js/shared/timetable.js';
import { suggestSwissRounds as serverSuggest } from '../server/domain/swiss.js';
import { suggestSwissRounds } from '../public/js/shared/rules.js';

const S = defaultSettings();
const block = (plan, key) => plan.blocks.find((b) => b.key === key);

test('heats per stage follow the brief: qualifying N, Swiss ceil(N/2), knockout 16', () => {
  assert.equal(qualiRoundHeats(42), 42);
  assert.equal(qualiRoundHeats(17), 18); // odd: one team runs alone on each half
  assert.equal(swissRoundHeats(42), 21);
  assert.equal(swissRoundHeats(17), 9);
  assert.equal(block(buildPlan(42, S), 'ko').heats, 16);
  assert.equal(block(buildPlan(10, S), 'ko').heats, 8); // top 4 below 12 teams
});

test('day 1: inspection, practice (4 min per pair), qualifying rounds with breaks, last chance', () => {
  const p = buildPlan(20, S); // 20 teams -> round C (<= 24)
  const keys = p.blocks.filter((b) => b.day === 1).map((b) => b.key);
  // Round C starts at 12:35 and is paused by lunch at 13:00
  assert.deepEqual(keys, ['inspection', 'practice', 'quali-A', 'quali-B', 'quali-C', 'lunch-1', 'quali-LC']);
  assert.equal(fmtMin(block(p, 'quali-C').start), '12:35');
  assert.equal(fmtMin(block(p, 'quali-C').lunchAt), '13:00');
  assert.equal(fmtMin(block(p, 'inspection').start), '09:00');
  assert.equal(block(p, 'inspection').minutes, 10 * 4); // 2 desks
  assert.equal(block(p, 'practice').minutes, 10 * 4); // 10 pairs × 4 min
  assert.equal(block(p, 'quali-A').start, block(p, 'practice').end + 5);
  assert.equal(block(p, 'quali-A').minutes, 20 * 3);
});

test('lunch is taken once per day at lunch time, pausing the block that is running', () => {
  const p = buildPlan(42, S);
  const lunches = p.blocks.filter((b) => b.kind === 'lunch');
  assert.deepEqual(lunches.map((l) => [l.day, fmtMin(l.start), l.minutes]), [[1, '13:00', 45], [2, '13:00', 45]]);
  const paused = p.blocks.find((b) => b.day === 1 && b.lunchAt === toMin('13:00'));
  assert.ok(paused, 'a block spans lunch');
  assert.equal(paused.end - paused.start, paused.minutes + 45);
});

test('day 2 with 42 teams: 4 Swiss rounds, knockout and awards end at 15:35', () => {
  const p = buildPlan(42, S);
  assert.equal(p.swissRounds, 4);
  // 4 × 21 heats × 3 min + 3 breaks × 5 + KO break 15 + 16 × 3 + awards 20 + lunch 45 = 395 min
  assert.equal(fmtMin(p.days[2].end), '15:35');
  assert.equal(p.days[2].overrunMin, 0);
  assert.equal(p.days[2].heats, 4 * 21 + 16);
});

test('overrun is reported when the day is too long', () => {
  const p = buildPlan(42, { ...S, dayEnd: '14:00' });
  assert.ok(p.days[1].overrunMin > 0);
  assert.equal(p.days[1].overrunMin, p.days[1].end - toMin('14:00'));
});

test('round suggestion: the most even Swiss rounds that fit the day; round C only if it fits', () => {
  assert.deepEqual([suggestRounds(20, S).swissRounds, suggestRounds(20, S).roundC], [6, true]);
  const short = { ...S, dayEnd: '13:30' };
  const r = suggestRounds(20, short);
  assert.equal(r.swissRounds % 2, 0);
  assert.ok(r.swissRounds < 6, 'fewer rounds on a shorter day');
  assert.equal(r.roundC, false, 'no time for round C');
  assert.equal(suggestRounds(42, S).roundC, false, 'more than 24 teams: no round C');
});

test('the shared round rule is the same one the server uses', () => {
  for (let n = 2; n <= 42; n++) assert.equal(suggestSwissRounds(n), serverSuggest(n));
});

function fakeState(heatsSpec, extra = {}) {
  let id = 0;
  const heats = heatsSpec.map(([stage, round, status], i) => ({ id: ++id, stage, round, status, orderKey: i + 1, white: 1, black: 2 }));
  const pending = heats.filter((h) => h.status === 'pending');
  return { settings: S, heats, queue: { current: pending[0]?.id ?? null }, teams: [], ...extra };
}

test('planned heat times and live delay', () => {
  const plan = buildPlan(8, S);
  const state = fakeState([['quali', 'A', 'done'], ['quali', 'A', 'done'], ['quali', 'A', 'pending'], ['quali', 'A', 'pending']]);
  const planned = plannedHeatTimes(state, plan);
  const startA = block(plan, 'quali-A').start;
  assert.equal(planned.get(3).min, startA + 2 * 3); // third heat of round A
  // It is now 10 minutes after heat 3 should have started
  const now = new Date(2026, 11, 18, 0, 0);
  now.setMinutes(startA + 6 + 10);
  assert.equal(liveDelay(state, plan, now).delayMin, 10);
  // Ahead of the plan: negative
  now.setHours(0, startA + 6 - 4);
  assert.equal(liveDelay(state, plan, now).delayMin, -4);
});

test('estimated times add the round break and lunch', () => {
  const state = fakeState([['quali', 'A', 'pending'], ['quali', 'B', 'pending'], ['quali', 'B', 'pending']]);
  const now = new Date(2026, 11, 18, 12, 50);
  const eta = estimateHeatTimes(state, now);
  const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  assert.equal(hm(eta.get(1)), '12:50');
  assert.equal(hm(eta.get(2)), '12:58'); // + 3 min heat + 5 min round break
  assert.equal(hm(eta.get(3)), '13:46'); // 13:01 crosses lunch (45 min)
});

test('inspection, practice and awards are never split by lunch', () => {
  // 16 teams end day 2 around lunch time: awards must not be cut in two
  for (let n = 4; n <= 42; n++) {
    const p = buildPlan(n, S);
    for (const b of p.blocks.filter((x) => ['inspection', 'practice', 'awards'].includes(x.kind))) {
      assert.equal(b.lunchAt, null, `n=${n}: ${b.key} split by lunch`);
      assert.equal(b.end - b.start, b.minutes);
    }
  }
});
