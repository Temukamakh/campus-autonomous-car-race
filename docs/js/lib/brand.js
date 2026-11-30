// Championship mark, after the poster: a slanted frame with the teal sky, the asphalt road and the red/cream kerb.
// Wordmark: the event name in the poster's pixel type, on two balanced lines.
import { h } from './dom.js';
import { asset, pageUrl } from './paths.js';

let uid = 0;
export function logoMarkSvg() {
  const id = `lm${++uid}`;
  return `<svg viewBox="0 0 72 40" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">
  <defs>
    <clipPath id="${id}"><polygon points="12,2 71,2 61,38 1,38"/></clipPath>
    <pattern id="${id}k" width="10" height="6" patternUnits="userSpaceOnUse" patternTransform="skewX(-20)">
      <rect width="5" height="6" fill="#ab493e"/><rect x="5" width="5" height="6" fill="#ede1be"/>
    </pattern>
  </defs>
  <g clip-path="url(#${id})">
    <rect width="72" height="40" fill="#7abbb5"/>
    <path d="M0 21 Q36 14 72 18 V40 H0 Z" fill="#829f68"/>
    <path d="M0 27 Q30 21 72 24 V40 H0 Z" fill="#3b3d38"/>
    <path d="M0 27 Q30 21 72 24 V30 Q30 27 0 33 Z" fill="url(#${id}k)"/>
    <rect x="14" y="31" width="12" height="4" rx="1" fill="#f1d22c"/>
  </g>
  <polygon points="12,2 71,2 61,38 1,38" fill="none" stroke="#ede1be" stroke-width="1.5"/>
</svg>`;
}

/** "Campus Autonomous Car Race" -> ["Campus Autonomous", "Car Race"]: the split that best balances the two lines. */
export function twoLines(name) {
  const words = String(name).trim().split(/\s+/);
  if (words.length < 2) return [words.join(' '), ''];
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
    if (d < bestDiff) { best = i; bestDiff = d; }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

/** The championship poster as a hero block: universities, pixel title, date and venue, the racing cars. */
export function posterArt({ eventName = 'Campus Autonomous Car Race', eventSubtitle = '' } = {}, kicker = null) {
  const [date, ...rest] = String(eventSubtitle).split('·').map((x) => x.trim());
  const [l1, l2] = twoLines(eventName);
  return h('div', { class: 'poster-art', 'aria-hidden': 'true' },
    h('img', { class: 'unis', src: asset('/img/universities.png'), alt: '' }),
    h('div', { class: 'p-title' }, l1, l2 ? [h('br'), l2] : null),
    date ? h('div', { class: 'p-when' }, h('b', {}, date), rest.length ? ' ' + rest.join(' · ') : '') : null,
    h('div', { class: 'p-art' }),
    kicker ? h('div', { class: 'p-kicker' }, kicker) : null);
}

export function brand(eventName = 'Campus Autonomous Car Race', { href = pageUrl('/') } = {}) {
  const [a, b] = twoLines(eventName);
  return h('a', { class: 'brand', href, 'aria-label': eventName },
    h('span', { html: logoMarkSvg() }),
    h('span', { class: 'wm' }, a, b && h('small', {}, b)),
  );
}
