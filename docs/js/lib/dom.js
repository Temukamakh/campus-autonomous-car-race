// Tiny DOM helpers. No framework, no build step.
import { t } from './i18n.js';
import { icon } from './icons.js';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sv == null) continue;
        if (sk.startsWith('--')) el.style.setProperty(sk, sv);
        else el.style[sk] = sv;
      }
    } else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of [children].flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

export function replace(el, ...children) {
  clear(el);
  return append(el, children);
}

// ---------------------------------------------------------- toasts
export function toast(message, kind = 'info', ms = 4000) {
  let box = document.getElementById('toasts');
  if (!box) {
    box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const ic = { success: 'check', error: 'alert', warn: 'alert', info: 'info' }[kind] ?? 'info';
  const el = h('div', { class: `toast ${kind}` }, icon(ic), h('div', {}, message));
  box.append(el);
  setTimeout(() => el.remove(), kind === 'error' ? ms * 2 : ms);
}

// ---------------------------------------------------------- modals
export function openModal({ title, content, actions = [], wide = false, onClose }) {
  const prevFocus = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
    prevFocus?.focus?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  };
  const footer = h('footer', {}, actions.map((a) =>
    h('button', {
      class: `btn ${a.kind ? 'btn-' + a.kind : ''}`,
      type: 'button',
      onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try { await a.onClick?.(close); } finally { btn.disabled = false; }
      },
    }, a.label)));
  const dialog = h('div', { class: `dialog ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', {}, h('h2', {}, title), h('span', { class: 'spacer' }), h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: close, 'aria-label': t('common.close') }, icon('x'))),
    h('div', { class: 'body' }, content),
    actions.length ? footer : null,
  );
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) close(); } }, dialog);
  document.body.append(overlay);
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => (dialog.querySelector('[autofocus], input, select, textarea, .btn-primary') ?? dialog).focus?.(), 0);
  return { close, dialog };
}

export function confirmDialog(message, { title = t('common.confirm'), ok = t('common.ok'), danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = openModal({
      title,
      content: h('p', {}, message),
      onClose: () => { if (!answered) resolve(false); },
      actions: [
        { label: t('common.cancel'), onClick: (close) => close() },
        { label: ok, kind: danger ? 'danger' : 'primary', onClick: (close) => { answered = true; resolve(true); close(); } },
      ],
    });
    return m;
  });
}
