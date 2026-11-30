// Format rules needed by both the server and the browser (timetable).

/** Brief 3c: 36–42 teams: 4; 24–35: 6 if fewer than ~31, otherwise 4; 23 or fewer: 6. Capped so no rematch is forced. */
export function suggestSwissRounds(teamCount) {
  const base = teamCount <= 30 ? 6 : 4;
  const maxWithoutRematch = Math.max(0, teamCount - 1 - ((teamCount - 1) % 2));
  return Math.min(base, maxWithoutRematch);
}

/** Brief 3d: top 8 of the Swiss standings, or top 4 if fewer than 12 teams. */
export function knockoutSize(teamCount) {
  if (teamCount >= 12) return 8;
  if (teamCount >= 4) return 4;
  return teamCount >= 2 ? 2 : 0;
}

/** Two races per match: QF+SF+3rd+final. */
export const knockoutHeats = (size) => ({ 8: 16, 4: 8, 2: 2 }[size] ?? 0);

/** Whether round C is planned (setting "auto" = up to roundCMaxTeams teams). */
export function wantsRoundC(teamCount, settings) {
  if (settings.qualiRoundC === 'yes') return true;
  if (settings.qualiRoundC === 'no') return false;
  return teamCount <= settings.roundCMaxTeams;
}
