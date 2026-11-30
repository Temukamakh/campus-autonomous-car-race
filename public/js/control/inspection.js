// Inspection checklist: pass/fail per item with notes. Only teams that pass everything race.
import { h, replace } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { teamChip, statusBadge, icon } from '../lib/ui.js';

const ITEMS = ['size', 'battery', 'autonomous', 'start_method'];

export function createInspectionTab(app) {
  let selected = null;
  let filter = 'all';
  const list = h('div', { class: 'insp-list' });
  const detail = h('div', { class: 'panel' });
  const filterSeg = h('div', { class: 'seg' }, ['all', 'todo', 'failed', 'passed'].map((f) =>
    h('button', { type: 'button', 'aria-pressed': String(f === filter), onclick: () => { filter = f; render(); } }, t(`inspection.filter.${f}`))));
  const summary = h('span', { class: 'muted' });

  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.inspection')), summary, h('span', { class: 'spacer' }), filterSeg),
    h('div', { class: 'insp-grid' }, h('div', { class: 'panel' }, list), detail));

  const visibleTeams = () => app.state.teams.filter((tm) => !tm.withdrawn && (
    filter === 'all' || (filter === 'passed' && tm.status === 'passed') || (filter === 'failed' && tm.status === 'failed') ||
    (filter === 'todo' && tm.status !== 'passed' && tm.status !== 'failed')));

  function render() {
    const teams = visibleTeams();
    for (const b of filterSeg.children) b.setAttribute('aria-pressed', String(b.textContent === t(`inspection.filter.${filter}`)));
    const all = app.state.teams.filter((x) => !x.withdrawn);
    summary.textContent = t('inspection.summary', { passed: all.filter((x) => x.status === 'passed').length, total: all.length });
    if (!selected || !app.team(selected) || app.team(selected).withdrawn) selected = teams[0]?.id ?? null;
    replace(list, teams.length ? teams.map((tm) => h('button', {
      type: 'button', 'aria-current': String(tm.id === selected), onclick: () => { selected = tm.id; render(); },
    }, teamChip(tm), h('span', { class: 'spacer' }), statusBadge(tm.status))) : h('div', { class: 'empty' }, t('inspection.none')));
    renderDetail();
  }

  function renderDetail() {
    const tm = app.team(selected);
    if (!tm) { replace(detail, h('div', { class: 'empty' }, t('inspection.pick'))); return; }
    const insp = tm.inspection ?? {};
    const set = (item, result, note) => app.call(api.put(`/api/teams/${tm.id}/inspection/${item}`, { result, note }));
    replace(detail,
      h('div', { class: 'panel-h' }, teamChip(tm, { name: true }), h('span', { class: 'spacer' }), statusBadge(tm.status)),
      h('div', { class: 'panel-b' },
        h('div', { class: 'row wrap', style: { marginBottom: '6px' } },
          h('button', { class: 'toggle', 'aria-pressed': String(tm.checkedIn), onclick: () => app.call(api.post(`/api/teams/${tm.id}/checkin`, { checkedIn: !tm.checkedIn })) },
            h('span', { class: 'box' }, tm.checkedIn ? icon('check') : ''), tm.checkedIn ? t('teams.checkedIn') : t('teams.checkIn')),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: async () => { for (const i of ITEMS) if (insp[i]?.result !== 'pass') await set(i, 'pass'); } }, icon('check'), t('inspection.passAll'))),
        ITEMS.map((item) => {
          const cur = insp[item] ?? {};
          const note = h('input', { class: 'input', value: cur.note ?? '', placeholder: t('inspection.note'), onchange: (e) => set(item, cur.result ?? null, e.target.value) });
          return h('div', { class: 'insp-item' },
            h('div', {}, h('h3', {}, t(`inspection.item.${item}`)), h('p', {}, t(`inspection.help.${item}`))),
            h('div', { class: 'seg' },
              h('button', { type: 'button', class: 'pass', 'aria-pressed': String(cur.result === 'pass'), onclick: () => set(item, cur.result === 'pass' ? null : 'pass', note.value) }, icon('check'), t('inspection.pass')),
              h('button', { type: 'button', class: 'fail', 'aria-pressed': String(cur.result === 'fail'), onclick: () => set(item, cur.result === 'fail' ? null : 'fail', note.value) }, icon('x'), t('inspection.fail'))),
            h('div', { class: 'note' }, note, cur.updatedBy ? h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '4px' } }, t('inspection.by', { who: cur.updatedBy, at: new Date(cur.updatedAt).toLocaleTimeString() })) : null));
        })));
  }

  return {
    el,
    update: render,
    onKey(e) {
      if (e.target.closest('input, textarea, select')) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const teams = visibleTeams();
      const i = teams.findIndex((x) => x.id === selected);
      const next = teams[Math.max(0, Math.min(teams.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) { selected = next.id; render(); e.preventDefault(); }
    },
  };
}
