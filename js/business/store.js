'use strict';

// Geschäftslogik: Controller, Kunden, Buchungen, Statistik, Trophäen.

import * as db from './db.js';

export const STATUS = {
  bought: { label: 'Gekauft', cls: 'bought' },
  repair: { label: 'In Reparatur', cls: 'repair' },
  ready: { label: 'Bereit zum Verkauf', cls: 'ready' },
  sold: { label: 'Verkauft', cls: 'sold' },
};

export const MODELS = ['DualSense', 'DualSense Edge', 'DualShock 4', 'PS VR2 Controller', 'Sonstiges'];

export const TX_TYPES = {
  buy: { label: 'Einkauf', sign: -1 },
  parts: { label: 'Ersatzteile', sign: -1 },
  expense: { label: 'Sonstige Ausgabe', sign: -1 },
  sell: { label: 'Verkauf', sign: 1 },
  income: { label: 'Sonstige Einnahme', sign: 1 },
};

export const SOURCES = ['Kleinanzeigen', 'Freunde', 'Schule', 'Familie', 'Instagram/TikTok', 'eBay'];

// Vorschläge für Eingabefelder (antippen oder selbst etwas eintragen).
export const SUGGEST = {
  model: ['DualSense', 'DualSense Edge', 'DualShock 4', 'PS VR2 Controller'],
  color: ['Weiß', 'Schwarz', 'Grau Camouflage', 'Rot', 'Blau', 'Lila', 'Pink', 'Silber'],
  condition: ['Stickdrift links', 'Stickdrift rechts', 'Stickdrift beide', 'Taste klemmt', 'Trigger defekt', 'Akku schwach', 'Gehäuse beschädigt'],
  work: ['Linkes Stick-Modul getauscht', 'Rechtes Stick-Modul getauscht', 'Beide Stick-Module getauscht', 'Nur kalibriert', 'Gereinigt'],
  buyPrice: ['10', '15', '20', '25', '30'],
  sellPrice: ['35', '40', '45', '50', '55'],
  partsCost: ['3', '5', '8', '10'],
  expense: ['Joystick-Module', 'Porto / Versand', 'Werkzeug & Lötzinn', 'Verpackung', 'Gebühren'],
  income: ['Reparatur für Kunden', 'Trinkgeld'],
  source: SOURCES,
};

// Werte, die schon benutzt wurden, kommen zuerst (häufigste vorn).
export function suggestions(key, { table = 'controllers', field = key, max = 8 } = {}) {
  const count = new Map();
  for (const x of db.list(table)) {
    const v = (x[field] || '').toString().trim();
    if (v && !/^\d+([.,]\d+)?$/.test(v)) count.set(v, (count.get(v) || 0) + 1);
  }
  const used = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  return [...new Set([...used, ...(SUGGEST[key] || [])])].slice(0, max);
}

export const TEST_NAMES = {
  usb: 'USB-Anschluss', buttons: 'Tasten', adaptive: 'Adaptive Trigger', haptic: 'Vibration',
  lights: 'Beleuchtung', speaker: 'Lautsprecher', headphone: 'Kopfhörer-Anschluss',
  microphone: 'Mikrofon', trackpad: 'Touchpad', imu: 'Bewegungssensor',
};

// Alles, was an einem Controller nicht stimmt – für Warnhinweise überall.
export function problemsOf(c) {
  if (!c) return [];
  const out = [];
  if (c.isClone) out.push({ level: 'bad', text: 'Nachbau / Fälschung erkannt' });
  const tests = c.testsAfter || c.testsBefore;
  if (tests) {
    for (const [k, v] of Object.entries(tests)) {
      if (v === false) out.push({ level: 'bad', text: `${TEST_NAMES[k] || k}: Test nicht bestanden` });
    }
  }
  const m = c.quality?.after || c.quality?.before;
  const which = c.quality?.after ? 'nach der Reparatur' : 'vor der Reparatur';
  for (const side of ['left', 'right']) {
    const st = m?.[side];
    if (!st) continue;
    const name = side === 'left' ? 'Linker Stick' : 'Rechter Stick';
    if (st.center >= 0.03) out.push({ level: c.quality?.after ? 'bad' : 'info', text: `${name}: driftet in Ruhe (${which})` });
    if (c.quality?.after && st.circ > 14) out.push({ level: 'warn', text: `${name}: Kreisform ungenau – Reichweite neu kalibrieren` });
  }
  if (c.battery?.low) out.push({ level: 'warn', text: 'Akku war fast leer' });
  if (c.battery?.error) out.push({ level: 'bad', text: 'Akku meldet einen Fehler' });
  if (['ready', 'sold'].includes(c.status) && !c.testsAfter && !c.testsBefore) out.push({ level: 'info', text: 'Komplett-Check (Tasten, Vibration …) noch nicht gemacht' });
  return out;
}

export const WORKFLOW = [
  { k: 'check', label: 'Ankauf-Check' },
  { k: 'testBefore', label: 'Test vorher' },
  { k: 'repair', label: 'Sticks getauscht' },
  { k: 'calibrated', label: 'Kalibriert' },
  { k: 'saved', label: 'Dauerhaft gespeichert' },
  { k: 'testAfter', label: 'Test nachher' },
];

// Schritt erledigt? „Teile getauscht“ zählt auch als erledigt, wenn bewusst übersprungen.
export function workflowDone(c, k) {
  return k === 'repair' ? c?.checks?.repair !== undefined : !!c?.checks?.[k];
}

// Bei Kreisform zielt man auf 7–9 % Abweichung (wie ab Werk).
export function circularityScore(err) {
  if (!err) return 0;
  const d = Math.max(0, 7 - err, err - 9);
  return Math.max(0, Math.min(100, Math.round(100 - d * 7)));
}

// Ruhe in der Mitte: wie weit der losgelassene Stick von 0 abweicht (0 … 1).
export function centerScore(offset) {
  if (offset === null || offset === undefined) return 0;
  return Math.max(0, Math.min(100, Math.round(100 - Math.max(0, offset - 0.004) * 1100)));
}

export function qualityOf(m) {
  if (!m) return null;
  const parts = [];
  for (const s of ['left', 'right']) {
    if (!m[s]) continue;
    if (m[s].circ) parts.push(circularityScore(m[s].circ));
    if (m[s].center !== undefined && m[s].center !== null) parts.push(centerScore(m[s].center));
  }
  if (!parts.length) return null;
  return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length);
}

// ---------- Controller ----------

export function controllers() {
  return db.list('controllers').sort((a, b) => (b.nr || 0) - (a.nr || 0));
}

export function nextControllerNr() {
  return db.list('controllers').reduce((m, c) => Math.max(m, c.nr || 0), 0) + 1;
}

export function controllerProfit(c) {
  return (c.sellPrice || 0) - (c.buyPrice || 0) - (c.partsCost || 0);
}

// ---------- Automatischer Controller-Name ----------
// Name = Modell + Farbe ("DualSense Weiß"), dazu fortlaufende Nummer und
// die letzten 4 Zeichen der Seriennummer, z. B. "#12 DualSense Weiß · 1407".

export function controllerName(c) {
  return [c?.model || 'Controller', c?.color].filter(Boolean).join(' ');
}

export function serialTail(c) {
  const s = String(c?.serial || '').replace(/[^a-z0-9]/gi, '');
  return s.length >= 4 ? s.slice(-4).toUpperCase() : '';
}

export function controllerTitle(c) {
  const tail = serialTail(c);
  return `#${c.nr} ${controllerName(c)}${tail ? ' · ' + tail : ''}`;
}

// Farb-Icon passend zur eingetragenen Farbe (freie Eingaben werden zugeordnet, sonst Weiß).
const COLOR_ICONS = [
  ['camo', /camo|tarn/i],
  ['schwarz', /schwarz|black|midnight/i],
  ['weiss', /wei(ß|ss)|white/i],
  ['silber', /silber|silver|chrom|grau|grey|gray/i],
  ['rot', /\brot|red/i],
  ['blau', /blau|blue/i],
  ['lila', /lila|violett|purple/i],
  ['pink', /pink|rosa/i],
];
export function colorKey(c) {
  const s = c?.color || '';
  for (const [k, re] of COLOR_ICONS) if (re.test(s)) return k;
  return 'weiss';
}
export const controllerIcon = c => `images/ctrl-${colorKey(c)}.png`;

export function findBySerial(serial) {
  if (!serial) return null;
  return db.list('controllers').find(c => c.serial && c.serial === serial) || null;
}

export async function saveController(c) {
  const item = { ...c };
  if (!item.nr) item.nr = nextControllerNr();
  item.checks = item.checks || {};
  if (item.status === 'sold' && !item.sellDate) item.sellDate = new Date().toISOString().slice(0, 10);
  const saved = await db.save('controllers', item, { silent: true });
  await syncBookings(saved);
  await db.save('controllers', saved); // löst Aktualisierung aus
  await checkTrophies();
  return db.get('controllers', saved.id);
}

export async function deleteController(id) {
  for (const t of db.list('transactions').filter(t => t.controllerId === id && t.auto)) {
    await db.remove('transactions', t.id, { silent: true });
  }
  await db.remove('controllers', id);
  db.touch('transactions');
}

// Automatische Buchungen: Einkauf, Ersatzteile, Verkauf eines Controllers.
async function syncBookings(c) {
  const title = controllerTitle(c);
  const wanted = [];
  if (c.buyPrice > 0) wanted.push({ auto: 'buy', type: 'buy', amount: c.buyPrice, date: c.buyDate, text: `Einkauf ${title}`, customerId: c.sellerId || null });
  if (c.partsCost > 0) wanted.push({ auto: 'parts', type: 'parts', amount: c.partsCost, date: c.repairDate || c.buyDate, text: `Ersatzteile ${title}` });
  if (c.status === 'sold' && c.sellPrice > 0) wanted.push({ auto: 'sell', type: 'sell', amount: c.sellPrice, date: c.sellDate, text: `Verkauf ${title}`, customerId: c.buyerId || null });

  const existing = db.list('transactions').filter(t => t.controllerId === c.id && t.auto);
  for (const w of wanted) {
    const ex = existing.find(t => t.auto === w.auto);
    await db.save('transactions', { ...(ex || {}), ...w, date: w.date || new Date().toISOString().slice(0, 10), controllerId: c.id }, { silent: true });
  }
  for (const ex of existing) {
    if (!wanted.find(w => w.auto === ex.auto)) await db.remove('transactions', ex.id, { silent: true });
  }
  db.touch('transactions');
}

// ---------- Kunden ----------

export function customers() {
  return db.list('customers').sort((a, b) => (a.name || '').localeCompare(b.name || '', 'de'));
}

export async function saveCustomer(c) {
  const saved = await db.save('customers', c);
  await checkTrophies();
  return saved;
}

export async function deleteCustomer(id) {
  for (const c of db.list('controllers')) {
    if (c.buyerId === id || c.sellerId === id) {
      await db.save('controllers', { ...c, buyerId: c.buyerId === id ? null : c.buyerId, sellerId: c.sellerId === id ? null : c.sellerId }, { silent: true });
    }
  }
  for (const t of db.list('transactions').filter(t => t.customerId === id)) {
    await db.save('transactions', { ...t, customerId: null }, { silent: true });
  }
  await db.remove('customers', id);
}

export function customerStats(id) {
  const bought = db.list('controllers').filter(c => c.buyerId === id && c.status === 'sold')
    .sort((a, b) => (b.sellDate || '').localeCompare(a.sellDate || ''));
  const soldToUs = db.list('controllers').filter(c => c.sellerId === id)
    .sort((a, b) => (b.buyDate || '').localeCompare(a.buyDate || ''));
  const otherTx = db.list('transactions').filter(t => t.customerId === id && !t.auto);
  const revenue = bought.reduce((s, c) => s + (c.sellPrice || 0), 0)
    + otherTx.filter(t => TX_TYPES[t.type]?.sign > 0).reduce((s, t) => s + t.amount, 0);
  const lastPurchase = bought[0]?.sellDate || null;
  return { bought, soldToUs, revenue, count: bought.length, lastPurchase };
}

// ---------- Buchungen ----------

export function transactions() {
  return db.list('transactions').sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function saveTransaction(t) {
  const saved = await db.save('transactions', t);
  await checkTrophies();
  return saved;
}

export async function deleteTransaction(id) {
  await db.remove('transactions', id);
}

export function inPeriod(dateStr, period) {
  if (period === 'all') return true;
  const d = new Date((dateStr || '') + 'T12:00:00');
  const now = new Date();
  if (period === 'year') return d.getFullYear() === now.getFullYear();
  if (period === 'month') return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  return true;
}

export function totals(period = 'all') {
  let spent = 0, earned = 0;
  for (const t of db.list('transactions')) {
    if (!inPeriod(t.date, period)) continue;
    const sign = TX_TYPES[t.type]?.sign ?? -1;
    if (sign < 0) spent += t.amount || 0; else earned += t.amount || 0;
  }
  return { spent, earned, profit: earned - spent };
}

export function monthlyProfit(months = 6) {
  const now = new Date();
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ year: d.getFullYear(), month: d.getMonth(), profit: 0 });
  }
  for (const t of db.list('transactions')) {
    const d = new Date((t.date || '') + 'T12:00:00');
    const slot = out.find(o => o.year === d.getFullYear() && o.month === d.getMonth());
    if (slot) slot.profit += (TX_TYPES[t.type]?.sign ?? -1) * (t.amount || 0);
  }
  return out;
}

// ---------- Werkstatt-Statistik & Trophäen ----------

export function workshopStats() {
  const meta = db.get('meta', 'workshop') || {};
  const all = db.list('controllers');
  const repaired = all.filter(c => c.checks?.calibrated || c.status === 'ready' || c.status === 'sold').length;
  return {
    repaired,
    sold: all.filter(c => c.status === 'sold').length,
    inStock: all.filter(c => c.status !== 'sold').length,
    ready: all.filter(c => c.status === 'ready').length,
    inRepair: all.filter(c => c.status === 'repair' || c.status === 'bought').length,
    perfectStreak: meta.perfectStreak || 0,
    bestStreak: meta.bestStreak || 0,
    bestQuality: meta.bestQuality || 0,
    perfectCount: meta.perfectCount || 0,
  };
}

export async function recordCalibrationResult(quality) {
  const meta = db.get('meta', 'workshop') || { id: 'workshop' };
  const perfect = quality >= 95;
  meta.perfectStreak = perfect ? (meta.perfectStreak || 0) + 1 : 0;
  meta.bestStreak = Math.max(meta.bestStreak || 0, meta.perfectStreak);
  meta.perfectCount = (meta.perfectCount || 0) + (perfect ? 1 : 0);
  const record = quality > (meta.bestQuality || 0);
  meta.bestQuality = Math.max(meta.bestQuality || 0, quality);
  await db.save('meta', { ...meta, id: 'workshop' });
  await checkTrophies();
  return { perfect, record, streak: meta.perfectStreak };
}

export const TROPHIES = [
  { id: 'first_repair', tier: 'bronze', title: 'Erste Reparatur', desc: 'Den ersten Controller repariert und kalibriert.', test: s => s.repaired >= 1 },
  { id: 'first_sale', tier: 'bronze', title: 'Erster Verkauf', desc: 'Den ersten Controller verkauft.', test: s => s.sold >= 1 },
  { id: 'first_customer', tier: 'bronze', title: 'Stammkundschaft', desc: 'Den ersten Kunden angelegt.', test: s => s.customers >= 1 },
  { id: 'perfect', tier: 'silver', title: 'Präzisionsarbeit', desc: 'Eine Kalibrierung mit mindestens 95 % Qualität.', test: s => s.perfectCount >= 1 },
  { id: 'ten_repairs', tier: 'silver', title: 'Werkstatt läuft', desc: '10 Controller repariert.', test: s => s.repaired >= 10 },
  { id: 'ten_customers', tier: 'silver', title: 'Gut vernetzt', desc: '10 Kunden in der Kartei.', test: s => s.customers >= 10 },
  { id: 'streak5', tier: 'gold', title: 'Serie', desc: '5 perfekte Kalibrierungen hintereinander.', test: s => s.bestStreak >= 5 },
  { id: 'profit500', tier: 'gold', title: '500 € Gewinn', desc: 'Insgesamt 500 € Gewinn erwirtschaftet.', test: s => s.profit >= 500 },
  { id: 'platinum', tier: 'platinum', title: 'Meister der Werkstatt', desc: 'Alle anderen Trophäen gesammelt.', test: (s, unlocked) => TROPHIES.filter(t => t.id !== 'platinum').every(t => unlocked[t.id]) },
];

// Einmaliger Neustart der Trophäen und Werkstatt-Statistik (Serie, Rekord, perfekte Kalibrierungen),
// damit der echte Betrieb bei null beginnt. Läuft pro Datenbank nur ein einziges Mal.
export async function resetTrophiesOnce() {
  if (db.get('meta', 'trophyReset1')) return;
  if (db.get('meta', 'trophies')) await db.remove('meta', 'trophies', { silent: true });
  if (db.get('meta', 'workshop')) await db.remove('meta', 'workshop', { silent: true });
  await db.save('meta', { id: 'trophyReset1', at: new Date().toISOString() }, { silent: true });
}

const trophyListeners = new Set();
export function onTrophy(fn) { trophyListeners.add(fn); }

export function unlockedTrophies() {
  return (db.get('meta', 'trophies') || {}).unlocked || {};
}

export async function checkTrophies() {
  const s = { ...workshopStats(), customers: db.list('customers').length, profit: totals('all').profit };
  const unlocked = { ...unlockedTrophies() };
  const fresh = [];
  for (const t of TROPHIES) {
    if (!unlocked[t.id] && t.test(s, unlocked)) {
      unlocked[t.id] = new Date().toISOString();
      fresh.push(t);
    }
  }
  if (fresh.length) {
    await db.save('meta', { id: 'trophies', unlocked });
    fresh.forEach(t => trophyListeners.forEach(fn => fn(t)));
  }
}
