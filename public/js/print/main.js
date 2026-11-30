// Printable sheets: /print?what=qualifying | standings | classification | timetable | pairings&stage=quali|swiss|ko&round=X
import { h, replace } from '../lib/dom.js';
import { t, loadI18n } from '../lib/i18n.js';
import { formatTime, formatGap } from '../shared/time.js';
import { buildPlan, fmtMin, planningTeamCount } from '../shared/timetable.js';
import { estimateHeatTimes, clock } from '../shared/screen.js';
import { blockName } from '../lib/blocks.js';

const params = new URLSearchParams(location.search);
const sheet = document.getElementById('sheet');

const bar = (team) => h('span', { class: 'bar', style: { background: team?.color ?? '#999' } });
const teamCell = (team, withName = true) => (team ? [bar(team), h('span', { class: 'code' }, team.code), ' ', h('span', { class: 'muted' }, `#${team.number}`), withName ? ['  ', team.name] : null] : h('span', { class: 'muted' }, '—'));

function page(s, title, ...content) {
  document.title = `${title} · ${s.settings.eventName}`;
  replace(sheet,
    h('div', { class: 'head' },
      h('div', {}, h('div', { class: 'ev' }, s.settings.eventName), h('h1', {}, title)),
      h('div', { class: 'meta' }, s.settings.eventSubtitle, h('br'), t('print.printed', { at: new Date().toLocaleString('en-GB') }))),
    h('div', { class: 'kerb' }),
    content,
    h('div', { class: 'foot' }, h('span', {}, s.settings.eventName), h('span', {}, t('print.computed'))));
}

const SHEETS = {
  qualifying(s, teams) {
    const fmt = (ms) => (ms == null ? '—' : formatTime(ms, s.settings.timeDecimals));
    page(s, t('print.qualifying'),
      s.quali.published?.outdated ? h('p', { class: 'note' }, t('quali.outdated')) : null,
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', { class: 'r' }, t('quali.col.pos')), h('th', {}, t('quali.col.team')),
          h('th', { class: 'r' }, t('lane.white')), h('th', { class: 'r' }, t('lane.black')), h('th', { class: 'r' }, t('quali.col.total')),
          h('th', { class: 'r' }, t('quali.col.gap')), h('th', {}, t('quali.col.group')))),
        h('tbody', {}, s.quali.ranking.map((r) => h('tr', {},
          h('td', { class: 'pos' }, r.position), h('td', {}, teamCell(teams.get(r.teamId)), r.withdrawn ? ` (${t('status.withdrawn')})` : ''),
          h('td', { class: 'r num' }, fmt(r.bestWhite)), h('td', { class: 'r num' }, fmt(r.bestBlack)),
          h('td', { class: 'r num' }, h('b', {}, fmt(r.total))), h('td', { class: 'r num muted' }, r.gapMs ? formatGap(r.gapMs, s.settings.timeDecimals) : ''),
          h('td', { class: 'muted' }, t(`quali.group.${r.group}`)))))),
      h('p', { class: 'note' }, t('print.qualiNote')));
  },

  standings(s, teams) {
    const fmt = (ms) => (ms == null ? '—' : formatTime(ms, s.settings.timeDecimals));
    const done = s.swiss.rounds.filter((r) => r.complete).length;
    page(s, t('print.standings'),
      h('p', { class: 'note' }, t('print.afterRound', { n: done, of: s.swiss.planned })),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', { class: 'r' }, t('quali.col.pos')), h('th', {}, t('quali.col.team')), h('th', { class: 'r' }, t('swiss.col.points')),
          h('th', { class: 'r' }, t('swiss.col.wins')), h('th', { class: 'r' }, t('swiss.col.buchholz')), h('th', { class: 'r' }, t('swiss.col.best')),
          h('th', { class: 'r' }, t('swiss.col.halves')), h('th', { class: 'r' }, t('swiss.col.seed')))),
        h('tbody', {}, s.swiss.standings.map((r) => h('tr', {},
          h('td', { class: 'pos' }, r.position), h('td', {}, teamCell(teams.get(r.teamId))),
          h('td', { class: 'r num' }, h('b', {}, r.points)), h('td', { class: 'r num' }, r.wins), h('td', { class: 'r num' }, r.buchholz),
          h('td', { class: 'r num' }, fmt(r.bestTime)), h('td', { class: 'r num' }, `${r.whites}/${r.blacks}`), h('td', { class: 'r num muted' }, r.seed < 9999 ? r.seed : '—'))))),
      h('p', { class: 'note' }, t('swiss.tiebreaks')));
  },

  classification(s, teams) {
    const a = s.awards;
    const fmt = (ms) => formatTime(ms, s.settings.timeDecimals);
    page(s, s.classification.complete ? t('print.classification') : t('print.classificationProvisional'),
      h('table', { class: 'big' },
        h('thead', {}, h('tr', {}, h('th', { class: 'r' }, t('quali.col.pos')), h('th', {}, t('quali.col.team')), h('th', {}, t('ko.how')), h('th', { class: 'r' }, t('ko.swissPos')))),
        h('tbody', {}, s.classification.rows.map((r) => h('tr', {},
          h('td', { class: 'pos' }, r.position), h('td', {}, teamCell(teams.get(r.teamId))),
          h('td', { class: 'muted' }, t(`ko.howName.${r.position === 1 && r.how === 'final' && s.classification.complete ? 'champion' : r.how}`)),
          h('td', { class: 'r num muted' }, r.swissPosition))))),
      h('h2', {}, t('ko.awards')),
      h('table', {}, h('tbody', {},
        a.fastestRun ? h('tr', {}, h('td', {}, t('ko.award.fastest')), h('td', {}, teamCell(teams.get(a.fastestRun.teamId))), h('td', { class: 'r num' }, h('b', {}, fmt(a.fastestRun.totalMs)))) : null,
        a.bestQualifier ? h('tr', {}, h('td', {}, t('ko.award.qualifier')), h('td', {}, teamCell(teams.get(a.bestQualifier.teamId))), h('td')) : null,
        a.mostSwissPoints ? h('tr', {}, h('td', {}, t('ko.award.points')), h('td', {}, a.mostSwissPoints.teamIds.map((id) => h('div', {}, teamCell(teams.get(id))))), h('td', { class: 'r num' }, t('ko.award.pts', { n: a.mostSwissPoints.points }))) : null)));
  },

  pairings(s, teams) {
    const stage = params.get('stage') ?? 'swiss';
    const round = params.get('round');
    const heats = s.heats.filter((x) => x.stage === stage && (stage === 'ko' || x.round === round) && x.status !== 'cancelled')
      .sort((a, b) => a.orderKey - b.orderKey);
    const times = estimateHeatTimes(s);
    const title = stage === 'quali' ? `${t('stage.quali')} · ${t(`quali.roundName.${round}`)}`
      : stage === 'swiss' ? `${t('stage.swiss')} · ${t('swiss.roundN', { n: round })}` : t('stage.ko');
    const label = (x) => (stage === 'ko'
      ? `${t(`ko.roundName.${x.round}`)}${x.round === 'QF' || x.round === 'SF' ? ' ' + Math.ceil(x.seq / 2) : ''} · ${t('ko.raceN', { n: 2 - (x.seq % 2) })}`
      : `${x.seq}${x.kind === 'rerun' ? ' · ' + t('heat.rerun') : x.kind === 'bye' ? ' · ' + t('swiss.bye') : ''}`);
    page(s, title,
      h('table', { class: 'big' },
        h('thead', {}, h('tr', {}, h('th', {}, t('quali.col.heat')), h('th', {}, h('span', { class: 'lane' }, t('lane.white'))),
          h('th', {}, h('span', { class: 'lane black' }, t('lane.black'))), h('th', { class: 'r' }, t('print.time')))),
        h('tbody', {}, heats.length ? heats.map((x) => h('tr', {},
          h('td', { class: 'num' }, label(x)),
          h('td', {}, teamCell(teams.get(x.white), false)),
          h('td', {}, teamCell(teams.get(x.black), false)),
          h('td', { class: 'r num muted' }, x.status === 'done' ? t('print.raced') : times.get(x.id) ? `~${clock(times.get(x.id))}` : '')))
          : h('tr', {}, h('td', { colspan: 4, class: 'empty' }, t('print.noHeats'))))),
      h('p', { class: 'note' }, t('print.pairingsNote')));
  },

  timetable(s) {
    const n = Number(params.get('teams')) || planningTeamCount(s);
    const plan = buildPlan(n, s.settings);
    page(s, t('print.timetable'),
      h('p', { class: 'note' }, t('print.timetableFor', { n, mph: s.settings.minutesPerHeat })),
      [1, 2].map((day) => h('div', {},
        h('div', { class: 'daytitle' }, h('h2', {}, t(`timetable.day${day}`)),
          h('span', { class: plan.days[day].overrunMin ? 'over' : 'muted' }, plan.days[day].overrunMin ? t('timetable.overrun', { n: plan.days[day].overrunMin }) : t('timetable.endsAt', { time: fmtMin(plan.days[day].end) }))),
        h('table', {}, h('tbody', {}, plan.blocks.filter((b) => b.day === day).map((b) => h('tr', {},
          h('td', { class: 'num', style: { width: '110px' } }, `${fmtMin(b.start)}–${fmtMin(b.end)}`),
          h('td', {}, h('b', {}, blockName(b))),
          h('td', { class: 'r muted' }, b.heats ? t('timetable.heats', { n: b.heats }) : ''))))))));
  },
};

async function boot() {
  await loadI18n('en');
  document.querySelector('.toolbar button').textContent = t('print.button');
  document.querySelector('.toolbar span').textContent = t('print.help');
  const s = await (await fetch('/api/state')).json();
  const teams = new Map(s.teams.map((x) => [x.id, x]));
  const what = params.get('what') ?? 'standings';
  (SHEETS[what] ?? SHEETS.standings)(s, teams);
  if (params.get('auto')) setTimeout(() => print(), 400);
}
boot();
