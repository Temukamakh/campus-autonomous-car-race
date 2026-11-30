// Screen tab: what the big screen in the hall shows, a live preview, start lights and banners.
import { h, replace } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { icon, callout } from '../lib/ui.js';
import { pageUrl } from '../lib/paths.js';
import { eventPhase, PLAYLISTS } from '../shared/screen.js';

const VIEWS = ['auto', 'tower', 'ontrack', 'quali', 'standings', 'knockout', 'results', 'upcoming', 'classification', 'welcome'];

export function createScreenTab(app) {
  const viewSeg = h('div', { class: 'view-grid' });
  const autoInfo = h('div');
  const bannerTeams = h('select', { class: 'input', style: { maxWidth: '260px' } });
  const bannerText = h('input', { class: 'input', maxlength: 80, placeholder: t('screenTab.textPlaceholder'), style: { maxWidth: '360px' } });
  // The preview is loaded only while this tab is shown, so it does not hold a connection the rest of the time.
  const frame = h('iframe', { class: 'screen-frame', src: 'about:blank', title: t('screenTab.preview'), tabindex: -1 });

  const cue = (body, msg) => app.call(api.post('/api/screen/cue', body), msg);

  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.screen')),
      h('span', { class: 'muted' }, t('screenTab.help')), h('span', { class: 'spacer' }),
      h('a', { class: 'btn', href: pageUrl('/screen'), target: '_blank' }, icon('external'), t('screenTab.open'))),
    h('div', { class: 'screen-grid' },
      h('div', { class: 'stack', style: { gap: '16px' } },
        h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h2', {}, t('screenTab.preview'))), h('div', { class: 'frame-wrap' }, frame)),
        h('div', { class: 'panel' },
          h('div', { class: 'panel-h' }, h('h2', {}, t('screenTab.show'))),
          h('div', { class: 'panel-b stack' }, viewSeg, autoInfo))),
      h('div', { class: 'stack', style: { gap: '16px' } },
        h('div', { class: 'panel' },
          h('div', { class: 'panel-h' }, h('h2', {}, t('screenTab.lights'))),
          h('div', { class: 'panel-b stack' },
            h('p', { class: 'muted', style: { margin: 0 } }, t('screenTab.lightsHelp')),
            h('button', { class: 'btn btn-primary btn-xl', onclick: () => cue({ type: 'lights' }, t('screenTab.lightsSent')) }, icon('flag'), t('screenTab.startLights')))),
        h('div', { class: 'panel' },
          h('div', { class: 'panel-h' }, h('h2', {}, t('screenTab.banners'))),
          h('div', { class: 'panel-b stack' },
            h('p', { class: 'muted', style: { margin: 0 } }, t('screenTab.bannersHelp')),
            h('div', { class: 'row wrap' },
              h('button', { class: 'btn', onclick: () => {
                const f = app.state.awards.fastestRun;
                if (f) cue({ type: 'banner', banner: 'fastest', teamId: f.teamId, totalMs: f.totalMs, half: f.half });
              } }, icon('star'), t('screenTab.fastest'))),
            h('label', { class: 'field' }, h('span', {}, t('screenTab.message')), h('div', { class: 'row' }, bannerText,
              h('button', { class: 'btn', onclick: () => { if (bannerText.value.trim()) cue({ type: 'banner', banner: 'text', text: bannerText.value.trim() }); } }, t('screenTab.showText')))),
            h('label', { class: 'field' }, h('span', {}, t('screenTab.forTeam')), h('div', { class: 'row' }, bannerTeams,
              h('button', { class: 'btn', onclick: () => { if (bannerText.value.trim()) cue({ type: 'banner', banner: 'text', text: bannerText.value.trim(), teamId: Number(bannerTeams.value) || null }); } }, t('screenTab.showWithTeam')))),
            h('button', { class: 'btn btn-ghost', onclick: () => cue({ type: 'clear' }) }, icon('x'), t('screenTab.clear')))))));

  function render() {
    const s = app.state;
    const view = s.screen?.view ?? 'auto';
    replace(viewSeg, VIEWS.map((v) => h('button', {
      type: 'button', class: 'view-btn', 'aria-pressed': String(v === view),
      onclick: () => app.call(api.put('/api/screen', { view: v })),
    }, h('strong', {}, t(`screenTab.view.${v}`)), h('span', {}, t(`screenTab.viewHelp.${v}`)))));
    const phase = eventPhase(s);
    replace(autoInfo, view === 'auto'
      ? callout('', t('screenTab.autoInfo', { phase: t(`screenTab.phase.${phase}`), list: PLAYLISTS[phase].map(([v]) => t(`screenTab.view.${v}`)).join(' → ') }))
      : callout('warn', t('screenTab.forced', { view: t(`screenTab.view.${view}`) })));
    const selected = bannerTeams.value;
    replace(bannerTeams, h('option', { value: '' }, '—'), s.teams.filter((x) => !x.withdrawn).map((x) => h('option', { value: x.id, selected: String(x.id) === selected }, `#${x.number} ${x.code} — ${x.name}`)));
  }

  return {
    el,
    update: render,
    onShow() { if (!frame.src.endsWith(pageUrl('/screen'))) frame.src = pageUrl('/screen'); },
    onHide() { frame.src = 'about:blank'; },
  };
}
