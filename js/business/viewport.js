'use strict';

// Handy-Tastatur: Fenster (Sperrbildschirm, Eingabe-Fenster, Reparatur-Modus) richten sich
// nach dem wirklich sichtbaren Bereich, damit man bei offener Tastatur weiter scrollen kann.
// Android (Chrome) verkleinert die Seite dank "interactive-widget=resizes-content" selbst;
// das iPhone braucht die Werte aus visualViewport.

let started = false;

export function initViewportFix() {
  if (started) return;
  started = true;
  const root = document.documentElement;
  const vv = window.visualViewport;

  const update = () => {
    if (!vv) return;
    root.style.setProperty('--bz-vh', `${Math.round(vv.height)}px`);
    root.style.setProperty('--bz-vtop', `${Math.round(vv.offsetTop)}px`);
    // Tastatur gilt als offen, wenn deutlich weniger Höhe sichtbar ist als das Fenster hat.
    root.classList.toggle('bz-kb-open', window.innerHeight - vv.height > 120);
  };
  if (vv) {
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
  }
  update();

  // Angetipptes Eingabefeld in die Mitte holen, sobald die Tastatur da ist.
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (!el.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'button') return;
    setTimeout(() => {
      if (document.activeElement !== el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 320);
  });
}
