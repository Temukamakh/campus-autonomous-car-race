// Race tab: heat queue (now / on deck / next) and fast, keyboard-friendly result entry for both halves.
import { h, replace, toast, confirmDialog } from '../lib/dom.js';
import { t } from '../lib/i18n.js';
import { api } from '../lib/api.js';
import { parseTime, formatTime } from '../shared/time.js';
import { teamChip, laneLabel, runSummary, heatLabel, fmt, icon, callout } from '../lib/ui.js';

const STATUSES = [
  { id: 'finished', key: 'F' },
  { id: 'dnf', key: 'D' },
  { id: 'crossed', key: 'X' },
  { id: 'dns', key: 'N' },
];

export function createRaceTab(app) {
  let selectedId = null;      // null = follow the queue
  let loaded = null;          // { heatId, version, drafts: {white, black}, dirty, cards }
  let activeHalf = 'white';

  const entry = h('div', { class: 'panel entry' });
  const queueBox = h('div');
  const recentBox = h('div');
  const el = h('section', { class: 'race-grid' },
    entry,
    h('aside', { class: 'stack' },
      h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h2', {}, t('race.queue')), h('span', { class: 'spacer' }), h('span', { class: 'muted', id: 'q-remaining' })), queueBox),
      h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h2', {}, t('race.recent'))), recentBox)));

  // ------------------------------------------------------------ drafts
  const draftFrom = (run, settings) => run
    ? {
      status: run.status,
      timeText: run.rawMs != null ? formatTime(run.rawMs, 3) : '',
      wallTouches: run.wallTouches, inBox: run.inBox, progress: run.progress,
      restartUsed: run.restartUsed, hindered: run.hindered, note: run.note ?? '',
    }
    : { status: 'finished', timeText: '', wallTouches: 0, inBox: true, progress: 0, restartUsed: false, hindered: false, note: '', fresh: true };

  function targetHeat() {
    const s = app.state;
    if (selectedId != null) {
      const hh = app.heat(selectedId);
      if (hh && hh.status !== 'cancelled') return hh;
      selectedId = null;
    }
    return app.heat(s.queue.current);
  }

  function load(heat) {
    if (!heat) { loaded = null; renderEntry(null); return; }
    loaded = {
      heatId: heat.id,
      version: heat.version,
      dirty: false,
      stale: false,
      drafts: { white: draftFrom(heat.runs.white), black: draftFrom(heat.runs.black) },
    };
    activeHalf = heat.white != null ? 'white' : 'black';
    renderEntry(heat);
  }

  // ------------------------------------------------------------ entry panel
  function renderEntry(heat) {
    if (!heat) {
      const anyHeats = app.state.heats.some((x) => x.status !== 'cancelled');
      const next = app.state.groups?.generated ? (app.state.ko?.generated ? 'knockout' : 'groups') : 'qualifying';
      replace(entry, h('div', { class: 'empty', style: { padding: '72px 24px' } },
        h('h1', { style: { marginBottom: '12px', color: 'var(--text)' } }, anyHeats ? t('race.allDone') : t('race.noHeats')),
        h('p', { style: { margin: '0 0 20px' } }, anyHeats ? t('race.allDoneHelp') : t('race.noHeatsHelp')),
        h('button', { class: 'btn btn-primary', onclick: () => app.goto(next) }, t(`nav.${next}`))));
      return;
    }
    const correcting = heat.status === 'done';
    const isQueueHead = heat.id === app.state.queue.current;
    const staleBanner = callout('warn', t('race.stale'), ' ', h('button', { class: 'btn btn-sm', style: { marginLeft: '8px' }, onclick: () => load(app.heat(heat.id)) }, t('race.reload')));
    staleBanner.classList.add('hidden');
    const cards = {};
    for (const half of ['white', 'black']) cards[half] = carCard(half, heat[half] != null ? app.team(heat[half]) : null, heat);
    const whitesOf = new Map((app.state.swiss?.standings ?? []).map((r) => [r.teamId, r.whites]));
    const swappable = heat.kind === 'normal' && heat.status === 'pending' && heat.white != null && heat.black != null && (
      heat.stage === 'group' ||
      (heat.stage === 'swiss' && whitesOf.get(heat.white) - 1 === whitesOf.get(heat.black))
    );
    const confirmBtn = h('button', { class: 'btn btn-primary btn-xl', onclick: save }, correcting ? t('race.saveCorrection') : t('race.confirm'), ' ', h('span', { class: 'kbd' }, 'Enter'));
    loaded.cards = cards;
    loaded.staleBanner = staleBanner;
    replace(entry,
      h('div', { class: 'entry-h' },
        h('span', { class: `mode ${correcting ? 'correct' : ''}` }, correcting ? t('race.correcting') : isQueueHead ? t('race.now') : t('race.outOfOrder')),
        h('h2', {}, heatLabel(heat)),
        h('span', { class: 'spacer' }),
        heat.status === 'pending' ? h('button', { class: 'btn btn-sm', title: t('screenTab.lightsHelp'), onclick: () => app.call(api.post('/api/screen/cue', { type: 'lights' }), t('screenTab.lightsSent')) }, icon('flag'), t('screenTab.startLights')) : null,
        swappable ? h('button', { class: 'btn btn-sm', title: t('swiss.swapHelp'), onclick: async () => {
          if (loaded?.dirty && !(await confirmDialog(t('race.swapDiscards')))) return;
          if (await app.call(api.post(`/api/heats/${heat.id}/swap`, { version: heat.version }), t('swiss.swapped'))) { loaded = null; update(); }
        } }, icon('swap'), t('swiss.swap')) : null,
        selectedId != null ? h('button', { class: 'btn btn-sm', onclick: () => { selectedId = null; load(targetHeat()); } }, t('race.backToQueue')) : null,
        ((heat.status === 'pending' && heat.stage === 'quali') || heat.kind === 'rerun') ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => cancelHeat(heat) }, t('race.cancelHeat')) : null),
      staleBanner,
      heat.kind === 'rerun' ? callout('', t('race.rerunInfo')) : null,
      h('div', { class: 'cars' }, cards.white.el, cards.black.el),
      h('div', { class: 'entry-f' },
        h('div', { class: 'keys' },
          keyHelp('F D X N', t('race.keys.status')), keyHelp('+ −', t('race.keys.wall')), keyHelp('B', t('race.keys.box')),
          keyHelp('[ ]', t('race.keys.progress')), keyHelp('R', t('race.keys.restart')), keyHelp('H', t('race.keys.hindered')),
          keyHelp('Tab', t('race.keys.switch'))),
        h('span', { class: 'spacer' }),
        confirmBtn));
    for (const half of ['white', 'black']) cards[half].sync();
    setActive(activeHalf);
    setTimeout(() => cards[activeHalf].focus(), 0);
  }

  const keyHelp = (k, label) => h('span', {}, h('span', { class: 'kbd' }, k), ' ', label);

  function setActive(half) {
    activeHalf = half;
    for (const hf of ['white', 'black']) loaded.cards[hf].el.classList.toggle('active', hf === half && loaded.cards[hf].hasTeam);
  }

  function timeoutControl(team, heat) {
    const day = heat.stage === 'quali' ? 1 : 2;
    const used = (app.state.incidents ?? []).find((i) => i.teamId === team.id && i.kind === 'repair_timeout' && i.day === day);
    if (used && used.heatId === heat.id && heat.status === 'pending') return h('span', { class: 'badge warn', title: t('race.timeoutHereHelp') }, icon('clock'), t('race.timeoutHere'));
    if (used) return h('span', { class: 'badge dim', title: t('race.timeoutUsedHelp') }, icon('clock'), t('race.timeoutUsed'));
    if (heat.status !== 'pending' || heat.kind === 'rerun') return null;
    return h('button', { class: 'btn btn-sm', type: 'button', tabindex: -1, title: t('race.timeoutHelp'), onclick: async () => {
      if (!(await confirmDialog(t('race.timeoutConfirm', { team: team.code }), { ok: t('race.timeout') }))) return;
      if (await app.call(api.post(`/api/heats/${heat.id}/timeout`, { teamId: team.id, version: heat.version }), t('race.timeoutDone', { team: team.code }))) {
        selectedId = null;
        loaded = null;
        update();
      }
    } }, icon('clock'), t('race.timeout'));
  }

  function carCard(half, team, heat) {
    const settings = app.settings;
    if (!team) {
      return { el: h('div', { class: `car ${half}` }, h('div', { class: 'car-band' }, t(`lane.${half}`)), h('div', { class: 'empty-half' }, t('race.emptyHalf'))), sync() {}, focus() {}, hasTeam: false };
    }
    const d = () => loaded.drafts[half];
    const change = (fn) => { fn(d()); d().fresh = false; loaded.dirty = true; sync(); };

    const statusBtns = STATUSES.map((s) => h('button', { type: 'button', tabindex: -1, class: `s-${s.id}`, onclick: () => { change((x) => { x.status = s.id; }); focus(); } },
      t(`race.statusShort.${s.id}`), ' ', h('span', { class: 'kbd' }, s.key)));
    const time = h('input', { class: 'time-input', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.000', 'aria-label': t('race.time') });
    time.addEventListener('input', () => { d().timeText = time.value; d().fresh = false; loaded.dirty = true; syncTotal(); });
    const wallOut = h('output');
    const wall = h('div', { class: 'counter' },
      h('button', { type: 'button', tabindex: -1, 'aria-label': t('race.minus'), onclick: () => change((x) => { x.wallTouches = Math.max(0, x.wallTouches - 1); }) }, icon('minus')),
      wallOut,
      h('button', { type: 'button', tabindex: -1, 'aria-label': t('race.plus'), onclick: () => change((x) => { x.wallTouches = Math.min(99, x.wallTouches + 1); }) }, icon('plus')));
    const progOut = h('output');
    const prog = h('div', { class: 'counter' },
      h('button', { type: 'button', tabindex: -1, 'aria-label': t('race.minus'), onclick: () => change((x) => { x.progress = Math.max(0, x.progress - 1); }) }, icon('minus')),
      progOut,
      h('button', { type: 'button', tabindex: -1, 'aria-label': t('race.plus'), onclick: () => change((x) => { x.progress = Math.min(settings.barsTotal, x.progress + 1); }) }, icon('plus')));
    const toggle = (key, label, warn) => h('button', { type: 'button', tabindex: -1, class: `toggle ${warn ? 'warn' : ''}`, onclick: () => change((x) => { x[key] = !x[key]; }) }, h('span', { class: 'box' }), label);
    const boxBtn = h('div', { class: 'seg' },
      h('button', { type: 'button', tabindex: -1, onclick: () => change((x) => { x.inBox = true; }) }, icon('check'), t('common.yes')),
      h('button', { type: 'button', tabindex: -1, onclick: () => change((x) => { x.inBox = false; }) }, icon('x'), `${t('common.no')} +${settings.outOfBoxPenaltyS}s`));
    const restart = toggle('restartUsed', t('race.restartUsed'));
    const hindered = toggle('hindered', t('race.hindered'), true);
    const note = h('input', { class: 'input', placeholder: t('race.note'), maxlength: 500 });
    note.addEventListener('input', () => { d().note = note.value; loaded.dirty = true; });
    const total = h('div', { class: 'total' });
    const err = h('div', { class: 'err' });
    const timeLine = h('div', { class: 'line' }, h('span', { class: 'lbl' }, t('race.time')), time, total);
    const boxLine = h('div', { class: 'line' }, h('span', { class: 'lbl' }, t('race.inBox')), boxBtn, h('span', { class: 'kbd' }, 'B'));
    const wallLine = h('div', { class: 'line' }, h('span', { class: 'lbl' }, t('race.wallTouches')), wall, h('span', { class: 'faint' }, t('race.perTouch', { s: settings.wallTouchPenaltyS })));
    const progLine = h('div', { class: 'line' }, h('span', { class: 'lbl' }, t('race.progress')), prog, h('span', { class: 'faint' }, t('race.ofBars', { n: settings.barsTotal })));

    const el = h('div', { class: `car ${half}`, onfocusin: () => setActive(half), onmousedown: () => setActive(half) },
      h('div', { class: 'car-band' }, t(`lane.${half}`), team.robot ? h('span', { class: 'robot' }, '· ', team.robot) : null, h('span', { class: 'spacer' }), timeoutControl(team, heat)),
      h('div', { class: 'car-body' },
        h('div', { class: 'car-team', style: { '--c': team.color } },
          h('span', { class: 'bigbar' }),
          h('span', { class: 'code' }, team.code),
          h('span', { class: 'meta' }, h('strong', {}, `#${team.number} ${team.name}`), h('br'), team.university)),
        h('div', { class: 'seg status-seg', role: 'group', 'aria-label': t('race.result') }, statusBtns),
        timeLine, wallLine, boxLine, progLine,
        h('div', { class: 'line' }, restart, hindered),
        note, err));

    function syncTotal() {
      const x = d();
      const ms = parseTime(x.timeText);
      time.classList.toggle('invalid', x.timeText !== '' && (ms == null || ms > settings.timeLimitS * 1000));
      if (x.status !== 'finished' || ms == null) { replace(total, ''); return; }
      const pen = Math.round(x.wallTouches * settings.wallTouchPenaltyS * 1000) + (x.inBox ? 0 : Math.round(settings.outOfBoxPenaltyS * 1000));
      // Only show a total when penalties change the time; otherwise it would just repeat the input.
      replace(total, pen ? [`+${pen / 1000}s = `, h('strong', { class: 'num' }, fmt(ms + pen, settings))] : '');
    }
    function sync() {
      const x = d();
      statusBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(STATUSES[i].id === x.status)));
      if (time.value !== x.timeText) time.value = x.timeText;
      note.value = x.note;
      wallOut.textContent = x.wallTouches;
      progOut.textContent = x.status === 'finished' ? settings.barsTotal : x.progress;
      boxBtn.children[0].setAttribute('aria-pressed', String(!!x.inBox));
      boxBtn.children[1].setAttribute('aria-pressed', String(!x.inBox));
      restart.setAttribute('aria-pressed', String(!!x.restartUsed));
      replace(restart.querySelector('.box'), x.restartUsed ? icon('check') : '');
      hindered.setAttribute('aria-pressed', String(!!x.hindered));
      replace(hindered.querySelector('.box'), x.hindered ? icon('rerun') : '');
      const fin = x.status === 'finished';
      timeLine.classList.toggle('hidden', !fin);
      boxLine.classList.toggle('hidden', !fin);
      wallLine.classList.toggle('hidden', x.status === 'dns');
      progLine.classList.toggle('hidden', fin || x.status === 'dns');
      err.textContent = '';
      syncTotal();
    }
    function focus() {
      if (d().status === 'finished') time.focus();
      else el.querySelector('.seg button[aria-pressed="true"]')?.focus();
    }
    function onKey(e) {
      if (e.target === note && e.key !== 'Enter') return false;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.altKey || e.metaKey) return false;
      const st = STATUSES.find((s) => s.key.toLowerCase() === k);
      if (st) { change((x) => { x.status = st.id; }); focus(); return true; }
      if (k === '+' || k === '=') { change((x) => { x.wallTouches = Math.min(99, x.wallTouches + 1); }); return true; }
      if (k === '-' || k === '_') { change((x) => { x.wallTouches = Math.max(0, x.wallTouches - 1); }); return true; }
      if (k === 'b') { change((x) => { x.inBox = !x.inBox; }); return true; }
      if (k === ']') { change((x) => { x.progress = Math.min(settings.barsTotal, x.progress + 1); }); return true; }
      if (k === '[') { change((x) => { x.progress = Math.max(0, x.progress - 1); }); return true; }
      if (k === 'r') { change((x) => { x.restartUsed = !x.restartUsed; }); return true; }
      if (k === 'h') { change((x) => { x.hindered = !x.hindered; }); return true; }
      if (e.target === time && k.length === 1 && !/[0-9.,:]/.test(k)) return true; // swallow other letters
      return false;
    }
    const showError = (m) => { err.textContent = m; };
    return { el, sync, focus, onKey, showError, hasTeam: true };
  }

  // ------------------------------------------------------------ save
  function toRunInput(x) {
    const out = {
      status: x.status, wallTouches: x.wallTouches, inBox: x.inBox, progress: x.progress,
      restartUsed: x.restartUsed, hindered: x.hindered, note: x.note,
    };
    if (x.status === 'finished') out.rawMs = parseTime(x.timeText);
    return out;
  }

  async function save() {
    if (!loaded) return;
    const heat = app.heat(loaded.heatId);
    if (!heat) return;
    const s = app.settings;
    const body = { version: loaded.version };
    let firstBad = null;
    for (const half of ['white', 'black']) {
      if (heat[half] == null) continue;
      const x = loaded.drafts[half];
      const card = loaded.cards[half];
      if (x.status === 'finished') {
        const ms = parseTime(x.timeText);
        if (ms == null) { card.showError(t('race.err.time')); firstBad ??= half; continue; }
        if (ms > s.timeLimitS * 1000) { card.showError(t('race.err.limit', { s: s.timeLimitS })); firstBad ??= half; continue; }
      }
      body[half] = toRunInput(x);
    }
    if (firstBad) { setActive(firstBad); loaded.cards[firstBad].focus(); return; }
    const hindered = ['white', 'black'].filter((hf) => body[hf]?.hindered && !heat.runs[hf]?.hindered);
    if (hindered.length && !(await confirmDialog(t('race.hinderedConfirm', { teams: hindered.map((hf) => app.team(heat[hf]).code).join(', ') }), { ok: t('race.confirm') }))) return;
    const wasCorrection = heat.status === 'done';
    try {
      await api.post(`/api/heats/${heat.id}/result`, body);
      toast(wasCorrection ? t('race.savedCorrection', { heat: heatLabel(heat) }) : t('race.saved', { heat: heatLabel(heat) }), 'success');
      selectedId = null;
      loaded = null;
      await app.refresh();
    } catch (e) {
      toast(e.message, e.status === 409 ? 'warn' : 'error');
      if (e.status === 409) { loaded.stale = true; loaded.staleBanner?.classList.remove('hidden'); }
    }
  }

  async function cancelHeat(heat) {
    const ok = await confirmDialog(heat.status === 'done' ? t('race.cancelRerunConfirm') : t('race.cancelConfirm'), { danger: true, ok: t('race.cancelHeat') });
    if (!ok) return;
    if (await app.call(api.post(`/api/heats/${heat.id}/cancel`, { version: heat.version }), t('race.cancelled'))) {
      selectedId = null;
      loaded = null;
      update();
    }
  }

  // ------------------------------------------------------------ side panels
  function renderQueue() {
    const s = app.state;
    const q = s.queue;
    const ids = [q.current, q.onDeck, ...q.next].filter((x) => x != null);
    document.getElementById('q-remaining')?.replaceChildren(t('race.remaining', { n: q.remaining }));
    replace(queueBox, ids.length ? ids.map((id, i) => {
      const heat = app.heat(id);
      const slot = i === 0 ? t('race.now') : i === 1 ? t('race.onDeck') : t('race.next');
      return h('div', { class: `queue-item ${loaded?.heatId === id ? 'selected' : ''}`, onclick: () => { selectedId = id; load(heat); renderQueue(); } },
        h('div', { class: `slot ${i === 0 ? 'now' : ''}` }, slot),
        h('div', { class: 'lbl' }, heatLabel(heat)),
        h('div', { class: 'pair' },
          heat.white != null ? [laneLabel('white', { short: true }), teamChip(app.team(heat.white))] : null,
          heat.white != null && heat.black != null ? h('span', { class: 'vs' }, t('race.vs')) : null,
          heat.black != null ? [laneLabel('black', { short: true }), teamChip(app.team(heat.black))] : null));
    }) : h('div', { class: 'empty' }, t('race.queueEmpty')));
  }

  function renderRecent() {
    const s = app.state;
    const done = s.heats.filter((x) => x.status === 'done').sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '') || b.id - a.id).slice(0, 10);
    replace(recentBox, done.length ? done.map((heat) => h('div', { class: 'recent-item' },
      h('div', { class: 'lbl' }, heatLabel(heat)),
      h('div', { class: 'stack', style: { gap: '4px' } },
        ['white', 'black'].filter((hf) => heat[hf] != null).map((hf) => h('div', { class: 'res' }, laneLabel(hf, { short: true }), teamChip(app.team(heat[hf])), runSummary(heat.runs[hf], s.settings)))),
      h('button', { class: 'btn btn-sm', onclick: () => app.editHeat(heat.id) }, t('common.edit'))))
      : h('div', { class: 'empty' }, t('race.noResults')));
  }

  // ------------------------------------------------------------ live updates
  function update() {
    renderQueue();
    renderRecent();
    // Never throw away what the operator is typing: keep a half-entered heat on screen,
    // and warn if someone else changed it meanwhile.
    if (loaded?.dirty) {
      const cur = app.heat(loaded.heatId);
      if (!cur || cur.status === 'cancelled') {
        toast(t('race.heatGone'), 'warn');
        selectedId = null;
        load(targetHeat());
      } else {
        if (targetHeat()?.id !== loaded.heatId) selectedId = loaded.heatId;
        if (cur.version !== loaded.version) { loaded.stale = true; loaded.staleBanner?.classList.remove('hidden'); }
      }
    } else {
      const target = targetHeat();
      if (!loaded || !target || loaded.heatId !== target.id || target.version !== loaded.version) load(target);
    }
    renderQueue();
  }

  return {
    el,
    update,
    onShow() {
      if (app.pendingEditHeat != null) {
        const heat = app.heat(app.pendingEditHeat);
        app.pendingEditHeat = null;
        if (heat && heat.status !== 'cancelled') { selectedId = heat.id; load(heat); renderQueue(); return; }
      }
      if (loaded?.cards) setTimeout(() => loaded.cards[activeHalf].focus(), 0);
    },
    onKey(e) {
      if (!loaded?.cards || document.querySelector('.overlay')) return;
      // Ignore keys typed in other tabs' fields or on header buttons.
      const inCard = e.target === document.body || !!e.target.closest?.('.car');
      if (!inCard) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); return; }
      if (e.key === 'Tab') return; // natural order: white time → white note → black time → black note
      // Shortcuts apply to the car whose field the key was typed in.
      const carEl = e.target.closest?.('.car');
      if (carEl) setActive(carEl.classList.contains('black') ? 'black' : 'white');
      const card = loaded.cards[activeHalf];
      if (card?.hasTeam && card.onKey(e)) e.preventDefault();
    },
  };
}
