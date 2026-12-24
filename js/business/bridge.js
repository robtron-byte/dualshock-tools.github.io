'use strict';

// Verbindung zwischen dem Kalibrier-Tool (core.js) und dem Business-Teil.
// core.js meldet hier Ereignisse (verbunden, kalibriert, gespeichert …),
// der Business-Teil hört zu. So bleibt die Kalibrier-Logik unverändert.

const target = new EventTarget();

const MODEL_LABELS = { DS4: 'DualShock 4', DS5: 'DualSense', DS5_Edge: 'DualSense Edge', VR2: 'PS VR2 Controller' };

export const bridge = {
  connection: null,          // { model, deviceName, serialNumber, boardModel, color, firmware, isClone, infoItems }
  getController: () => null, // vom Tool gesetzt
  lastQuickTest: null,
  battery: null,             // { level, charging, error }

  emit(type, detail = {}) {
    if (type === 'connected') {
      if (!detail.demo) this.stopDemo(); // echter Controller: ab jetzt nichts mehr simulieren
      detail.modelLabel = MODEL_LABELS[detail.model] || 'Sonstiges';
      this.connection = detail;
    }
    if (type === 'disconnected') { this.connection = null; this.battery = null; }
    if (type === 'battery') this.battery = detail;
    if (type === 'quicktest') this.lastQuickTest = detail;
    target.dispatchEvent(new CustomEvent(type, { detail }));
  },

  on(type, fn) {
    const h = e => fn(e.detail);
    target.addEventListener(type, h);
    return () => target.removeEventListener(type, h);
  },

  // Aktuelle Stick-Positionen (-1 … 1) oder null
  getSticks() {
    const c = this.getController();
    return c?.button_states?.sticks ?? null;
  },

  async vibrate(strong = 120, weak = 120, ms = 250) {
    try {
      const inst = this.getController()?.currentController;
      if (!inst?.setVibration) return;
      await inst.setVibration(strong, weak);
      setTimeout(() => inst.setVibration(0, 0).catch(() => {}), ms);
    } catch (e) { /* optional */ }
  },

  async lightbar(r, g, b) {
    try {
      const inst = this.getController()?.currentController;
      if (inst?.setLightbarColor) await inst.setLightbarColor(r, g, b);
    } catch (e) { /* optional */ }
  },
};

// ---------- Demo-Controller ----------
// Zum Ausprobieren ohne echten Controller (z. B. am Handy oder in der Vorschau).
// Liefert simulierte Stick-Werte; Kalibrieren/Speichern werden nur simuliert.

bridge.demo = null;
let realGetController = null;

bridge.stopDemo = function () {
  if (!this.demo) return;
  this.demo = null;
  this.getController = realGetController;
  this.connection = null;
};

bridge.startDemo = function () {
  if (!this.demo) realGetController = this.getController;
  const demo = { repaired: false, phase: 'rest', t0: performance.now() };
  this.demo = demo;
  const stickAt = (side, now) => {
    const t = (now - demo.t0) / 1000;
    const noise = () => (Math.random() - 0.5) * 0.004;
    if (demo.phase !== 'circle') {
      const off = demo.repaired ? [0.004, -0.002] : (side === 'left' ? [0.07, 0.035] : [-0.02, 0.05]);
      return { x: off[0] + noise(), y: off[1] + noise() };
    }
    const a = t * 2.4 + (side === 'right' ? 1.3 : 0);
    const shape = demo.repaired
      ? 1.0 + 0.17 * (Math.abs(Math.cos(2 * a)) - 0.3)
      : 0.72 + 0.2 * Math.abs(Math.sin(2 * a + 0.5));
    return { x: Math.cos(a) * shape, y: Math.sin(a) * shape };
  };
  const fake = {
    get button_states() {
      const now = performance.now();
      return { sticks: { left: stickAt('left', now), right: stickAt('right', now) } };
    },
    currentController: { getNumberOfSticks: () => 2 },
  };
  this.getController = () => fake;
  this.emit('connected', {
    model: 'DS5', deviceName: 'Demo-Controller', serialNumber: 'DEMO-0001',
    boardModel: 'Demo', color: 'Weiß', firmware: '—', isClone: false, demo: true,
  });
};

bridge.demoSimulate = function (type) {
  setTimeout(() => {
    if (!this.demo) return;
    if (type === 'flash') this.emit('flashed', { success: true });
    else this.emit('calibrated', { type, success: true, message: 'Demo' });
  }, 1200);
};

// Für Tests und Fehlersuche im Browser erreichbar
window.bzBridge = bridge;
