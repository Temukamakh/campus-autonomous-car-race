// Shared by the big screen and the team pages: event phase, the automatic view rotation, and heat time estimates.

/** Where the event is: setup, qualifying, groups, swiss, knockout or finished. */
export function eventPhase(state) {
  if (state.classification?.complete) return 'finished';
  if (state.ko?.generated) return 'knockout';
  if (state.groups?.generated) return 'groups';
  if (state.swiss?.generated) return 'swiss';
  if (state.heats?.some((h) => h.stage === 'quali')) return 'qualifying';
  return 'setup';
}

/** Automatic rotation per phase: [view, seconds]. A view with seconds = 0 sizes itself (e.g. by pages). */
export const PLAYLISTS = {
  setup: [['welcome', 30]],
  qualifying: [['tower', 30], ['quali', 0], ['upcoming', 12]],
  groups: [['tower', 30], ['standings', 0], ['upcoming', 12]],
  swiss: [['tower', 30], ['standings', 0], ['upcoming', 12]],
  knockout: [['tower', 25], ['knockout', 25], ['upcoming', 12]],
  finished: [['classification', 40], ['knockout', 20]],
};

import { estimateHeatTimes } from './timetable.js';

/** Estimated start time of every heat still to run (timetable-aware: round breaks and lunch). Map(heatId -> Date). */
export { estimateHeatTimes };

/** 24-hour clock, e.g. "13:05" (standard in Georgia, and short enough for big columns). */
export const clock = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The heat to show "on track": a result saved in the last `holdS` seconds, otherwise the next heat to run. */
export function onTrackHeat(state, holdS = 20) {
  const serverNow = new Date(state.serverTime).getTime();
  const recent = state.heats.filter((h) => h.status === 'done' && h.completedAt)
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt))[0];
  if (recent && serverNow - new Date(recent.completedAt).getTime() < holdS * 1000) return { heat: recent, mode: 'result' };
  const current = state.heats.find((h) => h.id === state.queue.current);
  return current ? { heat: current, mode: 'now' } : recent ? { heat: recent, mode: 'last' } : null;
}

/** Points each team scored in a heat (Swiss), from the standings. Map(teamId -> points). */
export function heatPoints(state, heatId) {
  const out = new Map();
  for (const row of state.swiss?.standings ?? []) for (const r of row.results) if (r.heatId === heatId) out.set(row.teamId, r.points);
  return out;
}
