// All reads and writes go through here. Every write runs in one transaction and is written to the audit log.
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { transaction, nowIso } from './db.js';
import { SETTINGS_SCHEMA, defaultSettings, coerceSetting } from '../public/js/shared/settings.js';
import { formatTime } from '../public/js/shared/time.js';
import { validateRunInput, runTotalMs, runPenaltyMs } from './domain/runs.js';
import { INSPECTION_ITEMS, teamStatus, validateTeam, csvToTeams } from './domain/teams.js';
import {
  QUALI_ROUNDS, roundIndex, suggestRoundC, drawQualiPairs, buildRoundHeats, buildLastChanceHeats,
  lastChanceNeeds, computeQualiRanking, timingColours,
} from './domain/qualifying.js';
import { pairKey, cryptoRng } from './domain/rng.js';
import { computeStandings, pairSwissRound, plannedSwissRounds, suggestSwissRounds } from './domain/swiss.js';
import { snakeSeedGroups, buildGroupHeats, computeGroupStandings } from './domain/groups.js';
import { knockoutSize, bracketPlan, resolveBracket, finalClassification, computeAwards } from './domain/knockout.js';
import { writeBackup, listBackups, readBackup, importData } from './backup.js';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const bad = (msg, code = 'invalid') => new HttpError(400, code, msg);
const conflict = (msg, details) => new HttpError(409, 'conflict', msg, details);
const notFound = (what) => new HttpError(404, 'not_found', `${what} not found`);

const DEFAULT_PIN = '1234';
export const SCREEN_VIEWS = ['auto', 'tower', 'ontrack', 'quali', 'standings', 'knockout', 'results', 'upcoming', 'classification', 'welcome'];

export class Store {
  constructor(db, { rng = cryptoRng, onChange = () => {}, backupDir = null } = {}) {
    this.db = db;
    this.rng = rng;
    this.onChange = onChange;
    this.listeners = new Set();
    this.rev = 0;
    this.backupDir = backupDir;
    if (!this.meta('pin')) {
      this.setMeta('pin', hashPin(DEFAULT_PIN));
      this.setMeta('pin_is_default', '1');
    }
    this.progress = this.progressItems();
  }

  // ------------------------------------------------------------ backups
  /** Things that, once finished, trigger an automatic backup: completed rounds, published ranking, decided matches. */
  progressItems() {
    const items = new Set();
    for (const r of this.qualiRoundStatus()) if (r.heats && !r.pending) items.add(`quali-${r.round}`);
    const pub = this.latestSnapshot('quali_published');
    if (pub) items.add(`quali-published-${pub.id}`);
    for (const r of this.swissInfo().rounds) if (r.complete) items.add(`swiss-${r.round}`);
    for (const m of this.koBracket()?.matches ?? []) if (m.outcome.decided) items.add(`ko-${m.key}`);
    return items;
  }

  /** Automatic JSON backup after every round (and every published ranking or decided knockout match). */
  maybeAutoBackup() {
    if (!this.backupDir) return;
    const now = this.progressItems();
    const added = [...now].filter((x) => !this.progress.has(x));
    this.progress = now;
    if (!added.length) return;
    try {
      this.lastAutoBackup = writeBackup(this.db, this.backupDir, `${added.join('+')}-complete`.replace(/quali-published-\d+-complete/, 'quali-published'));
    } catch (e) {
      console.error('Automatic backup failed:', e.message);
    }
  }

  backupNow(operator, label = 'manual') {
    if (!this.backupDir) throw conflict('Backups are not configured.');
    const name = writeBackup(this.db, this.backupDir, label);
    this.write(operator, (audit) => audit('backup.create', 'backup', name, `Backup saved: ${name}`));
    return { name };
  }

  backups() {
    return listBackups(this.backupDir);
  }

  /** Restore a backup. The current data is backed up first, so a restore can always be undone. */
  restore(operator, data) {
    let before = null;
    if (this.backupDir) before = writeBackup(this.db, this.backupDir, 'before-restore');
    let info;
    try { info = importData(this.db, data); } catch (e) { throw bad(e.message); }
    this.progress = this.progressItems();
    this.write(operator, (audit) => audit('backup.restore', 'backup', null,
      `Backup from ${info.createdAt} restored (${info.teams} teams, ${info.heats} heats)${before ? `; previous data saved as ${before}` : ''}`));
    return { ...info, savedPrevious: before };
  }

  restoreFile(operator, name) {
    let data;
    try { data = readBackup(this.backupDir, name); } catch (e) { throw bad(e.message); }
    return this.restore(operator, data);
  }

  // ------------------------------------------------------------ helpers
  meta(key) {
    return this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  }
  setMeta(key, value) {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Run a write. Records audit entries, then notifies live clients. */
  write(operator, fn) {
    const audits = [];
    const audit = (action, entity, entityId, summary, before = null, after = null) =>
      audits.push([nowIso(), operator, action, entity, entityId == null ? null : String(entityId), summary, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after)]);
    const result = transaction(this.db, () => {
      const r = fn(audit);
      const ins = this.db.prepare('INSERT INTO audit_log (at, operator, action, entity, entity_id, summary, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const a of audits) ins.run(...a);
      return r;
    });
    this.rev++;
    this.onChange(this.rev);
    for (const l of this.listeners) l.onChange?.(this.rev);
    this.maybeAutoBackup();
    return result;
  }

  // ------------------------------------------------------------ auth
  checkPin(pin) {
    return verifyPin(String(pin ?? ''), this.meta('pin'));
  }
  login(pin, operatorName) {
    const name = String(operatorName ?? '').trim().slice(0, 40);
    if (!name) throw bad('Enter your name so changes can be logged');
    if (!this.checkPin(pin)) throw new HttpError(401, 'bad_pin', 'Wrong PIN');
    const token = randomBytes(24).toString('hex');
    const now = nowIso();
    this.db.prepare('INSERT INTO sessions (token, operator, created_at, last_seen) VALUES (?, ?, ?, ?)').run(token, name, now, now);
    this.write(name, (audit) => audit('login', 'session', null, `${name} signed in`));
    return { token, operator: name, defaultPin: this.meta('pin_is_default') === '1' };
  }
  session(token) {
    if (!token) return null;
    const s = this.db.prepare('SELECT token, operator FROM sessions WHERE token = ?').get(token);
    return s ?? null;
  }
  logout(token) {
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  changePin(operator, oldPin, newPin, keepToken) {
    if (!this.checkPin(oldPin)) throw new HttpError(401, 'bad_pin', 'Current PIN is wrong');
    if (!/^\d{4,8}$/.test(String(newPin))) throw bad('PIN must be 4 to 8 digits');
    this.write(operator, (audit) => {
      this.setMeta('pin', hashPin(String(newPin)));
      this.setMeta('pin_is_default', '0');
      // Sign out every other device so an old PIN stops working everywhere
      this.db.prepare('DELETE FROM sessions WHERE token != ?').run(keepToken ?? '');
      audit('pin.change', 'settings', 'pin', 'Operator PIN changed; other devices signed out');
    });
  }

  /** Forgotten PIN: only from the organiser laptop's command line (RESET-PIN.bat), never over the network. */
  resetPin() {
    this.write('Organiser laptop', (audit) => {
      this.setMeta('pin', hashPin(DEFAULT_PIN));
      this.setMeta('pin_is_default', '1');
      this.db.prepare('DELETE FROM sessions').run();
      audit('pin.reset', 'settings', 'pin', 'Operator PIN reset to the default on the organiser laptop; every device signed out');
    });
  }

  // ------------------------------------------------------------ settings
  settings() {
    const s = defaultSettings();
    for (const row of this.db.prepare('SELECT key, value FROM settings').all()) {
      if (row.key in s) s[row.key] = JSON.parse(row.value);
    }
    return s;
  }
  updateSettings(operator, changes) {
    const current = this.settings();
    const clean = {};
    for (const [k, v] of Object.entries(changes ?? {})) {
      try { clean[k] = coerceSetting(k, v); } catch (e) { throw bad(e.message); }
    }
    if (clean.swissRounds > 0) {
      const generated = this.swissRoundNumbers().length;
      if (clean.swissRounds < generated) throw bad(`${generated} Swiss rounds have already been generated; the number of rounds cannot be lower.`);
    }
    this.write(operator, (audit) => {
      const up = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [k, v] of Object.entries(clean)) {
        if (current[k] === v) continue;
        up.run(k, JSON.stringify(v));
        audit('settings.update', 'settings', k, `${k}: ${current[k]} → ${v}`, { [k]: current[k] }, { [k]: v });
      }
    });
    return this.settings();
  }

  // ------------------------------------------------------------ teams
  teamRows() {
    return this.db.prepare('SELECT * FROM teams ORDER BY number').all().map(rowToTeam);
  }
  team(id) {
    const row = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(Number(id));
    return row ? rowToTeam(row) : null;
  }
  inspections() {
    const map = new Map();
    for (const r of this.db.prepare('SELECT * FROM inspections').all()) {
      if (!map.has(r.team_id)) map.set(r.team_id, {});
      map.get(r.team_id)[r.item] = { result: r.result, note: r.note, updatedAt: r.updated_at, updatedBy: r.updated_by };
    }
    return map;
  }
  eligibleTeamIds() {
    const insp = this.inspections();
    return this.teamRows().filter((t) => teamStatus(t, insp.get(t.id)) === 'passed').map((t) => t.id);
  }

  createTeam(operator, input) {
    return this.write(operator, (audit) => {
      let clean;
      try { clean = validateTeam(input, this.teamRows()); } catch (e) { throw bad(e.message); }
      const now = nowIso();
      const r = this.db.prepare(`INSERT INTO teams (number, name, code, color, members, robot, university, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(clean.number, clean.name, clean.code, clean.color, JSON.stringify(clean.members), clean.robot, clean.university, clean.notes, now, now);
      const team = this.team(r.lastInsertRowid);
      audit('team.create', 'team', team.id, `#${team.number} ${team.name} (${team.code}) added`, null, team);
      return team;
    });
  }

  updateTeam(operator, id, input) {
    return this.write(operator, (audit) => {
      const before = this.team(id);
      if (!before) throw notFound('Team');
      if (Number(input.version) !== before.version) throw conflict(`Team #${before.number} was changed by someone else. Reload and try again.`, { current: before });
      let clean;
      try { clean = validateTeam({ ...before, ...input }, this.teamRows(), before.id); } catch (e) { throw bad(e.message); }
      this.db.prepare(`UPDATE teams SET number=?, name=?, code=?, color=?, members=?, robot=?, university=?, notes=?, version=version+1, updated_at=? WHERE id=?`)
        .run(clean.number, clean.name, clean.code, clean.color, JSON.stringify(clean.members), clean.robot, clean.university, clean.notes, nowIso(), before.id);
      const after = this.team(id);
      audit('team.update', 'team', id, `#${after.number} ${after.name} edited`, before, after);
      return after;
    });
  }

  setCheckIn(operator, id, checkedIn) {
    return this.write(operator, (audit) => {
      const t = this.team(id);
      if (!t) throw notFound('Team');
      this.db.prepare('UPDATE teams SET checked_in=?, version=version+1, updated_at=? WHERE id=?').run(checkedIn ? 1 : 0, nowIso(), t.id);
      audit(checkedIn ? 'team.checkin' : 'team.checkout', 'team', id, `#${t.number} ${t.name} ${checkedIn ? 'checked in' : 'check-in undone'}`);
    });
  }

  /** Withdrawing keeps results and removes the team from every heat that has not run yet. */
  setWithdrawn(operator, id, withdrawn) {
    return this.write(operator, (audit) => {
      const t = this.team(id);
      if (!t) throw notFound('Team');
      const now = nowIso();
      this.db.prepare('UPDATE teams SET withdrawn=?, withdrawn_at=?, version=version+1, updated_at=? WHERE id=?').run(withdrawn ? 1 : 0, withdrawn ? now : null, now, t.id);
      let removed = 0;
      if (withdrawn) {
        for (const h of this.db.prepare("SELECT * FROM heats WHERE status='pending' AND (white_team_id=? OR black_team_id=?)").all(t.id, t.id)) {
          const white = h.white_team_id === t.id ? null : h.white_team_id;
          const black = h.black_team_id === t.id ? null : h.black_team_id;
          const status = white == null && black == null ? 'cancelled' : 'pending';
          this.db.prepare('UPDATE heats SET white_team_id=?, black_team_id=?, status=?, version=version+1 WHERE id=?').run(white, black, status, h.id);
          removed++;
        }
      }
      audit(withdrawn ? 'team.withdraw' : 'team.reinstate', 'team', id,
        withdrawn ? `#${t.number} ${t.name} withdrawn; removed from ${removed} upcoming heat(s), results kept` : `#${t.number} ${t.name} reinstated (not re-added to heats already drawn)`);
      this.syncKnockout(operator, audit); // a withdrawn team loses its knockout match by walkover
      return { removedFromHeats: removed };
    });
  }

  deleteTeam(operator, id) {
    return this.write(operator, (audit) => {
      const t = this.team(id);
      if (!t) throw notFound('Team');
      const used = this.db.prepare('SELECT COUNT(*) AS n FROM heats WHERE white_team_id=? OR black_team_id=?').get(t.id, t.id).n;
      if (used) throw conflict(`#${t.number} ${t.name} is already in heats. Withdraw it instead of deleting.`);
      this.db.prepare('DELETE FROM inspections WHERE team_id=?').run(t.id);
      this.db.prepare('DELETE FROM teams WHERE id=?').run(t.id);
      audit('team.delete', 'team', id, `#${t.number} ${t.name} deleted`, t, null);
    });
  }

  /** Import teams from CSV. With dryRun, only validates and returns the preview. */
  importTeams(operator, csvText, dryRun) {
    let inputs;
    try { inputs = csvToTeams(csvText); } catch (e) { throw bad(e.message); }
    const existing = this.teamRows().map((t) => ({ id: t.id, number: t.number, code: t.code, color: t.color }));
    const preview = [];
    const errors = [];
    let fakeId = -1;
    for (const input of inputs) {
      try {
        const clean = validateTeam(input, existing);
        existing.push({ id: fakeId--, number: clean.number, code: clean.code, color: clean.color });
        preview.push(clean);
      } catch (e) {
        errors.push({ line: input.line, message: e.message, name: input.name });
      }
    }
    if (dryRun || errors.length) return { preview, errors, imported: 0 };
    this.write(operator, (audit) => {
      const now = nowIso();
      const ins = this.db.prepare(`INSERT INTO teams (number, name, code, color, members, robot, university, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const c of preview) ins.run(c.number, c.name, c.code, c.color, JSON.stringify(c.members), c.robot, c.university, c.notes, now, now);
      audit('team.import', 'team', null, `${preview.length} team(s) imported from CSV`, null, preview);
    });
    return { preview, errors, imported: preview.length };
  }

  setInspection(operator, teamId, item, result, note) {
    if (!INSPECTION_ITEMS.includes(item)) throw bad('Unknown inspection item');
    if (result != null && result !== 'pass' && result !== 'fail') throw bad('Result must be pass, fail or empty');
    return this.write(operator, (audit) => {
      const t = this.team(teamId);
      if (!t) throw notFound('Team');
      const before = this.db.prepare('SELECT result, note FROM inspections WHERE team_id=? AND item=?').get(t.id, item) ?? null;
      const newNote = note == null ? before?.note ?? '' : String(note).slice(0, 500);
      this.db.prepare(`INSERT INTO inspections (team_id, item, result, note, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(team_id, item) DO UPDATE SET result=excluded.result, note=excluded.note, updated_at=excluded.updated_at, updated_by=excluded.updated_by`)
        .run(t.id, item, result ?? null, newNote, nowIso(), operator);
      audit('inspection.set', 'team', t.id, `#${t.number} inspection ${item}: ${result ?? 'cleared'}`, before, { result, note: newNote });
    });
  }

  // ------------------------------------------------------------ heats and runs
  heatRows(stage = null) {
    const rows = stage
      ? this.db.prepare('SELECT * FROM heats WHERE stage=? ORDER BY order_key, id').all(stage)
      : this.db.prepare('SELECT * FROM heats ORDER BY order_key, id').all();
    return rows.map(rowToHeat);
  }
  heat(id) {
    const r = this.db.prepare('SELECT * FROM heats WHERE id=?').get(Number(id));
    return r ? rowToHeat(r) : null;
  }
  runRows() {
    return this.db.prepare('SELECT * FROM runs').all().map(rowToRun);
  }

  /** Runs that count: in completed heats, and not hindered (a hindered run is replaced by its rerun). */
  countedRuns(stage) {
    return this.db.prepare(`SELECT r.*, h.round AS round, h.completed_at AS completed_at FROM runs r JOIN heats h ON h.id = r.heat_id
      WHERE h.stage = ? AND h.status = 'done' AND r.hindered = 0 ORDER BY h.completed_at, h.id, r.half DESC`).all(stage)
      .map((r) => ({ ...rowToRun(r), round: r.round, completedAt: r.completed_at }));
  }

  frontOfQueueKey() {
    const r = this.db.prepare("SELECT MIN(order_key) AS k FROM heats WHERE status='pending'").get();
    return r.k == null ? this.endOfQueueKey() : r.k - 1;
  }
  endOfQueueKey() {
    const r = this.db.prepare('SELECT MAX(order_key) AS k FROM heats').get();
    return (r.k ?? 0) + 1;
  }

  insertHeat({ stage, round, seq, orderKey, white, black, kind = 'normal', rerunOfRunId = null }, operator) {
    const r = this.db.prepare(`INSERT INTO heats (stage, round, seq, order_key, white_team_id, black_team_id, kind, rerun_of_run_id, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(stage, round, seq, orderKey, white ?? null, black ?? null, kind, rerunOfRunId, nowIso(), operator);
    return Number(r.lastInsertRowid);
  }

  /**
   * Enter or correct the result of a heat. body: { version, white: runInput|null, black: runInput|null }.
   * A run marked "hindered" does not count and creates a rerun heat for that car at the front of the queue.
   */
  saveHeatResult(operator, heatId, body) {
    const settings = this.settings();
    const fastestBefore = this.fastestRun()?.runId ?? null;
    let firstEntry = false;
    const saved = this.write(operator, (audit) => {
      const heat = this.heat(heatId);
      if (!heat) throw notFound('Heat');
      if (heat.status === 'cancelled') throw conflict('This heat was cancelled.');
      if (Number(body?.version) !== heat.version) throw conflict('This heat was changed by someone else. Reload and check before saving.', { current: heat });
      const isCorrection = heat.status === 'done';
      firstEntry = !isCorrection;
      const teams = new Map(this.teamRows().map((t) => [t.id, t]));
      const now = nowIso();
      const summaries = [];
      const before = {};
      const after = {};
      for (const half of ['white', 'black']) {
        const teamId = heat[half];
        if (teamId == null) continue;
        let run;
        try { run = validateRunInput(body[half], settings); } catch (e) { throw bad(`${cap(half)} half: ${e.message}`); }
        const existing = this.db.prepare('SELECT * FROM runs WHERE heat_id=? AND half=?').get(heat.id, half);
        let runId;
        if (existing) {
          before[half] = rowToRun(existing);
          this.db.prepare(`UPDATE runs SET status=?, raw_ms=?, wall_touches=?, in_box=?, progress=?, restart_used=?, hindered=?, note=?, version=version+1, updated_at=?, updated_by=? WHERE id=?`)
            .run(run.status, run.rawMs, run.wallTouches, run.inBox, run.progress, run.restartUsed, run.hindered, run.note, now, operator, existing.id);
          runId = existing.id;
        } else {
          const r = this.db.prepare(`INSERT INTO runs (heat_id, team_id, half, status, raw_ms, wall_touches, in_box, progress, restart_used, hindered, note, created_at, created_by, updated_at, updated_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(heat.id, teamId, half, run.status, run.rawMs, run.wallTouches, run.inBox, run.progress, run.restartUsed, run.hindered, run.note, now, operator, now, operator);
          runId = Number(r.lastInsertRowid);
        }
        after[half] = { ...run, id: runId };
        const wasHindered = existing?.hindered === 1;
        if (run.hindered && !wasHindered) {
          this.insertHeat({ stage: heat.stage, round: heat.round, seq: heat.seq, orderKey: this.frontOfQueueKey(), white: half === 'white' ? teamId : null, black: half === 'black' ? teamId : null, kind: 'rerun', rerunOfRunId: runId }, operator);
          summaries.push(`rerun created for ${teams.get(teamId)?.code}`);
        } else if (!run.hindered && wasHindered) {
          const rerun = this.db.prepare("SELECT * FROM heats WHERE rerun_of_run_id=? AND status!='cancelled'").get(runId);
          if (rerun?.status === 'done') throw conflict(`The rerun for ${teams.get(teamId)?.code} has already been raced. Cancel that rerun heat first.`);
          if (rerun) {
            this.db.prepare("UPDATE heats SET status='cancelled', version=version+1 WHERE id=?").run(rerun.id);
            summaries.push(`rerun for ${teams.get(teamId)?.code} cancelled`);
          }
        }
        summaries.push(`${teams.get(teamId)?.code} ${describeRun(run, settings)}`);
      }
      this.db.prepare("UPDATE heats SET status='done', completed_at=COALESCE(completed_at, ?), version=version+1 WHERE id=?").run(now, heat.id);
      audit(isCorrection ? 'heat.correct' : 'heat.result', 'heat', heat.id, `${heatLabel(heat)}: ${summaries.join(', ')}`, isCorrection ? before : null, after);
      if (heat.stage === 'ko') this.syncKnockout(operator, audit);
      return this.heat(heat.id);
    });
    if (firstEntry) this.announceHeat(saved.id, fastestBefore);
    return saved;
  }

  // ------------------------------------------------------------ big screen

  fastestRun() {
    return computeAwards({ runs: this.allCountedRuns(), qualiRanking: null, standings: [], settings: this.settings() }).fastestRun;
  }

  /** Lower-third banners after a new result: fastest run of the championship, penalties, crossings. */
  announceHeat(heatId, fastestBefore) {
    const settings = this.settings();
    const runs = this.db.prepare('SELECT * FROM runs WHERE heat_id = ?').all(heatId).map(rowToRun).filter((r) => !r.hindered);
    const fastest = this.fastestRun();
    if (fastest && fastest.runId !== fastestBefore && runs.some((r) => r.id === fastest.runId)) {
      this.cue({ type: 'banner', banner: 'fastest', teamId: fastest.teamId, totalMs: fastest.totalMs, half: fastest.half });
    }
    for (const r of runs) {
      if (r.status === 'crossed') this.cue({ type: 'banner', banner: 'crossed', teamId: r.teamId, half: r.half });
      const pen = runPenaltyMs(r, settings);
      if (pen > 0) this.cue({ type: 'banner', banner: 'penalty', teamId: r.teamId, half: r.half, penaltyMs: pen, wallTouches: r.wallTouches, inBox: r.inBox });
    }
  }

  /** Send a cue (start lights, banner) to every big screen. Cues are not stored: they only matter live. */
  cue(c) {
    this.cueSeq = (this.cueSeq ?? 0) + 1;
    const payload = { ...c, id: this.cueSeq, at: nowIso() };
    this.onCue?.(payload);
    for (const l of this.listeners) l.onCue?.(payload);
  }

  screenView() {
    return this.meta('screen_view') ?? 'auto';
  }

  setScreenView(operator, view) {
    if (!SCREEN_VIEWS.includes(view)) throw bad('Unknown view');
    this.write(operator, (audit) => {
      this.setMeta('screen_view', view);
      audit('screen.view', 'screen', null, `Big screen view: ${view}`);
    });
  }

  /** Cancel a heat that has not run, or a rerun (its result then stops counting). */
  cancelHeat(operator, heatId, version) {
    return this.write(operator, (audit) => {
      const heat = this.heat(heatId);
      if (!heat) throw notFound('Heat');
      if (Number(version) !== heat.version) throw conflict('This heat was changed by someone else. Reload and try again.');
      if (heat.status === 'cancelled') return heat;
      if (heat.status === 'done' && heat.kind !== 'rerun') throw conflict('A heat that has been raced cannot be cancelled. Correct its result instead.');
      // Every team races every Swiss round and every knockout race: only reruns can be cancelled there.
      if (heat.stage !== 'quali' && heat.kind !== 'rerun') throw conflict('Day 2 races cannot be cancelled. Use “No start”, a repair timeout, or withdraw the team.');
      this.db.prepare("UPDATE heats SET status='cancelled', version=version+1 WHERE id=?").run(heat.id);
      if (heat.kind === 'rerun' && heat.rerunOfRunId) {
        // The original run is no longer replaced, so it counts again.
        this.db.prepare('UPDATE runs SET hindered=0, version=version+1 WHERE id=?').run(heat.rerunOfRunId);
      }
      audit('heat.cancel', 'heat', heat.id, `${heatLabel(heat)} cancelled`);
      if (heat.stage === 'ko') this.syncKnockout(operator, audit);
      return this.heat(heat.id);
    });
  }

  // ------------------------------------------------------------ qualifying rounds
  qualiRoundStatus() {
    const heats = this.heatRows('quali');
    return QUALI_ROUNDS.map((round) => {
      const hs = heats.filter((h) => h.round === round && h.status !== 'cancelled');
      const done = hs.filter((h) => h.status === 'done').length;
      return { round, heats: hs.length, done, pending: hs.length - done, generated: hs.length > 0 };
    });
  }

  /** Draw a qualifying round without saving it, so the operator can check it first. */
  previewQualiRound(round) {
    if (!QUALI_ROUNDS.includes(round)) throw bad('Unknown round');
    const status = Object.fromEntries(this.qualiRoundStatus().map((s) => [s.round, s]));
    if (status[round].generated) throw conflict(`Round ${round} has already been generated.`);
    const eligible = this.eligibleTeamIds();
    if (eligible.length === 0) throw conflict('No team has passed inspection yet.');
    const heats = this.heatRows('quali').filter((h) => h.status !== 'cancelled' && h.kind === 'normal');
    const prevPairs = new Set();
    const prevAlone = new Set();
    for (const h of heats) {
      if (h.white != null && h.black != null) prevPairs.add(pairKey(h.white, h.black));
      else if (h.round !== 'LC') prevAlone.add(h.white ?? h.black);
    }
    if (round === 'LC') {
      const before = ['A', 'B', 'C'].filter((r) => status[r].generated);
      if (!status.B.generated) throw conflict('Last chance comes after round B.');
      if (before.some((r) => status[r].pending > 0) || heats.some((h) => h.status === 'pending')) throw conflict('Finish every qualifying heat before last chance.');
      const needs = lastChanceNeeds(eligible, this.countedRuns('quali'), this.settings());
      if (!needs.length) return { round, heats: [], repeats: 0, alone: null, needs: [] };
      return { round, heats: buildLastChanceHeats(needs, { previousPairs: prevPairs, rng: this.rng }), needs, repeats: 0, alone: null };
    }
    const prev = QUALI_ROUNDS[roundIndex(round) - 1];
    if (prev && !status[prev].generated) throw conflict(`Generate round ${prev} first.`);
    const draw = drawQualiPairs(eligible, { previousPairs: prevPairs, previousAlone: prevAlone, rng: this.rng });
    return { round, heats: buildRoundHeats(draw, this.rng), repeats: draw.repeats, alone: draw.alone };
  }

  /** Save a previewed round. Re-checks it so a stale preview cannot slip through. */
  confirmQualiRound(operator, round, proposed) {
    if (!QUALI_ROUNDS.includes(round)) throw bad('Unknown round');
    if (!Array.isArray(proposed) || !proposed.length) throw bad('Nothing to save');
    return this.write(operator, (audit) => {
      const status = Object.fromEntries(this.qualiRoundStatus().map((s) => [s.round, s]));
      if (status[round].generated) throw conflict(`Round ${round} has already been generated.`);
      const eligible = new Set(this.eligibleTeamIds());
      const white = new Map(), black = new Map();
      for (const h of proposed) {
        const w = h.white == null ? null : Number(h.white);
        const b = h.black == null ? null : Number(h.black);
        if (w == null && b == null) throw bad('Empty heat in the draw');
        if (w != null && w === b) throw bad('A team cannot race itself');
        for (const id of [w, b]) if (id != null && !eligible.has(id)) throw conflict('A team in this draw is no longer eligible (withdrawn or failed inspection). Draw again.');
        if (w != null) white.set(w, (white.get(w) ?? 0) + 1);
        if (b != null) black.set(b, (black.get(b) ?? 0) + 1);
      }
      if (round !== 'LC') {
        for (const id of eligible) {
          if (white.get(id) !== 1 || black.get(id) !== 1) throw conflict('The eligible teams changed since this draw was made. Draw again.');
        }
      }
      let key = this.endOfQueueKey();
      proposed.forEach((h, i) => {
        this.insertHeat({ stage: 'quali', round, seq: i + 1, orderKey: key++, white: h.white == null ? null : Number(h.white), black: h.black == null ? null : Number(h.black) }, operator);
      });
      audit('quali.round.create', 'round', round, `Qualifying round ${round} drawn: ${proposed.length} heats`, null, proposed);
      return { heats: proposed.length };
    });
  }

  discardQualiRound(operator, round) {
    return this.write(operator, (audit) => {
      const heats = this.heatRows('quali').filter((h) => h.round === round);
      if (!heats.length) throw notFound('Round');
      if (heats.some((h) => h.status === 'done')) throw conflict(`Round ${round} already has results and cannot be redrawn.`);
      const later = this.heatRows('quali').filter((h) => roundIndex(h.round) > roundIndex(round));
      if (later.length) throw conflict('Discard the later rounds first.');
      this.db.prepare("DELETE FROM heats WHERE stage='quali' AND round=?").run(round);
      audit('quali.round.discard', 'round', round, `Qualifying round ${round} discarded (no results yet)`);
    });
  }

  /** A team that passed inspection after the draw runs its two heats alone at the end of the queue. */
  addTeamToQualiRound(operator, round, teamId) {
    return this.write(operator, (audit) => {
      const t = this.team(teamId);
      if (!t) throw notFound('Team');
      if (!this.eligibleTeamIds().includes(t.id)) throw conflict(`#${t.number} has not passed inspection.`);
      const heats = this.heatRows('quali').filter((h) => h.round === round && h.status !== 'cancelled');
      if (!heats.length) throw conflict(`Round ${round} has not been drawn yet.`);
      if (heats.some((h) => h.white === t.id || h.black === t.id)) throw conflict(`#${t.number} is already in round ${round}.`);
      let key = this.endOfQueueKey();
      const seq = Math.max(...heats.map((h) => h.seq)) + 1;
      this.insertHeat({ stage: 'quali', round, seq, orderKey: key++, white: t.id, black: null }, operator);
      this.insertHeat({ stage: 'quali', round, seq: seq + 1, orderKey: key++, white: null, black: t.id }, operator);
      audit('quali.round.addteam', 'round', round, `#${t.number} ${t.name} added to round ${round} (2 solo heats)`);
    });
  }

  publishQualifying(operator, force) {
    return this.write(operator, (audit) => {
      const pending = this.heatRows('quali').filter((h) => h.status === 'pending').length;
      if (pending && !force) throw conflict(`${pending} qualifying heat(s) have not run yet. Publish anyway?`, { needsForce: true });
      const ranking = this.qualiRanking().rows.filter((r) => !r.withdrawn).map((r) => ({ teamId: r.teamId, position: r.position }));
      this.db.prepare('INSERT INTO snapshots (kind, data, created_at, created_by) VALUES (?, ?, ?, ?)').run('quali_published', JSON.stringify({ ranking }), nowIso(), operator);
      audit('quali.publish', 'qualifying', null, `Qualifying ranking published (${ranking.length} teams)`);
    });
  }

  // ------------------------------------------------------------ Swiss rounds (day 2)

  /** Qualifying rank per team from the published ranking. Seeds day 2 and breaks ties. */
  seeds() {
    const pub = this.latestSnapshot('quali_published');
    return pub ? new Map(pub.ranking.map((r) => [r.teamId, r.position])) : null;
  }

  swissRoundNumbers() {
    return [...new Set(this.heatRows('swiss').filter((h) => h.status !== 'cancelled').map((h) => Number(h.round)))].sort((a, b) => a - b);
  }

  /** Teams racing day 2: in the published qualifying ranking and not withdrawn. */
  swissActiveIds() {
    const seeds = this.seeds();
    if (!seeds) return new Set();
    return new Set(this.teamRows().filter((t) => seeds.has(t.id) && !t.withdrawn).map((t) => t.id));
  }

  /**
   * One entry per race (generated heat), with reruns resolved: a hindered run is replaced by its rerun's run.
   * A race is complete when its heat and any reruns have results.
   */
  races(stage) {
    const heats = this.heatRows(stage).filter((h) => h.status !== 'cancelled');
    const runsByHeat = new Map();
    for (const r of this.db.prepare(`SELECT r.* FROM runs r JOIN heats h ON h.id = r.heat_id WHERE h.stage = ?`).all(stage).map(rowToRun)) {
      if (!runsByHeat.has(r.heatId)) runsByHeat.set(r.heatId, {});
      runsByHeat.get(r.heatId)[r.half] = r;
    }
    const rerunOf = new Map(heats.filter((h) => h.kind === 'rerun').map((h) => [h.rerunOfRunId, h]));
    const effective = (run) => {
      let r = run;
      for (let guard = 0; r && r.hindered && guard < 20; guard++) {
        const rh = rerunOf.get(r.id);
        if (!rh || rh.status !== 'done') return { run: null, complete: false };
        r = runsByHeat.get(rh.id)?.[r.half] ?? null;
      }
      return { run: r, complete: !!r && !r.hindered };
    };
    return heats.filter((h) => h.kind !== 'rerun').map((h) => {
      const rs = runsByHeat.get(h.id) ?? {};
      const w = h.white != null && h.status === 'done' ? effective(rs.white) : null;
      const b = h.black != null && h.status === 'done' ? effective(rs.black) : null;
      const complete = h.status === 'done' && (h.white == null || w?.complete) && (h.black == null || b?.complete);
      return { heatId: h.id, round: Number(h.round), roundKey: h.round, kind: h.kind, white: h.white, black: h.black, whiteRun: w?.run ?? null, blackRun: b?.run ?? null, complete: !!complete };
    });
  }

  swissStandings({ beforeRound = null } = {}) {
    const seeds = this.seeds() ?? new Map();
    const teams = this.teamRows().filter((t) => seeds.has(t.id));
    const races = this.races('swiss').filter((r) => beforeRound == null || r.round < beforeRound);
    return computeStandings({ teams, seeds, races, settings: this.settings() });
  }

  swissInfo() {
    const active = this.swissActiveIds();
    const settings = this.settings();
    const rounds = this.swissRoundNumbers();
    const races = this.races('swiss');
    const planned = Math.max(plannedSwissRounds(active.size, settings), rounds.length);
    const status = [];
    for (let r = 1; r <= Math.max(planned, rounds.length); r++) {
      const rs = races.filter((x) => x.round === r);
      const done = rs.filter((x) => x.complete).length;
      status.push({ round: r, generated: rs.length > 0, heats: rs.length, done, pending: rs.length - done, complete: rs.length > 0 && done === rs.length });
    }
    return { active, planned, suggested: suggestSwissRounds(active.size), rounds: status, generated: rounds.length };
  }

  /** Why the next round cannot be generated yet, or null. */
  swissBlocker(info = this.swissInfo()) {
    if (!this.seeds()) return 'Publish the qualifying ranking first.';
    if (this.heatRows('quali').some((h) => h.status === 'pending')) return 'Finish or cancel the remaining qualifying heats first.';
    if (info.active.size < 2) return 'At least two teams are needed.';
    const last = info.rounds.find((r) => r.round === info.generated);
    if (last && !last.complete) return `Round ${info.generated} is not finished yet.`;
    if (info.generated >= info.planned) return `All ${info.planned} planned rounds have been generated. Change the number of rounds in Settings to add more.`;
    return null;
  }

  previewSwissRound() {
    const info = this.swissInfo();
    const blocker = this.swissBlocker(info);
    if (blocker) throw conflict(blocker);
    const round = info.generated + 1;
    const standings = this.swissStandings();
    const result = pairSwissRound({ roundNumber: round, standings, activeIds: info.active, roundsLeft: info.planned - round });
    if (!result) throw conflict('No pairing is possible without a rematch. Reduce the number of rounds in Settings.');
    const byId = new Map(standings.map((r) => [r.teamId, r]));
    const info2 = (id) => (id == null ? null : { teamId: id, points: byId.get(id)?.points ?? 0, whites: byId.get(id)?.whites ?? 0, blacks: byId.get(id)?.blacks ?? 0, seed: byId.get(id)?.seed });
    return {
      round,
      planned: info.planned,
      heats: result.heats.map((h) => ({ ...h, whiteInfo: info2(h.white), blackInfo: info2(h.black) })),
      bye: result.bye,
      relaxedHalves: result.relaxedHalves,
      byeSkipped: result.byeSkipped,
    };
  }

  /** Save a previewed Swiss round after re-checking every rule. */
  confirmSwissRound(operator, round, proposed) {
    round = Number(round);
    if (!Array.isArray(proposed) || !proposed.length) throw bad('Nothing to save');
    return this.write(operator, (audit) => {
      const info = this.swissInfo();
      const blocker = this.swissBlocker(info);
      if (blocker) throw conflict(blocker);
      if (round !== info.generated + 1) throw conflict('This round was already generated by someone else. Reload.');
      const standings = this.swissStandings();
      const byId = new Map(standings.map((r) => [r.teamId, r]));
      const played = new Set();
      for (const r of standings) for (const o of r.opponents) played.add(pairKey(r.teamId, o));
      const seen = new Set();
      let alone = 0;
      const heats = proposed.map((h) => ({ white: h.white == null ? null : Number(h.white), black: h.black == null ? null : Number(h.black) }));
      for (const h of heats) {
        if (h.white == null && h.black == null) throw bad('Empty heat');
        for (const id of [h.white, h.black]) {
          if (id == null) continue;
          if (!info.active.has(id)) throw conflict('A team in this pairing can no longer race. Generate the preview again.');
          if (seen.has(id)) throw bad('A team appears twice in this round');
          seen.add(id);
        }
        if (h.white != null && h.black != null) {
          if (played.has(pairKey(h.white, h.black))) throw bad('This pairing contains a rematch');
          const w = byId.get(h.white), b = byId.get(h.black);
          if (w.whites > b.whites) throw bad(`Halves: ${this.team(h.black).code} has fewer white runs and must race on white`);
        } else alone++;
      }
      if (seen.size !== info.active.size) throw conflict('The teams changed since this preview was made. Generate the preview again.');
      if (alone > (info.active.size % 2)) throw bad('Too many teams running alone');
      let key = this.endOfQueueKey();
      heats.forEach((h, i) => {
        const isBye = h.white == null || h.black == null;
        this.insertHeat({ stage: 'swiss', round: String(round), seq: i + 1, orderKey: key++, white: h.white, black: h.black, kind: isBye ? 'bye' : 'normal' }, operator);
      });
      audit('swiss.round.create', 'round', `swiss-${round}`, `Swiss round ${round} generated: ${heats.length} heats`, null, heats);
      return { round, heats: heats.length };
    });
  }

  discardSwissRound(operator, round) {
    round = Number(round);
    return this.write(operator, (audit) => {
      const rounds = this.swissRoundNumbers();
      if (round !== rounds[rounds.length - 1]) throw conflict('Only the latest round can be discarded.');
      const heats = this.heatRows('swiss').filter((h) => Number(h.round) === round);
      if (heats.some((h) => h.status === 'done')) throw conflict(`Round ${round} already has results and cannot be discarded.`);
      this.db.prepare("DELETE FROM incidents WHERE heat_id IN (SELECT id FROM heats WHERE stage='swiss' AND round=?)").run(String(round));
      this.db.prepare("DELETE FROM heats WHERE stage='swiss' AND round=?").run(String(round));
      audit('swiss.round.discard', 'round', `swiss-${round}`, `Swiss round ${round} discarded (no results yet)`);
    });
  }

  /** When both teams have run white equally often, the higher seed chooses the half. */
  swapHalves(operator, heatId, version) {
    return this.write(operator, (audit) => {
      const heat = this.heat(heatId);
      if (!heat) throw notFound('Heat');
      if (Number(version) !== heat.version) throw conflict('This heat was changed by someone else. Reload and try again.');
      if (heat.stage === 'group') {
        if (heat.kind !== 'normal' || heat.status !== 'pending' || heat.white == null || heat.black == null) {
          throw conflict('Halves can only be swapped on a pending group heat.');
        }
        this.db.prepare('UPDATE heats SET white_team_id=?, black_team_id=?, version=version+1 WHERE id=?').run(heat.black, heat.white, heat.id);
        audit('heat.swap', 'heat', heat.id, `${heatLabel(heat)}: halves swapped (${this.team(heat.black).code} on white)`);
        return this.heat(heat.id);
      }
      if (heat.stage === 'ko') {
        const single = !!this.koSnapshot()?.singleRace;
        if (single) {
          if (heat.kind !== 'normal' || heat.status !== 'pending' || heat.white == null || heat.black == null) {
            throw conflict('Halves can only be swapped before the knockout race runs.');
          }
          this.db.prepare('UPDATE heats SET white_team_id=?, black_team_id=?, version=version+1 WHERE id=?').run(heat.black, heat.white, heat.id);
          audit('heat.swap', 'heat', heat.id, `${heatLabel(heat)}: halves swapped (${this.team(heat.black).code} on white)`);
          return this.heat(heat.id);
        }
        // Knockout (2-race): halves for race 1 may be swapped before it runs; race 2 always uses the other halves.
        const race2 = this.heatRows('ko').find((h) => h.round === heat.round && h.seq === heat.seq + 1 && h.kind === 'normal');
        if (heat.seq % 2 !== 1 || heat.status !== 'pending' || !race2 || race2.status !== 'pending' || heat.white == null || heat.black == null) {
          throw conflict('Halves can only be swapped before race 1 of a knockout match.');
        }
        for (const h of [heat, race2]) this.db.prepare('UPDATE heats SET white_team_id=?, black_team_id=?, version=version+1 WHERE id=?').run(h.black, h.white, h.id);
        audit('heat.swap', 'heat', heat.id, `${heatLabel(heat)}: halves swapped (${this.team(heat.black).code} on white in race 1)`);
        return this.heat(heat.id);
      }
      if (heat.stage !== 'swiss' || heat.kind !== 'normal' || heat.status !== 'pending' || heat.white == null || heat.black == null) throw conflict('Halves can only be swapped on a Swiss heat that has not run.');
      const st = new Map(this.swissStandings({ beforeRound: Number(heat.round) }).map((r) => [r.teamId, r]));
      if (st.get(heat.white).whites !== st.get(heat.black).whites) throw conflict('Halves are fixed: one team has fewer white runs.');
      this.db.prepare('UPDATE heats SET white_team_id=?, black_team_id=?, version=version+1 WHERE id=?').run(heat.black, heat.white, heat.id);
      audit('heat.swap', 'heat', heat.id, `${heatLabel(heat)}: halves swapped (${this.team(heat.black).code} on white)`);
      return this.heat(heat.id);
    });
  }

  /**
   * Repair timeout (once per day per team): a team whose robot is not ready is moved to the end of the current round.
   * If it is still not ready then, the operator records "No start" and the opponent runs alone.
   */
  repairTimeout(operator, heatId, teamId, version) {
    return this.write(operator, (audit) => {
      const heat = this.heat(heatId);
      const t = this.team(teamId);
      if (!heat || !t) throw notFound('Heat or team');
      if (Number(version) !== heat.version) throw conflict('This heat was changed by someone else. Reload and try again.');
      if (heat.status !== 'pending') throw conflict('Repair timeouts are only for heats that have not run.');
      if (heat.white !== t.id && heat.black !== t.id) throw bad('That team is not in this heat.');
      const day = dayOf(heat.stage);
      const used = this.db.prepare("SELECT id FROM incidents WHERE team_id=? AND kind='repair_timeout' AND day=?").get(t.id, day);
      if (used) throw conflict(`#${t.number} ${t.code} has already used its repair timeout today.`);
      const max = this.db.prepare("SELECT MAX(order_key) AS k FROM heats WHERE stage=? AND round=? AND status='pending'").get(heat.stage, heat.round).k;
      this.db.prepare('UPDATE heats SET order_key=?, version=version+1 WHERE id=?').run(max + 0.001, heat.id);
      this.db.prepare('INSERT INTO incidents (team_id, kind, day, heat_id, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(t.id, 'repair_timeout', day, heat.id, nowIso(), operator);
      audit('team.timeout', 'team', t.id, `#${t.number} ${t.code}: repair timeout, ${heatLabel(heat)} moved to the end of the round`);
      return this.heat(heat.id);
    });
  }

  // ------------------------------------------------------------ group stage (6 groups of 5 -> Top 16)

  groupsSnapshot() {
    const s = this.latestSnapshot('groups');
    return s && s.groups ? s : null;
  }

  groupSeedOrder() {
    const pub = this.seeds();
    const active = this.teamRows().filter((t) => !t.withdrawn);
    if (pub) {
      const ids = active.filter((t) => pub.has(t.id)).sort((a, b) => pub.get(a.id) - pub.get(b.id)).map((t) => t.id);
      const rest = active.filter((t) => !pub.has(t.id)).map((t) => t.id);
      return { ids: [...ids, ...rest], seeds: pub };
    }
    const qRows = this.qualiRanking().rows.filter((r) => !r.withdrawn);
    const qMap = new Map(qRows.map((r, i) => [r.teamId, i + 1]));
    const ordered = [...active].sort((a, b) => (qMap.get(a.id) ?? 9999) - (qMap.get(b.id) ?? 9999) || a.number - b.number);
    return { ids: ordered.map((t) => t.id), seeds: new Map(ordered.map((t, i) => [t.id, i + 1])) };
  }

  groupsBlocker() {
    if (this.groupsSnapshot()) return 'Groups have already been generated.';
    if (this.heatRows('quali').some((h) => h.status === 'pending')) return 'Finish or cancel the remaining qualifying heats first.';
    const { ids } = this.groupSeedOrder();
    if (ids.length < 4) return 'At least 4 active teams are needed for groups.';
    return null;
  }

  previewGroups(groupCount = 6) {
    const blocker = this.groupsBlocker();
    if (blocker) throw conflict(blocker);
    const count = Math.max(2, Math.min(8, Math.trunc(Number(groupCount) || 6)));
    const { ids, seeds } = this.groupSeedOrder();
    const groups = snakeSeedGroups(ids, count);
    const heats = buildGroupHeats(groups, seeds);
    return { groups, heats, groupCount: Object.keys(groups).length };
  }

  confirmGroups(operator, proposed) {
    return this.write(operator, (audit) => {
      const blocker = this.groupsBlocker();
      if (blocker) throw conflict(blocker);
      if (!proposed || typeof proposed !== 'object') throw bad('Missing groups');
      const active = new Set(this.teamRows().filter((t) => !t.withdrawn).map((t) => t.id));
      const seen = new Set();
      const groups = {};
      for (const [g, list] of Object.entries(proposed)) {
        if (!Array.isArray(list) || list.length < 2) throw bad(`Group ${g} needs at least 2 teams`);
        groups[g] = list.map(Number);
        for (const id of groups[g]) {
          if (!active.has(id)) throw conflict('A team in these groups is no longer active. Generate the preview again.');
          if (seen.has(id)) throw bad('A team appears in more than one group');
          seen.add(id);
        }
      }
      const { seeds } = this.groupSeedOrder();
      const heats = buildGroupHeats(groups, seeds);
      this.db.prepare('INSERT INTO snapshots (kind, data, created_at, created_by) VALUES (?, ?, ?, ?)')
        .run('groups', JSON.stringify({ groups }), nowIso(), operator);
      let key = this.endOfQueueKey();
      const seqByGroup = {};
      for (const h of heats) {
        seqByGroup[h.group] = (seqByGroup[h.group] ?? 0) + 1;
        this.insertHeat({ stage: 'group', round: h.group, seq: seqByGroup[h.group], orderKey: key++, white: h.white, black: h.black }, operator);
      }
      audit('groups.create', 'groups', null, `${Object.keys(groups).length} groups generated (${seen.size} teams, ${heats.length} heats)`, null, groups);
      return { groups: Object.keys(groups).length, heats: heats.length };
    });
  }

  discardGroups(operator) {
    return this.write(operator, (audit) => {
      if (!this.groupsSnapshot()) throw notFound('Groups');
      if (this.koSnapshot()) throw conflict('Discard the knockout first.');
      if (this.heatRows('group').some((h) => h.status === 'done')) throw conflict('Groups already have results and cannot be discarded.');
      this.db.prepare("DELETE FROM incidents WHERE heat_id IN (SELECT id FROM heats WHERE stage='group')").run();
      this.db.prepare("DELETE FROM heats WHERE stage='group'").run();
      this.db.prepare('INSERT INTO snapshots (kind, data, created_at, created_by) VALUES (?, ?, ?, ?)').run('groups', JSON.stringify({ groups: null }), nowIso(), operator);
      audit('groups.discard', 'groups', null, 'Group stage discarded (no results yet)');
    });
  }

  groupStandings() {
    const snap = this.groupsSnapshot();
    if (!snap) return null;
    const { seeds } = this.groupSeedOrder();
    const races = this.races('group').map((r) => ({ ...r, group: r.roundKey }));
    return computeGroupStandings({ groups: snap.groups, teams: this.teamRows(), seeds, races, settings: this.settings() });
  }

  // ------------------------------------------------------------ knockout (day 2)

  koSnapshot() {
    const s = this.latestSnapshot('ko_seeds');
    return s && s.seeds ? s : null;
  }

  koBlocker() {
    if (this.koSnapshot()) return 'The knockout has already been generated.';
    const grp = this.groupStandings();
    if (grp) {
      if (this.heatRows('group').some((h) => h.status === 'pending')) return 'Finish or cancel the remaining group heats first.';
      if (grp.koSize < 2) return 'At least two teams are needed.';
      return null;
    }
    const info = this.swissInfo();
    if (!this.seeds()) return 'Publish the qualifying ranking first.';
    if (info.planned > 0 && (info.generated < info.planned || info.rounds.some((r) => r.generated && !r.complete))) {
      return `Finish all ${info.planned} Swiss rounds first.`;
    }
    if (this.heatRows().some((h) => h.status === 'pending')) return 'Finish or cancel the remaining heats first.';
    if (knockoutSize(info.active.size) < 2) return 'At least two teams are needed.';
    return null;
  }

  /** Seeds for the knockout: Top 16 from groups (single-race duels), or Top 8/4 from Swiss (2-race duels). */
  previewKnockout() {
    const blocker = this.koBlocker();
    if (blocker) throw conflict(blocker);
    const grp = this.groupStandings();
    if (grp) {
      const size = grp.koSize;
      const seeds = grp.advancing.slice(0, size).map((r) => ({ teamId: r.teamId, swissPosition: r.seed, group: r.group, groupPos: r.groupPos, points: r.points }));
      const plan = bracketPlan(size);
      const first = plan.matches.filter((m) => plan.groups[0].includes(m.round)).map((m) => ({ key: m.key, round: m.round, a: seeds[m.a.seed - 1].teamId, b: seeds[m.b.seed - 1].teamId, seedA: m.a.seed, seedB: m.b.seed }));
      return { size, seeds, matches: first, singleRace: true };
    }
    const standings = this.swissStandings().filter((r) => !r.withdrawn);
    const size = knockoutSize(standings.length);
    const seeds = standings.slice(0, size).map((r) => ({ teamId: r.teamId, swissPosition: r.position, points: r.points }));
    const plan = bracketPlan(size);
    const first = plan.matches.filter((m) => plan.groups[0].includes(m.round)).map((m) => ({ key: m.key, round: m.round, a: seeds[m.a.seed - 1].teamId, b: seeds[m.b.seed - 1].teamId, seedA: m.a.seed, seedB: m.b.seed }));
    return { size, seeds, matches: first, singleRace: false };
  }

  confirmKnockout(operator, seedIds) {
    return this.write(operator, (audit) => {
      const preview = this.previewKnockout();
      const expected = preview.seeds.map((s) => s.teamId);
      if (!Array.isArray(seedIds) || seedIds.map(Number).join(',') !== expected.join(',')) throw conflict('The standings changed since the preview. Generate the preview again.');
      this.db.prepare('INSERT INTO snapshots (kind, data, created_at, created_by) VALUES (?, ?, ?, ?)')
        .run('ko_seeds', JSON.stringify({ size: preview.size, seeds: expected, singleRace: !!preview.singleRace }), nowIso(), operator);
      audit('ko.create', 'knockout', null, `Knockout generated: top ${preview.size} (${expected.map((id) => this.team(id).code).join(', ')})`, null, { seeds: expected, singleRace: !!preview.singleRace });
      this.syncKnockout(operator, audit);
      return { size: preview.size };
    });
  }

  discardKnockout(operator) {
    return this.write(operator, (audit) => {
      if (!this.koSnapshot()) throw notFound('Knockout');
      if (this.heatRows('ko').some((h) => h.status === 'done')) throw conflict('The knockout already has results and cannot be discarded.');
      this.db.prepare("DELETE FROM incidents WHERE heat_id IN (SELECT id FROM heats WHERE stage='ko')").run();
      this.db.prepare("DELETE FROM heats WHERE stage='ko'").run();
      this.db.prepare('INSERT INTO snapshots (kind, data, created_at, created_by) VALUES (?, ?, ?, ?)').run('ko_seeds', JSON.stringify({ seeds: null }), nowIso(), operator);
      audit('ko.discard', 'knockout', null, 'Knockout discarded (no results yet)');
    });
  }

  /** Races of each knockout match, keyed like "QF1". Single-race uses seq = matchNo; 2-race uses seq = (match-1)*2 + race. */
  koMatchRaces(singleRace = !!this.koSnapshot()?.singleRace) {
    const map = new Map();
    for (const r of this.races('ko')) {
      const heat = this.heat(r.heatId);
      const matchNo = singleRace ? heat.seq : Math.ceil(heat.seq / 2);
      const key = `${heat.round}${matchNo}`;
      if (!map.has(key)) map.set(key, []);
      const runs = {};
      if (r.white != null) runs[r.white] = r.whiteRun;
      if (r.black != null) runs[r.black] = r.blackRun;
      map.get(key).push({ heatId: r.heatId, raceNo: singleRace ? 1 : (heat.seq % 2 === 1 ? 1 : 2), complete: r.complete, white: r.white, black: r.black, runs });
    }
    for (const list of map.values()) list.sort((a, b) => a.raceNo - b.raceNo);
    return map;
  }

  koBracket() {
    const snap = this.koSnapshot();
    if (!snap) return null;
    const singleRace = !!snap.singleRace;
    const plan = bracketPlan(snap.size);
    const withdrawn = new Set(this.teamRows().filter((t) => t.withdrawn).map((t) => t.id));
    const swissPos = new Map(snap.seeds.map((id, i) => [id, i + 1]));
    const matches = resolveBracket({ plan, seeds: snap.seeds, matchRaces: this.koMatchRaces(singleRace), swissPos, withdrawn, settings: this.settings(), racesPerMatch: singleRace ? 1 : 2 });
    return { plan, snap, matches };
  }

  /**
   * Create the heats of the next knockout round once all its teams are known; keep upcoming heats in line with
   * corrected results. A correction that would change a match that has already been raced is refused.
   */
  syncKnockout(operator, audit) {
    const ko = this.koBracket();
    if (!ko) return;
    const single = !!ko.snap.singleRace;
    const heats = this.heatRows('ko').filter((h) => h.status !== 'cancelled' && h.kind !== 'rerun');
    const heatsOf = (m) => heats.filter((h) => h.round === m.round && (single ? h.seq === m.index : Math.ceil(h.seq / 2) === m.index)).sort((a, b) => a.seq - b.seq);
    const lineup = (m) => {
      const [w, b] = (m.seedA ?? 99) <= (m.seedB ?? 99) ? [m.teamA, m.teamB] : [m.teamB, m.teamA];
      return single ? [{ white: w, black: b }] : [{ white: w, black: b }, { white: b, black: w }];
    };
    const label = (m) => `${{ R16: 'Round of 16', QF: 'Quarter-final', SF: 'Semi-final', '3P': '3rd-place match', F: 'Final' }[m.round]}${['R16', 'QF', 'SF'].includes(m.round) ? ' ' + m.index : ''}`;

    for (const group of ko.plan.groups) {
      const gm = ko.matches.filter((m) => group.includes(m.round));
      const existing = gm.flatMap(heatsOf);
      if (!existing.length) {
        if (!gm.every((m) => m.teamA != null && m.teamB != null)) return; // wait for the earlier round
        const todo = gm.filter((m) => !(m.outcome.decided && m.outcome.reason === 'walkover'));
        let key = this.endOfQueueKey();
        for (const raceNo of single ? [1] : [1, 2]) {
          for (const m of todo) {
            const l = lineup(m)[raceNo - 1];
            this.insertHeat({ stage: 'ko', round: m.round, seq: single ? m.index : (m.index - 1) * 2 + raceNo, orderKey: key++, white: l.white, black: l.black }, operator);
          }
        }
        if (todo.length) audit('ko.round.create', 'knockout', group.join('+'), `${gm.map(label).join(', ')} added to the queue`);
        continue;
      }
      for (const m of gm) {
        const hs = heatsOf(m);
        if (!hs.length) continue;
        const raced = hs.some((h) => h.status === 'done');
        if (m.teamA == null || m.teamB == null) {
          if (raced) throw conflict(`This change would leave ${label(m)} without its teams, but it has already been raced. Correct that match first.`);
          continue;
        }
        const expected = new Set([m.teamA, m.teamB]);
        const changed = hs.some((h) => (h.white != null && !expected.has(h.white)) || (h.black != null && !expected.has(h.black)));
        if (changed) {
          if (raced) throw conflict(`This change would alter who plays in ${label(m)}, which has already been raced. Correct that match first.`);
          const l = lineup(m);
          hs.forEach((h, i) => this.db.prepare('UPDATE heats SET white_team_id=?, black_team_id=?, version=version+1 WHERE id=?').run(l[i].white, l[i].black, h.id));
          audit('ko.update', 'knockout', m.key, `${label(m)} updated after a correction: ${this.team(m.teamA).code} v ${this.team(m.teamB).code}`);
        }
        if (m.outcome.decided && m.outcome.reason === 'walkover') {
          for (const h of hs.filter((x) => x.status === 'pending')) this.db.prepare("UPDATE heats SET status='cancelled', version=version+1 WHERE id=?").run(h.id);
        }
      }
    }
  }

  /** Every run that counts, in every stage (hindered runs are replaced by their reruns). */
  allCountedRuns() {
    return this.db.prepare(`SELECT r.*, h.stage AS stage, h.round AS round FROM runs r JOIN heats h ON h.id = r.heat_id
      WHERE h.status = 'done' AND r.hindered = 0`).all().map((r) => ({ ...rowToRun(r), stage: r.stage, round: r.round }));
  }

  incidents() {
    return this.db.prepare('SELECT * FROM incidents ORDER BY id').all().map((r) => ({ id: r.id, teamId: r.team_id, kind: r.kind, day: r.day, heatId: r.heat_id, at: r.created_at, by: r.created_by }));
  }

  latestSnapshot(kind) {
    const r = this.db.prepare('SELECT * FROM snapshots WHERE kind=? ORDER BY id DESC LIMIT 1').get(kind);
    return r ? { id: r.id, at: r.created_at, by: r.created_by, ...JSON.parse(r.data) } : null;
  }

  // ------------------------------------------------------------ derived results
  qualiRanking() {
    const settings = this.settings();
    const insp = this.inspections();
    const runs = this.countedRuns('quali');
    const withRuns = new Set(runs.map((r) => r.teamId));
    const teams = this.teamRows().filter((t) => withRuns.has(t.id) || teamStatus(t, insp.get(t.id)) === 'passed');
    const rows = computeQualiRanking({ teams, runs, settings });

    // Arrows: compare with the ranking before the latest round that has results.
    const latest = runs.reduce((m, r) => Math.max(m, roundIndex(r.round)), -1);
    if (latest > 0) {
      const prevRows = computeQualiRanking({ teams, runs: runs.filter((r) => roundIndex(r.round) < latest), settings });
      const prevPos = new Map(prevRows.map((r) => [r.teamId, r.position]));
      for (const row of rows) row.prevPosition = prevPos.get(row.teamId) ?? null;
    }
    const roundOfRun = new Map(runs.map((r) => [r.id, roundIndex(r.round)]));
    for (const row of rows) {
      row.improvedWhite = latest >= 0 && roundOfRun.get(row.bestWhiteRun) === latest;
      row.improvedBlack = latest >= 0 && roundOfRun.get(row.bestBlackRun) === latest;
    }
    const { colours, fastestWhite, fastestBlack, fastestRun } = timingColours(runs, settings);
    return { rows, colours, fastestWhite, fastestBlack, fastestRun, latestRound: latest >= 0 ? QUALI_ROUNDS[latest] : null };
  }

  audit(limit = 300) {
    return this.db.prepare('SELECT id, at, operator, action, entity, entity_id, summary, before, after FROM audit_log ORDER BY id DESC LIMIT ?').all(limit)
      .map((r) => ({ ...r, before: r.before ? JSON.parse(r.before) : null, after: r.after ? JSON.parse(r.after) : null }));
  }

  // ------------------------------------------------------------ state for screens
  /** Everything the screens need. Operator state adds notes, inspections and the audit log. */
  state({ operator = false } = {}) {
    const settings = this.settings();
    const insp = this.inspections();
    const teams = this.teamRows().map((t) => {
      const base = {
        id: t.id, number: t.number, name: t.name, code: t.code, color: t.color, members: t.members,
        robot: t.robot, university: t.university, withdrawn: t.withdrawn, checkedIn: t.checkedIn,
        status: teamStatus(t, insp.get(t.id)),
      };
      if (operator) Object.assign(base, { notes: t.notes, version: t.version, inspection: insp.get(t.id) ?? {} });
      return base;
    });
    const quali = this.qualiRanking();
    const runs = this.runRows();
    const runsByHeat = new Map();
    for (const r of runs) {
      if (!runsByHeat.has(r.heatId)) runsByHeat.set(r.heatId, {});
      runsByHeat.get(r.heatId)[r.half] = {
        ...r,
        totalMs: runTotalMs(r, settings),
        penaltyMs: runPenaltyMs(r, settings),
        colour: quali.colours.get(r.id) ?? null,
        ...(operator ? {} : { note: undefined }),
      };
    }
    const heats = this.heatRows().map((h) => ({ ...h, runs: runsByHeat.get(h.id) ?? {} }));
    const pending = heats.filter((h) => h.status === 'pending');
    const published = this.latestSnapshot('quali_published');
    const liveOrder = quali.rows.filter((r) => !r.withdrawn).map((r) => r.teamId).join(',');
    const eligibleCount = teams.filter((t) => t.status === 'passed').length;

    const state = {
      rev: this.rev,
      serverTime: nowIso(),
      settings,
      teams,
      heats,
      queue: { current: pending[0]?.id ?? null, onDeck: pending[1]?.id ?? null, next: pending.slice(2, 8).map((h) => h.id), remaining: pending.length },
      quali: {
        rounds: this.qualiRoundStatus(),
        suggestRoundC: suggestRoundC(eligibleCount, settings),
        eligibleCount,
        ranking: quali.rows,
        latestRound: quali.latestRound,
        fastestWhite: quali.fastestWhite,
        fastestBlack: quali.fastestBlack,
        fastestRun: quali.fastestRun,
        published: published && {
          at: published.at,
          by: published.by,
          ranking: published.ranking,
          outdated: published.ranking.map((r) => r.teamId).join(',') !== liveOrder,
        },
      },
    };
    // Swiss rounds
    const swiss = this.swissInfo();
    const standings = this.swissStandings();
    const latestWithResults = Math.max(0, ...this.races('swiss').filter((r) => r.complete).map((r) => r.round));
    if (latestWithResults > 1) {
      const prev = new Map(this.swissStandings({ beforeRound: latestWithResults }).map((r) => [r.teamId, r.position]));
      for (const r of standings) r.prevPosition = prev.get(r.teamId) ?? null;
    }
    state.swiss = {
      planned: swiss.planned,
      suggested: swiss.suggested,
      override: settings.swissRounds > 0,
      activeCount: swiss.active.size,
      rounds: swiss.rounds,
      generated: swiss.generated,
      blocker: this.swissBlocker(swiss),
      standings: standings.map(({ opponents, ...r }) => ({ ...r, opponents })),
      latestRound: latestWithResults || null,
    };
    state.incidents = this.incidents();
    state.screen = { view: this.screenView() };

    // Group stage
    const gSnap = this.groupsSnapshot();
    const gStand = this.groupStandings();
    const gHeats = heats.filter((h) => h.stage === 'group' && h.status !== 'cancelled' && h.kind !== 'rerun');
    state.groups = {
      generated: !!gSnap,
      groups: gSnap?.groups ?? null,
      tables: gStand?.tables ?? {},
      advancing: gStand?.advancing ?? [],
      koSize: gStand?.koSize ?? 0,
      heatsTotal: gHeats.length,
      heatsDone: gHeats.filter((h) => h.status === 'done').length,
      blocker: this.groupsBlocker(),
    };

    // Knockout, final classification, awards
    const ko = this.koBracket();
    const size = ko?.snap.size ?? (gStand ? gStand.koSize : knockoutSize(swiss.active.size));
    state.ko = {
      size,
      generated: !!ko,
      singleRace: !!ko?.snap?.singleRace,
      seeds: ko?.snap.seeds ?? null,
      blocker: this.koBlocker(),
      matches: (ko?.matches ?? []).map((m) => ({
        key: m.key, round: m.round, index: m.index, teamA: m.teamA, teamB: m.teamB, seedA: m.seedA, seedB: m.seedB,
        winnerId: m.winnerId, loserId: m.loserId,
        outcome: { decided: m.outcome.decided, reason: m.outcome.reason, raceWins: m.outcome.raceWins, totals: m.outcome.totals, progress: m.outcome.progress },
        races: m.races.map((r) => ({ heatId: r.heatId, raceNo: r.raceNo, complete: r.complete })),
      })),
    };
    const baseStandings = gStand ? gStand.overall.map((r, i) => ({ ...r, position: i + 1 })) : standings;
    state.classification = finalClassification({ standings: baseStandings, matches: ko?.matches ?? [], size: ko ? size : 0 });
    state.awards = computeAwards({ runs: this.allCountedRuns(), qualiRanking: published?.ranking ?? null, standings, settings });

    if (operator) {
      state.operatorInfo = { defaultPin: this.meta('pin_is_default') === '1', lanUrls: this.lanUrls ?? [] };
      state.audit = this.audit(300);
    }
    return state;
  }
}

// ------------------------------------------------------------ row mapping
function rowToTeam(r) {
  return {
    id: r.id, number: r.number, name: r.name, code: r.code, color: r.color,
    members: JSON.parse(r.members || '[]'), robot: r.robot, university: r.university, notes: r.notes,
    checkedIn: !!r.checked_in, checked_in: r.checked_in, withdrawn: !!r.withdrawn, withdrawnAt: r.withdrawn_at,
    version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
function rowToHeat(r) {
  return {
    id: r.id, stage: r.stage, round: r.round, seq: r.seq, orderKey: r.order_key,
    white: r.white_team_id, black: r.black_team_id, kind: r.kind, rerunOfRunId: r.rerun_of_run_id,
    status: r.status, version: r.version, createdAt: r.created_at, completedAt: r.completed_at,
  };
}
function rowToRun(r) {
  return {
    id: r.id, heatId: r.heat_id, teamId: r.team_id, half: r.half, status: r.status, rawMs: r.raw_ms,
    wallTouches: r.wall_touches, inBox: !!r.in_box, progress: r.progress, restartUsed: !!r.restart_used,
    hindered: !!r.hindered, note: r.note, version: r.version, updatedAt: r.updated_at, updatedBy: r.updated_by,
  };
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const STAGE_NAME = { quali: 'Qualifying', group: 'Group', swiss: 'Swiss round', ko: 'Knockout' };
const KO_NAME = { R16: 'Round of 16', QF: 'Quarter-final', SF: 'Semi-final', '3P': '3rd-place match', F: 'Final' };
const heatLabel = (h) => {
  const extra = h.kind === 'rerun' ? ' (rerun)' : h.kind === 'bye' ? ' (bye)' : '';
  if (h.stage === 'ko') return `${KO_NAME[h.round] ?? h.round}${['R16', 'QF', 'SF'].includes(h.round) ? ' ' + h.seq : ''}${extra}`;
  return `${STAGE_NAME[h.stage] ?? h.stage} ${h.round} heat ${h.seq}${extra}`;
};
/** Day 1 = inspection, practice, qualifying. Day 2 = Swiss rounds and knockout. */
const dayOf = (stage) => (stage === 'quali' ? 1 : 2);
function describeRun(run, settings) {
  if (run.status !== 'finished') return run.status.toUpperCase() + (run.status === 'dnf' ? ` (${run.progress} bars)` : '');
  const pen = runPenaltyMs(run, settings);
  return formatTime(run.rawMs) + (pen ? ` +${pen / 1000}s` : '') + (run.hindered ? ' hindered' : '');
}

// ------------------------------------------------------------ PIN hashing
function hashPin(pin) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`;
}
function verifyPin(pin, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const test = scryptSync(pin, salt, 32);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === test.length && timingSafeEqual(ref, test);
}
