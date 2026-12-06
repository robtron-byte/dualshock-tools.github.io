'use strict';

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

export const LocalAdapter = {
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

  async putAll(recs, meta) {
    await this.putRecords(recs);
    for (const [k, v] of Object.entries(meta)) await this.setMeta(k, v);
  },

  async replaceAll(recs, meta) {
    await this.clearRecords();
    await this.putAll(recs, meta);
  },

  async wipeAll() {
    await tx('records', 'readwrite', store => { store.clear(); });
    await tx('meta', 'readwrite', store => { store.clear(); });
  },
};
