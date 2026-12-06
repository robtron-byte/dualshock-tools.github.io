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

  emit(type, detail = {}) {
    if (type === 'connected') {
      detail.modelLabel = MODEL_LABELS[detail.model] || 'Sonstiges';
      this.connection = detail;
    }
    if (type === 'disconnected') this.connection = null;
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

// Für Tests und Fehlersuche im Browser erreichbar
window.bzBridge = bridge;
