// Public group stage standings and upcoming heats (/groups). Read-only, live.
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, liveUpdates } from '../lib/api.js';
import { formatTime } from '../shared/time.js';
import { heatTitle } from '../screen/views.js';
import { publicHeader, teamLink } from './nav.js';

const root = document.getElementById('app');
let state = null;
let live = true;

function renderGroupTable(name, rows, byId, fmt) {
  return h('section', { class: 'pub-group' },
    h('h2', { class: 'pub-gtitle' }, t('groups.groupName', { name })),
    h('table', { class: 'pub-table pub-gtable' },
      h('thead', {}, h('tr', {},
        h('th', { class: 'c-pos' }, '#'),
        h('th', {}, t('quali.col.team')),
        h('th', { class: 'num' }, t('groups.col.played')),
        h('th', { class: 'num' }, t('swiss.col.wins')),
        h('th', { class: 'num' }, t('swiss.col.points')),
        h('th', { class: 'num c-best' }, t('swiss.col.best')))),
      h('tbody', {}, rows.map((r) => {
        const team = byId.get(r.teamId);
        return h('tr', { class: r.qualified ? 'is-q' : '' },
          h('td', { class: 'c-pos' }, r.position),
          h('td', {}, teamLink(team)),
          h('td', { class: 'num t-muted' }, r.played),
          h('td', { class: 'num t-muted' }, r.wins),
          h('td', { class: 'num t-pts' }, r.points),
          h('td', { class: 'num t-time c-best' }, r.bestTime != null ? fmt(r.bestTime) : '—'));
      }))));
}

function renderUpcoming(heats, byId) {
  if (!heats.length) return h('p', { class: 'pub-empty' }, t('pub.noUpcoming'));
  return h('div', { class: 'pub-heats' }, heats.slice(0, 14).map((ht, i) =>
    h('div', { class: `pub-heat ${i === 0 ? 'is-next' : ''}` },
      h('span', { class: 'pub-hmeta' }, heatTitle(ht)),
      h('div', { class: 'pub-hpair' },
        h('span', { class: 'pub-hside' },
          h('span', { class: 'lane lane-white' }, t('lane.whiteShort')),
          teamLink(byId.get(ht.white))),
        h('span', { class: 'pub-hvs' }, t('race.vs')),
        h('span', { class: 'pub-hside' },
          h('span', { class: 'lane lane-black' }, t('lane.blackShort')),
          teamLink(byId.get(ht.black)))))));
}

function render() {
  if (!state) return;
  const s = state;
  const fmt = (ms) => formatTime(ms, s.settings.timeDecimals);
  const byId = new Map(s.teams.map((x) => [x.id, x]));
  document.title = `${t('pub.groupsTitle')} · ${s.settings.eventName}`;

  const gState = s.groups;
  const groupHeats = s.heats.filter((x) => x.stage === 'group' && x.status !== 'cancelled' && x.kind !== 'rerun')
    .sort((a, b) => a.orderKey - b.orderKey);
  const doneCount = groupHeats.filter((x) => x.status === 'done').length;
  const pending = groupHeats.filter((x) => x.status === 'pending');

  const content = !gState?.generated
    ? [h('p', { class: 'pub-empty' }, t('pub.groupsEmpty'))]
    : [
      h('p', { class: 'pub-progress' }, t('groups.progress', { done: doneCount, total: groupHeats.length })),
      h('div', { class: 'pub-groups' }, Object.entries(gState.tables).map(([name, rows]) => renderGroupTable(name, rows, byId, fmt))),
      h('section', { class: 'pub-sec' },
        h('h2', { class: 'pub-stitle' }, t('pub.upcoming')),
        renderUpcoming(pending, byId)),
    ];

  replace(root,
    ...publicHeader(s.settings.eventName, 'groups', live),
    h('main', { class: 'pub-wrap' },
      h('header', { class: 'pub-head' },
        h('h1', {}, t('pub.groupsTitle')),
        h('p', { class: 'pub-sub' }, t('pub.groupsSub'))),
      ...content));
}

async function refresh() {
  try { state = await api.get('/api/state'); render(); } catch { /* retry on next SSE */ }
}

await loadI18n('ka');
await refresh();
liveUpdates(refresh, (ok) => { live = ok; render(); });
