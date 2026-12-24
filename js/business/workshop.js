'use strict';

// Geführter Reparatur-Modus: verbindet die Kalibrier-Werkzeuge mit der
// Controller-Datenbank. Die eigentliche Kalibrierung macht weiterhin das
// bestehende Tool (core.js); hier wird nur geführt, gemessen und gespeichert.

import * as store from './store.js';
import * as db from './db.js';
import { bridge } from './bridge.js';
import { esc, eur, parseMoney, moneyInput, today, reducedMotion, onSubmit } from './util.js';
import { openSheet, toast, sound, lightWave, qualityBar, comboField, wireCombos, problemsBox } from './ui.js';
import { openReport } from './report.js';
import { CIRCULARITY_DATA_SIZE, calculateCircularityError } from '../stick-renderer.js';

const STEPS = [
  { k: 'connect', label: 'Verbinden', icon: 'fa-plug' },
  { k: 'check', label: 'Check', icon: 'fa-magnifying-glass' },
  { k: 'before', label: 'Test vorher', icon: 'fa-wave-square' },
  { k: 'repair', label: 'Teile', icon: 'fa-screwdriver-wrench' },
  { k: 'center', label: 'Mitte', icon: 'fa-crosshairs' },
  { k: 'range', label: 'Reichweite', icon: 'fa-circle-notch' },
  { k: 'finetune', label: 'Feinschliff', icon: 'fa-sliders' },
  { k: 'save', label: 'Speichern', icon: 'fa-floppy-disk' },
  { k: 'after', label: 'Test nachher', icon: 'fa-chart-simple' },
  { k: 'done', label: 'Fertig', icon: 'fa-flag-checkered' },
];

const NEEDS_CONNECTION = new Set(['before', 'center', 'range', 'finetune', 'save', 'after']);

let state = null;

function ctrl() {
  return state?.cid ? db.get('controllers', state.cid) : null;
}

async function patchCtrl(patch) {
  const c = ctrl();
  if (!c) return null;
  const next = { ...c, ...patch, checks: { ...(c.checks || {}), ...(patch.checks || {}) } };
  return store.saveController(next);
}

export function openWorkshop(controllerId = null) {
  if (state) closeWorkshop();
  const node = document.createElement('div');
  node.className = 'bz-ws';
  node.setAttribute('role', 'dialog');
  node.setAttribute('aria-modal', 'true');
  node.setAttribute('aria-label', 'Reparatur-Modus');
  node.innerHTML = `
    <div class="bz-ws-bg" aria-hidden="true"></div>
    <header class="bz-ws-head">
      <div class="bz-ws-titles">
        <div class="bz-kicker">Reparatur-Modus</div>
        <div class="bz-ws-ctrl" id="bz-ws-ctrl">Kein Controller ausgewählt</div>
      </div>
      <button type="button" class="bz-ws-exit" data-ws-close title="Reparatur-Modus beenden"><i class="fas fa-house"></i><span>Zur Startseite</span></button>
    </header>
    <nav class="bz-ws-steps" aria-label="Schritte"></nav>
    <div class="bz-ws-progress"><div class="bz-ws-progress-fill"></div></div>
    <main class="bz-ws-stage" aria-live="polite"></main>
    <footer class="bz-ws-foot">
      <button type="button" class="bz-btn bz-btn-ghost" data-ws-prev><i class="fas fa-chevron-left"></i> Zurück</button>
      <button type="button" class="bz-btn bz-btn-primary" data-ws-next>Weiter <i class="fas fa-chevron-right"></i></button>
    </footer>`;
  document.body.appendChild(node);
  document.body.classList.add('bz-ws-open');

  state = { node, step: 0, cid: controllerId, offs: [], measure: null, quick: null };

  node.querySelector('[data-ws-close]').addEventListener('click', () => guardUnsaved(() => { closeWorkshop(); document.querySelector('[data-nav="start"]')?.click(); }));
  node.querySelector('[data-ws-prev]').addEventListener('click', () => go(state.step - 1));
  node.querySelector('[data-ws-next]').addEventListener('click', () => go(state.step + 1));
  node.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('.modal.show, .bz-sheet-backdrop')) guardUnsaved(closeWorkshop); });

  state.offs.push(bridge.on('connected', () => {
    sound('tick');
    if (STEPS[state.step].k === 'connect') go(1);
    else render();
  }));
  state.offs.push(bridge.on('disconnected', () => render()));
  state.offs.push(bridge.on('quicktest', d => { state.quick = d; }));

  // Einstieg: bei bekanntem Controller zum ersten offenen Schritt springen
  let start = 0;
  const c = ctrl();
  if (c && bridge.connection) {
    const map = { check: 2, testBefore: 3, repair: 4, calibrated: 7, saved: 8, testAfter: 9 };
    start = 1;
    for (const w of store.WORKFLOW) { if (w.k === 'repair' ? c.checks?.repair !== undefined : c.checks?.[w.k]) start = map[w.k]; }
  } else if (bridge.connection) {
    start = 1;
  }
  requestAnimationFrame(() => node.classList.add('open'));
  go(start);
}

export function closeWorkshop() {
  if (!state) return;
  stopMeasure();
  state.calibOff?.();
  state.offs.forEach(off => off());
  const node = state.node;
  node.classList.remove('open');
  node.classList.add('closing');
  document.body.classList.remove('bz-ws-open');
  setTimeout(() => node.remove(), reducedMotion() ? 0 : 300);
  state = null;
}

const SAVE_STEP = STEPS.findIndex(s => s.k === 'save');

// Kalibriert, aber noch nicht dauerhaft gespeichert: nach dem Ausschalten wäre alles weg.
// Eine unvollständige Reichweite zählt nicht, die soll niemand fest speichern.
function hasUnsavedCalibration() {
  return !!bridge.connection && !bridge.demo && !state?.rangeIncomplete && !!bridge.getController()?.has_changes_to_write;
}

function guardUnsaved(proceed) {
  if (!hasUnsavedCalibration()) { proceed(); return; }
  const s = openSheet({
    title: 'Noch nicht dauerhaft gespeichert',
    body: '<p class="bz-lead">Die Kalibrierung ist noch nicht fest im Controller. Sobald er ausgeht, ist die Reparatur wieder weg.</p>',
    actions: `
      <button type="button" class="bz-btn bz-btn-ghost" data-unsaved-go>Ohne Speichern weiter</button>
      <button type="button" class="bz-btn bz-btn-primary" data-unsaved-save><i class="fas fa-floppy-disk"></i> Zum Speichern</button>`,
  });
  s.node.querySelector('[data-unsaved-go]').addEventListener('click', () => { s.close(); proceed(); });
  s.node.querySelector('[data-unsaved-save]').addEventListener('click', () => { s.close(); go(SAVE_STEP); });
}

function go(i, force = false) {
  if (!state) return;
  i = Math.max(0, Math.min(STEPS.length - 1, i));
  if (i > SAVE_STEP && state.step <= SAVE_STEP && !force && hasUnsavedCalibration()) {
    guardUnsaved(() => go(i, true));
    return;
  }
  stopMeasure();
  state.calibOff?.();
  state.calibOff = null;
  state.step = i;
  render();
}

function stepDone(k, c) {
  const ch = c?.checks || {};
  return {
    connect: !!bridge.connection,
    check: !!ch.check,
    before: !!ch.testBefore,
    repair: ch.repair !== undefined,
    center: !!ch.center || !!ch.calibrated,
    range: !!ch.range || !!ch.calibrated,
    finetune: !!ch.finetune,
    save: !!ch.saved,
    after: !!ch.testAfter,
    done: c?.status === 'ready' || c?.status === 'sold',
  }[k];
}

function renderSteps() {
  const c = ctrl();
  const nav = state.node.querySelector('.bz-ws-steps');
  nav.innerHTML = STEPS.map((s, i) => `
    <button type="button" class="bz-ws-step ${i === state.step ? 'active' : ''} ${stepDone(s.k, c) ? 'done' : ''}" data-i="${i}" ${i === state.step ? 'aria-current="step"' : ''}>
      <span class="bz-ws-step-icon"><i class="fas ${stepDone(s.k, c) && i !== state.step ? 'fa-check' : s.icon}"></i></span>
      <span class="bz-ws-step-label">${s.label}</span>
    </button>`).join('');
  nav.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => go(+b.dataset.i)));
  nav.querySelector('.active')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  state.node.querySelector('.bz-ws-progress-fill').style.setProperty('--p', `${(state.step / (STEPS.length - 1)) * 100}%`);
  state.node.querySelector('#bz-ws-ctrl').textContent = c ? store.controllerTitle(c) : (bridge.connection ? `${bridge.connection.modelLabel} verbunden` : 'Kein Controller ausgewählt');
}

function render() {
  if (!state) return;
  renderSteps();
  const step = STEPS[state.step];
  const stage = state.node.querySelector('.bz-ws-stage');
  const prev = state.node.querySelector('[data-ws-prev]');
  const next = state.node.querySelector('[data-ws-next]');
  prev.style.visibility = state.step === 0 ? 'hidden' : 'visible';
  next.style.visibility = state.step === STEPS.length - 1 ? 'hidden' : 'visible';
  next.disabled = false;

  stage.classList.remove('enter');
  void stage.offsetWidth;
  stage.classList.add('enter');

  if (NEEDS_CONNECTION.has(step.k) && !bridge.connection) {
    stage.innerHTML = connectPanel('Für diesen Schritt muss der Controller per USB verbunden sein.');
    wireConnect(stage);
    return;
  }
  if (step.k !== 'connect' && step.k !== 'check' && !ctrl()) {
    stage.innerHTML = panel({
      icon: 'fa-gamepad', title: 'Erst den Controller auswählen',
      text: 'Im Schritt „Check“ legst du den Controller an oder wählst einen vorhandenen aus.',
      body: '<button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-goto="1">Zum Check</button>',
    });
    stage.querySelector('[data-goto]').addEventListener('click', () => go(1));
    return;
  }
  RENDER[step.k](stage, next);
}

function panel({ icon, title, text, body = '', art = '' }) {
  return `
    <div class="bz-ws-panel">
      ${art || `<div class="bz-ws-art"><div class="bz-ws-orb"><i class="fas ${icon}"></i></div></div>`}
      <h2 class="bz-ws-title">${title}</h2>
      ${text ? `<p class="bz-ws-text">${text}</p>` : ''}
      <div class="bz-ws-body">${body}</div>
    </div>`;
}

function connectPanel(text) {
  const noHid = !('hid' in navigator) || !!window.BZ_PREVIEW;
  return panel({
    art: `
      <div class="bz-ws-art">
        <svg class="bz-art-connect" viewBox="0 -24 240 174" aria-hidden="true">
          <path class="pad" d="M46 24C62 15 86 16 98 18H142C154 16 178 15 194 24C213 33 223 55 229 82C235 110 237 129 225 139C213 149 195 141 185 127L170 108C164 101 158 99 150 99H90C82 99 76 101 70 108L55 127C45 141 27 149 15 139C3 129 5 110 11 82C17 55 27 33 46 24Z"/>
          <path class="detail" d="M86 22H154L150 60C150 64 147 66 143 66H97C93 66 90 64 90 60Z"/>
          <path class="detail" d="M47 41h10v9h9v10h-9v9H47v-9h-9V50h9z"/>
          <circle class="detail" cx="193" cy="42" r="6"/><circle class="detail" cx="193" cy="68" r="6"/><circle class="detail" cx="180" cy="55" r="6"/><circle class="detail" cx="206" cy="55" r="6"/>
          <circle class="stick" cx="86" cy="86" r="12"/><circle class="stick" cx="154" cy="86" r="12"/>
          <path class="cable" d="M120 18V-14"/>
          <circle class="plug" cx="120" cy="-18" r="3.5"/>
        </svg>
      </div>`,
    title: noHid ? 'Bitte am PC öffnen' : 'Controller anschließen',
    text: noHid
      ? 'Das Verbinden mit dem Controller funktioniert nur am PC oder Mac mit Google Chrome oder Microsoft Edge. Alle anderen Bereiche laufen auch auf dem Handy.'
      : (text || 'Verbinde den Controller mit einem USB-Kabel und klicke auf „Verbinden“. Wähle ihn dann im Browser-Fenster aus.'),
    body: `${noHid ? '' : '<button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-connect><i class="fas fa-plug"></i> Verbinden</button>'}
      <button type="button" class="${noHid ? 'bz-btn bz-btn-primary bz-btn-lg' : 'bz-link'}" data-demo><i class="fas fa-flask"></i> Mit Demo-Controller ausprobieren</button>`,
  });
}

function wireConnect(stage) {
  stage.querySelector('[data-demo]')?.addEventListener('click', () => bridge.startDemo());
  stage.querySelector('[data-connect]')?.addEventListener('click', async e => {
    const b = e.currentTarget;
    b.disabled = true;
    b.innerHTML = '<span class="bz-spin"></span> Verbinde …';
    try { await window.connect?.(); } catch (err) { console.warn(err); }
    setTimeout(() => { if (b.isConnected) { b.disabled = false; b.innerHTML = '<i class="fas fa-plug"></i> Verbinden'; } }, 4000);
  });
}

// ---------- Schritte ----------

const RENDER = {
  connect(stage) {
    if (bridge.connection) {
      const k = bridge.connection;
      stage.innerHTML = panel({
        icon: 'fa-plug-circle-check',
        title: 'Verbunden',
        text: bridge.demo
          ? 'Das ist nur der <strong>Demo-Controller</strong>. Alles wird nur vorgespielt, es wird kein echter Controller repariert.'
          : `${esc(k.deviceName || k.modelLabel)} ist bereit.`,
        body: (bridge.demo ? '<button type="button" class="bz-btn bz-btn-ghost" data-demo-end><i class="fas fa-plug"></i> Demo beenden und echten Controller verbinden</button>' : '') + '<button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-next>Weiter zum Check <i class="fas fa-chevron-right"></i></button>',
      });
      stage.querySelector('[data-next]').addEventListener('click', () => go(1));
      stage.querySelector('[data-demo-end]')?.addEventListener('click', () => { bridge.stopDemo(); state.cid = null; go(0); });
      return;
    }
    stage.innerHTML = connectPanel();
    wireConnect(stage);
  },

  check(stage, next) {
    const k = bridge.connection;
    const c = ctrl();
    const known = k ? store.findBySerial(k.serialNumber) : null;
    if (!c && known && !state.forceNew) state.cid = known.id;
    const cur = ctrl();
    const open = store.controllers().filter(x => x.status !== 'sold' && x.id !== cur?.id);

    const info = k ? `
      <div class="bz-ws-info">
        <div><span>Modell</span><strong>${esc(k.modelLabel)}</strong></div>
        <div><span>Seriennummer</span><strong>${esc(k.serialNumber || '–')}</strong></div>
        <div><span>Platine</span><strong>${esc(k.boardModel || '–')}</strong></div>
        <div><span>Firmware</span><strong>${esc(k.firmware || '–')}</strong></div>
        <div class="${k.isClone ? 'bad' : 'good'}"><span>Echtheit</span><strong>${k.isClone ? '<i class="fas fa-triangle-exclamation"></i> Nachbau erkannt' : '<i class="fas fa-circle-check"></i> Original'}</strong></div>
        ${batteryInfo()}
      </div>
      ${bridge.battery?.error ? '<div class="bz-warn"><i class="fas fa-battery-empty"></i> Der Akku meldet einen <strong>Fehler</strong>. Akku prüfen oder tauschen, bevor du kalibrierst.</div>' : ''}
      ${bridge.battery && !bridge.battery.error && bridge.battery.level < 20 && !bridge.battery.charging ? '<div class="bz-warn"><i class="fas fa-battery-quarter"></i> Akku fast leer – erst laden. Geht er beim Speichern aus, kann der Controller kaputtgehen.</div>' : ''}
      ${k.isClone ? '<div class="bz-warn"><i class="fas fa-triangle-exclamation"></i> Dieser Controller ist wahrscheinlich eine <strong>Fälschung</strong>. Das Tool kann ihn nicht kalibrieren. Vorsicht beim Ankauf!</div>' : ''}` :
      '<p class="bz-muted">Kein Controller verbunden – du kannst trotzdem einen Eintrag wählen oder anlegen.</p>';

    stage.innerHTML = panel({
      icon: 'fa-magnifying-glass',
      title: cur ? 'Controller erkannt' : 'Ankauf-Check',
      text: cur ? `Das ist <strong>${esc(store.controllerTitle(cur))}</strong>${known && known.id === cur.id ? ' – anhand der Seriennummer wiedererkannt' : ''}.` : 'Leg den Controller in deiner Datenbank an.',
      body: `
        ${info}
        ${cur ? `
          <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-confirm><i class="fas fa-check"></i> Passt – weiter</button>
          <button type="button" class="bz-link" data-other>Anderen Controller wählen</button>` : `
          <form class="bz-form bz-ws-form" novalidate>
            ${comboField({ label: 'Was ist kaputt?', name: 'condition', options: store.suggestions('condition'), placeholder: 'z. B. Stickdrift links' })}
            ${comboField({ label: 'Einkaufspreis (€)', name: 'buyPrice', options: store.SUGGEST.buyPrice, placeholder: '0,00', money: true })}
            ${k?.color ? `<input type="hidden" name="color" value="${esc(k.color)}">` : comboField({ label: 'Farbe', name: 'color', options: store.suggestions('color'), placeholder: 'z. B. Weiß' })}
            <button type="button" data-submit class="bz-btn bz-btn-primary bz-btn-lg bz-btn-block"><i class="fas fa-plus"></i> Als neuen Controller anlegen</button>
          </form>
          ${open.length ? `
          <div class="bz-ws-or"><span>oder vorhandenen wählen</span></div>
          <div class="bz-pick-list">${open.map(x => `<button type="button" class="bz-pick" data-pick="${x.id}"><span class="bz-pick-title">${esc(store.controllerTitle(x))}</span><span class="bz-pill bz-pill-${store.STATUS[x.status].cls}">${store.STATUS[x.status].label}</span></button>`).join('')}</div>` : ''}`}`,
    });

    next.disabled = !cur;
    stage.querySelector('[data-confirm]')?.addEventListener('click', async () => {
      const patch = { checks: { check: true } };
      if (k) {
        Object.assign(patch, {
          serial: cur.serial || k.serialNumber || '',
          boardModel: k.boardModel || cur.boardModel,
          firmware: k.firmware || cur.firmware,
          isClone: !!k.isClone,
          model: cur.model || k.modelLabel,
          color: cur.color || k.color || '',
          battery: batterySnapshot() || cur.battery,
        });
      }
      await patchCtrl(patch);
      sound('tick');
      go(2);
    });
    stage.querySelector('[data-other]')?.addEventListener('click', () => { state.cid = null; state.forceNew = true; render(); });
    const newForm = stage.querySelector('form');
    if (newForm) wireCombos(newForm);
    if (newForm) onSubmit(newForm, async () => {
      if (newForm.dataset.busy) return;
      newForm.dataset.busy = '1';
      const f = newForm.elements;
      const saved = await store.saveController({
        model: k?.modelLabel || '',
        color: f.color.value.trim(),
        serial: k?.serialNumber || '',
        boardModel: k?.boardModel || '',
        firmware: k?.firmware || '',
        isClone: !!k?.isClone,
        condition: f.condition.value.trim(),
        buyPrice: parseMoney(f.buyPrice.value),
        buyDate: today(),
        status: 'bought',
        checks: { check: true },
        battery: batterySnapshot(),
      });
      state.cid = saved.id;
      sound('tick');
      toast(`${store.controllerTitle(saved)} angelegt.`);
      go(2);
    });
    stage.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => { state.cid = b.dataset.pick; state.forceNew = false; render(); }));
  },

  before(stage, next) {
    measureStep(stage, next, 'before');
  },

  repair(stage) {
    const c = ctrl();
    stage.innerHTML = panel({
      art: `
        <div class="bz-ws-art">
          <svg class="bz-art-swap" viewBox="0 0 220 120" aria-hidden="true">
            <g class="old"><rect x="30" y="38" width="56" height="56" rx="12"/><circle cx="58" cy="66" r="16"/></g>
            <path class="arrow" d="M100 66h26m-8-8 8 8-8 8"/>
            <g class="new"><rect x="138" y="38" width="56" height="56" rx="12"/><circle cx="166" cy="66" r="16"/></g>
          </svg>
        </div>`,
      title: 'Neue Teile eingebaut?',
      text: 'Bei echtem Stickdrift hilft meist nur ein neues Joystick-Modul. Manchmal reicht aber schon die Kalibrierung – dann einfach ohne Teile weiter.',
      body: `
        <div class="bz-choice">
          <button type="button" class="bz-choice-btn ${c.checks?.repair ? 'on' : ''}" data-parts="yes"><i class="fas fa-screwdriver-wrench"></i><span>Ja, Teile getauscht</span></button>
          <button type="button" class="bz-choice-btn ${c.checks?.repair === false ? 'on' : ''}" data-parts="no"><i class="fas fa-forward"></i><span>Nein, nur kalibrieren</span></button>
        </div>
        <form class="bz-form bz-ws-form" novalidate ${c.checks?.repair ? '' : 'hidden'}>
          ${comboField({ label: 'Was wurde getauscht?', name: 'work', value: c.work || '', options: store.suggestions('work').filter(x => x !== 'Nur kalibriert'), placeholder: 'z. B. Beide Stick-Module getauscht' })}
          ${comboField({ label: 'Kosten für die Teile (€, optional)', name: 'partsCost', value: moneyInput(c.partsCost), options: store.SUGGEST.partsCost, placeholder: '0,00', money: true })}
          <button type="button" data-submit class="bz-btn bz-btn-primary bz-btn-lg bz-btn-block">Speichern und weiter <i class="fas fa-chevron-right"></i></button>
        </form>`,
    });
    const form = stage.querySelector('form');
    wireCombos(form);
    stage.querySelector('[data-parts="yes"]').addEventListener('click', e => {
      form.hidden = false;
      e.currentTarget.classList.add('on');
      stage.querySelector('[data-parts="no"]').classList.remove('on');
      form.querySelector('input').focus();
    });
    stage.querySelector('[data-parts="no"]').addEventListener('click', async () => {
      await patchCtrl({
        work: c.work && c.work !== 'Nur kalibriert' && c.checks?.repair ? c.work : 'Nur kalibriert',
        status: c.status === 'bought' ? 'repair' : c.status,
        checks: { repair: false },
      });
      if (bridge.demo) bridge.demo.repaired = false;
      sound('tick');
      go(4);
    });
    onSubmit(form, async () => {
      const f = form.elements;
      await patchCtrl({
        partsCost: parseMoney(f.partsCost.value),
        work: f.work.value.trim() || 'Stick-Module getauscht',
        repairDate: today(),
        status: c.status === 'bought' ? 'repair' : c.status,
        checks: { repair: true },
      });
      if (bridge.demo) bridge.demo.repaired = true;
      sound('tick');
      go(4);
    });
  },

  center(stage) {
    calibStep(stage, {
      type: 'center',
      art: stickArt('rest'),
      title: 'Mitte kalibrieren',
      text: 'Das Tool zeigt dir nacheinander 4 Ecken: beide Sticks in die Ecke schieben, <b>loslassen</b> und erst dann auf „Weiter“ drücken. Beim Drücken auf „Weiter“ die Sticks nicht berühren.',
      button: 'Mitte kalibrieren',
      run: () => {
        const quick = $('#quick-center-calib-group').css('display') !== 'none';
        if (quick) window.executeSelectedCenterCalibration?.(); else window.calibrate_stick_centers?.();
      },
      nextStep: 5,
    });
  },

  range(stage) {
    calibStep(stage, {
      type: 'range',
      art: stickArt('circle'),
      title: 'Reichweite kalibrieren',
      text: 'Drehe beide Sticks mehrmals langsam ganz außen im Kreis. Drücke dabei nicht auf die Sticks.',
      button: 'Reichweite kalibrieren',
      run: () => window.executeSelectedRangeCalibration?.(),
      nextStep: 6,
    });
  },

  finetune(stage) {
    const supported = bridge.demo ? true : $('#ds5finetune').css('display') !== 'none';
    if (!supported) {
      stage.innerHTML = panel({
        icon: 'fa-sliders', title: 'Feinschliff',
        text: 'Für dieses Modell gibt es keinen Feinschliff. Weiter zum Speichern.',
        body: '<button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-skip>Weiter <i class="fas fa-chevron-right"></i></button>',
      });
      stage.querySelector('[data-skip]').addEventListener('click', () => go(7));
      return;
    }
    calibStep(stage, {
      type: 'finetune',
      art: stickArt('fine'),
      title: 'Feinschliff (optional)',
      text: 'Für Profis: Hier lassen sich Mitte und Kreisform genau nachjustieren. Ziel für die Kreisform: 7–9 % Abweichung.',
      button: 'Feinschliff öffnen',
      run: () => window.ds5_finetune?.(),
      nextStep: 7,
      skippable: true,
    });
  },

  save(stage) {
    const c = ctrl();
    stage.innerHTML = panel({
      icon: 'fa-floppy-disk',
      title: 'Dauerhaft speichern',
      text: 'Erst jetzt wird die Kalibrierung fest im Controller gespeichert. Ohne diesen Schritt ist sie nach einem Neustart weg.',
      body: `
        ${c.checks?.saved ? '<div class="bz-ok-line"><i class="fas fa-circle-check"></i> Bereits gespeichert</div>' : ''}
        ${state.rangeIncomplete ? '<div class="bz-warn"><i class="fas fa-triangle-exclamation"></i> <span>Die Reichweite ist noch nicht richtig kalibriert. Bitte erst den Schritt „Reichweite“ wiederholen und dann speichern.</span></div>' : ''}
        <div data-fail role="alert"></div>
        <button type="button" class="bz-btn bz-btn-success bz-btn-lg" data-run><i class="fas fa-floppy-disk"></i> Jetzt dauerhaft speichern</button>`,
    });
    const btn = stage.querySelector('[data-run]');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      showFail(stage, null);
      btn.innerHTML = '<span class="bz-spin"></span> Speichere …';
      const off = bridge.on('flashed', async d => {
        off();
        if (!state) return;
        if (d.success) {
          await patchCtrl({ checks: { saved: true } });
          sound('ok');
          go(8);
        } else {
          btn.disabled = false;
          btn.innerHTML = '<i class="fas fa-rotate-right"></i> Nochmal versuchen';
          showFail(stage, d.message || 'Die Kalibrierung wurde nicht gespeichert.');
        }
      });
      if (bridge.demo) { bridge.demoSimulate('flash'); return; }
      try { await window.flash_all_changes?.(); } catch (e) { bridge.emit('flashed', { success: false, message: e?.message }); }
    });
  },

  after(stage, next) {
    measureStep(stage, next, 'after');
  },

  async done(stage) {
    let c = ctrl();
    const qb = store.qualityOf(c.quality?.before);
    const qa = store.qualityOf(c.quality?.after);
    if (c.status === 'bought' || c.status === 'repair') {
      c = await patchCtrl({ status: 'ready', checks: { calibrated: c.checks?.calibrated || !!(c.checks?.center || c.checks?.range) } });
    }
    if (!state) return; // Reparatur-Modus wurde inzwischen geschlossen
    let resultInfo = null;
    if (qa !== null && !state.recorded?.[c.id]) {
      state.recorded = { ...(state.recorded || {}), [c.id]: true };
      resultInfo = await store.recordCalibrationResult(qa);
    }
    if (!state) return;
    const ws = store.workshopStats();
    // Bewusst ohne "?." im Vergleich: der Minifier dreht "x?.a >= 2" sonst so um, dass bei null abstürzt.
    const streak = (resultInfo && resultInfo.streak) || 0;
    const record = !!(resultInfo && resultInfo.record);
    stage.innerHTML = `
      <div class="bz-ws-panel bz-ws-finish">
        <div class="bz-score-ring" style="--q:${qa ?? 0}">
          <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="52"/><circle class="fill" cx="60" cy="60" r="52"/></svg>
          <div class="bz-score-val"><span data-count="${qa ?? 0}">0</span><small>%</small></div>
          <div class="bz-score-lbl">Qualität</div>
        </div>
        <h2 class="bz-ws-title">${qa === null ? 'Fertig' : qa >= 95 ? 'Präzisionsarbeit.' : qa >= 80 ? 'Sehr gut gemacht.' : 'Geschafft.'}</h2>
        <p class="bz-ws-text">${esc(store.controllerTitle(c))} ist jetzt <strong>bereit zum Verkauf</strong>${store.problemsOf(c).some(p => p.level === 'bad') ? ' – aber vorher die Hinweise unten klären' : ''}.
          ${record ? '<br>Neuer Qualitäts-Rekord!' : ''}
          ${streak >= 2 ? `<br>${streak} perfekte Kalibrierungen in Folge.` : ''}</p>
        ${problemsBox(store.problemsOf(ctrl()), { okText: 'Keine Auffälligkeiten gefunden.' })}
        ${qb !== null && qa !== null ? `
        <div class="bz-compare">
          <div><span>Vorher</span>${qualityBar(qb)}</div>
          <div><span>Nachher</span>${qualityBar(qa)}</div>
        </div>` : ''}
        <div class="bz-ws-stats">
          <div><strong>${ws.repaired}</strong><span>repariert</span></div>
          <div><strong>${ws.perfectStreak}</strong><span>Serie</span></div>
          <div><strong>${ws.bestQuality || '–'}${ws.bestQuality ? ' %' : ''}</strong><span>Rekord</span></div>
        </div>
        <div class="bz-btn-row center">
          <button type="button" class="bz-btn bz-btn-ghost" data-report><i class="fas fa-file-lines"></i> Prüfbericht</button>
          <button type="button" class="bz-btn bz-btn-primary" data-again><i class="fas fa-rotate"></i> Nächster Controller</button>
        </div>
      </div>`;
    countUp(stage.querySelector('[data-count]'));
    lightWave(stage.querySelector('.bz-score-ring'));
    sound('success');
    bridge.vibrate(160, 120, 300);
    bridge.lightbar(0, 200, 90);
    stage.querySelector('[data-report]').addEventListener('click', () => openReport(ctrl()));
    stage.querySelector('[data-again]').addEventListener('click', () => {
      state.cid = null;
      go(bridge.connection ? 1 : 0);
    });
    renderSteps();
  },
};

// ---------- Komplett-Check & Akku ----------

function batterySnapshot() {
  const b = bridge.battery;
  if (!b) return null;
  return { level: b.level, error: !!b.error, low: !b.error && b.level < 20 && !b.charging, at: today() };
}

function batteryInfo() {
  const b = bridge.battery;
  if (!b) return '';
  const bad = b.error || (b.level < 20 && !b.charging);
  return `<div class="${bad ? 'bad' : 'good'}"><span>Akku</span><strong>${b.error ? '<i class="fas fa-triangle-exclamation"></i> Fehler' : `${b.level} %${b.charging ? ' (lädt)' : ''}`}</strong></div>`;
}

function quickTestSummary(tests, isAfter) {
  const entries = Object.entries(tests || {}).filter(([, v]) => v !== null && v !== undefined);
  const failed = entries.filter(([, v]) => v === false).map(([k]) => store.TEST_NAMES[k] || k);
  const head = `<div class="bz-qt-head"><i class="fas fa-list-check"></i><div><strong>Komplett-Check</strong>
    <span>Tasten, Trigger, Vibration, Licht, Lautsprecher, Mikrofon, Touchpad, Bewegungssensor, USB</span></div></div>`;
  if (!entries.length) {
    return `${head}<button type="button" class="bz-btn bz-btn-ghost bz-btn-block" data-qt><i class="fas fa-vial"></i> Komplett-Check starten</button>`;
  }
  return `${head}
    ${failed.length
      ? `<div class="bz-problems"><div class="bz-problems-title"><i class="fas fa-triangle-exclamation"></i> ${failed.length} ${failed.length === 1 ? 'Problem' : 'Probleme'} gefunden</div>
         <ul>${failed.map(n => `<li class="bad"><i class="fas fa-circle-xmark"></i> ${esc(n)}</li>`).join('')}</ul></div>`
      : `<div class="bz-ok-line"><i class="fas fa-circle-check"></i> ${entries.length} Tests bestanden</div>`}
    <button type="button" class="bz-link" data-qt>${isAfter ? 'Check wiederholen' : 'Check wiederholen'}</button>`;
}

// ---------- Kalibrier-Schritt (nutzt die vorhandenen Tool-Dialoge) ----------

function calibStep(stage, { type, art, title, text, button, run, nextStep, skippable }) {
  const c = ctrl();
  const isDone = type === 'center' ? (c.checks?.center || c.checks?.calibrated) : type === 'range' ? (c.checks?.range || c.checks?.calibrated) : c.checks?.finetune;
  if (bridge.connection?.isClone) {
    stage.innerHTML = panel({ icon: 'fa-ban', title, text: 'Nachbauten lassen sich mit dem Tool nicht kalibrieren.' });
    return;
  }
  if (bridge.connection?.outdatedFirmware) {
    stage.innerHTML = panel({ icon: 'fa-download', title: 'Erst den Controller aktualisieren', text: 'Die Software auf diesem Controller ist zu alt zum Kalibrieren. Aktualisiere ihn an der PS5 oder am PC mit der App „PlayStation Accessories“ und verbinde ihn danach neu.' });
    return;
  }
  stage.innerHTML = panel({
    art,
    title,
    text,
    body: `
      ${isDone ? '<div class="bz-ok-line"><i class="fas fa-circle-check"></i> Bereits erledigt – du kannst es wiederholen.</div>' : ''}
      ${bridge.demo ? '<div class="bz-warn"><i class="fas fa-flask"></i> Demo: Hier wird nur vorgespielt, kein echter Controller kalibriert.</div>' : ''}
      <div data-fail role="alert"></div>
      <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-run>${button}</button>
      ${skippable || isDone ? `<button type="button" class="bz-link" data-skip>${isDone ? 'Weiter' : 'Überspringen'}</button>` : ''}`,
  });
  stage.querySelector('[data-skip]')?.addEventListener('click', () => go(nextStep));
  stage.querySelector('[data-run]').addEventListener('click', () => {
    state.calibOff?.();
    showFail(stage, null);
    const off = bridge.on('calibrated', async d => {
      if (d.type !== type) return;
      off();
      state.calibOff = null;
      if (!state) return;
      if (type === 'range') state.rangeIncomplete = !d.success;
      if (d.success) {
        const checks = { [type]: true, saved: false }; // neue Werte müssen neu gespeichert werden
        if (type === 'range' || (type === 'center' && c.checks?.range)) checks.calibrated = true;
        await patchCtrl({ checks });
        sound('ok');
        toast(type === 'center' ? 'Mitte kalibriert.' : type === 'range' ? 'Reichweite kalibriert.' : 'Feinschliff übernommen.');
        go(nextStep);
      } else if (d.message) {
        showFail(stage, d.message);
      }
    });
    state.calibOff = off;
    if (bridge.demo) bridge.demoSimulate(type); else run();
  });
}

// Grund für einen Fehler sichtbar im Schritt anzeigen (bleibt stehen, anders als eine kurze Meldung)
function showFail(stage, message) {
  const box = stage.querySelector('[data-fail]');
  if (!box) return;
  box.innerHTML = message
    ? `<div class="bz-warn"><i class="fas fa-triangle-exclamation"></i> <span><strong>Das hat nicht geklappt.</strong> ${esc(message)}<br>Tipp: Kabel prüfen, Controller neu verbinden und nochmal versuchen.</span></div>`
    : '';
}

function stickArt(kind) {
  return `
    <div class="bz-ws-art">
      <div class="bz-stick-art ${kind}" aria-hidden="true">
        <div class="bz-stick-base"><div class="bz-stick-ring"></div><div class="bz-stick-thumb"></div></div>
        <div class="bz-stick-base"><div class="bz-stick-ring"></div><div class="bz-stick-thumb"></div></div>
      </div>
    </div>`;
}

function countUp(elm) {
  if (!elm) return;
  const target = +elm.dataset.count;
  if (reducedMotion()) { elm.textContent = target; return; }
  const t0 = performance.now();
  const tick = now => {
    const t = Math.min(1, (now - t0) / 1200);
    elm.textContent = Math.round(target * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- Messung: Ruhe in der Mitte + Kreisform ----------

function stopMeasure() {
  if (state?.measure) {
    cancelAnimationFrame(state.measure.raf);
    clearTimeout(state.measure.timer);
    state.measure = null;
  }
}

function numberOfSticks() {
  try { return bridge.getController()?.currentController?.getNumberOfSticks?.() || 2; } catch { return 2; }
}

function measureStep(stage, next, which) {
  const c = ctrl();
  const existing = c.quality?.[which];
  const q = store.qualityOf(existing);
  const isAfter = which === 'after';
  stage.innerHTML = panel({
    icon: 'fa-wave-square',
    title: isAfter ? 'Test nachher' : 'Test vorher',
    text: isAfter
      ? 'Jetzt zeigt sich, wie gut die Reparatur ist. Gleiche Messung wie vorher – und am besten noch einmal den Komplett-Check.'
      : 'Wir messen, wie stark die Sticks driften. Danach prüft der Komplett-Check alles andere, damit du keine versteckten Fehler mitkaufst.',
    body: `
      ${existing ? `<div class="bz-ok-line"><i class="fas fa-circle-check"></i> Gemessen: ${qualityBar(q)}</div>` : ''}
      <div class="bz-measure" hidden></div>
      <div class="bz-btn-row center bz-measure-start">
        <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-measure><i class="fas fa-play"></i> ${existing ? 'Neu messen' : 'Messung starten'}</button>
      </div>
      <div class="bz-qt-card">${quickTestSummary(c[isAfter ? 'testsAfter' : 'testsBefore'], isAfter)}</div>
      ${existing ? '<button type="button" class="bz-link" data-skip>Weiter</button>' : ''}`,
  });
  stage.querySelector('[data-skip]')?.addEventListener('click', () => go(state.step + 1));
  stage.querySelector('.bz-qt-card').addEventListener('click', e => {
    if (!e.target.closest('[data-qt]')) return;
    if (bridge.demo) { toast('Der Komplett-Check braucht einen echten Controller.', 'info'); return; }
    const off = bridge.on('quicktest', async d => {
      if (!state || !ctrl()) return off();
      await patchCtrl({ [isAfter ? 'testsAfter' : 'testsBefore']: d.tests });
      const card = stage.querySelector('.bz-qt-card');
      if (card) card.innerHTML = quickTestSummary(d.tests, isAfter);
    });
    const modal = document.getElementById('quickTestModal');
    modal?.addEventListener('hidden.bs.modal', () => off(), { once: true });
    window.show_quick_test_modal?.();
  });
  stage.querySelector('[data-measure]').addEventListener('click', () => {
    stage.querySelector('.bz-measure-start').hidden = true;
    stage.querySelectorAll('.bz-ws-art, .bz-ws-text, .bz-ok-line, [data-skip], .bz-qt-card').forEach(n => { n.style.display = 'none'; });
    const box = stage.querySelector('.bz-measure');
    box.hidden = false;
    runMeasurement(box, async result => {
      const quality = store.qualityOf(result);
      const checks = isAfter ? { testAfter: true } : { testBefore: true };
      await patchCtrl({ quality: { ...(ctrl().quality || {}), [which]: result }, checks });
      sound('ok');
      box.innerHTML = resultView(result, quality, isAfter ? store.qualityOf(ctrl().quality?.before) : null);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bz-btn bz-btn-primary bz-btn-lg';
      btn.innerHTML = 'Weiter <i class="fas fa-chevron-right"></i>';
      btn.addEventListener('click', () => go(state.step + 1));
      box.appendChild(btn);
      const qt = stage.querySelector('.bz-qt-card');
      if (qt) { qt.style.display = ''; box.insertBefore(qt, btn); }
    });
  });
}

function resultView(r, quality, before) {
  const pct = v => (v * 100).toFixed(1).replace('.', ',') + ' %';
  const circ = v => v ? v.toFixed(1).replace('.', ',') + ' %' : '–';
  const verdictCenter = v => v < 0.01 ? 'ruhig' : v < 0.03 ? 'leichte Abweichung' : v < 0.06 ? 'spürbarer Drift' : 'starker Drift';
  const verdictCirc = v => !v ? '' : v < 7 ? 'zu rund' : v <= 9 ? 'im Zielbereich' : v <= 14 ? 'etwas eckig' : 'deutlich daneben';
  return `
    <div class="bz-result">
      <div class="bz-result-score"><span>${quality ?? '–'}</span><small>% Qualität</small></div>
      ${before !== null && before !== undefined ? `<div class="bz-compare"><div><span>Vorher</span>${qualityBar(before)}</div><div><span>Nachher</span>${qualityBar(quality)}</div></div>` : ''}
      <table class="bz-result-table">
        <tr><th></th><th>In Ruhe</th><th>Kreisform <small>(Ziel 7–9 %)</small></th></tr>
        ${['left', 'right'].filter(s => r[s]).map(s => `
          <tr><td>${s === 'left' ? 'Links' : 'Rechts'}</td>
          <td>${pct(r[s].center)}<small>${verdictCenter(r[s].center)}</small></td>
          <td>${circ(r[s].circ)}<small>${verdictCirc(r[s].circ)}</small></td></tr>`).join('')}
      </table>
    </div>`;
}

function runMeasurement(box, onDone) {
  const sticks = numberOfSticks() === 1 ? ['left'] : ['left', 'right'];
  const N = CIRCULARITY_DATA_SIZE;
  const data = { left: new Array(N).fill(0), right: new Array(N).fill(0) };
  const rest = { left: [], right: [] };
  const trail = { left: [], right: [] };
  const m = { raf: 0, timer: 0, phase: 'rest', t0: performance.now() };
  state.measure = m;
  if (bridge.demo) bridge.demo.phase = 'rest';

  box.innerHTML = `
    <div class="bz-measure-head">
      <div class="bz-measure-phase">Schritt 1 von 2</div>
      <div class="bz-measure-title">Sticks loslassen</div>
      <div class="bz-measure-sub">Nicht berühren – wir messen die Ruhe-Position.</div>
    </div>
    <div class="bz-measure-sticks">
      ${sticks.map(s => `<div class="bz-mstick"><canvas width="220" height="220" data-s="${s}"></canvas><span>${s === 'left' ? 'Links' : 'Rechts'}</span></div>`).join('')}
    </div>
    <div class="bz-measure-bar"><div></div></div>
    <button type="button" class="bz-link" data-finish hidden>Messung jetzt abschließen</button>`;
  const canvases = Object.fromEntries(sticks.map(s => [s, box.querySelector(`canvas[data-s="${s}"]`)]));
  const bar = box.querySelector('.bz-measure-bar div');
  const finishBtn = box.querySelector('[data-finish]');
  const REST_MS = 3000;

  const finish = () => {
    stopMeasure();
    const result = {};
    for (const s of sticks) {
      const r = rest[s];
      const center = r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
      result[s] = { center, circ: calculateCircularityError(data[s]) || null };
    }
    result.at = new Date().toISOString();
    onDone(result);
  };
  finishBtn.addEventListener('click', finish);

  const coverage = s => data[s].filter(v => v > 0.6).length / N;

  function draw(s, pos) {
    const cv = canvases[s];
    const ctx = cv.getContext('2d');
    const W = cv.width, cx = W / 2, cy = W / 2, R = W * 0.38;
    const dark = true; // Reparatur-Modus ist immer dunkel
    ctx.clearRect(0, 0, W, W);
    // Grundring
    ctx.lineWidth = 2;
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.12)' : 'rgba(10,30,80,0.12)';
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    // Segmente
    for (let i = 0; i < N; i++) {
      const a0 = (i - 0.5) / N * Math.PI * 2;
      const a1 = (i + 0.5) / N * Math.PI * 2;
      const v = data[s][i];
      ctx.beginPath();
      ctx.arc(cx, cy, R + 12, a0 + 0.02, a1 - 0.02);
      ctx.lineWidth = 8;
      ctx.strokeStyle = v > 0.6 ? `hsla(${210 - Math.min(60, Math.abs(v - 1) * 300)}, 95%, 62%, 0.95)` : (dark ? 'rgba(255,255,255,0.08)' : 'rgba(10,30,80,0.08)');
      ctx.stroke();
    }
    // Spur
    const tr = trail[s];
    for (let i = 1; i < tr.length; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + tr[i - 1].x * R, cy + tr[i - 1].y * R);
      ctx.lineTo(cx + tr[i].x * R, cy + tr[i].y * R);
      ctx.strokeStyle = `rgba(100,170,255,${i / tr.length * 0.8})`;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    // Mittelkreuz
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.25)' : 'rgba(10,30,80,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - 8, cy); ctx.lineTo(cx + 8, cy); ctx.moveTo(cx, cy - 8); ctx.lineTo(cx, cy + 8); ctx.stroke();
    // Punkt
    if (pos) {
      const px = cx + pos.x * R, py = cy + pos.y * R;
      ctx.shadowColor = 'rgba(80,160,255,0.9)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#e8f1ff';
      ctx.beginPath(); ctx.arc(px, py, 7, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }
    if (m.phase === 'circle') {
      ctx.fillStyle = dark ? '#cfe0ff' : '#0a3b9c';
      ctx.font = '600 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(coverage(s) * 100)} %`, cx, cy + R * 0.55);
    }
  }

  function frame(now) {
    if (!state || state.measure !== m) return;
    const st = bridge.getSticks();
    for (const s of sticks) {
      const p = st?.[s];
      if (!p) { draw(s, null); continue; }
      if (m.phase === 'rest') {
        if (now - m.t0 > 800) rest[s].push(Math.hypot(p.x, p.y));
      } else {
        const dist = Math.hypot(p.x, p.y);
        const idx = (Math.round(Math.atan2(p.y, p.x) * N / 2 / Math.PI) + N) % N;
        data[s][idx] = Math.max(data[s][idx], dist);
        trail[s].push({ x: p.x, y: p.y });
        if (trail[s].length > 40) trail[s].shift();
      }
      draw(s, p);
    }
    if (m.phase === 'rest') {
      const t = Math.min(1, (now - m.t0) / REST_MS);
      bar.style.width = `${t * 100}%`;
      if (t >= 1) {
        m.phase = 'circle';
        m.circleT0 = now;
        if (bridge.demo) bridge.demo.phase = 'circle';
        sound('tick');
        box.querySelector('.bz-measure-phase').textContent = 'Schritt 2 von 2';
        box.querySelector('.bz-measure-title').textContent = 'Sticks im Kreis drehen';
        box.querySelector('.bz-measure-sub').textContent = 'Beide Sticks langsam ganz außen herum drehen, bis der Ring voll ist.';
        box.classList.add('circle');
      }
    } else {
      const cov = Math.min(...sticks.map(coverage));
      bar.style.width = `${cov * 100}%`;
      // Nach 15 Sekunden immer anbieten: ein defekter Stick erreicht den Rand evtl. nie
      finishBtn.hidden = cov < 0.75 && now - m.circleT0 < 15000;
      if (cov >= 0.97) {
        if (!m.full) { m.full = performance.now(); }
        else if (performance.now() - m.full > 700) { finish(); return; }
      }
    }
    m.raf = requestAnimationFrame(frame);
  }
  m.raf = requestAnimationFrame(frame);
}
