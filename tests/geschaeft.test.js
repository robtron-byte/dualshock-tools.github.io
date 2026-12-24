// Controller, Kunden sowie Einnahmen und Ausgaben.

import { freshStart, reopen } from './helpers/umgebung.js';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import * as cloud from '../js/business/cloud.js';
import * as db from '../js/business/db.js';
import * as store from '../js/business/store.js';
import { parseMoney } from '../js/business/util.js';

beforeEach(() => freshStart(db, cloud));

const bookings = () => store.transactions()
  .map(({ type, amount, date }) => ({ type, amount, date }))
  .sort((a, b) => a.type.localeCompare(b.type));

test('Controller bekommen fortlaufende Nummern, der neueste steht oben', async () => {
  await store.saveController({ model: 'DualSense', color: 'Weiß', serial: 'TEST-0001407' });
  await store.saveController({ model: 'DualShock 4' });
  await reopen(db);
  assert.deepEqual(store.controllers().map(store.controllerTitle), ['#2 DualShock 4', '#1 DualSense Weiß · 1407']);
  assert.equal(store.findBySerial('TEST-0001407').nr, 1);
  assert.equal(store.findBySerial('unbekannt'), null);
});

test('Kauf, Ersatzteile und Verkauf werden automatisch gebucht', async () => {
  let c = await store.saveController({ model: 'DualSense', status: 'bought', buyPrice: 20, buyDate: '2026-06-01' });
  assert.deepEqual(bookings(), [{ type: 'buy', amount: 20, date: '2026-06-01' }]);

  c = await store.saveController({ ...c, partsCost: 5, repairDate: '2026-06-03', status: 'sold', sellPrice: 45, sellDate: '2026-06-10' });
  await reopen(db);
  assert.deepEqual(bookings(), [
    { type: 'buy', amount: 20, date: '2026-06-01' },
    { type: 'parts', amount: 5, date: '2026-06-03' },
    { type: 'sell', amount: 45, date: '2026-06-10' },
  ]);
  assert.deepEqual(store.totals(), { spent: 25, earned: 45, profit: 20 });
  assert.equal(store.controllerProfit(c), 20);
});

test('Preis ändern bucht nicht doppelt, Verkauf zurücknehmen entfernt die Einnahme', async () => {
  let c = await store.saveController({ model: 'DualSense', status: 'sold', buyPrice: 20, sellPrice: 45 });
  c = await store.saveController({ ...c, buyPrice: 15 });
  assert.equal(store.transactions().length, 2);
  assert.deepEqual(store.totals(), { spent: 15, earned: 45, profit: 30 });
  await store.saveController({ ...c, status: 'ready' });
  await reopen(db);
  assert.deepEqual(store.totals(), { spent: 15, earned: 0, profit: -15 });
});

test('Controller löschen entfernt nur seine automatischen Buchungen', async () => {
  const a = await store.saveController({ model: 'DualSense', buyPrice: 20 });
  const b = await store.saveController({ model: 'DualShock 4', buyPrice: 10 });
  await store.saveTransaction({ type: 'expense', amount: 7, date: '2026-06-02', controllerId: a.id });
  await store.deleteController(a.id);
  await reopen(db);
  assert.deepEqual(store.controllers().map(c => c.id), [b.id]);
  assert.deepEqual(store.totals(), { spent: 17, earned: 0, profit: -17 });
});

test('Einnahmen und Ausgaben werden nach Monat, Jahr und gesamt summiert', async () => {
  // Der Testkalender steht auf dem 15. Juni 2026.
  for (const t of [
    { type: 'income', amount: 30, date: '2026-06-01' },
    { type: 'expense', amount: 12.5, date: '2026-06-30' },
    { type: 'parts', amount: 8, date: '2026-05-31' },
    { type: 'sell', amount: 100, date: '2025-12-31' },
  ]) await store.saveTransaction(t);
  await reopen(db);
  assert.deepEqual(store.totals('month'), { spent: 12.5, earned: 30, profit: 17.5 });
  assert.deepEqual(store.totals('year'), { spent: 20.5, earned: 30, profit: 9.5 });
  assert.deepEqual(store.totals('all'), { spent: 20.5, earned: 130, profit: 109.5 });
  assert.deepEqual(store.monthlyProfit(3).map(m => m.profit), [0, -8, 17.5]);
  assert.deepEqual(store.transactions().map(t => t.date), ['2026-06-30', '2026-06-01', '2026-05-31', '2025-12-31']);
});

test('Gelöschte Buchung zählt nicht mehr mit', async () => {
  const t = await store.saveTransaction({ type: 'expense', amount: 9, date: '2026-06-02' });
  await store.deleteTransaction(t.id);
  await reopen(db);
  assert.deepEqual(store.totals(), { spent: 0, earned: 0, profit: 0 });
});

test('Eingegebene Geldbeträge werden richtig gelesen', () => {
  for (const [input, expected] of [
    ['12,50', 12.5], ['12.50', 12.5], ['1.234,56', 1234.56], ['1.000', 1000], ['20 €', 20], ['', 0], ['abc', 0],
  ]) assert.equal(parseMoney(input), expected, `Eingabe: "${input}"`);
});

test('Kundenliste ist alphabetisch, auch mit Umlauten', async () => {
  for (const name of ['Zoe', 'Özil', 'anna', 'Paul']) await store.saveCustomer({ name });
  await reopen(db);
  assert.deepEqual(store.customers().map(c => c.name), ['anna', 'Özil', 'Paul', 'Zoe']);
});

test('Beim Kunden stehen Käufe, Verkäufe an uns und Umsatz', async () => {
  const k = await store.saveCustomer({ name: 'Testkunde' });
  await store.saveController({ model: 'DualSense', status: 'sold', sellPrice: 45, sellDate: '2026-06-10', buyerId: k.id });
  await store.saveController({ model: 'DualShock 4', status: 'bought', buyPrice: 10, sellerId: k.id });
  await store.saveTransaction({ type: 'income', amount: 15, date: '2026-06-11', customerId: k.id });
  await reopen(db);
  const s = store.customerStats(k.id);
  assert.equal(s.count, 1);
  assert.equal(s.soldToUs.length, 1);
  assert.equal(s.revenue, 60);
  assert.equal(s.lastPurchase, '2026-06-10');
});

test('Kunde löschen behält seine Controller und Buchungen', async () => {
  const k = await store.saveCustomer({ name: 'Testkunde' });
  await store.saveController({ model: 'DualSense', status: 'sold', sellPrice: 45, buyerId: k.id });
  await store.deleteCustomer(k.id);
  await reopen(db);
  assert.deepEqual(store.customers(), []);
  assert.equal(store.controllers().length, 1);
  assert.equal(store.controllers()[0].buyerId, null);
  assert.equal(store.transactions()[0].customerId, null);
  assert.equal(store.totals().earned, 45);
});
