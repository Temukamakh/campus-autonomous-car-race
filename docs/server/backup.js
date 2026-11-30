// Backups: the whole championship as one JSON file. Restoring it on another laptop gives back exactly the same event.
import fs from '../web/node/fs.js';
import path from '../web/node/path.js';
import { transaction, nowIso, SCHEMA_VERSION } from './db.js';

export const BACKUP_FORMAT = 'campus-autonomous-car-race/backup';
export const BACKUP_VERSION = 1;
// Parent tables first (insert order); children are deleted first.
const TABLES = ['meta', 'settings', 'teams', 'inspections', 'heats', 'runs', 'incidents', 'snapshots', 'audit_log'];
const KEEP = globalThis.ACC_KEEP_BACKUPS ?? 300; // automatic backups kept (fewer in the browser version)

export function exportData(db, label = 'manual') {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    schema: SCHEMA_VERSION,
    label,
    createdAt: nowIso(),
    tables: Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }))])),
  };
}

/** Replace every table with the backup's rows, in one transaction. Throws on an invalid file (nothing is changed). */
export function importData(db, data) {
  if (!data || data.format !== BACKUP_FORMAT) throw new Error('This is not a backup file from this app.');
  if (data.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of the app.');
  for (const t of TABLES) if (!Array.isArray(data.tables?.[t])) throw new Error(`The backup is incomplete (no ${t}).`);
  transaction(db, () => {
    for (const t of [...TABLES].reverse()) db.exec(`DELETE FROM ${t}`);
    db.exec('DELETE FROM sessions'); // everyone signs in again, with the restored PIN
    for (const t of TABLES) {
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      for (const row of data.tables[t]) {
        const keys = Object.keys(row).filter((k) => cols.includes(k));
        if (!keys.length) continue;
        db.prepare(`INSERT INTO ${t} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
      }
    }
  });
  return { teams: data.tables.teams.length, heats: data.tables.heats.length, runs: data.tables.runs.length, createdAt: data.createdAt };
}

const safe = (s) => String(s).replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 60);
const stamp = () => nowIso().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');

/** Write a backup file into dir. Returns its file name. */
export function writeBackup(db, dir, label) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `${stamp()}-${safe(label)}.json`;
  const tmp = path.join(dir, `.${name}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(exportData(db, label)));
  fs.renameSync(tmp, path.join(dir, name)); // never leave a half-written backup
  prune(dir);
  return name;
}

export function listBackups(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('.'))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, size: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export function readBackup(dir, name) {
  if (!/^[\w.-]+\.json$/.test(name)) throw new Error('Invalid backup name');
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
}

function prune(dir) {
  const files = listBackups(dir);
  for (const f of files.slice(KEEP)) fs.rmSync(path.join(dir, f.name), { force: true });
}
