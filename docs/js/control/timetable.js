// Timetable tab: the two-day plan, the round-count suggestion, and how the event is running against the plan.
import { h, replace } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { icon, callout, teamChip, heatLabel } from '../lib/ui.js';
import { pageUrl } from '../lib/paths.js';
import { buildPlan, suggestRounds, fmtMin, planningTeamCount, plannedHeatTimes, liveDelay, estimateHeatTimes, blockKeyOf } from '../shared/timetable.js';
import { clock } from '../shared/screen.js';
import { blockName } from '../lib/blocks.js';

export function createTimetableTab(app) {
  let teamsOverride = null;
  const teamsInput = h('input', { class: 'input num', type: 'number', min: 2, max: 200, style: { width: '90px' } });
  teamsInput.addEventListener('change', () => { teamsOverride = Number(teamsInput.value) || null; render(); });
  const status = h('div');
  const days = h('div', { class: 'tt-days' });
  const suggest = h('div');
  const nextBody = h('tbody');

  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.timetable')), h('span', { class: 'muted' }, t('timetable.help')), h('span', { class: 'spacer' }),
      h('label', { class: 'row', style: { gap: '8px' } }, h('span', { class: 'label' }, t('timetable.planFor')), teamsInput, h('span', { class: 'muted' }, t('timetable.teams'))),
      h('a', { class: 'btn btn-ghost', href: '#settings' }, icon('edit'), t('timetable.editTimes')),
      h('button', { class: 'btn', onclick: () => window.open(pageUrl(`/print?what=timetable&teams=${currentTeams()}`), '_blank') }, icon('download'), t('timetable.print'))),
    status,
    h('div', { class: 'tt-grid' },
      days,
      h('div', { class: 'stack', style: { gap: '16px' } },
        h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h2', {}, t('timetable.suggestion'))), h('div', { class: 'panel-b' }, suggest)),
        h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h2', {}, t('timetable.next'))),
          h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', {}, t('quali.col.heat')), h('th', { class: 'r' }, t('timetable.planned')), h('th', { class: 'r' }, t('timetable.estimated')))), nextBody)))));

  const currentTeams = () => teamsOverride ?? planningTeamCount(app.state);

  function render() {
    const s = app.state;
    const n = currentTeams();
    if (document.activeElement !== teamsInput) teamsInput.value = n;
    const plan = buildPlan(n, s.settings);
    const delay = liveDelay(s, plan);
    replace(status, delayCallout(delay));
    status.style.marginBottom = status.firstChild ? 'var(--s4)' : '';

    // Progress per block, from the heats actually generated
    const progress = new Map();
    for (const heat of s.heats) {
      if (heat.status === 'cancelled') continue;
      const k = blockKeyOf(heat);
      const p = progress.get(k) ?? { done: 0, total: 0 };
      p.total++;
      if (heat.status === 'done') p.done++;
      progress.set(k, p);
    }
    const currentKey = s.queue.current ? blockKeyOf(s.heats.find((x) => x.id === s.queue.current)) : null;

    replace(days, [1, 2].map((day) => {
      const d = plan.days[day];
      return h('div', { class: 'panel' },
        h('div', { class: 'panel-h' }, h('h2', {}, t(`timetable.day${day}`)), h('span', { class: 'spacer' }),
          d.overrunMin
            ? h('span', { class: 'status warn' }, icon('alert'), t('timetable.overrun', { n: d.overrunMin }))
            : h('span', { class: 'status ok' }, icon('check'), t('timetable.endsAt', { time: fmtMin(d.end) }))),
        h('table', { class: 'tbl' }, h('tbody', {}, plan.blocks.filter((b) => b.day === day).map((b) => {
          const p = progress.get(b.key);
          return h('tr', { class: `tt-row tt-${b.kind} ${b.key === currentKey ? 'now' : ''}` },
            h('td', { class: 'num', style: { whiteSpace: 'nowrap', width: '120px' } }, `${fmtMin(b.start)}–${fmtMin(b.end)}`),
            h('td', {}, h('strong', {}, blockName(b)), b.estimate ? h('span', { class: 'faint', style: { fontSize: '12px' } }, ' · ', t('timetable.estimate')) : null,
              b.lunchAt != null ? h('div', { class: 'faint', style: { fontSize: '12px' } }, t('timetable.pausedForLunch', { time: fmtMin(b.lunchAt) })) : null),
            h('td', { class: 'r muted' }, b.heats ? t('timetable.heats', { n: b.heats }) : t('timetable.minutes', { n: b.minutes })),
            h('td', { class: 'r' }, p ? h('span', { class: `status ${p.done === p.total ? 'ok' : ''}` }, icon(p.done === p.total ? 'check' : 'progress'), `${p.done}/${p.total}`) : null));
        }))));
    }));

    // Suggestion for this team count
    const sug = suggestRounds(n, s.settings);
    const currentRounds = plan.swissRounds;
    replace(suggest, h('div', { class: 'stack' },
      h('p', { style: { margin: 0 } }, t('timetable.suggestText', { n, rounds: sug.swissRounds, c: sug.roundC ? t('timetable.withC') : t('timetable.withoutC'), end: s.settings.dayEnd })),
      !sug.day1Fits || !sug.day2Fits ? callout('warn', t('timetable.tooLong')) : null,
      h('div', { class: 'row wrap' },
        sug.swissRounds !== currentRounds
          ? h('button', { class: 'btn btn-primary btn-sm', onclick: () => app.call(api.put('/api/settings', { swissRounds: sug.swissRounds }), t('swiss.roundsSet', { n: sug.swissRounds })) }, t('timetable.useRounds', { n: sug.swissRounds }))
          : h('span', { class: 'status ok' }, icon('check'), t('timetable.roundsMatch', { n: currentRounds })),
        sug.roundC !== plan.roundC
          ? h('button', { class: 'btn btn-sm', onclick: () => app.call(api.put('/api/settings', { qualiRoundC: sug.roundC ? 'yes' : 'no' }), t('settings.saved')) }, sug.roundC ? t('timetable.addC') : t('timetable.dropC'))
          : null)));

    // Next heats: planned vs estimated
    const planned = plannedHeatTimes(s, plan);
    const eta = estimateHeatTimes(s);
    const pending = s.heats.filter((x) => x.status === 'pending').sort((a, b) => a.orderKey - b.orderKey).slice(0, 10);
    replace(nextBody, pending.length ? pending.map((x) => {
      const p = planned.get(x.id);
      const e = eta.get(x.id);
      const late = p && e ? Math.round(e.getHours() * 60 + e.getMinutes() - p.min) : null;
      return h('tr', {},
        h('td', {}, h('div', { style: { fontSize: '12px' }, class: 'faint' }, heatLabel(x)),
          h('div', { class: 'row', style: { gap: '6px' } }, teamChip(app.team(x.white)), h('span', { class: 'faint' }, t('race.vs')), teamChip(app.team(x.black)))),
        h('td', { class: 'r num muted' }, p ? fmtMin(p.min) : '—'),
        h('td', { class: 'r num' }, e ? clock(e) : '—', late != null && Math.abs(late) >= 3 ? h('div', { class: late > 0 ? 'late' : 'early', style: { fontSize: '12px' } }, late > 0 ? `+${late} min` : `${late} min`) : null));
    }) : h('tr', {}, h('td', { colspan: 3 }, h('div', { class: 'empty' }, t('race.queueEmpty')))));
  }

  return { el, update: render, onShow: render };
}

/** "Running 12 min late" / "On time" / "8 min ahead". */
export function delayCallout(delay) {
  if (!delay) return null;
  const d = delay.delayMin;
  if (d >= 3) return callout('warn', h('strong', {}, t('timetable.late', { n: d })), ' ', t('timetable.lateHelp', { time: fmtMin(delay.plannedMin) }));
  if (d <= -3) return callout('ok', h('strong', {}, t('timetable.ahead', { n: -d })));
  return callout('ok', h('strong', {}, t('timetable.onTime')));
}
