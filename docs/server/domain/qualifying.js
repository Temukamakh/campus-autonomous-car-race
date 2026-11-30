// Qualifying: round draws, last chance, ranking and timing colours. Pure functions.
import { shuffle, pairKey, cryptoRng } from './rng.js';
import { runTotalMs, runProgress } from './runs.js';

export const QUALI_ROUNDS = ['A', 'B', 'C', 'LC'];
export const roundIndex = (r) => QUALI_ROUNDS.indexOf(r);

/** Whether round C should be offered by default for this many teams. */
export function suggestRoundC(teamCount, settings) {
  if (settings.qualiRoundC === 'yes') return true;
  if (settings.qualiRoundC === 'no') return false;
  return teamCount <= settings.roundCMaxTeams;
}

// ---------------------------------------------------------------- draws

/**
 * Draw random pairs for a qualifying round, avoiding pairs already used in earlier rounds.
 * With an odd team count one team runs alone (preferring one that has not run alone before).
 * Returns { pairs: [[a,b],...], alone: id|null, repeats: number of unavoidable repeated pairs }.
 */
export function drawQualiPairs(teamIds, { previousPairs = new Set(), previousAlone = new Set(), rng = cryptoRng } = {}) {
  const ids = shuffle(teamIds, rng);
  if (ids.length === 0) return { pairs: [], alone: null, repeats: 0 };
  if (ids.length === 1) return { pairs: [], alone: ids[0], repeats: 0 };

  let aloneCandidates = [null];
  if (ids.length % 2 === 1) {
    const fresh = ids.filter((id) => !previousAlone.has(id));
    aloneCandidates = fresh.length ? [...fresh, ...ids.filter((id) => previousAlone.has(id))] : ids;
  }
  for (let allowed = 0; allowed <= ids.length; allowed++) {
    for (const alone of aloneCandidates) {
      const rest = ids.filter((id) => id !== alone);
      const pairs = matchWithRepeats(rest, previousPairs, allowed, rng);
      if (pairs) return { pairs, alone, repeats: allowed };
    }
  }
  throw new Error('Could not draw pairs'); // unreachable: with unlimited repeats any even set matches
}

function matchWithRepeats(ids, prev, maxRepeats, rng) {
  let steps = 0;
  const LIMIT = 20000;
  const used = new Set();
  const pairs = [];
  const rec = (repeats) => {
    if (++steps > LIMIT) return false;
    const first = ids.find((id) => !used.has(id));
    if (first === undefined) return true;
    used.add(first);
    const partners = shuffle(ids.filter((id) => !used.has(id)), rng);
    partners.sort((a, b) => Number(prev.has(pairKey(first, a))) - Number(prev.has(pairKey(first, b))));
    for (const p of partners) {
      const rep = prev.has(pairKey(first, p)) ? 1 : 0;
      if (repeats + rep > maxRepeats) continue;
      used.add(p);
      pairs.push([first, p]);
      if (rec(repeats + rep)) return true;
      used.delete(p);
      pairs.pop();
    }
    used.delete(first);
    return false;
  };
  return rec(0) ? pairs : null;
}

/**
 * Turn pairs into heats. Every team runs once on white and once on black.
 * Pass 1 runs every pair once; pass 2 runs every pair again with halves swapped,
 * so each car gets time to reset between its two runs.
 */
export function buildRoundHeats({ pairs, alone }, rng = cryptoRng) {
  const first = [];
  const second = [];
  for (const [a, b] of pairs) {
    const [w, k] = rng() < 0.5 ? [a, b] : [b, a];
    first.push({ white: w, black: k });
    second.push({ white: k, black: w });
  }
  if (alone != null) {
    first.push({ white: alone, black: null });
    second.push({ white: null, black: alone });
  }
  return [...first, ...second];
}

/**
 * Last chance: one extra run on each half where a team has no valid time yet.
 * needs: [{ teamId, half }]. Pairs a white-needer with a black-needer where possible.
 */
export function buildLastChanceHeats(needs, { previousPairs = new Set(), rng = cryptoRng } = {}) {
  const whites = shuffle(needs.filter((n) => n.half === 'white').map((n) => n.teamId), rng);
  let blacks = shuffle(needs.filter((n) => n.half === 'black').map((n) => n.teamId), rng);
  const heats = [];
  for (const w of whites) {
    const options = blacks.filter((b) => b !== w);
    const pick = options.find((b) => !previousPairs.has(pairKey(w, b))) ?? options[0];
    if (pick === undefined) {
      heats.push({ white: w, black: null });
    } else {
      blacks = blacks.filter((b, i) => i !== blacks.indexOf(pick));
      heats.push({ white: w, black: pick });
    }
  }
  for (const b of blacks) heats.push({ white: null, black: b });
  return spreadHeats(heats);
}

/** Reorder heats so no team runs in two heats in a row where avoidable. */
export function spreadHeats(heats) {
  const left = [...heats];
  const out = [];
  while (left.length) {
    const prev = out[out.length - 1];
    const busy = new Set(prev ? [prev.white, prev.black].filter((x) => x != null) : []);
    let idx = left.findIndex((h) => !busy.has(h.white) && !busy.has(h.black));
    if (idx < 0) idx = 0;
    out.push(left.splice(idx, 1)[0]);
  }
  return out;
}

/** Which halves still lack a valid time, per team. counted runs only. */
export function lastChanceNeeds(teamIds, runs, settings) {
  const valid = new Set();
  for (const r of runs) if (runTotalMs(r, settings) != null) valid.add(`${r.teamId}:${r.half}`);
  const needs = [];
  for (const id of teamIds) {
    for (const half of ['white', 'black']) if (!valid.has(`${id}:${half}`)) needs.push({ teamId: id, half });
  }
  return needs;
}

// ---------------------------------------------------------------- ranking

/**
 * Qualifying ranking (brief 3b).
 * teams: [{ id, number, withdrawn }]; runs: counted runs [{ id, teamId, half, status, rawMs, wallTouches, inBox, progress, round }]
 * Group 1: valid times on both halves, by best white + best black.
 * Group 2: one valid half, by that best time.
 * Group 3: no valid time, by most progress.
 * Ties: faster best single run, then most progress, then race number.
 */
export function computeQualiRanking({ teams, runs, settings }) {
  const byTeam = new Map(teams.map((t) => [t.id, []]));
  for (const r of runs) if (byTeam.has(r.teamId)) byTeam.get(r.teamId).push(r);

  const rows = teams.map((t) => {
    const list = byTeam.get(t.id);
    let bestWhite = null, bestBlack = null, progress = 0;
    let bestWhiteRun = null, bestBlackRun = null;
    for (const r of list) {
      const total = runTotalMs(r, settings);
      if (total != null) {
        if (r.half === 'white' && (bestWhite == null || total < bestWhite)) { bestWhite = total; bestWhiteRun = r.id; }
        if (r.half === 'black' && (bestBlack == null || total < bestBlack)) { bestBlack = total; bestBlackRun = r.id; }
      }
      progress = Math.max(progress, runProgress(r, settings));
    }
    const group = bestWhite != null && bestBlack != null ? 1 : bestWhite != null || bestBlack != null ? 2 : 3;
    const bestSingle = minOrNull(bestWhite, bestBlack);
    return {
      teamId: t.id,
      number: t.number,
      withdrawn: !!t.withdrawn,
      group,
      bestWhite, bestBlack, bestWhiteRun, bestBlackRun,
      total: group === 1 ? bestWhite + bestBlack : null,
      bestSingle,
      progress,
      runCount: list.length,
    };
  });

  rows.sort(compareQualiRows);
  const leader = rows[0];
  rows.forEach((row, i) => {
    row.position = i + 1;
    row.gapMs = row.group === 1 && leader?.group === 1 ? row.total - leader.total : null;
  });
  return rows;
}

export function compareQualiRows(a, b) {
  return (
    a.group - b.group ||
    (a.group === 1 ? a.total - b.total : a.group === 2 ? a.bestSingle - b.bestSingle : b.progress - a.progress) ||
    cmpNullable(a.bestSingle, b.bestSingle) ||
    b.progress - a.progress ||
    a.number - b.number
  );
}

function cmpNullable(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}
const minOrNull = (a, b) => (a == null ? b : b == null ? a : Math.min(a, b));

// ---------------------------------------------------------------- timing colours

/**
 * F1-style colours for every valid run, in running order:
 * purple = fastest of everyone on that half, green = team's personal best on that half at the time,
 * yellow = slower than the team's earlier best.
 * runs must be sorted in running order. Returns { colours: Map(runId -> colour), fastestWhite, fastestBlack, fastestRun }.
 */
export function timingColours(runs, settings) {
  const fastest = { white: null, black: null };
  let fastestRun = null;
  const valid = [];
  for (const r of runs) {
    const total = runTotalMs(r, settings);
    if (total == null) continue;
    valid.push([r, total]);
    if (!fastest[r.half] || total < fastest[r.half].total) fastest[r.half] = { runId: r.id, teamId: r.teamId, total };
    if (!fastestRun || total < fastestRun.total) fastestRun = { runId: r.id, teamId: r.teamId, half: r.half, total };
  }
  const pb = new Map();
  const colours = new Map();
  for (const [r, total] of valid) {
    const key = `${r.teamId}:${r.half}`;
    const prev = pb.get(key);
    if (fastest[r.half]?.runId === r.id) colours.set(r.id, 'purple');
    else if (prev == null || total < prev) colours.set(r.id, 'green');
    else colours.set(r.id, 'yellow');
    if (prev == null || total < prev) pb.set(key, total);
  }
  return { colours, fastestWhite: fastest.white, fastestBlack: fastest.black, fastestRun };
}
