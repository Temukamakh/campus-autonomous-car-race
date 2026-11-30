// Every configurable number in the championship. Shared by server (validation) and browser (settings form).
// Labels live in the translation file under "settings.<key>".

export const SETTINGS_SCHEMA = [
  // Event
  { key: 'eventName', group: 'event', type: 'text', default: 'Campus Autonomous Car Race' },
  { key: 'eventSubtitle', group: 'event', type: 'text', default: '18.12.26 · Kakha Bendukidze Campus' },

  // Runs and penalties (brief section 2)
  { key: 'timeLimitS', group: 'race', type: 'number', min: 10, max: 600, step: 1, default: 120 },
  { key: 'wallTouchPenaltyS', group: 'race', type: 'number', min: 0, max: 60, step: 0.5, default: 2 },
  { key: 'outOfBoxPenaltyS', group: 'race', type: 'number', min: 0, max: 60, step: 0.5, default: 3 },
  { key: 'barsTotal', group: 'race', type: 'number', min: 1, max: 50, step: 1, default: 6 },
  { key: 'timeDecimals', group: 'race', type: 'number', min: 1, max: 3, step: 1, default: 3 },

  // Qualifying (brief 3b)
  { key: 'qualiRoundC', group: 'qualifying', type: 'select', options: ['auto', 'yes', 'no'], default: 'auto' },
  { key: 'roundCMaxTeams', group: 'qualifying', type: 'number', min: 2, max: 100, step: 1, default: 24 },

  // Swiss rounds and points (brief 3c). 0 = suggested automatically from the team count.
  { key: 'swissRounds', group: 'points', type: 'number', min: 0, max: 12, step: 1, even: true, default: 0 },
  { key: 'pointsWin', group: 'points', type: 'number', min: 0, max: 20, step: 1, default: 3 },
  { key: 'pointsFinishLoss', group: 'points', type: 'number', min: 0, max: 20, step: 1, default: 1 },
  { key: 'pointsDnf', group: 'points', type: 'number', min: 0, max: 20, step: 1, default: 0 },
  { key: 'pointsBothDnfMoreProgress', group: 'points', type: 'number', min: 0, max: 20, step: 1, default: 1 },
  { key: 'pointsEqualTime', group: 'points', type: 'number', min: 0, max: 20, step: 1, default: 2 },
  { key: 'pointsByeFinish', group: 'points', type: 'number', min: 0, max: 20, step: 1, default: 3 },

  // Planning (brief 4)
  { key: 'minutesPerHeat', group: 'planning', type: 'number', min: 0.5, max: 30, step: 0.5, default: 3 },
  { key: 'practiceMinutesPerPair', group: 'planning', type: 'number', min: 0.5, max: 30, step: 0.5, default: 4 },
  { key: 'day1Start', group: 'planning', type: 'time', default: '09:00' },
  { key: 'day2Start', group: 'planning', type: 'time', default: '09:00' },
  { key: 'dayEnd', group: 'planning', type: 'time', default: '18:00' },
  { key: 'lunchStart', group: 'planning', type: 'time', default: '13:00' },
  { key: 'lunchMinutes', group: 'planning', type: 'number', min: 0, max: 180, step: 1, default: 45 },
  { key: 'roundBreakMinutes', group: 'planning', type: 'number', min: 0, max: 60, step: 1, default: 5 },
  { key: 'inspectionMinutesPerTeam', group: 'planning', type: 'number', min: 0, max: 30, step: 0.5, default: 4 },
  { key: 'inspectionDesks', group: 'planning', type: 'number', min: 1, max: 10, step: 1, default: 2 },
  { key: 'koBreakMinutes', group: 'planning', type: 'number', min: 0, max: 120, step: 1, default: 15 },
  { key: 'awardsMinutes', group: 'planning', type: 'number', min: 0, max: 120, step: 1, default: 20 },
];

export const SETTINGS_GROUPS = ['event', 'race', 'qualifying', 'points', 'planning'];

export function defaultSettings() {
  return Object.fromEntries(SETTINGS_SCHEMA.map((d) => [d.key, d.default]));
}

/** Validate and coerce one setting value. Throws Error with a readable message. */
export function coerceSetting(key, value) {
  const def = SETTINGS_SCHEMA.find((d) => d.key === key);
  if (!def) throw new Error(`Unknown setting "${key}"`);
  if (def.type === 'number') {
    const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    if (!Number.isFinite(n)) throw new Error(`${key} must be a number`);
    if (n < def.min || n > def.max) throw new Error(`${key} must be between ${def.min} and ${def.max}`);
    if (def.step === 1 && !Number.isInteger(n)) throw new Error(`${key} must be a whole number`);
    if (def.even && n % 2 !== 0) throw new Error(`${key} must be an even number, so every team runs equally often on each half`);
    return n;
  }
  if (def.type === 'time') {
    const s = String(value ?? '').trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`${key} must be a time like 09:00`);
    return `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  if (def.type === 'select') {
    if (!def.options.includes(value)) throw new Error(`${key} must be one of ${def.options.join(', ')}`);
    return value;
  }
  return String(value ?? '').slice(0, 200);
}
