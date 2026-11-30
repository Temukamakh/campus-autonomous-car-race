// Helpers for the end-to-end test of the browser version (docs/): a static site like GitHub Pages,
// and the checks for things only the browser version has to get right.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const FOLDER = '/campus-autonomous-car-race/';
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
};

/** The browser version the way GitHub Pages serves it: plain files in a subfolder, no server code at all. */
export async function startStaticSite(docs) {
  const missing = [];
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(docs, p.startsWith(FOLDER) ? p.slice(FOLDER.length) || 'index.html' : 'outside-the-folder');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      if (p !== '/favicon.ico') missing.push(`${req.method} ${req.url}`);
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}${FOLDER}`;
  return {
    missing,
    url: (p) => base + (p === '/' ? '' : p.replace(/^\/team\/(\d+)$/, 'team.html?team=$1').replace(/^\/(\w+)/, '$1.html')),
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}

// Runs inside the page, signed in as the operator
const CALL = `
  const auth = { authorization: 'Bearer ' + localStorage.getItem('acc.token'), 'content-type': 'application/json' };
  const call = async (method, url, body) => {
    const r = await fetch(url, { method, headers: auth, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const state = async () => (await fetch('/api/state')).json();`;
const SUMMARY = `${CALL} const s = await state(); return JSON.stringify([s.teams.length, s.heats.length, s.classification.rows.map((r) => r.teamId)]);`;
const TEAMS = `${CALL} return (await state()).teams.length;`;

/** Called at the end of the championship: 4 teams, knockout finished. */
export async function checkBrowserVersion({ browser, server, control, screen, shots }) {
  // Home page: the notice, and the two ways in
  const home = await browser.open(server.url('/'), { width: 1280, height: 900 });
  await home.waitFor('document.querySelector("#hero .poster-art") && !document.querySelector("#web-note").hidden');
  await home.screenshot(path.join(shots, 'home.png'));
  assert.deepEqual(await home.eval('return [...document.querySelectorAll("nav a")].map((a) => a.href);'),
    [server.url('/control'), server.url('/screen')]);

  // The event survives leaving and reopening the page
  const before = await control.eval(SUMMARY);
  await control.goto(server.url('/print?what=standings'));
  await control.goto(server.url('/control'));
  await control.waitFor('document.querySelector(".topbar")');
  assert.equal(await control.eval(SUMMARY), before);

  // Two tabs write at the same moment: nothing is lost, and both see everything
  await home.goto(server.url('/print?what=standings')); // a page without its own screens, sharing the same event
  const add = (from) => `${CALL}
    const jobs = Array.from({ length: 6 }, (_, i) => call('POST', '/api/teams', { number: ${from} + i, name: 'Extra ' + (${from} + i) }));
    return (await Promise.all(jobs)).map((r) => r.status);`;
  const [a, b] = await Promise.all([control.eval(add(100)), home.eval(add(200))]);
  assert.deepEqual([...a, ...b], Array(12).fill(200));
  assert.deepEqual([await control.eval(TEAMS), await screen.eval(TEAMS)], [16, 16]);

  // If the browser cannot store a change, the operator is told so, and the change is really not there
  const failed = await control.eval(`${CALL}
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); };
    const r = await call('POST', '/api/teams', { number: 300, name: 'Not saved' });
    IDBObjectStore.prototype.put = put;
    return [r.status, (await state()).teams.length];`);
  assert.deepEqual(failed, [500, 16]);

  // Download a backup, change something, restore it: everything is back, and so is the PIN
  const restored = await control.eval(`${CALL}
    const backup = await (await fetch('/api/backup', { headers: auth })).json();
    await call('POST', '/api/teams', { number: 301, name: 'After the backup' });
    return (await call('POST', '/api/restore', { data: backup, confirm: 'RESTORE' })).status;`);
  // A restore signs every page out, as on the laptop. Leave Race Control first, then sign in with the restored PIN.
  await control.goto(server.url('/print?what=standings'));
  const after = await control.eval(`${CALL}
    const login = await call('POST', '/api/login', { name: 'E2E', pin: '1234' });
    localStorage.setItem('acc.token', login.body.token);
    auth.authorization = 'Bearer ' + login.body.token;
    const saved = (await call('GET', '/api/backups')).body.backups.find((x) => x.name.includes('before-restore'));
    const undo = await (await fetch('/api/backups/' + saved.name, { headers: auth })).json();
    return [login.status, (await state()).teams.length, undo.tables.teams.length];`);
  assert.deepEqual([restored, ...after], [200, 200, 16, 17]);
  assert.equal(await screen.eval(TEAMS), 16, 'the other tab follows the restore');

  // What a visitor sees: the Teams tab (links instead of QR codes) and the sign-in page
  await control.goto(`${server.url('/control')}#teams`);
  await control.waitFor(`document.querySelector('a[href$="team.html?team=1"]')`);
  assert.equal(await control.eval(`return document.querySelector('a[href$="team.html?team=1"]').href;`), server.url('/team/1'));
  await control.screenshot(path.join(shots, 'control-teams.png'));
  await control.eval(`localStorage.removeItem('acc.token');`);
  await control.goto(server.url('/print?what=standings'));
  await control.goto(server.url('/control'));
  await control.waitFor(`document.querySelector('form input[type=password]')`);
  const signIn = await control.eval('return document.body.innerText;');
  assert.ok(signIn.includes('1234') && signIn.includes('saved only in this browser'), signIn);
  await control.screenshot(path.join(shots, 'sign-in.png'));

  assert.deepEqual(home.errors, []);
  home.close();
}
