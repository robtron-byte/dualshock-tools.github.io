'use strict';

// Werkzeuge für die Animation. Die Spitze liegt im Nullpunkt, der Griff zeigt nach +y.
import * as THREE from 'three/webgpu';
import { mesh, boxG, cylG } from './teile.js';

const cyl = (r1, r2, h, y, seg = 24) => new THREE.CylinderGeometry(r2, r1, h, seg).translate(0, y + h / 2, 0);

export function makeTools(M) {
  const T = {};
  const tool = (name, ...m) => { const g = new THREE.Group(); g.name = name; g.add(...m.flat()); g.visible = false; T[name] = g; };

  const pick = new THREE.Shape([[0, 0], [3, 2.2], [11, 19], [10, 23], [6, 25], [-6, 25], [-10, 23], [-11, 19], [-3, 2.2]].map(p => new THREE.Vector2(...p)));
  tool('plektrum', mesh(new THREE.ExtrudeGeometry(pick, { depth: .7, bevelEnabled: true, bevelSize: .3, bevelThickness: .15, bevelSegments: 2 }).translate(0, 0, -.35), M.plektrum));

  const sp = new THREE.Shape([[-1.5, 0], [1.5, 0], [3.4, 12], [3.4, 96], [2, 104], [-2, 104], [-3.4, 96], [-3.4, 12]].map(p => new THREE.Vector2(...p)));
  tool('spatel', mesh(new THREE.ExtrudeGeometry(sp, { depth: 2.6, bevelEnabled: true, bevelSize: .4, bevelThickness: .4, bevelSegments: 2 }).translate(0, 0, -1.3), M.griff));

  tool('schraubendreher', mesh(cyl(.5, 1.5, 3, 0), M.stahl), mesh(cyl(1.5, 1.5, 42, 3), M.metall), mesh(cyl(4.5, 5.5, 8, 44), M.griff_blau), mesh(cyl(5.5, 6.5, 48, 52, 8), M.griff), mesh(cyl(5, 5, 4, 101), M.griff_blau));

  const arm = s => {
    const c = new THREE.CatmullRomCurve3([[0, 0], [s * 1.2, 10], [s * 4.2, 38], [s * 4.4, 70], [0, 108]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
    const g = new THREE.TubeGeometry(c, 30, 1.5, 6); g.scale(1, 1, 1.5);
    return mesh(g, M.stahl);
  };
  const tip = s => mesh(cyl(.35, 1.3, 9, 0, 10), M.stahl, s * .7);
  tool('pinzette', arm(-1), arm(1), tip(-1), tip(1));

  tool('loetkolben', mesh(cyl(.45, 2.3, 9, 0), M.spitze_heiss), mesh(cyl(2.6, 2.6, 26, 9), M.metall), mesh(cyl(6, 7.5, 6, 35), M.griff_blau), mesh(cyl(7.5, 6, 74, 41), M.griff), mesh(cyl(3.2, 2.4, 14, 115), M.schwarz));

  const plunger = new THREE.Group(); plunger.name = 'kolben';
  plunger.add(mesh(cyl(1.6, 1.6, 26, 104), M.stahl), mesh(cyl(6, 6, 4, 130), M.griff));
  tool('pumpe', mesh(cyl(1.5, 4.2, 14, 0), M.watte), mesh(cyl(9, 9, 88, 14), M.griff_blau), mesh(cyl(9.6, 9.6, 5, 14), M.griff), mesh(cyl(9.6, 9.6, 5, 99), M.griff), mesh(boxG(6, 10, 5, 1), M.lot, 0, 70, 9), plunger);

  const jaw = (s, w, l) => mesh(new THREE.CylinderGeometry(4.5, w, l, 4, 1).rotateY(Math.PI / 4).scale(.6, 1, .8).translate(0, l / 2, 0), M.stahl, s * 1.4, 0, 0, 0, 0, s * -.06);
  const handle = s => {
    const c = new THREE.CatmullRomCurve3([[0, 0], [s * 8, 22], [s * 12, 50], [s * 9, 88]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
    return new THREE.TubeGeometry(c, 24, 3.4, 10);
  };
  for (const [name, w, l, mat] of [['seitenschneider', 1.2, 17, M.griff_blau], ['zange', 1, 36, M.griff]]) {
    tool(name, jaw(-1, w, l), jaw(1, w, l), mesh(cylG(6, 5), M.stahl, 0, l + 2, 0), [-1, 1].map(s => mesh(handle(s), mat, 0, l + 4, 0)));
  }

  const wire = new THREE.CatmullRomCurve3([[0, 0, 0], [0, 30, 0], [8, 55, 3], [25, 70, 6]].map(p => new THREE.Vector3(...p)));
  tool('lot', mesh(new THREE.TubeGeometry(wire, 40, .5, 8), M.lot));
  tool('flussmittel', mesh(cyl(.5, .7, 12, 0), M.metall), mesh(cyl(1.6, 4.5, 6, 12), M.griff_blau), mesh(cyl(5, 5, 48, 18), M.kunststoff_klar), mesh(cyl(4.6, 4.6, 26, 18.5), M.flux), mesh(cyl(7, 7, 2, 66), M.griff_blau), mesh(cyl(1.6, 1.6, 22, 68), M.griff_blau));
  tool('wattestab', mesh(new THREE.SphereGeometry(2.5, 20, 14).scale(1, 2, 1).translate(0, 4, 0), M.watte), mesh(cyl(1.1, 1.1, 64, 7), M.kabel_weiss));

  // Haltevorrichtung ("dritte Hand"): Klemme an der Platine mit Arm bis zum Tisch
  for (const [n, s] of [['klemme1', -1], ['klemme2', 1]]) {
    const c = new THREE.CatmullRomCurve3([[s * 9, 0, -7], [s * 22, 6, -16], [s * 32, -14, -20], [s * 30, -47, -20]].map(p => new THREE.Vector3(...p)));
    tool(n, mesh(boxG(16, 1.6, 5, .5), M.stahl, s * 3, 1.6, -2, 0, s * .5, 0), mesh(boxG(16, 1.6, 5, .5), M.stahl, s * 3, -2.8, -2, 0, s * .5, 0),
      mesh(new THREE.TubeGeometry(c, 40, 2, 10), M.schwarz), mesh(new THREE.CylinderGeometry(17, 18, 4, 40), M.griff, s * 30, -46, -20));
  }
  // Zweite Exemplare für Schritte, in denen ein Werkzeug an zwei Stellen gebraucht wird
  for (const n of ['plektrum', 'spatel', 'pinzette']) { const c = T[n].clone(); c.name = `${n}2`; T[c.name] = c; }
  return T;
}
