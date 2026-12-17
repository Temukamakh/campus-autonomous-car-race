// Public team page (/team/<race number>): runs, position, points, next heat with estimated time. Read-only, live.
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { api, liveUpdates } from '../lib/api.js';
import { publicHeader } from '../public/nav.js';
import { icon } from '../lib/icons.js';
import { pageUrl } from '../lib/paths.js';
import { formatTime } from '../shared/time.js';
import { eventPhase, estimateHeatTimes, clock, heatPoints } from '../shared/screen.js';
import { heatTitle } from '../screen/views.js';
import { buildPlan, liveDelay, planningTeamCount } from '../shared/timetable.js';

const UNI_KA = { 'Agrarian University': 'აგრარული უნივერსიტეტი', 'Free University': 'თავისუფალი უნივერსიტეტი' };
const uniLabel = (u) => UNI_KA[u] ?? u;
const uniClass = (u) => {
  const s = String(u ?? '').toLowerCase();
  if (s.includes('agrarian') || s.includes('აგრარ')) return 'uni-agrarian';
  if (s.includes('free') || s.includes('თავისუფ')) return 'uni-free';
  return '';
};

const root = document.getElementById('app');
const number = Number(new URLSearchParams(location.search).get('team') ?? location.pathname.split('/').pop());
let state = null;
let live = true;

function render() {
  if (!state) return;
  const team = state.teams.find((x) => x.number === number);
  const top = publicHeader(state.settings.eventName, null, live);
  if (!team) {
    replace(root, ...top, h('div', { class: 'tp-missing' }, h('h1', {}, t('team.notFound')), h('p', { class: 'muted' }, t('team.notFoundHelp', { n: number }))));
    return;
  }
  document.title = `#${team.number} · ${team.name}`;
  const s = state;
  const fmt = (ms) => formatTime(ms, s.settings.timeDecimals);
  const phase = eventPhase(s);
  const teamName = (id) => s.teams.find((x) => x.id === id);

  // Position card, depending on where the event is
  const q = s.quali.ranking.find((r) => r.teamId === team.id);
  const st = s.swiss.standings.find((r) => r.teamId === team.id);
  const grpEntry = s.groups?.generated
    ? Object.entries(s.groups.tables).find(([, rows]) => rows.some((r) => r.teamId === team.id))
    : null;
  const grpName = grpEntry?.[0] ?? null;
  const grpRow = grpEntry?.[1].find((r) => r.teamId === team.id) ?? null;
  const cls = s.classification.rows.find((r) => r.teamId === team.id);
  let posCard;
  if (phase === 'finished' || phase === 'knockout') {
    posCard = stat(phase === 'finished' ? t('team.finalPos') : t('team.position'), cls ? `P${cls.position}` : '—', cls ? t(`ko.howName.${cls.position === 1 && phase === 'finished' ? 'champion' : cls.how}`) : '');
  } else if (grpRow) {
    posCard = stat(t('groups.groupName', { name: grpName }), `P${grpRow.position}`, t('team.ptsWins', { p: grpRow.points, w: grpRow.wins }));
  } else if (phase === 'swiss') {
    posCard = stat(t('team.swissPos'), st ? `P${st.position}` : '—', st ? t('team.ptsWins', { p: st.points, w: st.wins }) : '');
  } else {
    posCard = stat(t('team.qualiPos'), q && q.runCount ? `P${q.position}` : '—', q?.total != null ? t('team.total', { t: fmt(q.total) }) : q ? t(`quali.group.${q.group}`) : t(`status.${team.status}`));
  }
  const activePts = grpRow?.played ? grpRow : (st && st.played ? st : null);
  const ptsCard = activePts ? stat(t('team.points'), activePts.points, t('team.wins', { n: activePts.wins }))
    : stat(t('team.best'), bestTime(s, team.id) != null ? fmt(bestTime(s, team.id)) : '—', t('team.bestHelp'));

  // Next heat (estimated times already include how late the event is running)
  const delay = liveDelay(s, buildPlan(planningTeamCount(s), s.settings));
  const times = estimateHeatTimes(s);
  const pending = s.heats.filter((x) => x.status === 'pending').sort((a, b) => a.orderKey - b.orderKey);
  const idx = pending.findIndex((x) => x.white === team.id || x.black === team.id);
  let nextBlock;
  if (idx >= 0) {
    const heat = pending[idx];
    const half = heat.white === team.id ? 'white' : 'black';
    const opp = teamName(half === 'white' ? heat.black : heat.white);
    nextBlock = h('div', { class: `tp-next ${half}` },
      h('div', { class: 'tp-next-top' },
        h('span', { class: 'tp-k' }, t('team.nextHeat'), ' · ', t(`lane.${half}`)),
        h('span', { class: 'tp-next-meta' }, heatTitle(heat), idx > 0 ? ` · ${t('team.heatsBefore', { n: idx })}` : '')),
      h('div', { class: 'tp-next-main' },
        h('span', { class: 'tp-next-time' }, idx === 0 ? t('team.now') : `~${clock(times.get(heat.id))}`),
        h('span', { class: 'tp-next-vs' }, opp ? [t('race.vs'), ' ', h('span', { class: 'tbar', style: { '--c': opp.color } }), opp.name] : t('team.alone'))),
      delay && delay.delayMin >= 3 ? h('div', { class: 'tp-next-late' }, t('team.late', { n: delay.delayMin })) : null);
  } else {
    nextBlock = h('div', { class: 'tp-next idle' },
      h('span', { class: 'tp-k' }, t('team.nextHeat')),
      h('span', { class: 'tp-next-empty' }, team.withdrawn ? t('status.withdrawn') : t('team.noNext')));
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

  const uCls = ['tl-uni', uniClass(team.university)].filter(Boolean).join(' ');
  replace(root, ...top,
    h('div', { class: 'tp-wrap' },
      h('a', { class: 'tp-back', href: pageUrl('/teams') }, '← ', t('teamList.title')),
      h('header', { class: 'tp-hero', style: { '--c': team.color } },
        h('div', { class: 'tp-title-row' },
          h('span', { class: 'tp-num' }, `#${team.number}`),
          h('h1', { class: 'tp-name' }, team.name)),
        h('div', { class: 'tp-sub' },
          team.university ? h('span', { class: uCls }, uniLabel(team.university)) : null,
          team.members.length ? h('span', { class: 'tp-roster' }, team.members.join(' · ')) : null,
          team.robot ? h('span', { class: 'tp-robot' }, team.robot) : null)),
      nextBlock,
      h('div', { class: 'tp-stats' }, posCard, ptsCard),
      h('section', { class: 'tp-sec' },
        h('h2', {}, t('team.runs', { n: done.length })),
        runs.length ? h('div', { class: 'tp-runs' }, runs) : h('p', { class: 'tp-empty' }, t('team.noRuns'))),
      h('footer', { class: 'tp-foot' }, t('team.footer'))));
}

function stat(k, v, s) {
  return h('div', { class: 'tp-stat' }, h('span', { class: 'tp-k' }, k), h('span', { class: 'tp-v' }, v), h('span', { class: 'tp-s' }, s));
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
  await loadI18n('ka');
  await refresh();
  liveUpdates(refresh, (st) => { live = st === 'online'; render(); });
  setInterval(render, 30000); // keep estimated times fresh
}
boot();
