// HTTP layer: static files, JSON API, live updates (server-sent events) and PIN sessions.
import http from '../web/node/http.js';
import fs from '../web/node/fs.js';
import path from '../web/node/path.js';
import { HttpError } from './store.js';
import { CSV_TEMPLATE } from './domain/teams.js';
import { exportData } from './backup.js';
import { resultsCsv } from './export.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
const PAGES = { '/': 'index.html', '/control': 'control.html', '/screen': 'screen.html', '/print': 'print.html', '/teams': 'teams.html', '/qualifying': 'qualifying.html', '/groups': 'groups.html', '/bracket': 'bracket.html' };
const stampName = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

export function createApp({ store, publicDir, readOnly = false }) {
  const clients = new Set();
  const failures = new Map(); // ip -> [timestamps] for login rate limiting

  const unsubscribe = store.subscribe({
    onChange: (rev) => {
      const msg = `event: change\ndata: ${JSON.stringify({ rev })}\n\n`;
      for (const res of clients) res.write(msg);
    },
    // Live-only cues for the big screen (start lights, lower-third banners)
    onCue: (cue) => {
      const msg = `event: cue\ndata: ${JSON.stringify(cue)}\n\n`;
      for (const res of clients) res.write(msg);
    },
  });
  const heartbeat = setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15000);
  heartbeat.unref?.(); // browsers (docs/) have no unref

  const routes = [];
  const route = (method, pattern, handler, { auth = false } = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, auth });
  };

  // ---------------------------------------------------------------- public
  route('GET', '/api/state', () => (readOnly ? { ...store.state(), readOnly: true } : store.state()));
  route('GET', '/api/events', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\nevent: change\ndata: ${JSON.stringify({ rev: store.rev })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return SKIP;
  });
  if (!readOnly) {
  route('POST', '/api/login', (req, res, { body, ip }) => {
    const now = Date.now();
    const recent = (failures.get(ip) ?? []).filter((t) => now - t < 60000);
    if (recent.length >= 5) throw new HttpError(429, 'too_many', 'Too many wrong PINs. Wait a minute.');
    try {
      return store.login(body.pin, body.name);
    } catch (e) {
      if (e.code === 'bad_pin') failures.set(ip, [...recent, now]);
      throw e;
    }
  });
  route('GET', '/api/teams/template.csv', (req, res) => {
    res.writeHead(200, { 'Content-Type': MIME['.csv'], 'Content-Disposition': 'attachment; filename="teams-template.csv"' });
    res.end(CSV_TEMPLATE);
    return SKIP;
  });

  // ---------------------------------------------------------------- operator (PIN)
  const A = { auth: true };
  route('POST', '/api/logout', (req, res, { token }) => { store.logout(token); return { ok: true }; }, A);
  route('GET', '/api/control/state', () => store.state({ operator: true }), A);
  route('PUT', '/api/settings', (req, res, { body, op }) => store.updateSettings(op, body), A);
  route('POST', '/api/pin', (req, res, { body, op, token }) => { store.changePin(op, body.oldPin, body.newPin, token); return { ok: true }; }, A);

  route('POST', '/api/teams', (req, res, { body, op }) => store.createTeam(op, body), A);
  route('POST', '/api/teams/import', (req, res, { body, op }) => store.importTeams(op, body.csv, !!body.dryRun), A);
  route('PUT', '/api/teams/:id', (req, res, { body, op, params }) => store.updateTeam(op, params.id, body), A);
  route('DELETE', '/api/teams/:id', (req, res, { op, params }) => { store.deleteTeam(op, params.id); return { ok: true }; }, A);
  route('POST', '/api/teams/:id/checkin', (req, res, { body, op, params }) => { store.setCheckIn(op, params.id, !!body.checkedIn); return { ok: true }; }, A);
  route('POST', '/api/teams/:id/withdraw', (req, res, { body, op, params }) => store.setWithdrawn(op, params.id, !!body.withdrawn), A);
  route('PUT', '/api/teams/:id/inspection/:item', (req, res, { body, op, params }) => { store.setInspection(op, params.id, params.item, body.result ?? null, body.note); return { ok: true }; }, A);

  route('POST', '/api/quali/rounds/:round/preview', (req, res, { params }) => store.previewQualiRound(params.round), A);
  route('POST', '/api/quali/rounds/:round', (req, res, { body, op, params }) => store.confirmQualiRound(op, params.round, body.heats), A);
  route('DELETE', '/api/quali/rounds/:round', (req, res, { op, params }) => { store.discardQualiRound(op, params.round); return { ok: true }; }, A);
  route('POST', '/api/quali/rounds/:round/add-team', (req, res, { body, op, params }) => { store.addTeamToQualiRound(op, params.round, body.teamId); return { ok: true }; }, A);
  route('POST', '/api/quali/publish', (req, res, { body, op }) => { store.publishQualifying(op, !!body.force); return { ok: true }; }, A);

  route('POST', '/api/swiss/preview', () => store.previewSwissRound(), A);
  route('POST', '/api/swiss/rounds/:round', (req, res, { body, op, params }) => store.confirmSwissRound(op, params.round, body.heats), A);
  route('DELETE', '/api/swiss/rounds/:round', (req, res, { op, params }) => { store.discardSwissRound(op, params.round); return { ok: true }; }, A);

  route('POST', '/api/groups/preview', (req, res, { body }) => store.previewGroups(body.groupCount), A);
  route('POST', '/api/groups', (req, res, { body, op }) => store.confirmGroups(op, body.groups), A);
  route('DELETE', '/api/groups', (req, res, { op }) => { store.discardGroups(op); return { ok: true }; }, A);
  // Exports and backups (operator only; downloaded by the page with its PIN session)
  route('GET', '/api/export/results.csv', (req, res) => {
    res.writeHead(200, { 'Content-Type': MIME['.csv'], 'Content-Disposition': `attachment; filename="results-${stampName()}.csv"`, 'Cache-Control': 'no-store' });
    res.end(resultsCsv(store));
    return SKIP;
  }, A);
  route('GET', '/api/backup', (req, res) => {
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Content-Disposition': `attachment; filename="backup-${stampName()}.json"`, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(exportData(store.db, 'download')));
    return SKIP;
  }, A);
  route('GET', '/api/backups', () => ({ backups: store.backups(), dir: store.backupDir }), A);
  route('GET', '/api/backups/:name', (req, res, { params }) => {
    const data = store.backups().find((b) => b.name === params.name);
    if (!data) throw new HttpError(404, 'not_found', 'Backup not found');
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Content-Disposition': `attachment; filename="${params.name}"` });
    fs.createReadStream(path.join(store.backupDir, params.name)).pipe(res);
    return SKIP;
  }, A);
  route('POST', '/api/backups', (req, res, { op }) => store.backupNow(op), A);
  route('POST', '/api/restore', (req, res, { body, op }) => {
    if (body.confirm !== 'RESTORE') throw new HttpError(400, 'confirm', 'Type RESTORE to confirm.');
    return body.name ? store.restoreFile(op, body.name) : store.restore(op, body.data);
  }, A);

  route('PUT', '/api/screen', (req, res, { body, op }) => { store.setScreenView(op, body.view); return { ok: true }; }, A);
  route('POST', '/api/screen/cue', (req, res, { body }) => {
    if (body.type === 'lights') store.cue({ type: 'lights' });
    else if (body.type === 'banner' && ['fastest', 'penalty', 'crossed', 'text'].includes(body.banner)) {
      store.cue({ type: 'banner', banner: body.banner, teamId: body.teamId ?? null, text: String(body.text ?? '').slice(0, 80), totalMs: body.totalMs ?? null, penaltyMs: body.penaltyMs ?? null, half: body.half ?? null });
    } else if (body.type === 'clear') store.cue({ type: 'clear' });
    else throw new HttpError(400, 'invalid', 'Unknown cue');
    return { ok: true };
  }, A);
  route('POST', '/api/ko/preview', () => store.previewKnockout(), A);
  route('POST', '/api/ko', (req, res, { body, op }) => store.confirmKnockout(op, body.seeds), A);
  route('DELETE', '/api/ko', (req, res, { op }) => { store.discardKnockout(op); return { ok: true }; }, A);
  route('POST', '/api/heats/:id/swap', (req, res, { body, op, params }) => store.swapHalves(op, params.id, body.version), A);
  route('POST', '/api/heats/:id/timeout', (req, res, { body, op, params }) => store.repairTimeout(op, params.id, body.teamId, body.version), A);

  route('POST', '/api/heats/:id/result', (req, res, { body, op, params }) => store.saveHeatResult(op, params.id, body), A);
  route('POST', '/api/heats/:id/cancel', (req, res, { body, op, params }) => store.cancelHeat(op, params.id, body.version), A);
  }

  // ---------------------------------------------------------------- server
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ip = req.socket.remoteAddress ?? '';
    try {
      if (url.pathname.startsWith('/api/')) {
        if (readOnly && req.method !== 'GET') { req.resume?.(); throw new HttpError(403, 'read_only', 'This site is read-only'); }
        const match = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
        if (!match) { req.resume?.(); throw new HttpError(readOnly ? 403 : 404, readOnly ? 'read_only' : 'not_found', readOnly ? 'This site is read-only' : 'No such API'); }
        const m = match.re.exec(url.pathname);
        const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
        let op = null;
        if (match.auth) {
          const session = store.session(token);
          if (!session) throw new HttpError(401, 'signed_out', 'Please sign in with the operator PIN');
          op = session.operator;
        }
        const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readJson(req) : {};
        const result = await match.handler(req, res, { body, params, op, token, ip, query: url.searchParams });
        if (result === SKIP) return;
        sendJson(res, 200, result ?? { ok: true }, readOnly);
        return;
      }
      if (readOnly) {
        if (url.pathname === '/control' || url.pathname === '/control.html') {
          res.writeHead(302, { Location: '/', Connection: 'close' });
          res.end();
          return;
        }
        if (url.pathname === '/print' || url.pathname === '/print.html' || url.pathname.startsWith('/js/control/') || url.pathname.startsWith('/js/print/')) {
          res.writeHead(404, { 'Content-Type': MIME['.txt'], Connection: 'close' });
          res.end('Not found');
          return;
        }
      }
      serveStatic(publicDir, url.pathname, res, readOnly);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: { code: err.code, message: err.message, details: err.details } }, readOnly);
      } else {
        console.error(err);
        sendJson(res, 500, { error: { code: 'server', message: 'Unexpected server error: ' + err.message } }, readOnly);
      }
    }
  });
  if (readOnly) server.keepAliveTimeout = 1000;
  server.on('close', () => { clearInterval(heartbeat); unsubscribe(); });
  return server;
}

const SKIP = Symbol('skip');

function sendJson(res, status, data, close = false) {
  const body = JSON.stringify(data);
  const headers = { 'Content-Type': MIME['.json'], 'Content-Length': Buffer.from(body).length, 'Cache-Control': 'no-store' };
  if (close) headers.Connection = 'close';
  res.writeHead(status, headers);
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 60 * 1024 * 1024) { reject(new HttpError(413, 'too_large', 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'bad_json', 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(publicDir, pathname, res, close = false) {
  let rel = PAGES[pathname] ?? decodeURIComponent(pathname).replace(/^\/+/, '');
  if (/^team\/\d+$/.test(rel)) rel = 'team.html';
  const file = path.normalize(path.join(publicDir, rel));
  if (!file.startsWith(path.normalize(publicDir))) throw new HttpError(403, 'forbidden', 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      const h = { 'Content-Type': MIME['.txt'] };
      if (close) h.Connection = 'close';
      res.writeHead(404, h);
      res.end('Not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const cache = ['.woff2', '.png', '.jpg', '.jpeg', '.svg', '.ico'].includes(ext)
      ? 'public, max-age=86400'
      : 'no-cache';
    const headers = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
    };
    if (close) headers.Connection = 'close';
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
}
