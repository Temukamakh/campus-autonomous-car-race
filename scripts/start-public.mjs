// Launches the race server with editing locked to this laptop (localhost:8080)
// and a verified, fast public read-only HTTPS tunnel (forwarding 127.0.0.1:8081).
// Uses Serveo (fast European edge, handles concurrent browser assets & SSE cleanly) first,
// with automatic fallback to Cloudflare Quick Tunnel if needed.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const adminPort = Number(arg('port', 8080));
const publicPort = Number(arg('public-port', 8081));
const dataDir = arg('data', 'data');
const provider = arg('provider', 'auto'); // 'auto' | 'serveo' | 'cloudflare'
const subdomain = arg('subdomain', ''); // optional Serveo subdomain (requires an SSH key)
const noOpen = args.includes('--no-open');

function findCloudflared() {
  const candidates = [
    path.join(root, 'tools', 'cloudflared.exe'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
  ];
  for (const p of candidates) if (p && fs.existsSync(p)) return p;
  const probe = spawnSync('cloudflared', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' });
  return probe.status === 0 ? 'cloudflared' : null;
}

function hasSsh() {
  const probe = spawnSync('ssh', ['-V'], { stdio: 'ignore' });
  return probe.status === 0;
}

const serverProc = spawn(process.execPath, [
  path.join(root, 'server', 'index.js'),
  '--host', '127.0.0.1',
  '--port', String(adminPort),
  '--public-port', String(publicPort),
  '--data', dataDir,
], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

serverProc.stdout.on('data', (d) => process.stdout.write(d));
serverProc.stderr.on('data', (d) => process.stderr.write(d));

let tunnelProc = null;
let exiting = false;

function cleanup(code = 0) {
  if (exiting) return;
  exiting = true;
  try { tunnelProc?.kill(); } catch {}
  try { serverProc?.kill(); } catch {}
  process.exit(code);
}
process.on('SIGINT', () => cleanup(0));
process.on('SIGTERM', () => cleanup(0));

serverProc.on('exit', (code) => {
  if (!exiting) {
    console.error(`\n  Race server stopped (code ${code ?? 0}).`);
    cleanup(code ?? 1);
  }
});

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** Check DNS via DoH (without poisoning Windows DNS cache) and verify /api/state responds. */
async function verifyPublicUrl(url, { waitBeforeDnsMs = 0, dnsAttempts = 1 } = {}) {
  const host = new URL(url).hostname;
  if (waitBeforeDnsMs > 0) await new Promise((r) => setTimeout(r, waitBeforeDnsMs));
  let resolved = false;
  for (let i = 0; i < dnsAttempts; i++) {
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`, {
        headers: { Accept: 'application/dns-json' },
      });
      const j = await r.json();
      if (j.Status === 0 && j.Answer?.length) { resolved = true; break; }
    } catch {}
    if (i + 1 < dnsAttempts) await new Promise((r) => setTimeout(r, 2500));
  }
  if (!resolved) return false;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${url}/api/state`, { signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        const st = await r.json();
        if (st.readOnly) return true;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

function announce(url, note = '') {
  const bar = '='.repeat(68);
  console.log(`\n${bar}`);
  console.log('  PUBLIC SITE IS LIVE (share this link on Discord - READ ONLY):');
  console.log(`\n    ${url}\n`);
  console.log(`  Teams page:         ${url}/teams`);
  if (note) console.log(`\n  Note: ${note}`);
  console.log('');
  console.log('  YOUR RACE CONTROL (only reachable on this laptop):');
  console.log(`    http://localhost:${adminPort}/control`);
  console.log('');
  console.log('  Keep this window open for the whole event.');
  console.log(`${bar}\n`);
}

async function tryServeo() {
  if (!hasSsh()) return null;
  console.log('  Starting public HTTPS tunnel (Serveo)...');
  const forward = subdomain ? `${subdomain}:80:127.0.0.1:${publicPort}` : `80:127.0.0.1:${publicPort}`;
  const p = spawn('ssh', [
    '-T',
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-R', forward,
    'serveo.net',
  ], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

  let url = null;
  const onData = (d) => {
    const s = d.toString('utf8');
    if (!url) {
      const m = /https:\/\/[a-z0-9.-]+\.serveo(?:usercontent)?\.(?:net|com)/i.exec(s);
      if (m) url = m[0];
    }
  };
  p.stdout.on('data', onData);
  p.stderr.on('data', onData);

  const deadline = Date.now() + 12000;
  while (!url && Date.now() < deadline && p.exitCode === null) {
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!url || p.exitCode !== null) {
    try { p.kill(); } catch {}
    return null;
  }
  const ok = await verifyPublicUrl(url, { waitBeforeDnsMs: 500, dnsAttempts: 3 });
  if (!ok) {
    try { p.kill(); } catch {}
    return null;
  }
  return { proc: p, url, note: '' };
}

async function tryCloudflare() {
  const bin = findCloudflared();
  if (!bin) return null;
  console.log('  Starting Cloudflare Tunnel (verifying public link)...');
  const p = spawn(bin, [
    'tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${publicPort}`,
  ], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

  let url = null;
  let registered = false;
  const onData = (d) => {
    const s = d.toString('utf8');
    if (!url) {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(s);
      if (m) url = m[0];
    }
    if (/Registered tunnel connection/i.test(s)) registered = true;
  };
  p.stdout.on('data', onData);
  p.stderr.on('data', onData);

  const deadline = Date.now() + 18000;
  while ((!url || !registered) && Date.now() < deadline && p.exitCode === null) {
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!url || !registered || p.exitCode !== null) {
    try { p.kill(); } catch {}
    return null;
  }
  const ok = await verifyPublicUrl(url, { waitBeforeDnsMs: 10000, dnsAttempts: 2 });
  if (!ok) {
    console.log('  Cloudflare quick-tunnel DNS did not propagate right now.');
    try { p.kill(); } catch {}
    return null;
  }
  return { proc: p, url, note: '' };
}

const ready = await waitForServer(`http://127.0.0.1:${publicPort}/api/state`);
if (!ready) {
  console.error('\n  Server did not start in time.\n');
  cleanup(1);
}

if (!noOpen && process.platform === 'win32') {
  spawn('cmd', ['/c', 'start', '', `http://localhost:${adminPort}/control`], { detached: true, stdio: 'ignore' }).unref();
}

let active = null;
if (provider === 'cloudflare') {
  active = await tryCloudflare();
} else if (provider === 'serveo') {
  active = await tryServeo();
} else {
  active = (await tryServeo()) ?? (await tryCloudflare());
}

if (!active) {
  console.error('\n  Could not establish a public tunnel right now.');
  console.error(`  Your local Race Control is still running at http://localhost:${adminPort}/control.\n`);
} else {
  tunnelProc = active.proc;
  announce(active.url, active.note);
  tunnelProc.on('exit', (code) => {
    if (!exiting) {
      console.error(`\n  Public tunnel stopped (code ${code ?? 0}).`);
      console.error(`  Your local Race Control at http://localhost:${adminPort}/control is still running.`);
      console.error('  Restart START-PUBLIC.bat to get a fresh public link.\n');
    }
  });
}
