// Day 2 knockout: bracket, two-race matches, final classification and awards. Pure functions.
import { runTotalMs, runProgress } from './runs.js';
import { raceOutcome } from './swiss.js';

export const KO_ROUNDS = ['R16', 'QF', 'SF', '3P', 'F'];

import { knockoutSize } from '../../public/js/shared/rules.js';
export { knockoutSize };

/**
 * Bracket for 16, 8, 4 or 2 teams. Sources: { seed: n } or { winner: key } / { loser: key }.
 * Seeds 1 and 2 can only meet in the final.
 * groups: rounds that are generated together (3rd place and final are drawn up at the same time).
 */
export function bracketPlan(size) {
  if (size === 16) {
    return {
      size,
      groups: [['R16'], ['QF'], ['SF'], ['3P', 'F']],
      matches: [
        { key: 'R161', round: 'R16', index: 1, a: { seed: 1 }, b: { seed: 16 } },
        { key: 'R162', round: 'R16', index: 2, a: { seed: 8 }, b: { seed: 9 } },
        { key: 'R163', round: 'R16', index: 3, a: { seed: 4 }, b: { seed: 13 } },
        { key: 'R164', round: 'R16', index: 4, a: { seed: 5 }, b: { seed: 12 } },
        { key: 'R165', round: 'R16', index: 5, a: { seed: 2 }, b: { seed: 15 } },
        { key: 'R166', round: 'R16', index: 6, a: { seed: 7 }, b: { seed: 10 } },
        { key: 'R167', round: 'R16', index: 7, a: { seed: 3 }, b: { seed: 14 } },
        { key: 'R168', round: 'R16', index: 8, a: { seed: 6 }, b: { seed: 11 } },
        { key: 'QF1', round: 'QF', index: 1, a: { winner: 'R161' }, b: { winner: 'R162' } },
        { key: 'QF2', round: 'QF', index: 2, a: { winner: 'R163' }, b: { winner: 'R164' } },
        { key: 'QF3', round: 'QF', index: 3, a: { winner: 'R165' }, b: { winner: 'R166' } },
        { key: 'QF4', round: 'QF', index: 4, a: { winner: 'R167' }, b: { winner: 'R168' } },
        { key: 'SF1', round: 'SF', index: 1, a: { winner: 'QF1' }, b: { winner: 'QF2' } },
        { key: 'SF2', round: 'SF', index: 2, a: { winner: 'QF3' }, b: { winner: 'QF4' } },
        { key: '3P1', round: '3P', index: 1, a: { loser: 'SF1' }, b: { loser: 'SF2' } },
        { key: 'F1', round: 'F', index: 1, a: { winner: 'SF1' }, b: { winner: 'SF2' } },
      ],
    };
  }
  if (size === 8) {
    return {
      size,
      groups: [['QF'], ['SF'], ['3P', 'F']],
      matches: [
        { key: 'QF1', round: 'QF', index: 1, a: { seed: 1 }, b: { seed: 8 } },
        { key: 'QF2', round: 'QF', index: 2, a: { seed: 4 }, b: { seed: 5 } },
        { key: 'QF3', round: 'QF', index: 3, a: { seed: 2 }, b: { seed: 7 } },
        { key: 'QF4', round: 'QF', index: 4, a: { seed: 3 }, b: { seed: 6 } },
        { key: 'SF1', round: 'SF', index: 1, a: { winner: 'QF1' }, b: { winner: 'QF2' } },
        { key: 'SF2', round: 'SF', index: 2, a: { winner: 'QF3' }, b: { winner: 'QF4' } },
        { key: '3P1', round: '3P', index: 1, a: { loser: 'SF1' }, b: { loser: 'SF2' } },
        { key: 'F1', round: 'F', index: 1, a: { winner: 'SF1' }, b: { winner: 'SF2' } },
      ],
    };
  }
  if (size === 4) {
    return {
      size,
      groups: [['SF'], ['3P', 'F']],
      matches: [
        { key: 'SF1', round: 'SF', index: 1, a: { seed: 1 }, b: { seed: 4 } },
        { key: 'SF2', round: 'SF', index: 2, a: { seed: 2 }, b: { seed: 3 } },
        { key: '3P1', round: '3P', index: 1, a: { loser: 'SF1' }, b: { loser: 'SF2' } },
        { key: 'F1', round: 'F', index: 1, a: { winner: 'SF1' }, b: { winner: 'SF2' } },
      ],
    };
  }
  if (size === 2) return { size, groups: [['F']], matches: [{ key: 'F1', round: 'F', index: 1, a: { seed: 1 }, b: { seed: 2 } }] };
  return { size: 0, groups: [], matches: [] };
}

const DNS = { status: 'dns', rawMs: null, wallTouches: 0, inBox: false, progress: 0 };

/**
 * Winner of a two-race match (brief 3d).
 * races: [{ runA, runB, complete }] for race 1 and 2 (effective runs; a missing run counts as not started).
 * 1. A team that wins both races wins.  2. Otherwise lower total time; a DNF, crossed or not-started race counts
 * as the time limit.  3. Then more total progress.  4. Then the higher Swiss position.
 * A withdrawn team loses by walkover.
 */
export function matchOutcome({ races, posA, posB, withdrawnA = false, withdrawnB = false, racesPerMatch = 2 }, settings) {
  if (withdrawnA !== withdrawnB) {
    return { decided: true, winner: withdrawnA ? 'b' : 'a', reason: 'walkover', raceWins: [0, 0], totals: [null, null], progress: [0, 0] };
  }
  const limit = settings.timeLimitS * 1000;
  const done = races.filter((r) => r.complete);
  const raceWins = [0, 0];
  const totals = [0, 0];
  const progress = [0, 0];
  for (const r of done) {
    const a = r.runA ?? DNS;
    const b = r.runB ?? DNS;
    const [oa, ob] = raceOutcome(a, b, settings);
    if (oa.win) raceWins[0]++;
    if (ob.win) raceWins[1]++;
    totals[0] += runTotalMs(a, settings) ?? limit;
    totals[1] += runTotalMs(b, settings) ?? limit;
    progress[0] += runProgress(a, settings);
    progress[1] += runProgress(b, settings);
  }
  const base = { raceWins, totals, progress, racesDone: done.length };
  if (done.length < racesPerMatch) return { ...base, decided: false, winner: null, reason: null };
  if (racesPerMatch === 1) {
    if (raceWins[0] === 1) return { ...base, decided: true, winner: 'a', reason: 'time' };
    if (raceWins[1] === 1) return { ...base, decided: true, winner: 'b', reason: 'time' };
    if (progress[0] !== progress[1]) return { ...base, decided: true, winner: progress[0] > progress[1] ? 'a' : 'b', reason: 'progress' };
    return { ...base, decided: true, winner: posA <= posB ? 'a' : 'b', reason: 'seed' };
  }
  if (raceWins[0] === 2) return { ...base, decided: true, winner: 'a', reason: 'both' };
  if (raceWins[1] === 2) return { ...base, decided: true, winner: 'b', reason: 'both' };
  if (totals[0] !== totals[1]) return { ...base, decided: true, winner: totals[0] < totals[1] ? 'a' : 'b', reason: 'time' };
  if (progress[0] !== progress[1]) return { ...base, decided: true, winner: progress[0] > progress[1] ? 'a' : 'b', reason: 'progress' };
  return { ...base, decided: true, winner: posA <= posB ? 'a' : 'b', reason: 'seed' };
}

/**
 * Resolve the bracket from seeds and race results.
 * seeds: teamIds in seed order (seed 1 first). matchRaces: Map(key -> [{ runA?, runB?, complete, white, black }]) where
 * runs are given per team: { [teamId]: run }. swissPos: Map(teamId -> seed position). withdrawn: Set(teamId).
 */
export function resolveBracket({ plan, seeds, matchRaces, swissPos, withdrawn, settings, racesPerMatch = 2 }) {
  const byKey = new Map();
  const team = (src) => {
    if (src.seed) return seeds[src.seed - 1] ?? null;
    const m = byKey.get(src.winner ?? src.loser);
    if (!m?.outcome?.decided) return null;
    return src.winner ? m.winnerId : m.loserId;
  };
  const out = [];
  for (const def of plan.matches) {
    const a = team(def.a);
    const b = team(def.b);
    const races = (matchRaces.get(def.key) ?? []).map((r) => ({ ...r, runA: a != null ? r.runs?.[a] ?? null : null, runB: b != null ? r.runs?.[b] ?? null : null }));
    let outcome = { decided: false, winner: null, reason: null, raceWins: [0, 0], totals: [0, 0], progress: [0, 0], racesDone: 0 };
    if (a != null && b != null) {
      outcome = matchOutcome({ races, posA: swissPos.get(a) ?? 999, posB: swissPos.get(b) ?? 999, withdrawnA: withdrawn.has(a), withdrawnB: withdrawn.has(b), racesPerMatch }, settings);
    }
    const m = {
      ...def,
      teamA: a,
      teamB: b,
      seedA: a != null ? seeds.indexOf(a) + 1 : null,
      seedB: b != null ? seeds.indexOf(b) + 1 : null,
      races,
      outcome,
      winnerId: outcome.decided ? (outcome.winner === 'a' ? a : b) : null,
      loserId: outcome.decided ? (outcome.winner === 'a' ? b : a) : null,
    };
    byKey.set(def.key, m);
    out.push(m);
  }
  return out;
}

/**
 * Final classification (brief 3d): 1–4 from the final and the 3rd-place match, 5–8 the quarter-final losers by Swiss
 * position, everyone else by Swiss standings. Until the knockout is finished, places not yet decided follow the Swiss
 * standings and are marked provisional.
 */
export function finalClassification({ standings, matches, size }) {
  const m = (key) => matches.find((x) => x.key === key);
  const decided = (x) => !!x?.outcome?.decided;
  const final = m('F1');
  const third = m('3P1');
  const complete = size > 0 && decided(final) && (size === 2 || decided(third));

  // How far each team got; lower tier = better place. Within a tier, Swiss position decides.
  // Rounds are applied in order (QF, SF, 3rd place, final), so the latest round a team reached wins.
  const tier = new Map();
  const set = (id, t, how) => { if (id != null) tier.set(id, { t, how }); };
  for (const x of matches.filter((q) => q.round === 'R16')) {
    if (decided(x)) set(x.loserId, 7, 'r16');
    else { set(x.teamA, 6.5, 'r16'); set(x.teamB, 6.5, 'r16'); }
  }
  for (const x of matches.filter((q) => q.round === 'QF')) {
    if (decided(x)) set(x.loserId, 5, 'qf');
    else { set(x.teamA, 4.5, 'qf'); set(x.teamB, 4.5, 'qf'); }
  }
  for (const x of matches.filter((q) => q.round === 'SF')) { set(x.teamA, 2.5, 'sf'); set(x.teamB, 2.5, 'sf'); }
  if (third) {
    if (decided(third)) { set(third.winnerId, 3, 'third'); set(third.loserId, 4, 'third'); }
    else { set(third.teamA, 3.5, 'third'); set(third.teamB, 3.5, 'third'); }
  }
  if (final) {
    if (decided(final)) { set(final.winnerId, 1, 'final'); set(final.loserId, 2, 'final'); }
    else { set(final.teamA, 1.5, 'final'); set(final.teamB, 1.5, 'final'); }
  }
  const rows = standings.map((r) => ({ teamId: r.teamId, swiss: r.position, withdrawn: r.withdrawn, ...(tier.get(r.teamId) ?? { t: 9, how: 'swiss' }) }))
    .sort((a, b) => a.t - b.t || a.swiss - b.swiss)
    .map((r, i) => ({ position: i + 1, teamId: r.teamId, how: r.how, swissPosition: r.swiss, withdrawn: !!r.withdrawn, provisional: !complete }));
  return { complete, rows };
}

/**
 * Awards (brief 3e): fastest valid single run of the championship, best qualifier, most points in the Swiss rounds.
 * runs: every counted run [{ id, teamId, half, stage, round, ... }].
 */
export function computeAwards({ runs, qualiRanking, standings, settings }) {
  let fastest = null;
  for (const r of runs) {
    const tt = runTotalMs(r, settings);
    if (tt != null && (!fastest || tt < fastest.totalMs)) fastest = { runId: r.id, teamId: r.teamId, totalMs: tt, half: r.half, stage: r.stage, round: r.round };
  }
  const best = qualiRanking?.[0] ? { teamId: qualiRanking[0].teamId } : null;
  const maxPts = standings.length ? Math.max(...standings.map((r) => r.points)) : null;
  const most = standings.length && standings.some((r) => r.played > 0)
    ? { points: maxPts, teamIds: standings.filter((r) => r.points === maxPts).map((r) => r.teamId) }
    : null;
  return { fastestRun: fastest, bestQualifier: best, mostSwissPoints: most };
}
