// Audit log: who changed what, and when. Corrections show the before/after values.
import { h, replace } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { icon } from '../lib/icons.js';

export function createAuditTab(app) {
  const search = h('input', { class: 'input', type: 'search', placeholder: t('audit.search'), style: { maxWidth: '300px' }, oninput: () => render() });
  const tbody = h('tbody');
  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.audit')), h('span', { class: 'muted' }, t('audit.help')), h('span', { class: 'spacer' }), search),
    h('div', { class: 'panel' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, t('audit.when')), h('th', {}, t('audit.who')), h('th', {}, t('audit.what')))),
      tbody)));

  function render() {
    const q = search.value.trim().toLowerCase();
    const rows = (app.state.audit ?? []).filter((a) => !q || `${a.operator} ${a.summary} ${a.action}`.toLowerCase().includes(q));
    replace(tbody, rows.length ? rows.map((a) => h('tr', {},
      h('td', { class: 'num muted', style: { whiteSpace: 'nowrap' } }, new Date(a.at).toLocaleString()),
      h('td', {}, a.operator),
      h('td', {},
        h('div', {}, a.action.endsWith('correct') ? h('span', { class: 'badge warn' }, icon('edit'), t('audit.correction')) : null, ' ', a.summary),
        a.before || (a.after && a.action !== 'team.import')
          ? h('details', {}, h('summary', { class: 'faint', style: { cursor: 'pointer', fontSize: '12px' } }, t('audit.details')),
            a.before ? [h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '6px' } }, t('audit.before')), h('pre', { class: 'audit-json' }, JSON.stringify(a.before, null, 2))] : null,
            a.after ? [h('div', { class: 'faint', style: { fontSize: '12px', marginTop: '6px' } }, t('audit.after')), h('pre', { class: 'audit-json' }, JSON.stringify(a.after, null, 2))] : null)
          : null)))
      : h('tr', {}, h('td', { colspan: 3 }, h('div', { class: 'empty' }, t('audit.empty')))));
  }
  return { el, update: render };
}
