// End-to-end: a small championship entered through the operator UI in a real (headless) Edge/Chrome,
// checking that the big screen and a team page update live. Also saves 1920×1080 screenshots of every
// big-screen view to ./screenshots for review. Skipped when no Edge/Chrome is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, findBrowser } from './cdp.js';
import { startStaticSite, checkBrowserVersion, checkPublishedTeams } from './web-checks.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const mark = (what) => console.log('[e2e ' + ((Date.now() - T0) / 1000).toFixed(1) + 's] ' + what);

async function startServer() {
  const port = 18000 + Math.floor(Math.random() * 2000);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-e2e-'));
  const proc = spawn(process.execPath, ['server/index.js', '--port', String(port), '--data', data], { cwd: root, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/state`)).ok) break; } catch { /* starting */ }
    await sleep(100);
  }
  return { url: (p) => base + p, missing: [], stop: () => { proc.kill(); try { fs.rmSync(data, { recursive: true, force: true }); } catch { /* ignore */ } } };
}

// The same championship is run on both versions of the app.
const VERSIONS = [
  { name: 'laptop version', start: startServer, shots: path.join(root, 'screenshots') },
  { name: 'browser version', start: () => startStaticSite(path.join(root, 'docs'), { teams: [] }), shots: path.join(root, 'screenshots', 'web'), web: true },
];

// Helpers injected into the Race Control page. They drive the UI the way an operator does: clicks and keys.
const DRIVER = `
window.E = {
  messages: [],
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  tab: () => [...document.querySelectorAll('main > section')].find((x) => !x.classList.contains('hidden')),
  async go(hash) { location.hash = hash; await E.sleep(250); },
  btn(text, root = document) { const b = [...root.querySelectorAll('button')].find((x) => x.textContent.trim().toLowerCase().startsWith(text.toLowerCase()) && !x.disabled); if (!b) throw new Error('No button: ' + text); return b; },
  async click(text, root) { E.btn(text, root).click(); await E.sleep(350); },
  async until(fn, ms = 6000) { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await E.sleep(100); } return null; },
  async dialogConfirm(text) {
    const footer = await E.until(() => document.querySelector('.dialog footer'));
    if (!footer) throw new Error('No dialog opened. Messages: ' + JSON.stringify(E.messages.slice(-3)));
    await E.click(text, footer);
    await E.until(() => !document.querySelector('.dialog'));
    await E.sleep(200);
  },
  key(el, k) { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); },
  type(el, v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); },
  seed: 1, rnd() { E.seed = (E.seed * 16807) % 2147483647; return E.seed / 2147483647; },
  /** Enter every heat in the queue with random results, as an operator would with the keyboard. */
  async enterAll(max = 60) {
    await E.go('race');
    let n = 0;
    for (; n < max; n++) {
      const h2 = E.tab().querySelector('.entry-h h2');
      if (!h2) break;
      for (const car of E.tab().querySelectorAll('.car')) {
        const ti = car.querySelector('.time-input');
        if (!ti) continue;
        ti.focus();
        if (E.rnd() < 0.82) { E.type(ti, (34 + E.rnd() * 20).toFixed(3)); if (E.rnd() < 0.25) E.key(ti, '+'); }
        else { E.key(ti, 'd'); E.key(car.querySelector('.seg button[aria-pressed="true"]'), ']'); }
      }
      const before = h2.textContent;
      E.key(E.tab().querySelector('.car .time-input'), 'Enter');
      await E.until(() => E.tab().querySelector('.entry-h h2')?.textContent !== before || !E.tab().querySelector('.entry-h h2'), 4000);
      await E.sleep(120);
    }
    return n;
  },
};
// Keep every on-screen message (toasts disappear after a few seconds).
new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains('toast')) E.messages.push(n.innerText); })
  .observe(document.body, { childList: true, subtree: true });`;

for (const { name: version, start, shots, web } of VERSIONS) test(`end-to-end, ${version}: operator UI drives a small championship; big screen and team page update live`, { skip: !findBrowser() && 'no Edge/Chrome installed', timeout: 420000 }, async () => {
  const server = await start();
  const browser = await launchBrowser();
  try {
    // ---- Operator signs in
    const control = await browser.open(server.url('/control'), { width: 1440, height: 900 });
    await control.waitFor('document.querySelector("form input")');
    await control.eval(`
      const [name, pin] = document.querySelectorAll('form input');
      name.value = 'E2E'; pin.value = '1234';
      document.querySelector('form').requestSubmit();`);
    await control.waitFor('document.querySelector(".topbar")');
    await control.eval(DRIVER);

    mark('signed in');
    // ---- Teams: import 4 teams through the CSV dialog
    await control.eval(`
      await E.go('teams');
      await E.click('Import CSV');
      document.querySelector('.dialog textarea').value = 'number,name,code,color,robot\\n1,Volta,VLT,#3AB8FF,Sparky\\n2,Orbital,ORB,#FF5D8F,Comet\\n3,Kaizen,KAI,#FFB020,Tortuga\\n4,Zenith,ZEN,#2DD4BF,Arrow';
      await E.dialogConfirm('Import');`);
    await control.waitFor('document.querySelectorAll(".tbl tbody tr").length === 4');

    mark('teams imported');
    // ---- Inspection: pass every item for every team
    await control.eval(`
      await E.go('inspection');
      for (let i = 0; i < 4; i++) {
        E.tab().querySelectorAll('.insp-list button')[i].click(); await E.sleep(150);
        await E.click('Pass all', E.tab()); await E.sleep(700);
      }`);
    const passed = await control.eval(`return (await (await fetch('/api/state')).json()).teams.filter((t) => t.status === 'passed').length;`);
    assert.equal(passed, 4);

    mark('inspection done');
    // ---- Qualifying round A drawn in the UI
    await control.eval(`await E.go('qualifying'); await E.click('Draw round', E.tab()); await E.dialogConfirm('Confirm');`);

    mark('round A drawn');
    // ---- Open the big screen and a team page BEFORE any result, then enter one heat
    const screen = await browser.open(server.url('/screen'), { width: 1920, height: 1080 });
    const team = await browser.open(server.url('/team/1'), { width: 390, height: 844, mobile: true });
    await screen.waitFor('document.querySelector(".sc-title h1")');
    await team.waitFor('document.querySelector(".tp-code")');
    assert.match(await team.eval('return document.body.innerText;'), /runs \(0\)/i);

    const entered = await control.eval(`
      await E.go('race');
      const heat = (await (await fetch('/api/state')).json()).queue.current;
      const cars = E.tab().querySelectorAll('.car .time-input');
      cars[0].focus(); E.type(cars[0], '41.27'); E.key(cars[0], '+');
      cars[1].focus(); E.type(cars[1], '43.5');
      E.key(cars[0], 'Enter');
      await E.sleep(600);
      return heat;`);
    assert.ok(entered);
    // Big screen shows the result (43.270 = 41.27 + one wall touch) without a reload
    await screen.waitFor('document.body.innerText.includes("43.270") || document.body.innerText.includes("43.500")', 8000);
    // Fastest-run and penalty banners appeared on the big screen
    await screen.waitFor('document.querySelector(".banner")', 8000);
    // The team page updated live, if team 1 was in that heat; otherwise its next heat moved up
    const s1 = await control.eval(`return (await (await fetch('/api/state')).json());`);
    const t1 = s1.teams.find((t) => t.number === 1).id;
    const t1ran = s1.heats.some((h) => h.id === entered && (h.white === t1 || h.black === t1));
    if (t1ran) await team.waitFor('document.body.innerText.toUpperCase().includes("RUNS (1)")', 8000);
    else await team.waitFor('document.querySelector(".tp-card.next")', 8000);

    mark('first heat checked live');
    // ---- The rest of qualifying, publish
    await control.eval(`await E.enterAll();`);
    await control.eval(`await E.go('qualifying'); await E.click('Draw round', E.tab()); await E.dialogConfirm('Confirm');`);
    await control.eval(`await E.enterAll();`);
    await control.eval(`
      await E.go('qualifying');
      const lc = [...E.tab().querySelectorAll('.round-card')].find((c) => c.innerText.toUpperCase().includes('LAST CHANCE'));
      const b = lc.querySelector('button');
      if (b && !b.disabled) { b.click(); await E.sleep(500); await E.dialogConfirm('Confirm'); }`);
    await control.eval(`await E.enterAll();`);
    await control.eval(`await E.go('qualifying'); await E.click('Publish', E.tab()); await E.sleep(600);`);
    await screen.waitFor('document.body.innerText.toUpperCase().includes("QUALIFYING")');

    mark('qualifying published');
    // ---- Swiss rounds (4 teams: 2 rounds), with a screenshot set mid-event
    const planned = await control.eval(`return (await (await fetch('/api/state')).json()).swiss.planned;`);
    assert.equal(planned, 2);
    for (let r = 1; r <= planned; r++) {
      await control.eval(`await E.go('swiss'); await E.click('Generate round', E.tab()); await E.dialogConfirm('Confirm');`);
      mark(`swiss round ${r} generated`);
      if (r === planned) {
        // Mid-event: one heat entered, others still queued. Capture every live view.
        await control.eval(`await E.enterAll(1);`);
        await sleep(400);
        for (const v of ['tower', 'ontrack', 'upcoming', 'standings', 'quali', 'results']) {
          await screen.goto(server.url(`/screen?view=${v}`));
          mark(`  ${v} loaded`);
          await sleep(900);
          await screen.screenshot(path.join(shots, `screen-${v}.png`));
          mark(`  ${v} saved`);
        }
        await screen.goto(server.url('/screen?view=tower&lights=1'));
        await sleep(3600);
        await screen.screenshot(path.join(shots, 'screen-start-lights.png'));
        await screen.goto(server.url('/screen?view=ontrack&banner=penalty'));
        await sleep(1500);
        await screen.screenshot(path.join(shots, 'screen-banner-penalty.png'));
        await team.goto(server.url('/team/1'));
        await sleep(800);
        await team.screenshot(path.join(shots, 'team-page-phone.png'));
        mark('mid-event screenshots saved');
      }
      const n = await control.eval(`return await E.enterAll();`);
      mark(`swiss round ${r}: ${n} heat(s) entered`);
    }
    const st = await control.eval(`return (await (await fetch('/api/state')).json()).swiss;`);
    assert.ok(st.rounds.every((r) => !r.generated || r.complete));
    for (const row of st.standings) assert.equal(row.whites, row.blacks, 'halves balanced through the UI too');

    mark('swiss done');
    // ---- Knockout (4 teams -> top 4), through the UI, back on the automatic big screen
    await screen.goto(server.url('/screen'));
    const koInfo = await control.eval(`
      await E.go('knockout');
      const s = await (await fetch('/api/state')).json();
      return { hash: location.hash, tab: E.tab()?.querySelector('h1')?.textContent, buttons: [...E.tab().querySelectorAll('button')].map((b) => b.textContent + (b.disabled ? ' (disabled)' : '')), blocker: s.ko.blocker, pending: s.heats.filter((h) => h.status === 'pending').length };`);
    mark('knockout tab: ' + JSON.stringify(koInfo));
    await control.eval(`await E.click('Generate knockout', E.tab()); await E.dialogConfirm('Confirm');`);
    await screen.waitFor('document.body.innerText.toUpperCase().includes("KNOCKOUT")', 8000);
    await control.eval(`await E.enterAll();`);
    const fin = await control.eval(`return (await (await fetch('/api/state')).json());`);
    assert.equal(fin.classification.complete, true);
    // Big screen (automatic) switches to the final classification by itself; team page shows the final position
    await screen.waitFor('document.querySelector(".sc-title h1")?.textContent === "Final classification"', 20000);
    await team.goto(server.url('/team/1'));
    await team.waitFor('document.body.innerText.toUpperCase().includes("FINAL POSITION")', 8000);

    // The public teams page needs no PIN
    const list = await browser.open(server.url('/teams'), { width: 1440, height: 900 });
    if (!web) {
      await list.waitFor('document.querySelectorAll("a.tl-card").length === 4');
      assert.equal(await list.eval('return document.querySelector("a.tl-card").href;'), server.url('/team/1'));
    } else await list.waitFor('document.querySelector(".tl-wrap")');
    assert.deepEqual(list.errors, []);
    list.close();

    mark('knockout done');
    for (const v of ['knockout', 'classification', 'welcome']) {
      await screen.goto(server.url(`/screen?view=${v}`));
      await sleep(900);
      await screen.screenshot(path.join(shots, `screen-${v}.png`));
    }

    // ---- Stage 5: timetable and data tabs, every print sheet
    for (const tab of ['timetable', 'data']) {
      await control.eval(`await E.go('${tab}'); await E.sleep(500);`);
      await control.screenshot(path.join(shots, `control-${tab}.png`));
    }
    assert.match(await control.eval(`await E.go('timetable'); return E.tab().innerText;`), /Day 2/i);
    assert.match(await control.eval(`await E.go('data'); return E.tab().innerText;`), /Server started|Swiss round|Knockout/i, 'automatic backups listed');
    const csv = await control.eval(`return await (await fetch('/api/export/results.csv', { headers: { authorization: 'Bearer ' + localStorage.getItem('acc.token') } })).text();`);
    const printPage = await browser.open(server.url('/print?what=qualifying'), { width: 1000, height: 1300 });
    for (const what of ['qualifying', 'standings', 'classification', 'pairings&stage=ko', 'timetable']) {
      await printPage.goto(server.url(`/print?what=${what}`));
      await printPage.waitFor('document.querySelector("#sheet h1") && !document.body.innerText.includes("Loading")', 8000);
      await printPage.screenshot(path.join(shots, `print-${what.split('&')[0]}.png`));
    }
    assert.match(csv, /^﻿?stage,round,heat/);
    assert.ok(csv.split('\n').length > 20, 'every run exported');
    mark('stage 5 pages checked');

    if (web) {
      await checkBrowserVersion({ browser, server, control, screen, shots });
      mark('browser version: saving, two tabs, storage failure and restore checked');
    }

    // Nothing missing was requested, and there were no script errors on any page
    assert.deepEqual(server.missing, []);
    assert.deepEqual([...control.errors, ...screen.errors, ...team.errors, ...printPage.errors], []);
    for (const p of [control, screen, team, printPage]) p.close();
  } finally {
    await browser.close();
    server.stop();
  }
});

test('browser version: every visitor sees the published teams', { skip: !findBrowser() && 'no Edge/Chrome installed', timeout: 120000 }, async () => {
  const docs = path.join(root, 'docs');
  const official = JSON.parse(fs.readFileSync(path.join(docs, 'web', 'teams.json'), 'utf8'));
  const server = await startStaticSite(docs);
  const browser = await launchBrowser();
  try {
    await checkPublishedTeams({ browser, server, official, shots: path.join(root, 'screenshots', 'web') });
    assert.deepEqual(server.missing, []);
  } finally {
    await browser.close();
    server.stop();
  }
});
