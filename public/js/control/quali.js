// Qualifying: draw rounds A, B, (C), last chance; live ranking; publish.
import { h, replace, openModal, confirmDialog } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { teamChip, laneLabel, timeCell, fmtGap, statusBadge, runSummary, icon, callout, moveCell } from '../lib/ui.js';

/** Heat status as a coloured icon with neutral text. */
export function heatStatus(status) {
  const [cls, ic] = { done: ['ok', 'check'], pending: ['', 'circle'], cancelled: ['', 'ban'] }[status] ?? ['', 'circle'];
  return h('span', { class: `status ${cls}` }, icon(ic), t(`quali.heatStatus.${status}`));
}

export function createQualiTab(app) {
  const roundsEl = h('div', { class: 'rounds' });
  const publishEl = h('div', { class: 'row wrap' });
  const tbody = h('tbody');
  let heatRound = 'A';
  const heatTabs = h('div', { class: 'seg' });
  const heatBody = h('tbody');
  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.qualifying')), h('span', { class: 'spacer' }), publishEl),
    roundsEl,
    h('div', { class: 'panel' },
      h('div', { class: 'panel-h' }, h('h2', {}, t('quali.ranking')), h('span', { class: 'spacer' }),
        h('span', { class: 'row', style: { gap: '14px', fontSize: '13px' } },
          h('span', { class: 't-cell t-purple' }, icon('star'), t('timing.purple')),
          h('span', { class: 't-cell t-green' }, icon('up'), t('timing.greenShort')))),
      h('div', { style: { overflow: 'auto' } },
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {},
            h('th', { class: 'r' }, t('quali.col.pos')), h('th', {}, ''), h('th', {}, t('quali.col.team')),
            h('th', { class: 'r' }, laneLabel('white')), h('th', { class: 'r' }, laneLabel('black')),
            h('th', { class: 'r' }, t('quali.col.total')), h('th', { class: 'r' }, t('quali.col.gap')),
            h('th', { class: 'r' }, t('quali.col.progress')), h('th', {}, t('quali.col.group')), h('th', { class: 'r' }, t('quali.col.runs')))),
          tbody))),
    h('div', { class: 'panel', style: { marginTop: '16px' } },
      h('div', { class: 'panel-h' }, h('h2', {}, t('quali.heats')), h('span', { class: 'muted' }, t('quali.heatsHelp')), h('span', { class: 'spacer' }), heatTabs),
      h('div', { style: { overflow: 'auto' } },
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', {}, t('quali.col.heat')), h('th', {}, laneLabel('white')), h('th', {}, t('quali.col.result')),
            h('th', {}, laneLabel('black')), h('th', {}, t('quali.col.result')), h('th', {}, t('quali.col.status')), h('th', {}))),
          heatBody))));

  function renderHeats() {
    const s = app.state;
    const rounds = s.quali.rounds.filter((r) => r.generated).map((r) => r.round);
    if (!rounds.includes(heatRound)) heatRound = rounds[rounds.length - 1] ?? 'A';
    replace(heatTabs, rounds.map((r) => h('button', { type: 'button', 'aria-pressed': String(r === heatRound), onclick: () => { heatRound = r; renderHeats(); } }, t(`quali.roundName.${r}`))));
    const heats = s.heats.filter((x) => x.stage === 'quali' && x.round === heatRound).sort((a, b) => a.orderKey - b.orderKey);
    const cell = (heat, half) => (heat[half] == null ? [h('td', { class: 'faint' }, t('quali.empty')), h('td')] : [h('td', {}, teamChip(app.team(heat[half]))), h('td', {}, heat.status === 'done' ? runSummary(heat.runs[half], s.settings) : '')]);
    replace(heatBody, heats.length ? heats.map((heat) => h('tr', { class: heat.status === 'cancelled' ? 'withdrawn' : '' },
      h('td', { class: 'num' }, heat.seq, heat.kind === 'rerun' ? h('span', { class: 'badge info', style: { marginLeft: '6px' } }, icon('rerun'), t('heat.rerun')) : null),
      cell(heat, 'white'), cell(heat, 'black'),
      h('td', {}, heatStatus(heat.status)),
      h('td', { class: 'r' }, heat.status !== 'cancelled' ? h('button', { class: 'btn btn-sm', onclick: () => app.editHeat(heat.id) }, heat.status === 'done' ? t('quali.correct') : t('quali.enter')) : null)))
      : h('tr', {}, h('td', { colspan: 7 }, h('div', { class: 'empty' }, t('quali.noHeats')))));
  }

  function render() {
    const s = app.state;
    const q = s.quali;
    const status = Object.fromEntries(q.rounds.map((r) => [r.round, r]));

    replace(roundsEl, q.rounds.map((r) => {
      const optional = r.round === 'C';
      const prev = { A: null, B: 'A', C: 'B', LC: 'B' }[r.round];
      const canDraw = !r.generated && (!prev || status[prev].generated) &&
        (r.round !== 'LC' || ['A', 'B', 'C'].every((x) => !status[x].generated || status[x].pending === 0));
      const pct = r.heats ? Math.round((100 * r.done) / r.heats) : 0;
      return h('div', { class: 'panel round-card' },
        h('div', { class: 'row' }, h('h3', {}, t(`quali.roundName.${r.round}`)), h('span', { class: 'spacer' }),
          optional && !r.generated ? h('span', { class: `badge ${q.suggestRoundC ? 'info' : 'dim'}` }, q.suggestRoundC ? t('quali.suggested') : t('quali.optional')) : null,
          r.generated ? h('span', { class: `status ${r.pending ? 'warn' : 'ok'}` }, icon(r.pending ? 'progress' : 'check'), r.pending ? t('quali.inProgress') : t('quali.done')) : null),
        h('div', { class: 'muted' }, r.generated ? t('quali.heatsDone', { done: r.done, total: r.heats }) : t(`quali.help.${r.round}`)),
        r.generated ? h('div', { class: 'prog' }, h('i', { style: { width: `${pct}%` } })) : null,
        h('div', { class: 'row wrap' },
          !r.generated ? h('button', { class: `btn ${canDraw ? 'btn-primary' : ''}`, disabled: !canDraw, onclick: () => drawRound(app, r.round) }, t('quali.draw')) : null,
          r.generated && r.done === 0 ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => discard(app, r.round) }, t('quali.discard')) : null,
          r.generated && r.round !== 'LC' ? h('button', { class: 'btn btn-sm', onclick: () => addLate(app, r.round) }, t('quali.addLate')) : null));
    }));

    const pub = q.published;
    const pending = s.heats.filter((x) => x.stage === 'quali' && x.status === 'pending').length;
    replace(publishEl,
      pub ? h('span', { class: `status ${pub.outdated ? 'warn' : 'ok'}` }, icon(pub.outdated ? 'alert' : 'check'), pub.outdated ? t('quali.outdated') : t('quali.publishedAt', { at: new Date(pub.at).toLocaleTimeString(), by: pub.by }))
        : h('span', { class: 'status' }, icon('circle'), t('quali.notPublished')),
      h('button', { class: `btn ${!pub || pub.outdated ? 'btn-primary' : ''}`, disabled: !q.ranking.length, onclick: () => publish(app, pending) }, pub ? t('quali.republish') : t('quali.publish')));

    const purpleW = q.fastestWhite?.total;
    const purpleB = q.fastestBlack?.total;
    const bestTotal = Math.min(...q.ranking.filter((r) => r.total != null).map((r) => r.total));
    replace(tbody, q.ranking.length ? q.ranking.map((r) => {
      const team = app.team(r.teamId);
      const colour = (val, purple, improved) => (val == null ? null : val === purple ? 'purple' : improved ? 'green' : null);
      return h('tr', { class: r.withdrawn ? 'withdrawn' : '' },
        h('td', { class: 'r' }, h('span', { class: 'rank-pos' }, r.position)),
        h('td', {}, moveCell(r.prevPosition, r.position)),
        h('td', {}, teamChip(team, { name: true }), r.withdrawn ? [' ', statusBadge('withdrawn')] : null),
        h('td', { class: 'r' }, timeCell(r.bestWhite, colour(r.bestWhite, purpleW, r.improvedWhite), s.settings)),
        h('td', { class: 'r' }, timeCell(r.bestBlack, colour(r.bestBlack, purpleB, r.improvedBlack), s.settings)),
        h('td', { class: 'r' }, h('strong', {}, timeCell(r.total, r.total != null && r.total === bestTotal ? 'purple' : null, s.settings))),
        h('td', { class: 'r num muted' }, r.gapMs ? fmtGap(r.gapMs, s.settings) : ''),
        h('td', { class: 'r num' }, `${r.progress}/${s.settings.barsTotal}`),
        h('td', {}, h('span', { class: 'grp muted' }, t(`quali.group.${r.group}`))),
        h('td', { class: 'r num muted' }, r.runCount));
    }) : h('tr', {}, h('td', { colspan: 10 }, h('div', { class: 'empty' }, t('quali.noRanking')))));
    renderHeats();
  }

  return { el, update: render };
}

async function drawRound(app, round) {
  let proposal;
  const body = h('div', { class: 'stack' });
  const redraw = async () => {
    try {
      proposal = await api.post(`/api/quali/rounds/${round}/preview`);
    } catch (e) {
      replace(body, callout('error', e.message));
      proposal = null;
      return;
    }
    if (!proposal.heats.length) {
      replace(body, callout('', t('quali.lcNone')));
      return;
    }
    replace(body,
      h('p', { class: 'muted', style: { margin: 0 } }, round === 'LC' ? t('quali.lcPreview', { n: proposal.heats.length }) : t('quali.previewHelp', { n: proposal.heats.length })),
      proposal.repeats ? callout('warn', t('quali.repeats', { n: proposal.repeats })) : null,
      proposal.alone != null ? callout('', t('quali.alone', { team: app.team(proposal.alone)?.code ?? '' })) : null,
      h('div', { class: 'draw-list' }, h('table', { class: 'tbl' },
        h('thead', {}, h('tr', {}, h('th', {}, t('quali.col.heat')), h('th', {}, laneLabel('white')), h('th', {}, laneLabel('black')))),
        h('tbody', {}, proposal.heats.map((x, i) => h('tr', {},
          h('td', { class: 'num' }, i + 1),
          h('td', {}, x.white != null ? teamChip(app.team(x.white), { name: true }) : h('span', { class: 'faint' }, t('quali.empty'))),
          h('td', {}, x.black != null ? teamChip(app.team(x.black), { name: true }) : h('span', { class: 'faint' }, t('quali.empty')))))))));
  };
  await redraw();
  openModal({
    title: t('quali.drawTitle', { round: t(`quali.roundName.${round}`) }),
    wide: true,
    content: body,
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      round !== 'LC' && { label: t('quali.redraw'), onClick: redraw },
      { label: t('quali.confirmRound'), kind: 'primary', onClick: async (close) => {
        if (!proposal?.heats.length) return close();
        if (await app.call(api.post(`/api/quali/rounds/${round}`, { heats: proposal.heats }), t('quali.roundSaved', { round: t(`quali.roundName.${round}`) }))) close();
      } },
    ].filter(Boolean),
  });
}

async function discard(app, round) {
  if (!(await confirmDialog(t('quali.discardConfirm', { round: t(`quali.roundName.${round}`) }), { danger: true, ok: t('quali.discard') }))) return;
  await app.call(api.del(`/api/quali/rounds/${round}`), t('quali.discarded'));
}

function addLate(app, round) {
  const inRound = new Set(app.state.heats.filter((x) => x.stage === 'quali' && x.round === round && x.status !== 'cancelled').flatMap((x) => [x.white, x.black]));
  const candidates = app.state.teams.filter((x) => x.status === 'passed' && !inRound.has(x.id));
  const select = h('select', { class: 'input' }, candidates.map((c) => h('option', { value: c.id }, `#${c.number} ${c.code} — ${c.name}`)));
  openModal({
    title: t('quali.addLate'),
    content: candidates.length ? h('div', { class: 'stack' }, h('p', { class: 'muted', style: { margin: 0 } }, t('quali.addLateHelp')), select) : h('p', {}, t('quali.addLateNone')),
    actions: [
      { label: t('common.cancel'), onClick: (close) => close() },
      candidates.length && { label: t('quali.addLate'), kind: 'primary', onClick: async (close) => {
        if (await app.call(api.post(`/api/quali/rounds/${round}/add-team`, { teamId: Number(select.value) }), t('quali.added'))) close();
      } },
    ].filter(Boolean),
  });
}

async function publish(app, pending) {
  if (pending && !(await confirmDialog(t('quali.publishPending', { n: pending }), { ok: t('quali.publish') }))) return;
  await app.call(api.post('/api/quali/publish', { force: pending > 0 }), t('quali.published'));
}
