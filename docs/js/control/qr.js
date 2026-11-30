// QR codes for the public team pages. Uses the bundled qrcode-generator (window.qrcode, MIT).
import { h, openModal } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { icon, callout } from '../lib/ui.js';
import { WEB, asset, pageUrl } from '../lib/paths.js';

/** Base address phones can reach: the laptop's Wi-Fi address, not "localhost". */
export function publicBase(app) {
  const here = location.origin;
  const isLocal = /\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(here);
  if (!isLocal) return { url: here, ok: true };
  const lan = app.state.operatorInfo?.lanUrls?.[0];
  return lan ? { url: lan, ok: true } : { url: here, ok: false };
}

export const teamUrl = (app, team) => `${publicBase(app).url}/team/${team.number}`;

/** SVG markup of a QR code for text. */
export function qrSvg(text, cell = 6) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}

export function teamQrDialog(app, team) {
  const url = teamUrl(app, team);
  const base = publicBase(app);
  openModal({
    title: `${team.code} · ${team.name}`,
    content: h('div', { class: 'stack', style: { alignItems: 'center', textAlign: 'center' } },
      !base.ok ? callout('warn', t('qr.noWifi')) : null,
      h('div', { class: 'qr-box', html: qrSvg(url, 8) }),
      h('a', { href: url, target: '_blank', style: { fontSize: '15px' } }, url),
      h('p', { class: 'faint', style: { margin: 0 } }, t('qr.help'))),
    actions: [
      { label: t('common.close'), onClick: (close) => close() },
      { label: t('qr.print'), kind: 'primary', onClick: () => printSheet(app, [team]) },
    ],
  });
}

/** Print one QR card per team (A4, 6 per page). */
export function printSheet(app, teams) {
  const base = publicBase(app);
  const cards = teams.map((team) => {
    const url = teamUrl(app, team);
    return `<div class="card"><div class="top"><span class="bar" style="background:${team.color}"></span><b>${esc(team.code)}</b><span class="no">#${team.number}</span></div>
      <div class="name">${esc(team.name)}</div><div class="qr">${qrSvg(url, 6)}</div><div class="url">${esc(url)}</div>
      <div class="cap">${esc(t('qr.cardCaption'))}</div></div>`;
  }).join('');
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(t('qr.sheetTitle'))}</title>
  <link rel="stylesheet" href="${asset('/fonts/fonts.css')}">
  <style>
    @page { size: A4; margin: 12mm; }
    body { margin: 0; font-family: 'Barlow', sans-serif; color: #000; background: #fff; }
    .note { padding: 8px 0 14px; font-size: 12px; color: #555; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
    .card { border: 1px solid #000; padding: 6mm; break-inside: avoid; display: flex; flex-direction: column; align-items: center; gap: 2mm; }
    .top { display: flex; align-items: center; gap: 3mm; align-self: stretch; }
    .bar { width: 3mm; height: 12mm; transform: skewX(-12deg); }
    .top b { font-family: 'Barlow Condensed', sans-serif; font-weight: 800; font-style: italic; font-size: 34pt; line-height: 1; }
    .no { margin-left: auto; font-weight: 600; color: #555; }
    .name { align-self: stretch; font-weight: 600; font-size: 13pt; }
    .qr svg { width: 52mm; height: 52mm; }
    .url { font-size: 9pt; }
    .cap { font-size: 9pt; color: #555; text-align: center; }
  </style></head><body>
  ${base.ok ? '' : `<div class="note">${esc(t('qr.noWifi'))}</div>`}
  <div class="grid">${cards}</div>
  <script>setTimeout(() => print(), 400);</script></body></html>`);
  w.document.close();
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** In the browser version other devices cannot see this event, so instead of a QR code it opens the page here. */
export const qrButton = (app, team) => (WEB
  ? h('a', { class: 'btn btn-sm btn-ghost', href: pageUrl(`/team/${team.number}`), target: '_blank' }, icon('external'), t('web.teamPage'))
  : h('button', { class: 'btn btn-sm btn-ghost', title: t('qr.title'), 'aria-label': t('qr.title'), onclick: () => teamQrDialog(app, team) }, icon('screen'), 'QR'));
