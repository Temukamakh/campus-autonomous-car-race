// Big-screen views. Each view renders into the 1920×1080 body area and reports how many pages it has.
import { h, replace } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { icon } from '../lib/icons.js';
import { formatTime, formatGap } from '../shared/time.js';
import { estimateHeatTimes, clock, onTrackHeat, heatPoints, eventPhase } from '../shared/screen.js';
import { twoLines } from '../lib/brand.js';
import { asset } from '../lib/paths.js';

const ROW_H = 64;
const QUALI_ROWS = 12;
const TOWER_ROWS = 20;

const bar = (team) => h('span', { class: 'bar', style: { '--c': team?.color ?? '#555' } });
const fmtT = (ms, s) => formatTime(ms, s.settings.timeDecimals);

export function heatTitle(heat) {
  if (!heat) return '';
  if (heat.stage === 'ko') {
    const n = ['R16', 'QF', 'SF'].includes(heat.round) ? ` ${heat.seq}` : '';
    return `${t(`ko.roundName.${heat.round}`)}${n}`;
  }
  if (heat.stage === 'group') {
    return `${t('groups.groupName', { name: heat.round })} · ${t('heat.n', { n: heat.seq })}${heat.kind === 'rerun' ? ' · ' + t('heat.rerun') : ''}`;
  }
  const round = heat.stage === 'quali' ? t(`quali.roundName.${heat.round}`) : t('swiss.roundN', { n: heat.round });
  return `${t(`stage.${heat.stage}`)} · ${round} · ${t('heat.n', { n: heat.seq })}${heat.kind === 'rerun' ? ' · ' + t('heat.rerun') : ''}`;
}

/** Slide rows to new positions instead of redrawing (positions change smoothly). */
function slidingRows(container, cache, rows, { perPage, page, rowH, build }) {
  const seen = new Set();
  rows.forEach((r, i) => {
    seen.add(r.key);
    let el = cache.get(r.key);
    if (!el || el.parentNode !== container) {
      el = h('div', { class: 'srow', style: { transform: `translateY(${(i - page * perPage) * rowH}px)`, opacity: 0 } });
      cache.set(r.key, el);
      container.append(el);
    }
    const onPage = Math.floor(i / perPage) === page;
    el.style.transform = `translateY(${(i - page * perPage) * rowH}px)`;
    el.style.opacity = onPage ? 1 : 0;
    el.className = `srow ${r.cls ?? ''}`;
    replace(el, build(r, i));
  });
  for (const [key, el] of cache) if (!seen.has(key)) { el.remove(); cache.delete(key); }
}

const moveEl = (prev, pos) => {
  const n = prev != null ? prev - pos : 0;
  return h('span', { class: `mv ${n > 0 ? 'up' : n < 0 ? 'down' : ''}` }, n ? [icon(n > 0 ? 'up' : 'down'), Math.abs(n)] : '');
};

function groupStandingsRows(s) {
  const all = [];
  for (const [group, rows] of Object.entries(s.groups?.tables ?? {})) {
    for (const r of rows) all.push({ ...r, group });
  }
  all.sort((a, b) =>
    (a.withdrawn ? 1 : 0) - (b.withdrawn ? 1 : 0) ||
    a.position - b.position ||
    b.points - a.points ||
    b.wins - a.wins ||
    (a.bestTime ?? Infinity) - (b.bestTime ?? Infinity) ||
    a.group.localeCompare(b.group));
  return all.map((r, i) => ({ ...r, overallPos: i + 1 }));
}

// ---------------------------------------------------------------- data for the timing tower
function towerRows(s) {
  const phase = eventPhase(s);
  if (phase === 'qualifying' || phase === 'setup') {
    return s.quali.ranking.map((r) => ({
      key: r.teamId, teamId: r.teamId, pos: r.position, prev: r.prevPosition, cls: r.withdrawn ? 'wd' : '',
      value: r.group === 1 ? (r.position === 1 ? fmtT(r.total, s) : formatGap(r.gapMs, s.settings.timeDecimals)) : r.group === 2 ? t('screen.oneHalf') : t('screen.noTime'),
      valueCls: r.group === 1 ? '' : 'dim',
    }));
  }
  if (phase === 'groups') {
    return groupStandingsRows(s).map((r) => ({
      key: r.teamId, teamId: r.teamId, pos: r.overallPos, cls: r.withdrawn ? 'wd' : '',
      value: `${r.group} · ${t('screen.pts', { n: r.points })}`,
    }));
  }
  if (phase === 'swiss') {
    return s.swiss.standings.map((r) => ({ key: r.teamId, teamId: r.teamId, pos: r.position, prev: r.prevPosition, cls: r.withdrawn ? 'wd' : '', value: t('screen.pts', { n: r.points }) }));
  }
  const pts = new Map((s.groups?.generated ? groupStandingsRows(s) : s.swiss.standings).map((r) => [r.teamId, r.points]));
  return s.classification.rows.map((r) => ({
    key: r.teamId, teamId: r.teamId, pos: r.position, cls: r.withdrawn ? 'wd' : '',
    value: r.how === 'swiss' ? t('screen.pts', { n: pts.get(r.teamId) ?? 0 }) : t(`screen.reached.${r.how}`),
    valueCls: r.how === 'final' ? 'hi' : '',
  }));
}

// ---------------------------------------------------------------- views
export const VIEWS = {
  welcome: {
    title: () => t('screen.welcome'),
    render(body, s) {
      const times = estimateHeatTimes(s);
      const first = s.heats.find((x) => x.id === s.queue.current);
      // "18.12.26 · Kakha Bendukidze Campus" -> date in bold, like the poster
      const [date, ...rest] = (s.settings.eventSubtitle || '').split('·').map((x) => x.trim());
      replace(body, h('div', { class: 'v-welcome' },
        h('img', { class: 'w-unis', src: asset('/img/universities.png'), alt: '' }),
        h('div', { class: 'big' }, ...(([a, b]) => (b ? [a, h('br'), b] : [a]))(twoLines(s.settings.eventName))),
        date ? h('div', { class: 'when' }, h('b', {}, date), rest.length ? ' ' + rest.join(' · ') : '') : null,
        h('div', { class: 'art' }),
        h('div', { class: 'sub' }, first ? t('screen.firstHeat', { time: clock(times.get(first.id)) }) : t('screen.startsSoon'))));
      return { pages: 1 };
    },
  },

  tower: {
    title: (s) => ({ qualifying: t('screen.qualifying'), groups: t('screen.groups'), swiss: t('screen.swiss'), knockout: t('screen.knockout'), finished: t('screen.classification'), setup: t('screen.qualifying') }[eventPhase(s)]),
    render(body, s, ctx) {
      if (!ctx.built) {
        ctx.towerEl = h('div', { class: 'tower-list' });
        ctx.trackEl = h('div', { class: 'tw-track' });
        ctx.nextEl = h('div', { class: 'tw-next' });
        replace(body, h('div', { class: 'v-tower' },
          h('div', { class: 'tower-col' }, h('div', { class: 'col-h' }, h('span', {}, t('screen.pos')), h('span', {}, t('screen.team')), h('span', { class: 'r' }, eventPhase(s) === 'qualifying' ? t('screen.gap') : '')), ctx.towerEl),
          h('div', { class: 'tw-main' }, ctx.trackEl, ctx.nextEl)));
        ctx.built = true;
        ctx.rows = new Map();
      }
      const rows = towerRows(s);
      const pages = Math.max(1, Math.ceil(rows.length / TOWER_ROWS));
      slidingRows(ctx.towerEl, ctx.rows, rows, {
        perPage: TOWER_ROWS, page: ctx.page % pages, rowH: 42,
        build: (r) => {
          const team = ctx.teams.get(r.teamId);
          return [h('span', { class: 'pos' }, r.pos), bar(team), h('span', { class: 'code' }, team?.code), moveEl(r.prev, r.pos), h('span', { class: `val ${r.valueCls ?? ''}` }, r.value)];
        },
      });
      renderTrack(ctx.trackEl, s, ctx, false);
      renderUpcoming(ctx.nextEl, s, ctx, 3, true);
      return { pages };
    },
  },

  ontrack: {
    title: () => t('screen.onTrack'),
    render(body, s, ctx) {
      replace(body, h('div', { class: 'v-ontrack' }, renderTrack(h('div', { class: 'tw-track' }), s, ctx, true)));
      return { pages: 1 };
    },
  },

  quali: {
    title: () => t('screen.qualifying'),
    render(body, s, ctx) {
      const q = s.quali;
      if (!ctx.built) {
        ctx.list = h('div', { class: 'tbl-list' });
        replace(body, h('div', { class: 'v-table' },
          h('div', { class: 'thead q-grid' },
            h('span', { class: 'r' }, t('screen.pos')), h('span'), h('span'), h('span', {}, t('screen.team')), h('span'),
            h('span', { class: 'r' }, h('span', { class: 'lane lane-white' }, t('lane.white'))),
            h('span', { class: 'r' }, h('span', { class: 'lane lane-black' }, t('lane.black'))),
            h('span', { class: 'r' }, t('screen.total')), h('span', { class: 'r' }, t('screen.gap'))),
          ctx.list));
        ctx.built = true;
        ctx.rows = new Map();
      }
      const purpleW = q.fastestWhite?.total;
      const purpleB = q.fastestBlack?.total;
      const totals = q.ranking.filter((r) => r.total != null).map((r) => r.total);
      const purpleT = totals.length ? Math.min(...totals) : null;
      const tm = (ms, purple, improved) => {
        if (ms == null) return h('span', { class: 'tm r none' }, '—');
        const c = ms === purple ? 'purple' : improved ? 'green' : '';
        return h('span', { class: `tm r ${c}` }, c ? icon(c === 'purple' ? 'star' : 'up') : null, fmtT(ms, s));
      };
      const pages = Math.max(1, Math.ceil(q.ranking.length / QUALI_ROWS));
      slidingRows(ctx.list, ctx.rows, q.ranking.map((r) => ({ ...r, key: r.teamId, cls: `q-grid ${r.withdrawn ? 'wd' : ''}` })), {
        perPage: QUALI_ROWS, page: ctx.page % pages, rowH: ROW_H,
        build: (r) => {
          const team = ctx.teams.get(r.teamId);
          return [
            h('span', { class: 'pos' }, r.position), moveEl(r.prevPosition, r.position), bar(team),
            h('span', { class: 'code' }, team?.code), h('span', { class: 'name' }, team?.name),
            tm(r.bestWhite, purpleW, r.improvedWhite), tm(r.bestBlack, purpleB, r.improvedBlack),
            r.group === 1 ? tm(r.total, purpleT, false) : h('span', { class: 'grp r' }, r.group === 2 ? t('screen.oneHalf') : t('screen.noTime')),
            h('span', { class: 'gap r' }, r.gapMs ? formatGap(r.gapMs, s.settings.timeDecimals) : r.position === 1 && r.group === 1 ? t('screen.leader') : ''),
          ];
        },
      });
      return { pages };
    },
  },

  standings: {
    title: () => t('screen.standings'),
    render(body, s, ctx) {
      const useGroups = !!s.groups?.generated;
      if (!ctx.built) {
        ctx.list = h('div', { class: 'tbl-list' });
        replace(body, h('div', { class: 'v-table' },
          h('div', { class: 'thead st-grid' },
            h('span', { class: 'r' }, t('screen.pos')), h('span'), h('span'), h('span', {}, t('screen.team')), h('span'),
            h('span', { class: 'r' }, t('screen.points')), h('span', { class: 'r' }, t('screen.wins')), h('span', { class: 'r' }, useGroups ? t('stage.group') : t('screen.buchholz')), h('span', { class: 'r' }, t('screen.best'))),
          ctx.list));
        ctx.built = true;
        ctx.rows = new Map();
      }
      const rows = useGroups ? groupStandingsRows(s) : s.swiss.standings;
      const pages = Math.max(1, Math.ceil(rows.length / QUALI_ROWS));
      slidingRows(ctx.list, ctx.rows, rows.map((r) => ({ ...r, key: r.teamId, cls: `st-grid ${r.withdrawn ? 'wd' : ''}` })), {
        perPage: QUALI_ROWS, page: ctx.page % pages, rowH: ROW_H,
        build: (r) => {
          const team = ctx.teams.get(r.teamId);
          return [
            h('span', { class: 'pos' }, useGroups ? r.overallPos : r.position), moveEl(r.prevPosition, r.position), bar(team),
            h('span', { class: 'code' }, team?.code), h('span', { class: 'name' }, team?.name),
            h('span', { class: 'pts r' }, r.points), h('span', { class: 'n r' }, r.wins), h('span', { class: 'n r dim' }, useGroups ? r.group : r.buchholz),
            h('span', { class: 'tm r' }, r.bestTime != null ? fmtT(r.bestTime, s) : '—'),
          ];
        },
      });
      return { pages };
    },
  },

  knockout: {
    title: () => t('screen.knockout'),
    render(body, s, ctx) {
      const ko = s.ko;
      if (!ko.generated) { replace(body, emptyView(t('screen.koSoon'), t('screen.koSoonSub', { n: ko.size }))); return { pages: 1 }; }
      const cols = { 16: [['R16'], ['QF'], ['SF'], ['F', '3P']], 8: [['QF'], ['SF'], ['F', '3P']], 4: [['SF'], ['F', '3P']], 2: [['F']] }[ko.size] ?? [];
      replace(body, h('div', { class: 'v-bracket' }, cols.map((rounds) => h('div', { class: 'b-col' },
        h('div', { class: 'b-h' }, rounds.map((r) => t(`ko.roundName.${r}`)).join(' · ')),
        h('div', { class: 'b-matches' }, ko.matches.filter((m) => rounds.includes(m.round))
          .sort((a, b) => rounds.indexOf(a.round) - rounds.indexOf(b.round) || a.index - b.index)
          .map((m) => matchCard(m, s, ctx)))))));
      return { pages: 1 };
    },
  },

  results: {
    title: () => t('screen.results'),
    render(body, s, ctx) {
      const heat = s.heats.filter((x) => x.status === 'done' && x.completedAt).sort((a, b) => b.completedAt.localeCompare(a.completedAt))[0];
      if (!heat) { replace(body, emptyView(t('screen.noResults'), '')); return { pages: 1 }; }
      const pts = heatPoints(s, heat.id);
      const side = (half) => {
        const team = ctx.teams.get(heat[half]);
        if (!team) return h('div', { class: `rs-half ${half} empty` }, h('div', { class: 'lane-tag' }, t(`lane.${half}`)), h('div', { class: 'none' }, heat.kind === 'bye' ? t('swiss.bye') : '—'));
        const r = heat.runs[half];
        const lines = [];
        if (r?.status === 'finished') {
          lines.push(['screen.raw', fmtT(r.rawMs, s)]);
          if (r.wallTouches) lines.push(['screen.wallLine', `+${(r.wallTouches * s.settings.wallTouchPenaltyS).toFixed(1)} s`, { n: r.wallTouches }]);
          if (!r.inBox) lines.push(['screen.boxLine', `+${s.settings.outOfBoxPenaltyS.toFixed(1)} s`]);
        } else if (r) {
          lines.push(['screen.bars', `${r.progress}/${s.settings.barsTotal}`]);
        }
        return h('div', { class: `rs-half ${half}` },
          h('div', { class: 'lane-tag' }, t(`lane.${half}`)),
          h('div', { class: 'rs-team' }, bar(team), h('span', { class: 'code' }, team.code), h('span', { class: 'name' }, team.name)),
          h('div', { class: `rs-total ${r?.colour ?? ''} ${r?.status !== 'finished' ? 'bad' : ''}` },
            r?.status === 'finished' ? [r.colour === 'purple' ? icon('star') : null, fmtT(r.totalMs, s)] : r ? t(`run.status.${r.status}`) : '—'),
          h('div', { class: 'rs-lines' }, lines.map(([k, v, vars]) => h('div', {}, h('span', {}, t(k, vars)), h('span', { class: 'v' }, v)))),
          pts.has(team.id) ? h('div', { class: 'rs-pts' }, t('screen.ptsEarned', { n: pts.get(team.id) })) : null);
      };
      replace(body, h('div', { class: 'v-results' },
        h('div', { class: 'rs-label' }, heatTitle(heat)),
        h('div', { class: 'rs-grid' }, side('white'), side('black'))));
      return { pages: 1 };
    },
  },

  upcoming: {
    title: () => t('screen.comingUp'),
    render(body, s, ctx) {
      const wrap = h('div', { class: 'v-upcoming' });
      renderUpcoming(wrap, s, ctx, 8, false);
      replace(body, wrap);
      return { pages: 1 };
    },
  },

  classification: {
    title: (s) => (s.classification.complete ? t('screen.final') : t('screen.provisional')),
    render(body, s, ctx) {
      const cls = s.classification;
      const rows = cls.rows;
      const podium = rows.slice(0, 3);
      const rest = rows.slice(3, 19);
      const a = s.awards;
      const pod = (r, place) => {
        const team = r && ctx.teams.get(r.teamId);
        return h('div', { class: `pod p${place}` }, h('div', { class: 'pl' }, place),
          team ? [h('div', { class: 'pod-team' }, bar(team), h('span', { class: 'code' }, team.code)), h('div', { class: 'name' }, team.name)] : null);
      };
      replace(body, h('div', { class: 'v-class' },
        h('div', { class: 'podium' }, pod(podium[1], 2), pod(podium[0], 1), pod(podium[2], 3)),
        h('div', { class: 'cls-rest' }, rest.map((r) => {
          const team = ctx.teams.get(r.teamId);
          return h('div', { class: `cr ${r.withdrawn ? 'wd' : ''}` }, h('span', { class: 'pos' }, r.position), bar(team), h('span', { class: 'code' }, team?.code), h('span', { class: 'name' }, team?.name));
        })),
        h('div', { class: 'awards-strip' },
          a.fastestRun ? h('div', { class: 'aw purple' }, h('span', { class: 'k' }, icon('star'), t('ko.award.fastest')), h('span', { class: 'v' }, ctx.teams.get(a.fastestRun.teamId)?.code, ' ', fmtT(a.fastestRun.totalMs, s))) : null,
          a.bestQualifier ? h('div', { class: 'aw' }, h('span', { class: 'k' }, icon('flag'), t('ko.award.qualifier')), h('span', { class: 'v' }, ctx.teams.get(a.bestQualifier.teamId)?.code)) : null,
          a.mostSwissPoints ? h('div', { class: 'aw' }, h('span', { class: 'k' }, icon('trophy'), t('ko.award.points')), h('span', { class: 'v' }, a.mostSwissPoints.teamIds.map((id) => ctx.teams.get(id)?.code).join(' · '), ' ', t('screen.pts', { n: a.mostSwissPoints.points }))) : null)));
      return { pages: 1 };
    },
  },
};

function emptyView(title, sub) {
  return h('div', { class: 'sc-empty' }, h('div', {}, h('h2', {}, title), sub ? h('p', {}, sub) : null));
}

/** The two cars of the current heat (or the result just entered), white half against black half. */
function renderTrack(el, s, ctx, large) {
  const ot = onTrackHeat(s);
  if (!ot) { replace(el, h('div', { class: `track ${large ? 'large' : ''} idle` }, h('div', { class: 'tk-label' }, t('screen.noHeat')))); return el; }
  const { heat, mode } = ot;
  const pts = heatPoints(s, heat.id);
  const half = (hf) => {
    const team = ctx.teams.get(heat[hf]);
    const r = heat.runs[hf];
    let result = null;
    if (heat.status === 'done' && r) {
      result = r.status === 'finished'
        ? h('div', { class: `tk-res ${r.colour ?? ''}` }, r.colour === 'purple' ? icon('star') : r.colour === 'green' ? icon('up') : null, fmtT(r.totalMs, s),
          r.penaltyMs ? h('span', { class: 'pen' }, `+${r.penaltyMs / 1000}s`) : null)
        : h('div', { class: 'tk-res bad' }, t(`run.status.${r.status}`));
    }
    return h('div', { class: `tk-half ${hf} ${team ? '' : 'empty'}` },
      h('div', { class: 'lane-tag' }, t(`lane.${hf}`)),
      team ? [
        h('div', { class: 'tk-team' }, bar(team), h('span', { class: 'code' }, team.code)),
        h('div', { class: 'name' }, team.name),
        h('div', { class: 'robot' }, team.robot),
        result,
        pts.has(team.id) && heat.status === 'done' ? h('div', { class: 'tk-pts' }, t('screen.ptsEarned', { n: pts.get(team.id) })) : null,
      ] : h('div', { class: 'none' }, heat.kind === 'bye' ? t('swiss.bye') : t('race.emptyHalf')));
  };
  replace(el, h('div', { class: `track ${large ? 'large' : ''}` },
    h('div', { class: 'tk-label' }, h('span', { class: `tk-mode ${mode}` }, t(`screen.mode.${mode}`)), h('span', {}, heatTitle(heat))),
    h('div', { class: 'tk-grid' }, half('white'), half('black'))));
  return el;
}

function renderUpcoming(el, s, ctx, n, compact) {
  const times = estimateHeatTimes(s);
  const pending = s.heats.filter((x) => x.status === 'pending').sort((a, b) => a.orderKey - b.orderKey);
  const list = compact ? pending.filter((x) => x.id !== onTrackHeat(s)?.heat?.id).slice(0, n) : pending.slice(0, n);
  const chip = (id) => {
    const team = ctx.teams.get(id);
    return team ? h('span', { class: 'up-team' }, bar(team), h('span', { class: 'code' }, team.code)) : h('span', { class: 'up-team none' }, '—');
  };
  replace(el,
    h('div', { class: 'up-h' }, t('screen.comingUp'), h('span', { class: 'est' }, t('screen.estimated'))),
    list.length ? list.map((x) => h('div', { class: 'up-row' },
      h('span', { class: 'up-time' }, clock(times.get(x.id))),
      h('span', { class: 'up-label' }, heatTitle(x)),
      h('span', { class: 'up-pair' }, h('span', { class: 'lane lane-white' }, t('lane.whiteShort')), chip(x.white), h('span', { class: 'lane lane-black' }, t('lane.blackShort')), chip(x.black)))) :
      h('div', { class: 'up-none' }, t('screen.nothingQueued')));
  return el;
}

function matchCard(m, s, ctx) {
  const decided = m.outcome.decided;
  const raceTime = (heatId, teamId) => {
    const heat = s.heats.find((x) => x.id === heatId);
    if (!heat || heat.status !== 'done') return h('span', { class: 'rt none' }, '·');
    const half = heat.white === teamId ? 'white' : heat.black === teamId ? 'black' : null;
    const r = half && heat.runs[half];
    if (!r) return h('span', { class: 'rt none' }, '—');
    return h('span', { class: `rt ${r.status !== 'finished' ? 'bad' : ''}` }, r.status === 'finished' ? fmtT(r.totalMs, s) : t(`run.status.${r.status}`));
  };
  const row = (teamId, seed, idx) => {
    const team = ctx.teams.get(teamId);
    const win = decided && m.winnerId === teamId;
    return h('div', { class: `m-row ${win ? 'win' : decided ? 'lose' : ''}` },
      h('span', { class: 'seed' }, seed ?? ''), bar(team), h('span', { class: 'code' }, team?.code ?? t('ko.tbd')),
      m.races.map((r) => raceTime(r.heatId, teamId)),
      h('span', { class: 'tot' }, m.outcome.racesDone ? fmtT(m.outcome.totals[idx], s) : ''),
      h('span', { class: 'ok' }, win ? icon('check') : null));
  };
  const title = m.round === 'QF' || m.round === 'SF' ? `${t(`ko.roundName.${m.round}`)} ${m.index}` : t(`ko.roundName.${m.round}`);
  return h('div', { class: `match ${m.round === 'F' ? 'final' : ''}` },
    h('div', { class: 'm-h' }, h('span', {}, title), decided ? h('span', { class: 'why' }, t(`ko.reason.${m.outcome.reason}`)) : null),
    row(m.teamA, m.seedA, 0), row(m.teamB, m.seedB, 1));
}
