'use strict';

import * as db from '../db.js';
import { openSheet, toast, confirmDialog, soundEnabled, setSoundEnabled } from '../ui.js';
import { restoreSheet, lockNow, signOutNow } from '../lock.js';
import { currentUser } from '../cloud.js';
import { download, today, fmtDate, esc } from '../util.js';

export async function downloadBackup() {
  const data = await db.exportAll();
  download(`werkstatt-sicherung-${today()}.json`, JSON.stringify(data), 'application/json');
  await db.save('meta', { id: 'backup', at: new Date().toISOString() });
  toast('Sicherung heruntergeladen. Bewahre die Datei gut auf.');
}

export function openSettings() {
  const lastBackup = db.get('meta', 'backup')?.at;
  const dark = document.documentElement.getAttribute('data-bs-theme') !== 'light';
  const s = openSheet({
    title: 'Einstellungen',
    body: `
      <div class="bz-settings">
        <section>
          <h3 class="bz-h3">Sicherung</h3>
          <p class="bz-muted">${db.isCloud()
            ? `Die Daten liegen verschlüsselt in der Online-Datenbank und sind auf allen angemeldeten Geräten gleich (Konto: <strong>${esc(currentUser()?.email || '')}</strong>). Eine Sicherungsdatei ab und zu schadet trotzdem nicht.`
            : 'Die Daten liegen verschlüsselt nur auf diesem Gerät. Lade regelmäßig eine Sicherung herunter.'}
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
            ${db.isCloud() ? '<button type="button" class="bz-btn bz-btn-ghost" data-signout><i class="fas fa-right-from-bracket"></i> Online-Konto abmelden</button>' : ''}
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
  n.querySelector('[data-signout]')?.addEventListener('click', signOutNow);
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
      text: db.isCloud()
        ? 'Controller, Kunden, Buchungen und das Passwort werden in der Online-Datenbank gelöscht – auf allen Geräten. Lade vorher eine Sicherung herunter!'
        : 'Controller, Kunden, Buchungen und das Passwort werden auf diesem Gerät gelöscht. Lade vorher eine Sicherung herunter!',
      okLabel: 'Endgültig löschen',
      danger: true,
    });
    if (!ok) return;
    await db.wipeEverything();
    location.reload();
  });
}

function changePasswordSheet() {
  const s = openSheet({
    title: 'Passwort ändern',
    body: `
      <form class="bz-form" novalidate>
        <label class="bz-field"><span>Aktuelles Passwort</span><input type="password" name="old" autocomplete="current-password"></label>
        <label class="bz-field"><span>Neues Passwort / PIN (mind. ${db.minPasswordLength()} Zeichen)</span><input type="password" name="n1" autocomplete="new-password"></label>
        <label class="bz-field"><span>Neues Passwort wiederholen</span><input type="password" name="n2" autocomplete="new-password"></label>
        <div class="bz-lock-msg" role="alert"></div>
      </form>`,
    actions: `<button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
              <button type="button" class="bz-btn bz-btn-primary" data-save>Ändern</button>`,
  });
  const f = s.body.querySelector('form').elements;
  const msg = s.body.querySelector('.bz-lock-msg');
  s.node.querySelector('[data-save]').addEventListener('click', async () => {
    if (f.n1.value.length < db.minPasswordLength()) return (msg.textContent = `Bitte mindestens ${db.minPasswordLength()} Zeichen verwenden.`);
    if (f.n1.value !== f.n2.value) return (msg.textContent = 'Die neuen Passwörter sind nicht gleich.');
    let ok;
    try { ok = await db.changePassword(f.old.value, f.n1.value); } catch (e) { return (msg.textContent = e.message || 'Fehler beim Ändern.'); }
    if (!ok) return (msg.textContent = 'Das aktuelle Passwort stimmt nicht.');
    s.close();
    toast('Passwort geändert. Alte Sicherungen brauchen weiterhin das alte Passwort.');
  });
}
