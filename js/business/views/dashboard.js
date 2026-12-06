'use strict';

import * as store from '../store.js';
import * as db from '../db.js';
import { eur, esc, relTime, monthLabel, fmtDate } from '../util.js';
import { TIER_LABEL } from '../ui.js';
import { openWorkshop } from '../workshop.js';
import { openControllerForm } from './controllers.js';
import { downloadBackup } from './settings.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return 'Guten Morgen';
  if (h < 18) return 'Hallo';
  return 'Guten Abend';
}

export function renderDashboard(host, { go }) {
  const month = store.totals('month');
  const all = store.totals('all');
  const ws = store.workshopStats();
  const unlocked = store.unlockedTrophies();
  const recent = store.transactions().slice(0, 5);
  const ready = store.controllers().filter(c => c.status === 'ready').slice(0, 6);
  const inWork = store.controllers().filter(c => c.status === 'bought' || c.status === 'repair').slice(0, 6);
  const chart = store.monthlyProfit(6);
  const maxAbs = Math.max(1, ...chart.map(m => Math.abs(m.profit)));
  const lastBackup = db.get('meta', 'backup')?.at;
  const hasData = store.controllers().length + store.transactions().length > 0;
  const backupOld = hasData && (!lastBackup || Date.now() - new Date(lastBackup).getTime() > 14 * 86400000);

  host.innerHTML = `
    <div class="bz-hero">
      <div class="bz-hero-text">
        <div class="bz-kicker">${greeting()}</div>
        <h1 class="bz-hero-title">Deine Werkstatt</h1>
        <p class="bz-hero-sub">${ws.inRepair ? `${ws.inRepair} Controller warten auf Reparatur.` : 'Alles erledigt – Zeit für den nächsten Controller.'}</p>
      </div>
      <button type="button" class="bz-hero-cta" data-act="workshop">
        <span class="bz-hero-cta-icon"><i class="fas fa-screwdriver-wrench"></i></span>
        <span><strong>Reparatur starten</strong><small>Geführt Schritt für Schritt</small></span>
        <i class="fas fa-chevron-right"></i>
      </button>
    </div>

    ${backupOld ? `
    <button type="button" class="bz-banner" data-act="backup">
      <i class="fas fa-cloud-arrow-down"></i>
      <span><strong>Zeit für eine Sicherung.</strong> Lade eine Sicherungsdatei herunter, damit nichts verloren geht.</span>
      <i class="fas fa-chevron-right"></i>
    </button>` : ''}

    <div class="bz-kpis">
      <div class="bz-kpi ${month.profit >= 0 ? 'pos' : 'neg'}">
        <div class="bz-kpi-label">Gewinn diesen Monat</div>
        <div class="bz-kpi-value">${eur(month.profit)}</div>
        <div class="bz-kpi-foot">Insgesamt ${eur(all.profit)}</div>
      </div>
      <div class="bz-kpi">
        <div class="bz-kpi-label">Auf Lager</div>
        <div class="bz-kpi-value">${ws.inStock}</div>
        <div class="bz-kpi-foot">${ws.ready} bereit zum Verkauf</div>
      </div>
      <div class="bz-kpi">
        <div class="bz-kpi-label">Repariert</div>
        <div class="bz-kpi-value">${ws.repaired}</div>
        <div class="bz-kpi-foot">${ws.sold} verkauft</div>
      </div>
      <div class="bz-kpi">
        <div class="bz-kpi-label">Beste Qualität</div>
        <div class="bz-kpi-value">${ws.bestQuality ? ws.bestQuality + ' %' : '–'}</div>
        <div class="bz-kpi-foot">Serie: ${ws.perfectStreak} perfekte</div>
      </div>
    </div>

    <div class="bz-grid-2">
      <section class="bz-card">
        <header class="bz-card-head"><h2>In Arbeit</h2><button class="bz-link" data-go="controllers">Alle</button></header>
        ${tiles(inWork, 'Keine Controller in Arbeit.')}
      </section>
      <section class="bz-card">
        <header class="bz-card-head"><h2>Bereit zum Verkauf</h2><button class="bz-link" data-go="controllers">Alle</button></header>
        ${tiles(ready, 'Noch nichts fertig.')}
      </section>
    </div>

    <div class="bz-grid-2">
      <section class="bz-card">
        <header class="bz-card-head"><h2>Gewinn pro Monat</h2><button class="bz-link" data-go="money">Details</button></header>
        <div class="bz-chart" role="img" aria-label="Gewinn der letzten 6 Monate">
          ${chart.map(m => `
            <div class="bz-chart-col">
              <div class="bz-chart-val">${m.profit ? eur(m.profit).replace(',00', '') : ''}</div>
              <div class="bz-chart-bar-wrap">
                <div class="bz-chart-bar ${m.profit < 0 ? 'neg' : 'pos'}" style="--h:${Math.round(Math.abs(m.profit) / maxAbs * 100)}%"></div>
              </div>
              <div class="bz-chart-lbl">${monthLabel(m.year, m.month)}</div>
            </div>`).join('')}
        </div>
      </section>
      <section class="bz-card">
        <header class="bz-card-head"><h2>Letzte Buchungen</h2><button class="bz-link" data-go="money">Alle</button></header>
        ${recent.length ? `<ul class="bz-list">${recent.map(t => {
          const sign = store.TX_TYPES[t.type]?.sign ?? -1;
          return `<li class="bz-list-row">
            <span class="bz-dot ${sign > 0 ? 'pos' : 'neg'}"></span>
            <span class="bz-list-main">${esc(t.text || store.TX_TYPES[t.type]?.label)}<small>${relTime(t.date)}</small></span>
            <span class="bz-amount ${sign > 0 ? 'pos' : 'neg'}">${sign > 0 ? '+' : '−'}${eur(t.amount)}</span>
          </li>`;
        }).join('')}</ul>` : '<p class="bz-empty">Noch keine Buchungen.</p>'}
      </section>
    </div>

    <section class="bz-card">
      <header class="bz-card-head"><h2>Trophäen</h2><span class="bz-muted">${Object.keys(unlocked).length} / ${store.TROPHIES.length}</span></header>
      <div class="bz-trophies">
        ${store.TROPHIES.map(t => `
          <div class="bz-trophy ${unlocked[t.id] ? 'on' : ''} bz-tier-${t.tier}" title="${esc(t.desc)}">
            <div class="bz-trophy-icon"><i class="fas ${unlocked[t.id] ? 'fa-trophy' : 'fa-lock'}"></i></div>
            <div class="bz-trophy-name">${esc(t.title)}</div>
            <div class="bz-trophy-tier">${TIER_LABEL[t.tier]}</div>
          </div>`).join('')}
      </div>
    </section>`;

  host.querySelector('[data-act="workshop"]').addEventListener('click', () => openWorkshop());
  host.querySelector('[data-act="backup"]')?.addEventListener('click', () => downloadBackup());
  host.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
  host.querySelectorAll('[data-cid]').forEach(b => b.addEventListener('click', () => openControllerForm(db.get('controllers', b.dataset.cid))));
}

function tiles(items, empty) {
  if (!items.length) return `<p class="bz-empty">${empty}</p>`;
  return `<div class="bz-tiles">${items.map(c => `
    <button type="button" class="bz-tile" data-cid="${c.id}">
      <img class="bz-tile-img" src="${store.controllerIcon(c)}" alt="" loading="lazy" width="52" height="52">
      <span class="bz-tile-nr">#${c.nr}</span>
      <span class="bz-tile-title">${esc(store.controllerName(c))}</span>
      <span class="bz-tile-sub">${[store.serialTail(c) ? 'SN …' + esc(store.serialTail(c)) : '', esc(fmtDate(c.buyDate))].filter(Boolean).join(' · ')}</span>
    </button>`).join('')}</div>`;
}
