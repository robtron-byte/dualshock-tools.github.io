// Speichern, Laden, Passwort und Sicherung der verschlüsselten Daten.

import { LOGIN, PASSWORD, freshStart, reopen, server } from './helpers/umgebung.js';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import * as cloud from '../js/business/cloud.js';
import * as db from '../js/business/db.js';

const NEW_PASSWORD = 'neues-passwort-2';

beforeEach(() => freshStart(db, cloud));

test('Anmeldung mit falschem Login wird abgelehnt', async () => {
  await assert.rejects(cloud.signIn(LOGIN.email, 'falsch'), /E-Mail oder Passwort stimmt nicht/);
});

test('Gespeicherte Daten sind nach dem Neuladen unverändert da', async () => {
  const saved = await db.save('customers', { name: 'Jörg Müßig 🎮', phone: '0170 000000', note: 'Zeile 1\nZeile 2' });
  assert.equal(await reopen(db), true);
  assert.deepEqual(db.list('customers'), [saved]);
});

test('Ändern überschreibt den Eintrag, Löschen entfernt ihn dauerhaft', async () => {
  const a = await db.save('customers', { name: 'Alt' });
  const b = await db.save('customers', { name: 'Bleibt' });
  await db.save('customers', { ...a, name: 'Neu' });
  await reopen(db);
  assert.equal(db.list('customers').length, 2);
  assert.equal(db.get('customers', a.id).name, 'Neu');
  await db.remove('customers', a.id);
  await reopen(db);
  assert.deepEqual(db.list('customers').map(c => c.id), [b.id]);
});

test('Auf dem Server liegt kein lesbarer Klartext und kein Passwort', async () => {
  await db.save('customers', { name: 'Geheimer Testname' });
  assert.equal(server.records().length, 1);
  const content = server.snapshot();
  assert.ok(!content.includes('Geheimer Testname'));
  assert.ok(!content.includes(PASSWORD));
});

test('Falsches Passwort öffnet nichts', async () => {
  await db.save('customers', { name: 'Test' });
  assert.equal(await reopen(db, 'falsches-passwort'), false);
  assert.equal(db.isUnlocked(), false);
  assert.deepEqual(db.list('customers'), []);
});

test('Nach dem Sperren sind die Daten weg und Speichern geht nicht', async () => {
  await db.save('customers', { name: 'Test' });
  db.lockSession();
  assert.deepEqual(db.list('customers'), []);
  await assert.rejects(db.save('customers', { name: 'Zu spät' }), /Gesperrt/);
  assert.equal(await db.unlockFromSession(), false);
});

test('Seite neu laden im selben Tab öffnet ohne neue Passwort-Eingabe', async () => {
  const saved = await db.save('customers', { name: 'Test' });
  // Zweite, frische Kopie des Moduls = neu geladene Seite
  const reloaded = await import('../js/business/db.js?neu-geladen');
  await reloaded.initStorage();
  assert.equal(await reloaded.unlockFromSession(), true);
  assert.deepEqual(reloaded.list('customers'), [saved]);
});

test('Mehr als 1000 Einträge werden vollständig geladen', async () => {
  await db.save('customers', { name: 'Vorlage' });
  const [template] = server.records();
  for (let i = 0; i < 1200; i++) server.rows.set(`kopie-${i}`, { ...template, id: `kopie-${i}` });
  await reopen(db);
  assert.equal(db.list('customers').length, 1201);
});

test('Ohne Internet meldet Speichern einen Fehler und behält den alten Stand', async () => {
  const saved = await db.save('customers', { name: 'Alt' });
  server.offline = true;
  await assert.rejects(db.save('customers', { ...saved, name: 'Neu' }), /Keine Verbindung/);
  await assert.rejects(db.save('customers', { name: 'Noch einer' }));
  await assert.rejects(db.remove('customers', saved.id));
  assert.deepEqual(db.list('customers'), [saved]);
  server.offline = false;
  await reopen(db);
  assert.deepEqual(db.list('customers'), [saved]);
});

test('Passwortwechsel behält alle Daten, nur das neue Passwort gilt', async () => {
  await db.save('controllers', { nr: 1, model: 'DualSense' });
  await db.save('customers', { name: 'Test' });
  await db.save('transactions', { type: 'buy', amount: 20 });
  await db.save('meta', { id: 'workshop', bestQuality: 97 });
  const before = db.TABLES.map(t => db.list(t));

  assert.equal(await db.changePassword(PASSWORD, NEW_PASSWORD), true);
  assert.deepEqual(db.TABLES.map(t => db.list(t)), before);
  assert.equal(await reopen(db, PASSWORD), false);
  assert.equal(await reopen(db, NEW_PASSWORD), true);
  assert.deepEqual(db.TABLES.map(t => db.list(t)), before);
});

test('Nach dem Passwortwechsel gespeicherte Daten sind lesbar', async () => {
  await db.changePassword(PASSWORD, NEW_PASSWORD);
  const saved = await db.save('customers', { name: 'Danach' });
  await reopen(db, NEW_PASSWORD);
  assert.deepEqual(db.list('customers'), [saved]);
});

test('Passwortwechsel mit falschem altem Passwort ändert nichts', async () => {
  const saved = await db.save('customers', { name: 'Test' });
  const before = server.snapshot();
  assert.equal(await db.changePassword('falsches-passwort', NEW_PASSWORD), false);
  assert.equal(server.snapshot(), before);
  assert.equal(await reopen(db), true);
  assert.deepEqual(db.list('customers'), [saved]);
});

test('Scheitert der Passwortwechsel beim Schreiben, gilt das alte Passwort weiter', async () => {
  const saved = await db.save('customers', { name: 'Test' });
  server.failWrites = true;
  await assert.rejects(db.changePassword(PASSWORD, NEW_PASSWORD));
  server.failWrites = false;
  assert.equal(await reopen(db, NEW_PASSWORD), false);
  assert.equal(await reopen(db, PASSWORD), true);
  assert.deepEqual(db.list('customers'), [saved]);
});

test('Sicherung lässt sich mit dem richtigen Passwort wiederherstellen', async () => {
  const saved = await db.save('customers', { name: 'Gesichert' });
  const backup = JSON.parse(JSON.stringify(await db.exportAll()));
  await db.remove('customers', saved.id);
  await db.save('customers', { name: 'Später angelegt' });

  await assert.rejects(db.importAll(backup, 'falsches-passwort'), /Passwort passt nicht/);
  await assert.rejects(db.importAll({ format: 'etwas anderes' }, PASSWORD), /keine gültige Sicherungsdatei/);
  assert.deepEqual(db.list('customers').map(c => c.name), ['Später angelegt']);

  await db.importAll(backup, PASSWORD);
  await reopen(db);
  assert.deepEqual(db.list('customers'), [saved]);
});

// Eigene Kopie von db.js mit eigenem Speicher: verhält sich wie ein zweites Gerät.
async function secondDevice() {
  const other = await import('../js/business/db.js?geraet=2');
  await other.initStorage();
  assert.equal(await other.unlockWithPassword(PASSWORD), true);
  return other;
}
const names = () => db.list('customers').map(c => c.name).sort();

test('Passwortwechsel übernimmt, was ein anderes Gerät vorher gespeichert hat', async () => {
  const changed = await db.save('customers', { name: 'Alt' });
  const removed = await db.save('customers', { name: 'Gelöscht' });
  const other = await secondDevice();
  await other.save('customers', { name: 'Vom Handy' });
  await other.save('customers', { ...changed, name: 'Geändert' });
  await other.remove('customers', removed.id);

  assert.equal(await db.changePassword(PASSWORD, NEW_PASSWORD), true);
  assert.deepEqual(names(), ['Geändert', 'Vom Handy']);
  await reopen(db, NEW_PASSWORD);
  assert.deepEqual(names(), ['Geändert', 'Vom Handy']);
});

test('Speichert ein anderes Gerät nach dem Passwortwechsel noch mit altem Schlüssel, bleibt es lesbar', async () => {
  const other = await secondDevice();
  await db.changePassword(PASSWORD, NEW_PASSWORD);
  await other.save('customers', { name: 'Vom Handy' });
  await reopen(db, NEW_PASSWORD);
  assert.deepEqual(names(), ['Vom Handy']);

  // Auch nach einem weiteren Wechsel und aus einer Sicherung
  await db.changePassword(NEW_PASSWORD, 'drittes-passwort-3');
  await other.save('customers', { name: 'Noch später' });
  const backup = JSON.parse(JSON.stringify(await db.exportAll()));
  await db.wipeEverything();
  await db.importAll(backup, 'drittes-passwort-3');
  assert.deepEqual(names(), ['Noch später', 'Vom Handy']);
});
