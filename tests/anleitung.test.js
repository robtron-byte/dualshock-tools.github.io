// Reparatur-Anleitung: Texte und 3D-Drehbuch müssen Schritt für Schritt zusammenpassen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SCHRITTE, TEILE, FREIGABE } from '../js/business/anleitung-daten.js';
import { ABLAUF } from '../js/anleitung3d/ablauf.js';

test('Zu jedem Schritt gibt es eine Animation', () => {
  assert.equal(SCHRITTE.length, ABLAUF.length);
});

test('Jeder Schritt hat Titel, Text, Abschnitt und Quelle', () => {
  SCHRITTE.forEach((s, i) => {
    assert.ok(s.titel && s.text.length && TEILE[s.teil], `Schritt ${i + 1}`);
    assert.ok(Number.isInteger(s.id), `Schritt ${i + 1}: Quelle fehlt`);
  });
});

test('Gefährliche Schritte verlangen einen Erwachsenen', () => {
  SCHRITTE.forEach((s, i) => {
    const heiss = (s.tool || []).some(t => /Lötkolben|Seitenschneider|Isopropanol/.test(t)) || /^Akku (heraus|einsetzen und)|Akku-Stecker/.test(s.titel);
    if (heiss) {
      assert.ok(s.erwachsen, `Schritt ${i + 1}: Hinweis auf Erwachsenen fehlt`);
      assert.ok(s.achtung?.length, `Schritt ${i + 1}: Warnung fehlt`);
    }
    if (typeof s.erwachsen === 'string') assert.ok(FREIGABE[s.erwachsen]);
  });
});

test('Bewegungen eines Teils überschneiden sich nicht', () => {
  ABLAUF.forEach((s, i) => {
    const ende = {};
    for (const m of s.moves || []) for (const k of [m.part].flat()) {
      const [a, b] = m.t || [0, 1];
      assert.ok(a >= (ende[k] ?? 0) - 1e-6 && b <= 1 + 1e-6, `Schritt ${i + 1}: ${k}`);
      ende[k] = b;
    }
  });
});

test('index.html nennt die Dateien, die der Build ersetzt', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('data-js="guide3d.js"') && html.includes('data-glb="assets/ps5-gehaeuse.glb"'));
});
