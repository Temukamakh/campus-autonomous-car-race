// Public list of the teams (/teams). Read-only, no PIN.
// Laptop version: the teams in the event, updated live, each one linking to its team page.
// Browser version: the published list (web/teams.json), so every visitor sees the same teams,
// whatever they have changed in their own private copy.
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, liveUpdates } from '../lib/api.js';
import { brand } from '../lib/brand.js';
import { WEB, asset, pageUrl } from '../lib/paths.js';
import { defaultSettings } from '../shared/settings.js';

const root = document.getElementById('app');

async function load() {
  if (!WEB) {
    const s = await api.get('/api/state');
    return { eventName: s.settings.eventName, teams: s.teams.filter((x) => !x.withdrawn) };
  }
  const res = await fetch(asset('/web/teams.json'));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { eventName: defaultSettings().eventName, teams: await res.json() };
}

function card(team) {
  const content = [
    h('span', { class: 'tl-no' }, `#${team.number}`),
    h('span', { class: 'tl-code' }, h('span', { class: 'bar' }), h('b', {}, team.code)),
    h('span', { class: 'tl-name' }, team.name),
    h('span', { class: 'tl-members' }, team.members.map((name) => h('span', {}, name))),
    h('span', { class: 'tl-uni' }, team.university),
  ];
  return h('li', { style: { '--c': team.color } },
    WEB ? h('div', { class: 'tl-card' }, content) : h('a', { class: 'tl-card', href: pageUrl(`/team/${team.number}`) }, content));
}

/** "Agrarian University 23 · Free University 18" */
function perUniversity(teams) {
  const count = new Map();
  for (const { university } of teams) if (university) count.set(university, (count.get(university) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(' · ');
}

async function refresh() {
  let data;
  try { data = await load(); } catch {
    replace(root, h('div', { class: 'tp-missing' }, h('h1', {}, t('teamList.title')), h('p', { class: 'muted' }, t('teamList.failed'))));
    return;
  }
  const { eventName, teams } = data;
  document.title = `${t('teamList.title')} · ${eventName}`;
  replace(root,
    h('header', { class: 'tp-top' }, brand(eventName, { href: pageUrl('/') })),
    h('main', { class: 'tl-wrap' },
      h('h1', {}, t('teamList.title')),
      h('p', { class: 'muted' }, [t('teamList.count', { n: teams.length }), perUniversity(teams)].filter(Boolean).join(' · ')),
      teams.length ? h('ul', { class: 'tl-grid' }, teams.map(card)) : h('p', { class: 'faint' }, t('teamList.empty'))));
}

await loadI18n('en');
await refresh();
if (!WEB) liveUpdates(refresh);
