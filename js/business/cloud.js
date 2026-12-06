'use strict';

// Online-Datenbank (Supabase) ohne Zusatz-Bibliothek: Anmeldung über /auth/v1,
// Daten über /rest/v1. Gespeichert werden nur verschlüsselte Datensätze;
// das Passwort / die PIN der Webseite verlässt nie das Gerät.

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const LS_KEY = 'bz.cloud';
const TABLE = 'bz_records';
const META_TBL = '__meta';
const PAGE = 1000;

export const cloudConfigured = () => !!(SUPABASE_URL && SUPABASE_KEY);

const ls = {
  get() { try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { return null; } },
  set(v) { try { localStorage.setItem(LS_KEY, JSON.stringify(v)); } catch { /* Vorschau */ } },
  del() { try { localStorage.removeItem(LS_KEY); } catch { /* Vorschau */ } },
};

let session = null;
let refreshing = null;

export class CloudError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const OFFLINE_MSG = 'Keine Verbindung zur Online-Datenbank. Bitte Internet prüfen.';

async function raw(path, { method = 'GET', body, token, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method,
      headers: {
        apikey: SUPABASE_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new CloudError(OFFLINE_MSG, { code: 'offline' });
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const code = data?.error_code || data?.code || data?.error || '';
    throw new CloudError(data?.msg || data?.message || data?.error_description || `Fehler ${res.status}`, { status: res.status, code });
  }
  return data;
}

// ---------- Anmeldung ----------

function keepSession(d) {
  session = {
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: Date.now() + (d.expires_in || 3600) * 1000,
    user: { id: d.user?.id, email: d.user?.email },
  };
  ls.set(session);
  return session;
}

export function currentUser() {
  session = session || ls.get();
  return session?.user || null;
}

export function hasSession() {
  return !!currentUser()?.id;
}

function niceAuthError(e) {
  if (e.code === 'offline') return e;
  if (e.code === 'invalid_credentials' || /invalid login/i.test(e.message)) return new CloudError('E-Mail oder Passwort stimmt nicht.', e);
  if (e.code === 'email_not_confirmed') return new CloudError('Die E-Mail-Adresse ist noch nicht bestätigt. Bitte auf den Link in der Bestätigungs-Mail klicken.', e);
  if (e.code === 'user_already_exists') return new CloudError('Für diese E-Mail gibt es schon ein Konto. Bitte anmelden.', e);
  if (e.code === 'weak_password') return new CloudError('Das Passwort ist zu schwach. Bitte mindestens 8 Zeichen verwenden.', e);
  if (e.code === 'signup_disabled') return new CloudError('Neue Konten sind abgeschaltet. Bitte mit dem bestehenden Konto anmelden.', e);
  if (e.code === 'over_email_send_rate_limit' || e.status === 429) return new CloudError('Zu viele Versuche. Bitte später noch einmal probieren.', e);
  return new CloudError(`Anmeldung fehlgeschlagen: ${e.message}`, e);
}

export async function signIn(email, password) {
  try {
    const d = await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    return keepSession(d);
  } catch (e) { throw niceAuthError(e); }
}

// Liefert true, wenn direkt angemeldet; false, wenn erst die E-Mail bestätigt werden muss.
export async function signUp(email, password) {
  try {
    // Nach dem Klick auf den Bestätigungs-Link zurück auf diese Seite (muss in Supabase erlaubt sein).
    const back = encodeURIComponent(location.origin + location.pathname);
    const d = await raw(`/auth/v1/signup?redirect_to=${back}`, { method: 'POST', body: { email, password } });
    if (d?.access_token) { keepSession(d); return true; }
    return false;
  } catch (e) { throw niceAuthError(e); }
}

export async function signOut() {
  const s = session || ls.get();
  session = null;
  ls.del();
  if (s?.access_token) {
    try { await raw('/auth/v1/logout', { method: 'POST', token: s.access_token }); } catch { /* egal */ }
  }
}

async function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const s = session || ls.get();
    if (!s?.refresh_token) throw new CloudError('Bitte neu anmelden.', { code: 'no_session' });
    try {
      const d = await raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } });
      return keepSession(d);
    } catch (e) {
      if (e.code !== 'offline') { session = null; ls.del(); }
      throw e.code === 'offline' ? e : new CloudError('Die Anmeldung ist abgelaufen. Bitte neu anmelden.', { code: 'no_session' });
    }
  })();
  try { return await refreshing; } finally { refreshing = null; }
}

async function token() {
  session = session || ls.get();
  if (!session) throw new CloudError('Bitte anmelden.', { code: 'no_session' });
  if (Date.now() > session.expires_at - 60000) await refresh();
  return session.access_token;
}

async function api(path, opts = {}) {
  try {
    return await raw(path, { ...opts, token: await token() });
  } catch (e) {
    if (e.status !== 401) throw e;
    await refresh();
    return raw(path, { ...opts, token: session.access_token });
  }
}

// ---------- Speicher-Adapter (gleiche Funktionen wie LocalAdapter) ----------

const uid = () => currentUser()?.id;
const metaId = k => `${META_TBL}:${k}`;
const rowOf = r => ({ user_id: uid(), id: r.id, tbl: r.tbl, iv: r.iv, ct: r.ct, meta: null, updated_at: new Date().toISOString() });
const metaRow = (k, v) => ({ user_id: uid(), id: metaId(k), tbl: META_TBL, iv: null, ct: null, meta: v, updated_at: new Date().toISOString() });

async function upsert(rows) {
  for (let i = 0; i < rows.length; i += 500) {
    await api(`/rest/v1/${TABLE}?on_conflict=user_id,id`, {
      method: 'POST',
      body: rows.slice(i, i + 500),
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    });
  }
}

async function selectAll(filter) {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await api(`/rest/v1/${TABLE}?select=id,tbl,iv,ct,meta&${filter}&order=id&limit=${PAGE}&offset=${offset}`);
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

export const CloudAdapter = {
  name: 'cloud',
  async probe() { return true; },

  async getMeta(k) {
    const rows = await api(`/rest/v1/${TABLE}?select=meta&id=eq.${encodeURIComponent(metaId(k))}`);
    return rows[0]?.meta ?? null;
  },

  async setMeta(k, v) { await upsert([metaRow(k, v)]); },

  async allRecords() {
    const rows = await selectAll(`tbl=neq.${META_TBL}`);
    return rows.map(r => ({ id: r.id, tbl: r.tbl, iv: r.iv, ct: r.ct }));
  },

  async putRecord(rec) { await upsert([rowOf(rec)]); },
  async putRecords(recs) { await upsert(recs.map(rowOf)); },

  // Datensätze und Passwort-Parameter in EINER Anfrage (ein Datenbank-Vorgang):
  // Entweder alles ist neu verschlüsselt oder nichts.
  async putAll(recs, meta) {
    const rows = [...recs.map(rowOf), ...Object.entries(meta).map(([k, v]) => metaRow(k, v))];
    if (rows.length <= 500) {
      await api(`/rest/v1/${TABLE}?on_conflict=user_id,id`, {
        method: 'POST', body: rows, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      });
    } else {
      // Sehr große Datenmengen: erst Datensätze, Passwort-Parameter zuletzt.
      await upsert(recs.map(rowOf));
      await upsert(Object.entries(meta).map(([k, v]) => metaRow(k, v)));
    }
  },

  // Ersetzt alle Datensätze: erst neue schreiben, dann übrige alte entfernen.
  async replaceAll(recs, meta) {
    await this.putAll(recs, meta);
    const keep = new Set(recs.map(r => r.id));
    const stale = (await selectAll(`tbl=neq.${META_TBL}`)).map(r => r.id).filter(id => !keep.has(id));
    for (let i = 0; i < stale.length; i += 100) {
      const list = stale.slice(i, i + 100).map(id => `"${id.replace(/"/g, '')}"`).join(',');
      await api(`/rest/v1/${TABLE}?id=in.(${encodeURIComponent(list)})`, { method: 'DELETE' });
    }
  },

  async deleteRecord(id) {
    await api(`/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async clearRecords() {
    await api(`/rest/v1/${TABLE}?user_id=eq.${uid()}&tbl=neq.${META_TBL}`, { method: 'DELETE' });
  },

  async wipeAll() {
    await api(`/rest/v1/${TABLE}?user_id=eq.${uid()}`, { method: 'DELETE' });
  },
};
