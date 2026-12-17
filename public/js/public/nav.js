// Shared header and horizontal sports navigation bar for public viewer pages.
import { h } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { brand } from '../lib/brand.js';
import { pageUrl } from '../lib/paths.js';

const TABS = [
  ['teams', '/teams'],
  ['qualifying', '/qualifying'],
  ['groups', '/groups'],
  ['bracket', '/bracket'],
];

export function publicHeader(eventName, activeKey, live) {
  const liveEl = live == null ? null
    : h('span', { class: `tp-live ${live ? '' : 'off'}` }, live ? t('team.live') : t('team.offline'));
  const top = h('header', { class: 'tp-top' }, brand(eventName, { href: pageUrl('/') }), liveEl);
  const nav = h('nav', { class: 'pub-nav', 'aria-label': 'Navigation' },
    h('div', { class: 'pub-nav-in' },
      TABS.map(([key, path]) => h('a', {
        class: `pub-tab ${activeKey === key ? 'on' : ''}`,
        href: pageUrl(path),
        'aria-current': activeKey === key ? 'page' : null,
      }, t(`pub.nav.${key}`)))));
  return [top, nav];
}

export function teamLink(team) {
  if (!team) return h('span', { class: 'faint' }, t('ko.tbd'));
  return h('a', { class: 'pub-team', href: pageUrl(`/team/${team.number}`), style: { '--c': team.color } },
    h('span', { class: 'pub-bar', 'aria-hidden': 'true' }),
    h('span', { class: 'pub-tname' }, team.name));
}
