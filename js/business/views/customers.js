'use strict';

import * as store from '../store.js';
import * as db from '../db.js';
import { eur, esc, relTime, waLink, telLink } from '../util.js';
import { openSheet, confirmDialog, toast, comboField, wireCombos } from '../ui.js';
import { openControllerForm, controllerListForCustomer } from './controllers.js';

let query = '';
let sort = 'name';

function initials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('');
}

export function renderCustomers(host) {
  const q = query.trim().toLowerCase();
  let items = store.customers().map(c => ({ c, s: store.customerStats(c.id) }));
  if (q) items = items.filter(({ c }) => [c.name, c.phone, c.email, c.city, c.note].join(' ').toLowerCase().includes(q));
  if (sort === 'best') items.sort((a, b) => b.s.revenue - a.s.revenue);
  if (sort === 'recent') items.sort((a, b) => (b.s.lastPurchase || '').localeCompare(a.s.lastPurchase || ''));

  host.innerHTML = `
    <div class="bz-toolbar">
      <label class="bz-search"><i class="fas fa-magnifying-glass"></i>
        <input type="search" placeholder="Suchen: Name, Telefon, Ort …" value="${esc(query)}" aria-label="Kunden suchen">
      </label>
      <button type="button" class="bz-btn bz-btn-primary" data-new><i class="fas fa-user-plus"></i><span>Kunde</span></button>
    </div>
    <div class="bz-chips">
      ${[['name', 'A–Z'], ['best', 'Beste Kunden'], ['recent', 'Zuletzt gekauft']].map(([k, l]) => `<button type="button" class="bz-chip ${sort === k ? 'active' : ''}" data-s="${k}">${l}</button>`).join('')}
    </div>
    ${items.length ? `<div class="bz-people">${items.map(({ c, s }) => `
      <button type="button" class="bz-person" data-id="${c.id}">
        <span class="bz-avatar">${esc(initials(c.name))}</span>
        <span class="bz-person-main">
          <strong>${esc(c.name)}</strong>
          <small>${s.count ? `${s.count} ${s.count === 1 ? 'Kauf' : 'Käufe'} · zuletzt ${relTime(s.lastPurchase)}` : (s.soldToUs.length ? `hat ${s.soldToUs.length} Controller verkauft` : esc(c.source || 'noch kein Kauf'))}</small>
        </span>
        <span class="bz-amount">${s.revenue ? eur(s.revenue) : ''}</span>
      </button>`).join('')}</div>` : `
      <div class="bz-empty-big">
        <i class="fas fa-users"></i>
        <h3>${store.customers().length ? 'Nichts gefunden' : 'Noch keine Kunden'}</h3>
        <p>Kunden kannst du auch direkt beim Verkauf eines Controllers anlegen.</p>
      </div>`}`;

  const input = host.querySelector('.bz-search input');
  input.addEventListener('input', () => {
    query = input.value;
    const pos = input.selectionStart;
    renderCustomers(host);
    const ni = host.querySelector('.bz-search input');
    ni.focus();
    ni.setSelectionRange(pos, pos);
  });
  host.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => { sort = b.dataset.s; renderCustomers(host); }));
  host.querySelector('[data-new]').addEventListener('click', () => openCustomerForm(null));
  host.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => openCustomerDetail(b.dataset.id)));
}

export function openCustomerDetail(id) {
  const c = db.get('customers', id);
  if (!c) return;
  const s = store.customerStats(id);
  const wa = waLink(c.phone);
  const tel = telLink(c.phone);
  const sheet = openSheet({
    title: c.name,
    wide: true,
    body: `
      <div class="bz-person-head">
        <span class="bz-avatar lg">${esc(initials(c.name))}</span>
        <div>
          <div class="bz-muted">${esc([c.city, c.source].filter(Boolean).join(' · '))}</div>
          <div class="bz-contact">
            ${tel ? `<a class="bz-btn bz-btn-ghost" href="${tel}"><i class="fas fa-phone"></i> Anrufen</a>` : ''}
            ${wa ? `<a class="bz-btn bz-btn-ghost" href="${wa}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i> WhatsApp</a>` : ''}
            ${c.email ? `<a class="bz-btn bz-btn-ghost" href="mailto:${esc(c.email)}"><i class="fas fa-envelope"></i> E-Mail</a>` : ''}
          </div>
        </div>
      </div>
      <div class="bz-kpis small">
        <div class="bz-kpi"><div class="bz-kpi-label">Umsatz</div><div class="bz-kpi-value">${eur(s.revenue)}</div></div>
        <div class="bz-kpi"><div class="bz-kpi-label">Käufe</div><div class="bz-kpi-value">${s.count}</div></div>
        <div class="bz-kpi"><div class="bz-kpi-label">Letzter Kauf</div><div class="bz-kpi-value sm">${s.lastPurchase ? relTime(s.lastPurchase) : '–'}</div></div>
      </div>
      <h3 class="bz-h3">Hat gekauft</h3>
      ${controllerListForCustomer(s.bought, 'sell')}
      ${s.soldToUs.length ? `<h3 class="bz-h3">Hat uns verkauft</h3>${controllerListForCustomer(s.soldToUs, 'buy')}` : ''}
      ${c.note ? `<h3 class="bz-h3">Notiz</h3><p>${esc(c.note)}</p>` : ''}`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost bz-text-danger" data-del><i class="fas fa-trash"></i></button>
              <button type="button" class="bz-btn bz-btn-ghost" data-close>Schließen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-edit><i class="fas fa-pen"></i> Bearbeiten</button>`,
  });
  sheet.body.querySelectorAll('[data-cid]').forEach(r => r.addEventListener('click', () => { sheet.close(); openControllerForm(db.get('controllers', r.dataset.cid)); }));
  sheet.node.querySelector('[data-edit]').addEventListener('click', () => { sheet.close(); openCustomerForm(c); });
  sheet.node.querySelector('[data-del]').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Kunden löschen?', text: `${esc(c.name)} wird aus der Kartei gelöscht. Verkäufe und Buchungen bleiben erhalten.`, okLabel: 'Löschen', danger: true }))) return;
    await store.deleteCustomer(c.id);
    sheet.close();
    toast('Kunde gelöscht.');
  });
}

export function openCustomerForm(existing, { onSaved } = {}) {
  const c = existing || {};
  const s = openSheet({
    title: existing ? 'Kunde bearbeiten' : 'Neuer Kunde',
    body: `
      <form class="bz-form" novalidate>
        <label class="bz-field"><span>Name *</span><input name="name" value="${esc(c.name)}" required autocomplete="off"></label>
        <label class="bz-field"><span>Telefon / WhatsApp</span><input name="phone" type="tel" inputmode="tel" value="${esc(c.phone)}"></label>
        ${comboField({ label: 'Woher kennt er/sie dich?', name: 'source', value: c.source, options: store.suggestions('source', { table: 'customers' }), placeholder: 'z. B. Kleinanzeigen' })}
        <details class="bz-more" ${c.email || c.city || c.note ? 'open' : ''}>
          <summary>Mehr Angaben <small>(optional)</small></summary>
          <label class="bz-field"><span>E-Mail</span><input name="email" type="email" inputmode="email" value="${esc(c.email)}"></label>
          ${comboField({ label: 'Wohnort', name: 'city', value: c.city, options: store.suggestions('city', { table: 'customers', max: 5 }) })}
          <label class="bz-field"><span>Notiz</span><textarea name="note" rows="2">${esc(c.note)}</textarea></label>
        </details>
        <p class="bz-hint"><i class="fas fa-shield-halved"></i> Datenschutz: Nur speichern, was du wirklich brauchst. Die Daten sind verschlüsselt.</p>
        <div class="bz-lock-msg" role="alert"></div>
      </form>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save><i class="fas fa-check"></i> Speichern</button>`,
  });
  const form = s.body.querySelector('form');
  wireCombos(form);
  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    const name = form.elements.name.value.trim();
    if (!name) { s.body.querySelector('.bz-lock-msg').textContent = 'Bitte einen Namen eingeben.'; form.elements.name.focus(); return; }
    const saved = await store.saveCustomer({
      ...c,
      name,
      phone: form.elements.phone.value.trim(),
      email: form.elements.email.value.trim(),
      city: form.elements.city.value.trim(),
      source: form.elements.source.value.trim(),
      note: form.elements.note.value.trim(),
    });
    s.close();
    toast('Kunde gespeichert.');
    onSaved?.(saved);
  });
}
