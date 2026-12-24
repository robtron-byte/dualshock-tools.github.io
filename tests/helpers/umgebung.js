// Testumgebung: ersetzt Browser-Speicher und Online-Datenbank durch Attrappen im
// Arbeitsspeicher. Es gibt keinen Weg ins echte Internet: Jede Anfrage landet hier,
// und eine unbekannte Anfrage lässt den Test fehlschlagen.
// Muss vor den Dateien aus js/ importiert werden.

import { mock } from 'node:test';
import { SUPABASE_URL } from '../../js/business/config.js';

// Feste Uhrzeit, damit Monats- und Jahreswerte nicht vom Kalender abhängen.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-15T10:00:00Z') });

export const LOGIN = { email: 'test@example.com', password: 'login-passwort' };
const USER_ID = '00000000-0000-4000-8000-000000000001';

class FakeStorage {
  #m = new Map();
  getItem(k) { return this.#m.has(k) ? this.#m.get(k) : null; }
  setItem(k, v) { this.#m.set(k, String(v)); }
  removeItem(k) { this.#m.delete(k); }
  clear() { this.#m.clear(); }
}

for (const [name, value] of Object.entries({
  window: globalThis,
  localStorage: new FakeStorage(),
  sessionStorage: new FakeStorage(),
  fetch: fakeFetch,
})) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

// Inhalt der nachgebauten Online-Datenbank: id -> Zeile
export const server = {
  rows: new Map(),
  offline: false,
  failWrites: false,
  records() { return [...this.rows.values()].filter(r => r.tbl !== '__meta'); },
  snapshot() { return JSON.stringify([...this.rows.values()]); },
  reset() { this.rows.clear(); this.offline = false; this.failWrites = false; },
};

const reply = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status });

async function fakeFetch(input, { method = 'GET', body, headers = {} } = {}) {
  if (server.offline) throw new TypeError('offline');
  const url = new URL(input);
  const unknown = () => { throw new Error(`Unerwartete Anfrage im Test: ${method} ${url}`); };
  if (url.origin !== new URL(SUPABASE_URL).origin) unknown();
  const data = body ? JSON.parse(body) : undefined;

  if (url.pathname === '/auth/v1/token') {
    const ok = url.searchParams.get('grant_type') === 'refresh_token'
      || (data.email === LOGIN.email && data.password === LOGIN.password);
    if (!ok) return reply(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    return reply(200, { access_token: 'test-token', refresh_token: 'test-refresh', expires_in: 3600, user: { id: USER_ID, email: LOGIN.email } });
  }
  if (url.pathname === '/auth/v1/logout') return reply(204);
  if (url.pathname !== '/rest/v1/bz_records') unknown();
  if (headers.Authorization !== 'Bearer test-token') return reply(401, { message: 'JWT fehlt' });
  if (method !== 'GET' && server.failWrites) return reply(500, { message: 'Testfehler beim Schreiben' });

  if (method === 'POST') {
    for (const row of data) server.rows.set(row.id, structuredClone(row));
    return reply(201);
  }

  const { select, order, limit, offset, ...filters } = Object.fromEntries(url.searchParams);
  const matches = row => Object.entries(filters).every(([column, filter]) => {
    const [, op, value] = /^(\w+)\.(.*)$/s.exec(filter);
    if (op === 'eq') return row[column] === value;
    if (op === 'neq') return row[column] !== value;
    if (op === 'in') return value.slice(1, -1).split(',').map(v => v.replace(/^"|"$/g, '')).includes(row[column]);
    return unknown();
  });
  const found = [...server.rows.values()].filter(matches);
  if (method === 'GET') {
    found.sort((a, b) => (a.id < b.id ? -1 : 1));
    const start = Number(offset || 0);
    return reply(200, structuredClone(found.slice(start, start + Number(limit || 1000))));
  }
  if (method === 'DELETE') {
    found.forEach(r => server.rows.delete(r.id));
    return reply(204);
  }
  return unknown();
}

export const PASSWORD = 'test-passwort-1';

// Leere Datenbank, angemeldet und mit frisch vergebenem Passwort.
export async function freshStart(db, cloud) {
  db.lockSession();
  server.reset();
  localStorage.clear();
  sessionStorage.clear();
  await db.initStorage();
  await cloud.signIn(LOGIN.email, LOGIN.password);
  await db.setupPassword(PASSWORD);
}

// Wie Seite schließen und neu anmelden: Alles wird neu vom Server geladen und entschlüsselt.
export async function reopen(db, password = PASSWORD) {
  db.lockSession();
  return db.unlockWithPassword(password);
}
