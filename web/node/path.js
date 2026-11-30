// Browser stand-in for the few node:path functions the server code uses (always with "/").
export default {
  join: (...parts) => parts.filter(Boolean).join('/').replace(/\/+/g, '/'),
  normalize: (p) => p,
  dirname: (p) => p.split('/').slice(0, -1).join('/') || '.',
  extname: (p) => /\.[^./]+$/.exec(p)?.[0] ?? '',
};
