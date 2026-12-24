'use strict';

// Datenbank-Schicht für die Geschäftsdaten.
// Hält entschlüsselte Daten nur im Arbeitsspeicher und schreibt verschlüsselt
// über einen Adapter. Für eine Online-Datenbank später nur ADAPTER austauschen.

import { LocalAdapter } from './db-local.js';
import { MemoryAdapter } from './db-memory.js';
import { CloudAdapter, cloudConfigured } from './cloud.js';
import {
  deriveKey, exportKey, importKey, encryptJson, decryptJson, randomBytes, toB64, KDF_ITERATIONS,
} from './crypto.js';

let ADAPTER = LocalAdapter;

// Prüft, ob der Browser die Datenbank erlaubt. Sonst: Vorschau-Modus im Speicher.
export async function initStorage() {
  if (cloudConfigured() && !window.BZ_PREVIEW) {
    ADAPTER = CloudAdapter;
    return ADAPTER.name;
  }
  // Vorschau startet ohne Passwort: nichts speichern, sonst fehlt nach dem Neuladen der Schlüssel.
  if (window.BZ_PREVIEW) {
    ADAPTER = MemoryAdapter;
    return ADAPTER.name;
  }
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

export const isMemoryOnly = () => ADAPTER === MemoryAdapter;
export const isCloud = () => ADAPTER === CloudAdapter;

// Mindestlänge für Passwort / PIN. Online liegen die verschlüsselten Daten auf
// einem fremden Server – dort schützt nur ein längeres Passwort wirklich.
export const minPasswordLength = () => (isCloud() ? 8 : 4);

// ---------- Umzug: Daten aus dem Browser in die Online-Datenbank ----------

export async function localHasData() {
  try {
    if (!window.indexedDB) return false;
    return !!(await LocalAdapter.getMeta('verifier'));
  } catch {
    return false;
  }
}

// Überträgt die verschlüsselten Daten unverändert (gleiches Passwort wie bisher).
export async function migrateLocalToCloud() {
  const kdf = await LocalAdapter.getMeta('kdf');
  const verifier = await LocalAdapter.getMeta('verifier');
  const oldKeys = await LocalAdapter.getMeta('oldKeys');
  const recs = await LocalAdapter.allRecords();
  await CloudAdapter.putAll(recs, { kdf, verifier, ...(oldKeys ? { oldKeys } : {}) });
}

const errorListeners = new Set();
export function onError(fn) { errorListeners.add(fn); }
function reportError(e) {
  if (e && typeof e === 'object') e.bzReported = true;
  errorListeners.forEach(fn => { try { fn(e); } catch { /* egal */ } });
}

const ss = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* Vorschau */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* Vorschau */ } },
};

const VERIFY_TEXT = 'ds-business-ok';
const SESSION_KEY = 'bz.sessionKey';
export const TABLES = ['controllers', 'customers', 'transactions', 'meta'];

let key = null;
const cache = new Map(TABLES.map(t => [t, new Map()]));
const listeners = new Set();

function emit(table) {
  listeners.forEach(fn => { try { fn(table); } catch (e) { console.error(e); } });
}

export function touch(table) {
  emit(table);
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function newId() {
  return crypto.randomUUID();
}

// ---------- Passwort / Schlüssel ----------

export async function isSetUp() {
  return !!(await ADAPTER.getMeta('verifier'));
}

export async function setupPassword(password) {
  const salt = toB64(randomBytes(16));
  const k = await deriveKey(password, salt);
  const verifier = await encryptJson(k, VERIFY_TEXT);
  await ADAPTER.putAll([], { kdf: { salt, iterations: KDF_ITERATIONS }, verifier });
  currentVerifier = JSON.stringify(verifier);
  await useKey(k);
}

let currentVerifier = null;

async function checkKey(k) {
  const verifier = await ADAPTER.getMeta('verifier');
  if (!verifier) return false;
  try {
    const ok = (await decryptJson(k, verifier)) === VERIFY_TEXT;
    if (ok) currentVerifier = JSON.stringify(verifier);
    return ok;
  } catch {
    return false;
  }
}

export async function unlockWithPassword(password) {
  const kdf = await ADAPTER.getMeta('kdf');
  if (!kdf) return false;
  const k = await deriveKey(password, kdf.salt, kdf.iterations);
  if (!(await checkKey(k))) return false;
  await useKey(k);
  return true;
}

export async function unlockFromSession() {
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

export function lockSession() {
  key = null;
  ss.del(SESSION_KEY);
  cache.forEach(m => m.clear());
}

export function isUnlocked() {
  return !!key;
}

export async function changePassword(oldPassword, newPassword) {
  const kdf = await ADAPTER.getMeta('kdf');
  const oldKey = await deriveKey(oldPassword, kdf.salt, kdf.iterations);
  if (!(await checkKey(oldKey))) return false;
  key = oldKey;
  const salt = toB64(randomBytes(16));
  const k = await deriveKey(newPassword, salt);
  // Immer den aktuellen Stand aus der Datenbank nehmen: Ein anderes Gerät kann seit
  // dem letzten Laden etwas angelegt, geändert oder gelöscht haben.
  const before = snapshot();
  const stored = await ADAPTER.allRecords();
  const previousKeys = await loadOldKeys(oldKey);
  const { values, unreadable } = await decryptRecords(stored, oldKey, previousKeys);
  for (const r of unreadable) {
    // Nur hier noch lesbar? Dann diesen Stand sichern. Sonst bleibt der Datensatz unangetastet.
    const cached = before.get(r.tbl)?.get(r.id);
    if (cached) values.get(r.tbl).set(r.id, cached);
  }
  const recs = [];
  for (const [tbl, m] of values) {
    for (const [id, value] of m) recs.push({ id, tbl, ...(await encryptJson(k, value)) });
  }
  const verifier = await encryptJson(k, VERIFY_TEXT);
  // Bisherige Schlüssel mit dem neuen verschlüsselt aufheben: Ein noch entsperrtes Gerät
  // kann weiter mit dem alten Schlüssel speichern, das muss lesbar bleiben.
  const oldKeys = await encryptJson(k, [await exportKey(oldKey), ...(await Promise.all(previousKeys.map(exportKey)))]);
  // Alles in einem Schritt schreiben. Bei sehr vielen Datensätzen die Schlüssel zuerst,
  // damit nach einem Abbruch alte und neue Datensätze lesbar sind.
  await ADAPTER.putAll(recs, { kdf: { salt, iterations: KDF_ITERATIONS }, verifier, oldKeys }, { metaFirst: true });
  currentVerifier = JSON.stringify(verifier);
  key = k;
  ss.set(SESSION_KEY, await exportKey(k));
  applyToCache(before, values);
  TABLES.forEach(emit);
  return true;
}

export async function wipeEverything() {
  await ADAPTER.wipeAll();
  lockSession();
}

// ---------- Datensätze ----------

// Schlüssel aus der Zeit vor früheren Passwortwechseln (fehlt bei älteren Daten).
async function loadOldKeys(k) {
  const box = await ADAPTER.getMeta('oldKeys');
  if (!box) return [];
  try {
    return await Promise.all((await decryptJson(k, box)).map(importKey));
  } catch {
    return [];
  }
}

async function decryptRecords(recs, k, oldKeys = null) {
  const values = new Map(TABLES.map(t => [t, new Map()]));
  const unreadable = [];
  for (const r of recs) {
    if (!values.has(r.tbl)) continue;
    let value;
    let error = null;
    try {
      value = await decryptJson(k, r);
    } catch (e) {
      error = e;
      oldKeys ??= await loadOldKeys(k);
      for (const old of oldKeys) {
        try { value = await decryptJson(old, r); error = null; break; } catch { /* nächster Schlüssel */ }
      }
    }
    if (error) {
      console.warn('Datensatz konnte nicht entschlüsselt werden:', r.id, error);
      unreadable.push(r);
    } else {
      values.get(r.tbl).set(r.id, value);
    }
  }
  return { values, unreadable };
}

const snapshot = () => new Map([...cache].map(([t, m]) => [t, new Map(m)]));

// Übernimmt den geladenen Stand. Was sich hier seit `before` geändert hat, ist neuer und bleibt.
function applyToCache(before, values) {
  for (const [tbl, m] of cache) {
    const old = before.get(tbl);
    const fresh = values.get(tbl);
    for (const id of new Set([...old.keys(), ...fresh.keys()])) {
      if (m.get(id) !== old.get(id)) continue;
      if (fresh.has(id)) m.set(id, fresh.get(id)); else m.delete(id);
    }
  }
}

async function loadAll() {
  const k = key;
  const before = snapshot();
  const { values } = await decryptRecords(await ADAPTER.allRecords(), k);
  if (key !== k) return; // inzwischen gesperrt oder Passwort gewechselt
  applyToCache(before, values);
}

export function list(table) {
  return [...cache.get(table).values()];
}

export function get(table, id) {
  return cache.get(table).get(id) ?? null;
}

export async function save(table, item, { silent = false } = {}) {
  if (!key) throw new Error('Gesperrt');
  const now = new Date().toISOString();
  const value = { ...item, id: item.id || newId(), createdAt: item.createdAt || now, updatedAt: now };
  const prev = cache.get(table).get(value.id);
  cache.get(table).set(value.id, value);
  try {
    await ADAPTER.putRecord({ id: value.id, tbl: table, ...(await encryptJson(key, value)) });
  } catch (e) {
    // Nicht gespeichert: alten Stand wiederherstellen, damit nichts „gespeichert aussieht“.
    if (prev) cache.get(table).set(value.id, prev); else cache.get(table).delete(value.id);
    emit(table);
    reportError(e);
    throw e;
  }
  if (!silent) emit(table);
  return value;
}

export async function remove(table, id, { silent = false } = {}) {
  const prev = cache.get(table).get(id);
  cache.get(table).delete(id);
  try {
    await ADAPTER.deleteRecord(id);
  } catch (e) {
    if (prev) cache.get(table).set(id, prev);
    emit(table);
    reportError(e);
    throw e;
  }
  if (!silent) emit(table);
}

// Holt den aktuellen Stand aus der Online-Datenbank (z. B. wenn am Handy etwas
// eingetragen wurde). Rückgabe 'relock', wenn das Passwort inzwischen geändert wurde.
export async function syncFromCloud() {
  if (!isCloud() || !key) return 'skip';
  const verifier = await ADAPTER.getMeta('verifier');
  if (!verifier || JSON.stringify(verifier) !== currentVerifier) return 'relock';
  await loadAll();
  TABLES.forEach(emit);
  return 'ok';
}

// ---------- Sicherung ----------

// Die Sicherungsdatei enthält die verschlüsselten Datensätze + Passwort-Parameter.
// Wiederherstellen geht nur mit dem Passwort, das beim Sichern galt.
export async function exportAll() {
  return {
    format: 'ds-business-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    kdf: await ADAPTER.getMeta('kdf'),
    verifier: await ADAPTER.getMeta('verifier'),
    oldKeys: await ADAPTER.getMeta('oldKeys'),
    records: await ADAPTER.allRecords(),
  };
}

export async function importAll(backup, password) {
  if (backup?.format !== 'ds-business-backup' || !backup.kdf || !backup.verifier) {
    throw new Error('Das ist keine gültige Sicherungsdatei.');
  }
  const k = await deriveKey(password, backup.kdf.salt, backup.kdf.iterations);
  try {
    if ((await decryptJson(k, backup.verifier)) !== VERIFY_TEXT) throw new Error();
  } catch {
    throw new Error('Das Passwort passt nicht zu dieser Sicherung.');
  }
  await ADAPTER.replaceAll(backup.records || [], { kdf: backup.kdf, verifier: backup.verifier, oldKeys: backup.oldKeys ?? null });
  currentVerifier = JSON.stringify(backup.verifier);
  await useKey(k);
  TABLES.forEach(emit);
}
