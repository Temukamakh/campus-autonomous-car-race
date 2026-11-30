// Browser stand-in for node:fs: a small in-memory folder for backup files. web/runtime.js saves it in IndexedDB.
import { Buffer } from './buffer.js';

const files = new Map(); // path -> { text, size, at }
const changed = new Set(); // paths written or deleted since the last save

/** Used by web/runtime.js to load and save the files. */
export const vfs = {
  has: (p) => files.has(p),
  paths: () => [...files.keys()],
  get: (p) => files.get(p),
  load(p, file) { files.set(p, file); },
  forget(p) { files.delete(p); },
  pending: () => [...changed].map((p) => [p, files.get(p) ?? null]),
  saved() { changed.clear(); },
};

const get = (p) => {
  const f = files.get(p);
  if (!f) throw new Error(`File not found: ${p}`);
  return f;
};

export default {
  mkdirSync() {},
  existsSync: (p) => files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)),
  readdirSync: (dir) => [...files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1)),
  statSync(p) {
    const f = get(p);
    return { size: f.size, mtime: new Date(f.at), isFile: () => true };
  },
  readFileSync: (p) => get(p).text,
  writeFileSync(p, text) {
    files.set(p, { text, size: Buffer.from(text).length, at: Date.now() });
    changed.add(p);
  },
  renameSync(from, to) {
    files.set(to, get(from));
    files.delete(from);
    changed.add(to);
    changed.add(from);
  },
  rmSync(p) {
    files.delete(p);
    changed.add(p);
  },
  createReadStream: (p) => ({ pipe: (res) => res.end(get(p).text) }),
};
