// Addresses of pages and files. The laptop server has short addresses (/control, /team/5) at the top of the site.
// The browser version (GitHub Pages) is a folder of plain files (…/control.html, …/team.html?team=5).

/** { base, repo } in the browser version (set in the page by scripts/build-web.mjs), otherwise null. */
export const WEB = globalThis.ACC_WEB ?? null;

/** asset('/img/logo.svg') */
export const asset = (path) => (WEB ? WEB.base + path.slice(1) : path);

/** pageUrl('/'), pageUrl('/control'), pageUrl('/print?what=standings'), pageUrl('/team/5') */
export function pageUrl(path) {
  if (!WEB || path === '/') return asset(path);
  const team = /^\/team\/(\d+)$/.exec(path);
  if (team) return asset(`/team.html?team=${team[1]}`);
  return asset(path.replace(/^\/(\w+)/, '/$1.html'));
}
