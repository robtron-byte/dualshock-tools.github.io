'use strict';

// Reparatur-Anleitung: Stick-Modul am PS5-Controller tauschen.
// Der Text funktioniert immer. Die 3D-Ansicht wird erst beim Öffnen dieses Bereichs nachgeladen.

import { esc, reducedMotion } from '../util.js';
import { SCHRITTE, TEILE, WERKZEUG, FREIGABE, MASSE, QUELLEN, fotoLink } from '../anleitung-daten.js';

const KEY = 'bz.anleitung';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const saved = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* Vorschau */ } };

let built = false;
let step = Math.min(Math.max(0, saved.step | 0), SCHRITTE.length - 1);
let viewer = null;
let loading = null;
const erlaubt = new Set(); // Freigaben gelten nur, bis die Seite neu geladen wird

const extern = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)} <i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></a>`;

// Welche Freigabe gilt für diesen Schritt? Die letzte, die vorher kam, solange ein Erwachsener nötig ist.
function freigabeFuer(i) {
  if (!SCHRITTE[i].erwachsen) return null;
  for (let k = i; k >= 0; k--) if (typeof SCHRITTE[k].erwachsen === 'string') return SCHRITTE[k].erwachsen;
  return null;
}

const warnBox = s => (s.achtung?.length ? `
  <div class="bz-anl-warn" role="note">
    <strong><i class="fas fa-triangle-exclamation"></i> Vorher lesen</strong>
    <ul>${s.achtung.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
  </div>` : '');

const quelle = s => {
  const wo = s.rueck ? `iFixit-Schritt ${s.rueck}, rückwärts` : s.nr ? `iFixit-Schritt ${s.nr}` : 'iFixit, letzter Abschnitt';
  return `<p class="bz-anl-quelle">${extern(fotoLink(s.id), 'Echte Fotos dazu')} <span>${esc(wo)}</span></p>`;
};

function schrittHtml(i) {
  const s = SCHRITTE[i];
  return `
    ${s.erwachsen ? '<p class="bz-anl-adult"><i class="fas fa-user-shield"></i> Nur mit einem Erwachsenen</p>' : ''}
    ${warnBox(s)}
    ${s.tool ? `<p class="bz-anl-tools"><i class="fas fa-screwdriver-wrench"></i> ${s.tool.map(esc).join(', ')}</p>` : ''}
    <ol class="bz-anl-text">${s.text.map(t => `<li>${esc(t)}</li>`).join('')}</ol>
    ${s.v2 ? `<p class="bz-anl-v2"><strong>Version 2:</strong> ${esc(s.v2)}</p>` : ''}
    ${s.ziel ? '<button type="button" class="bz-btn bz-btn-success" data-ziel>Zum Kalibrieren</button>' : ''}
    ${quelle(s)}`;
}

const seite = () => `
  <div class="bz-anl">
    <section class="bz-card bz-anl-intro">
      <h2>Stick-Modul am PS5-Controller tauschen</h2>
      <p class="bz-lead">Von ganz zu bis repariert und wieder zu, in ${SCHRITTE.length} kleinen Schritten mit 3D-Bildern.</p>
      <ul class="bz-anl-facts">
        <li><i class="fas fa-gamepad"></i><span><strong>Nur DualSense</strong> Nicht für PS4 und nicht für den DualSense Edge.</span></li>
        <li><i class="fas fa-fire"></i><span><strong>Schwer</strong> Man muss löten. iFixit rechnet mit 1 bis 4 Stunden.</span></li>
        <li><i class="fas fa-user-shield"></i><span><strong>Nicht allein</strong> Bei Akku, Löten und Schneiden muss ein Erwachsener dabei sein.</span></li>
      </ul>
      <div class="bz-anl-warn">
        <strong><i class="fas fa-triangle-exclamation"></i> Bevor du irgendetwas aufmachst</strong>
        <ul>
          <li>Probiere zuerst das Kalibrieren im Bereich <button type="button" class="bz-link" data-ziel>Testen</button>. Vielleicht musst du gar nicht löten.</li>
          <li>Das alte Modul geht beim Ausbauen kaputt. Fang erst an, wenn das neue da ist.</li>
          <li>Wer den Controller öffnet, kann die Garantie verlieren.</li>
          <li>Nimm für das erste Mal einen Controller, bei dem es nicht schlimm ist, wenn er kaputtgeht.</li>
        </ul>
      </div>
      <button type="button" class="bz-btn bz-btn-primary bz-btn-lg" data-los><i class="fas fa-play"></i> ${step ? `Weiter bei Schritt ${step + 1}` : 'Los geht’s'}</button>
    </section>

    <section class="bz-anl-stage" id="bz-anl-stage" tabindex="-1" aria-label="Schritt für Schritt">
      <div class="bz-anl-3d">
        <div class="bz-anl-canvas" role="img" aria-label="3D-Animation zum aktuellen Schritt"></div>
        <div class="bz-anl-msg"><div class="bz-spin lg"></div><p>3D-Modell wird geladen …</p></div>
        <div class="bz-anl-ctrl">
          <button type="button" class="bz-icon-btn" data-play aria-label="Abspielen"><i class="fas fa-play"></i></button>
          <input type="range" min="0" max="1000" value="0" aria-label="Animation vor- und zurückspulen">
          <button type="button" class="bz-icon-btn" data-home aria-label="Ansicht zurücksetzen"><i class="fas fa-location-crosshairs"></i></button>
        </div>
      </div>
      <div class="bz-anl-panel">
        <div class="bz-anl-progress"><span></span></div>
        <p class="bz-anl-kapitel"></p>
        <h2 aria-live="polite"></h2>
        <div class="bz-anl-body"></div>
        <div class="bz-anl-nav">
          <button type="button" class="bz-btn bz-btn-ghost" data-prev><i class="fas fa-chevron-left"></i> Zurück</button>
          <button type="button" class="bz-btn bz-btn-primary" data-next>Weiter <i class="fas fa-chevron-right"></i></button>
        </div>
      </div>
    </section>

    <details class="bz-card bz-anl-more" open>
      <summary><i class="fas fa-cart-shopping"></i> Was du alles brauchst</summary>
      <p class="bz-muted">Hak ab, was schon da ist. Fang erst an, wenn alles da ist.</p>
      <div class="bz-anl-werkzeug">${WERKZEUG.map(([g, l], a) => `
        <fieldset><legend>${esc(g)}</legend>${l.map(([n, d], b) => `
          <label><input type="checkbox" data-haken="${a}.${b}" ${saved.haken?.[`${a}.${b}`] ? 'checked' : ''}><span><strong>${esc(n)}</strong><small>${esc(d)}</small></span></label>`).join('')}
        </fieldset>`).join('')}</div>
      <p class="bz-hint"><i class="fas fa-circle-info"></i><span><strong>Blei:</strong> iFixit empfiehlt auch bleihaltiges Lötzinn, weil es leichter schmilzt. Blei ist aber besonders für Kinder schädlich. Eine Menge, die sicher harmlos ist, gibt es laut Bundesinstitut für Risikobewertung nicht. Deshalb steht hier nur bleifreies.</span></p>
    </details>

    <details class="bz-card bz-anl-more">
      <summary><i class="fas fa-magnifying-glass"></i> Welche Version habe ich?</summary>
      <p>Schau auf die Seriennummer hinten auf dem Controller. Die <strong>zweite Ziffer</strong> sagt dir die Version, also 1 bis 6.</p>
      <ul>
        <li><strong>Version 1:</strong> Diese Anleitung passt genau.</li>
        <li><strong>Version 2:</strong> Passt auch. Die Unterschiede stehen beim jeweiligen Schritt.</li>
        <li><strong>Version 3 bis 6:</strong> Dafür haben wir keine vollständige, geprüfte Anleitung gefunden. Innen kann es anders aussehen. Bitte hier nicht einfach nachmachen.</li>
      </ul>
    </details>

    <details class="bz-card bz-anl-more">
      <summary><i class="fas fa-list"></i> Alle Schritte im Überblick</summary>
      <div class="bz-anl-list">${Object.entries(TEILE).map(([k, t]) => `
        <h3 class="bz-h3">${esc(t)}</h3>
        ${SCHRITTE.map((s, i) => (s.teil === k ? `<button type="button" class="bz-anl-row" data-geh="${i}"><b>${i + 1}</b><span>${esc(s.titel)}</span>${s.erwachsen ? '<i class="fas fa-user-shield" title="Nur mit einem Erwachsenen"></i>' : ''}</button>` : '')).join('')}`).join('')}</div>
    </details>

    <details class="bz-card bz-anl-more">
      <summary><i class="fas fa-ruler"></i> Wie genau ist das 3D-Modell?</summary>
      <p>Außen ist es ein echter 3D-Scan. Für das Innere gibt es keine öffentlichen Baupläne von Sony. Hier steht ehrlich, was gemessen ist und was nicht.</p>
      ${MASSE.map(([t, art, l]) => `<h3 class="bz-anl-mass ${art}">${esc(t)}</h3><dl>${l.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>`).join('')}
    </details>

    <details class="bz-card bz-anl-more">
      <summary><i class="fas fa-book-open"></i> Quellen</summary>
      <ul class="bz-anl-src">${QUELLEN.map(([n, u, d]) => `<li>${extern(u, n)}<small>${esc(d)}</small></li>`).join('')}</ul>
      <p class="bz-muted">Für den Zusammenbau sagt iFixit: alles in umgekehrter Reihenfolge. Genau so sind die Schritte im letzten Teil entstanden.</p>
    </details>
  </div>`;

export function renderAnleitung(host, { go }) {
  if (built) { viewer?.setDark(istDunkel()); return; } // nicht neu aufbauen, sonst ginge die 3D-Ansicht verloren
  built = true;
  host.innerHTML = seite();
  const $ = q => host.querySelector(q);
  const range = $('.bz-anl-ctrl input');
  const playBtn = $('[data-play]');
  const msg = $('.bz-anl-msg');

  const onTime = (t, playing) => {
    range.value = Math.round(t * 1000);
    playBtn.innerHTML = `<i class="fas fa-${playing ? 'pause' : t >= 1 ? 'rotate-left' : 'play'}"></i>`;
    playBtn.setAttribute('aria-label', playing ? 'Anhalten' : t >= 1 ? 'Noch einmal abspielen' : 'Abspielen');
  };

  function zeige(i, { scroll = false, play = true } = {}) {
    step = Math.min(Math.max(0, i), SCHRITTE.length - 1);
    saved.step = step; save();
    const s = SCHRITTE[step], frei = freigabeFuer(step), sperre = frei && !erlaubt.has(frei);
    $('.bz-anl-kapitel').textContent = `Schritt ${step + 1} von ${SCHRITTE.length} · ${TEILE[s.teil]}`;
    $('.bz-anl-panel h2').textContent = s.titel;
    $('.bz-anl-progress span').style.width = `${((step + 1) / SCHRITTE.length) * 100}%`;
    $('.bz-anl-body').innerHTML = sperre ? `
      <div class="bz-anl-stopp">
        <strong><i class="fas fa-hand"></i> Stopp! ${esc(FREIGABE[frei][0])}</strong>
        <p>${esc(FREIGABE[frei][1])}</p>
        ${warnBox(SCHRITTE.find(x => x.erwachsen === frei))}
        <button type="button" class="bz-btn bz-btn-danger bz-btn-block" data-frei="${frei}">Ein Erwachsener ist dabei</button>
      </div>` : schrittHtml(step);
    $('[data-prev]').disabled = step === 0;
    $('[data-next]').disabled = sperre || step === SCHRITTE.length - 1;
    $('.bz-anl-3d').classList.toggle('gesperrt', !!sperre);
    if (viewer) { viewer.show(step, { play: play && !sperre && !reducedMotion() }); if (sperre) viewer.seek(0); }
    if (scroll) $('#bz-anl-stage').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }

  // Ist der Anfang des Schritts aus dem Bild gescrollt (Handy), wieder nach oben springen
  const verschoben = () => $('#bz-anl-stage').getBoundingClientRect().top < -8;

  const start3d = () => {
    loading ||= (async () => {
      try {
        const url = p => new URL(p, document.baseURI).href;
        const mod = await import(url(host.dataset.js));
        viewer = await mod.createViewer($('.bz-anl-canvas'), { glbUrl: url(host.dataset.glb), dark: istDunkel(), reducedMotion: !!reducedMotion(), onTime });
        $('.bz-anl-3d').classList.add('bereit');
        viewer.setDark(istDunkel());
        msg.hidden = true;
        zeige(step);
      } catch (e) {
        console.warn('3D-Ansicht:', e);
        $('.bz-anl-3d').classList.add('fehler');
        msg.innerHTML = '<i class="fas fa-cube"></i><p>Die 3D-Ansicht läuft auf diesem Gerät nicht. Der Text und die Links zu echten Fotos funktionieren trotzdem.</p>';
      }
    })();
  };

  host.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ziel !== undefined) go('werkstatt');
    else if (b.dataset.los !== undefined) zeige(step, { scroll: true });
    else if (b.dataset.prev !== undefined) zeige(step - 1, { scroll: verschoben() });
    else if (b.dataset.next !== undefined) zeige(step + 1, { scroll: verschoben() });
    else if (b.dataset.geh !== undefined) zeige(+b.dataset.geh, { scroll: true });
    else if (b.dataset.frei) { erlaubt.add(b.dataset.frei); zeige(step, { scroll: verschoben() }); }
    else if (b.dataset.home !== undefined) viewer?.home();
    else if (b === playBtn && viewer) { if (b.getAttribute('aria-label') === 'Anhalten') viewer.pause(); else viewer.play(); }
  });
  host.addEventListener('change', e => {
    const k = e.target.dataset?.haken;
    if (!k) return;
    (saved.haken ||= {})[k] = e.target.checked; save();
  });
  range.addEventListener('input', () => viewer?.seek(range.value / 1000));
  new MutationObserver(() => viewer?.setDark(istDunkel())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });

  zeige(step, { play: false });
  start3d();
}

const istDunkel = () => document.documentElement.dataset.bsTheme !== 'light';
