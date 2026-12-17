// Settings: every configurable number, plus the operator PIN.
import { h, replace } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { SETTINGS_SCHEMA, SETTINGS_GROUPS } from '../shared/settings.js';
import { callout } from '../lib/ui.js';

export function createSettingsTab(app) {
  const groupsEl = h('div', { class: 'stack' });
  const oldPin = h('input', { class: 'input', type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'current-password' });
  const newPin = h('input', { class: 'input', type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'new-password' });
  const newPin2 = h('input', { class: 'input', type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'new-password' });
  const pinMsg = h('div');
  const el = h('section', {},
    h('div', { class: 'page-h' }, h('h1', {}, t('nav.settings'))),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', gap: '16px', alignItems: 'start' } },
      groupsEl,
      h('div', { class: 'panel' },
        h('div', { class: 'panel-h' }, h('h2', {}, t('settings.pinTitle'))),
        h('form', { class: 'panel-b stack', onsubmit: async (e) => {
          e.preventDefault();
          if (newPin.value !== newPin2.value) { replace(pinMsg, callout('error', t('settings.pinMismatch'))); return; }
          if (await app.call(api.post('/api/pin', { oldPin: oldPin.value, newPin: newPin.value }), t('settings.pinChanged'))) {
            oldPin.value = newPin.value = newPin2.value = '';
            replace(pinMsg);
          }
        } },
          h('p', { class: 'muted', style: { margin: 0 } }, t('settings.pinHelp')),
          h('label', { class: 'field' }, h('span', {}, t('settings.pinOld')), oldPin),
          h('label', { class: 'field' }, h('span', {}, t('settings.pinNew')), newPin),
          h('label', { class: 'field' }, h('span', {}, t('settings.pinNew2')), newPin2),
          pinMsg,
          h('button', { class: 'btn btn-primary', type: 'submit' }, t('settings.pinSave'))))));

  let rendered = false;
  const inputs = new Map();

  function render() {
    const s = app.state.settings;
    if (rendered) {
      // Refresh values that were not edited locally.
      for (const [key, input] of inputs) if (!input.dataset.dirty) input.value = s[key];
      return;
    }
    rendered = true;
    replace(groupsEl, SETTINGS_GROUPS.map((group) => {
      const defs = SETTINGS_SCHEMA.filter((d) => d.group === group && d.key !== 'swissRounds');
      const fields = defs.map((d) => {
        const input = d.type === 'select'
          ? h('select', { class: 'input' }, d.options.map((o) => h('option', { value: o, selected: s[d.key] === o }, t(`settings.opt.${o}`))))
          : h('input', { class: 'input', type: d.type === 'number' ? 'number' : d.type === 'time' ? 'time' : 'text', value: s[d.key], min: d.min, max: d.max, step: d.step });
        input.addEventListener('input', () => { input.dataset.dirty = '1'; });
        inputs.set(d.key, input);
        return h('label', { class: 'field' }, h('span', {}, t(`settings.${d.key}`)), input, h('small', { class: 'faint' }, t(`settings.help.${d.key}`)));
      });
      const save = async () => {
        const changes = {};
        for (const d of defs) {
          const input = inputs.get(d.key);
          if (!input.dataset.dirty) continue;
          changes[d.key] = d.type === 'number' ? Number(input.value) : input.value;
        }
        if (!Object.keys(changes).length) return;
        if (await app.call(api.put('/api/settings', changes), t('settings.saved'))) {
          for (const d of defs) delete inputs.get(d.key).dataset.dirty;
          render();
        }
      };
      return h('div', { class: 'panel' },
        h('div', { class: 'panel-h' }, h('h2', {}, t(`settings.group.${group}`)), h('span', { class: 'spacer' }), h('button', { class: 'btn btn-primary btn-sm', onclick: save }, t('common.save'))),
        h('div', { class: 'panel-b form-grid' }, fields));
    }));
  }

  return { el, update: render };
}
