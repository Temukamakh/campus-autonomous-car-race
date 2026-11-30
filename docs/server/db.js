// SQLite storage using Node's built-in driver (no native modules to install).
// Only raw facts are stored; every ranking is calculated from them.
import { DatabaseSync } from '../web/node/sqlite.js';
import fs from '../web/node/fs.js';
import path from '../web/node/path.js';

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  members TEXT NOT NULL DEFAULT '[]',
  robot TEXT NOT NULL DEFAULT '',
  university TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  checked_in INTEGER NOT NULL DEFAULT 0,
  withdrawn INTEGER NOT NULL DEFAULT 0,
  withdrawn_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inspections (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  result TEXT CHECK (result IN ('pass','fail')),
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT,
  updated_by TEXT,
  PRIMARY KEY (team_id, item)
);

-- One heat = one start of the gate, up to two cars (one per half).
CREATE TABLE IF NOT EXISTS heats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stage TEXT NOT NULL,                 -- 'quali' (later: 'swiss', 'ko')
  round TEXT NOT NULL,                 -- 'A','B','C','LC'
  seq INTEGER NOT NULL,                -- order within the round as generated
  order_key REAL NOT NULL,             -- position in the running queue
  white_team_id INTEGER REFERENCES teams(id),
  black_team_id INTEGER REFERENCES teams(id),
  kind TEXT NOT NULL DEFAULT 'normal', -- 'normal','rerun'
  rerun_of_run_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','cancelled')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS heats_queue ON heats(status, order_key);

-- One run = one car in one heat. Raw data only.
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  heat_id INTEGER NOT NULL REFERENCES heats(id),
  team_id INTEGER NOT NULL REFERENCES teams(id),
  half TEXT NOT NULL CHECK (half IN ('white','black')),
  status TEXT NOT NULL CHECK (status IN ('finished','dnf','crossed','dns')),
  raw_ms INTEGER,
  wall_touches INTEGER NOT NULL DEFAULT 0,
  in_box INTEGER NOT NULL DEFAULT 0,
  progress INTEGER NOT NULL DEFAULT 0,
  restart_used INTEGER NOT NULL DEFAULT 0,
  hindered INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  UNIQUE (heat_id, half)
);

-- Things that happen to a team outside a run result, e.g. a repair timeout (once per day per team).
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  kind TEXT NOT NULL,
  day INTEGER NOT NULL,
  heat_id INTEGER REFERENCES heats(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  operator TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  before TEXT,
  after TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  operator TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const v = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
  if (!v) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));
  return db;
}

/** Run fn inside one write transaction. SQLite serialises writers, so two operators cannot interleave. */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const nowIso = () => new Date().toISOString();
