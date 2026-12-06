'use strict';

// Gemeinsame Oberflächen-Bausteine: Bottom-Sheet, Bestätigung, Meldungen,
// Trophäen-Popup, Lichtwellen-Effekt, dezente Töne.

import { el, esc, reducedMotion } from './util.js';

// ---------- Bottom-Sheet (Handy) / Dialog (PC) ----------

let sheetStack = [];

export function openSheet({ title, body, actions = '', onMount, wide = false }) {
  const node = el(`
    <div class="bz-sheet-backdrop" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="bz-sheet ${wide ? 'bz-sheet-wide' : ''}">
        <div class="bz-sheet-grip" aria-hidden="true"></div>
        <header class="bz-sheet-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="bz-icon-btn" data-close aria-label="Schließen"><i class="fas fa-xmark"></i></button>
        </header>
        <div class="bz-sheet-body"></div>
        ${actions ? `<footer class="bz-sheet-actions">${actions}</footer>` : ''}
      </div>
    </div>`);
  const bodyEl = node.querySelector('.bz-sheet-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);

  const close = () => {
    node.classList.add('closing');
    sheetStack = sheetStack.filter(s => s !== api);
    setTimeout(() => node.remove(), reducedMotion() ? 0 : 220);
    document.removeEventListener('keydown', onKey);
  };
  const onKey = e => { if (e.key === 'Escape' && sheetStack[sheetStack.length - 1] === api) close(); };
  node.addEventListener('click', e => {
    if (e.target === node || e.target.closest('[data-close]')) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(node);
  const api = { node, body: bodyEl, close };
  sheetStack.push(api);
  requestAnimationFrame(() => node.classList.add('open'));
  onMount?.(api);
  const first = bodyEl.querySelector('input:not([type=hidden]),select,textarea');
  if (first && window.matchMedia('(min-width: 768px)').matches) setTimeout(() => first.focus(), 50);
  return api;
}

export function confirmDialog({ title, text, okLabel = 'Ja', danger = false }) {
  return new Promise(resolve => {
    let done = false;
    const s = openSheet({
      title,
      body: `<p class="bz-lead">${text}</p>`,
      actions: `
        <button type="button" class="bz-btn bz-btn-ghost" data-close>Abbrechen</button>
        <button type="button" class="bz-btn ${danger ? 'bz-btn-danger' : 'bz-btn-primary'}" data-ok>${esc(okLabel)}</button>`,
    });
    s.node.querySelector('[data-ok]').addEventListener('click', () => { done = true; resolve(true); s.close(); });
    const obs = new MutationObserver(() => {
      if (!document.body.contains(s.node)) { obs.disconnect(); if (!done) resolve(false); }
    });
    obs.observe(document.body, { childList: true });
  });
}

// ---------- Meldungen ----------

export function toast(text, type = 'ok') {
  let host = document.getElementById('bz-toasts');
  if (!host) {
    host = el('<div id="bz-toasts" class="bz-toasts" aria-live="polite"></div>');
    document.body.appendChild(host);
  }
  const icon = type === 'ok' ? 'fa-circle-check' : type === 'warn' ? 'fa-triangle-exclamation' : 'fa-circle-info';
  const t = el(`<div class="bz-toast bz-toast-${type}"><i class="fas ${icon}"></i><span>${esc(text)}</span></div>`);
  host.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2800);
}

export const TIER_LABEL = { bronze: 'Bronze', silver: 'Silber', gold: 'Gold', platinum: 'Platin' };

export function trophyPopup(trophy) {
  const t = el(`
    <div class="bz-trophy-pop bz-tier-${trophy.tier}" role="status">
      <div class="bz-trophy-icon"><i class="fas fa-trophy"></i></div>
      <div>
        <div class="bz-trophy-kicker">Trophäe freigeschaltet · ${TIER_LABEL[trophy.tier]}</div>
        <div class="bz-trophy-title">${esc(trophy.title)}</div>
      </div>
    </div>`);
  document.body.appendChild(t);
  sound('trophy');
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 500); }, 4200);
}

// ---------- Lichtwelle + Partikel ----------

export function lightWave(originEl) {
  if (reducedMotion()) return;
  const rect = originEl?.getBoundingClientRect?.() || { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const canvas = document.createElement('canvas');
  canvas.className = 'bz-fx-canvas';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const parts = Array.from({ length: 70 }, () => {
    const a = Math.random() * Math.PI * 2;
    const sp = 1.5 + Math.random() * 4.5;
    return { x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 0.8 + Math.random() * 2.2, life: 1 };
  });
  const start = performance.now();
  const maxR = Math.hypot(innerWidth, innerHeight);

  function frame(now) {
    const t = (now - start) / 1400;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = 0; i < 2; i++) {
      const tt = Math.max(0, t - i * 0.15);
      const r = tt * maxR * 0.7;
      const alpha = Math.max(0, 0.55 * (1 - tt));
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(120, 180, 255, ${alpha})`;
      ctx.lineWidth = 10 * (1 - tt) + 1;
      ctx.shadowColor = 'rgba(90,160,255,0.9)';
      ctx.shadowBlur = 24;
      ctx.stroke();
    }
    ctx.shadowBlur = 8;
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vx *= 0.985; p.vy *= 0.985; p.life -= 0.012;
      if (p.life <= 0) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(210, 230, 255, ${p.life})`;
      ctx.fill();
    }
    if (t < 1) requestAnimationFrame(frame); else canvas.remove();
  }
  requestAnimationFrame(frame);
}

// ---------- Töne (ohne Audiodateien) ----------

let audioCtx = null;
let soundMem = 'on';
export const soundEnabled = () => { try { return localStorage.getItem('bz.sound') !== 'off'; } catch { return soundMem !== 'off'; } };
export const setSoundEnabled = on => { soundMem = on ? 'on' : 'off'; try { localStorage.setItem('bz.sound', soundMem); } catch { /* Vorschau */ } };

export function sound(kind = 'ok') {
  if (!soundEnabled()) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = {
      ok: [[660, 0], [990, 0.08]],
      tick: [[880, 0]],
      success: [[523, 0], [659, 0.1], [784, 0.2], [1047, 0.32]],
      trophy: [[784, 0], [1175, 0.12], [1568, 0.26]],
    }[kind] || [[660, 0]];
    const now = audioCtx.currentTime;
    for (const [f, at] of notes) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, now + at);
      g.gain.linearRampToValueAtTime(kind === 'tick' ? 0.04 : 0.08, now + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.45);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + at);
      o.stop(now + at + 0.5);
    }
  } catch (e) { /* Ton ist optional */ }
}

// ---------- Kleinteile ----------

export function statusPill(status, STATUS) {
  const s = STATUS[status] || STATUS.bought;
  return `<span class="bz-pill bz-pill-${s.cls}">${s.label}</span>`;
}

export function qualityBar(q, label = '') {
  if (q === null || q === undefined) return '<span class="bz-muted">–</span>';
  const cls = q >= 90 ? 'good' : q >= 70 ? 'mid' : 'bad';
  return `<div class="bz-qbar bz-qbar-${cls}" title="${label}">
    <div class="bz-qbar-track"><div class="bz-qbar-fill" style="--q:${q}%"></div></div>
    <span class="bz-qbar-val">${q} %</span></div>`;
}

// ---------- Eingabefeld mit Vorschlägen ----------
// Vorschläge als antippbare Knöpfe unter dem Feld; eigene Eingabe bleibt möglich.

export function comboField({ label, name, value = '', options = [], placeholder = '', money = false, hint = '' }) {
  const v = value === null || value === undefined ? '' : String(value);
  const opts = [...new Set(options.filter(Boolean).map(String))];
  return `
    <div class="bz-combo">
      <label class="bz-field"><span>${esc(label)}</span>
        <input name="${name}" value="${esc(v)}" placeholder="${esc(placeholder)}" autocomplete="off" ${money ? 'inputmode="decimal"' : ''}>
      </label>
      ${opts.length ? `<div class="bz-chips" role="group" aria-label="Vorschläge: ${esc(label)}">
        ${opts.map(o => `<button type="button" class="bz-chip ${o === v ? 'on' : ''}" data-chip="${esc(o)}">${esc(money ? o + ' €' : o)}</button>`).join('')}
      </div>` : ''}
      ${hint ? `<small class="bz-hint">${esc(hint)}</small>` : ''}
    </div>`;
}

export function wireCombos(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-chip]');
    if (!b || !root.contains(b)) return;
    const box = b.closest('.bz-combo');
    const input = box.querySelector('input');
    const on = !b.classList.contains('on');
    input.value = on ? b.dataset.chip : '';
    box.querySelectorAll('.bz-chip').forEach(x => x.classList.toggle('on', on && x === b));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  root.addEventListener('input', e => {
    const box = e.target.closest?.('.bz-combo');
    if (!box || e.target.tagName !== 'INPUT') return;
    box.querySelectorAll('.bz-chip').forEach(x => x.classList.toggle('on', x.dataset.chip === e.target.value.trim()));
  });
}

// Liste mit Auffälligkeiten (leer = alles in Ordnung).
export function problemsBox(problems, { okText = '' } = {}) {
  if (!problems.length) return okText ? `<div class="bz-ok-line"><i class="fas fa-circle-check"></i> ${esc(okText)}</div>` : '';
  const icon = { bad: 'fa-circle-xmark', warn: 'fa-triangle-exclamation', info: 'fa-circle-info' };
  return `<div class="bz-problems">
    <div class="bz-problems-title"><i class="fas fa-triangle-exclamation"></i> Bitte prüfen</div>
    <ul>${problems.map(p => `<li class="${p.level}"><i class="fas ${icon[p.level]}"></i> ${esc(p.text)}</li>`).join('')}</ul>
  </div>`;
}
