// Shared bits of championship UI: team chips, lane labels, times with timing colours, status, position moves.
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { formatTime, formatGap } from '../shared/time.js';

export { icon };
export const fmt = (ms, settings) => formatTime(ms, settings?.timeDecimals ?? 3);
export const fmtGap = (ms, settings) => formatGap(ms, settings?.timeDecimals ?? 3);

export function teamChip(team, { name = false } = {}) {
  if (!team) return h('span', { class: 'faint' }, '—');
  return h('span', { class: 'chip', title: `#${team.number} ${team.name}` },
    h('span', { class: 'no' }, team.number),
    h('span', { class: 'tbar', style: { '--c': team.color } }),
    h('span', {}, team.code),
    name ? h('span', { class: 'nm' }, team.name) : null,
  );
}

export function laneLabel(half, { short = false } = {}) {
  return h('span', { class: `lane lane-${half}` }, short ? t(`lane.${half}Short`) : t(`lane.${half}`));
}

const TIMING_ICON = { purple: 'star', green: 'up', yellow: 'dot' };
/** A time with its timing colour. The icon + title keep the meaning without colour. */
export function timeCell(ms, colour, settings) {
  if (ms == null) return h('span', { class: 'faint' }, '—');
  return h('span', { class: `t-cell time ${colour ? 't-' + colour : ''}`, title: colour ? t(`timing.${colour}`) : '' },
    colour ? icon(TIMING_ICON[colour]) : null,
    fmt(ms, settings));
}

const STATUS = {
  registered: ['', 'circle'],
  checked_in: ['info', 'dot'],
  failed: ['bad', 'x'],
  passed: ['ok', 'check'],
  withdrawn: ['', 'ban'],
};
/** Team status: a coloured icon with neutral text. */
export function statusBadge(status) {
  const [kind, ic] = STATUS[status] ?? ['', 'circle'];
  return h('span', { class: `status ${kind}` }, icon(ic), t(`status.${status}`));
}

/** Places gained or lost since the previous round. */
export function moveCell(prev, pos) {
  if (prev == null || prev === pos) return null;
  const n = prev - pos;
  return n > 0
    ? h('span', { class: 'move up', title: t('quali.gained', { n }) }, icon('up'), n)
    : h('span', { class: 'move down', title: t('quali.lost', { n: -n }) }, icon('down'), -n);
}

/** One-line description of a run result. */
export function runSummary(run, settings) {
  if (!run) return h('span', { class: 'faint' }, t('run.notEntered'));
  const parts = [];
  if (run.status === 'finished') {
    parts.push(timeCell(run.totalMs, run.colour, settings));
    if (run.penaltyMs) parts.push(h('span', { class: 'faint num', style: { fontSize: '12px' } }, ` ${fmt(run.rawMs, settings)} +${run.penaltyMs / 1000}s`));
  } else {
    parts.push(h('span', { class: `badge ${run.status === 'crossed' ? 'bad' : run.status === 'dns' ? 'dim' : 'warn'}` }, t(`run.status.${run.status}`)));
    if (run.status === 'dnf') parts.push(h('span', { class: 'faint', style: { fontSize: '12px' } }, ` ${t('run.barsShort', { n: run.progress })}`));
  }
  if (run.hindered) parts.push(' ', h('span', { class: 'badge info' }, icon('rerun'), t('run.hindered')));
  if (run.restartUsed) parts.push(' ', h('span', { class: 'badge dim' }, t('run.restart')));
  return h('span', { class: 'row wrap', style: { gap: '4px', display: 'inline-flex' } }, parts);
}

export function heatLabel(heat) {
  if (!heat) return '';
  const stage = t(`stage.${heat.stage}`);
  if (heat.stage === 'ko') {
    const name = t(`ko.roundName.${heat.round}`) + (heat.round === 'QF' || heat.round === 'SF' ? ` ${Math.ceil(heat.seq / 2)}` : '');
    return `${stage} · ${name} · ${t('ko.raceN', { n: 2 - (heat.seq % 2) })}${heat.kind === 'rerun' ? ' · ' + t('heat.rerun') : ''}`;
  }
  const round = heat.stage === 'quali' ? t(`quali.roundName.${heat.round}`) : t('swiss.roundN', { n: heat.round });
  const kind = heat.kind === 'rerun' ? ' · ' + t('heat.rerun') : heat.kind === 'bye' ? ' · ' + t('swiss.bye') : '';
  return `${stage} · ${round} · ${t('heat.n', { n: heat.seq })}${kind}`;
}

/** A callout with an icon. kind: '' | 'warn' | 'error' | 'ok'. */
export function callout(kind, ...children) {
  const ic = { warn: 'alert', error: 'alert', ok: 'check' }[kind] ?? 'info';
  return h('div', { class: `callout ${kind}` }, icon(ic), h('div', {}, children));
}
