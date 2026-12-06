'use strict';

import * as store from '../store.js';
import * as db from '../db.js';
import { bridge } from '../bridge.js';
import { eur, esc, fmtDate, today, parseMoney, moneyInput } from '../util.js';
import { openSheet, confirmDialog, toast, statusPill, qualityBar, sound } from '../ui.js';
import { openCustomerForm } from './customers.js';
import { openWorkshop } from '../workshop.js';
import { openReport } from '../report.js';

let filter = 'open';
let query = '';

export function renderControllers(host) {
  const all = store.controllers();
  const q = query.trim().toLowerCase();
  const items = all.filter(c => {
    if (filter === 'open' && c.status === 'sold') return false;
    if (filter !== 'open' && filter !== 'all' && c.status !== filter) return false;
    if (!q) return true;
    const buyer = c.buyerId ? db.get('customers', c.buyerId)?.name : '';
    return [c.nr, c.model, c.color, c.serial, c.condition, c.work, c.note, buyer].join(' ').toLowerCase().includes(q);
  });
  const count = s => all.filter(c => s === 'open' ? c.status !== 'sold' : s === 'all' ? true : c.status === s).length;
  const chips = [['open', 'Offen'], ['bought', 'Gekauft'], ['repair', 'In Reparatur'], ['ready', 'Bereit'], ['sold', 'Verkauft'], ['all', 'Alle']];

  host.innerHTML = `
    <div class="bz-toolbar">
      <label class="bz-search"><i class="fas fa-magnifying-glass"></i>
        <input type="search" placeholder="Suchen: Nummer, Modell, Farbe, Seriennummer …" value="${esc(query)}" aria-label="Controller suchen">
      </label>
      <button type="button" class="bz-btn bz-btn-primary" data-new><i class="fas fa-plus"></i><span>Controller</span></button>
    </div>
    <div class="bz-chips" role="tablist">
      ${chips.map(([k, l]) => `<button type="button" class="bz-chip ${filter === k ? 'active' : ''}" data-f="${k}">${l}<span>${count(k)}</span></button>`).join('')}
    </div>
    ${items.length ? `<div class="bz-cards">${items.map(card).join('')}</div>` : `
      <div class="bz-empty-big">
        <i class="fas fa-gamepad"></i>
        <h3>${all.length ? 'Nichts gefunden' : 'Noch keine Controller'}</h3>
        <p>${all.length ? 'Ändere die Suche oder den Filter.' : 'Lege deinen ersten gekauften Controller an.'}</p>
        ${all.length ? '' : '<button type="button" class="bz-btn bz-btn-primary" data-new><i class="fas fa-plus"></i> Ersten Controller anlegen</button>'}
      </div>`}`;

  const input = host.querySelector('.bz-search input');
  input.addEventListener('input', () => {
    query = input.value;
    const pos = input.selectionStart;
    renderControllers(host);
    const ni = host.querySelector('.bz-search input');
    ni.focus();
    ni.setSelectionRange(pos, pos);
  });
  host.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; renderControllers(host); }));
  host.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => openControllerForm(null)));
  host.querySelectorAll('[data-cid]').forEach(b => b.addEventListener('click', () => openControllerForm(db.get('controllers', b.dataset.cid))));
}

function card(c) {
  const profit = store.controllerProfit(c);
  const sold = c.status === 'sold';
  const q = store.qualityOf(c.quality?.after);
  const done = store.WORKFLOW.filter(w => c.checks?.[w.k]).length;
  return `
    <button type="button" class="bz-ccard" data-cid="${c.id}">
      <div class="bz-ccard-top">
        <span class="bz-ccard-nr">#${c.nr}</span>
        ${statusPill(c.status, store.STATUS)}
      </div>
      <div class="bz-ccard-title">${esc(c.model || 'Controller')}</div>
      <div class="bz-ccard-sub">${esc([c.color, c.condition].filter(Boolean).join(' · ') || '—')}</div>
      <div class="bz-progress" aria-label="Fortschritt ${done} von ${store.WORKFLOW.length}">
        ${store.WORKFLOW.map(w => `<span class="${c.checks?.[w.k] ? 'on' : ''}"></span>`).join('')}
      </div>
      <div class="bz-ccard-foot">
        <span class="bz-muted">${q !== null ? `Qualität ${q} %` : `Einkauf ${eur(c.buyPrice)}`}</span>
        ${sold ? `<span class="bz-amount ${profit >= 0 ? 'pos' : 'neg'}">${profit >= 0 ? '+' : '−'}${eur(Math.abs(profit))}</span>` : ''}
      </div>
    </button>`;
}

function customerOptions(selected) {
  return `<option value="">— niemand ausgewählt —</option>` +
    store.customers().map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('') +
    `<option value="__new">+ Neuen Kunden anlegen …</option>`;
}

function wireCustomerSelect(sel) {
  let prev = sel.value;
  sel.addEventListener('focus', () => { prev = sel.value; });
  sel.addEventListener('change', () => {
    if (sel.value !== '__new') { prev = sel.value; return; }
    sel.value = prev;
    openCustomerForm(null, {
      onSaved: saved => {
        sel.innerHTML = customerOptions(saved.id);
        prev = saved.id;
      },
    });
  });
}

export function openControllerForm(existing, preset = {}) {
  const isNew = !existing;
  const c = existing ? { ...existing, ...preset } : {
    status: 'bought', buyDate: today(), checks: {}, model: '', ...preset,
  };
  if (c.status === 'sold' && !c.sellDate) c.sellDate = today();
  const conn = bridge.connection;
  const profit = store.controllerProfit(c);
  const qb = store.qualityOf(c.quality?.before);
  const qa = store.qualityOf(c.quality?.after);

  const body = `
    ${!isNew ? `
    <div class="bz-detail-head">
      <div class="bz-detail-stat"><span>Gewinn</span><strong class="${c.status === 'sold' ? (profit >= 0 ? 'pos' : 'neg') : ''}">${c.status === 'sold' ? eur(profit) : 'offen'}</strong></div>
      <div class="bz-detail-stat"><span>Qualität vorher</span>${qualityBar(qb)}</div>
      <div class="bz-detail-stat"><span>Qualität nachher</span>${qualityBar(qa)}</div>
    </div>
    <div class="bz-checklist">
      ${store.WORKFLOW.map(w => `<label class="bz-check ${c.checks?.[w.k] ? 'on' : ''}"><input type="checkbox" name="chk_${w.k}" ${c.checks?.[w.k] ? 'checked' : ''}><i class="fas fa-check"></i><span>${w.label}</span></label>`).join('')}
    </div>
    ${c.isClone ? '<div class="bz-warn"><i class="fas fa-triangle-exclamation"></i> Achtung: Dieser Controller wurde als <strong>Fälschung</strong> erkannt.</div>' : ''}
    ` : ''}

    ${conn ? `<button type="button" class="bz-btn bz-btn-ghost bz-btn-block" data-take><i class="fas fa-plug-circle-check"></i> Angeschlossenen Controller übernehmen (${esc(conn.deviceName || conn.model)})</button>` : ''}

    <form class="bz-form" novalidate>
      <fieldset>
        <legend>Gerät</legend>
        <div class="bz-row">
          <label class="bz-field"><span>Modell</span>
            <select name="model">${['', ...store.MODELS].map(m => `<option ${m === c.model ? 'selected' : ''} value="${esc(m)}">${m || 'Bitte wählen'}</option>`).join('')}</select>
          </label>
          <label class="bz-field"><span>Farbe</span><input name="color" value="${esc(c.color)}" placeholder="z. B. Weiß"></label>
        </div>
        <label class="bz-field"><span>Seriennummer</span><input name="serial" value="${esc(c.serial)}" placeholder="wird beim Anschließen automatisch erkannt"></label>
        <label class="bz-field"><span>Zustand beim Kauf</span><input name="condition" value="${esc(c.condition)}" placeholder="z. B. linker Stick driftet"></label>
        <label class="bz-field"><span>Was wurde gemacht?</span><input name="work" value="${esc(c.work)}" placeholder="z. B. beide Sticks getauscht, kalibriert"></label>
        <label class="bz-field"><span>Status</span>
          <select name="status">${Object.entries(store.STATUS).map(([k, s]) => `<option value="${k}" ${k === c.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
        </label>
      </fieldset>

      <fieldset>
        <legend>Einkauf</legend>
        <div class="bz-row">
          <label class="bz-field"><span>Einkaufspreis (€)</span><input name="buyPrice" inputmode="decimal" value="${moneyInput(c.buyPrice)}" placeholder="0,00"></label>
          <label class="bz-field"><span>Gekauft am</span><input type="date" name="buyDate" value="${esc(c.buyDate || '')}"></label>
        </div>
        <label class="bz-field"><span>Gekauft von</span><select name="sellerId">${customerOptions(c.sellerId)}</select></label>
        <label class="bz-field"><span>Ersatzteile (€)</span><input name="partsCost" inputmode="decimal" value="${moneyInput(c.partsCost)}" placeholder="z. B. 2 Joystick-Module"></label>
      </fieldset>

      <fieldset class="bz-sell ${c.status === 'sold' ? '' : 'bz-collapsed'}">
        <legend>Verkauf</legend>
        <div class="bz-row">
          <label class="bz-field"><span>Verkaufspreis (€)</span><input name="sellPrice" inputmode="decimal" value="${moneyInput(c.sellPrice)}" placeholder="0,00"></label>
          <label class="bz-field"><span>Verkauft am</span><input type="date" name="sellDate" value="${esc(c.sellDate || '')}"></label>
        </div>
        <label class="bz-field"><span>Verkauft an</span><select name="buyerId">${customerOptions(c.buyerId)}</select></label>
        <div class="bz-profit-preview"></div>
      </fieldset>

      <label class="bz-field"><span>Notiz</span><textarea name="note" rows="2">${esc(c.note)}</textarea></label>
    </form>

    ${!isNew ? `
    <div class="bz-detail-actions">
      <button type="button" class="bz-btn bz-btn-ghost" data-workshop><i class="fas fa-screwdriver-wrench"></i> Reparatur-Modus</button>
      <button type="button" class="bz-btn bz-btn-ghost" data-report><i class="fas fa-file-lines"></i> Prüfbericht</button>
      <button type="button" class="bz-btn bz-btn-ghost bz-text-danger" data-del><i class="fas fa-trash"></i> Löschen</button>
    </div>` : ''}`;

  const s = openSheet({
    title: isNew ? 'Controller anlegen' : store.controllerTitle(c),
    body,
    wide: true,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save><i class="fas fa-check"></i> Speichern</button>`,
  });
  const form = s.body.querySelector('form');
  const f = n => form.elements[n];
  wireCustomerSelect(f('sellerId'));
  wireCustomerSelect(f('buyerId'));

  const updatePreview = () => {
    const sold = f('status').value === 'sold';
    s.body.querySelector('.bz-sell').classList.toggle('bz-collapsed', !sold);
    if (sold && !f('sellDate').value) f('sellDate').value = today();
    const p = parseMoney(f('sellPrice').value) - parseMoney(f('buyPrice').value) - parseMoney(f('partsCost').value);
    const prev = s.body.querySelector('.bz-profit-preview');
    prev.innerHTML = f('sellPrice').value
      ? `<i class="fas ${p >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'}"></i> ${p >= 0 ? 'Gewinn' : 'Verlust'}: <strong>${eur(Math.abs(p))}</strong>`
      : '';
    prev.className = `bz-profit-preview ${p >= 0 ? 'pos' : 'neg'}`;
  };
  ['status', 'sellPrice', 'buyPrice', 'partsCost'].forEach(n => f(n).addEventListener('input', updatePreview));
  f('status').addEventListener('change', updatePreview);
  updatePreview();
  if (preset.focusSell) setTimeout(() => f('sellPrice').focus(), 250);

  s.body.querySelectorAll('.bz-check input').forEach(i => i.addEventListener('change', () => i.closest('.bz-check').classList.toggle('on', i.checked)));

  s.body.querySelector('[data-take]')?.addEventListener('click', () => {
    const k = bridge.connection;
    if (!k) return;
    f('model').value = k.modelLabel || '';
    if (k.color) f('color').value = k.color;
    if (k.serialNumber) f('serial').value = k.serialNumber;
    c.boardModel = k.boardModel || c.boardModel;
    c.firmware = k.firmware || c.firmware;
    c.isClone = !!k.isClone;
    const other = store.findBySerial(k.serialNumber);
    if (other && other.id !== c.id) toast(`Diese Seriennummer gehört schon zu #${other.nr}.`, 'warn');
    else toast('Daten vom Controller übernommen.');
  });

  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    const data = {
      ...c,
      model: f('model').value,
      color: f('color').value.trim(),
      serial: f('serial').value.trim(),
      condition: f('condition').value.trim(),
      work: f('work').value.trim(),
      status: f('status').value,
      buyPrice: parseMoney(f('buyPrice').value),
      buyDate: f('buyDate').value || today(),
      sellerId: f('sellerId').value || null,
      partsCost: parseMoney(f('partsCost').value),
      sellPrice: parseMoney(f('sellPrice').value),
      sellDate: f('sellDate').value || null,
      buyerId: f('buyerId').value || null,
      note: f('note').value.trim(),
      checks: { ...(c.checks || {}) },
    };
    s.body.querySelectorAll('.bz-check input').forEach(i => { data.checks[i.name.slice(4)] = i.checked; });
    if (data.status !== 'sold') { data.sellDate = null; }
    const wasSold = existing?.status === 'sold';
    await store.saveController(data);
    s.close();
    if (data.status === 'sold' && !wasSold) { sound('success'); toast('Verkauf gebucht. Stark!'); }
    else toast('Gespeichert.');
  });

  s.body.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Controller löschen?', text: `${esc(store.controllerTitle(c))} und die automatischen Buchungen dazu werden gelöscht.`, okLabel: 'Löschen', danger: true }))) return;
    await store.deleteController(c.id);
    s.close();
    toast('Gelöscht.');
  });
  s.body.querySelector('[data-workshop]')?.addEventListener('click', () => { s.close(); openWorkshop(c.id); });
  s.body.querySelector('[data-report]')?.addEventListener('click', () => openReport(db.get('controllers', c.id)));
  return s;
}

export function controllerListForCustomer(list, field) {
  if (!list.length) return '<p class="bz-empty">Keine.</p>';
  return `<ul class="bz-list">${list.map(c => `
    <li class="bz-list-row bz-click" data-cid="${c.id}">
      <span class="bz-tile-icon sm"><i class="fas fa-gamepad"></i></span>
      <span class="bz-list-main">${esc(store.controllerTitle(c))}<small>${fmtDate(field === 'sell' ? c.sellDate : c.buyDate)}</small></span>
      <span class="bz-amount">${eur(field === 'sell' ? c.sellPrice : c.buyPrice)}</span>
    </li>`).join('')}</ul>`;
}
