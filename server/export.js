// CSV export of every result (one row per car per heat), for Excel or LibreOffice.
import { runTotalMs, runPenaltyMs } from './domain/runs.js';

const STAGE = { quali: 'Qualifying', swiss: 'Swiss', ko: 'Knockout' };
const sec = (ms) => (ms == null ? '' : (ms / 1000).toFixed(3));

export function resultsCsv(store) {
  const settings = store.settings();
  const teams = new Map(store.teamRows().map((t) => [t.id, t]));
  const heats = new Map(store.heatRows().map((h) => [h.id, h]));
  const points = new Map();
  for (const row of store.swissStandings()) for (const r of row.results) points.set(`${r.heatId}:${row.teamId}`, r.points);
  const header = ['stage', 'round', 'heat', 'race', 'heat type', 'heat status', 'half', 'race number', 'code', 'team', 'result',
    'raw time (s)', 'wall touches', 'stopped in box', 'penalty (s)', 'total (s)', 'bars passed', 'restart used', 'hindered (rerun)',
    'counts', 'swiss points', 'entered at', 'entered by', 'note'];
  const rows = [header];
  const runs = store.runRows().sort((a, b) => {
    const ha = heats.get(a.heatId), hb = heats.get(b.heatId);
    return (ha.orderKey - hb.orderKey) || (a.half === 'white' ? -1 : 1);
  });
  for (const r of runs) {
    const h = heats.get(r.heatId);
    const t = teams.get(r.teamId);
    const isKo = h.stage === 'ko';
    rows.push([
      STAGE[h.stage] ?? h.stage, h.round, isKo ? Math.ceil(h.seq / 2) : h.seq, isKo ? 2 - (h.seq % 2) : '', h.kind, h.status, r.half,
      t?.number ?? '', t?.code ?? '', t?.name ?? '', r.status,
      sec(r.rawMs), r.wallTouches, r.status === 'finished' ? (r.inBox ? 'yes' : 'no') : '', sec(runPenaltyMs(r, settings) || null),
      sec(runTotalMs(r, settings)), r.progress, r.restartUsed ? 'yes' : 'no', r.hindered ? 'yes' : 'no',
      h.status === 'done' && !r.hindered ? 'yes' : 'no', points.get(`${h.id}:${r.teamId}`) ?? '', r.updatedAt, r.updatedBy, r.note ?? '',
    ]);
  }
  // BOM so Excel opens UTF-8 (Georgian names) correctly
  return '﻿' + rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

function csvField(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
