'use strict';

// Drehbuch der Animation: ein Eintrag je Schritt, gleiche Reihenfolge wie SCHRITTE in
// js/business/anleitung-daten.js. Zeiten t laufen je Schritt von 0 bis 1.
//
// moves: part = Teil(e), p = Verschiebung im Controller (mm), r = Drehung, tisch = Ablageort auf dem
//        Tisch (Weltkoordinaten), s = Größe (0 = weg), t = [Beginn, Ende]
// tools: Schlüsselpunkte der Werkzeugspitze, rel = Bezugsteil, a = Richtung zum Griff
// mark:  Markierungsringe

import { JOINTS, WIRE_PADS, STICK_X } from './teile.js';

const PI = Math.PI;
const VORN = [-PI / 2, 0, 0], HINTEN = [-PI / 2, PI, 0];
const cam = (x, y, z, d, az = 0, el = 50) => ({ z: [x, y, z], d, az, el });
const pair = f => [f(-1), f(1)];
const add = (a, b) => a.map((v, i) => v + b[i]);

// ---------- Ablageorte ----------
const ABLAGE = {
  l1: [-130, 7, 78], r1: [-104, 7, 78], blende: [-192, 30, -45],
  schraube_griff_l: [-128, 2.2, 104], schraube_griff_r: [-120, 2.2, 104], schraube_l1: [-112, 2.2, 104], schraube_r1: [-104, 2.2, 104], schraube_halter: [-96, 2.2, 104],
  rueckseite: [198, 26, -70], akku: [138, 5, 40], halter: [138, 6, 95], mikro_unten: [96, 3, 78],
  kabel_r2: [-110, 6, 52], kabel_l2: [-125, 6, 52], kappe_l: [70, 9, 62], kappe_r: [95, 9, 62],
};
const weg = (part, t = [.5, 1], r = HINTEN) => ({ part, tisch: ABLAGE[part], r, t });
const zurueck = (part, t = [0, .6]) => ({ part, p: [0, 0, 0], t, lift: 25 });

// ---------- Werkzeug-Bausteine ----------
const L = -STICK_X;
const joint = i => [L + JOINTS[i - 1][0], JOINTS[i - 1][1], -2.2];
const EISEN = [1, 1.15, .7], PUMPE = [-.55, .8, -1];

// Lötstellen nacheinander: erhitzen, dann absaugen
function absaugen(list, a = .12, b = .95) {
  const dt = (b - a) / list.length, eisen = [], pumpe = [], klick = [], moves = [];
  list.forEach((n, i) => {
    const t = a + i * dt, p = joint(n);
    eisen.push({ t, p }, { t: t + dt * .42, p }, { t: t + dt * .52, p: add(p, [-16, -3, -18]) }, { t: t + dt * .85, p: add(p, [-16, -3, -18]) });
    pumpe.push({ t, p: add(p, [15, 3, -22]) }, { t: t + dt * .45, p: add(p, [15, 3, -22]) }, { t: t + dt * .56, p: add(p, [0, 0, -.6]) }, { t: t + dt * .82, p: add(p, [0, 0, -.6]) });
    klick.push(t + dt * .62);
    moves.push({ part: `lot${n}`, s: 0, t: [t + dt * .6, t + dt * .7] });
  });
  return { moves, tools: [{ tool: 'loetkolben', rel: 'platine', a: EISEN, keys: eisen }, { tool: 'pumpe', rel: 'platine', a: PUMPE, keys: pumpe, klick }] };
}
// Lötstellen nacheinander löten
function loeten(list, a = .1, b = .95) {
  const dt = (b - a) / list.length, eisen = [], lot = [], moves = [];
  list.forEach((n, i) => {
    const t = a + i * dt, p = joint(n);
    eisen.push({ t, p }, { t: t + dt * .7, p });
    lot.push({ t, p: add(p, [9, 3, -9]) }, { t: t + dt * .25, p: add(p, [.8, 0, 0]) }, { t: t + dt * .55, p: add(p, [.8, 0, 0]) }, { t: t + dt * .7, p: add(p, [9, 3, -9]) });
    moves.push({ part: `neulot${n}`, s: 1, t: [t + dt * .3, t + dt * .6] });
  });
  return { moves, tools: [{ tool: 'loetkolben', rel: 'platine', a: EISEN, keys: eisen }, { tool: 'lot', rel: 'platine', a: [-1, .8, .3], keys: lot }] };
}
// Schraube herausdrehen oder eindrehen
const KOPF = { schraube_griff_l: [-68, -45, -29], schraube_griff_r: [68, -45, -29], schraube_l1: [-43, 40.5, -10.6], schraube_r1: [43, 40.5, -10.6], schraube_halter: [-14.6, 7.8, -6.8] };
function raus(part, [a, b]) {
  const h = KOPF[part], m = a + (b - a) * .55, o = add(h, [0, 0, -14]);
  return {
    moves: [{ part, p: [0, 0, -14], r: [0, 0, 9], t: [a, m] }, weg(part, [m, b])],
    tools: [{ tool: 'schraubendreher', a: [0, 1, 0], turns: 5, keys: [{ t: a, p: h }, { t: m, p: o }] }],
  };
}
function rein(part, [a, b]) {
  const h = KOPF[part], m = a + (b - a) * .4, o = add(h, [0, 0, -14]);
  return {
    moves: [{ part, p: [0, 0, -14], t: [a, m], lift: 20 }, { part, p: [0, 0, 0], t: [m, b] }],
    tools: [{ tool: 'schraubendreher', a: [0, 1, 0], turns: 5, keys: [{ t: m, p: o }, { t: b, p: h }] }],
  };
}
const mische = (...l) => ({ moves: l.flatMap(x => x.moves || []), tools: l.flatMap(x => x.tools || []) });
const stecker = (p, up = 16, a = [.4, 1, .5], t = [.25, .5, .75]) => ({ tool: 'pinzette', a, keys: [{ t: t[0], p }, { t: t[1], p }, { t: t[2], p: add(p, [0, 0, -up]) }] });

// ---------- Arbeitsplatz ----------
const PLATINE = [0, 48, 0];            // Platine in der Haltevorrichtung
const halter2 = [{ tool: 'klemme1', fix: true, a: [0, 1, 0], keys: [{ t: 0, p: [-34, PLATINE[1], -28], rel: 'welt' }, { t: 1, p: [-34, PLATINE[1], -28], rel: 'welt' }] },
  { tool: 'klemme2', fix: true, a: [0, 1, 0], keys: [{ t: 0, p: [34, PLATINE[1], -28], rel: 'welt' }, { t: 1, p: [34, PLATINE[1], -28], rel: 'welt' }] }];
const drehe = (r, t = [0, .3]) => ({ part: 'platine', tisch: PLATINE, r, t, lift: 45 });
const UNTEN = cam(23, 48, 13, 150, 12, 48);   // Blick auf die Lötseite des linken Sticks
const OBEN = cam(-25, 52, 13, 125, 28, 38);   // Blick auf die Oberseite des linken Sticks
const ALT = ['poti_unten', 'poti_seite', 'schleifer_unten', 'schleifer_seite', 'rahmen_deckel', 'rahmen_y1', 'rahmen_y2', 'rahmen_fuss1', 'rahmen_fuss2', 'rahmen_fuss3', 'rahmen_fuss4',
  'innenteil', 'sockel', 'taster', 'taster_hebel', 'taster_pin1', 'taster_pin2', 'taster_pin3', 'taster_pin4'];
const FRONT = ['front', 'kabel_touchpad', 'mikro_oben'];
const markJ = (list, t) => list.map(i => ({ p: joint(i), rel: 'platine', r: JOINTS[i - 1][2] === 'a' ? 2.3 : 1.7, t }));
const alle = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const teil = (part, x, z, t, y = 4, r = VORN) => ({ part, tisch: [x, y, z], r, t });

const kippeL = -.16;
const blendeKeys = s => [{ t: .15, p: [s * 60, -53, -14] }, { t: .5, p: [s * 60, -52, -9] }, { t: .9, p: [s * 60, -52, -7] }];

export const ABLAUF = [
  // --- A Vorbereitung
  { dur: 5, cam: cam(0, 25, 0, 370, 0, 52), mark: [{ p: [0, -8.4, 14], r: 0, t: [0, 0] }, { p: [0, 50, 1], r: 8, t: [.1, .9] }] },
  // --- B Gehäuse öffnen
  { dur: 6, cam: cam(48, 25, 38, 190, 25, 42), mark: [{ p: [60, -53, -16], r: 7, t: [0, .35] }], tools: [{ tool: 'plektrum', a: [.5, .55, 1], keys: blendeKeys(1) }, { tool: 'plektrum2', a: [.2, .7, .9], keys: [{ t: .55, p: [56, -40, -2] }, { t: .95, p: [41, -17, 4] }] }],
    moves: [{ part: 'blende', p: [0, .5, .8], r: [0, -.012, 0], t: [.45, .9] }] },
  { dur: 6, cam: cam(-48, 25, 38, 190, -25, 42), mark: [{ p: [-60, -53, -16], r: 7, t: [0, .35] }], tools: [{ tool: 'plektrum', a: [-.5, .55, 1], keys: blendeKeys(-1) }, { tool: 'plektrum2', a: [-.2, .7, .9], keys: [{ t: .55, p: [-56, -40, -2] }, { t: .95, p: [-41, -17, 4] }] }],
    moves: [{ part: 'blende', p: [0, .5, 1.6], r: [-.02, 0, 0], t: [.45, .9] }] },
  { dur: 6, cam: cam(-20, 30, 10, 400, 0, 45), moves: [{ part: 'blende', p: [0, 2, 34], r: [-.35, 0, 0], t: [.05, .5] }, weg('blende', [.55, 1], VORN)] },
  { dur: 6, cam: cam(-48, 40, -30, 190, -35, 48), mark: [{ p: [-48, 51, -5], r: 7, t: [0, .35] }], tools: [{ tool: 'spatel', a: [-.35, .5, -1], keys: [{ t: .15, p: [-48, 51, -5.4] }, { t: .55, p: [-48, 49, -4.2], a: [-.35, .15, -1] }] }],
    moves: [{ part: 'l1', p: [0, 12, 7], t: [.38, .6] }, weg('l1', [.65, 1], VORN)] },
  { dur: 6, cam: cam(48, 40, -30, 190, 35, 48), mark: [{ p: [48, 51, -5], r: 7, t: [0, .35] }], tools: [{ tool: 'spatel', a: [.35, .5, -1], keys: [{ t: .15, p: [48, 51, -5.4] }, { t: .55, p: [48, 49, -4.2], a: [.35, .15, -1] }] }],
    moves: [{ part: 'r1', p: [0, 12, 7], t: [.38, .6] }, weg('r1', [.65, 1], VORN)] },
  { dur: 9, lage: 'hinten', lageT: [0, .2], cam: cam(0, 30, 25, 330, 0, 50), mark: pair(s => ({ p: [s * 68, -45, -31], r: 6, t: [.2, .4] })), ...mische(raus('schraube_griff_r', [.3, .62]), raus('schraube_griff_l', [.66, 1])) },
  { dur: 8, cam: cam(0, 30, -25, 300, 0, 58), mark: pair(s => ({ p: [s * 43, 40.5, -12], r: 5, t: [0, .2] })), ...mische(raus('schraube_r1', [.12, .52]), raus('schraube_l1', [.56, .98])) },
  { dur: 6, cam: cam(0, 28, 18, 150, 0, 26), mark: pair(s => ({ p: [s * 11, -16.6, -7.2], r: 3.4, t: [0, .3] })), tools: [{ tool: 'spatel', a: [.15, .55, 1], keys: [{ t: .2, p: [11, -16.4, -7.2] }, { t: .42, p: [11, -15, -7.6], a: [.15, .3, 1] }, { t: .55, p: [-11, -19, -7.2], a: [-.15, .55, 1] }, { t: .62, p: [-11, -16.4, -7.2], a: [-.15, .55, 1] }, { t: .85, p: [-11, -15, -7.6], a: [-.15, .3, 1] }] }],
    moves: [{ part: 'rueckseite', p: [0, 0, -.7], r: [kippeL * .06, 0, 0], t: [.3, .85] }] },
  { dur: 8, cam: cam(0, 28, 5, 330, 0, 45), tools: [{ tool: 'spatel', a: [1, .5, .5], keys: [{ t: .08, p: [-79, -38, -25.5] }, { t: .25, p: [-79, -10, -15] }, { t: .45, p: [-69, 28, 2] }] }, { tool: 'spatel2', a: [-1, .5, .5], keys: [{ t: .55, p: [79, -38, -25.5] }, { t: .72, p: [79, -10, -15] }, { t: .92, p: [69, 28, 2] }] }],
    moves: [{ part: 'rueckseite', p: [0, 0, -1.6], r: [0, .02, 0], t: [.1, .45] }, { part: 'rueckseite', p: [0, 0, -2.6], t: [.55, .92] }] },
  { dur: 6, cam: cam(35, 28, 5, 420, 0, 50), moves: [{ part: 'rueckseite', p: [0, 0, -45], t: [.05, .45] }, weg('rueckseite', [.5, 1])] },
  // --- C Innenleben ausbauen
  { dur: 6, cam: cam(38, 32, -20, 130, 25, 45), mark: [{ p: [-34.3, 31.8, -6], r: 6, t: [0, .35] }], tools: [stecker([-34.3, 31.8, -6], 9, [.9, 1, -.2])],
    moves: [{ part: 'akku_stecker', p: [0, 0, -7], t: [.5, .75] }] },
  { dur: 5, cam: cam(45, 25, 10, 330, 0, 50), moves: [{ part: ['akku', 'akku_stecker'], p: [0, 0, -40], t: [.05, .45] }, { part: 'akku_stecker', tisch: [173, 3, 34], r: HINTEN, t: [.5, 1] }, weg('akku', [.5, 1])] },
  { dur: 6, cam: cam(10, 32, 8, 130, 12, 45), mark: [{ p: [-10.5, -5, -5], r: 4.5, t: [0, .35] }], tools: [stecker([-10.5, -5, -4], 14)], moves: [{ part: 'mikro_unten', p: [0, 0, -14], t: [.5, .75] }, weg('mikro_unten', [.78, 1])] },
  { dur: 5, cam: cam(10, 30, -8, 190, 10, 52), mark: [{ p: [-14.6, 7.8, -8], r: 4.5, t: [0, .25] }], ...raus('schraube_halter', [.2, 1]) },
  { dur: 5, cam: cam(45, 25, 10, 330, 0, 50), moves: [{ part: 'halter', p: [0, 0, -35], t: [.05, .45] }, weg('halter', [.5, 1])] },
  { dur: 7, cam: cam(-42, 32, -22, 140, -15, 48), mark: [{ p: [34.5, 19.8, -4], r: 5.5, t: [0, .25] }, { p: [41.8, 29, -15], r: 5.5, t: [.45, .62] }], tools: [stecker([34.5, 19.8, -3.6], 8, [.5, 1, -.7], [.15, .28, .4]), { tool: 'pinzette2', a: [.5, 1, -.7], keys: [{ t: .55, p: [41.8, 29, -16] }, { t: .64, p: [41.8, 29, -16] }, { t: .78, p: [41.8, 29, -34] }] }],
    moves: [{ part: 'kabel_r2', p: [1, 0, -3], r: [0, .28, 0], t: [.28, .42] }, { part: 'kabel_r2', p: [1, 0, -20], r: [0, .28, 0], t: [.64, .78] }, weg('kabel_r2', [.8, 1])] },
  { dur: 7, cam: cam(42, 32, -22, 140, 15, 48), mark: [{ p: [-36, 19.8, -4], r: 5.5, t: [0, .25] }, { p: [-41.8, 29, -15], r: 5.5, t: [.45, .62] }], tools: [stecker([-36, 19.8, -3.6], 8, [-.5, 1, -.7], [.15, .28, .4]), { tool: 'pinzette2', a: [-.5, 1, -.7], keys: [{ t: .55, p: [-41.8, 29, -16] }, { t: .64, p: [-41.8, 29, -16] }, { t: .78, p: [-41.8, 29, -34] }] }],
    moves: [{ part: 'kabel_l2', p: [-1, 0, -3], r: [0, -.28, 0], t: [.28, .42] }, { part: 'kabel_l2', p: [-1, 0, -20], r: [0, -.28, 0], t: [.64, .78] }, weg('kabel_l2', [.8, 1])] },
  { dur: 5, cam: cam(-10, 30, 8, 130, -12, 45), mark: [{ p: [8, -5, -5], r: 4.5, t: [0, .35] }], tools: [stecker([8, -5, -4], 5)], moves: [{ part: 'mikro_oben', p: [0, -1.5, -5], r: [-.25, 0, 0], t: [.5, .75] }] },
  { dur: 5, cam: cam(14, 30, -35, 130, 12, 50), mark: [{ p: [-14.5, 41, -4], r: 6, t: [0, .35] }], tools: [stecker([-14.5, 41.5, -4], 2, [.2, 1, -.6])], moves: [{ part: 'kabel_touchpad', p: [0, 5, -1.5], r: [-.12, 0, 0], t: [.5, .75] }] },
  { dur: 7, cam: cam(0, 32, 8, 310, 0, 48), mark: pair(s => ({ p: [s * 41, 8, -7], r: 6, t: [0, .35] })), moves: [{ part: 'platine', p: [0, -4, -30], t: [.35, .75] }, { part: 'platine', p: [0, -26, -30], t: [.75, 1] }] },
  // --- D Löten: altes Modul heraus
  { dur: 10, cam: cam(0, 48, 32, 200, 0, 48), lose: 1, loseT: [.78, 1], mark: [...pair(s => ({ p: [...WIRE_PADS[s].rot, -2], rel: 'platine', r: 3, t: [0, .15] })), ...pair(s => ({ p: [...WIRE_PADS[s].schwarz, -2], rel: 'platine', r: 3, t: [0, .15] }))],
    tools: [{ tool: 'loetkolben', rel: 'platine', a: [.3, 1.1, .8], keys: [[1, 'rot', .15], [1, 'schwarz', .32], [-1, 'schwarz', .5], [-1, 'rot', .67]].flatMap(([s, k, t]) => [{ t, p: [...WIRE_PADS[s][k], -2.2] }, { t: t + .11, p: [...WIRE_PADS[s][k], -2.2] }]) }],
    moves: [['motorlot_rot_r', .15], ['motorlot_schwarz_r', .32], ['motorlot_schwarz_l', .5], ['motorlot_rot_l', .67]].map(([part, t]) => ({ part, s: 0, t: [t + .05, t + .12] })) },
  { dur: 5, cam: cam(0, 42, 0, 260, 0, 50), moves: [{ part: FRONT, p: [0, 185, 0], t: [.05, .7] }, { part: 'platine', tisch: PLATINE, r: HINTEN, t: [.2, .9] }] },
  { dur: 6, cam: cam(0, 48, 20, 210, 0, 42), moves: [drehe(VORN), { part: 'kappe_l', p: [0, 0, 32], t: [.4, .62] }, weg('kappe_l', [.65, .82], VORN), { part: 'kappe_r', p: [0, 0, 32], t: [.52, .74] }, weg('kappe_r', [.8, 1], VORN)] },
  { dur: 10, cam: UNTEN, moves: [drehe(HINTEN, [0, .15])], mark: [...markJ([1, 2, 3, 4], [.2, .42]), ...markJ([5, 6, 7, 8, 9, 10], [.45, .68]), ...markJ([11, 12, 13, 14], [.72, .95])] },
  { dur: 9, cam: OBEN, tools: [{ tool: 'pinzette', rel: 'platine', a: [-.1, 1, .7], keys: [{ t: .2, p: [L, -6.9, 10.8] }, { t: .26, p: [L, -6.9, 9.6] }, { t: .4, p: [L, -11, 9], a: [0, .55, 1] }] }, { tool: 'pinzette2', rel: 'platine', a: [-.7, 1, .1], keys: [{ t: .48, p: [L - 6.9, 0, 10.8] }, { t: .53, p: [L - 6.9, 0, 9.6] }, { t: .66, p: [L - 11, 0, 9], a: [-1, .55, 0] }] }],
    moves: [drehe(VORN, [0, .18]), { part: ['poti_unten', 'schleifer_unten'], p: [0, -.6, 0], r: [.5, 0, 0], t: [.26, .4] }, { part: ['poti_seite', 'schleifer_seite'], p: [-.6, 0, 0], r: [0, -.5, 0], t: [.53, .66] },
      { part: 'schleifer_unten', p: [0, -4, 14], t: [.7, .8] }, teil('schleifer_unten', -8, 72, [.8, .9]), { part: 'schleifer_seite', p: [-4, 0, 14], t: [.78, .88] }, teil('schleifer_seite', 2, 72, [.88, 1])] },
  { dur: 7, cam: UNTEN, moves: [drehe(HINTEN, [0, .25])], mark: markJ([5, 6, 7], [.35, .95]), tools: [...halter2, { tool: 'flussmittel', rel: 'platine', a: [.7, 1.1, .5], keys: [[5, .42], [6, .6], [7, .78]].flatMap(([n, t]) => [{ t, p: joint(n) }, { t: t + .1, p: joint(n) }]) }] },
  { dur: 14, cam: UNTEN, ...(() => { const a = absaugen([5, 6, 7, 8, 9, 10], .04, .98); return { moves: a.moves, tools: [...a.tools, ...halter2] }; })() },
  { dur: 7, cam: OBEN, tools: [{ tool: 'zange', rel: 'platine', a: [0, .6, 1], keys: [{ t: .3, p: [L, -12, 7] }, { t: .4, p: [L, -12, 7] }, { t: .55, p: [L, -14, 27] }] }],
    moves: [drehe(VORN, [0, .22]), { part: 'poti_unten', p: [0, -2, 20], r: [.5, 0, 0], t: [.4, .55] }, teil('poti_unten', 14, 72, [.55, .72]), { part: 'poti_seite', p: [-2, 0, 20], r: [0, -.5, 0], t: [.68, .82] }, teil('poti_seite', 28, 72, [.82, 1])] },
  { dur: 9, cam: OBEN, mark: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ p: [L + x * 6, y * 6, 11.2], rel: 'platine', r: 2, t: [0, .15] })),
    tools: [{ tool: 'seitenschneider', rel: 'platine', a: [.5, 1, -.7], keys: [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([x, y], i) => [{ t: .1 + i * .11, p: [L + x * 6, y * 6, 11] }, { t: .17 + i * .11, p: [L + x * 6, y * 6, 10.4] }]) }, { tool: 'zange', rel: 'platine', a: [0, 1, .8], keys: [{ t: .6, p: [L, -6.5, 9.6] }, { t: .74, p: [L, -13, 6], a: [0, .3, 1] }] }],
    moves: [{ part: 'rahmen_deckel', p: [0, 0, 16], t: [.76, .86] }, teil('rahmen_deckel', 42, 72, [.86, 1], 2), { part: 'rahmen_y1', p: [0, -.4, 0], r: [1.25, 0, 0], t: [.6, .74] }, { part: 'rahmen_y2', p: [0, .4, 0], r: [-1.25, 0, 0], t: [.66, .8] }] },
  { dur: 9, cam: OBEN, tools: [{ tool: 'pinzette', rel: 'platine', a: [.1, 1, .6], keys: [{ t: .08, p: [L, 0, 18] }, { t: .16, p: [L, 0, 18] }, { t: .34, p: [L, 0, 42] }] }, { tool: 'seitenschneider', rel: 'platine', a: [-.4, 1, .6], keys: [{ t: .66, p: [L - 6.4, 0, 11] }, { t: .74, p: [L - 6.4, 0, 9] }, { t: .82, p: [L + 6.4, 0, 11] }, { t: .92, p: [L + 6.4, 0, 9] }] }],
    moves: [{ part: 'innenteil', p: [0, 0, 24], t: [.16, .34] }, teil('innenteil', 58, 78, [.34, .5], 6), { part: 'taster_hebel', p: [0, 2, 18], t: [.38, .5] }, teil('taster_hebel', 70, 78, [.5, .62]),
      teil('rahmen_y1', 40, 86, [.46, .6], 2, [0, 0, 0]), teil('rahmen_y2', 52, 90, [.5, .64], 2, [0, 0, 0]),
      ...[[1, -1, .7], [2, 1, .7], [3, -1, .88], [4, 1, .88]].map(([n, s, t]) => ({ part: `rahmen_fuss${n}`, p: [0, s * .8, 0], r: [-s * .1, 0, 0], t: [t, t + .06] }))] },
  { dur: 12, cam: cam(23, 48, 13, 165, 12, 30), ...(() => {
    const order = [[1, 2], [2, 4], [4, 3], [3, 1]], tools = [...halter2], moves = [drehe(HINTEN, [0, .12])];
    const eisen = [], zange = [];
    order.forEach(([j, f], i) => {
      const t = .15 + i * .21, p = joint(j), q = [p[0], p[1], 5];
      eisen.push({ t, p }, { t: t + .1, p }); zange.push({ t, p: q }, { t: t + .1, p: q }, { t: t + .16, p: add(q, [0, 0, 16]) });
      moves.push({ part: `lot${j}`, s: 0, t: [t + .08, t + .12] }, { part: `rahmen_fuss${f}`, p: [0, 0, 16], t: [t + .1, t + .16] }, teil(`rahmen_fuss${f}`, 84 + i * 6, 84, [t + .16, Math.min(1, t + .22)], 3));
    });
    tools.push({ tool: 'loetkolben', rel: 'platine', a: EISEN, keys: eisen }, { tool: 'zange', rel: 'platine', a: [.9, -.35, .8], keys: zange });
    return { moves, tools };
  })() },
  { dur: 9, cam: OBEN, tools: [{ tool: 'spatel', rel: 'platine', a: [-1, .45, .5], keys: [{ t: .22, p: [L - 9, 0, .6] }, { t: .32, p: [L - 5, 0, .5] }, { t: .46, p: [L - 4, 0, 3], a: [-1, .2, .5] }] }, { tool: 'seitenschneider', rel: 'platine', a: [.5, .7, -.9], keys: [{ t: .64, p: [L - 3.4, 11.5, 1] }, { t: .7, p: [L - 3.4, 11, .6] }, { t: .77, p: [L + 3.4, 11.5, 1] }, { t: .83, p: [L + 3.4, 11, .6] }] }],
    moves: [drehe(VORN, [0, .18]), { part: 'sockel', p: [0, -2, 7], r: [.35, 0, 0], t: [.32, .48] }, teil('sockel', 100, 72, [.48, .62]), { part: 'taster', p: [0, 0, 14], t: [.84, .9] }, teil('taster', 112, 72, [.9, 1])] },
  { dur: 10, cam: cam(23, 48, 6, 150, 12, 34), ...(() => {
    const eisen = [], pinz = [], moves = [drehe(HINTEN, [0, .12])];
    [1, 2, 4, 3].forEach((n, i) => {
      const t = .15 + i * .21, p = joint(10 + n), q = [p[0], p[1], 1];
      eisen.push({ t, p }, { t: t + .1, p }); pinz.push({ t, p: q }, { t: t + .1, p: q }, { t: t + .16, p: add(q, [0, 0, 14]) });
      moves.push({ part: `lot${10 + n}`, s: 0, t: [t + .07, t + .11] }, { part: `taster_pin${n}`, p: [0, 0, 14], t: [t + .1, t + .16] }, teil(`taster_pin${n}`, 84 + i * 4, 94, [t + .16, Math.min(1, t + .22)], 2));
    });
    return { moves, tools: [...halter2, { tool: 'loetkolben', rel: 'platine', a: EISEN, keys: eisen }, { tool: 'pinzette', rel: 'platine', a: [.9, -.35, .8], keys: pinz }] };
  })() },
  { dur: 9, cam: cam(23, 48, 13, 170, 12, 25), mark: markJ(alle, [0, .2]), ...(() => {
    const e = [], p = [], klick = [];
    [1, 11, 9, 6].forEach((n, i) => { const t = .22 + i * .19, j = joint(n); e.push({ t, p: add(j, [0, 0, .8]) }, { t: t + .14, p: add(j, [0, 0, .8]) }); p.push({ t, p: [j[0], j[1], .4] }, { t: t + .14, p: [j[0], j[1], .4] }); klick.push(t + .05); });
    return { tools: [...halter2, { tool: 'loetkolben', rel: 'platine', a: EISEN, keys: e }, { tool: 'pumpe', rel: 'platine', a: [.5, -.4, .9], keys: p, klick }] };
  })() },
  { dur: 6, cam: OBEN, moves: [drehe(VORN, [0, .22])], tools: [{ tool: 'wattestab', rel: 'platine', a: [.5, 1, .6], keys: [[-7, -8], [6, -6], [-6, -3], [7, 1], [-7, 4], [6, 8], [-5, 11]].map(([x, y], i) => ({ t: .3 + i * .1, p: [L + x, y, .5] })) }] },
  // --- E Neues Modul einlöten
  { dur: 6, cam: OBEN, moves: [{ part: ALT, s: 0, t: [0, .05] }, { part: 'neuer_stick', p: [0, 0, 34], t: [0, .02] }, { part: 'neuer_stick', p: [0, 0, 34], s: 1, t: [.03, .15] }, { part: 'neuer_stick', p: [0, 0, 0], t: [.3, .8] }] },
  { dur: 9, cam: UNTEN, ...(() => { const l = loeten([1], .45, .9); return { moves: [drehe(HINTEN, [0, .2]), ...l.moves], tools: [...halter2, { tool: 'flussmittel', rel: 'platine', a: [.7, 1.1, .5], keys: [{ t: .26, p: joint(1) }, { t: .38, p: joint(1) }] }, ...l.tools], mark: markJ([1], [.2, .4]) }; })() },
  { dur: 18, cam: UNTEN, ...(() => { const l = loeten([4, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 14, 13], .02, .98); return { moves: l.moves, tools: [...halter2, ...l.tools] }; })() },
  { dur: 7, cam: UNTEN, tools: [...halter2, { tool: 'wattestab', rel: 'platine', a: [.5, 1, .6], keys: [[-7, 6], [6, 6], [-7, 0], [-4, -8], [5, -8], [3, 10]].map(([x, y], i) => ({ t: .05 + i * .1, p: [L + x, y, -3] })) }], mark: markJ(alle, [.7, 1]) },
  // --- F Zusammenbauen
  { dur: 6, cam: cam(0, 48, 20, 210, 0, 42), moves: [drehe(VORN, [0, .25]), { part: 'kappe_l', p: [0, 0, 0], t: [.3, .62], lift: 45 }, { part: 'kappe_r', p: [0, 0, 0], t: [.6, .95], lift: 45 }] },
  { dur: 12, cam: cam(0, 48, 32, 200, 0, 48), lose: 0, loseT: [.28, .4], moves: [{ part: FRONT, p: [0, 0, 0], t: [.02, .28] }, { part: 'platine', p: [0, -26, -30], t: [0, .28], lift: 45 }, { part: 'mikro_oben', p: [0, -1.5, -5], r: [-.25, 0, 0], t: [.28, .29] }, { part: 'kabel_touchpad', p: [0, 5, -1.5], r: [-.12, 0, 0], t: [.28, .29] },
    ...[['motorlot_rot_r', .42], ['motorlot_schwarz_r', .55], ['motorlot_schwarz_l', .68], ['motorlot_rot_l', .82]].map(([part, t]) => ({ part, s: 1, t: [t + .02, t + .08] }))],
    mark: pair(s => ({ p: [...WIRE_PADS[s].rot, -2], rel: 'platine', r: 3, t: [.28, .42] })), tools: [{ tool: 'loetkolben', rel: 'platine', a: [.3, 1.1, .8], keys: [[1, 'rot', .42], [1, 'schwarz', .55], [-1, 'schwarz', .68], [-1, 'rot', .82]].flatMap(([s, k, t]) => [{ t, p: [...WIRE_PADS[s][k], -2.2] }, { t: t + .09, p: [...WIRE_PADS[s][k], -2.2] }]) }] },
  { dur: 6, cam: cam(0, 32, 8, 310, 0, 48), moves: [{ part: 'platine', p: [0, 0, -30], t: [.05, .4] }, { part: 'platine', p: [0, 0, 0], t: [.45, .85] }], mark: pair(s => ({ p: [s * 41, 8, -7], r: 6, t: [.8, 1] })) },
  { dur: 7, cam: cam(4, 30, -12, 200, 5, 50), mark: [{ p: [-14.5, 41, -4], r: 6, t: [0, .25] }, { p: [8, -5, -5], r: 4.5, t: [.5, .7] }], tools: [{ tool: 'pinzette', a: [.2, 1, -.6], keys: [{ t: .12, p: [-14.5, 46, -6] }, { t: .4, p: [-14.5, 41.5, -4] }] }, { tool: 'pinzette2', a: [.5, 1, -.6], keys: [{ t: .58, p: [8, -5, -9] }, { t: .85, p: [8, -5, -4] }] }],
    moves: [{ part: 'kabel_touchpad', p: [0, 0, 0], t: [.15, .4] }, { part: 'mikro_oben', p: [0, 0, 0], t: [.6, .85] }] },
  { dur: 8, cam: cam(0, 32, -20, 230, 0, 52), mark: pair(s => ({ p: [s * 38, 24, -10], r: 9, t: [0, .2] })), moves: [{ part: 'kabel_l2', p: [-1, 0, -14], t: [.05, .28], lift: 30 }, { part: 'kabel_l2', p: [0, 0, 0], t: [.3, .48] }, { part: 'kabel_r2', p: [1, 0, -14], t: [.5, .72], lift: 30 }, { part: 'kabel_r2', p: [0, 0, 0], t: [.75, .95] }] },
  { dur: 8, cam: cam(35, 25, 10, 300, 0, 50), ...mische({ moves: [{ part: 'halter', p: [0, 0, -30], t: [0, .25], lift: 25 }, { part: 'halter', p: [0, 0, 0], t: [.27, .45] }] }, rein('schraube_halter', [.5, 1])) },
  { dur: 5, cam: cam(10, 32, 8, 150, 12, 45), moves: [{ part: 'mikro_unten', p: [0, 0, -14], t: [0, .4], lift: 25 }, { part: 'mikro_unten', p: [0, 0, 0], t: [.5, .85] }], tools: [{ tool: 'pinzette', a: [.4, 1, .5], keys: [{ t: .45, p: [-10.5, -5, -18] }, { t: .5, p: [-10.5, -5, -18] }, { t: .85, p: [-10.5, -5, -4] }] }] },
  { dur: 7, cam: cam(35, 28, 0, 280, 5, 50), mark: [{ p: [-34.3, 31.8, -6], r: 6, t: [.5, .75] }], moves: [{ part: 'akku', p: [0, 0, -30], t: [0, .3], lift: 20 }, { part: 'akku_stecker', p: [-8, 0, -18], t: [0, .3] }, { part: 'akku', p: [0, 0, 0], t: [.32, .55] }, { part: 'akku_stecker', p: [0, 0, -9], t: [.32, .6] }, { part: 'akku_stecker', p: [0, 0, 0], t: [.75, .95] }] },
  { dur: 6, cam: cam(35, 28, 5, 400, 0, 48), moves: [{ part: 'rueckseite', p: [0, 0, -40], t: [0, .45], lift: 20 }, { part: 'rueckseite', p: [0, 0, 0], t: [.5, .95] }] },
  { dur: 12, cam: cam(0, 30, 10, 340, 0, 55), ...mische(rein('schraube_griff_l', [0, .25]), rein('schraube_griff_r', [.25, .5]), rein('schraube_l1', [.5, .75]), rein('schraube_r1', [.75, 1])) },
  { dur: 7, lage: 'vorn', lageT: [0, .3], cam: cam(0, 35, -10, 330, 0, 50), moves: [{ part: 'l1', p: [0, 14, 7], t: [.3, .5], lift: 25 }, { part: 'l1', p: [0, 0, 0], t: [.5, .62] }, { part: 'r1', p: [0, 14, 7], t: [.62, .82], lift: 25 }, { part: 'r1', p: [0, 0, 0], t: [.82, .95] }] },
  { dur: 7, cam: cam(-10, 28, 5, 370, 0, 50), moves: [{ part: 'blende', p: [0, 2, 34], t: [0, .45], lift: 20 }, { part: 'blende', p: [0, 0, 0], t: [.5, .75] }], mark: [[-60, -53, -16], [60, -53, -16], [-33, -14, 9], [33, -14, 9], [-29, 25, 15], [29, 25, 15]].map(p => ({ p, r: 6, t: [.75, 1] })) },
  { dur: 5, cam: cam(0, 30, 0, 350, 0, 50), mark: pair(s => ({ p: [s * 25, 0, 24], r: 11, t: [0, 1] })) },
];
