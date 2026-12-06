'use strict';

// Passwort-Sperre für die ganze Webseite.

import * as db from './db.js';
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
      <button type="button" data-submit class="bz-btn bz-btn-primary bz-btn-block bz-btn-lg" id="bz-lock-submit">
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
  onSubmit(form, async () => {
    if ($('#bz-lock-submit').disabled) return;
    const pw1 = $('#bz-pw1').value;
    const btn = $('#bz-lock-submit');
    const msg = box.querySelector('.bz-lock-msg');
    if (isSetup) {
      const pw2 = $('#bz-pw2').value;
      if (pw1.length < 4) return (msg.textContent = 'Bitte mindestens 4 Zeichen verwenden.');
      if (pw1 !== pw2) return (msg.textContent = 'Die beiden Eingaben sind nicht gleich.');
      btn.disabled = true;
      await db.setupPassword(pw1);
      return unlocked();
    }
    if (Date.now() < blockedUntil) {
      msg.textContent = `Zu viele Versuche. Bitte ${Math.ceil((blockedUntil - Date.now()) / 1000)} Sekunden warten.`;
      return;
    }
    btn.disabled = true;
    btn.classList.add('loading');
    const ok = await db.unlockWithPassword(pw1);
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
  if (await db.unlockFromSession()) {
    unlocked();
  } else {
    render((await db.isSetUp()) ? 'unlock' : 'setup');
  }
  return unlockPromise;
}
