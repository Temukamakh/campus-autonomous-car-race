// Browser stand-in for node:sqlite, on top of sql.js (SQLite compiled for browsers).
// Statements are prepared for each call and freed straight away, so the database can be saved or reloaded at any time.
let SQL = null;
let startBytes = null;

/** Called once by web/runtime.js before the server code opens the database. */
export function useSqlJs(sqlJs, bytes) {
  SQL = sqlJs;
  startBytes = bytes;
}

export class DatabaseSync {
  constructor() {
    this.load(startBytes);
  }

  /** Replace the whole database, e.g. after another tab changed it. */
  load(bytes) {
    this.raw?.close();
    this.raw = bytes ? new SQL.Database(bytes) : new SQL.Database();
    this.raw.exec('PRAGMA foreign_keys = ON');
  }

  /** The database as a file. sql.js reopens the connection to do this, which resets its settings. */
  bytes() {
    const out = this.raw.export();
    this.raw.exec('PRAGMA foreign_keys = ON');
    return out;
  }

  value(sql) {
    return this.raw.exec(sql)[0].values[0][0];
  }

  exec(sql) {
    this.raw.exec(sql);
  }

  prepare(sql) {
    const use = (params, fn) => {
      const st = this.raw.prepare(sql);
      try {
        if (params.length) st.bind(params);
        return fn(st);
      } finally {
        st.free();
      }
    };
    return {
      get: (...params) => use(params, (st) => (st.step() ? st.getAsObject() : undefined)),
      all: (...params) => use(params, (st) => {
        const rows = [];
        while (st.step()) rows.push(st.getAsObject());
        return rows;
      }),
      run: (...params) => {
        use(params, (st) => st.step());
        return { changes: this.raw.getRowsModified(), lastInsertRowid: this.value('SELECT last_insert_rowid()') };
      },
    };
  }
}
