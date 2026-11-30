// Timetable (brief section 4): the two-day plan, the round-count suggestion, and live delay.
// Shared by Race Control, the big screen, team pages and the tests. Times are minutes since midnight.
import { suggestSwissRounds, knockoutSize, knockoutHeats, wantsRoundC } from './rules.js';

export const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};
export const fmtMin = (min) => {
  const m = Math.round(min);
  const h = Math.floor(m / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
};

/** Heats per stage (brief 4): a qualifying round takes N heats (N+1 with an odd count: one team runs alone twice). */
export const qualiRoundHeats = (n) => (n % 2 ? n + 1 : n);
export const swissRoundHeats = (n) => Math.ceil(n / 2);
/** Last chance is only for teams without a valid time on a half: plan for about a quarter of the field. */
export const lastChanceHeatsEstimate = (n) => Math.max(1, Math.ceil(n / 4));

/** One day of blocks, placed one after another; lunch is taken at lunchStart, pausing whatever is running. */
function dayBuilder(day, startMin, s) {
  const lunchStart = toMin(s.lunchStart);
  const L = s.lunchMinutes;
  let cursor = startMin;
  let lunchDone = L <= 0;
  const blocks = [];
  const lunch = (at) => {
    blocks.push({ day, key: `lunch-${day}`, kind: 'lunch', start: at, end: at + L, heats: 0, minutes: L });
    lunchDone = true;
  };
  return {
    blocks,
    place(key, kind, minutes, heats = 0, extra = {}) {
      let start = cursor;
      if (!lunchDone && start >= lunchStart) { lunch(start); start += L; }
      // Inspection, practice and awards are not cut in two: lunch comes first if they would cross it.
      if (!lunchDone && !heats && start < lunchStart && start + minutes > lunchStart) { lunch(start); start += L; }
      let end = start + minutes;
      let lunchAt = null;
      if (!lunchDone && start < lunchStart && end > lunchStart) {
        lunchAt = lunchStart;
        lunch(lunchStart);
        end += L;
      }
      blocks.push({ day, key, kind, start, end, heats, minutes, lunchAt, ...extra });
      cursor = end;
      return blocks[blocks.length - 1];
    },
    pause(minutes) { cursor += minutes; },
    get cursor() { return cursor; },
  };
}

/**
 * The plan for both days.
 * teams: number of teams; options.swissRounds / options.roundC override the settings (for "what if" planning).
 */
export function buildPlan(teams, s, options = {}) {
  const n = Math.max(0, teams | 0);
  const mph = s.minutesPerHeat;
  const roundC = options.roundC ?? wantsRoundC(n, s);
  const swissRounds = options.swissRounds ?? (s.swissRounds > 0 ? s.swissRounds : suggestSwissRounds(n));
  const koSize = knockoutSize(n);

  // Day 1: inspection, practice, qualifying, last chance
  const d1 = dayBuilder(1, toMin(s.day1Start), s);
  d1.place('inspection', 'inspection', Math.ceil(n / s.inspectionDesks) * s.inspectionMinutesPerTeam);
  d1.place('practice', 'practice', Math.ceil(n / 2) * s.practiceMinutesPerPair);
  for (const r of roundC ? ['A', 'B', 'C'] : ['A', 'B']) {
    d1.pause(s.roundBreakMinutes);
    const heats = qualiRoundHeats(n);
    d1.place(`quali-${r}`, 'quali', heats * mph, heats, { round: r });
  }
  d1.pause(s.roundBreakMinutes);
  const lc = lastChanceHeatsEstimate(n);
  d1.place('quali-LC', 'quali', lc * mph, lc, { round: 'LC', estimate: true });

  // Day 2: Swiss rounds, knockout, awards
  const d2 = dayBuilder(2, toMin(s.day2Start), s);
  for (let r = 1; r <= swissRounds; r++) {
    if (r > 1) d2.pause(s.roundBreakMinutes);
    const heats = swissRoundHeats(n);
    d2.place(`swiss-${r}`, 'swiss', heats * mph, heats, { round: r });
  }
  if (koSize) {
    d2.pause(s.koBreakMinutes);
    const heats = knockoutHeats(koSize);
    d2.place('ko', 'ko', heats * mph, heats, { size: koSize });
  }
  d2.place('awards', 'awards', s.awardsMinutes);

  const dayEnd = toMin(s.dayEnd);
  const summary = (b, start) => {
    const end = Math.max(start, ...b.map((x) => x.end));
    return { start, end, dayEnd, overrunMin: Math.max(0, end - dayEnd), heats: b.reduce((a, x) => a + x.heats, 0) };
  };
  return {
    teams: n, swissRounds, roundC, koSize,
    blocks: [...d1.blocks, ...d2.blocks].sort((a, b) => a.day - b.day || a.start - b.start),
    days: { 1: summary(d1.blocks, toMin(s.day1Start)), 2: summary(d2.blocks, toMin(s.day2Start)) },
  };
}

/**
 * Round-count suggestion (brief 4): the most Swiss rounds (even, within the format's suggestion) that fit day 2,
 * and round C only if it fits day 1 and the field is small enough.
 */
export function suggestRounds(teams, s) {
  const maxRounds = suggestSwissRounds(teams);
  let swissRounds = 0;
  for (let r = maxRounds; r >= 2; r -= 2) {
    if (buildPlan(teams, s, { swissRounds: r }).days[2].overrunMin === 0) { swissRounds = r; break; }
  }
  if (!swissRounds) swissRounds = Math.min(2, maxRounds);
  const withC = buildPlan(teams, s, { roundC: true, swissRounds });
  const roundC = teams <= s.roundCMaxTeams && withC.days[1].overrunMin === 0;
  const plan = buildPlan(teams, s, { roundC, swissRounds });
  return { swissRounds, roundC, day1Fits: plan.days[1].overrunMin === 0, day2Fits: plan.days[2].overrunMin === 0, plan };
}

/** Which plan block a heat belongs to. */
export const blockKeyOf = (heat) => (heat.stage === 'quali' ? `quali-${heat.round}` : heat.stage === 'swiss' ? `swiss-${heat.round}` : 'ko');

/** Planned start (minutes) of every generated heat, by its position in its round. Map(heatId -> {day, min}). */
export function plannedHeatTimes(state, plan) {
  const mph = state.settings.minutesPerHeat;
  const byKey = new Map(plan.blocks.filter((b) => b.heats).map((b) => [b.key, b]));
  const groups = new Map();
  for (const h of state.heats) {
    if (h.status === 'cancelled') continue;
    const k = blockKeyOf(h);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(h);
  }
  const out = new Map();
  for (const [k, heats] of groups) {
    const b = byKey.get(k);
    if (!b) continue;
    heats.sort((a, c) => a.orderKey - c.orderKey).forEach((h, i) => {
      let t = b.start + i * mph;
      if (b.lunchAt != null && t >= b.lunchAt) t += state.settings.lunchMinutes;
      out.set(h.id, { day: b.day, min: t });
    });
  }
  return out;
}

const minutesOfDay = (d) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;

/**
 * Live delay: how far behind (or ahead of) the plan the next heat is. Positive = late.
 * Returns null when there is no next heat, it is not in the plan, or the clock is far from the planned day.
 */
export function liveDelay(state, plan, now = new Date()) {
  const next = state.heats.find((h) => h.id === state.queue.current);
  if (!next) return null;
  const planned = plannedHeatTimes(state, plan).get(next.id);
  if (!planned) return null;
  const delay = minutesOfDay(now) - planned.min;
  if (Math.abs(delay) > 6 * 60) return null; // not the event day, or the plan does not match
  return { delayMin: Math.round(delay), heatId: next.id, plannedMin: planned.min, day: planned.day };
}

/**
 * Estimated start of every heat still to run, in queue order: one heat every minutesPerHeat from now,
 * plus the planned break between rounds, and lunch if it has not happened yet. Map(heatId -> Date).
 */
export function estimateHeatTimes(state, now = new Date()) {
  const s = state.settings;
  const pending = state.heats.filter((h) => h.status === 'pending').sort((a, b) => a.orderKey - b.orderKey);
  const lunchStart = toMin(s.lunchStart);
  const nowMin = minutesOfDay(now);
  let t = nowMin;
  let lunchPending = s.lunchMinutes > 0 && nowMin < lunchStart;
  let prevKey = null;
  const out = new Map();
  for (const h of pending) {
    const key = blockKeyOf(h);
    if (prevKey && key !== prevKey) t += key === 'ko' ? s.koBreakMinutes : s.roundBreakMinutes;
    if (lunchPending && t >= lunchStart) { t += s.lunchMinutes; lunchPending = false; }
    out.set(h.id, new Date(now.getTime() + (t - nowMin) * 60000));
    t += s.minutesPerHeat;
    prevKey = key;
  }
  return out;
}

/** Number of teams to plan for: those that passed inspection, else everyone not withdrawn. */
export function planningTeamCount(state) {
  const passed = state.teams.filter((t) => t.status === 'passed').length;
  return passed || state.teams.filter((t) => !t.withdrawn).length;
}
