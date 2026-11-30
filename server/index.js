// Start the championship server. Usage: node server/index.js [--port 8080] [--data ./data]
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { Store } from './store.js';
import { createApp } from './http.js';
import { writeBackup } from './backup.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : process.env[name.toUpperCase()] ?? fallback;
};

const port = Number(arg('port', 8080));
const dataDir = path.resolve(root, arg('data', 'data'));
const db = openDb(path.join(dataDir, 'championship.db'));
const backupDir = path.join(dataDir, 'backups');
const store = new Store(db, { backupDir });
if (args.includes('--reset-pin')) {
  store.resetPin();
  console.log('\n  The operator PIN is now 1234. Start the app with START.bat and change it in Settings.\n');
  process.exit(0);
}
// A backup every time the server starts, so a crash never costs more than the work since the last start/round.
if (store.teamRows().length) {
  try { writeBackup(db, backupDir, 'startup'); } catch (e) { console.error('Startup backup failed:', e.message); }
}
const server = createApp({ store, publicDir: path.join(root, 'public') });

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${port} is already in use. Is the app already running in another window?\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(port, '0.0.0.0', () => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  store.lanUrls = lan.map((ip) => `http://${ip}:${port}`); // for team-page QR codes
  const line = '='.repeat(64);
  console.log(`\n${line}\n  CAMPUS AUTONOMOUS CAR RACE is running\n${line}`);
  console.log(`  On this laptop:   http://localhost:${port}/control`);
  for (const ip of lan) {
    console.log(`  Big screen:       http://${ip}:${port}/screen`);
    console.log(`  Other laptops:    http://${ip}:${port}/control`);
  }
  if (!lan.length) console.log('  (No Wi-Fi network found: other devices cannot connect yet.)');
  console.log(`  Data is saved in: ${dataDir}`);
  console.log(`  Backups:          ${backupDir}`);
  if (store.meta('pin_is_default') === '1') console.log('\n  Operator PIN is still the default 1234 - change it in Settings.');
  console.log(`\n  Keep this window open. Close it (or press Ctrl+C) to stop.\n${line}\n`);
});

const shutdown = () => {
  server.close();
  try { db.close(); } catch {}
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
