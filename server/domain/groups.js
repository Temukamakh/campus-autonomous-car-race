// Classic group stage (e.g. 6 groups of 5 for 30 teams): snake seeding, round-robin schedule,
// per-group standings, and Top 16 (or Top 8 / 4) advancement into the knockout bracket. Pure functions.
import { runTotalMs } from './runs.js';
import { raceOutcome } from './swiss.js';

export const GROUP_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * Snake-seed ranked teamIds into `groupCount` groups (default 6: A–F).
 * Row 0: A..F, Row 1: F..A, Row 2: A..F ...
 * Returns { A: [id, ...], B: [...], ... }.
 */
export function snakeSeedGroups(teamIds, groupCount = 6) {
  const count = Math.max(1, Math.min(GROUP_NAMES.length, groupCount, Math.ceil(teamIds.length / 2) || 1));
  const names = GROUP_NAMES.slice(0, count);
  const groups = Object.fromEntries(names.map((n) => [n, []]));
  teamIds.forEach((id, i) => {
    const row = Math.floor(i / count);
    const col = i % count;
    const g = row % 2 === 0 ? names[col] : names[count - 1 - col];
    groups[g].push(id);
  });
  return groups;
}

/**
 * Circle-method round-robin pairings for one group.
 * Returns rounds: [ [[a, b], ...], ... ], so no team plays twice in the same round.
 */
function roundRobin(ids) {
  const list = [...ids];
  if (list.length < 2) return [];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a != null && b != null) pairs.push([a, b]);
    }
    rounds.push(pairs);
    list.splice(1, 0, list.pop());
  }
  return rounds;
}

/**
 * Build interleaved round-robin heats across all groups so teams get maximum rest between races.
 * Higher seed starts on white by default (operators may swap halves before the heat runs).
 * Returns [{ group, roundInGroup, white, black }].
 */
export function buildGroupHeats(groups, seeds = new Map()) {
  const names = Object.keys(groups);
  const byGroup = new Map(names.map((g) => [g, roundRobin(groups[g])]));
  const maxRounds = Math.max(0, ...[...byGroup.values()].map((r) => r.length));
  const heats = [];
  for (let r = 0; r < maxRounds; r++) {
    const maxMatches = Math.max(0, ...names.map((g) => byGroup.get(g)[r]?.length ?? 0));
    for (let m = 0; m < maxMatches; m++) {
      for (const g of names) {
        const pair = byGroup.get(g)[r]?.[m];
        if (!pair) continue;
        const [a, b] = pair;
        const sa = seeds.get(a) ?? 9999;
        const sb = seeds.get(b) ?? 9999;
        const [white, black] = sa <= sb ? [a, b] : [b, a];
        heats.push({ group: g, roundInGroup: r + 1, white, black });
      }
    }
  }
  return heats;
}

function cmpNullable(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

export function compareGroupRows(a, b) {
  return (
    b.points - a.points ||
    b.wins - a.wins ||
    cmpNullable(a.bestTime, b.bestTime) ||
    a.seed - b.seed ||
    a.number - b.number
  );
}

/** Target knockout size from a group stage: 16 when >=16 active teams, else 8 / 4 / 2. */
export function groupKnockoutSize(teamCount) {
  if (teamCount >= 16) return 16;
  if (teamCount >= 8) return 8;
  if (teamCount >= 4) return 4;
  return teamCount >= 2 ? 2 : 0;
}

/**
 * Compute standings per group + overall advancing Top 16 (or 8/4/2) seeds.
 * groups: { A: [teamId, ...], ... }
 * teams: [{ id, number, withdrawn }]
 * seeds: Map(teamId -> qualifying rank)
 * races: [{ heatId, group, white, black, whiteRun, blackRun, complete }]
 */
export function computeGroupStandings({ groups, teams, seeds, races, settings }) {
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const rowsByTeam = new Map();
  const groupNames = Object.keys(groups);

  for (const g of groupNames) {
    for (const id of groups[g]) {
      const t = teamById.get(id);
      if (!t) continue;
      rowsByTeam.set(id, {
        teamId: id,
        group: g,
        number: t.number,
        withdrawn: !!t.withdrawn,
        seed: seeds.get(id) ?? 9999,
        points: 0,
        wins: 0,
        played: 0,
        bestTime: null,
        position: 0,
        qualified: false,
        qualHow: null, // 'direct' | 'best-third' | 'best-runnerup'
      });
    }
  }

  for (const race of races) {
    if (!race.complete) continue;
    const w = race.white != null ? rowsByTeam.get(race.white) : null;
    const b = race.black != null ? rowsByTeam.get(race.black) : null;
    if (!w || !b) continue;
    const [ow, ob] = raceOutcome(race.whiteRun, race.blackRun, settings);
    const apply = (row, o, run) => {
      row.points += o.points;
      if (o.win) row.wins++;
      row.played++;
      const tt = runTotalMs(run, settings);
      if (tt != null && (row.bestTime == null || tt < row.bestTime)) row.bestTime = tt;
    };
    apply(w, ow, race.whiteRun);
    apply(b, ob, race.blackRun);
  }

  const tables = {};
  for (const g of groupNames) {
    const rows = groups[g].map((id) => rowsByTeam.get(id)).filter(Boolean);
    rows.sort(compareGroupRows);
    rows.forEach((r, i) => { r.position = i + 1; });
    tables[g] = rows;
  }

  // Determine advancing teams:
  // For 6 groups -> Top 16: top 2 of each group (12) + 4 best 3rd-place teams.
  // Generalised cleanly for any group count & active team count.
  const activeCount = [...rowsByTeam.values()].filter((r) => !r.withdrawn).length;
  const koSize = groupKnockoutSize(activeCount);
  const advancing = [];
  const chosen = new Set();

  if (koSize > 0) {
    const maxPos = Math.max(0, ...Object.values(tables).map((t) => t.length));
    for (let pos = 1; pos <= maxPos && advancing.length < koSize; pos++) {
      const tier = groupNames
        .map((g) => tables[g].filter((r) => !r.withdrawn)[pos - 1])
        .filter(Boolean)
        .sort(compareGroupRows);
      const slotsLeft = koSize - advancing.length;
      const take = tier.slice(0, slotsLeft);
      const isWildcard = take.length < tier.length;
      for (const r of take) {
        r.qualified = true;
        r.qualHow = isWildcard ? 'wildcard' : 'direct';
        chosen.add(r.teamId);
        advancing.push(r);
      }
    }
  }

  const overall = [...advancing, ...[...rowsByTeam.values()].filter((r) => !chosen.has(r.teamId)).sort(compareGroupRows)];
  return {
    tables,
    koSize,
    advancing: advancing.map((r, i) => ({ seed: i + 1, teamId: r.teamId, group: r.group, groupPos: r.position, points: r.points, wins: r.wins, bestTime: r.bestTime, qualHow: r.qualHow })),
    overall,
  };
}
