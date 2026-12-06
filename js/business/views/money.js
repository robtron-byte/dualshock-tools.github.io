'use strict';

import * as store from '../store.js';
import * as db from '../db.js';
import { eur, esc, fmtDate, today, parseMoney, moneyInput, download, monthLabel } from '../util.js';
import { openSheet, confirmDialog, toast, comboField, wireCombos } from '../ui.js';
import { openControllerForm } from './controllers.js';

let period = 'month';
let typeFilter = 'all';

const PERIODS = [['month', 'Dieser Monat'], ['year', 'Dieses Jahr'], ['all', 'Alles']];

export function renderMoney(host) {
  const t = store.totals(period);
  const items = store.transactions().filter(x => store.inPeriod(x.date, period))
    .filter(x => typeFilter === 'all' || (typeFilter === 'in' ? store.TX_TYPES[x.type]?.sign > 0 : store.TX_TYPES[x.type]?.sign < 0));
  const chart = store.monthlyProfit(12);
  const maxAbs = Math.max(1, ...chart.map(m => Math.abs(m.profit)));

  host.innerHTML = `
    <div class="bz-chips">
      ${PERIODS.map(([k, l]) => `<button type="button" class="bz-chip ${period === k ? 'active' : ''}" data-p="${k}">${l}</button>`).join('')}
    </div>
    <div class="bz-kpis three">
      <div class="bz-kpi neg"><div class="bz-kpi-label"><i class="fas fa-circle-arrow-up"></i> Ausgegeben</div><div class="bz-kpi-value">${eur(t.spent)}</div></div>
      <div class="bz-kpi pos"><div class="bz-kpi-label"><i class="fas fa-circle-arrow-down"></i> Eingenommen</div><div class="bz-kpi-value">${eur(t.earned)}</div></div>
      <div class="bz-kpi ${t.profit >= 0 ? 'pos' : 'neg'} bz-kpi-main">
        <div class="bz-kpi-label">${t.profit >= 0 ? 'Gewinn' : 'Verlust'}</div>
        <div class="bz-kpi-value">${eur(Math.abs(t.profit))}</div>
        <div class="bz-kpi-foot"><i class="fas ${t.profit >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'}"></i> Eingenommen minus Ausgegeben</div>
      </div>
    </div>

    <section class="bz-card">
      <header class="bz-card-head"><h2>Gewinn pro Monat</h2><span class="bz-muted">letzte 12 Monate</span></header>
      <div class="bz-chart wide" role="img" aria-label="Gewinn pro Monat">
        ${chart.map(m => `
          <div class="bz-chart-col" title="${monthLabel(m.year, m.month)} ${m.year}: ${eur(m.profit)}">
            <div class="bz-chart-bar-wrap"><div class="bz-chart-bar ${m.profit < 0 ? 'neg' : 'pos'}" style="--h:${Math.round(Math.abs(m.profit) / maxAbs * 100)}%"></div></div>
            <div class="bz-chart-lbl">${monthLabel(m.year, m.month)}</div>
          </div>`).join('')}
      </div>
    </section>

    <section class="bz-card">
      <header class="bz-card-head">
        <h2>Ein- und Ausgaben</h2>
        <div class="bz-head-actions">
          <button type="button" class="bz-btn bz-btn-ghost bz-btn-sm" data-csv><i class="fas fa-file-excel"></i><span>Excel (CSV)</span></button>
          <button type="button" class="bz-btn bz-btn-primary bz-btn-sm" data-new><i class="fas fa-plus"></i><span>Buchung</span></button>
        </div>
      </header>
      <div class="bz-chips sm">
        ${[['all', 'Alle'], ['in', 'Einnahmen'], ['out', 'Ausgaben']].map(([k, l]) => `<button type="button" class="bz-chip ${typeFilter === k ? 'active' : ''}" data-t="${k}">${l}</button>`).join('')}
      </div>
      ${items.length ? `
      <div class="bz-table-wrap">
        <table class="bz-table">
          <thead><tr><th>Datum</th><th>Art</th><th>Was</th><th class="r">Betrag</th></tr></thead>
          <tbody>${items.map(x => {
            const sign = store.TX_TYPES[x.type]?.sign ?? -1;
            return `<tr data-id="${x.id}" tabindex="0">
              <td>${fmtDate(x.date)}</td>
              <td><span class="bz-tx-type ${sign > 0 ? 'pos' : 'neg'}">${store.TX_TYPES[x.type]?.label || x.type}</span></td>
              <td>${esc(x.text)}${x.auto ? ' <i class="fas fa-link bz-muted" title="Automatisch vom Controller"></i>' : ''}</td>
              <td class="r bz-amount ${sign > 0 ? 'pos' : 'neg'}">${sign > 0 ? '+' : '−'}${eur(x.amount)}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>` : '<p class="bz-empty">Keine Buchungen in diesem Zeitraum.</p>'}
      <p class="bz-hint"><i class="fas fa-link"></i> Einkauf, Ersatzteile und Verkauf eines Controllers werden automatisch gebucht.</p>
    </section>`;

  host.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { period = b.dataset.p; renderMoney(host); }));
  host.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => { typeFilter = b.dataset.t; renderMoney(host); }));
  host.querySelector('[data-new]').addEventListener('click', () => openTransactionForm({ type: 'expense' }));
  host.querySelector('[data-csv]').addEventListener('click', () => exportCsv(items));
  host.querySelectorAll('tr[data-id]').forEach(r => {
    const open = () => {
      const x = db.get('transactions', r.dataset.id);
      if (x?.auto && x.controllerId && db.get('controllers', x.controllerId)) openControllerForm(db.get('controllers', x.controllerId));
      else openTransactionForm(x);
    };
    r.addEventListener('click', open);
    r.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
}

export function openTransactionForm(existing) {
  const t = { date: today(), type: 'expense', ...existing };
  const isNew = !t.id;
  // Einkauf/Verkauf/Teile eines Controllers werden automatisch gebucht – hier nur
  // sonstige Ausgaben und Einnahmen. Alte Einträge behalten ihre Art.
  const types = ['expense', 'income'];
  if (!types.includes(t.type)) types.unshift(t.type);
  const chipsFor = type => store.TX_TYPES[type]?.sign > 0 ? store.SUGGEST.income : store.SUGGEST.expense;
  const s = openSheet({
    title: isNew ? (t.type === 'income' ? 'Einnahme' : 'Ausgabe') : 'Buchung bearbeiten',
    body: `
      <form class="bz-form" novalidate>
        <div class="bz-seg" role="radiogroup" aria-label="Art">
          ${types.map(k => `
            <label class="bz-seg-item ${store.TX_TYPES[k].sign > 0 ? 'pos' : 'neg'}"><input type="radio" name="type" value="${k}" ${t.type === k ? 'checked' : ''}><span>${k === 'expense' ? 'Ausgabe' : k === 'income' ? 'Einnahme' : store.TX_TYPES[k].label}</span></label>`).join('')}
        </div>
        ${comboField({ label: 'Betrag (€)', name: 'amount', value: moneyInput(t.amount), placeholder: '0,00', money: true })}
        <div class="bz-text-combo">${comboField({ label: 'Wofür?', name: 'text', value: t.text, options: chipsFor(t.type), placeholder: 'z. B. Joystick-Module' })}</div>
        <details class="bz-more" ${t.customerId ? 'open' : ''}>
          <summary>Mehr Angaben <small>(optional)</small></summary>
          <label class="bz-field"><span>Datum</span><input type="date" name="date" value="${esc(t.date)}"></label>
          <label class="bz-field"><span>Kunde</span>
            <select name="customerId"><option value="">—</option>${store.customers().map(c => `<option value="${c.id}" ${c.id === t.customerId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          </label>
        </details>
        <div class="bz-lock-msg" role="alert"></div>
      </form>`,
    actions: `${isNew ? '' : '<button type="button" class="bz-btn bz-btn-ghost bz-text-danger" data-del><i class="fas fa-trash"></i></button>'}
              <button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save><i class="fas fa-check"></i> Speichern</button>`,
  });
  wireCombos(s.body);
  s.body.querySelectorAll('input[name=type]').forEach(r => r.addEventListener('change', () => {
    const box = s.body.querySelector('.bz-text-combo');
    const cur = box.querySelector('input').value;
    box.innerHTML = comboField({ label: 'Wofür?', name: 'text', value: cur, options: chipsFor(r.value), placeholder: r.value === 'income' ? 'z. B. Reparatur für Kunden' : 'z. B. Joystick-Module' });
  }));
  const form = s.body.querySelector('form');
  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    const amount = parseMoney(form.elements.amount.value);
    if (!amount) { s.body.querySelector('.bz-lock-msg').textContent = 'Bitte einen Betrag eingeben.'; form.elements.amount.focus(); return; }
    const type = form.querySelector('input[name=type]:checked')?.value || t.type;
    await store.saveTransaction({
      ...t,
      type,
      text: form.elements.text.value.trim() || (type === 'income' ? 'Sonstige Einnahme' : type === 'expense' ? 'Sonstige Ausgabe' : store.TX_TYPES[type].label),
      amount,
      date: form.elements.date.value || today(),
      customerId: form.elements.customerId.value || null,
    });
    s.close();
    toast('Buchung gespeichert.');
  });
  s.node.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Buchung löschen?', text: esc(t.text), okLabel: 'Löschen', danger: true }))) return;
    await store.deleteTransaction(t.id);
    s.close();
  });
}

function exportCsv(items) {
  const num = n => (Number(n) || 0).toFixed(2).replace('.', ',');
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Datum', 'Art', 'Was', 'Einnahme', 'Ausgabe', 'Kunde', 'Controller'].map(q).join(';')];
  for (const x of [...items].reverse()) {
    const sign = store.TX_TYPES[x.type]?.sign ?? -1;
    const cust = x.customerId ? db.get('customers', x.customerId)?.name : '';
    const ctrl = x.controllerId ? db.get('controllers', x.controllerId) : null;
    rows.push([fmtDate(x.date), store.TX_TYPES[x.type]?.label, x.text, sign > 0 ? num(x.amount) : '', sign < 0 ? num(x.amount) : '', cust, ctrl ? '#' + ctrl.nr : ''].map(q).join(';'));
  }
  const t = items.reduce((a, x) => a + (store.TX_TYPES[x.type]?.sign ?? -1) * x.amount, 0);
  rows.push('');
  rows.push([q('Summe (Gewinn/Verlust)'), '', '', q(num(t))].join(';'));
  download(`einnahmen-ausgaben-${today()}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  toast('CSV-Datei gespeichert – lässt sich mit Excel öffnen.');
}
