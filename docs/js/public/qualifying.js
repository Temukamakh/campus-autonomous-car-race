// Public qualifying leaderboard (/qualifying). Read-only, live.
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, liveUpdates } from '../lib/api.js';
import { formatTime, formatGap } from '../shared/time.js';
import { publicHeader, teamLink } from './nav.js';

const root = document.getElementById('app');
let state = null;
let live = true;

function render() {
  if (!state) return;
  const s = state;
  const fmt = (ms) => formatTime(ms, s.settings.timeDecimals);
  const byId = new Map(s.teams.map((x) => [x.id, x]));
  document.title = `${t('pub.qualiTitle')} · ${s.settings.eventName}`;

  const rows = s.quali.ranking.filter((r) => !byId.get(r.teamId)?.withdrawn);
  const hasRuns = rows.some((r) => r.runCount > 0);
  const leader = rows.find((r) => r.total != null)?.total ?? null;

  const body = !hasRuns
    ? h('p', { class: 'pub-empty' }, t('pub.qualiEmpty'))
    : h('div', { class: 'pub-table-wrap' },
      h('table', { class: 'pub-table' },
        h('thead', {}, h('tr', {},
          h('th', { class: 'c-pos' }, t('quali.col.pos')),
          h('th', {}, t('quali.col.team')),
          h('th', { class: 'num' }, t('quali.col.total')),
          h('th', { class: 'num' }, t('quali.col.gap')))),
        h('tbody', {}, rows.map((r) => {
          const team = byId.get(r.teamId);
          const timeStr = r.total != null ? fmt(r.total)
            : r.best != null ? fmt(r.best)
            : r.runCount ? t(`quali.group.${r.group}`) : '—';
          const gapStr = r.total != null && leader != null && r.total > leader
            ? formatGap(r.total - leader, s.settings.timeDecimals)
            : '—';
          return h('tr', { class: r.runCount ? '' : 'is-dim' },
            h('td', { class: 'c-pos' }, r.runCount ? r.position : '—'),
            h('td', {}, teamLink(team)),
            h('td', { class: 'num t-time' }, timeStr),
            h('td', { class: 'num t-gap' }, gapStr));
        }))));

  replace(root,
    ...publicHeader(s.settings.eventName, 'qualifying', live),
    h('main', { class: 'pub-wrap' },
      h('header', { class: 'pub-head' },
        h('h1', {}, t('pub.qualiTitle')),
        h('p', { class: 'pub-sub' }, t('pub.qualiSub'))),
      body));
}

async function refresh() {
  try { state = await api.get('/api/state'); render(); } catch { /* retry on next SSE */ }
}

await loadI18n('ka');
await refresh();
liveUpdates(refresh, (ok) => { live = ok; render(); });
