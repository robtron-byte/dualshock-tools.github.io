// Speicher-Adapter: IndexedDB im Browser (kostenlos, offline, bleibt auf dem Gerät).
// Speichert nur verschlüsselte Datensätze: { id, tbl, iv, ct }.
// Ein anderer Adapter (z. B. eine Online-Datenbank) muss dieselben Funktionen anbieten.

const DB_NAME = 'ds-business';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      if (!db.objectStoreNames.contains('records')) {
        const store = db.createObjectStore('records', { keyPath: 'id' });
        store.createIndex('tbl', 'tbl', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    let result;
    Promise.resolve(fn(store)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const LocalAdapter = {
  name: 'local',

  async probe() {
    await openDb();
    return true;
  },

  async getMeta(k) {
    return tx('meta', 'readonly', store => reqToPromise(store.get(k)).then(r => r?.v ?? null));
  },

  async setMeta(k, v) {
    return tx('meta', 'readwrite', store => { store.put({ k, v }); });
  },

  async allRecords() {
    return tx('records', 'readonly', store => reqToPromise(store.getAll()));
  },

  async putRecord(rec) {
    return tx('records', 'readwrite', store => { store.put(rec); });
  },

  async putRecords(recs) {
    return tx('records', 'readwrite', store => { recs.forEach(r => store.put(r)); });
  },

  async deleteRecord(id) {
    return tx('records', 'readwrite', store => { store.delete(id); });
  },

  async clearRecords() {
    return tx('records', 'readwrite', store => { store.clear(); });
  },

  async wipeAll() {
    await tx('records', 'readwrite', store => { store.clear(); });
    await tx('meta', 'readwrite', store => { store.clear(); });
  },
};

// Notfall-Adapter: nur im Arbeitsspeicher (z. B. in einer Vorschau, in der der
// Browser keine Datenbank erlaubt). Nach dem Neuladen ist alles weg.

const meta = new Map();
const records = new Map();

const MemoryAdapter = {
  name: 'memory',
  async probe() { return true; },
  async getMeta(k) { return meta.has(k) ? structuredClone(meta.get(k)) : null; },
  async setMeta(k, v) { meta.set(k, structuredClone(v)); },
  async allRecords() { return [...records.values()].map(r => structuredClone(r)); },
  async putRecord(rec) { records.set(rec.id, structuredClone(rec)); },
  async putRecords(recs) { recs.forEach(r => records.set(r.id, structuredClone(r))); },
  async deleteRecord(id) { records.delete(id); },
  async clearRecords() { records.clear(); },
  async wipeAll() { records.clear(); meta.clear(); },
};

// Verschlüsselung der Geschäftsdaten mit dem Passwort (Web Crypto API).
// AES-GCM 256 Bit, Schlüssel aus dem Passwort per PBKDF2-SHA256.

const ITERATIONS = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

async function deriveKey(password, saltB64, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: fromB64(saltB64), iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

async function exportKey(key) {
  return toB64(await crypto.subtle.exportKey('raw', key));
}

async function importKey(rawB64) {
  return crypto.subtle.importKey('raw', fromB64(rawB64), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

async function encryptJson(key, value) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value)));
  return { iv: toB64(iv), ct: toB64(ct) };
}

async function decryptJson(key, { iv, ct }) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(ct));
  return JSON.parse(dec.decode(pt));
}

const KDF_ITERATIONS = ITERATIONS;

let ADAPTER = LocalAdapter;

// Prüft, ob der Browser die Datenbank erlaubt. Sonst: Vorschau-Modus im Speicher.
async function initStorage() {
  try {
    if (!window.indexedDB) throw new Error('kein IndexedDB');
    await Promise.race([
      LocalAdapter.probe(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
    ]);
    ADAPTER = LocalAdapter;
  } catch (e) {
    console.warn('Datenbank nicht verfügbar, Vorschau-Modus:', e);
    ADAPTER = MemoryAdapter;
  }
  return ADAPTER.name;
}

const isMemoryOnly = () => ADAPTER === MemoryAdapter;

const ss = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* Vorschau */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* Vorschau */ } },
};

const VERIFY_TEXT = 'ds-business-ok';
const SESSION_KEY = 'bz.sessionKey';
const TABLES = ['controllers', 'customers', 'transactions', 'meta'];

let key = null;
const cache = new Map(TABLES.map(t => [t, new Map()]));
const listeners = new Set();

function emit(table) {
  listeners.forEach(fn => { try { fn(table); } catch (e) { console.error(e); } });
}

function touch(table) {
  emit(table);
}

function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function newId() {
  return crypto.randomUUID();
}

// ---------- Passwort / Schlüssel ----------

async function isSetUp() {
  return !!(await ADAPTER.getMeta('verifier'));
}

async function setupPassword(password) {
  const salt = toB64(randomBytes(16));
  const k = await deriveKey(password, salt);
  const verifier = await encryptJson(k, VERIFY_TEXT);
  await ADAPTER.setMeta('kdf', { salt, iterations: KDF_ITERATIONS });
  await ADAPTER.setMeta('verifier', verifier);
  await useKey(k);
}

async function checkKey(k) {
  const verifier = await ADAPTER.getMeta('verifier');
  if (!verifier) return false;
  try {
    return (await decryptJson(k, verifier)) === VERIFY_TEXT;
  } catch {
    return false;
  }
}

async function unlockWithPassword(password) {
  const kdf = await ADAPTER.getMeta('kdf');
  if (!kdf) return false;
  const k = await deriveKey(password, kdf.salt, kdf.iterations);
  if (!(await checkKey(k))) return false;
  await useKey(k);
  return true;
}

async function unlockFromSession() {
  const raw = ss.get(SESSION_KEY);
  if (!raw) return false;
  try {
    const k = await importKey(raw);
    if (!(await checkKey(k))) {
      ss.del(SESSION_KEY);
      return false;
    }
    await useKey(k);
    return true;
  } catch {
    ss.del(SESSION_KEY);
    return false;
  }
}

async function useKey(k) {
  key = k;
  ss.set(SESSION_KEY, await exportKey(k));
  await loadAll();
}

function lockSession() {
  key = null;
  ss.del(SESSION_KEY);
  cache.forEach(m => m.clear());
}

async function changePassword(oldPassword, newPassword) {
  const kdf = await ADAPTER.getMeta('kdf');
  const oldKey = await deriveKey(oldPassword, kdf.salt, kdf.iterations);
  if (!(await checkKey(oldKey))) return false;
  const salt = toB64(randomBytes(16));
  const k = await deriveKey(newPassword, salt);
  const recs = [];
  for (const [tbl, m] of cache) {
    for (const [id, value] of m) recs.push({ id, tbl, ...(await encryptJson(k, value)) });
  }
  await ADAPTER.putRecords(recs);
  await ADAPTER.setMeta('kdf', { salt, iterations: KDF_ITERATIONS });
  await ADAPTER.setMeta('verifier', await encryptJson(k, VERIFY_TEXT));
  key = k;
  ss.set(SESSION_KEY, await exportKey(k));
  return true;
}

async function wipeEverything() {
  await ADAPTER.wipeAll();
  lockSession();
}

// ---------- Datensätze ----------

async function loadAll() {
  cache.forEach(m => m.clear());
  const recs = await ADAPTER.allRecords();
  for (const r of recs) {
    if (!cache.has(r.tbl)) continue;
    try {
      cache.get(r.tbl).set(r.id, await decryptJson(key, r));
    } catch (e) {
      console.warn('Datensatz konnte nicht entschlüsselt werden:', r.id, e);
    }
  }
}

function list(table) {
  return [...cache.get(table).values()];
}

function get(table, id) {
  return cache.get(table).get(id) ?? null;
}

async function save(table, item, { silent = false } = {}) {
  if (!key) throw new Error('Gesperrt');
  const now = new Date().toISOString();
  const value = { ...item, id: item.id || newId(), createdAt: item.createdAt || now, updatedAt: now };
  cache.get(table).set(value.id, value);
  await ADAPTER.putRecord({ id: value.id, tbl: table, ...(await encryptJson(key, value)) });
  if (!silent) emit(table);
  return value;
}

async function remove(table, id, { silent = false } = {}) {
  cache.get(table).delete(id);
  await ADAPTER.deleteRecord(id);
  if (!silent) emit(table);
}

// ---------- Sicherung ----------

// Die Sicherungsdatei enthält die verschlüsselten Datensätze + Passwort-Parameter.
// Wiederherstellen geht nur mit dem Passwort, das beim Sichern galt.
async function exportAll() {
  return {
    format: 'ds-business-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    kdf: await ADAPTER.getMeta('kdf'),
    verifier: await ADAPTER.getMeta('verifier'),
    records: await ADAPTER.allRecords(),
  };
}

async function importAll(backup, password) {
  if (backup?.format !== 'ds-business-backup' || !backup.kdf || !backup.verifier) {
    throw new Error('Das ist keine gültige Sicherungsdatei.');
  }
  const k = await deriveKey(password, backup.kdf.salt, backup.kdf.iterations);
  try {
    if ((await decryptJson(k, backup.verifier)) !== VERIFY_TEXT) throw new Error();
  } catch {
    throw new Error('Das Passwort passt nicht zu dieser Sicherung.');
  }
  await ADAPTER.clearRecords();
  await ADAPTER.putRecords(backup.records || []);
  await ADAPTER.setMeta('kdf', backup.kdf);
  await ADAPTER.setMeta('verifier', backup.verifier);
  await useKey(k);
  TABLES.forEach(emit);
}

const STATUS = {
  bought: { label: 'Gekauft', cls: 'bought' },
  repair: { label: 'In Reparatur', cls: 'repair' },
  ready: { label: 'Bereit zum Verkauf', cls: 'ready' },
  sold: { label: 'Verkauft', cls: 'sold' },
};

const MODELS = ['DualSense', 'DualSense Edge', 'DualShock 4', 'PS VR2 Controller', 'Sonstiges'];

const TX_TYPES = {
  buy: { label: 'Einkauf', sign: -1 },
  parts: { label: 'Ersatzteile', sign: -1 },
  expense: { label: 'Sonstige Ausgabe', sign: -1 },
  sell: { label: 'Verkauf', sign: 1 },
  income: { label: 'Sonstige Einnahme', sign: 1 },
};

const SOURCES = ['Kleinanzeigen', 'Freunde', 'Schule', 'Familie', 'Instagram/TikTok', 'eBay', 'Sonstiges'];

const WORKFLOW = [
  { k: 'check', label: 'Ankauf-Check' },
  { k: 'testBefore', label: 'Test vorher' },
  { k: 'repair', label: 'Sticks getauscht' },
  { k: 'calibrated', label: 'Kalibriert' },
  { k: 'saved', label: 'Dauerhaft gespeichert' },
  { k: 'testAfter', label: 'Test nachher' },
];

// Bei Kreisform zielt man auf 7–9 % Abweichung (wie ab Werk).
function circularityScore(err) {
  if (!err) return 0;
  const d = Math.max(0, 7 - err, err - 9);
  return Math.max(0, Math.min(100, Math.round(100 - d * 7)));
}

// Ruhe in der Mitte: wie weit der losgelassene Stick von 0 abweicht (0 … 1).
function centerScore(offset) {
  if (offset === null || offset === undefined) return 0;
  return Math.max(0, Math.min(100, Math.round(100 - Math.max(0, offset - 0.004) * 1100)));
}

function qualityOf(m) {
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

function controllers() {
  return list('controllers').sort((a, b) => (b.nr || 0) - (a.nr || 0));
}

function nextControllerNr() {
  return list('controllers').reduce((m, c) => Math.max(m, c.nr || 0), 0) + 1;
}

function controllerProfit(c) {
  return (c.sellPrice || 0) - (c.buyPrice || 0) - (c.partsCost || 0);
}

function controllerTitle(c) {
  return `#${c.nr} ${c.model || 'Controller'}${c.color ? ' · ' + c.color : ''}`;
}

function findBySerial(serial) {
  if (!serial) return null;
  return list('controllers').find(c => c.serial && c.serial === serial) || null;
}

async function saveController(c) {
  const item = { ...c };
  if (!item.nr) item.nr = nextControllerNr();
  item.checks = item.checks || {};
  if (item.status === 'sold' && !item.sellDate) item.sellDate = new Date().toISOString().slice(0, 10);
  const saved = await save('controllers', item, { silent: true });
  await syncBookings(saved);
  await save('controllers', saved); // löst Aktualisierung aus
  await checkTrophies();
  return get('controllers', saved.id);
}

async function deleteController(id) {
  for (const t of list('transactions').filter(t => t.controllerId === id && t.auto)) {
    await remove('transactions', t.id, { silent: true });
  }
  await remove('controllers', id);
  touch('transactions');
}

// Automatische Buchungen: Einkauf, Ersatzteile, Verkauf eines Controllers.
async function syncBookings(c) {
  const title = controllerTitle(c);
  const wanted = [];
  if (c.buyPrice > 0) wanted.push({ auto: 'buy', type: 'buy', amount: c.buyPrice, date: c.buyDate, text: `Einkauf ${title}`, customerId: c.sellerId || null });
  if (c.partsCost > 0) wanted.push({ auto: 'parts', type: 'parts', amount: c.partsCost, date: c.repairDate || c.buyDate, text: `Ersatzteile ${title}` });
  if (c.status === 'sold' && c.sellPrice > 0) wanted.push({ auto: 'sell', type: 'sell', amount: c.sellPrice, date: c.sellDate, text: `Verkauf ${title}`, customerId: c.buyerId || null });

  const existing = list('transactions').filter(t => t.controllerId === c.id && t.auto);
  for (const w of wanted) {
    const ex = existing.find(t => t.auto === w.auto);
    await save('transactions', { ...(ex || {}), ...w, date: w.date || new Date().toISOString().slice(0, 10), controllerId: c.id }, { silent: true });
  }
  for (const ex of existing) {
    if (!wanted.find(w => w.auto === ex.auto)) await remove('transactions', ex.id, { silent: true });
  }
  touch('transactions');
}

// ---------- Kunden ----------

function customers() {
  return list('customers').sort((a, b) => (a.name || '').localeCompare(b.name || '', 'de'));
}

async function saveCustomer(c) {
  const saved = await save('customers', c);
  await checkTrophies();
  return saved;
}

async function deleteCustomer(id) {
  for (const c of list('controllers')) {
    if (c.buyerId === id || c.sellerId === id) {
      await save('controllers', { ...c, buyerId: c.buyerId === id ? null : c.buyerId, sellerId: c.sellerId === id ? null : c.sellerId }, { silent: true });
    }
  }
  for (const t of list('transactions').filter(t => t.customerId === id)) {
    await save('transactions', { ...t, customerId: null }, { silent: true });
  }
  await remove('customers', id);
}

function customerStats(id) {
  const bought = list('controllers').filter(c => c.buyerId === id && c.status === 'sold')
    .sort((a, b) => (b.sellDate || '').localeCompare(a.sellDate || ''));
  const soldToUs = list('controllers').filter(c => c.sellerId === id)
    .sort((a, b) => (b.buyDate || '').localeCompare(a.buyDate || ''));
  const otherTx = list('transactions').filter(t => t.customerId === id && !t.auto);
  const revenue = bought.reduce((s, c) => s + (c.sellPrice || 0), 0)
    + otherTx.filter(t => TX_TYPES[t.type]?.sign > 0).reduce((s, t) => s + t.amount, 0);
  const lastPurchase = bought[0]?.sellDate || null;
  return { bought, soldToUs, revenue, count: bought.length, lastPurchase };
}

// ---------- Buchungen ----------

function transactions() {
  return list('transactions').sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

async function saveTransaction(t) {
  const saved = await save('transactions', t);
  await checkTrophies();
  return saved;
}

async function deleteTransaction(id) {
  await remove('transactions', id);
}

function inPeriod(dateStr, period) {
  if (period === 'all') return true;
  const d = new Date((dateStr || '') + 'T12:00:00');
  const now = new Date();
  if (period === 'year') return d.getFullYear() === now.getFullYear();
  if (period === 'month') return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  return true;
}

function totals(period = 'all') {
  let spent = 0, earned = 0;
  for (const t of list('transactions')) {
    if (!inPeriod(t.date, period)) continue;
    const sign = TX_TYPES[t.type]?.sign ?? -1;
    if (sign < 0) spent += t.amount || 0; else earned += t.amount || 0;
  }
  return { spent, earned, profit: earned - spent };
}

function monthlyProfit(months = 6) {
  const now = new Date();
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({ year: d.getFullYear(), month: d.getMonth(), profit: 0 });
  }
  for (const t of list('transactions')) {
    const d = new Date((t.date || '') + 'T12:00:00');
    const slot = out.find(o => o.year === d.getFullYear() && o.month === d.getMonth());
    if (slot) slot.profit += (TX_TYPES[t.type]?.sign ?? -1) * (t.amount || 0);
  }
  return out;
}

// ---------- Werkstatt-Statistik & Trophäen ----------

function workshopStats() {
  const meta = get('meta', 'workshop') || {};
  const all = list('controllers');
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

async function recordCalibrationResult(quality) {
  const meta = get('meta', 'workshop') || { id: 'workshop' };
  const perfect = quality >= 95;
  meta.perfectStreak = perfect ? (meta.perfectStreak || 0) + 1 : 0;
  meta.bestStreak = Math.max(meta.bestStreak || 0, meta.perfectStreak);
  meta.perfectCount = (meta.perfectCount || 0) + (perfect ? 1 : 0);
  const record = quality > (meta.bestQuality || 0);
  meta.bestQuality = Math.max(meta.bestQuality || 0, quality);
  await save('meta', { ...meta, id: 'workshop' });
  await checkTrophies();
  return { perfect, record, streak: meta.perfectStreak };
}

const TROPHIES = [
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

const trophyListeners = new Set();
function onTrophy(fn) { trophyListeners.add(fn); }

function unlockedTrophies() {
  return (get('meta', 'trophies') || {}).unlocked || {};
}

async function checkTrophies() {
  const s = { ...workshopStats(), customers: list('customers').length, profit: totals('all').profit };
  const unlocked = { ...unlockedTrophies() };
  const fresh = [];
  for (const t of TROPHIES) {
    if (!unlocked[t.id] && t.test(s, unlocked)) {
      unlocked[t.id] = new Date().toISOString();
      fresh.push(t);
    }
  }
  if (fresh.length) {
    await save('meta', { id: 'trophies', unlocked });
    fresh.forEach(t => trophyListeners.forEach(fn => fn(t)));
  }
}

const eurFmt = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const dateFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'short' });

const eur = n => eurFmt.format(Number(n) || 0);

function parseMoney(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = parseFloat(String(v).replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function moneyInput(n) {
  if (!n) return '';
  return String(n).replace('.', ',');
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  return Number.isNaN(d.getTime()) ? '' : dateFmt.format(d);
}

function monthLabel(year, month) {
  return monthFmt.format(new Date(year, month, 1));
}

function relTime(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  const days = Math.round((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return 'heute';
  if (days === 1) return 'gestern';
  if (days < 7) return `vor ${days} Tagen`;
  if (days < 30) { const w = Math.round(days / 7); return w === 1 ? 'vor 1 Woche' : `vor ${w} Wochen`; }
  if (days < 365) { const m = Math.round(days / 30); return m === 1 ? 'vor 1 Monat' : `vor ${m} Monaten`; }
  const y = Math.round(days / 365);
  return y === 1 ? 'vor 1 Jahr' : `vor ${y} Jahren`;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function waLink(phone) {
  let d = String(phone || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '49' + d.slice(1);
  return d ? `https://wa.me/${d}` : '';
}

function telLink(phone) {
  const d = String(phone || '').replace(/[^\d+]/g, '');
  return d ? `tel:${d}` : '';
}

function download(filename, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ---------- Bottom-Sheet (Handy) / Dialog (PC) ----------

let sheetStack = [];

function openSheet({ title, body, actions = '', onMount, wide = false }) {
  const node = el(`
    <div class="bz-sheet-backdrop" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="bz-sheet ${wide ? 'bz-sheet-wide' : ''}">
        <div class="bz-sheet-grip" aria-hidden="true"></div>
        <header class="bz-sheet-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="bz-icon-btn" data-close aria-label="Schließen"><i class="fas fa-xmark"></i></button>
        </header>
        <div class="bz-sheet-body"></div>
        ${actions ? `<footer class="bz-sheet-actions">${actions}</footer>` : ''}
      </div>
    </div>`);
  const bodyEl = node.querySelector('.bz-sheet-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);

  const close = () => {
    node.classList.add('closing');
    sheetStack = sheetStack.filter(s => s !== api);
    setTimeout(() => node.remove(), reducedMotion() ? 0 : 220);
    document.removeEventListener('keydown', onKey);
  };
  const onKey = e => { if (e.key === 'Escape' && sheetStack[sheetStack.length - 1] === api) close(); };
  node.addEventListener('click', e => {
    if (e.target === node || e.target.closest('[data-close]')) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(node);
  const api = { node, body: bodyEl, close };
  sheetStack.push(api);
  requestAnimationFrame(() => node.classList.add('open'));
  onMount?.(api);
  const first = bodyEl.querySelector('input:not([type=hidden]),select,textarea');
  if (first && window.matchMedia('(min-width: 768px)').matches) setTimeout(() => first.focus(), 50);
  return api;
}

function confirmDialog({ title, text, okLabel = 'Ja', danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const s = openSheet({
      title,
      body: `<p class="bz-lead">${text}</p>`,
      actions: `
        <button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
        <button type="button" class="bz-btn ${danger ? 'bz-btn-danger' : 'bz-btn-primary'}" data-ok>${esc(okLabel)}</button>`,
    });
    s.node.querySelector('[data-ok]').addEventListener('click', () => { done = true; resolve(true); s.close(); });
    const obs = new MutationObserver(() => {
      if (!document.body.contains(s.node)) { obs.disconnect(); if (!done) resolve(false); }
    });
    obs.observe(document.body, { childList: true });
  });
}

// ---------- Meldungen ----------

function toast(text, type = 'ok') {
  let host = document.getElementById('bz-toasts');
  if (!host) {
    host = el('<div id="bz-toasts" class="bz-toasts" aria-live="polite"></div>');
    document.body.appendChild(host);
  }
  const icon = type === 'ok' ? 'fa-circle-check' : type === 'warn' ? 'fa-triangle-exclamation' : 'fa-circle-info';
  const t = el(`<div class="bz-toast bz-toast-${type}"><i class="fas ${icon}"></i><span>${esc(text)}</span></div>`);
  host.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2800);
}

const TIER_LABEL = { bronze: 'Bronze', silver: 'Silber', gold: 'Gold', platinum: 'Platin' };

function trophyPopup(trophy) {
  const t = el(`
    <div class="bz-trophy-pop bz-tier-${trophy.tier}" role="status">
      <div class="bz-trophy-icon"><i class="fas fa-trophy"></i></div>
      <div>
        <div class="bz-trophy-kicker">Trophäe freigeschaltet · ${TIER_LABEL[trophy.tier]}</div>
        <div class="bz-trophy-title">${esc(trophy.title)}</div>
      </div>
    </div>`);
  document.body.appendChild(t);
  sound('trophy');
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 500); }, 4200);
}

// ---------- Lichtwelle + Partikel ----------

function lightWave(originEl) {
  if (reducedMotion()) return;
  const rect = originEl?.getBoundingClientRect?.() || { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const canvas = document.createElement('canvas');
  canvas.className = 'bz-fx-canvas';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const parts = Array.from({ length: 70 }, () => {
    const a = Math.random() * Math.PI * 2;
    const sp = 1.5 + Math.random() * 4.5;
    return { x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 0.8 + Math.random() * 2.2, life: 1 };
  });
  const start = performance.now();
  const maxR = Math.hypot(innerWidth, innerHeight);

  function frame(now) {
    const t = (now - start) / 1400;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = 0; i < 2; i++) {
      const tt = Math.max(0, t - i * 0.15);
      const r = tt * maxR * 0.7;
      const alpha = Math.max(0, 0.55 * (1 - tt));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(120, 180, 255, ${alpha})`;
      ctx.lineWidth = 10 * (1 - tt) + 1;
      ctx.shadowColor = 'rgba(90,160,255,0.9)';
      ctx.shadowBlur = 24;
      ctx.stroke();
    }
    ctx.shadowBlur = 8;
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vx *= 0.985; p.vy *= 0.985; p.life -= 0.012;
      if (p.life <= 0) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(210, 230, 255, ${p.life})`;
      ctx.fill();
    }
    if (t < 1) requestAnimationFrame(frame); else canvas.remove();
  }
  requestAnimationFrame(frame);
}

// ---------- Töne (ohne Audiodateien) ----------

let audioCtx = null;
let soundMem = 'on';
const soundEnabled = () => { try { return localStorage.getItem('bz.sound') !== 'off'; } catch { return soundMem !== 'off'; } };
const setSoundEnabled = on => { soundMem = on ? 'on' : 'off'; try { localStorage.setItem('bz.sound', soundMem); } catch { /* Vorschau */ } };

function sound(kind = 'ok') {
  if (!soundEnabled()) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = {
      ok: [[660, 0], [990, 0.08]],
      tick: [[880, 0]],
      success: [[523, 0], [659, 0.1], [784, 0.2], [1047, 0.32]],
      trophy: [[784, 0], [1175, 0.12], [1568, 0.26]],
    }[kind] || [[660, 0]];
    const now = audioCtx.currentTime;
    for (const [f, at] of notes) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, now + at);
      g.gain.linearRampToValueAtTime(kind === 'tick' ? 0.04 : 0.08, now + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.45);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + at);
      o.stop(now + at + 0.5);
    }
  } catch (e) { /* Ton ist optional */ }
}

// ---------- Kleinteile ----------

function statusPill(status, STATUS) {
  const s = STATUS[status] || STATUS.bought;
  return `<span class="bz-pill bz-pill-${s.cls}">${s.label}</span>`;
}

function qualityBar(q, label = '') {
  if (q === null || q === undefined) return '<span class="bz-muted">noch nicht gemessen</span>';
  const cls = q >= 90 ? 'good' : q >= 70 ? 'mid' : 'bad';
  return `<div class="bz-qbar bz-qbar-${cls}" title="${label}">
    <div class="bz-qbar-track"><div class="bz-qbar-fill" style="--q:${q}%"></div></div>
    <span class="bz-qbar-val">${q} %</span></div>`;
}

const AUTO_LOCK_MS = 30 * 60 * 1000;
let failed = 0;
let blockedUntil = 0;

function $$1(sel) { return document.querySelector(sel); }

function showApp() {
  document.documentElement.classList.remove('bz-locked');
  const lock = $$1('#bz-lock');
  lock.classList.add('bz-lock-leave');
  setTimeout(() => { lock.hidden = true; }, 450);
  $$1('#bz-app').hidden = false;
  startIdleTimer();
}

function render$1(mode, message = '') {
  const box = $$1('#bz-lock-form');
  const isSetup = mode === 'setup';
  box.innerHTML = `
    <h1 class="bz-lock-title">${isSetup ? 'Willkommen' : 'Gesperrt'}</h1>
    <p class="bz-lock-sub">${isSetup
      ? 'Lege ein Passwort oder eine PIN fest (mindestens 4 Zeichen). Damit werden alle Geschäftsdaten verschlüsselt.'
      : 'Gib dein Passwort oder deine PIN ein.'}</p>
    <form autocomplete="off" novalidate>
      <label class="bz-field">
        <span>${isSetup ? 'Neues Passwort / PIN' : 'Passwort / PIN'}</span>
        <input type="password" id="bz-pw1" autocomplete="${isSetup ? 'new-password' : 'current-password'}" required minlength="4" autofocus>
      </label>
      ${isSetup ? `
      <label class="bz-field">
        <span>Noch einmal eingeben</span>
        <input type="password" id="bz-pw2" autocomplete="new-password" required minlength="4">
      </label>` : ''}
      <div class="bz-lock-msg" role="alert">${esc(message)}</div>
      <button type="submit" class="bz-btn bz-btn-primary bz-btn-block bz-btn-lg" id="bz-lock-submit">
        <span>${isSetup ? 'Passwort festlegen' : 'Entsperren'}</span>
        <i class="fas fa-arrow-right"></i>
      </button>
    </form>
    <div class="bz-lock-links">
      ${isSetup
        ? '<button type="button" class="bz-link" id="bz-restore">Ich habe eine Sicherungsdatei</button>'
        : '<button type="button" class="bz-link" id="bz-forgot">Passwort vergessen?</button>'}
    </div>`;

  const form = box.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const pw1 = $$1('#bz-pw1').value;
    const btn = $$1('#bz-lock-submit');
    const msg = box.querySelector('.bz-lock-msg');
    if (isSetup) {
      const pw2 = $$1('#bz-pw2').value;
      if (pw1.length < 4) return (msg.textContent = 'Bitte mindestens 4 Zeichen verwenden.');
      if (pw1 !== pw2) return (msg.textContent = 'Die beiden Eingaben sind nicht gleich.');
      btn.disabled = true;
      await setupPassword(pw1);
      return unlocked();
    }
    if (Date.now() < blockedUntil) {
      msg.textContent = `Zu viele Versuche. Bitte ${Math.ceil((blockedUntil - Date.now()) / 1000)} Sekunden warten.`;
      return;
    }
    btn.disabled = true;
    btn.classList.add('loading');
    const ok = await unlockWithPassword(pw1);
    btn.disabled = false;
    btn.classList.remove('loading');
    if (ok) return unlocked();
    failed++;
    if (failed >= 5) { blockedUntil = Date.now() + 30000; failed = 0; }
    msg.textContent = 'Das Passwort stimmt nicht.';
    const card = $$1('#bz-lock .bz-lock-card');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    $$1('#bz-pw1').select();
  });

  box.querySelector('#bz-restore')?.addEventListener('click', () => restoreSheet());
  box.querySelector('#bz-forgot')?.addEventListener('click', () => forgotSheet());
}

let resolveUnlock;
const unlockPromise = new Promise(r => { resolveUnlock = r; });

function unlocked() {
  showApp();
  resolveUnlock();
}

function restoreSheet(onDone) {
  const s = openSheet({
    title: 'Sicherung laden',
    body: `
      <p class="bz-muted">Wähle die Sicherungsdatei (.json) und gib das Passwort ein, das beim Erstellen der Sicherung galt.
      <strong>Achtung:</strong> Die aktuellen Daten auf diesem Gerät werden ersetzt.</p>
      <label class="bz-field"><span>Sicherungsdatei</span><input type="file" accept=".json,application/json" id="bz-restore-file"></label>
      <label class="bz-field"><span>Passwort der Sicherung</span><input type="password" id="bz-restore-pw" autocomplete="off"></label>
      <div class="bz-lock-msg" role="alert"></div>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-restore>Wiederherstellen</button>`,
  });
  s.node.querySelector('[data-restore]').addEventListener('click', async () => {
    const msg = s.node.querySelector('.bz-lock-msg');
    const file = s.node.querySelector('#bz-restore-file').files[0];
    const pw = s.node.querySelector('#bz-restore-pw').value;
    if (!file) return (msg.textContent = 'Bitte eine Datei auswählen.');
    try {
      const data = JSON.parse(await file.text());
      await importAll(data, pw);
      s.close();
      if (onDone) onDone(); else unlocked();
    } catch (e) {
      msg.textContent = e.message || 'Die Datei konnte nicht gelesen werden.';
    }
  });
}

function forgotSheet() {
  const s = openSheet({
    title: 'Passwort vergessen?',
    body: `
      <p>Aus Sicherheitsgründen kann das Passwort <strong>nicht</strong> zurückgesetzt werden – die Daten sind damit verschlüsselt.</p>
      <p>Möglichkeiten:</p>
      <ul>
        <li>Eine <strong>Sicherungsdatei</strong> laden, deren Passwort du noch kennst.</li>
        <li>Neu anfangen: <strong>alle Geschäftsdaten auf diesem Gerät löschen</strong>.</li>
      </ul>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-restore>Sicherung laden</button>
              <button type="button" class="bz-btn bz-btn-danger" data-wipe>Alles löschen</button>`,
  });
  s.node.querySelector('[data-restore]').addEventListener('click', () => { s.close(); restoreSheet(); });
  s.node.querySelector('[data-wipe]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Wirklich alles löschen?',
      text: 'Alle Controller, Kunden und Buchungen auf diesem Gerät werden endgültig gelöscht. Das kann nicht rückgängig gemacht werden.',
      okLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    await wipeEverything();
    s.close();
    render$1('setup');
  });
}

function lockNow() {
  lockSession();
  location.reload();
}

let idleTimer = null;
function startIdleTimer() {
  const reset = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(lockNow, AUTO_LOCK_MS);
  };
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => window.addEventListener(ev, reset, { passive: true }));
  reset();
}

async function requireUnlock() {
  if (!window.crypto?.subtle) {
    $$1('#bz-lock-form').innerHTML = '<h1 class="bz-lock-title">Nicht unterstützt</h1><p class="bz-lock-sub">Dieser Browser unterstützt keine sichere Verschlüsselung. Bitte einen aktuellen Browser verwenden (Chrome, Edge, Safari, Firefox) und die Seite über https öffnen.</p>';
    return new Promise(() => {});
  }
  await initStorage();
  if (isMemoryOnly()) document.documentElement.classList.add('bz-memory');
  if (await unlockFromSession()) {
    unlocked();
  } else {
    render$1((await isSetUp()) ? 'unlock' : 'setup');
  }
  return unlockPromise;
}

// Verbindung zwischen dem Kalibrier-Tool (core.js) und dem Business-Teil.
// core.js meldet hier Ereignisse (verbunden, kalibriert, gespeichert …),
// der Business-Teil hört zu. So bleibt die Kalibrier-Logik unverändert.

const target = new EventTarget();

const MODEL_LABELS = { DS4: 'DualShock 4', DS5: 'DualSense', DS5_Edge: 'DualSense Edge', VR2: 'PS VR2 Controller' };

const bridge = {
  connection: null,          // { model, deviceName, serialNumber, boardModel, color, firmware, isClone, infoItems }
  getController: () => null, // vom Tool gesetzt
  lastQuickTest: null,

  emit(type, detail = {}) {
    if (type === 'connected') {
      detail.modelLabel = MODEL_LABELS[detail.model] || 'Sonstiges';
      this.connection = detail;
    }
    if (type === 'disconnected') this.connection = null;
    if (type === 'quicktest') this.lastQuickTest = detail;
    target.dispatchEvent(new CustomEvent(type, { detail }));
  },

  on(type, fn) {
    const h = e => fn(e.detail);
    target.addEventListener(type, h);
    return () => target.removeEventListener(type, h);
  },

  // Aktuelle Stick-Positionen (-1 … 1) oder null
  getSticks() {
    const c = this.getController();
    return c?.button_states?.sticks ?? null;
  },

  async vibrate(strong = 120, weak = 120, ms = 250) {
    try {
      const inst = this.getController()?.currentController;
      if (!inst?.setVibration) return;
      await inst.setVibration(strong, weak);
      setTimeout(() => inst.setVibration(0, 0).catch(() => {}), ms);
    } catch (e) { /* optional */ }
  },

  async lightbar(r, g, b) {
    try {
      const inst = this.getController()?.currentController;
      if (inst?.setLightbarColor) await inst.setLightbarColor(r, g, b);
    } catch (e) { /* optional */ }
  },
};

// ---------- Demo-Controller ----------
// Zum Ausprobieren ohne echten Controller (z. B. am Handy oder in der Vorschau).
// Liefert simulierte Stick-Werte; Kalibrieren/Speichern werden nur simuliert.

bridge.demo = null;

bridge.startDemo = function () {
  const demo = { repaired: false, phase: 'rest', t0: performance.now() };
  this.demo = demo;
  const stickAt = (side, now) => {
    const t = (now - demo.t0) / 1000;
    const noise = () => (Math.random() - 0.5) * 0.004;
    if (demo.phase !== 'circle') {
      const off = demo.repaired ? [0.004, -2e-3] : (side === 'left' ? [0.07, 0.035] : [-0.02, 0.05]);
      return { x: off[0] + noise(), y: off[1] + noise() };
    }
    const a = t * 2.4 + (side === 'right' ? 1.3 : 0);
    const shape = demo.repaired
      ? 1.0 + 0.17 * (Math.abs(Math.cos(2 * a)) - 0.3)
      : 0.72 + 0.2 * Math.abs(Math.sin(2 * a + 0.5));
    return { x: Math.cos(a) * shape, y: Math.sin(a) * shape };
  };
  const fake = {
    get button_states() {
      const now = performance.now();
      return { sticks: { left: stickAt('left', now), right: stickAt('right', now) } };
    },
    currentController: { getNumberOfSticks: () => 2 },
  };
  this.getController = () => fake;
  this.emit('connected', {
    model: 'DS5', deviceName: 'Demo-Controller', serialNumber: 'DEMO-0001',
    boardModel: 'Demo', color: 'Weiß', firmware: '—', isClone: false, demo: true,
  });
};

bridge.demoSimulate = function (type) {
  setTimeout(() => {
    if (type === 'flash') this.emit('flashed', { success: true });
    else this.emit('calibrated', { type, success: true, message: 'Demo' });
  }, 1200);
};

// Für Tests und Fehlersuche im Browser erreichbar
window.bzBridge = bridge;

const TEST_NAMES = {
  usb: 'USB-Anschluss', buttons: 'Tasten', adaptive: 'Adaptive Trigger', haptic: 'Vibration',
  lights: 'Beleuchtung', speaker: 'Lautsprecher', headphone: 'Kopfhörer-Anschluss',
  microphone: 'Mikrofon', trackpad: 'Touchpad', imu: 'Bewegungssensor',
};

function testRows(tests) {
  if (!tests) return '<p class="muted">Kein Funktionstest gespeichert.</p>';
  const rows = Object.entries(tests).filter(([, v]) => v !== null && v !== undefined);
  if (!rows.length) return '<p class="muted">Kein Funktionstest gespeichert.</p>';
  return `<table>${rows.map(([k, v]) => `<tr><td>${esc(TEST_NAMES[k] || k)}</td><td class="${v ? 'ok' : 'bad'}">${v ? '✓ in Ordnung' : '✗ Fehler'}</td></tr>`).join('')}</table>`;
}

function measureRows(m) {
  if (!m) return '<p class="muted">Keine Messung gespeichert.</p>';
  const row = (name, s) => s ? `<tr><td>${name}</td><td>${s.circ ? s.circ.toFixed(1).replace('.', ',') + ' %' : '–'}</td><td>${s.center !== undefined && s.center !== null ? (s.center * 100).toFixed(1).replace('.', ',') + ' %' : '–'}</td></tr>` : '';
  return `<table><tr><th>Stick</th><th>Kreisform-Abweichung<br><small>(Ziel 7–9 %, wie ab Werk)</small></th><th>Abweichung in Ruhe<br><small>(je kleiner, desto besser)</small></th></tr>
    ${row('Links', m.left)}${row('Rechts', m.right)}</table>`;
}

function openReport(c) {
  if (!c) return;
  const profile = get('meta', 'profile') || {};
  const qa = qualityOf(c.quality?.after);
  const w = window.open('', '_blank');
  if (!w) { toast('Bitte Pop-ups für diese Seite erlauben.', 'warn'); return; }
  w.document.write(`<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Prüfbericht ${esc(controllerTitle(c))}</title>
  <style>
    body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:760px;margin:0 auto;padding:32px 20px;color:#111;}
    header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #0a3b9c;padding-bottom:14px;margin-bottom:22px}
    h1{font-weight:300;font-size:30px;margin:0} h2{font-size:16px;text-transform:uppercase;letter-spacing:.08em;color:#0a3b9c;margin:26px 0 8px}
    .muted{color:#666} table{width:100%;border-collapse:collapse} td,th{padding:8px 6px;border-bottom:1px solid #e3e6ee;text-align:left;font-size:14px;vertical-align:top}
    th{font-weight:600} .ok{color:#0a7a3a;font-weight:600} .bad{color:#b3261e;font-weight:600}
    .score{display:inline-block;font-size:42px;font-weight:300;color:#0a3b9c} .grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px}
    .grid div span{display:block;color:#666;font-size:12px} .note{background:#f3f6fc;border-radius:10px;padding:12px 14px;font-size:14px}
    .print{position:fixed;right:20px;bottom:20px;background:#0a3b9c;color:#fff;border:0;border-radius:999px;padding:12px 20px;font-size:15px;cursor:pointer}
    @media print{.print{display:none} body{padding:0}}
  </style></head><body>
  <header>
    <div><div class="muted">${esc(profile.name || 'Controller-Werkstatt')}</div><h1>Prüfbericht</h1></div>
    <div class="muted">${fmtDate(new Date().toISOString())}</div>
  </header>
  <div class="grid">
    <div><span>Controller</span>${esc(c.model || 'Controller')}${c.color ? ' · ' + esc(c.color) : ''}</div>
    <div><span>Interne Nummer</span>#${c.nr}</div>
    <div><span>Seriennummer</span>${esc(c.serial || '–')}</div>
    <div><span>Platine</span>${esc(c.boardModel || '–')}</div>
  </div>
  ${c.isClone ? '<p class="bad">Hinweis: Dieses Gerät wurde als Nachbau erkannt.</p>' : ''}
  <h2>Durchgeführte Arbeiten</h2>
  <p>${esc(c.work || '–')}</p>
  <ul>${WORKFLOW.filter(x => c.checks?.[x.k]).map(x => `<li>${esc(x.label)}</li>`).join('') || '<li class="muted">–</li>'}</ul>
  <h2>Stick-Messung nach der Reparatur</h2>
  ${qa !== null ? `<p><span class="score">${qa} %</span> <span class="muted">Gesamtqualität</span></p>` : ''}
  ${measureRows(c.quality?.after)}
  <h2>Funktionstest</h2>
  ${testRows(c.testsAfter || c.testsBefore)}
  <p class="note">Die Sticks wurden mit dem Werkzeug „DualShock Tools“ kalibriert und dauerhaft im Controller gespeichert.
  Eine Kreisform-Abweichung von 7–9 % entspricht dem Werkszustand und fühlt sich in Spielen am natürlichsten an.</p>
  <button class="print" onclick="window.print()">Drucken / als PDF speichern</button>
  </body></html>`);
  w.document.close();
}

// Constants
const CIRCULARITY_DATA_SIZE = 48; // Number of angular positions to sample

/**
 * Calculates circularity error for stick movement data.
 * @param {number[]} data - Array of distance values at different angular positions
 * @returns {number} RMS deviation as percentage
 */
function calculateCircularityError(data) {
    // Sum of squared deviations from ideal distance of 1.0, only for values > 0.2
    const sumSquaredDeviations = data.reduce((acc, val) =>
        val > 0.2 ? acc + Math.pow(val - 1, 2) : acc, 0);

    // Calculate RMS deviation as percentage
    const validDataCount = data.filter(val => val > 0.2).length;
    return validDataCount > 0 ? Math.sqrt(sumSquaredDeviations / validDataCount) * 100 : 0;
}

const STEPS = [
  { k: 'connect', label: 'Verbinden', icon: 'fa-plug' },
  { k: 'check', label: 'Check', icon: 'fa-magnifying-glass' },
  { k: 'before', label: 'Test vorher', icon: 'fa-wave-square' },
  { k: 'repair', label: 'Reparatur', icon: 'fa-screwdriver-wrench' },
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
  return state?.cid ? get('controllers', state.cid) : null;
}

async function patchCtrl(patch) {
  const c = ctrl();
  if (!c) return null;
  const next = { ...c, ...patch, checks: { ...(c.checks || {}), ...(patch.checks || {}) } };
  return saveController(next);
}

function openWorkshop(controllerId = null) {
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
      <button type="button" class="bz-icon-btn" data-ws-close aria-label="Reparatur-Modus schließen"><i class="fas fa-xmark"></i></button>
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

  node.querySelector('[data-ws-close]').addEventListener('click', closeWorkshop);
  node.querySelector('[data-ws-prev]').addEventListener('click', () => go$1(state.step - 1));
  node.querySelector('[data-ws-next]').addEventListener('click', () => go$1(state.step + 1));
  node.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('.modal.show, .bz-sheet-backdrop')) closeWorkshop(); });

  state.offs.push(bridge.on('connected', () => {
    sound('tick');
    if (STEPS[state.step].k === 'connect') go$1(1);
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
    for (const w of WORKFLOW) { if (c.checks?.[w.k]) start = map[w.k]; }
  } else if (bridge.connection) {
    start = 1;
  }
  requestAnimationFrame(() => node.classList.add('open'));
  go$1(start);
}

function closeWorkshop() {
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

function go$1(i) {
  if (!state) return;
  i = Math.max(0, Math.min(STEPS.length - 1, i));
  stopMeasure();
  state.step = i;
  render();
}

function stepDone(k, c) {
  const ch = c?.checks || {};
  return {
    connect: !!bridge.connection,
    check: !!ch.check,
    before: !!ch.testBefore,
    repair: !!ch.repair,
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
  nav.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => go$1(+b.dataset.i)));
  nav.querySelector('.active')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  state.node.querySelector('.bz-ws-progress-fill').style.setProperty('--p', `${(state.step / (STEPS.length - 1)) * 100}%`);
  state.node.querySelector('#bz-ws-ctrl').textContent = c ? controllerTitle(c) : (bridge.connection ? `${bridge.connection.modelLabel} verbunden` : 'Kein Controller ausgewählt');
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
    stage.querySelector('[data-goto]').addEventListener('click', () => go$1(1));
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
        <svg class="bz-art-connect" viewBox="0 0 240 120" aria-hidden="true">
          <path class="pad" d="M60 40c10-14 30-16 60-16s50 2 60 16l14 36c6 18-8 30-22 22l-18-14H86L68 98c-14 8-28-4-22-22z"/>
          <circle class="stick" cx="96" cy="64" r="9"/><circle class="stick" cx="144" cy="64" r="9"/>
          <path class="cable" d="M120 24V6"/>
          <circle class="plug" cx="120" cy="4" r="3"/>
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
        text: `${esc(k.deviceName || k.modelLabel)} ist bereit.`,
        body: '<button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-next>Weiter zum Check <i class="fas fa-chevron-right"></i></button>',
      });
      stage.querySelector('[data-next]').addEventListener('click', () => go$1(1));
      return;
    }
    stage.innerHTML = connectPanel();
    wireConnect(stage);
  },

  check(stage, next) {
    const k = bridge.connection;
    const c = ctrl();
    const known = k ? findBySerial(k.serialNumber) : null;
    if (!c && known && !state.forceNew) state.cid = known.id;
    const cur = ctrl();
    const open = controllers().filter(x => x.status !== 'sold' && x.id !== cur?.id);

    const info = k ? `
      <div class="bz-ws-info">
        <div><span>Modell</span><strong>${esc(k.modelLabel)}</strong></div>
        <div><span>Seriennummer</span><strong>${esc(k.serialNumber || '–')}</strong></div>
        <div><span>Platine</span><strong>${esc(k.boardModel || '–')}</strong></div>
        <div><span>Firmware</span><strong>${esc(k.firmware || '–')}</strong></div>
        <div class="${k.isClone ? 'bad' : 'good'}"><span>Echtheit</span><strong>${k.isClone ? '<i class="fas fa-triangle-exclamation"></i> Nachbau erkannt' : '<i class="fas fa-circle-check"></i> Original'}</strong></div>
      </div>
      ${k.isClone ? '<div class="bz-warn"><i class="fas fa-triangle-exclamation"></i> Dieser Controller ist wahrscheinlich eine <strong>Fälschung</strong>. Das Tool kann ihn nicht kalibrieren. Vorsicht beim Ankauf!</div>' : ''}` :
      '<p class="bz-muted">Kein Controller verbunden – du kannst trotzdem einen Eintrag wählen oder anlegen.</p>';

    stage.innerHTML = panel({
      icon: 'fa-magnifying-glass',
      title: cur ? 'Controller erkannt' : 'Ankauf-Check',
      text: cur ? `Das ist <strong>${esc(controllerTitle(cur))}</strong>${known && known.id === cur.id ? ' – anhand der Seriennummer wiedererkannt' : ''}.` : 'Leg den Controller in deiner Datenbank an.',
      body: `
        ${info}
        ${cur ? `
          <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-confirm><i class="fas fa-check"></i> Passt – weiter</button>
          <button type="button" class="bz-link" data-other>Anderen Controller wählen</button>` : `
          <form class="bz-form bz-ws-form" novalidate>
            <div class="bz-row">
              <label class="bz-field"><span>Einkaufspreis (€)</span><input name="buyPrice" inputmode="decimal" placeholder="0,00"></label>
              <label class="bz-field"><span>Farbe</span><input name="color" value="${esc(k?.color || '')}" placeholder="z. B. Weiß"></label>
            </div>
            <label class="bz-field"><span>Zustand beim Kauf</span><input name="condition" placeholder="z. B. linker Stick driftet"></label>
            <button type="submit" class="bz-btn bz-btn-primary bz-btn-lg bz-btn-block"><i class="fas fa-plus"></i> Als neuen Controller anlegen</button>
          </form>
          ${open.length ? `
          <div class="bz-ws-or"><span>oder vorhandenen wählen</span></div>
          <div class="bz-pick-list">${open.map(x => `<button type="button" class="bz-pick" data-pick="${x.id}"><span class="bz-pick-title">${esc(controllerTitle(x))}</span><span class="bz-pill bz-pill-${STATUS[x.status].cls}">${STATUS[x.status].label}</span></button>`).join('')}</div>` : ''}`}`,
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
        });
      }
      await patchCtrl(patch);
      sound('tick');
      go$1(2);
    });
    stage.querySelector('[data-other]')?.addEventListener('click', () => { state.cid = null; state.forceNew = true; render(); });
    stage.querySelector('form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target.elements;
      const saved = await saveController({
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
      });
      state.cid = saved.id;
      sound('tick');
      toast(`${controllerTitle(saved)} angelegt.`);
      go$1(2);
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
      title: 'Joystick-Module tauschen',
      text: 'Stickdrift entsteht durch abgenutzte Teile. Software allein behebt ihn nicht: Öffne den Controller und tausche das Joystick-Modul (oder die Potentiometer) aus. Danach wieder per USB anschließen.',
      body: `
        <form class="bz-form bz-ws-form" novalidate>
          <label class="bz-field"><span>Kosten für Ersatzteile (€)</span><input name="partsCost" inputmode="decimal" value="${moneyInput(c.partsCost)}" placeholder="z. B. 4,50"></label>
          <label class="bz-field"><span>Was wurde gemacht?</span><input name="work" value="${esc(c.work || '')}" placeholder="z. B. beide Joystick-Module getauscht"></label>
          <label class="bz-check big ${c.checks?.repair ? 'on' : ''}"><input type="checkbox" name="done" ${c.checks?.repair ? 'checked' : ''}><i class="fas fa-check"></i><span>Sticks sind getauscht</span></label>
          <div class="bz-warn subtle"><i class="fas fa-circle-info"></i> Ohne Tausch kann eine Kalibrierung den Drift sogar verschlimmern.</div>
          <button type="submit" class="bz-btn bz-btn-primary bz-btn-lg bz-btn-block">Speichern und weiter <i class="fas fa-chevron-right"></i></button>
        </form>`,
    });
    const form = stage.querySelector('form');
    form.elements.done.addEventListener('change', e => e.target.closest('.bz-check').classList.toggle('on', e.target.checked));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = form.elements;
      await patchCtrl({
        partsCost: parseMoney(f.partsCost.value),
        work: f.work.value.trim(),
        repairDate: today(),
        status: c.status === 'bought' ? 'repair' : c.status,
        checks: { repair: f.done.checked },
      });
      if (bridge.demo) bridge.demo.repaired = f.done.checked;
      sound('tick');
      go$1(4);
    });
  },

  center(stage) {
    calibStep(stage, {
      type: 'center',
      art: stickArt('rest'),
      title: 'Mitte kalibrieren',
      text: 'Lege den Controller flach hin und fass die Sticks nicht an. Das Tool führt dich durch die Schritte.',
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
      stage.querySelector('[data-skip]').addEventListener('click', () => go$1(7));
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
        <button type="button" class="bz-btn bz-btn-success bz-btn-lg" data-run><i class="fas fa-floppy-disk"></i> Jetzt dauerhaft speichern</button>`,
    });
    const btn = stage.querySelector('[data-run]');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.innerHTML = '<span class="bz-spin"></span> Speichere …';
      const off = bridge.on('flashed', async d => {
        off();
        if (!state) return;
        if (d.success) {
          await patchCtrl({ checks: { saved: true } });
          sound('ok');
          bridge.vibrate(90, 90, 180);
          go$1(8);
        } else {
          btn.disabled = false;
          btn.innerHTML = '<i class="fas fa-rotate-right"></i> Nochmal versuchen';
          toast('Speichern hat nicht geklappt. Kabel prüfen und nochmal versuchen.', 'warn');
        }
      });
      if (bridge.demo) { bridge.demoSimulate('flash'); return; }
      try { await window.flash_all_changes?.(); } catch (e) { bridge.emit('flashed', { success: false }); }
    });
  },

  after(stage, next) {
    measureStep(stage, next, 'after');
  },

  async done(stage) {
    let c = ctrl();
    const qb = qualityOf(c.quality?.before);
    const qa = qualityOf(c.quality?.after);
    if (c.status === 'bought' || c.status === 'repair') {
      c = await patchCtrl({ status: 'ready', checks: { calibrated: c.checks?.calibrated || !!(c.checks?.center || c.checks?.range) } });
    }
    let resultInfo = null;
    if (qa !== null && !state.recorded?.[c.id]) {
      state.recorded = { ...(state.recorded || {}), [c.id]: true };
      resultInfo = await recordCalibrationResult(qa);
    }
    const ws = workshopStats();
    stage.innerHTML = `
      <div class="bz-ws-panel bz-ws-finish">
        <div class="bz-score-ring" style="--q:${qa ?? 0}">
          <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="52"/><circle class="fill" cx="60" cy="60" r="52"/></svg>
          <div class="bz-score-val"><span data-count="${qa ?? 0}">0</span><small>%</small></div>
          <div class="bz-score-lbl">Qualität</div>
        </div>
        <h2 class="bz-ws-title">${qa === null ? 'Fertig' : qa >= 95 ? 'Präzisionsarbeit.' : qa >= 80 ? 'Sehr gut gemacht.' : 'Geschafft.'}</h2>
        <p class="bz-ws-text">${esc(controllerTitle(c))} ist jetzt <strong>bereit zum Verkauf</strong>.
          ${resultInfo?.record ? '<br>Neuer Qualitäts-Rekord!' : ''}
          ${resultInfo?.streak >= 2 ? `<br>${resultInfo.streak} perfekte Kalibrierungen in Folge.` : ''}</p>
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
      go$1(bridge.connection ? 1 : 0);
    });
    renderSteps();
  },
};

// ---------- Kalibrier-Schritt (nutzt die vorhandenen Tool-Dialoge) ----------

function calibStep(stage, { type, art, title, text, button, run, nextStep, skippable }) {
  const c = ctrl();
  const isDone = type === 'center' ? (c.checks?.center || c.checks?.calibrated) : type === 'range' ? (c.checks?.range || c.checks?.calibrated) : c.checks?.finetune;
  if (bridge.connection?.isClone) {
    stage.innerHTML = panel({ icon: 'fa-ban', title, text: 'Nachbauten lassen sich mit dem Tool nicht kalibrieren.' });
    return;
  }
  stage.innerHTML = panel({
    art,
    title,
    text,
    body: `
      ${isDone ? '<div class="bz-ok-line"><i class="fas fa-circle-check"></i> Bereits erledigt – du kannst es wiederholen.</div>' : ''}
      <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-run>${button}</button>
      ${skippable || isDone ? `<button type="button" class="bz-link" data-skip>${isDone ? 'Weiter' : 'Überspringen'}</button>` : ''}`,
  });
  stage.querySelector('[data-skip]')?.addEventListener('click', () => go$1(nextStep));
  stage.querySelector('[data-run]').addEventListener('click', () => {
    state.calibOff?.();
    const off = bridge.on('calibrated', async d => {
      if (d.type !== type) return;
      off();
      state.calibOff = null;
      if (!state) return;
      if (d.success) {
        const checks = { [type]: true };
        if (type === 'range' || (type === 'center' && c.checks?.range)) checks.calibrated = true;
        await patchCtrl({ checks });
        sound('ok');
        bridge.vibrate(70, 70, 120);
        toast(type === 'center' ? 'Mitte kalibriert.' : type === 'range' ? 'Reichweite kalibriert.' : 'Feinschliff übernommen.');
        go$1(nextStep);
      } else if (d.message) {
        toast('Das hat nicht geklappt. Einfach nochmal versuchen.', 'warn');
      }
    });
    state.calibOff = off;
    if (bridge.demo) bridge.demoSimulate(type); else run();
  });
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
  const q = qualityOf(existing);
  const isAfter = which === 'after';
  stage.innerHTML = panel({
    icon: 'fa-wave-square',
    title: isAfter ? 'Test nachher' : 'Test vorher',
    text: isAfter
      ? 'Jetzt zeigt sich, wie gut die Reparatur ist. Gleiche Messung wie vorher.'
      : 'Wir messen, wie stark der Controller driftet. So siehst du am Ende den Unterschied.',
    body: `
      ${existing ? `<div class="bz-ok-line"><i class="fas fa-circle-check"></i> Gemessen: ${qualityBar(q)}</div>` : ''}
      <div class="bz-measure" hidden></div>
      <div class="bz-btn-row center bz-measure-start">
        <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-measure><i class="fas fa-play"></i> ${existing ? 'Neu messen' : 'Messung starten'}</button>
        ${bridge.demo ? '' : '<button type="button" class="bz-btn bz-btn-ghost" data-qt><i class="fas fa-vial"></i> Funktionstest (Tasten, Vibration …)</button>'}
      </div>
      ${existing ? '<button type="button" class="bz-link" data-skip>Weiter</button>' : ''}`,
  });
  stage.querySelector('[data-skip]')?.addEventListener('click', () => go$1(state.step + 1));
  stage.querySelector('[data-qt]')?.addEventListener('click', () => {
    const off = bridge.on('quicktest', async d => {
      if (!state || !ctrl()) return off();
      await patchCtrl({ [isAfter ? 'testsAfter' : 'testsBefore']: d.tests });
    });
    const modal = document.getElementById('quickTestModal');
    modal?.addEventListener('hidden.bs.modal', () => off(), { once: true });
    window.show_quick_test_modal?.();
  });
  stage.querySelector('[data-measure]').addEventListener('click', () => {
    stage.querySelector('.bz-measure-start').hidden = true;
    stage.querySelectorAll('.bz-ws-art, .bz-ws-text, .bz-ok-line, [data-skip]').forEach(n => { n.style.display = 'none'; });
    const box = stage.querySelector('.bz-measure');
    box.hidden = false;
    runMeasurement(box, async result => {
      const quality = qualityOf(result);
      const checks = isAfter ? { testAfter: true } : { testBefore: true };
      await patchCtrl({ quality: { ...(ctrl().quality || {}), [which]: result }, checks });
      sound('ok');
      box.innerHTML = resultView(result, quality, isAfter ? qualityOf(ctrl().quality?.before) : null);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bz-btn bz-btn-primary bz-btn-lg';
      btn.innerHTML = 'Weiter <i class="fas fa-chevron-right"></i>';
      btn.addEventListener('click', () => go$1(state.step + 1));
      box.appendChild(btn);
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
    ctx.clearRect(0, 0, W, W);
    // Grundring
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.12)' ;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    // Segmente
    for (let i = 0; i < N; i++) {
      const a0 = (i - 0.5) / N * Math.PI * 2;
      const a1 = (i + 0.5) / N * Math.PI * 2;
      const v = data[s][i];
      ctx.beginPath();
      ctx.arc(cx, cy, R + 12, a0 + 0.02, a1 - 0.02);
      ctx.lineWidth = 8;
      ctx.strokeStyle = v > 0.6 ? `hsla(${210 - Math.min(60, Math.abs(v - 1) * 300)}, 95%, 62%, 0.95)` : ('rgba(255,255,255,0.08)' );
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
    ctx.strokeStyle = 'rgba(255,255,255,0.25)' ;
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
      ctx.fillStyle = '#cfe0ff' ;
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
      finishBtn.hidden = cov < 0.75;
      if (cov >= 0.97) {
        if (!m.full) { m.full = performance.now(); }
        else if (performance.now() - m.full > 700) { finish(); return; }
      }
    }
    m.raf = requestAnimationFrame(frame);
  }
  m.raf = requestAnimationFrame(frame);
}

let query$1 = '';
let sort = 'name';

function initials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join('');
}

function renderCustomers(host) {
  const q = query$1.trim().toLowerCase();
  let items = customers().map(c => ({ c, s: customerStats(c.id) }));
  if (q) items = items.filter(({ c }) => [c.name, c.phone, c.email, c.city, c.note].join(' ').toLowerCase().includes(q));
  if (sort === 'best') items.sort((a, b) => b.s.revenue - a.s.revenue);
  if (sort === 'recent') items.sort((a, b) => (b.s.lastPurchase || '').localeCompare(a.s.lastPurchase || ''));

  host.innerHTML = `
    <div class="bz-toolbar">
      <label class="bz-search"><i class="fas fa-magnifying-glass"></i>
        <input type="search" placeholder="Suchen: Name, Telefon, Ort …" value="${esc(query$1)}" aria-label="Kunden suchen">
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
        <h3>${customers().length ? 'Nichts gefunden' : 'Noch keine Kunden'}</h3>
        <p>Kunden kannst du auch direkt beim Verkauf eines Controllers anlegen.</p>
      </div>`}`;

  const input = host.querySelector('.bz-search input');
  input.addEventListener('input', () => {
    query$1 = input.value;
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

function openCustomerDetail(id) {
  const c = get('customers', id);
  if (!c) return;
  const s = customerStats(id);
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
  sheet.body.querySelectorAll('[data-cid]').forEach(r => r.addEventListener('click', () => { sheet.close(); openControllerForm(get('controllers', r.dataset.cid)); }));
  sheet.node.querySelector('[data-edit]').addEventListener('click', () => { sheet.close(); openCustomerForm(c); });
  sheet.node.querySelector('[data-del]').addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Kunden löschen?', text: `${esc(c.name)} wird aus der Kartei gelöscht. Verkäufe und Buchungen bleiben erhalten.`, okLabel: 'Löschen', danger: true }))) return;
    await deleteCustomer(c.id);
    sheet.close();
    toast('Kunde gelöscht.');
  });
}

function openCustomerForm(existing, { onSaved } = {}) {
  const c = existing || {};
  const s = openSheet({
    title: existing ? 'Kunde bearbeiten' : 'Neuer Kunde',
    body: `
      <form class="bz-form" novalidate>
        <label class="bz-field"><span>Name *</span><input name="name" value="${esc(c.name)}" required autocomplete="off"></label>
        <div class="bz-row">
          <label class="bz-field"><span>Telefon / WhatsApp</span><input name="phone" type="tel" inputmode="tel" value="${esc(c.phone)}"></label>
          <label class="bz-field"><span>E-Mail</span><input name="email" type="email" inputmode="email" value="${esc(c.email)}"></label>
        </div>
        <div class="bz-row">
          <label class="bz-field"><span>Wohnort (optional)</span><input name="city" value="${esc(c.city)}"></label>
          <label class="bz-field"><span>Woher kennt er/sie dich?</span>
            <select name="source">${['', ...SOURCES].map(x => `<option ${x === c.source ? 'selected' : ''} value="${esc(x)}">${x || 'Bitte wählen'}</option>`).join('')}</select>
          </label>
        </div>
        <label class="bz-field"><span>Notiz</span><textarea name="note" rows="2">${esc(c.note)}</textarea></label>
        <p class="bz-hint"><i class="fas fa-shield-halved"></i> Datenschutz: Nur speichern, was du wirklich brauchst. Die Daten sind verschlüsselt.</p>
        <div class="bz-lock-msg" role="alert"></div>
      </form>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save><i class="fas fa-check"></i> Speichern</button>`,
  });
  const form = s.body.querySelector('form');
  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    const name = form.elements.name.value.trim();
    if (!name) { s.body.querySelector('.bz-lock-msg').textContent = 'Bitte einen Namen eingeben.'; form.elements.name.focus(); return; }
    const saved = await saveCustomer({
      ...c,
      name,
      phone: form.elements.phone.value.trim(),
      email: form.elements.email.value.trim(),
      city: form.elements.city.value.trim(),
      source: form.elements.source.value,
      note: form.elements.note.value.trim(),
    });
    s.close();
    toast('Kunde gespeichert.');
    onSaved?.(saved);
  });
}

let filter = 'open';
let query = '';

function renderControllers(host) {
  const all = controllers();
  const q = query.trim().toLowerCase();
  const items = all.filter(c => {
    if (filter === 'open' && c.status === 'sold') return false;
    if (filter !== 'open' && filter !== 'all' && c.status !== filter) return false;
    if (!q) return true;
    const buyer = c.buyerId ? get('customers', c.buyerId)?.name : '';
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
  host.querySelectorAll('[data-cid]').forEach(b => b.addEventListener('click', () => openControllerForm(get('controllers', b.dataset.cid))));
}

function card(c) {
  const profit = controllerProfit(c);
  const sold = c.status === 'sold';
  const q = qualityOf(c.quality?.after);
  const done = WORKFLOW.filter(w => c.checks?.[w.k]).length;
  return `
    <button type="button" class="bz-ccard" data-cid="${c.id}">
      <div class="bz-ccard-top">
        <span class="bz-ccard-nr">#${c.nr}</span>
        ${statusPill(c.status, STATUS)}
      </div>
      <div class="bz-ccard-title">${esc(c.model || 'Controller')}</div>
      <div class="bz-ccard-sub">${esc([c.color, c.condition].filter(Boolean).join(' · ') || '—')}</div>
      <div class="bz-progress" aria-label="Fortschritt ${done} von ${WORKFLOW.length}">
        ${WORKFLOW.map(w => `<span class="${c.checks?.[w.k] ? 'on' : ''}"></span>`).join('')}
      </div>
      <div class="bz-ccard-foot">
        <span class="bz-muted">${q !== null ? `Qualität ${q} %` : `Einkauf ${eur(c.buyPrice)}`}</span>
        ${sold ? `<span class="bz-amount ${profit >= 0 ? 'pos' : 'neg'}">${profit >= 0 ? '+' : '−'}${eur(Math.abs(profit))}</span>` : ''}
      </div>
    </button>`;
}

function customerOptions(selected) {
  return `<option value="">— niemand ausgewählt —</option>` +
    customers().map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('') +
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

function openControllerForm(existing, preset = {}) {
  const isNew = !existing;
  const c = existing ? { ...existing, ...preset } : {
    status: 'bought', buyDate: today(), checks: {}, model: '', ...preset,
  };
  if (c.status === 'sold' && !c.sellDate) c.sellDate = today();
  const conn = bridge.connection;
  const profit = controllerProfit(c);
  const qb = qualityOf(c.quality?.before);
  const qa = qualityOf(c.quality?.after);

  const body = `
    ${!isNew ? `
    <div class="bz-detail-head">
      <div class="bz-detail-stat"><span>Gewinn</span><strong class="${c.status === 'sold' ? (profit >= 0 ? 'pos' : 'neg') : ''}">${c.status === 'sold' ? eur(profit) : 'offen'}</strong></div>
      <div class="bz-detail-stat"><span>Qualität vorher</span>${qualityBar(qb)}</div>
      <div class="bz-detail-stat"><span>Qualität nachher</span>${qualityBar(qa)}</div>
    </div>
    <div class="bz-checklist">
      ${WORKFLOW.map(w => `<label class="bz-check ${c.checks?.[w.k] ? 'on' : ''}"><input type="checkbox" name="chk_${w.k}" ${c.checks?.[w.k] ? 'checked' : ''}><i class="fas fa-check"></i><span>${w.label}</span></label>`).join('')}
    </div>
    ${c.isClone ? '<div class="bz-warn"><i class="fas fa-triangle-exclamation"></i> Achtung: Dieser Controller wurde als <strong>Fälschung</strong> erkannt.</div>' : ''}
    ` : ''}

    ${conn ? `<button type="button" class="bz-btn bz-btn-ghost bz-btn-block" data-take><i class="fas fa-plug-circle-check"></i> Angeschlossenen Controller übernehmen (${esc(conn.deviceName || conn.model)})</button>` : ''}

    <form class="bz-form" novalidate>
      <fieldset>
        <legend>Gerät</legend>
        <div class="bz-row">
          <label class="bz-field"><span>Modell</span>
            <select name="model">${['', ...MODELS].map(m => `<option ${m === c.model ? 'selected' : ''} value="${esc(m)}">${m || 'Bitte wählen'}</option>`).join('')}</select>
          </label>
          <label class="bz-field"><span>Farbe</span><input name="color" value="${esc(c.color)}" placeholder="z. B. Weiß"></label>
        </div>
        <label class="bz-field"><span>Seriennummer</span><input name="serial" value="${esc(c.serial)}" placeholder="wird beim Anschließen automatisch erkannt"></label>
        <label class="bz-field"><span>Zustand beim Kauf</span><input name="condition" value="${esc(c.condition)}" placeholder="z. B. linker Stick driftet"></label>
        <label class="bz-field"><span>Was wurde gemacht?</span><input name="work" value="${esc(c.work)}" placeholder="z. B. beide Sticks getauscht, kalibriert"></label>
        <label class="bz-field"><span>Status</span>
          <select name="status">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === c.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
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
    title: isNew ? 'Controller anlegen' : controllerTitle(c),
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
    const other = findBySerial(k.serialNumber);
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
    await saveController(data);
    s.close();
    if (data.status === 'sold' && !wasSold) { sound('success'); toast('Verkauf gebucht. Stark!'); }
    else toast('Gespeichert.');
  });

  s.body.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Controller löschen?', text: `${esc(controllerTitle(c))} und die automatischen Buchungen dazu werden gelöscht.`, okLabel: 'Löschen', danger: true }))) return;
    await deleteController(c.id);
    s.close();
    toast('Gelöscht.');
  });
  s.body.querySelector('[data-workshop]')?.addEventListener('click', () => { s.close(); openWorkshop(c.id); });
  s.body.querySelector('[data-report]')?.addEventListener('click', () => openReport(get('controllers', c.id)));
  return s;
}

function controllerListForCustomer(list, field) {
  if (!list.length) return '<p class="bz-empty">Keine.</p>';
  return `<ul class="bz-list">${list.map(c => `
    <li class="bz-list-row bz-click" data-cid="${c.id}">
      <span class="bz-tile-icon sm"><i class="fas fa-gamepad"></i></span>
      <span class="bz-list-main">${esc(controllerTitle(c))}<small>${fmtDate(field === 'sell' ? c.sellDate : c.buyDate)}</small></span>
      <span class="bz-amount">${eur(field === 'sell' ? c.sellPrice : c.buyPrice)}</span>
    </li>`).join('')}</ul>`;
}

async function downloadBackup() {
  const data = await exportAll();
  download(`werkstatt-sicherung-${today()}.json`, JSON.stringify(data), 'application/json');
  await save('meta', { id: 'backup', at: new Date().toISOString() });
  toast('Sicherung heruntergeladen. Bewahre die Datei gut auf.');
}

function openSettings() {
  const lastBackup = get('meta', 'backup')?.at;
  const dark = document.documentElement.getAttribute('data-bs-theme') !== 'light';
  const s = openSheet({
    title: 'Einstellungen',
    body: `
      <div class="bz-settings">
        <section>
          <h3 class="bz-h3">Sicherung</h3>
          <p class="bz-muted">Die Daten liegen verschlüsselt nur auf diesem Gerät. Lade regelmäßig eine Sicherung herunter.
          ${lastBackup ? `Letzte Sicherung: ${fmtDate(lastBackup)}.` : 'Noch keine Sicherung erstellt.'}</p>
          <div class="bz-btn-row">
            <button type="button" class="bz-btn bz-btn-primary" data-backup><i class="fas fa-cloud-arrow-down"></i> Sicherung herunterladen</button>
            <button type="button" class="bz-btn bz-btn-ghost" data-restore><i class="fas fa-cloud-arrow-up"></i> Sicherung laden</button>
          </div>
        </section>
        <section>
          <h3 class="bz-h3">Darstellung</h3>
          <label class="bz-toggle"><input type="checkbox" data-dark ${dark ? 'checked' : ''}><span>Dunkles Design</span></label>
          <label class="bz-toggle"><input type="checkbox" data-sound ${soundEnabled() ? 'checked' : ''}><span>Töne bei Erfolgen</span></label>
        </section>
        <section>
          <h3 class="bz-h3">Sicherheit</h3>
          <p class="bz-muted">Die Seite sperrt sich nach 30 Minuten ohne Benutzung automatisch.</p>
          <div class="bz-btn-row">
            <button type="button" class="bz-btn bz-btn-ghost" data-pw><i class="fas fa-key"></i> Passwort ändern</button>
            <button type="button" class="bz-btn bz-btn-ghost" data-lock><i class="fas fa-lock"></i> Jetzt sperren</button>
          </div>
        </section>
        <section>
          <h3 class="bz-h3">Gefahrenzone</h3>
          <button type="button" class="bz-btn bz-btn-ghost bz-text-danger" data-wipe><i class="fas fa-trash"></i> Alle Geschäftsdaten löschen</button>
        </section>
      </div>`,
  });
  const n = s.body;
  n.querySelector('[data-backup]').addEventListener('click', () => downloadBackup());
  n.querySelector('[data-restore]').addEventListener('click', () => restoreSheet(() => { toast('Sicherung geladen.'); s.close(); }));
  n.querySelector('[data-lock]').addEventListener('click', lockNow);
  n.querySelector('[data-sound]').addEventListener('change', e => setSoundEnabled(e.target.checked));
  n.querySelector('[data-dark]').addEventListener('change', e => {
    const sw = document.getElementById('colorModeSwitch');
    if (sw && sw.checked !== e.target.checked) sw.click();
    else document.documentElement.setAttribute('data-bs-theme', e.target.checked ? 'dark' : 'light');
  });
  n.querySelector('[data-pw]').addEventListener('click', () => changePasswordSheet());
  n.querySelector('[data-wipe]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Alle Geschäftsdaten löschen?',
      text: 'Controller, Kunden, Buchungen und das Passwort werden auf diesem Gerät gelöscht. Lade vorher eine Sicherung herunter!',
      okLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    await wipeEverything();
    location.reload();
  });
}

function changePasswordSheet() {
  const s = openSheet({
    title: 'Passwort ändern',
    body: `
      <form class="bz-form" novalidate>
        <label class="bz-field"><span>Aktuelles Passwort</span><input type="password" name="old" autocomplete="current-password"></label>
        <label class="bz-field"><span>Neues Passwort / PIN (mind. 4 Zeichen)</span><input type="password" name="n1" autocomplete="new-password"></label>
        <label class="bz-field"><span>Neues Passwort wiederholen</span><input type="password" name="n2" autocomplete="new-password"></label>
        <div class="bz-lock-msg" role="alert"></div>
      </form>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save>Ändern</button>`,
  });
  const f = s.body.querySelector('form').elements;
  const msg = s.body.querySelector('.bz-lock-msg');
  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    if (f.n1.value.length < 4) return (msg.textContent = 'Bitte mindestens 4 Zeichen verwenden.');
    if (f.n1.value !== f.n2.value) return (msg.textContent = 'Die neuen Passwörter sind nicht gleich.');
    const ok = await changePassword(f.old.value, f.n1.value);
    if (!ok) return (msg.textContent = 'Das aktuelle Passwort stimmt nicht.');
    s.close();
    toast('Passwort geändert. Alte Sicherungen brauchen weiterhin das alte Passwort.');
  });
}

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return 'Guten Morgen';
  if (h < 18) return 'Hallo';
  return 'Guten Abend';
}

function renderDashboard(host, { go }) {
  const month = totals('month');
  const all = totals('all');
  const ws = workshopStats();
  const unlocked = unlockedTrophies();
  const recent = transactions().slice(0, 5);
  const ready = controllers().filter(c => c.status === 'ready').slice(0, 6);
  const inWork = controllers().filter(c => c.status === 'bought' || c.status === 'repair').slice(0, 6);
  const chart = monthlyProfit(6);
  const maxAbs = Math.max(1, ...chart.map(m => Math.abs(m.profit)));
  const lastBackup = get('meta', 'backup')?.at;
  const hasData = controllers().length + transactions().length > 0;
  const backupOld = hasData && (!lastBackup || Date.now() - new Date(lastBackup).getTime() > 14 * 86400000);

  host.innerHTML = `
    <div class="bz-hero">
      <div class="bz-hero-text">
        <div class="bz-kicker">${greeting()}</div>
        <h1 class="bz-hero-title">Deine Werkstatt</h1>
        <p class="bz-hero-sub">${ws.inRepair ? `${ws.inRepair} Controller warten auf Reparatur.` : 'Alles erledigt – Zeit für den nächsten Controller.'}</p>
      </div>
      <button type="button" class="bz-hero-cta" data-act="workshop">
        <span class="bz-hero-cta-icon"><i class="fas fa-screwdriver-wrench"></i></span>
        <span><strong>Reparatur starten</strong><small>Geführt Schritt für Schritt</small></span>
        <i class="fas fa-chevron-right"></i>
      </button>
    </div>

    ${backupOld ? `
    <button type="button" class="bz-banner" data-act="backup">
      <i class="fas fa-cloud-arrow-down"></i>
      <span><strong>Zeit für eine Sicherung.</strong> Lade eine Sicherungsdatei herunter, damit nichts verloren geht.</span>
      <i class="fas fa-chevron-right"></i>
    </button>` : ''}

    <div class="bz-kpis">
      <div class="bz-kpi ${month.profit >= 0 ? 'pos' : 'neg'}">
        <div class="bz-kpi-label">Gewinn diesen Monat</div>
        <div class="bz-kpi-value">${eur(month.profit)}</div>
        <div class="bz-kpi-foot">Insgesamt ${eur(all.profit)}</div>
      </div>
      <div class="bz-kpi">
        <div class="bz-kpi-label">Auf Lager</div>
        <div class="bz-kpi-value">${ws.inStock}</div>
        <div class="bz-kpi-foot">${ws.ready} bereit zum Verkauf</div>
      </div>
      <div class="bz-kpi">
        <div class="bz-kpi-label">Repariert</div>
        <div class="bz-kpi-value">${ws.repaired}</div>
        <div class="bz-kpi-foot">${ws.sold} verkauft</div>
      </div>
      <div class="bz-kpi">
        <div class="bz-kpi-label">Beste Qualität</div>
        <div class="bz-kpi-value">${ws.bestQuality ? ws.bestQuality + ' %' : '–'}</div>
        <div class="bz-kpi-foot">Serie: ${ws.perfectStreak} perfekte</div>
      </div>
    </div>

    <div class="bz-grid-2">
      <section class="bz-card">
        <header class="bz-card-head"><h2>In Arbeit</h2><button class="bz-link" data-go="controllers">Alle</button></header>
        ${tiles(inWork, 'Keine Controller in Arbeit.')}
      </section>
      <section class="bz-card">
        <header class="bz-card-head"><h2>Bereit zum Verkauf</h2><button class="bz-link" data-go="controllers">Alle</button></header>
        ${tiles(ready, 'Noch nichts fertig.')}
      </section>
    </div>

    <div class="bz-grid-2">
      <section class="bz-card">
        <header class="bz-card-head"><h2>Gewinn pro Monat</h2><button class="bz-link" data-go="money">Details</button></header>
        <div class="bz-chart" role="img" aria-label="Gewinn der letzten 6 Monate">
          ${chart.map(m => `
            <div class="bz-chart-col">
              <div class="bz-chart-val">${m.profit ? eur(m.profit).replace(',00', '') : ''}</div>
              <div class="bz-chart-bar-wrap">
                <div class="bz-chart-bar ${m.profit < 0 ? 'neg' : 'pos'}" style="--h:${Math.round(Math.abs(m.profit) / maxAbs * 100)}%"></div>
              </div>
              <div class="bz-chart-lbl">${monthLabel(m.year, m.month)}</div>
            </div>`).join('')}
        </div>
      </section>
      <section class="bz-card">
        <header class="bz-card-head"><h2>Letzte Buchungen</h2><button class="bz-link" data-go="money">Alle</button></header>
        ${recent.length ? `<ul class="bz-list">${recent.map(t => {
          const sign = TX_TYPES[t.type]?.sign ?? -1;
          return `<li class="bz-list-row">
            <span class="bz-dot ${sign > 0 ? 'pos' : 'neg'}"></span>
            <span class="bz-list-main">${esc(t.text || TX_TYPES[t.type]?.label)}<small>${relTime(t.date)}</small></span>
            <span class="bz-amount ${sign > 0 ? 'pos' : 'neg'}">${sign > 0 ? '+' : '−'}${eur(t.amount)}</span>
          </li>`;
        }).join('')}</ul>` : '<p class="bz-empty">Noch keine Buchungen.</p>'}
      </section>
    </div>

    <section class="bz-card">
      <header class="bz-card-head"><h2>Trophäen</h2><span class="bz-muted">${Object.keys(unlocked).length} / ${TROPHIES.length}</span></header>
      <div class="bz-trophies">
        ${TROPHIES.map(t => `
          <div class="bz-trophy ${unlocked[t.id] ? 'on' : ''} bz-tier-${t.tier}" title="${esc(t.desc)}">
            <div class="bz-trophy-icon"><i class="fas ${unlocked[t.id] ? 'fa-trophy' : 'fa-lock'}"></i></div>
            <div class="bz-trophy-name">${esc(t.title)}</div>
            <div class="bz-trophy-tier">${TIER_LABEL[t.tier]}</div>
          </div>`).join('')}
      </div>
    </section>`;

  host.querySelector('[data-act="workshop"]').addEventListener('click', () => openWorkshop());
  host.querySelector('[data-act="backup"]')?.addEventListener('click', () => downloadBackup());
  host.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
  host.querySelectorAll('[data-cid]').forEach(b => b.addEventListener('click', () => openControllerForm(get('controllers', b.dataset.cid))));
}

function tiles(items, empty) {
  if (!items.length) return `<p class="bz-empty">${empty}</p>`;
  return `<div class="bz-tiles">${items.map(c => `
    <button type="button" class="bz-tile" data-cid="${c.id}">
      <span class="bz-tile-icon"><i class="fas fa-gamepad"></i></span>
      <span class="bz-tile-nr">#${c.nr}</span>
      <span class="bz-tile-title">${esc(c.model || 'Controller')}</span>
      <span class="bz-tile-sub">${esc(c.color || '')}</span>
    </button>`).join('')}</div>`;
}

let period = 'month';
let typeFilter = 'all';

const PERIODS = [['month', 'Dieser Monat'], ['year', 'Dieses Jahr'], ['all', 'Alles']];

function renderMoney(host) {
  const t = totals(period);
  const items = transactions().filter(x => inPeriod(x.date, period))
    .filter(x => typeFilter === 'all' || (typeFilter === 'in' ? TX_TYPES[x.type]?.sign > 0 : TX_TYPES[x.type]?.sign < 0));
  const chart = monthlyProfit(12);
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
            const sign = TX_TYPES[x.type]?.sign ?? -1;
            return `<tr data-id="${x.id}" tabindex="0">
              <td>${fmtDate(x.date)}</td>
              <td><span class="bz-tx-type ${sign > 0 ? 'pos' : 'neg'}">${TX_TYPES[x.type]?.label || x.type}</span></td>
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
      const x = get('transactions', r.dataset.id);
      if (x?.auto && x.controllerId && get('controllers', x.controllerId)) openControllerForm(get('controllers', x.controllerId));
      else openTransactionForm(x);
    };
    r.addEventListener('click', open);
    r.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
}

function openTransactionForm(existing) {
  const t = { date: today(), type: 'expense', ...existing };
  const isNew = !t.id;
  const s = openSheet({
    title: isNew ? 'Neue Buchung' : 'Buchung bearbeiten',
    body: `
      <form class="bz-form" novalidate>
        <div class="bz-seg" role="radiogroup" aria-label="Art">
          ${Object.entries(TX_TYPES).map(([k, v]) => `
            <label class="bz-seg-item ${v.sign > 0 ? 'pos' : 'neg'}"><input type="radio" name="type" value="${k}" ${t.type === k ? 'checked' : ''}><span>${v.label}</span></label>`).join('')}
        </div>
        <label class="bz-field"><span>Was?</span><input name="text" value="${esc(t.text)}" placeholder="z. B. 10 Joystick-Module, Porto, Lötzinn"></label>
        <div class="bz-row">
          <label class="bz-field"><span>Betrag (€)</span><input name="amount" inputmode="decimal" value="${moneyInput(t.amount)}" placeholder="0,00"></label>
          <label class="bz-field"><span>Datum</span><input type="date" name="date" value="${esc(t.date)}"></label>
        </div>
        <label class="bz-field"><span>Kunde (optional)</span>
          <select name="customerId"><option value="">—</option>${customers().map(c => `<option value="${c.id}" ${c.id === t.customerId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        </label>
        <div class="bz-lock-msg" role="alert"></div>
      </form>`,
    actions: `${isNew ? '' : '<button type="button" class="bz-btn bz-btn-ghost bz-text-danger" data-del><i class="fas fa-trash"></i></button>'}
              <button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save><i class="fas fa-check"></i> Speichern</button>`,
  });
  const form = s.body.querySelector('form');
  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    const amount = parseMoney(form.elements.amount.value);
    if (!amount) { s.body.querySelector('.bz-lock-msg').textContent = 'Bitte einen Betrag eingeben.'; form.elements.amount.focus(); return; }
    const type = form.querySelector('input[name=type]:checked')?.value || 'expense';
    await saveTransaction({
      ...t,
      type,
      text: form.elements.text.value.trim() || TX_TYPES[type].label,
      amount,
      date: form.elements.date.value || today(),
      customerId: form.elements.customerId.value || null,
    });
    s.close();
    toast('Buchung gespeichert.');
  });
  s.node.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Buchung löschen?', text: esc(t.text), okLabel: 'Löschen', danger: true }))) return;
    await deleteTransaction(t.id);
    s.close();
  });
}

function exportCsv(items) {
  const num = n => (Number(n) || 0).toFixed(2).replace('.', ',');
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Datum', 'Art', 'Was', 'Einnahme', 'Ausgabe', 'Kunde', 'Controller'].map(q).join(';')];
  for (const x of [...items].reverse()) {
    const sign = TX_TYPES[x.type]?.sign ?? -1;
    const cust = x.customerId ? get('customers', x.customerId)?.name : '';
    const ctrl = x.controllerId ? get('controllers', x.controllerId) : null;
    rows.push([fmtDate(x.date), TX_TYPES[x.type]?.label, x.text, sign > 0 ? num(x.amount) : '', sign < 0 ? num(x.amount) : '', cust, ctrl ? '#' + ctrl.nr : ''].map(q).join(';'));
  }
  const t = items.reduce((a, x) => a + (TX_TYPES[x.type]?.sign ?? -1) * x.amount, 0);
  rows.push('');
  rows.push([q('Summe (Gewinn/Verlust)'), '', '', q(num(t))].join(';'));
  download(`einnahmen-ausgaben-${today()}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  toast('CSV-Datei gespeichert – lässt sich mit Excel öffnen.');
}

const VIEWS = {
  start: { title: 'Übersicht', render: renderDashboard },
  controllers: { title: 'Meine Controller', render: renderControllers },
  customers: { title: 'Kunden', render: renderCustomers },
  money: { title: 'Geld', render: renderMoney },
  werkstatt: { title: 'Werkstatt', render: null },
};

let current = 'start';

function go(view, opts = {}) {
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
  if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
  refresh(opts);
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' });
}

function refresh(opts = {}) {
  const v = VIEWS[current];
  if (!v.render) return;
  const host = document.querySelector(`.bz-view[data-view="${current}"]`);
  v.render(host, { go, ...opts });
}

function openNewMenu() {
  const s = openSheet({
    title: 'Neu',
    body: `
      <div class="bz-action-grid">
        <button type="button" class="bz-action" data-a="buy"><i class="fas fa-cart-arrow-down"></i><span>Controller gekauft</span></button>
        <button type="button" class="bz-action" data-a="sell"><i class="fas fa-hand-holding-dollar"></i><span>Controller verkauft</span></button>
        <button type="button" class="bz-action" data-a="expense"><i class="fas fa-receipt"></i><span>Ausgabe</span></button>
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
  const items = controllers().filter(c => c.status !== 'sold');
  if (!items.length) {
    openControllerForm(null, { status: 'sold' });
    return;
  }
  const s = openSheet({
    title: 'Welcher Controller wurde verkauft?',
    body: `<div class="bz-pick-list">${items.map(c => `
      <button type="button" class="bz-pick" data-id="${c.id}">
        <span class="bz-pick-title">${controllerTitle(c).replace(/</g, '&lt;')}</span>
        <span class="bz-pill bz-pill-${STATUS[c.status]?.cls}">${STATUS[c.status]?.label}</span>
      </button>`).join('')}</div>`,
  });
  s.body.addEventListener('click', e => {
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (!id) return;
    s.close();
    openControllerForm(get('controllers', id), { status: 'sold', focusSell: true });
  });
}

function initShell() {
  document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => go(b.dataset.nav)));
  document.querySelectorAll('[data-bz-lock]').forEach(b => b.addEventListener('click', lockNow));
  document.querySelectorAll('[data-bz-settings]').forEach(b => b.addEventListener('click', openSettings));
  document.getElementById('bz-fab').addEventListener('click', openNewMenu);
  document.querySelectorAll('[data-bz-workshop]').forEach(b => b.addEventListener('click', () => openWorkshop()));

  let pending = null;
  onChange(() => {
    // Mehrere Änderungen zusammenfassen
    if (pending) return;
    pending = requestAnimationFrame(() => { pending = null; refresh({ keepScroll: true }); });
  });
  onTrophy(t => trophyPopup(t));
  window.addEventListener('hashchange', () => {
    const v = location.hash.slice(1);
    if (v && v !== current && VIEWS[v]) go(v);
  });

  go(location.hash.slice(1) || 'start');
}

async function initBusiness() {
  await requireUnlock();
  initShell();
  checkTrophies();
}

window.BZ_PREVIEW = true;
window.connect = () => toast('In der Vorschau nicht möglich – nimm den Demo-Controller.', 'info');

initBusiness();
