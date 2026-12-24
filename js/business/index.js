'use strict';

// Einstieg des Business-Teils: Sperre, Navigation, Ansichten.

import * as db from './db.js';
import * as store from './store.js';
import { requireUnlock, lockNow } from './lock.js';
import { trophyPopup } from './ui.js';
import { bridge } from './bridge.js';
import { renderDashboard } from './views/dashboard.js';
import { renderControllers, openControllerForm } from './views/controllers.js';
import { renderCustomers, openCustomerForm } from './views/customers.js';
import { renderMoney, openTransactionForm } from './views/money.js';
import { renderAnleitung } from './views/anleitung.js';
import { openSettings } from './views/settings.js';
import { openWorkshop } from './workshop.js';
import { openSheet, toast } from './ui.js';
import { initViewportFix } from './viewport.js';

export { bridge };

const VIEWS = {
  start: { title: 'Übersicht', render: renderDashboard },
  controllers: { title: 'Meine Controller', render: renderControllers },
  customers: { title: 'Kunden', render: renderCustomers },
  money: { title: 'Geld', render: renderMoney },
  werkstatt: { title: 'Werkstatt', render: null },
  anleitung: { title: 'Reparatur-Anleitung', render: renderAnleitung },
};

let current = 'start';

export function go(view, opts = {}) {
  if (!VIEWS[view]) view = 'start';
  current = view;
  document.querySelectorAll('.bz-view').forEach(v => { v.hidden = v.dataset.view !== view; });
  document.querySelectorAll('[data-nav]').forEach(b => {
    const on = b.dataset.nav === view;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.body.dataset.bzView = view;
  document.getElementById('bz-top-title').textContent = VIEWS[view].title;
  try { if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view); } catch { /* Vorschau-Rahmen */ }
  refresh(opts);
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' });
}

function refresh(opts = {}) {
  const v = VIEWS[current];
  if (!v.render) return;
  const host = document.querySelector(`.bz-view[data-view="${current}"]`);
  v.render(host, { go, ...opts });
}

export function openNewMenu() {
  const s = openSheet({
    title: 'Neu',
    body: `
      <div class="bz-action-grid">
        <button type="button" class="bz-action" data-a="buy"><i class="fas fa-cart-arrow-down"></i><span>Controller gekauft</span></button>
        <button type="button" class="bz-action" data-a="sell"><i class="fas fa-hand-holding-dollar"></i><span>Controller verkauft</span></button>
        <button type="button" class="bz-action" data-a="expense"><i class="fas fa-receipt"></i><span>Ausgabe / Einnahme</span></button>
        <button type="button" class="bz-action" data-a="customer"><i class="fas fa-user-plus"></i><span>Kunde</span></button>
        <button type="button" class="bz-action bz-action-wide" data-a="workshop"><i class="fas fa-screwdriver-wrench"></i><span>Reparatur starten</span></button>
      </div>`,
  });
  s.body.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    s.close();
    if (a === 'buy') openControllerForm(null);
    if (a === 'sell') sellPicker();
    if (a === 'expense') openTransactionForm({ type: 'expense' });
    if (a === 'customer') openCustomerForm(null);
    if (a === 'workshop') openWorkshop();
  });
}

function sellPicker() {
  const items = store.controllers().filter(c => c.status !== 'sold');
  if (!items.length) {
    openControllerForm(null, { status: 'sold' });
    return;
  }
  const s = openSheet({
    title: 'Welcher Controller wurde verkauft?',
    body: `<div class="bz-pick-list">${items.map(c => `
      <button type="button" class="bz-pick" data-id="${c.id}">
        <span class="bz-pick-title">${store.controllerTitle(c).replace(/</g, '&lt;')}</span>
        <span class="bz-pill bz-pill-${store.STATUS[c.status]?.cls}">${store.STATUS[c.status]?.label}</span>
      </button>`).join('')}</div>`,
  });
  s.body.addEventListener('click', e => {
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (!id) return;
    s.close();
    openControllerForm(db.get('controllers', id), { status: 'sold', focusSell: true });
  });
}

function initShell() {
  document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => go(b.dataset.nav)));
  document.querySelectorAll('[data-bz-lock]').forEach(b => b.addEventListener('click', lockNow));
  document.querySelectorAll('[data-bz-settings]').forEach(b => b.addEventListener('click', openSettings));
  document.getElementById('bz-fab').addEventListener('click', openNewMenu);
  document.querySelectorAll('[data-bz-workshop]').forEach(b => b.addEventListener('click', () => openWorkshop()));

  // Stickdrift-Hinweis: einmal wegklicken = auf diesem Gerät ausgeblendet
  const note = document.getElementById('bz-drift-note');
  if (note) {
    try { if (localStorage.getItem('bz.driftNoteHidden') === '1') note.hidden = true; } catch { /* Vorschau */ }
    note.querySelector('.bz-drift-x')?.addEventListener('click', () => {
      note.hidden = true;
      try { localStorage.setItem('bz.driftNoteHidden', '1'); } catch { /* Vorschau */ }
    });
  }

  let pending = null;
  db.onChange(() => {
    // Mehrere Änderungen zusammenfassen
    if (pending) return;
    pending = requestAnimationFrame(() => { pending = null; refresh({ keepScroll: true }); });
  });
  store.onTrophy(t => trophyPopup(t));
  db.onError(e => {
    if (e?.code === 'no_session') { toast('Die Anmeldung ist abgelaufen. Bitte neu anmelden.', 'warn'); setTimeout(lockNow, 1500); return; }
    toast(`Nicht gespeichert: ${e?.message || 'Unbekannter Fehler'}`, 'warn');
  });

  // Online-Datenbank: beim Zurückkehren in den Tab den neuesten Stand holen
  // (z. B. wenn am Handy etwas eingetragen wurde).
  let lastSync = Date.now();
  const sync = async () => {
    if (!db.isCloud() || document.visibilityState !== 'visible' || Date.now() - lastSync < 15000) return;
    if (document.querySelector('.bz-sheet-backdrop, .bz-ws')) return; // nicht mitten in einer Eingabe
    lastSync = Date.now();
    try {
      if ((await db.syncFromCloud()) === 'relock') lockNow();
    } catch (e) {
      if (e?.code === 'no_session') lockNow();
    }
  };
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('hashchange', () => {
    const v = location.hash.slice(1);
    if (v && v !== current && VIEWS[v]) go(v);
  });

  go(location.hash.slice(1) || 'start');
}

export async function initBusiness() {
  initViewportFix();
  await requireUnlock();
  try { await store.resetTrophiesOnce(); } catch (e) { console.warn('Trophäen-Neustart:', e); }
  initShell();
  store.checkTrophies();
}
