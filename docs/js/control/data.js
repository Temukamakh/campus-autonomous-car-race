// Data tab: exports (CSV, printable sheets) and backups (automatic, download, restore).
import { h, replace, openModal, toast } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api, download, session } from '../lib/api.js';
import { icon, callout } from '../lib/ui.js';
import { WEB, pageUrl } from '../lib/paths.js';

export function createDataTab(app) {
  const pairingSelect = h('select', { class: 'input', style: { maxWidth: '260px' } });
  const backupsBody = h('tbody');
  const folder = h('div', { class: 'faint', style: { fontSize: '13px' } });
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden' });

  const open = (q) => window.open(pageUrl(`/print?${q}`), '_blank');
  const dl = async (url, name) => {
    try { toast(t('data.downloaded', { name: await download(url, name) }), 'success'); } catch (e) { toast(e.message, 'error'); }
  };

  const sheet = (title, help, q) => h('div', { class: 'sheet-row' },
    h('div', {}, h('strong', {}, title), h('div', { class: 'faint', style: { fontSize: '13px' } }, help)),
    h('button', { class: 'btn btn-sm', onclick: () => open(q) }, icon('download'), t('data.open')));

  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.data')), h('span', { class: 'muted' }, t('data.help'))),
    h('div', { class: 'data-grid' },
      h('div', { class: 'stack', style: { gap: '16px' } },
        h('div', { class: 'panel' },
          h('div', { class: 'panel-h' }, h('h2', {}, t('data.exports'))),
          h('div', { class: 'panel-b stack' },
            h('div', { class: 'sheet-row' },
              h('div', {}, h('strong', {}, t('data.csv')), h('div', { class: 'faint', style: { fontSize: '13px' } }, t('data.csvHelp'))),
              h('button', { class: 'btn btn-primary btn-sm', onclick: () => dl('/api/export/results.csv', 'results.csv') }, icon('download'), 'CSV')))),
        h('div', { class: 'panel' },
          h('div', { class: 'panel-h' }, h('h2', {}, t('data.print')), h('span', { class: 'spacer' }), h('span', { class: 'faint', style: { fontSize: '13px' } }, t('data.printHelp'))),
          h('div', { class: 'panel-b stack' },
            sheet(t('print.qualifying'), t('data.sheet.qualifying'), 'what=qualifying'),
            h('div', { class: 'sheet-row' },
              h('div', {}, h('strong', {}, t('data.pairings')), h('div', { class: 'faint', style: { fontSize: '13px' } }, t('data.sheet.pairings'))),
              h('div', { class: 'row' }, pairingSelect, h('button', { class: 'btn btn-sm', onclick: () => pairingSelect.value && open(`what=pairings&${pairingSelect.value}`) }, icon('download'), t('data.open')))),
            sheet(t('print.standings'), t('data.sheet.standings'), 'what=standings'),
            sheet(t('print.classification'), t('data.sheet.classification'), 'what=classification'),
            sheet(t('print.timetable'), t('data.sheet.timetable'), 'what=timetable')))),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-h' }, h('h2', {}, t('data.backups'))),
        h('div', { class: 'panel-b stack' },
          h('p', { class: 'muted', style: { margin: 0 } }, t('data.backupsHelp')),
          h('div', { class: 'row wrap' },
            h('button', { class: 'btn btn-primary', onclick: () => dl('/api/backup', 'backup.json') }, icon('download'), t('data.downloadBackup')),
            h('button', { class: 'btn', onclick: async () => { if (await app.call(api.post('/api/backups'), t('data.saved'))) loadBackups(); } }, t('data.saveNow')),
            h('button', { class: 'btn btn-danger', onclick: () => fileInput.click() }, icon('upload'), t('data.restoreFile')), fileInput,
            WEB ? h('button', { class: 'btn btn-danger', onclick: startEmpty }, icon('trash'), t('web.empty')) : null),
          folder,
          h('div', { style: { maxHeight: '460px', overflow: 'auto' } }, h('table', { class: 'tbl' },
            h('thead', {}, h('tr', {}, h('th', {}, t('data.when')), h('th', {}, t('data.what')), h('th', { class: 'r' }, t('data.size')), h('th'))),
            backupsBody))))));

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { toast(t('data.badFile'), 'error'); return; }
    confirmRestore(app, { data }, f.name);
  });

  /** Browser version: it starts with the registered teams, so offer a clean start too (settings and PIN are kept). */
  async function startEmpty() {
    const data = await app.call(api.get('/api/backup'));
    if (!data) return;
    for (const table of Object.keys(data.tables)) if (table !== 'meta' && table !== 'settings') data.tables[table] = [];
    confirmRestore(app, { data }, t('web.emptyName'));
  }

  async function loadBackups() {
    try {
      const { backups, dir } = await api.get('/api/backups');
      folder.textContent = dir ? t('data.folder', { dir }) : '';
      replace(backupsBody, backups.length ? backups.map((b) => h('tr', {},
        h('td', { class: 'num', style: { whiteSpace: 'nowrap' } }, new Date(b.at).toLocaleString('en-GB')),
        h('td', {}, describe(b.name)),
        h('td', { class: 'r num muted' }, `${Math.max(1, Math.round(b.size / 1024))} KB`),
        h('td', { class: 'r' }, h('div', { class: 'row', style: { justifyContent: 'flex-end', gap: '4px' } },
          h('button', { class: 'btn btn-sm btn-ghost', onclick: () => dl(`/api/backups/${encodeURIComponent(b.name)}`, b.name) }, icon('download')),
          h('button', { class: 'btn btn-sm', onclick: () => confirmRestore(app, { name: b.name }, b.name) }, t('data.restore'))))))
        : h('tr', {}, h('td', { colspan: 4 }, h('div', { class: 'empty' }, t('data.noBackups')))));
    } catch (e) {
      replace(backupsBody, h('tr', {}, h('td', { colspan: 4 }, callout('error', e.message))));
    }
  }

  function render() {
    const s = app.state;
    const opts = [];
    for (const r of s.quali.rounds.filter((x) => x.generated)) opts.push([`stage=quali&round=${r.round}`, `${t('stage.quali')} · ${t(`quali.roundName.${r.round}`)}`]);
    for (const r of s.swiss.rounds.filter((x) => x.generated)) opts.push([`stage=swiss&round=${r.round}`, `${t('stage.swiss')} · ${t('swiss.roundN', { n: r.round })}`]);
    if (s.ko.generated) opts.push(['stage=ko', t('stage.ko')]);
    const keep = pairingSelect.value;
    replace(pairingSelect, opts.length ? opts.map(([v, l]) => h('option', { value: v, selected: v === keep }, l)) : h('option', { value: '' }, t('print.noHeats')));
    if (!keep && opts.length) pairingSelect.value = opts[opts.length - 1][0];
  }

  return { el, update: render, onShow: loadBackups };
}

function describe(name) {
  const label = name.replace(/^\d{8}-\d{6}-/, '').replace(/\.json$/, '');
  return label.replace(/-complete$/, '').split('+').map((x) => {
    let m;
    if ((m = /^quali-(A|B|C|LC)$/.exec(x))) return `${t('stage.quali')} ${t(`quali.roundName.${m[1]}`)}`;
    if (x.startsWith('quali-published')) return t('data.label.published');
    if ((m = /^swiss-(\d+)$/.exec(x))) return `${t('stage.swiss')} ${t('swiss.roundN', { n: m[1] })}`;
    if ((m = /^ko-(QF|SF|3P|F)(\d)$/.exec(x))) return `${t(`ko.roundName.${m[1]}`)}${m[1] === 'QF' || m[1] === 'SF' ? ' ' + m[2] : ''}`;
    return t(`data.label.${x}`) !== `data.label.${x}` ? t(`data.label.${x}`) : x;
  }).join(', ') + (label.endsWith('-complete') ? ' · ' + t('data.done') : '');
}

function confirmRestore(app, body, label) {
  const input = h('input', { class: 'input', placeholder: 'RESTORE', autocomplete: 'off', style: { fontWeight: 700, letterSpacing: '0.1em' } });
  openModal({
    title: t('data.restoreTitle'),
    content: h('div', { class: 'stack' },
      callout('warn', t('data.restoreWarn', { name: label })),
      h('p', { class: 'muted', style: { margin: 0 } }, t('data.restoreHelp')),
      h('label', { class: 'field' }, h('span', {}, t('data.typeRestore')), input)),
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      { label: t('data.restore'), kind: 'danger', onClick: async (close) => {
        if (input.value.trim() !== 'RESTORE') { input.focus(); return; }
        try {
          const res = await api.post('/api/restore', { ...body, confirm: 'RESTORE' });
          close();
          toast(t('data.restored', { teams: res.teams, heats: res.heats }), 'success');
          // Every session was cleared by the restore: sign in again (with the PIN from the backup).
          session.clear();
          setTimeout(() => location.reload(), 1200);
        } catch (e) {
          toast(e.message, 'error');
        }
      } },
    ],
  });
}
