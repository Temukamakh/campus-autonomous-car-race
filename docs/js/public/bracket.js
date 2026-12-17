// Public knockout bracket (/bracket). Read-only, live.
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, liveUpdates } from '../lib/api.js';
import { formatTime } from '../shared/time.js';
import { publicHeader, teamLink } from './nav.js';

const root = document.getElementById('app');
let state = null;
let live = true;

const COLUMNS = {
  16: [['R16'], ['QF'], ['SF'], ['F', '3P']],
  8: [['QF'], ['SF'], ['F', '3P']],
  4: [['SF'], ['F', '3P']],
};

function matchTime(races, heatById, teamId, fmt) {
  let best = null;
  for (const ref of races ?? []) {
    const ht = heatById.get(ref.heatId);
    if (!ht) continue;
    const run = ht.white === teamId ? ht.runs?.white : ht.black === teamId ? ht.runs?.black : null;
    if (run?.status === 'finished' && (best == null || run.totalMs < best)) best = run.totalMs;
  }
  return best != null ? fmt(best) : '';
}

function renderMatch(m, byId, heatById, fmt, label) {
  const row = (teamId, seed, isWinner, isLoser) => {
    const team = teamId != null ? byId.get(teamId) : null;
    const cls = ['pub-mrow', isWinner ? 'is-win' : '', isLoser ? 'is-lose' : ''].filter(Boolean).join(' ');
    return h('div', { class: cls },
      h('span', { class: 'pub-mseed' }, seed ?? ''),
      h('span', { class: 'pub-mteam' }, teamLink(team)),
      h('span', { class: 'pub-mtime' }, teamId != null ? matchTime(m.races, heatById, teamId, fmt) : ''));
  };
  return h('div', { class: `pub-match ${m.winnerId ? 'is-done' : ''}` },
    label ? h('div', { class: 'pub-mlbl' }, label) : null,
    row(m.teamA, m.seedA, m.winnerId != null && m.winnerId === m.teamA, m.winnerId != null && m.winnerId !== m.teamA),
    row(m.teamB, m.seedB, m.winnerId != null && m.winnerId === m.teamB, m.winnerId != null && m.winnerId !== m.teamB));
}

function render() {
  if (!state) return;
  const s = state;
  const fmt = (ms) => formatTime(ms, s.settings.timeDecimals);
  const byId = new Map(s.teams.map((x) => [x.id, x]));
  const heatById = new Map(s.heats.map((x) => [x.id, x]));
  document.title = `${t('pub.bracketTitle')} · ${s.settings.eventName}`;

  const ko = s.ko;
  const cols = COLUMNS[ko.size] ?? COLUMNS[16];

  const body = !ko.generated || !ko.matches?.length
    ? h('p', { class: 'pub-empty' }, t('pub.bracketEmpty'))
    : h('div', { class: 'pub-bracket' }, cols.map((rounds) => {
      const heading = rounds.length > 1
        ? `${t(`ko.roundName.${rounds[0]}`)} · ${t(`ko.roundName.${rounds[1]}`)}`
        : t(`ko.roundName.${rounds[0]}`);
      const matches = rounds.flatMap((rk) => ko.matches.filter((m) => m.round === rk));
      return h('section', { class: 'pub-bcol' },
        h('h2', { class: 'pub-bhead' }, heading),
        h('div', { class: 'pub-blist' }, matches.map((m) =>
          renderMatch(m, byId, heatById, fmt, rounds.length > 1 ? t(`ko.roundName.${m.round}`) : null))));
    }));

  replace(root,
    ...publicHeader(s.settings.eventName, 'bracket', live),
    h('main', { class: 'pub-wrap pub-wrap-wide' },
      h('header', { class: 'pub-head' },
        h('h1', {}, t('pub.bracketTitle')),
        h('p', { class: 'pub-sub' }, t('pub.bracketSub'))),
      body));
}

async function refresh() {
  try { state = await api.get('/api/state'); render(); } catch { /* retry on next SSE */ }
}

await loadI18n('ka');
await refresh();
liveUpdates(refresh, (ok) => { live = ok; render(); });
