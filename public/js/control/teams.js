// Teams: add, edit, import from CSV, check in, withdraw.
import { h, replace, openModal, confirmDialog, toast } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api, download } from '../lib/api.js';
import { WEB } from '../lib/paths.js';
import { teamChip, statusBadge, icon, callout } from '../lib/ui.js';
import { qrButton, printSheet } from './qr.js';

export function createTeamsTab(app) {
  const search = h('input', { class: 'input', type: 'search', placeholder: t('teams.search'), style: { maxWidth: '260px' }, oninput: () => render() });
  const countEl = h('span', { class: 'muted' });
  const tbody = h('tbody');
  const el = h('section', {},
    h('div', { class: 'page-h' },
      h('h1', {}, t('nav.teams')), countEl, h('span', { class: 'spacer' }), search,
      WEB ? null : h('button', { class: 'btn btn-ghost', onclick: () => printSheet(app, app.state.teams.filter((x) => !x.withdrawn)) }, icon('screen'), t('qr.printAll')),
      h('button', { class: 'btn btn-ghost', onclick: () => app.call(download('/api/teams/template.csv', 'teams-template.csv')) }, icon('download'), t('teams.template')),
      h('button', { class: 'btn', onclick: () => importDialog(app) }, icon('upload'), t('teams.import')),
      h('button', { class: 'btn btn-primary', onclick: () => teamDialog(app, null) }, icon('plus'), t('teams.add'))),
    h('div', { class: 'panel' },
      h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {},
          h('th', {}, t('teams.col.team')), h('th', {}, t('teams.col.name')), h('th', {}, t('teams.col.robot')),
          h('th', {}, t('teams.col.members')), h('th', {}, t('teams.col.university')), h('th', {}, t('teams.col.status')),
          h('th', {}, t('teams.col.checkin')), h('th', { class: 'r' }, ''))),
        tbody)));

  function render() {
    const s = app.state;
    const q = search.value.trim().toLowerCase();
    const teams = s.teams.filter((tm) => !q || [tm.name, tm.code, tm.robot, tm.university, String(tm.number), ...tm.members].join(' ').toLowerCase().includes(q));
    const active = s.teams.filter((x) => !x.withdrawn).length;
    countEl.textContent = t('teams.count', { n: active, total: s.teams.length });
    replace(tbody, teams.length ? teams.map((tm) => h('tr', { class: tm.withdrawn ? 'withdrawn' : '' },
      h('td', {}, teamChip(tm)),
      h('td', {}, h('span', { style: { fontWeight: 600 } }, tm.name), tm.notes ? h('div', { class: 'faint', style: { fontSize: '12px' } }, icon('edit'), ' ', tm.notes.slice(0, 80)) : null),
      h('td', {}, tm.robot || h('span', { class: 'faint' }, '—')),
      h('td', { class: 'muted' }, tm.members.map((m, i) => (i === 0 ? m : `, ${m}`))),
      h('td', { class: 'muted' }, tm.university),
      h('td', {}, statusBadge(tm.status)),
      h('td', {}, tm.withdrawn ? null : h('button', {
        class: 'toggle', 'aria-pressed': String(tm.checkedIn),
        onclick: () => app.call(api.post(`/api/teams/${tm.id}/checkin`, { checkedIn: !tm.checkedIn })),
      }, h('span', { class: 'box' }, tm.checkedIn ? icon('check') : ''), tm.checkedIn ? t('teams.checkedIn') : t('teams.checkIn'))),
      h('td', { class: 'r' }, h('div', { class: 'row', style: { justifyContent: 'flex-end', gap: '4px' } },
        qrButton(app, tm),
        h('button', { class: 'btn btn-sm', onclick: () => teamDialog(app, tm) }, icon('edit'), t('common.edit')),
        tm.withdrawn
          ? h('button', { class: 'btn btn-sm btn-ghost', onclick: () => withdraw(app, tm, false) }, t('teams.reinstate'))
          : h('button', { class: 'btn btn-sm btn-ghost', onclick: () => withdraw(app, tm, true) }, t('teams.withdraw')))),
    )) : h('tr', {}, h('td', { colspan: 8 }, h('div', { class: 'empty' }, s.teams.length ? t('teams.noMatch') : t('teams.empty')))));
  }

  return { el, update: render };
}

async function withdraw(app, team, withdrawn) {
  const ok = await confirmDialog(withdrawn ? t('teams.withdrawConfirm', { name: team.name }) : t('teams.reinstateConfirm', { name: team.name }), { danger: withdrawn, ok: withdrawn ? t('teams.withdraw') : t('teams.reinstate') });
  if (!ok) return;
  const res = await app.call(api.post(`/api/teams/${team.id}/withdraw`, { withdrawn }));
  if (res && withdrawn) toast(t('teams.withdrawn', { n: res.removedFromHeats }), 'success');
}

function teamDialog(app, team) {
  const isNew = !team;
  const v = team ?? { number: '', name: '', code: '', color: '', robot: '', university: '', members: [], notes: '' };
  const f = {
    number: h('input', { class: 'input', type: 'number', min: 1, max: 999, value: v.number ?? '', placeholder: t('teams.auto') }),
    name: h('input', { class: 'input', value: v.name, maxlength: 60, autofocus: true }),
    code: h('input', { class: 'input', value: v.code, maxlength: 3, placeholder: t('teams.auto'), style: { textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.1em' } }),
    color: h('input', { class: 'input', type: 'color', value: v.color || '#3AB8FF' }),
    robot: h('input', { class: 'input', value: v.robot, maxlength: 60 }),
    university: h('input', { class: 'input', value: v.university, maxlength: 100 }),
    members: h('textarea', { class: 'input', rows: 3, value: v.members.join('\n'), placeholder: t('teams.membersHint') }),
    notes: h('textarea', { class: 'input', rows: 2, value: v.notes ?? '' }),
  };
  let colorTouched = !isNew;
  f.color.addEventListener('input', () => { colorTouched = true; });
  const field = (key, input, wide) => h('label', { class: `field ${wide ? 'wide' : ''}` }, h('span', {}, t(`teams.field.${key}`)), input);
  openModal({
    title: isNew ? t('teams.add') : t('teams.editTitle', { name: team.name }),
    wide: true,
    content: h('form', { class: 'form-grid', onsubmit: (e) => e.preventDefault() },
      field('number', f.number), field('name', f.name), field('code', f.code), field('color', f.color),
      field('robot', f.robot), field('university', f.university), field('members', f.members, true), field('notes', f.notes, true)),
    actions: [
      !isNew && { label: t('common.delete'), kind: 'danger', onClick: async (close) => {
        if (!(await confirmDialog(t('teams.deleteConfirm', { name: team.name }), { danger: true, ok: t('common.delete') }))) return;
        if (await app.call(api.del(`/api/teams/${team.id}`), t('teams.deleted'))) close();
      } },
      { label: t('common.cancel'), onClick: (close) => close() },
      { label: t('common.save'), kind: 'primary', onClick: async (close) => {
        const body = {
          number: f.number.value, name: f.name.value, code: f.code.value, color: colorTouched ? f.color.value : '',
          robot: f.robot.value, university: f.university.value, members: f.members.value.split('\n'), notes: f.notes.value,
        };
        const res = isNew
          ? await app.call(api.post('/api/teams', body), t('teams.saved'))
          : await app.call(api.put(`/api/teams/${team.id}`, { ...body, version: team.version }), t('teams.saved'));
        if (res) close();
      } },
    ].filter(Boolean),
  });
}

function importDialog(app) {
  const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', class: 'input' });
  const text = h('textarea', { class: 'input', rows: 8, placeholder: 'number,name,code,color,robot,university,member1,member2,member3,notes' });
  const preview = h('div');
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (f) text.value = await f.text();
  });
  const check = async () => {
    try {
      const res = await api.post('/api/teams/import', { csv: text.value, dryRun: true });
      replace(preview,
        res.errors.length ? callout('error', h('strong', {}, t('teams.importErrors', { n: res.errors.length })),
          h('ul', {}, res.errors.map((e) => h('li', {}, t('teams.importLine', { line: e.line }), ' ', e.name ? `(${e.name}) ` : '', e.message)))) : null,
        h('p', {}, t('teams.importReady', { n: res.preview.length })),
        h('table', { class: 'tbl' }, h('tbody', {}, res.preview.map((p) => h('tr', {},
          h('td', {}, teamChip(p)), h('td', {}, p.name), h('td', { class: 'muted' }, p.robot), h('td', { class: 'muted' }, p.members.join(', ')), h('td', { class: 'muted' }, p.university))))));
      return res;
    } catch (e) {
      replace(preview, callout('error', e.message));
      return null;
    }
  };
  openModal({
    title: t('teams.import'),
    wide: true,
    content: h('div', { class: 'stack' }, h('p', { class: 'muted', style: { margin: 0 } }, t('teams.importHelp')), file, text, preview),
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      { label: t('teams.check'), onClick: check },
      { label: t('teams.importNow'), kind: 'primary', onClick: async (close) => {
        const res = await check();
        if (!res || res.errors.length || !res.preview.length) return;
        if (await app.call(api.post('/api/teams/import', { csv: text.value }), t('teams.imported', { n: res.preview.length }))) close();
      } },
    ],
  });
}
