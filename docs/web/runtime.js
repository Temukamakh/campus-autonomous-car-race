// The browser version: runs the same server code as the laptop version, inside the page, with no server anywhere.
//
// - Requests to /api/... are answered by server/http.js in this tab instead of going over the network.
// - The championship is kept in this browser's storage (IndexedDB). Nothing is sent to anyone.
// - A new copy starts with the registered teams (web/teams.json, which has no students' names in it).
// - Several tabs can be open (Race Control + big screen). A lock makes them take turns, each one loads the newest
//   data before it answers, and live updates travel between the tabs over a BroadcastChannel.
import { Buffer } from './node/buffer.js';
import { vfs } from './node/fs.js';
import { dispatch, openStream } from './node/http.js';
import { useSqlJs } from './node/sqlite.js';

globalThis.Buffer = Buffer;

const NAME = 'campus-autonomous-car-race';
const BACKUP_DIR = 'backups';
const channel = new BroadcastChannel(NAME);
const realFetch = globalThis.fetch.bind(globalThis);
const streams = new Set();

let idb;
let db;
let store;
let server;
let stamp = null; // identifies the saved version this tab has loaded
let teamsAdded = false; // the registered teams are offered to each copy only once
let outbox = []; // live updates waiting for the data to be saved

// ---------------------------------------------------------------- storage
const asPromise = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function openStorage() {
  const request = indexedDB.open(NAME, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('main');
    request.result.createObjectStore('files');
  };
  return asPromise(request);
}

const read = (name, key) => asPromise(idb.transaction(name).objectStore(name).get(key));

/** Save the database and any new backup files in one step: either all of it is stored, or none of it. */
function save() {
  const next = crypto.randomUUID();
  const record = { bytes: db.bytes(), rev: store.rev };
  const tx = idb.transaction(['main', 'files'], 'readwrite', { durability: 'strict' });
  tx.objectStore('main').put(record, 'db');
  tx.objectStore('main').put(next, 'stamp');
  if (teamsAdded) tx.objectStore('main').put(true, 'teamsAdded');
  for (const [path, file] of vfs.pending()) {
    if (file) tx.objectStore('files').put(file, path);
    else tx.objectStore('files').delete(path);
  }
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => { stamp = next; vfs.saved(); resolve(); };
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('storage error'));
  });
}

/** Backup files never change once written, so only the ones this tab does not have yet are read. */
async function loadFiles() {
  const stored = new Set(await asPromise(idb.transaction('files').objectStore('files').getAllKeys()));
  for (const path of vfs.paths()) if (!stored.has(path)) vfs.forget(path);
  for (const path of stored) if (!vfs.has(path)) vfs.load(path, await read('files', path));
}

/** Load the newest data if another tab has saved something since. */
async function loadLatest() {
  const latest = await read('main', 'stamp');
  if (latest === stamp) return;
  const record = await read('main', 'db');
  if (!record) { location.reload(); throw new Error('The saved data was cleared. Reload the page.'); }
  await loadFiles();
  db.load(record.bytes);
  store.rev = record.rev;
  store.progress = store.progressItems();
  stamp = latest;
}

/** Something could not be saved: forget it, so the next request starts again from what really is stored. */
function forgetUnsaved() {
  for (const [path] of vfs.pending()) vfs.forget(path);
  vfs.saved();
  outbox = [];
  stamp = null;
}

const locked = (fn) => navigator.locks.request(NAME, fn);

// ---------------------------------------------------------------- start
function loadSqlJs() {
  const base = new URL('./vendor/sql.js/', import.meta.url);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('sql-wasm-browser.js', base);
    script.onload = () => globalThis.initSqlJs({ locateFile: (f) => new URL(f, base).href }).then(resolve, reject);
    script.onerror = () => reject(new Error('could not load the database code'));
    document.head.append(script);
  });
}

const loadTeams = () => realFetch(new URL('./teams.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** Put the registered teams into a copy that is still empty. Never touches a copy that has its own teams or heats. */
function addTeams(teams) {
  const used = db.value('SELECT (SELECT count(*) FROM teams) + (SELECT count(*) FROM heats)');
  if (!used) for (const team of teams) store.createTeam('Registered teams', team);
  teamsAdded = true;
}

async function start() {
  const [SQL, teams] = await Promise.all([loadSqlJs(), loadTeams()]);
  idb = await openStorage();
  const [{ openDb }, { Store }, { createApp }] = await Promise.all([
    import('../server/db.js'), import('../server/store.js'), import('../server/http.js'),
  ]);
  await locked(async () => {
    const record = await read('main', 'db');
    stamp = (await read('main', 'stamp')) ?? null;
    await loadFiles();
    useSqlJs(SQL, record?.bytes ?? null);
    db = openDb(':memory:');
    store = new Store(db, { backupDir: BACKUP_DIR });
    store.rev = record?.rev ?? 0;
    server = createApp({ store, publicDir: '' });
    await openStream(server, (message) => { if (message.includes('event: ')) outbox.push(message); });
    const offer = teams && !(await read('main', 'teamsAdded')); // if the list could not be loaded, try again next time
    if (offer) addTeams(teams);
    outbox = [];
    if (!record || offer) await save();
  });
}

const ready = start();
ready.catch((err) => console.error('The browser version could not start:', err));

// ---------------------------------------------------------------- requests
const failure = (err) => new Response(JSON.stringify({
  error: { code: 'browser', message: `This browser could not open or save the championship (${err.message}). Nothing was changed. Try a normal (not private) window, or free up some space.` },
}), { status: 500, headers: { 'Content-Type': 'application/json' } });

async function answer(request) {
  try {
    await ready;
    return await locked(async () => {
      await loadLatest();
      const before = db.value('SELECT total_changes()');
      const { status, headers, body } = await dispatch(server, request);
      if (db.value('SELECT total_changes()') !== before || vfs.pending().length) {
        try { await save(); } catch (err) { forgetUnsaved(); throw err; }
      }
      const messages = outbox;
      outbox = [];
      for (const message of messages) { deliver(message); channel.postMessage(message); }
      return new Response(body, { status, headers });
    });
  } catch (err) {
    return failure(err);
  }
}

globalThis.fetch = (input, init = {}) => {
  if (typeof input !== 'string' || !input.startsWith('/api/')) return realFetch(input, init);
  const headers = Object.fromEntries([...new Headers(init.headers)]); // lower-case names, as in Node
  return answer({ method: init.method ?? 'GET', url: input, headers, body: init.body });
};

// ---------------------------------------------------------------- live updates
function deliver(message) {
  const type = /^event: (.+)$/m.exec(message)?.[1];
  const data = /^data: (.+)$/m.exec(message)?.[1];
  if (type) for (const stream of [...streams]) stream.dispatchEvent(new MessageEvent(type, { data }));
}
channel.onmessage = (e) => deliver(e.data);

/** Same interface as the browser's EventSource, fed by this tab and the other open tabs. */
globalThis.EventSource = class extends EventTarget {
  constructor() {
    super();
    streams.add(this);
    ready.then(() => {
      if (!streams.has(this)) return;
      this.onopen?.();
      this.dispatchEvent(new MessageEvent('change', { data: JSON.stringify({ rev: store.rev }) }));
    }, () => this.onerror?.());
  }

  close() {
    streams.delete(this);
  }
};
