// Scoring of a single run (one car, one heat). Pure functions.

export const RUN_STATUSES = ['finished', 'dnf', 'crossed', 'dns'];

/** Total time of a run with penalties, in ms. null if the run has no valid time. */
export function runTotalMs(run, settings) {
  if (!run || run.status !== 'finished' || run.rawMs == null) return null;
  const touches = Math.max(0, run.wallTouches | 0);
  const wall = Math.round(touches * settings.wallTouchPenaltyS * 1000);
  const box = run.inBox ? 0 : Math.round(settings.outOfBoxPenaltyS * 1000);
  return run.rawMs + wall + box;
}

export function runPenaltyMs(run, settings) {
  const total = runTotalMs(run, settings);
  return total == null ? 0 : total - run.rawMs;
}

/**
 * Progress in corner bars. A finished car has passed every bar.
 * A crossed run is invalid, so its progress does not count (stored, but scored as 0).
 */
export function runProgress(run, settings) {
  if (!run) return 0;
  if (run.status === 'finished') return settings.barsTotal;
  if (run.status === 'crossed') return 0;
  return Math.max(0, Math.min(settings.barsTotal, run.progress | 0));
}

/** Validate a run entered by an operator. Returns a cleaned run or throws Error. */
export function validateRunInput(input, settings) {
  if (!input || typeof input !== 'object') throw new Error('Missing run');
  const status = input.status;
  if (!RUN_STATUSES.includes(status)) throw new Error('Choose finished, DNF, crossed or did not start');
  const run = {
    status,
    rawMs: null,
    wallTouches: clampInt(input.wallTouches, 0, 99),
    inBox: input.inBox ? 1 : 0,
    progress: clampInt(input.progress, 0, settings.barsTotal),
    restartUsed: input.restartUsed ? 1 : 0,
    hindered: input.hindered ? 1 : 0,
    note: String(input.note ?? '').slice(0, 500),
  };
  if (status === 'finished') {
    const ms = Number(input.rawMs);
    if (!Number.isInteger(ms) || ms <= 0) throw new Error('Enter the finishing time');
    if (ms > settings.timeLimitS * 1000) throw new Error(`Time is over the ${settings.timeLimitS} s limit: record it as DNF`);
    run.rawMs = ms;
    run.progress = settings.barsTotal;
  } else {
    run.inBox = 0;
    if (status === 'dns') { run.progress = 0; run.wallTouches = 0; }
  }
  return run;
}

function clampInt(v, min, max) {
  const n = Math.trunc(Number(v) || 0);
  return Math.max(min, Math.min(max, n));
}
