// Knockout: generate from the Swiss standings, bracket with two-race matches, final classification and awards.
import { h, replace, openModal, confirmDialog } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { teamChip, fmt, icon, callout } from '../lib/ui.js';

const COLUMNS = { 16: [['R16'], ['QF'], ['SF'], ['F', '3P']], 8: [['QF'], ['SF'], ['F', '3P']], 4: [['SF'], ['F', '3P']], 2: [['F']] };

export function createKnockoutTab(app) {
  const head = h('div', { class: 'row wrap' });
  const info = h('div');
  const bracket = h('div', { class: 'bracket' });
  const clsBody = h('tbody');
  const awards = h('div', { class: 'awards' });
  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.knockout')), head),
    info,
    bracket,
    h('div', { class: 'ko-bottom' },
      h('div', { class: 'panel' },
        h('div', { class: 'panel-h' }, h('h2', {}, t('ko.classification')), h('span', { class: 'spacer' }), h('span', { id: 'cls-state' })),
        h('div', { style: { maxHeight: '520px', overflow: 'auto' } }, h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', { class: 'r' }, t('quali.col.pos')), h('th', {}, t('quali.col.team')), h('th', {}, t('ko.how')), h('th', { class: 'r' }, t('ko.swissPos')))),
          clsBody))),
      h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h2', {}, t('ko.awards'))), awards)));

  function render() {
    const s = app.state;
    const ko = s.ko;
    const anyResult = ko.matches.some((m) => m.races.some((r) => app.heat(r.heatId)?.status === 'done'));
    replace(head,
      h('span', { class: 'muted' }, ko.generated ? t('ko.sizeInfo', { n: ko.size }) : t('ko.sizeWillBe', { n: ko.size })),
      h('span', { class: 'spacer' }),
      ko.generated && !anyResult ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => discard(app) }, t('quali.discard')) : null,
      !ko.generated ? h('button', { class: `btn ${ko.blocker ? '' : 'btn-primary'}`, disabled: !!ko.blocker, onclick: () => generate(app) }, t('ko.generate', { n: ko.size })) : null);
    replace(info, !ko.generated && ko.blocker ? callout('', ko.blocker) : null);
    info.style.marginBottom = info.firstChild ? 'var(--s4)' : '';

    // Bracket
    const cols = COLUMNS[ko.size] ?? [];
    replace(bracket, ko.generated
      ? cols.map((rounds) => h('div', { class: 'bracket-col' },
        h('h3', {}, rounds.map((r) => t(`ko.roundName.${r}`)).join(' · ')),
        h('div', { class: 'bracket-matches' },
          ko.matches.filter((m) => rounds.includes(m.round)).sort((a, b) => rounds.indexOf(a.round) - rounds.indexOf(b.round) || a.index - b.index).map((m) => matchCard(app, m)))))
      : h('div', { class: 'panel empty' }, t('ko.notYet')));

    // Classification
    const cls = s.classification;
    document.getElementById('cls-state')?.replaceChildren(h('span', { class: `status ${cls.complete ? 'ok' : 'warn'}` }, icon(cls.complete ? 'check' : 'progress'), cls.complete ? t('ko.final') : t('ko.provisional')));
    replace(clsBody, cls.rows.map((r) => h('tr', { class: r.withdrawn ? 'withdrawn' : '' },
      h('td', { class: 'r' }, h('span', { class: 'rank-pos' }, r.position)),
      h('td', {}, teamChip(app.team(r.teamId), { name: true })),
      h('td', { class: 'muted' }, t(`ko.howName.${r.position === 1 && r.how === 'final' && cls.complete ? 'champion' : r.how}`)),
      h('td', { class: 'r num muted' }, r.swissPosition))));

    // Awards
    const a = s.awards;
    const award = (ic, title, body, cls2 = '') => h('div', { class: `award ${cls2}` }, h('div', { class: 'award-ico' }, icon(ic)), h('div', {}, h('div', { class: 'award-t' }, title), body));
    replace(awards,
      award('star', t('ko.award.fastest'), a.fastestRun
        ? h('div', { class: 'row wrap' }, teamChip(app.team(a.fastestRun.teamId), { name: true }), h('strong', { class: 'num t-purple', style: { fontSize: '20px' } }, fmt(a.fastestRun.totalMs, s.settings)),
          h('span', { class: 'faint' }, t(`stage.${a.fastestRun.stage}`), ' · ', t(`lane.${a.fastestRun.half}`)))
        : h('span', { class: 'faint' }, '—'), 'purple'),
      award('flag', t('ko.award.qualifier'), a.bestQualifier ? teamChip(app.team(a.bestQualifier.teamId), { name: true }) : h('span', { class: 'faint' }, t('ko.award.notPublished'))),
      award('trophy', t('ko.award.points'), a.mostSwissPoints
        ? h('div', { class: 'row wrap' }, a.mostSwissPoints.teamIds.map((id) => teamChip(app.team(id), { name: a.mostSwissPoints.teamIds.length === 1 })), h('strong', { class: 'num' }, t('ko.award.pts', { n: a.mostSwissPoints.points })))
        : h('span', { class: 'faint' }, '—')));
  }

  return { el, update: render };
}

function matchCard(app, m) {
  const s = app.state;
  const heats = m.races.map((r) => app.heat(r.heatId)).filter(Boolean);
  const decided = m.outcome.decided;
  const runOf = (heat, teamId) => {
    if (!heat) return null;
    const half = heat.white === teamId ? 'white' : heat.black === teamId ? 'black' : null;
    return half ? { half, run: heat.runs[half], done: heat.status === 'done' } : null;
  };
  const raceCell = (heat, teamId) => {
    const x = runOf(heat, teamId);
    if (!x) return h('td', { class: 'faint' }, '—');
    const lane = h('span', { class: `lane-dot ${x.half}`, title: t(`lane.${x.half}`) });
    if (!x.done || !x.run) return h('td', { class: 'faint' }, lane, ' ·');
    const r = x.run;
    return h('td', { class: 'num' }, lane, ' ', r.status === 'finished' ? fmt(r.totalMs, s.settings) : t(`run.status.${r.status}`));
  };
  const single = !!s.ko.singleRace;
  const row = (teamId, seed, side) => {
    const team = app.team(teamId);
    const isWinner = decided && m.winnerId === teamId;
    const idx = side === 'a' ? 0 : 1;
    return h('tr', { class: isWinner ? 'winner' : decided ? 'loser' : '' },
      h('td', { class: 'seed num' }, seed ?? ''),
      h('td', {}, team ? teamChip(team) : h('span', { class: 'faint' }, t('ko.tbd'))),
      raceCell(heats[0], teamId),
      single ? null : raceCell(heats[1], teamId),
      single ? null : h('td', { class: 'num r' }, m.outcome.racesDone || decided ? h('strong', {}, m.outcome.totals?.[idx] ? fmt(m.outcome.totals[idx], s.settings) : '') : ''),
      h('td', { class: 'won' }, isWinner ? icon('check', { label: t('ko.winner') }) : null));
  };
  const swappable = single
    ? (heats[0]?.status === 'pending' && heats[0].white != null && heats[0].black != null)
    : (heats[0]?.status === 'pending' && heats[1]?.status === 'pending' && heats[0].white != null && heats[0].black != null);
  const title = ['R16', 'QF', 'SF'].includes(m.round) ? `${t(`ko.roundName.${m.round}`)} ${m.index}` : t(`ko.roundName.${m.round}`);
  return h('div', { class: `panel match ${m.round === 'F' ? 'final' : ''}` },
    h('div', { class: 'match-h' }, h('strong', {}, title), h('span', { class: 'spacer' }),
      decided ? h('span', { class: 'why' }, t(`ko.reason.${m.outcome.reason}`)) : null),
    h('table', { class: 'tbl match-tbl' },
      h('thead', {}, h('tr', {}, h('th'), h('th'), h('th', {}, single ? t('ko.duel') : t('ko.race1')), single ? null : h('th', {}, t('ko.race2')), single ? null : h('th', { class: 'r' }, t('ko.total')), h('th'))),
      h('tbody', {}, row(m.teamA, m.seedA, 'a'), row(m.teamB, m.seedB, 'b'))),
    heats.length ? h('div', { class: 'row wrap match-f' },
      heats.map((heat, i) => heat.status !== 'cancelled'
        ? h('button', { class: `btn btn-sm ${heat.status === 'done' ? 'btn-ghost' : ''}`, onclick: () => app.editHeat(heat.id) }, heat.status === 'done' ? t('ko.correctRace', { n: i + 1 }) : t('ko.enterRace', { n: i + 1 }))
        : null),
      swappable ? h('button', { class: 'btn btn-sm btn-ghost', title: t('ko.swapHelp'), onclick: () => app.call(api.post(`/api/heats/${heats[0].id}/swap`, { version: heats[0].version }), t('swiss.swapped')) }, icon('swap'), t('swiss.swap')) : null)
      : null);
}

async function generate(app) {
  let preview;
  try { preview = await api.post('/api/ko/preview'); } catch (e) { await app.call(Promise.reject(e)); return; }
  openModal({
    title: t('ko.previewTitle', { n: preview.size }),
    wide: true,
    content: h('div', { class: 'stack' },
      h('p', { class: 'muted', style: { margin: 0 } }, t('ko.previewHelp')),
      h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, t('ko.seed')), h('th', {}, t('quali.col.team')), h('th', { class: 'r' }, t('swiss.col.points')))),
        h('tbody', {}, preview.seeds.map((x, i) => h('tr', {}, h('td', { class: 'num' }, i + 1), h('td', {}, teamChip(app.team(x.teamId), { name: true })), h('td', { class: 'r num' }, x.points))))),
      h('h3', { style: { fontSize: '18px' } }, t('ko.firstRound')),
      h('ul', { style: { margin: 0 } }, preview.matches.map((m) => h('li', {}, `${t(`ko.roundName.${m.round}`)}: `, `(${m.seedA}) `, teamChip(app.team(m.a)), ` ${t('race.vs')} (${m.seedB}) `, teamChip(app.team(m.b)))))),
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      { label: t('ko.confirm'), kind: 'primary', onClick: async (close) => {
        if (await app.call(api.post('/api/ko', { seeds: preview.seeds.map((x) => x.teamId) }), t('ko.created'))) close();
      } },
    ],
  });
}

async function discard(app) {
  if (!(await confirmDialog(t('ko.discardConfirm'), { danger: true, ok: t('quali.discard') }))) return;
  await app.call(api.del('/api/ko'), t('quali.discarded'));
}
