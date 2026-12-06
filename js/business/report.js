'use strict';

// Prüfbericht für den Käufer: eigene Seite, druckbar / als PDF speicherbar.

import * as store from './store.js';
import * as db from './db.js';
import { esc, fmtDate } from './util.js';
import { toast } from './ui.js';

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

export function openReport(c) {
  if (!c) return;
  const profile = db.get('meta', 'profile') || {};
  const qa = store.qualityOf(c.quality?.after);
  const w = window.open('', '_blank');
  if (!w) { toast('Bitte Pop-ups für diese Seite erlauben.', 'warn'); return; }
  w.document.write(`<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Prüfbericht ${esc(store.controllerTitle(c))}</title>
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
  <ul>${store.WORKFLOW.filter(x => c.checks?.[x.k]).map(x => `<li>${esc(x.label)}</li>`).join('') || '<li class="muted">–</li>'}</ul>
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
