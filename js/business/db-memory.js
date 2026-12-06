'use strict';

// Notfall-Adapter: nur im Arbeitsspeicher (z. B. in einer Vorschau, in der der
// Browser keine Datenbank erlaubt). Nach dem Neuladen ist alles weg.

const meta = new Map();
const records = new Map();

export const MemoryAdapter = {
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
