'use strict';

const eurFmt = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const dateFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'short' });

export const eur = n => eurFmt.format(Number(n) || 0);

export function parseMoney(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = parseFloat(String(v).replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function moneyInput(n) {
  if (!n) return '';
  return String(n).replace('.', ',');
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  return Number.isNaN(d.getTime()) ? '' : dateFmt.format(d);
}

export function monthLabel(year, month) {
  return monthFmt.format(new Date(year, month, 1));
}

export function relTime(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  const days = Math.round((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return 'heute';
  if (days === 1) return 'gestern';
  if (days < 7) return `vor ${days} Tagen`;
  if (days < 30) { const w = Math.round(days / 7); return w === 1 ? 'vor 1 Woche' : `vor ${w} Wochen`; }
  if (days < 365) { const m = Math.round(days / 30); return m === 1 ? 'vor 1 Monat' : `vor ${m} Monaten`; }
  const y = Math.round(days / 365);
  return y === 1 ? 'vor 1 Jahr' : `vor ${y} Jahren`;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function waLink(phone) {
  let d = String(phone || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '49' + d.slice(1);
  return d ? `https://wa.me/${d}` : '';
}

export function telLink(phone) {
  const d = String(phone || '').replace(/[^\d+]/g, '');
  return d ? `tel:${d}` : '';
}

export function download(filename, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Formular-Absenden ohne echtes submit (in abgeschotteten Rahmen blockiert):
// Klick auf [data-submit] oder Enter in einem Eingabefeld ruft fn auf.
export function onSubmit(form, fn) {
  const run = e => { e?.preventDefault?.(); fn(e); };
  form.addEventListener('submit', e => e.preventDefault());
  form.querySelectorAll('[data-submit]').forEach(b => b.addEventListener('click', run));
  form.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox]):not([type=radio])')) run(e);
  });
}
