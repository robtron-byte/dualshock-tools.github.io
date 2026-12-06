'use strict';

// Passwort-Sperre für die ganze Webseite.

import * as db from './db.js';
import * as cloud from './cloud.js';
import { confirmDialog, openSheet } from './ui.js';
import { esc, onSubmit } from './util.js';

const AUTO_LOCK_MS = 30 * 60 * 1000;
let failed = 0;
let blockedUntil = 0;

function $(sel) { return document.querySelector(sel); }

function showApp() {
  document.documentElement.classList.remove('bz-locked');
  const lock = $('#bz-lock');
  lock.classList.add('bz-lock-leave');
  setTimeout(() => { lock.hidden = true; }, 450);
  $('#bz-app').hidden = false;
  startIdleTimer();
}

function render(mode, message = '') {
  const box = $('#bz-lock-form');
  const isSetup = mode === 'setup';
  box.innerHTML = `
    <h1 class="bz-lock-title">${isSetup ? 'Willkommen' : 'Gesperrt'}</h1>
    <p class="bz-lock-sub">${isSetup
      ? `Lege ein Passwort oder eine PIN fest (mindestens ${db.minPasswordLength()} Zeichen). Damit werden alle Geschäftsdaten verschlüsselt${db.isCloud() ? ', bevor sie in die Online-Datenbank gehen. Es ist ein anderes Passwort als das für das Online-Konto' : ''}.`
      : 'Gib dein Passwort oder deine PIN ein.'}</p>
    <form autocomplete="off" novalidate>
      <label class="bz-field">
        <span>${isSetup ? 'Neues Passwort / PIN' : 'Passwort / PIN'}</span>
        <input type="password" id="bz-pw1" autocomplete="${isSetup ? 'new-password' : 'current-password'}" required minlength="${db.minPasswordLength()}" autofocus>
      </label>
      ${isSetup ? `
      <label class="bz-field">
        <span>Noch einmal eingeben</span>
        <input type="password" id="bz-pw2" autocomplete="new-password" required minlength="${db.minPasswordLength()}">
      </label>` : ''}
      <div class="bz-lock-msg" role="alert">${esc(message)}</div>
      <button type="button" data-submit class="bz-btn bz-btn-primary bz-btn-block bz-btn-lg" id="bz-lock-submit">
        <span>${isSetup ? 'Passwort festlegen' : 'Entsperren'}</span>
        <i class="fas fa-arrow-right"></i>
      </button>
    </form>
    <div class="bz-lock-links">
      ${isSetup
        ? '<button type="button" class="bz-link" id="bz-restore">Ich habe eine Sicherungsdatei</button>'
        : '<button type="button" class="bz-link" id="bz-forgot">Passwort vergessen?</button>'}
      ${db.isCloud() ? `<button type="button" class="bz-link" id="bz-signout">Abmelden (${esc(cloud.currentUser()?.email || '')})</button>` : ''}
    </div>`;

  const form = box.querySelector('form');
  onSubmit(form, async () => {
    if ($('#bz-lock-submit').disabled) return;
    const pw1 = $('#bz-pw1').value;
    const btn = $('#bz-lock-submit');
    const msg = box.querySelector('.bz-lock-msg');
    if (isSetup) {
      const pw2 = $('#bz-pw2').value;
      if (pw1.length < db.minPasswordLength()) return (msg.textContent = `Bitte mindestens ${db.minPasswordLength()} Zeichen verwenden.`);
      if (pw1 !== pw2) return (msg.textContent = 'Die beiden Eingaben sind nicht gleich.');
      btn.disabled = true;
      try {
        await db.setupPassword(pw1);
      } catch (e) {
        btn.disabled = false;
        return (msg.textContent = e.message || 'Speichern fehlgeschlagen.');
      }
      return unlocked();
    }
    if (Date.now() < blockedUntil) {
      msg.textContent = `Zu viele Versuche. Bitte ${Math.ceil((blockedUntil - Date.now()) / 1000)} Sekunden warten.`;
      return;
    }
    btn.disabled = true;
    btn.classList.add('loading');
    let ok = false;
    try {
      ok = await db.unlockWithPassword(pw1);
    } catch (e) {
      btn.disabled = false;
      btn.classList.remove('loading');
      if (e.code === 'no_session') return location.reload();
      return (msg.textContent = e.message || 'Fehler beim Entsperren.');
    }
    btn.disabled = false;
    btn.classList.remove('loading');
    if (ok) return unlocked();
    failed++;
    if (failed >= 5) { blockedUntil = Date.now() + 30000; failed = 0; }
    msg.textContent = 'Das Passwort stimmt nicht.';
    const card = $('#bz-lock .bz-lock-card');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    $('#bz-pw1').select();
  });

  box.querySelector('#bz-restore')?.addEventListener('click', () => restoreSheet());
  box.querySelector('#bz-forgot')?.addEventListener('click', () => forgotSheet());
  box.querySelector('#bz-signout')?.addEventListener('click', () => signOutNow());
}

// ---------- Online-Konto (Supabase) ----------

const EMAIL_KEY = 'bz.cloudEmail';
const lastEmail = () => { try { return localStorage.getItem(EMAIL_KEY) || ''; } catch { return ''; } };
const rememberEmail = e => { try { localStorage.setItem(EMAIL_KEY, e); } catch { /* Vorschau */ } };

export async function signOutNow() {
  db.lockSession();
  await cloud.signOut();
  location.reload();
}

function renderCloudLogin(mode, message = '', done) {
  const box = $('#bz-lock-form');
  const isSignup = mode === 'signup';
  box.innerHTML = `
    <h1 class="bz-lock-title">${isSignup ? 'Online-Konto anlegen' : 'Anmelden'}</h1>
    <p class="bz-lock-sub">${isSignup
      ? 'Einmalig: Konto für die Online-Datenbank anlegen. Danach sind Handy und PC immer auf demselben Stand.'
      : 'Melde dich mit dem Online-Konto an. Auf jedem Gerät nur einmal nötig.'}</p>
    <form autocomplete="on" novalidate>
      <label class="bz-field">
        <span>E-Mail</span>
        <input type="email" id="bz-mail" autocomplete="username" inputmode="email" value="${esc(lastEmail())}" required>
      </label>
      <label class="bz-field">
        <span>Passwort für das Online-Konto${isSignup ? ' (mind. 8 Zeichen)' : ''}</span>
        <input type="password" id="bz-cpw1" autocomplete="${isSignup ? 'new-password' : 'current-password'}" required>
      </label>
      ${isSignup ? `
      <label class="bz-field">
        <span>Noch einmal eingeben</span>
        <input type="password" id="bz-cpw2" autocomplete="new-password" required>
      </label>` : ''}
      <div class="bz-lock-msg" role="alert">${esc(message)}</div>
      <button type="button" data-submit class="bz-btn bz-btn-primary bz-btn-block bz-btn-lg" id="bz-cloud-submit">
        <span>${isSignup ? 'Konto anlegen' : 'Anmelden'}</span>
        <i class="fas fa-arrow-right"></i>
      </button>
    </form>
    <div class="bz-lock-links">
      <button type="button" class="bz-link" id="bz-cloud-switch">${isSignup ? 'Ich habe schon ein Konto' : 'Noch kein Konto? Hier anlegen'}</button>
    </div>`;
  const mail = box.querySelector('#bz-mail');
  (mail.value ? box.querySelector('#bz-cpw1') : mail).focus();
  box.querySelector('#bz-cloud-switch').addEventListener('click', () => renderCloudLogin(isSignup ? 'login' : 'signup', '', done));
  onSubmit(box.querySelector('form'), async () => {
    const btn = $('#bz-cloud-submit');
    if (btn.disabled) return;
    const msg = box.querySelector('.bz-lock-msg');
    const email = mail.value.trim();
    const pw = box.querySelector('#bz-cpw1').value;
    if (!/^\S+@\S+\.\S+$/.test(email)) return (msg.textContent = 'Bitte eine gültige E-Mail-Adresse eingeben.');
    if (isSignup) {
      if (pw.length < 8) return (msg.textContent = 'Bitte mindestens 8 Zeichen verwenden.');
      if (pw !== box.querySelector('#bz-cpw2').value) return (msg.textContent = 'Die beiden Eingaben sind nicht gleich.');
    }
    btn.disabled = true;
    btn.classList.add('loading');
    try {
      rememberEmail(email);
      if (isSignup) {
        const direct = await cloud.signUp(email, pw);
        if (!direct) {
          return renderCloudLogin('login', 'Fast geschafft: Wir haben dir eine E-Mail geschickt. Bitte den Link darin anklicken und dich dann hier anmelden.', done);
        }
      } else {
        await cloud.signIn(email, pw);
      }
      done();
    } catch (e) {
      btn.disabled = false;
      btn.classList.remove('loading');
      msg.textContent = e.message;
    }
  });
}

function cloudLogin() {
  return new Promise(resolve => renderCloudLogin(lastEmail() ? 'login' : 'signup', '', resolve));
}

function renderError(e) {
  const box = $('#bz-lock-form');
  box.innerHTML = `
    <h1 class="bz-lock-title">Keine Verbindung</h1>
    <p class="bz-lock-sub">${esc(e?.message || 'Die Online-Datenbank ist gerade nicht erreichbar.')}</p>
    <p class="bz-lock-sub">Tipp: Ein kostenloses Supabase-Projekt schläft nach einer Woche ohne Nutzung ein und muss im Supabase-Dashboard mit „Restore“ geweckt werden.</p>
    <button type="button" class="bz-btn bz-btn-primary bz-btn-block bz-btn-lg" id="bz-retry"><span>Nochmal versuchen</span><i class="fas fa-rotate-right"></i></button>
    ${db.isCloud() && cloud.hasSession() ? '<div class="bz-lock-links"><button type="button" class="bz-link" id="bz-signout">Abmelden</button></div>' : ''}`;
  box.querySelector('#bz-retry').addEventListener('click', () => location.reload());
  box.querySelector('#bz-signout')?.addEventListener('click', () => signOutNow());
}

// Daten, die schon nur im Browser dieses Geräts liegen, einmalig hochladen.
async function offerMigration() {
  if (!(await db.localHasData())) return false;
  const ok = await confirmDialog({
    title: 'Daten von diesem Gerät übernehmen?',
    text: 'Auf diesem Gerät gibt es schon Geschäftsdaten aus der Zeit vor der Online-Datenbank. Sollen sie jetzt hochgeladen werden? Danach gilt das bisherige Passwort / die bisherige PIN.',
    okLabel: 'Ja, hochladen',
  });
  if (!ok) return false;
  await db.migrateLocalToCloud();
  return true;
}

let resolveUnlock;
const unlockPromise = new Promise(r => { resolveUnlock = r; });

function unlocked() {
  showApp();
  resolveUnlock();
}

export function restoreSheet(onDone) {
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
      await db.importAll(data, pw);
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
        <li>Neu anfangen: <strong>alle Geschäftsdaten ${db.isCloud() ? 'in der Online-Datenbank (alle Geräte)' : 'auf diesem Gerät'} löschen</strong>.</li>
      </ul>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-restore>Sicherung laden</button>
              <button type="button" class="bz-btn bz-btn-danger" data-wipe>Alles löschen</button>`,
  });
  s.node.querySelector('[data-restore]').addEventListener('click', () => { s.close(); restoreSheet(); });
  s.node.querySelector('[data-wipe]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Wirklich alles löschen?',
      text: db.isCloud()
        ? 'Alle Controller, Kunden und Buchungen werden in der Online-Datenbank endgültig gelöscht – auf allen Geräten. Das kann nicht rückgängig gemacht werden.'
        : 'Alle Controller, Kunden und Buchungen auf diesem Gerät werden endgültig gelöscht. Das kann nicht rückgängig gemacht werden.',
      okLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    await db.wipeEverything();
    s.close();
    render('setup');
  });
}

export function lockNow() {
  db.lockSession();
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

export async function requireUnlock() {
  if (!window.crypto?.subtle) {
    $('#bz-lock-form').innerHTML = '<h1 class="bz-lock-title">Nicht unterstützt</h1><p class="bz-lock-sub">Dieser Browser unterstützt keine sichere Verschlüsselung. Bitte einen aktuellen Browser verwenden (Chrome, Edge, Safari, Firefox) und die Seite über https öffnen.</p>';
    return new Promise(() => {});
  }
  await db.initStorage();
  if (db.isMemoryOnly()) document.documentElement.classList.add('bz-memory');
  if (db.isCloud() && !cloud.hasSession()) await cloudLogin();
  try {
    if (await db.unlockFromSession()) {
      unlocked();
    } else {
      let setUp = await db.isSetUp();
      if (!setUp && db.isCloud()) setUp = await offerMigration();
      render(setUp ? 'unlock' : 'setup');
    }
  } catch (e) {
    console.error(e);
    if (e.code === 'no_session') { await cloud.signOut(); return requireUnlock(); }
    renderError(e);
  }
  return unlockPromise;
}
