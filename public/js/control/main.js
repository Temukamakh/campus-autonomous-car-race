// Race Control shell: sign-in, navigation, live state.
import { h, replace, toast } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, session, liveUpdates, setSignedOutHandler } from '../lib/api.js';
import { brand, posterArt } from '../lib/brand.js';
import { defaultSettings } from '../shared/settings.js';
import { icon, callout } from '../lib/ui.js';
import { WEB, pageUrl } from '../lib/paths.js';
import { createRaceTab } from './race.js';
import { createTeamsTab } from './teams.js';
import { createInspectionTab } from './inspection.js';
import { createQualiTab } from './quali.js';
import { createGroupsTab } from './groups.js';
import { createSwissTab } from './swiss.js';
import { createKnockoutTab } from './knockout.js';
import { createScreenTab } from './screen.js';
import { createTimetableTab } from './timetable.js';
import { createDataTab } from './data.js';
import { buildPlan, liveDelay, planningTeamCount } from '../shared/timetable.js';
import { createSettingsTab } from './settings.js';
import { createAuditTab } from './audit.js';

const TABS = [
  { id: 'race', create: createRaceTab },
  { id: 'teams', create: createTeamsTab },
  { id: 'inspection', create: createInspectionTab },
  { id: 'qualifying', create: createQualiTab },
  { id: 'groups', create: createGroupsTab },
  { id: 'swiss', create: createSwissTab },
  { id: 'knockout', create: createKnockoutTab },
  { id: 'screen', create: createScreenTab },
  { id: 'timetable', create: createTimetableTab },
  { id: 'data', create: createDataTab },
  { id: 'settings', create: createSettingsTab },
  { id: 'audit', create: createAuditTab },
];

const root = document.getElementById('app');

export const app = {
  state: null,
  teamsById: new Map(),
  heatsById: new Map(),
  tabs: new Map(),
  current: null,
  team(id) { return id == null ? null : this.teamsById.get(id) ?? null; },
  heat(id) { return this.heatsById.get(id) ?? null; },
  get settings() { return this.state.settings; },
  goto(tabId) { location.hash = tabId; },
  /** Open any heat (past or future) in the Race tab for entry or correction. */
  editHeat(heatId) {
    this.pendingEditHeat = heatId;
    if (this.current === 'race') this.tabs.get('race')?.onShow?.();
    else this.goto('race');
  },

  /** Run an API call; show errors as toasts. Returns the result, or undefined on error. */
  async call(promise, successMessage) {
    try {
      const result = await promise;
      if (successMessage) toast(successMessage, 'success');
      await this.refresh();
      return result ?? true;
    } catch (err) {
      toast(err.message, err.status === 409 ? 'warn' : 'error');
      if (err.status === 409) await this.refresh();
      return undefined;
    }
  },

  async refresh() {
    const s = await api.get('/api/control/state');
    this.state = s;
    this.teamsById = new Map(s.teams.map((x) => [x.id, x]));
    this.heatsById = new Map(s.heats.map((x) => [x.id, x]));
    document.title = `${t('control.title')} · ${s.settings.eventName}`;
    updateBanner();
    for (const tab of this.tabs.values()) tab.update?.(s);
  },
};

setSignedOutHandler(() => {
  session.clear();
  showLogin(t('login.expired'));
});

/** Event name and date for the sign-in page (public data, no PIN needed). */
let publicSettings = defaultSettings();

async function boot() {
  await loadI18n('en');
  try { publicSettings = (await api.get('/api/state')).settings; } catch { /* offline: use defaults */ }
  if (!session.token) return showLogin();
  try {
    await app.refresh();
  } catch (err) {
    if (err.status === 401) return showLogin();
    replace(root, h('div', { class: 'login' }, loginArt(),
      h('div', { class: 'login-form' }, h('div', { class: 'stack', style: { width: 'min(380px, 100%)' } },
        h('h1', {}, t('control.offline')), callout('error', err.message),
        h('button', { class: 'btn btn-primary btn-xl', onclick: () => location.reload() }, t('common.retry'))))));
    return;
  }
  showShell();
}

function showLogin(message) {
  app.tabs.clear();
  const name = h('input', { class: 'input', autocomplete: 'username', value: session.operator ?? '', maxlength: 40, required: true });
  const pin = h('input', { class: 'input pin', type: 'password', inputmode: 'numeric', autocomplete: 'current-password', maxlength: 8, required: true });
  const err = h('div');
  const submit = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/api/login', { name: name.value, pin: pin.value });
      session.set(res.token, res.operator);
      await app.refresh();
      showShell();
    } catch (ex) {
      replace(err, callout('error', ex.message));
      pin.value = '';
      pin.focus();
    }
  };
  replace(root, h('div', { class: 'login' },
    loginArt(),
    h('div', { class: 'login-form' },
      h('form', { onsubmit: submit },
        h('h1', {}, t('login.signInTitle')),
        message ? callout('warn', message) : null,
        h('label', { class: 'field' }, h('span', {}, t('login.name')), name),
        h('label', { class: 'field' }, h('span', {}, t('login.pin')), pin),
        err,
        h('button', { class: 'btn btn-primary btn-xl', type: 'submit' }, t('login.signIn')),
        h('p', { class: 'faint', style: { margin: 0, fontSize: '13px' } }, t('login.hint')),
        WEB ? callout('warn', t('web.notice')) : null,
      ))));
  (name.value ? pin : name).focus();
}

/** The championship poster as the sign-in page's hero. */
function loginArt() {
  return posterArt(app.state?.settings ?? publicSettings, t('login.title'));
}

let stopLive = null;
let delayEl;
let liveEl;
let bannerEl;
let navEl;
let contentEl;

function showShell() {
  liveEl = h('span', { class: 'live' }, t('control.live'));
  navEl = h('nav', { 'aria-label': t('control.sections') }, TABS.map((tab, i) =>
    h('a', { href: `#${tab.id}`, title: `Alt+${i + 1}` }, t(`nav.${tab.id}`))));
  bannerEl = h('div');
  contentEl = h('main', { class: 'content' });
  replace(root,
    h('header', { class: 'topbar' },
      brand(app.settings.eventName, { href: pageUrl('/control') }),
      navEl,
      h('span', { class: 'spacer' }),
      h('div', { class: 'who' },
        delayEl = h('a', { class: 'delay-chip hidden', href: '#timetable' }),
        liveEl,
        h('span', { class: 'op' }, icon('user'), session.operator),
        h('button', { class: 'btn btn-sm', onclick: logout }, t('login.signOut')))),
    bannerEl,
    contentEl);
  updateBanner();
  stopLive?.();
  stopLive = liveUpdates(() => app.refresh().catch(() => {}), (status) => {
    liveEl.classList.toggle('offline', status !== 'online');
    liveEl.textContent = status === 'online' ? t('control.live') : t('control.offlineShort');
  });
  route();
}

function updateBanner() {
  if (!bannerEl) return;
  replace(bannerEl, app.state?.operatorInfo?.defaultPin
    ? h('div', { class: 'pin-warn' }, icon('alert'), t('control.defaultPin'), ' ', h('a', { href: '#settings' }, t('nav.settings')))
    : null);
  updateDelay();
}

/** "+12 min" chip in the header: how late the next heat is against the timetable. */
function updateDelay() {
  if (!delayEl || !app.state) return;
  const s = app.state;
  const d = liveDelay(s, buildPlan(planningTeamCount(s), s.settings));
  delayEl.classList.toggle('hidden', !d);
  if (!d) return;
  delayEl.className = `delay-chip ${d.delayMin >= 3 ? 'late' : d.delayMin <= -3 ? 'early' : 'ok'}`;
  delayEl.title = t('timetable.chipHelp');
  replace(delayEl, icon('clock'), d.delayMin >= 3 ? t('timetable.lateShort', { n: d.delayMin }) : d.delayMin <= -3 ? t('timetable.aheadShort', { n: -d.delayMin }) : t('timetable.onTime'));
}
setInterval(updateDelay, 30000);

function route() {
  const id = TABS.some((x) => x.id === location.hash.slice(1)) ? location.hash.slice(1) : 'race';
  if (app.current && app.current !== id) app.tabs.get(app.current)?.onHide?.();
  for (const a of navEl.querySelectorAll('a')) a.setAttribute('aria-current', a.getAttribute('href') === `#${id}` ? 'page' : 'false');
  for (const [tid, tab] of app.tabs) tab.el.classList.toggle('hidden', tid !== id);
  if (!app.tabs.has(id)) {
    const def = TABS.find((x) => x.id === id);
    const tab = def.create(app);
    app.tabs.set(id, tab);
    contentEl.append(tab.el);
    tab.update?.(app.state);
  }
  app.current = id;
  app.tabs.get(id).onShow?.();
}

async function logout() {
  try { await api.post('/api/logout'); } catch { /* ignore */ }
  session.clear();
  stopLive?.();
  showLogin();
}

window.addEventListener('hashchange', () => { if (navEl) route(); });
document.addEventListener('keydown', (e) => {
  if (!navEl) return;
  if (e.altKey && /^[1-9]$/.test(e.key)) {
    const tab = TABS[Number(e.key) - 1];
    if (tab) { e.preventDefault(); app.goto(tab.id); }
    return;
  }
  app.tabs.get(app.current)?.onKey?.(e);
});

boot();
