// Group stage (6 groups of 5 -> Top 16): generate snake-seeded groups, view standings and group matches.
import { h, replace, openModal, confirmDialog } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { teamChip, laneLabel, runSummary, timeCell, icon, callout } from '../lib/ui.js';
import { heatStatus } from './quali.js';

export function createGroupsTab(app) {
  const head = h('div', { class: 'row wrap' });
  const blocker = h('div');
  const tablesWrap = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '16px' } });
  const groupTabs = h('div', { class: 'seg' });
  const heatBody = h('tbody');
  let viewGroup = null;

  const heatsPanel = h('div', { class: 'panel', style: { marginTop: '16px' } },
    h('div', { class: 'panel-h' }, h('h2', {}, t('groups.matches')), groupTabs),
    h('div', { style: { overflow: 'auto' } }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {},
        h('th', {}, t('quali.col.heat')),
        h('th', {}, laneLabel('white')),
        h('th', {}, t('quali.col.result')),
        h('th', {}, laneLabel('black')),
        h('th', {}, t('quali.col.result')),
        h('th', {}, t('quali.col.status')),
        h('th', {}))),
      heatBody)));

  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.groups')), head),
    blocker,
    tablesWrap,
    heatsPanel);

  function render() {
    const s = app.state;
    const g = s.groups;
    const names = Object.keys(g.tables ?? {});
    const allDone = g.generated && g.heatsTotal > 0 && g.heatsDone === g.heatsTotal;

    replace(head,
      g.generated
        ? h('span', { class: 'muted' }, t('groups.progress', { done: g.heatsDone, total: g.heatsTotal }))
        : h('span', { class: 'muted' }, t('groups.subtitle')),
      h('span', { class: 'spacer' }),
      g.generated && g.heatsDone === 0 && !s.ko.generated
        ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => discard(app) }, t('quali.discard'))
        : null,
      !g.generated
        ? h('button', { class: `btn ${g.blocker ? '' : 'btn-primary'}`, disabled: !!g.blocker, onclick: () => generate(app) }, t('groups.generate'))
        : null);

    replace(blocker, allDone
      ? callout('ok', t('groups.allDone', { n: g.koSize }), ' ', h('a', { href: '#knockout' }, t('nav.knockout')))
      : (!g.generated && g.blocker) ? callout('', g.blocker) : null);
    blocker.style.marginBottom = blocker.firstChild ? 'var(--s4)' : '';

    if (!g.generated) {
      replace(tablesWrap, h('div', { class: 'panel empty', style: { gridColumn: '1 / -1' } }, t('groups.none')));
      heatsPanel.hidden = true;
      return;
    }

    heatsPanel.hidden = false;
    replace(tablesWrap, names.map((name) => {
      const rows = g.tables[name] ?? [];
      return h('div', { class: 'panel' },
        h('div', { class: 'panel-h' }, h('h2', {}, t('groups.groupName', { name }))),
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {},
            h('th', { class: 'r' }, t('quali.col.pos')),
            h('th', {}, t('quali.col.team')),
            h('th', { class: 'r' }, t('groups.col.played')),
            h('th', { class: 'r' }, t('swiss.col.wins')),
            h('th', { class: 'r' }, t('swiss.col.points')),
            h('th', { class: 'r' }, t('swiss.col.best')))),
          h('tbody', {}, rows.map((r) => {
            const team = app.team(r.teamId);
            return h('tr', { class: r.withdrawn ? 'withdrawn' : '', style: r.qualified ? { boxShadow: 'inset 3px 0 0 var(--green)' } : undefined },
              h('td', { class: 'r' }, h('span', { class: 'rank-pos' }, r.position)),
              h('td', {}, teamChip(team, { name: true })),
              h('td', { class: 'r num muted' }, r.played),
              h('td', { class: 'r num' }, r.wins),
              h('td', { class: 'r num' }, h('strong', {}, r.points)),
              h('td', { class: 'r' }, timeCell(r.bestTime, null, s.settings)));
          }))));
    }));

    if (!names.includes(viewGroup)) viewGroup = names[0] ?? null;
    replace(groupTabs, names.map((name) => h('button', {
      type: 'button',
      'aria-pressed': String(name === viewGroup),
      onclick: () => { viewGroup = name; renderHeats(); },
    }, t('groups.groupShort', { name }))));
    renderHeats();
  }

  function renderHeats() {
    const s = app.state;
    const heats = s.heats.filter((x) => x.stage === 'group' && x.round === viewGroup).sort((a, b) => a.orderKey - b.orderKey);
    const cell = (heat, half) => (heat[half] == null
      ? [h('td', { class: 'faint' }, '—'), h('td')]
      : [h('td', {}, teamChip(app.team(heat[half]))), h('td', {}, heat.status === 'done' ? runSummary(heat.runs[half], s.settings) : '')]);

    replace(heatBody, heats.length ? heats.map((heat) => {
      const swappable = heat.kind === 'normal' && heat.status === 'pending' && heat.white != null && heat.black != null;
      return h('tr', { class: heat.status === 'cancelled' ? 'withdrawn' : '' },
        h('td', { class: 'num muted' }, `#${heat.seq}`),
        ...cell(heat, 'white'),
        ...cell(heat, 'black'),
        h('td', {}, heatStatus(heat)),
        h('td', { class: 'r' }, h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
          swappable ? h('button', { class: 'btn btn-sm btn-ghost', title: t('swiss.swap'), onclick: () => app.call(api.post(`/api/heats/${heat.id}/swap`, { version: heat.version }), t('swiss.swapped')) }, icon('swap')) : null,
          heat.status !== 'cancelled' ? h('button', { class: 'btn btn-sm btn-ghost', onclick: () => app.editHeat(heat.id) }, heat.status === 'done' ? t('quali.correct') : t('quali.enter')) : null)));
    }) : h('tr', {}, h('td', { colspan: 7 }, h('div', { class: 'empty' }, t('quali.noHeats')))));
  }

  return { el, update: render };
}

async function generate(app) {
  let preview;
  try { preview = await api.post('/api/groups/preview', { groupCount: 6 }); } catch (e) { await app.call(Promise.reject(e)); return; }
  const names = Object.keys(preview.groups);
  openModal({
    title: t('groups.previewTitle', { n: names.length }),
    wide: true,
    content: h('div', { class: 'stack' },
      h('p', { class: 'muted', style: { margin: 0 } }, t('groups.previewHelp', { heats: preview.heats.length })),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' } },
        names.map((g) => h('div', { class: 'panel', style: { padding: '12px' } },
          h('strong', { style: { display: 'block', marginBottom: '8px' } }, t('groups.groupName', { name: g })),
          h('ol', { style: { margin: 0, paddingLeft: '18px' } },
            preview.groups[g].map((id) => h('li', { style: { marginBottom: '4px' } }, teamChip(app.team(id), { name: true })))))))),
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      { label: t('groups.confirm'), kind: 'primary', onClick: async (close) => {
        if (await app.call(api.post('/api/groups', { groups: preview.groups }), t('groups.created'))) close();
      } },
    ],
  });
}

async function discard(app) {
  if (!(await confirmDialog(t('groups.discardConfirm'), { danger: true, ok: t('quali.discard') }))) return;
  await app.call(api.del('/api/groups'), t('quali.discarded'));
}
