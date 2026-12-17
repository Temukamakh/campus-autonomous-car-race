// Builds the browser version into docs/, which GitHub Pages publishes. Usage: npm run build:web
//
// It copies the app's pages, the unchanged server code and web/ (the browser stand-ins for Node), and only adjusts
// addresses: pages are plain files in one folder, and "node:…" imports point to web/node/….
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = 'https://github.com/Temukamakh/campus-autonomous-car-race';
const SERVER_FILES = ['db.js', 'store.js', 'http.js', 'backup.js', 'export.js']; // not index.js, which starts the laptop server

const HEAD = `  <script>globalThis.ACC_WEB = { base: new URL('.', location.href).pathname, repo: '${REPO}' }; globalThis.ACC_KEEP_BACKUPS = 30;</script>
  <script type="module" src="./web/runtime.js"></script>
</head>`;

const page = (html) => html
  .replace(/(href|src)="\/(control|screen|teams|qualifying|groups|bracket)"/g, '$1="./$2.html"')
  .replace(/(href|src)="\//g, '$1="./')
  .replace(/from '\/js\//g, "from './js/")
  .replace('</head>', HEAD);

/** "depth" is how many folders the file is below docs/. */
const serverCode = (js, depth) => js
  .replace(/from 'node:(\w+)'/g, (_, name) => `from '${'../'.repeat(depth)}web/node/${name}.js'`)
  .replace(/from '((?:\.\.\/)+)public\/js\//g, "from '$1js/");

const merge = (a, b) => {
  for (const [k, v] of Object.entries(b)) a[k] = typeof v === 'object' ? merge(a[k] ?? {}, v) : v;
  return a;
};

export function build(out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'public'), out, { recursive: true });
  fs.cpSync(path.join(root, 'web'), path.join(out, 'web'), { recursive: true });
  fs.rmSync(path.join(out, 'web', 'en.web.json'));

  const edit = (file, fn) => fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
  for (const f of fs.readdirSync(out)) if (f.endsWith('.html')) edit(path.join(out, f), page);

  fs.mkdirSync(path.join(out, 'server', 'domain'), { recursive: true });
  const copyCode = (rel, depth) => {
    const js = fs.readFileSync(path.join(root, 'server', rel), 'utf8');
    fs.writeFileSync(path.join(out, 'server', rel), serverCode(js, depth));
  };
  for (const f of SERVER_FILES) copyCode(f, 1);
  for (const f of fs.readdirSync(path.join(root, 'server', 'domain'))) copyCode(`domain/${f}`, 2);

  const overrides = JSON.parse(fs.readFileSync(path.join(root, 'web', 'en.web.json'), 'utf8'));
  edit(path.join(out, 'i18n', 'en.json'), (json) => JSON.stringify(merge(JSON.parse(json), overrides), null, 2) + '\n');
  fs.writeFileSync(path.join(out, '.nojekyll'), ''); // publish the files exactly as they are
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  build(path.join(root, 'docs'));
  console.log('Browser version written to docs/');
}
