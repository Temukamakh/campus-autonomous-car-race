// Swiss rounds (day 2): generate the next round with a preview, standings, and each round's pairings.
import { h, replace, openModal, confirmDialog } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { teamChip, laneLabel, runSummary, timeCell, statusBadge, icon, callout, moveCell } from '../lib/ui.js';
import { heatStatus } from './quali.js';

export function createSwissTab(app) {
  const head = h('div', { class: 'row wrap' });
  const blocker = h('div');
  const standingsHead = h('tr');
  const standingsBody = h('tbody');
  const roundTabs = h('div', { class: 'seg' });
  const roundBody = h('tbody');
  const roundActions = h('div', { class: 'row' });
  let viewRound = null;

  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.swiss')), head),
    blocker,
    h('div', { class: 'panel' },
      h('div', { class: 'panel-h' }, h('h2', {}, t('swiss.standings')), h('span', { class: 'spacer' }),
        h('span', { class: 'faint', style: { fontSize: '13px' } }, t('swiss.tiebreaks'))),
      h('div', { style: { overflow: 'auto' } }, h('table', { class: 'tbl' }, h('thead', {}, standingsHead), standingsBody))),
    h('div', { class: 'panel', style: { marginTop: '16px' } },
      h('div', { class: 'panel-h' }, h('h2', {}, t('swiss.pairings')), roundTabs, h('span', { class: 'spacer' }), roundActions),
      h('div', { style: { overflow: 'auto' } }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, t('quali.col.heat')), h('th', {}, laneLabel('white')), h('th', {}, t('quali.col.result')),
          h('th', {}, laneLabel('black')), h('th', {}, t('quali.col.result')), h('th', { class: 'r' }, t('swiss.col.points')), h('th', {}, t('quali.col.status')), h('th', {}))),
        roundBody))));

  function render() {
    const s = app.state;
    const sw = s.swiss;
    const nextRound = sw.generated + 1;

    replace(head,
      h('span', { class: 'muted' }, sw.generated ? t('swiss.roundOf', { n: sw.generated, of: sw.planned }) : t('swiss.plannedRounds', { n: sw.planned })),
      h('span', { class: 'muted' }, '· ', t('swiss.teams', { n: sw.activeCount })),
      h('span', { class: 'spacer' }),
      h('span', { class: 'muted' }, t('swiss.rounds')),
      h('div', { class: 'counter' },
        h('button', { type: 'button', title: t('swiss.fewer'), 'aria-label': t('swiss.fewer'), onclick: () => setRounds(Math.max(sw.generated + (sw.generated % 2), sw.planned - 2, 2)) }, icon('minus')),
        h('output', {}, sw.planned),
        h('button', { type: 'button', title: t('swiss.more'), 'aria-label': t('swiss.more'), onclick: () => setRounds(sw.planned + 2) }, icon('plus'))),
      sw.override
        ? h('button', { class: 'btn btn-sm btn-ghost', onclick: () => setRounds(0) }, t('swiss.useSuggested', { n: sw.suggested }))
        : h('span', { class: 'faint', style: { fontSize: '13px' } }, t('swiss.suggested')),
      h('button', { class: `btn ${sw.blocker ? '' : 'btn-primary'}`, disabled: !!sw.blocker, onclick: () => generate(app) },
        sw.generated >= sw.planned && sw.planned > 0 ? t('swiss.allGenerated') : t('swiss.generate', { n: nextRound })));

    const allDone = sw.generated > 0 && sw.generated >= sw.planned && sw.rounds.every((r) => !r.generated || r.complete);
    replace(blocker, allDone
      ? callout('ok', t('swiss.allDone'), ' ', h('a', { href: '#knockout' }, t('nav.knockout')))
      : sw.blocker
        ? callout('', sw.blocker, !s.quali.published ? [' ', h('a', { href: '#qualifying' }, t('nav.qualifying'))] : null)
        : null);
    blocker.style.marginBottom = blocker.firstChild ? 'var(--s4)' : '';

    // Standings
    const roundsShown = sw.rounds.filter((r) => r.generated).map((r) => r.round);
    replace(standingsHead,
      h('th', { class: 'r' }, t('quali.col.pos')), h('th', {}), h('th', {}, t('quali.col.team')),
      h('th', { class: 'r' }, t('swiss.col.points')), h('th', { class: 'r' }, t('swiss.col.wins')), h('th', { class: 'r', title: t('swiss.buchholzHelp') }, t('swiss.col.buchholz')),
      h('th', { class: 'r' }, t('swiss.col.best')), h('th', { class: 'r' }, t('swiss.col.halves')), h('th', { class: 'r' }, t('swiss.col.seed')),
      roundsShown.map((r) => h('th', {}, t('swiss.roundShort', { n: r }))));
    replace(standingsBody, sw.standings.length ? sw.standings.map((r) => {
      const team = app.team(r.teamId);
      return h('tr', { class: r.withdrawn ? 'withdrawn' : '' },
        h('td', { class: 'r' }, h('span', { class: 'rank-pos' }, r.position)),
        h('td', {}, moveCell(r.prevPosition, r.position)),
        h('td', {}, teamChip(team, { name: true }), r.withdrawn ? [' ', statusBadge('withdrawn')] : null),
        h('td', { class: 'r' }, h('span', { class: 'num', style: { fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '22px' } }, r.points)),
        h('td', { class: 'r num' }, r.wins),
        h('td', { class: 'r num muted' }, r.buchholz),
        h('td', { class: 'r' }, timeCell(r.bestTime, null, s.settings)),
        h('td', { class: 'r num muted' }, `${r.whites}/${r.blacks}`),
        h('td', { class: 'r num muted' }, r.seed < 9999 ? r.seed : '—'),
        roundsShown.map((round) => {
          const res = r.results.find((x) => x.round === round);
          if (!res) return h('td', { class: 'faint' }, '·');
          const opp = res.opponent != null ? app.team(res.opponent)?.code : t('swiss.alone');
          return h('td', { title: `${t(`swiss.result.${res.result}`)} · ${t(`lane.${res.half}`)} · ${opp}` },
            h('span', { class: `res-cell ${res.result}` },
              h('span', { class: 'p' }, res.points),
              h('span', { class: 'o' }, h('span', { class: `lane-dot ${res.half}` }), opp)));
        }));
    }) : h('tr', {}, h('td', { colspan: 9 }, h('div', { class: 'empty' }, s.quali.published ? t('swiss.noRounds') : t('swiss.publishFirst')))));

    renderRound();
  }

  function renderRound() {
    const s = app.state;
    const sw = s.swiss;
    const rounds = sw.rounds.filter((r) => r.generated).map((r) => r.round);
    if (!rounds.includes(viewRound)) viewRound = rounds[rounds.length - 1] ?? null;
    replace(roundTabs, rounds.map((r) => h('button', { type: 'button', 'aria-pressed': String(r === viewRound), onclick: () => { viewRound = r; renderRound(); } }, t('swiss.roundShort', { n: r }))));
    const isLatest = viewRound === rounds[rounds.length - 1];
    const heats = s.heats.filter((x) => x.stage === 'swiss' && Number(x.round) === viewRound).sort((a, b) => a.orderKey - b.orderKey);
    replace(roundActions,
      isLatest && heats.length && heats.every((x) => x.status !== 'done') ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => discard(app, viewRound) }, t('quali.discard')) : null);

    const pointsByHeat = new Map();
    for (const row of sw.standings) for (const res of row.results) {
      if (!pointsByHeat.has(res.heatId)) pointsByHeat.set(res.heatId, {});
      pointsByHeat.get(res.heatId)[row.teamId] = res.points;
    }
    const whitesOf = new Map(sw.standings.map((r) => [r.teamId, r.whites]));
    const cell = (heat, half) => (heat[half] == null
      ? [h('td', { class: 'faint' }, heat.kind === 'bye' ? t('swiss.byeEmpty') : t('quali.empty')), h('td')]
      : [h('td', {}, teamChip(app.team(heat[half]))), h('td', {}, heat.status === 'done' ? runSummary(heat.runs[half], s.settings) : '')]);

    replace(roundBody, heats.length ? heats.map((heat) => {
      const p = pointsByHeat.get(heat.id);
      const pts = heat.kind === 'rerun' ? '' : p ? [heat.white, heat.black].filter((x) => x != null).map((id) => p[id] ?? '–').join(' – ') : '';
      // Halves are the higher seed's choice when both teams had run white equally often before this round.
      const swappable = heat.stage === 'swiss' && heat.kind === 'normal' && heat.status === 'pending' && heat.white != null && heat.black != null &&
        (whitesOf.get(heat.white) - 1) === whitesOf.get(heat.black);
      return h('tr', { class: heat.status === 'cancelled' ? 'withdrawn' : '' },
        h('td', { class: 'num' }, heat.seq, heat.kind === 'rerun' ? h('span', { class: 'badge info', style: { marginLeft: '6px' } }, icon('rerun'), t('heat.rerun')) : null,
          heat.kind === 'bye' ? h('span', { class: 'badge dim', style: { marginLeft: '6px' } }, t('swiss.bye')) : null),
        cell(heat, 'white'), cell(heat, 'black'),
        h('td', { class: 'r num' }, h('strong', {}, pts)),
        h('td', {}, heatStatus(heat.status)),
        h('td', { class: 'r' }, h('div', { class: 'row', style: { justifyContent: 'flex-end', gap: '4px' } },
          swappable ? h('button', { class: 'btn btn-sm btn-ghost', title: t('swiss.swapHelp'), onclick: () => app.call(api.post(`/api/heats/${heat.id}/swap`, { version: heat.version }), t('swiss.swapped')) }, icon('swap'), t('swiss.swap')) : null,
          heat.status !== 'cancelled' ? h('button', { class: 'btn btn-sm', onclick: () => app.editHeat(heat.id) }, heat.status === 'done' ? t('quali.correct') : t('quali.enter')) : null)));
    }) : h('tr', {}, h('td', { colspan: 8 }, h('div', { class: 'empty' }, t('swiss.noRounds')))));
  }

  async function setRounds(n) {
    await app.call(api.put('/api/settings', { swissRounds: n }), n ? t('swiss.roundsSet', { n }) : t('swiss.roundsAuto'));
  }

  return { el, update: render };
}

async function generate(app) {
  let preview;
  try {
    preview = await api.post('/api/swiss/preview');
  } catch (e) {
    await app.call(Promise.reject(e));
    return;
  }
  const body = h('div', { class: 'stack' });
  const draw = () => {
    const byeHeat = preview.heats.find((x) => x.bye);
    replace(body,
      h('p', { class: 'muted', style: { margin: 0 } }, t('swiss.previewHelp', { n: preview.heats.length })),
      preview.relaxedHalves ? callout('warn', t('swiss.relaxed')) : null,
      byeHeat ? callout('', t('swiss.byeInfo', { team: app.team(preview.bye)?.code ?? '' }), preview.byeSkipped ? [' ', t('swiss.byeSkipped')] : null) : null,
      h('div', { class: 'draw-list' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, t('quali.col.heat')), h('th', {}, laneLabel('white')), h('th', {}, laneLabel('black')), h('th', {}, t('swiss.notes')))),
        h('tbody', {}, preview.heats.map((x, i) => {
          const side = (info) => (info ? h('div', { class: 'row' }, teamChip(app.team(info.teamId)), h('span', { class: 'faint num', style: { fontSize: '12px' } }, t('swiss.ptsHalves', { p: info.points, w: info.whites, b: info.blacks })))
            : h('span', { class: 'faint' }, x.bye ? t('swiss.byeEmpty') : '—'));
          return h('tr', {},
            h('td', { class: 'num' }, i + 1),
            h('td', {}, side(x.whiteInfo)),
            h('td', {}, side(x.blackInfo)),
            h('td', {}, h('div', { class: 'row wrap' },
              x.float ? h('span', { class: 'badge dim', title: t('swiss.floatHelp') }, icon('float'), t('swiss.float')) : null,
              x.bye ? h('span', { class: 'badge dim' }, t('swiss.bye')) : null,
              x.choice ? [h('span', { class: 'faint', style: { fontSize: '12px' } }, t('swiss.chooses', { team: app.team(x.chooser)?.code ?? '' })),
                h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => {
                  [x.white, x.black] = [x.black, x.white];
                  [x.whiteInfo, x.blackInfo] = [x.blackInfo, x.whiteInfo];
                  draw();
                } }, icon('swap'), t('swiss.swap'))] : null)));
        })))),
      preview.heats.some((x) => x.choice) ? h('p', { class: 'faint', style: { margin: 0, fontSize: '13px' } }, t('swiss.choiceHelp')) : null);
  };
  draw();
  openModal({
    title: t('swiss.previewTitle', { n: preview.round, of: preview.planned }),
    wide: true,
    content: body,
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      { label: t('swiss.confirm'), kind: 'primary', onClick: async (close) => {
        const heats = preview.heats.map((x) => ({ white: x.white, black: x.black }));
        if (await app.call(api.post(`/api/swiss/rounds/${preview.round}`, { heats }), t('swiss.created', { n: preview.round }))) close();
      } },
    ],
  });
}

async function discard(app, round) {
  if (!(await confirmDialog(t('swiss.discardConfirm', { n: round }), { danger: true, ok: t('quali.discard') }))) return;
  await app.call(api.del(`/api/swiss/rounds/${round}`), t('quali.discarded'));
}
