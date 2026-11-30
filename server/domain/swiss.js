// Day 2 Swiss rounds: race points, standings with tie-breaks, and pairing with backtracking. Pure functions.
import { runTotalMs, runProgress } from './runs.js';
import { pairKey } from './rng.js';

// ---------------------------------------------------------------- number of rounds

import { suggestSwissRounds } from '../../public/js/shared/rules.js';
export { suggestSwissRounds };

export function plannedSwissRounds(teamCount, settings) {
  return settings.swissRounds > 0 ? settings.swissRounds : suggestSwissRounds(teamCount);
}

// ---------------------------------------------------------------- points

const out = (points, result, win = false) => ({ points, result, win });

/** A team running alone (bye, or opponent withdrawn / not started): full points if it finishes, else 0. */
export function aloneOutcome(run, s) {
  return run?.status === 'finished' ? out(s.pointsByeFinish, 'win', true) : out(0, 'loss');
}

/**
 * Points for one race between run a and run b (brief 3c).
 * Win 3 (finished and faster, or finished while the opponent did not), finished but lost 1, DNF/crossed 0.
 * Both not finished: more progress gets 1, equal progress 0 each (a crossed car's progress counts as 0).
 * Exactly equal times: 2 each. A car that did not start (repair timeout) scores 0 and the opponent scores as if alone.
 * Returns [outcomeA, outcomeB].
 */
export function raceOutcome(a, b, s) {
  if (a.status === 'dns' && b.status === 'dns') return [out(0, 'loss'), out(0, 'loss')];
  if (a.status === 'dns') return [out(0, 'loss'), aloneOutcome(b, s)];
  if (b.status === 'dns') return [aloneOutcome(a, s), out(0, 'loss')];
  const ta = runTotalMs(a, s);
  const tb = runTotalMs(b, s);
  if (ta != null && tb != null) {
    if (ta < tb) return [out(s.pointsWin, 'win', true), out(s.pointsFinishLoss, 'loss')];
    if (tb < ta) return [out(s.pointsFinishLoss, 'loss'), out(s.pointsWin, 'win', true)];
    return [out(s.pointsEqualTime, 'draw'), out(s.pointsEqualTime, 'draw')];
  }
  if (ta != null) return [out(s.pointsWin, 'win', true), out(s.pointsDnf, 'loss')];
  if (tb != null) return [out(s.pointsDnf, 'loss'), out(s.pointsWin, 'win', true)];
  const pa = runProgress(a, s);
  const pb = runProgress(b, s);
  if (pa > pb) return [out(s.pointsBothDnfMoreProgress, 'progress'), out(s.pointsDnf, 'loss')];
  if (pb > pa) return [out(s.pointsDnf, 'loss'), out(s.pointsBothDnfMoreProgress, 'progress')];
  return [out(s.pointsDnf, 'loss'), out(s.pointsDnf, 'loss')];
}

// ---------------------------------------------------------------- standings

/**
 * Swiss standings.
 * teams: [{ id, number, withdrawn }]; seeds: Map(teamId -> qualifying rank)
 * races: [{ heatId, round, kind, white, black, whiteRun, blackRun, complete }] (effective runs, reruns resolved)
 * Tie-breaks: points, wins, Buchholz (sum of opponents' points), best valid race time on day 2, qualifying rank.
 */
export function computeStandings({ teams, seeds, races, settings }) {
  const rows = new Map(teams.map((t) => [t.id, {
    teamId: t.id, number: t.number, withdrawn: !!t.withdrawn, seed: seeds.get(t.id) ?? 9999,
    points: 0, wins: 0, buchholz: 0, bestTime: null, played: 0, byes: 0, whites: 0, blacks: 0,
    opponents: [], results: [],
  }]));
  for (const race of races) {
    const w = race.white != null ? rows.get(race.white) : null;
    const b = race.black != null ? rows.get(race.black) : null;
    if (w) w.whites++;
    if (b) b.blacks++;
    if (race.kind === 'bye') (w ?? b).byes++;
    if (w && b) { w.opponents.push(b.teamId); b.opponents.push(w.teamId); }
    if (!race.complete) continue;
    let ow = null, ob = null;
    if (w && b) [ow, ob] = raceOutcome(race.whiteRun, race.blackRun, settings);
    else if (w) ow = aloneOutcome(race.whiteRun, settings);
    else if (b) ob = aloneOutcome(race.blackRun, settings);
    const apply = (row, o, run, half, opp) => {
      if (!row) return;
      row.points += o.points;
      if (o.win) row.wins++;
      row.played++;
      const tt = runTotalMs(run, settings);
      if (tt != null && (row.bestTime == null || tt < row.bestTime)) row.bestTime = tt;
      row.results.push({ round: race.round, heatId: race.heatId, half, opponent: opp, points: o.points, result: o.result, bye: race.kind === 'bye', totalMs: tt, status: run?.status ?? null });
    };
    apply(w, ow, race.whiteRun, 'white', race.black);
    apply(b, ob, race.blackRun, 'black', race.white);
  }
  for (const row of rows.values()) row.buchholz = row.opponents.reduce((sum, id) => sum + (rows.get(id)?.points ?? 0), 0);
  const sorted = [...rows.values()].sort(compareStandings);
  sorted.forEach((r, i) => { r.position = i + 1; });
  return sorted;
}

export function compareStandings(a, b) {
  return (
    b.points - a.points ||
    b.wins - a.wins ||
    b.buchholz - a.buchholz ||
    cmpNullable(a.bestTime, b.bestTime) ||
    a.seed - b.seed ||
    a.number - b.number
  );
}

function cmpNullable(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

// ---------------------------------------------------------------- pairing

/**
 * Pair the next Swiss round.
 * standings: rows from computeStandings (sorted), activeIds: teams that race this round.
 * Round 1: top half of the qualifying ranking against the bottom half (1 v N/2+1 ...).
 * Later rounds: score groups, top of the group against the middle, by qualifying rank; no rematches; floats to the next
 * group when needed; full backtracking so a pairing is found whenever one exists.
 * Halves: the team with fewer white runs gets white; equal = higher seed's choice (default white, operator may swap).
 * Half balance is a hard rule when possible: a team never gets a second extra run on the same half, so after every even
 * round every team has run equally often on white and black.
 * Odd count: the lowest-ranked team that has not had a bye gets one.
 * Returns { heats: [{ white, black, choice, float }], bye, relaxedHalves, byeSkipped } or null if impossible without a rematch.
 */
export function pairSwissRound({ roundNumber, standings, activeIds, roundsLeft = 0, budget = 200000 }) {
  const rows = standings.filter((r) => activeIds.has(r.teamId));
  if (rows.length === 0) return { heats: [], bye: null, relaxedHalves: false, byeSkipped: 0 };
  const played = new Set();
  for (const r of rows) for (const o of r.opponents) played.add(pairKey(r.teamId, o));
  // In a round where every team has run equally often on each half, halves are free (the higher seed's choice):
  // the suggested split is chosen so that the following round can still be fully balanced.
  const halvesFree = rows.every((r) => imbalance(r) === 0);
  const ctx = { rows, played, halvesFree, roundsLeft, roundNumber };

  if (roundNumber === 1 || rows.every((r) => r.played === 0 && r.opponents.length === 0)) {
    let list = [...rows].sort((a, b) => a.seed - b.seed || a.number - b.number);
    let bye = null;
    if (list.length % 2) { bye = list[list.length - 1]; list = list.slice(0, -1); }
    const half = list.length / 2;
    const pairs = list.slice(0, half).map((a, i) => [a, list[half + i]]);
    const plan = lookahead(ctx, pairs, bye) ?? defaultPlan(pairs, bye);
    return finish(pairs, bye, plan, false, 0);
  }

  const order = [...rows].sort((a, b) => b.points - a.points || a.seed - b.seed || a.number - b.number);
  let byeCandidates = [null];
  if (order.length % 2) {
    const lowestFirst = [...rows].reverse(); // standings order, lowest-ranked first
    const fresh = lowestFirst.filter((r) => r.byes === 0);
    byeCandidates = fresh.length ? fresh : lowestFirst;
  }

  // 1) balanced halves + next round still possible, 2) balanced halves, 3) halves relaxed (warned in the preview).
  for (const [strict, ahead] of [[true, true], [true, false], [false, false]]) {
    if (ahead && roundsLeft <= 0) continue;
    for (let i = 0; i < byeCandidates.length; i++) {
      const bye = byeCandidates[i];
      if (strict && bye && !byeKeepsBalance(order, bye)) continue;
      const list = bye ? order.filter((r) => r !== bye) : order;
      let plan = null;
      const accept = ahead ? (pairs) => (plan = lookahead(ctx, pairs, bye)) != null : null;
      const pairs = searchPairs(list, played, strict, ahead ? Math.floor(budget / 4) : budget, accept);
      if (pairs) return finish(pairs, bye, plan ?? defaultPlan(pairs, bye), !strict, i);
    }
  }
  return null;
}

const imbalance = (r) => r.whites - r.blacks;

/** Default halves: fewer whites gets white; when equal, the higher seed, alternating by heat so both halves stay mixed. */
function defaultPlan(pairs, bye) {
  let k = 0;
  const whites = pairs.map(([a, b]) => {
    if (a.whites !== b.whites) return a.whites < b.whites ? a.teamId : b.teamId;
    const [hi, lo] = a.seed <= b.seed ? [a, b] : [b, a];
    return k++ % 2 === 0 ? hi.teamId : lo.teamId;
  });
  return { whites, byeWhite: bye ? imbalance(bye) <= 0 : null };
}

/**
 * One-round lookahead. Returns a halves plan for these pairs that keeps the next round pairable with balanced halves
 * and no rematch, or null if none exists.
 */
function lookahead(ctx, pairs, bye) {
  if (ctx.roundsLeft <= 0) return defaultPlan(pairs, bye);
  const played = new Set(ctx.played);
  for (const [a, b] of pairs) played.add(pairKey(a.teamId, b.teamId));
  const base = defaultPlan(pairs, bye);
  const nextByes = (byeTeam) => ctx.rows.filter((r) => r.byes === 0 && r !== byeTeam);

  if (!ctx.halvesFree) {
    // Halves are forced this round; check the next round (where halves become free) can avoid rematches.
    const n = ctx.rows.length;
    const cands = n % 2 ? nextByes(bye) : [null];
    const ok = cands.some((c) => searchPairs(ctx.rows.filter((r) => r !== c), played, false, 3000, null) != null);
    return ok ? base : null;
  }

  // Halves are free: search for a split where the next round has a balanced perfect matching.
  const feasible = (plan) => {
    const d = new Map(ctx.rows.map((r) => [r.teamId, 0]));
    pairs.forEach(([a, b], i) => {
      const w = plan.whites[i];
      d.set(w, 1);
      d.set(w === a.teamId ? b.teamId : a.teamId, -1);
    });
    if (bye) d.set(bye.teamId, plan.byeWhite ? 1 : -1);
    const ids = ctx.rows.map((r) => r.teamId);
    const cands = ids.length % 2 ? nextByes(bye).map((r) => r.teamId) : [null];
    return cands.some((c) => {
      const rest = ids.filter((id) => id !== c);
      const P = rest.filter((id) => d.get(id) > 0);
      const M = rest.filter((id) => d.get(id) < 0);
      return bipartitePerfect(P, M, played);
    });
  };
  if (feasible(base)) return base;
  // Try flipping single heats, then a deterministic pseudo-random set of splits.
  for (let i = 0; i < pairs.length; i++) {
    const plan = flip(base, pairs, i);
    if (feasible(plan)) return plan;
  }
  let seed = 12345 + ctx.roundNumber * 7919 + pairs.length;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let t = 0; t < 200; t++) {
    const plan = {
      whites: pairs.map(([a, b]) => (rnd() < 0.5 ? a.teamId : b.teamId)),
      byeWhite: bye ? rnd() < 0.5 : null,
    };
    if (feasible(plan)) return plan;
  }
  return null;
}

function flip(plan, pairs, i) {
  const whites = [...plan.whites];
  const [a, b] = pairs[i];
  whites[i] = whites[i] === a.teamId ? b.teamId : a.teamId;
  return { ...plan, whites };
}

/** Kuhn's algorithm: can every team in P be matched to a different team in M without a rematch? */
function bipartitePerfect(P, M, played) {
  if (P.length !== M.length) return false;
  const matchOfM = new Map();
  const tryP = (p, seen) => {
    for (const m of M) {
      if (seen.has(m) || played.has(pairKey(p, m))) continue;
      seen.add(m);
      if (!matchOfM.has(m) || tryP(matchOfM.get(m), seen)) { matchOfM.set(m, p); return true; }
    }
    return false;
  };
  return P.every((p) => tryP(p, new Set()));
}

/** Two teams may meet without breaking half balance unless both already ran more on the same half. */
function halvesCompatible(a, b) {
  const da = imbalance(a);
  const db = imbalance(b);
  return !((da > 0 && db > 0) || (da < 0 && db < 0));
}

/** With a bye, the remaining teams must split evenly between "needs white" and "needs black". */
function byeKeepsBalance(order, bye) {
  let plus = 0, minus = 0;
  for (const r of order) {
    if (r === bye) continue;
    const d = imbalance(r);
    if (d > 0) plus++;
    else if (d < 0) minus++;
  }
  const zero = order.length - 1 - plus - minus;
  return Math.abs(plus - minus) <= zero;
}

/** Backtracking search in Swiss preference order. accept(pairs) can reject a complete pairing (lookahead). */
function searchPairs(list, played, strict, budget, accept) {
  let steps = 0;
  const ok = (a, b) => !played.has(pairKey(a.teamId, b.teamId)) && (!strict || halvesCompatible(a, b));
  const chosen = [];

  const rec = (rest) => {
    if (rest.length === 0) return !accept || accept(chosen.slice());
    if (++steps > budget) return false;
    // Fail fast: every remaining team needs at least one possible opponent.
    for (const x of rest) if (!rest.some((y) => y !== x && ok(x, y))) return false;
    const [a, ...others] = rest;
    for (const b of candidateOrder(a, others)) {
      if (!ok(a, b)) continue;
      chosen.push([a, b]);
      if (rec(others.filter((x) => x !== b))) return true;
      chosen.pop();
      if (steps > budget) return false;
    }
    return false;
  };
  return rec(list) ? chosen : null;
}

/**
 * Preferred opponents for the top remaining team a: inside its points group, the team in the middle of the group first
 * (top half against bottom half), then lower in the bottom half, then upwards in the top half; then lower groups.
 */
function candidateOrder(a, others) {
  const group = others.filter((r) => r.points === a.points);
  const len = group.length + 1;
  const ideal = Math.floor(len / 2);
  const same = [];
  for (let i = Math.max(1, ideal); i < len; i++) same.push(group[i - 1]);
  for (let i = ideal - 1; i >= 1; i--) same.push(group[i - 1]);
  const lower = others.filter((r) => r.points !== a.points);
  return [...same, ...lower];
}

function finish(pairs, bye, plan, relaxedHalves, byeSkipped) {
  const heats = pairs.map(([a, b], i) => {
    // Equal white counts: the higher seed's choice (the plan is only the suggestion shown to the operator).
    const choice = a.whites === b.whites;
    let whiteId = plan.whites[i];
    if (!choice) whiteId = a.whites < b.whites ? a.teamId : b.teamId;
    const [white, black] = whiteId === a.teamId ? [a, b] : [b, a];
    const higher = a.seed <= b.seed ? a : b;
    return { white: white.teamId, black: black.teamId, choice, chooser: choice ? higher.teamId : null, float: a.points !== b.points };
  });
  if (bye) {
    const goWhite = plan.byeWhite ?? imbalance(bye) <= 0;
    heats.push({ white: goWhite ? bye.teamId : null, black: goWhite ? null : bye.teamId, bye: true });
  }
  return { heats, bye: bye?.teamId ?? null, relaxedHalves, byeSkipped };
}
