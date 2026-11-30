// API client with PIN session token, plus live updates via server-sent events.
const TOKEN_KEY = 'acc.token';
const NAME_KEY = 'acc.operator';

const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export const session = {
  get token() { return storage.get(TOKEN_KEY); },
  get operator() { return storage.get(NAME_KEY); },
  set(token, operator) { storage.set(TOKEN_KEY, token); storage.set(NAME_KEY, operator); },
  clear() { storage.set(TOKEN_KEY, null); },
};

export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message ?? `HTTP ${status}`);
    this.status = status;
    this.code = error?.code;
    this.details = error?.details;
  }
}

let onSignedOut = () => {};
export const setSignedOutHandler = (fn) => { onSignedOut = fn; };

async function request(method, url, body) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, { code: 'offline', message: 'Cannot reach the race server. Check the Wi-Fi and that the server window is open.' });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new ApiError(res.status, data.error);
    if (res.status === 401 && err.code === 'signed_out') onSignedOut();
    throw err;
  }
  return data;
}

/** Download a file from an operator-only URL (sends the PIN session) and save it with the server's file name. */
export async function download(url, fallbackName) {
  const res = await fetch(url, { headers: session.token ? { Authorization: `Bearer ${session.token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return name;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body = {}) => request('POST', url, body),
  put: (url, body = {}) => request('PUT', url, body),
  del: (url, body = {}) => request('DELETE', url, body),
};

/** Calls onChange whenever the server data changes; onStatus('online'|'offline') for the connection light. */
export function liveUpdates(onChange, onStatus = () => {}) {
  let es;
  let timer;
  const connect = () => {
    es = new EventSource('/api/events');
    es.addEventListener('change', (e) => {
      onStatus('online');
      clearTimeout(timer);
      timer = setTimeout(() => onChange(JSON.parse(e.data).rev), 60);
    });
    es.onopen = () => onStatus('online');
    es.onerror = () => onStatus('offline'); // EventSource reconnects by itself
  };
  connect();
  // Release the connection as soon as the page is left: browsers allow only 6 connections per server,
  // and a lingering live connection would make other pages on the same laptop wait.
  addEventListener('pagehide', () => es?.close());
  addEventListener('pageshow', (e) => { if (e.persisted) connect(); });
  return () => es?.close();
}
