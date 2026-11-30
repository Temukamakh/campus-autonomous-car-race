// Browser stand-in for node:http. Nothing listens on a network: web/runtime.js hands requests to the same
// request handler that the laptop version uses, with small request and response objects made here.
import { Buffer } from './buffer.js';

export default {
  createServer: (handler) => ({ handler, on() {} }),
};

/** Run one request through the server code. Resolves with { status, headers, body }. */
export function dispatch(server, { method, url, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      headers,
      socket: { remoteAddress: 'browser' },
      destroy() {},
      on(event, fn) {
        if (event === 'data' && body) queueMicrotask(() => fn(Buffer.from(body)));
        if (event === 'end') queueMicrotask(fn);
      },
    };
    const out = { status: 200, headers: {} };
    const res = {
      writeHead(status, h) { out.status = status; out.headers = h ?? {}; },
      end(text = '') { resolve({ ...out, body: text }); },
    };
    Promise.resolve(server.handler(req, res)).catch(reject);
  });
}

/** Open the server's live-update stream. onMessage gets every raw server-sent event. */
export function openStream(server, onMessage) {
  const req = { method: 'GET', url: '/api/events', headers: {}, socket: {}, on() {} };
  return server.handler(req, { writeHead() {}, write: onMessage, end() {} });
}
