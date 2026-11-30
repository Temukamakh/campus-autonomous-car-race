// Big Screen: view manager. Follows the event phase automatically (or the view the operator forces),
// shows each new result for a moment, and plays start lights and lower-third banners.
// ?view=standings forces a view on this screen only (used for screenshots and testing).
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { brand } from '../lib/brand.js';
import { asset } from '../lib/paths.js';
import { icon } from '../lib/icons.js';
import { formatTime } from '../shared/time.js';
import { eventPhase, PLAYLISTS, clock } from '../shared/screen.js';
import { buildPlan, liveDelay, planningTeamCount } from '../shared/timetable.js';
import { VIEWS } from './views.js';

const PAGE_SECONDS = 10;
const RESULT_HOLD_S = 12;
const params = new URLSearchParams(location.search);
const localView = params.get('view');

const stage = document.getElementById('stage');
let state = null;
let liveOk = true;
let current = null;          // view shown now
let ctx = null;              // per-view render context (row caches, page)
let autoIdx = 0;
let autoUntil = 0;
let resultUntil = 0;
let lastResultAt = null;
let pageTimer = 0;

function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  stage.style.transform = `scale(${s})`;
  stage.style.left = `${(innerWidth - 1920 * s) / 2}px`;
  stage.style.top = `${(innerHeight - 1080 * s) / 2}px`;
}
addEventListener('resize', fit);

// ---------------------------------------------------------------- shell
let titleEl, subEl, clockEl, liveEl, bodyEl, pageEl, overlayEl, bannerEl, legendEl, delayEl;

/** "12 MIN LATE" under the clock when the event runs behind the timetable. */
function updateDelay() {
  if (!delayEl || !state) return;
  const d = liveDelay(state, buildPlan(planningTeamCount(state), state.settings));
  delayEl.textContent = d && d.delayMin >= 3 ? t('screen.late', { n: d.delayMin }) : d ? t('screen.onTime') : '';
  delayEl.className = `sc-delay ${d && d.delayMin >= 3 ? 'late' : ''}`;
}
function shell() {
  titleEl = h('h1');
  subEl = h('div', { class: 'sub' });
  clockEl = h('div', { class: 'sc-clock' });
  liveEl = h('div', { class: 'sc-live' });
  bodyEl = h('main', { class: 'sc-body' });
  pageEl = h('div', { class: 'sc-page' });
  overlayEl = h('div', { class: 'sc-overlay' });
  bannerEl = h('div', { class: 'sc-banners' });
  legendEl = h('div', { class: 'legend' }, h('span', { class: 'p' }, icon('star'), t('timing.purple')), h('span', { class: 'g' }, icon('up'), t('timing.green')));
  replace(stage,
    h('header', { class: 'sc-head' },
      brand(state.settings.eventName),
      h('div', { class: 'sc-title' }, titleEl, subEl),
      h('img', { class: 'sc-unis', src: asset('/img/universities.png'), alt: '' }),
      h('div', { class: 'right' }, clockEl, delayEl = h('div', { class: 'sc-delay' }), liveEl)),
    bodyEl,
    h('footer', { class: 'sc-foot' }, legendEl, pageEl),
    bannerEl,
    overlayEl);
}

// ---------------------------------------------------------------- choosing the view
let autoView = null;
let autoPhase = null;

/** Move the automatic rotation on when its time is up, or restart it when the phase changes. */
function advanceAuto(now) {
  const phase = eventPhase(state);
  const list = PLAYLISTS[phase] ?? PLAYLISTS.setup;
  if (phase !== autoPhase || !autoView) { autoPhase = phase; autoIdx = 0; }
  else if (now >= autoUntil) autoIdx = (autoIdx + 1) % list.length;
  else return;
  const [v, secs] = list[autoIdx];
  const pages = v === 'quali' ? Math.ceil(state.quali.ranking.length / 12) : v === 'standings' ? Math.ceil(state.swiss.standings.length / 12) : 1;
  autoView = v;
  autoUntil = now + 1000 * (secs || Math.max(1, pages) * PAGE_SECONDS);
}

/** Which view to show now: this screen's ?view=, the operator's choice, a fresh result, or the rotation. */
function chooseView(now) {
  if (localView && VIEWS[localView]) return localView;
  const forced = state.screen?.view ?? 'auto';
  if (forced !== 'auto' && VIEWS[forced]) return forced;
  if (now < resultUntil) return 'results';
  advanceAuto(now);
  return autoView;
}

function render() {
  if (!state) return;
  if (!titleEl) shell();
  const now = Date.now();

  // A new result interrupts the rotation for a few seconds (auto mode only).
  const latest = state.heats.filter((x) => x.status === 'done' && x.completedAt).map((x) => x.completedAt).sort().pop() ?? null;
  if (lastResultAt && latest && latest > lastResultAt) resultUntil = now + RESULT_HOLD_S * 1000;
  lastResultAt = latest;

  const view = chooseView(now);
  if (view !== current) {
    current = view;
    ctx = { page: 0, built: false, teams: null };
    pageTimer = now;
    bodyEl.className = `sc-body view-${view}`;
  }
  ctx.teams = new Map(state.teams.map((x) => [x.id, x]));
  const def = VIEWS[view];
  const title = def.title(state);
  titleEl.textContent = typeof title === 'function' ? title(state) : title;
  subEl.textContent = subtitle();
  const { pages } = def.render(bodyEl, state, ctx);
  legendEl.style.visibility = ['tower', 'quali', 'ontrack', 'results'].includes(view) ? 'visible' : 'hidden';
  pageEl.textContent = pages > 1 ? t('screen.page', { n: (ctx.page % pages) + 1, of: pages }) : '';
  liveEl.classList.toggle('off', !liveOk);
  liveEl.textContent = liveOk ? t('screen.live') : t('screen.reconnecting');
  updateDelay();
}

function subtitle() {
  const phase = eventPhase(state);
  if (phase === 'qualifying') {
    const rounds = state.quali.rounds.filter((r) => r.generated);
    const r = rounds.find((x) => x.pending > 0) ?? rounds[rounds.length - 1];
    return r ? `${t(`quali.roundName.${r.round}`)} · ${t('screen.heatsDone', { done: r.done, total: r.heats })}` : '';
  }
  if (phase === 'swiss') {
    const r = state.swiss.rounds.filter((x) => x.generated).pop();
    return r ? `${t('swiss.roundOf', { n: r.round, of: state.swiss.planned })} · ${t('screen.heatsDone', { done: r.done, total: r.heats })}` : '';
  }
  if (phase === 'knockout') return t('ko.sizeInfo', { n: state.ko.size });
  if (phase === 'finished') return state.settings.eventSubtitle || '';
  return t('screen.startsSoon');
}

function tick() {
  if (clockEl) clockEl.textContent = clock(new Date());
  if (!state) return;
  const now = Date.now();
  let dirty = false;
  if (now - pageTimer >= PAGE_SECONDS * 1000) { ctx.page++; pageTimer = now; dirty = true; }
  if (new Date().getSeconds() === 0) updateDelay();
  if (chooseView(now) !== current) dirty = true;
  if (dirty) render();
}

// ---------------------------------------------------------------- cues: start lights and banners
let lightsRunning = false;
function startLights() {
  if (lightsRunning) return;
  lightsRunning = true;
  const lights = Array.from({ length: 5 }, () => h('div', { class: 'light' }, h('i'), h('i')));
  const go = h('div', { class: 'go' }, t('screen.go'));
  const box = h('div', { class: 'lights' }, h('div', { class: 'gantry' }, lights), go);
  replace(overlayEl, box);
  overlayEl.classList.add('on');
  lights.forEach((l, i) => setTimeout(() => l.classList.add('lit'), 1000 * (i + 1)));
  // Lights out after a short hold, then GO
  setTimeout(() => { lights.forEach((l) => l.classList.remove('lit')); box.classList.add('out'); go.classList.add('show'); }, 5000 + 700);
  setTimeout(() => { overlayEl.classList.remove('on'); replace(overlayEl); lightsRunning = false; }, 5000 + 700 + 2500);
}

const bannerQueue = [];
let bannerBusy = false;
function showBanner(cue) {
  bannerQueue.push(cue);
  if (!bannerBusy) nextBanner();
}
function nextBanner() {
  const cue = bannerQueue.shift();
  if (!cue) { bannerBusy = false; return; }
  bannerBusy = true;
  const team = state?.teams.find((x) => x.id === cue.teamId);
  const fmt = (ms) => formatTime(ms, state.settings.timeDecimals);
  const kinds = {
    fastest: { cls: 'purple', ic: 'star', label: t('screen.banner.fastest'), detail: cue.totalMs != null ? fmt(cue.totalMs) : '' },
    penalty: { cls: 'orange', ic: 'alert', label: t('screen.banner.penalty'), detail: `+${(cue.penaltyMs ?? 0) / 1000} s${cue.wallTouches ? ' · ' + t('screen.banner.walls', { n: cue.wallTouches }) : ''}${cue.inBox === false ? ' · ' + t('screen.banner.box') : ''}` },
    crossed: { cls: 'red', ic: 'x', label: t('screen.banner.crossed'), detail: t('screen.banner.crossedDetail') },
    text: { cls: 'white', ic: 'info', label: cue.text ?? '', detail: '' },
  };
  const k = kinds[cue.banner] ?? kinds.text;
  const el = h('div', { class: `banner ${k.cls}` },
    h('div', { class: 'b-lbl' }, icon(k.ic), k.label),
    team ? h('div', { class: 'b-team' }, h('span', { class: 'bar', style: { '--c': team.color } }), h('span', { class: 'code' }, team.code), h('span', { class: 'name' }, team.name)) : null,
    k.detail ? h('div', { class: 'b-detail' }, k.detail) : null);
  replace(bannerEl, el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => el.classList.remove('in'), 6500);
  setTimeout(() => { el.remove(); nextBanner(); }, 7100);
}

function onCue(cue) {
  if (cue.type === 'lights') startLights();
  else if (cue.type === 'banner') showBanner(cue);
  else if (cue.type === 'clear') { bannerQueue.length = 0; replace(bannerEl); overlayEl.classList.remove('on'); replace(overlayEl); lightsRunning = false; }
}

// ---------------------------------------------------------------- data
async function refresh() {
  try {
    state = await api.get('/api/state');
    liveOk = true;
  } catch {
    liveOk = false;
  }
  render();
}

function connect() {
  const es = new EventSource('/api/events');
  let timer;
  es.addEventListener('change', () => { liveOk = true; clearTimeout(timer); timer = setTimeout(refresh, 80); });
  es.addEventListener('cue', (e) => onCue(JSON.parse(e.data)));
  es.onopen = () => { liveOk = true; render(); };
  es.onerror = () => { liveOk = false; render(); };
  // Free the connection immediately when the page is left (browsers allow only 6 per server).
  addEventListener('pagehide', () => es.close(), { once: true });
}

async function boot() {
  if (localView) document.body.classList.add('static'); // fixed view: no fade, so screenshots are crisp
  await loadI18n('en');
  fit();
  await refresh();
  tick();
  setInterval(tick, 1000);
  connect();
  // Testing hooks: ?lights=1 or ?banner=fastest shows a cue on load
  if (params.get('lights')) setTimeout(startLights, 300);
  if (params.get('banner')) setTimeout(() => onCue({ type: 'banner', banner: params.get('banner'), teamId: state?.awards?.fastestRun?.teamId ?? state?.teams[0]?.id, totalMs: state?.awards?.fastestRun?.totalMs, penaltyMs: 4000, wallTouches: 2 }), 300);
}
boot();
