// All user-facing text comes from /i18n/<lang>.json so a Georgian file can be added later.
import { asset } from './paths.js';

let dict = {};
let fallback = {};

export async function loadI18n(lang = 'en') {
  fallback = await fetch(asset('/i18n/en.json'), { cache: 'no-cache' }).then((r) => r.json());
  dict = lang === 'en' ? fallback : await fetch(asset(`/i18n/${lang}.json`), { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  document.documentElement.lang = lang;
}

const lookup = (obj, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** t('teams.count', { n: 3 }) -> "3 teams". Missing keys show the key itself so they are easy to spot. */
export function t(key, vars = {}) {
  let s = lookup(dict, key);
  if (typeof s !== 'string') s = lookup(fallback, key);
  if (typeof s !== 'string') return key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}
