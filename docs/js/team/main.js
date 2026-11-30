// Public team page (/team/<race number>): runs, position, points, next heat with estimated time. Read-only, live.
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, liveUpdates } from '../lib/api.js';
import { brand } from '../lib/brand.js';
import { icon } from '../lib/icons.js';
import { pageUrl } from '../lib/paths.js';
import { formatTime } from '../shared/time.js';
import { eventPhase, estimateHeatTimes, clock, heatPoints } from '../shared/screen.js';
import { heatTitle } from '../screen/views.js';
import { buildPlan, liveDelay, planningTeamCount } from '../shared/timetable.js';

const root = document.getElementById('app');
const number = Number(new URLSearchParams(location.search).get('team') ?? location.pathname.split('/').pop());
let state = null;
let live = true;

function render() {
  if (!state) return;
  const team = state.teams.find((x) => x.number === number);
  const liveEl = h('span', { class: `tp-live ${live ? '' : 'off'}` }, live ? t('team.live') : t('team.offline'));
  const top = h('header', { class: 'tp-top' }, brand(state.settings.eventName, { href: pageUrl('/') }), liveEl);
  if (!team) {
    replace(root, top, h('div', { class: 'tp-missing' }, h('h1', {}, t('team.notFound')), h('p', { class: 'muted' }, t('team.notFoundHelp', { n: number }))));
    return;
  }
  document.title = `${team.code} · ${team.name}`;
  const s = state;
  const fmt = (ms) => formatTime(ms, s.settings.timeDecimals);
  const phase = eventPhase(s);
  const teamName = (id) => s.teams.find((x) => x.id === id);

  // Position card, depending on where the event is
  const q = s.quali.ranking.find((r) => r.teamId === team.id);
  const st = s.swiss.standings.find((r) => r.teamId === team.id);
  const cls = s.classification.rows.find((r) => r.teamId === team.id);
  let posCard;
  if (phase === 'finished' || phase === 'knockout') {
    posCard = card(phase === 'finished' ? t('team.finalPos') : t('team.position'), cls ? `P${cls.position}` : '—', cls ? t(`ko.howName.${cls.position === 1 && phase === 'finished' ? 'champion' : cls.how}`) : '');
  } else if (phase === 'swiss') {
    posCard = card(t('team.swissPos'), st ? `P${st.position}` : '—', st ? t('team.ptsWins', { p: st.points, w: st.wins }) : '');
  } else {
    posCard = card(t('team.qualiPos'), q && q.runCount ? `P${q.position}` : '—', q?.total != null ? t('team.total', { t: fmt(q.total) }) : q ? t(`quali.group.${q.group}`) : t(`status.${team.status}`));
  }
  const ptsCard = st && st.played ? card(t('team.points'), st.points, t('team.wins', { n: st.wins }))
    : card(t('team.best'), bestTime(s, team.id) != null ? fmt(bestTime(s, team.id)) : '—', t('team.bestHelp'));

  // Next heat (estimated times already include how late the event is running)
  const delay = liveDelay(s, buildPlan(planningTeamCount(s), s.settings));
  const times = estimateHeatTimes(s);
  const pending = s.heats.filter((x) => x.status === 'pending').sort((a, b) => a.orderKey - b.orderKey);
  const idx = pending.findIndex((x) => x.white === team.id || x.black === team.id);
  let nextCard;
  if (idx >= 0) {
    const heat = pending[idx];
    const half = heat.white === team.id ? 'white' : 'black';
    const opp = teamName(half === 'white' ? heat.black : heat.white);
    nextCard = h('div', { class: `tp-card next wide ${half}` },
      h('span', { class: 'k' }, t('team.nextHeat'), ' · ', t(`lane.${half}`)),
      h('span', { class: 'v' }, idx === 0 ? t('team.now') : `~${clock(times.get(heat.id))}`),
      h('span', { class: 's' }, heatTitle(heat), idx > 0 ? ` · ${t('team.heatsBefore', { n: idx })}` : ''),
      h('span', { class: 'vs' }, opp ? [t('race.vs'), ' ', h('span', { class: 'tbar', style: { '--c': opp.color } }), opp.code] : t('team.alone')),
      delay && delay.delayMin >= 3 ? h('span', { class: 's' }, t('team.late', { n: delay.delayMin })) : null);
  } else {
    nextCard = h('div', { class: 'tp-card wide' }, h('span', { class: 'k' }, t('team.nextHeat')), h('span', { class: 's' }, team.withdrawn ? t('status.withdrawn') : t('team.noNext')));
  }

  // Runs, newest first
  const done = s.heats.filter((x) => x.status === 'done' && (x.white === team.id || x.black === team.id))
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const runs = done.map((heat) => {
    const half = heat.white === team.id ? 'white' : 'black';
    const r = heat.runs[half];
    const opp = teamName(half === 'white' ? heat.black : heat.white);
    const pts = heatPoints(s, heat.id).get(team.id);
    const res = r?.status === 'finished'
      ? h('div', { class: `res ${r.colour ?? ''}` }, fmt(r.totalMs), r.penaltyMs ? h('small', {}, t('team.penalty', { raw: fmt(r.rawMs), s: r.penaltyMs / 1000 })) : null)
      : h('div', { class: 'res bad' }, r ? t(`run.status.${r.status}`) : '—', r?.status === 'dnf' ? h('small', {}, t('run.barsShort', { n: r.progress })) : null);
    return h('div', { class: 'tp-run' },
      h('div', { class: 'lbl' }, h('span', { class: `lane lane-${half}` }, t(`lane.${half}Short`)), heatTitle(heat), r?.hindered ? icon('rerun') : null),
      res,
      h('div', { class: 'opp' }, opp ? `${t('race.vs')} ${opp.code}` : t('team.alone'), pts != null ? h('span', { class: 'pts' }, t('screen.ptsEarned', { n: pts })) : null));
  });

  replace(root, top,
    h('div', { class: 'tp-wrap' },
      h('section', { class: 'tp-hero', style: { '--c': team.color } },
        h('div', { class: 'tp-no' }, `#${team.number}`, team.robot ? ` · ${team.robot}` : ''),
        h('div', { class: 'tp-code' }, h('span', { class: 'bar' }), h('b', {}, team.code)),
        h('div', { class: 'tp-name' }, team.name),
        h('div', { class: 'tp-meta' }, [team.university, team.members.join(', ')].filter(Boolean).join(' · '))),
      h('div', { class: 'tp-cards' }, nextCard, posCard, ptsCard),
      h('section', { class: 'tp-sec' }, h('h2', {}, t('team.runs', { n: done.length })), runs.length ? runs : h('p', { class: 'faint' }, t('team.noRuns'))),
      h('footer', { class: 'tp-foot' }, t('team.footer'))));
}

function card(k, v, s) {
  return h('div', { class: 'tp-card' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v), h('span', { class: 's' }, s));
}

function bestTime(s, teamId) {
  let best = null;
  for (const heat of s.heats) {
    if (heat.status !== 'done') continue;
    for (const half of ['white', 'black']) {
      const r = heat.runs[half];
      if (heat[half] === teamId && r?.totalMs != null && !r.hindered && (best == null || r.totalMs < best)) best = r.totalMs;
    }
  }
  return best;
}

async function refresh() {
  try { state = await api.get('/api/state'); live = true; } catch { live = false; }
  render();
}

async function boot() {
  await loadI18n('en');
  await refresh();
  liveUpdates(refresh, (st) => { live = st === 'online'; render(); });
  setInterval(render, 30000); // keep estimated times fresh
}
boot();
