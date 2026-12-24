'use strict';

// Baut das zerlegbare 3D-Modell des PS5-Controllers (Einheit: mm).
//
// Achsen (Blick von vorne): x nach rechts, y nach oben (USB-Buchse), z zum Betrachter.
// Nullpunkt: Mitte zwischen den Sticks, Vorderseite der Platine.
//
// Woher die Werte kommen:
//  - Gehäuse, Tasten, Trigger, Stick-Kappen: 3D-Scan (CC BY 4.0, kentacles), siehe scripts/modell/gehaeuse.py
//  - Stick-Modul und die 14 Lötpunkte: Zeichnung von Alps Alpine, RKJXV1224005
//  - Platine und Bauteile darauf: abgelesen am Foto der Platine BDM-010 (iFixit),
//    Maßstab über den bekannten Lochabstand des Stick-Moduls (12,65 x 10 mm)
//  - Dicken und Höhen im Inneren (Akku, Halter, Motoren, Trigger-Mechanik): nach Fotos geschätzt

import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { positionLocal, mx_noise_float, float } from 'three/tsl';

export const STICK_X = 25.05;
const PCB_T = 1.2;
const PX = 7.24; // Bildpunkte je mm im Platinenfoto

// Punkt im Platinenfoto (Rückseite, Buchse unten) -> Modellkoordinaten
const pcb = (px, py) => [-(px - 399.7) / PX, (418 - py) / PX];

// ---------- Materialien ----------

export function makeMaterials() {
  const M = {};
  const std = (name, color, roughness, metalness = 0, extra = {}) => {
    M[name] = new THREE.MeshPhysicalNodeMaterial({ color, roughness, metalness, ...extra });
    M[name].name = name;
    return M[name];
  };
  // Feine Narbung wie bei echtem Kunststoff
  const grain = (m, base, amount, scale) => {
    m.roughnessNode = float(base).add(mx_noise_float(positionLocal.mul(scale)).mul(amount));
  };
  grain(std('weiss', 0xe9edf5, .5, 0, { clearcoat: .12, clearcoatRoughness: .5 }), .5, .1, 5);
  grain(std('schwarz', 0x17181c, .55), .55, .12, 5);
  std('glanz', 0x0d0e12, .18, 0, { clearcoat: 1, clearcoatRoughness: .08 });
  grain(std('gummi', 0x1c1d21, .82), .82, .12, 7);
  std('taste', 0xdfe5f0, .28, 0, { clearcoat: .6, clearcoatRoughness: .15 });
  std('zeichen', 0x7d8491, .5);
  std('innen', 0x202227, .6);
  std('metall', 0xc9ccd1, .28, 1);
  std('stahl', 0x8d9198, .35, 1);
  std('schraube', 0x3a3d44, .35, .9);
  std('gold', 0xd8a93f, .3, 1);
  std('lot', 0xd5d9de, .22, 1);
  std('platine', 0xffffff, .42, 0, { clearcoat: .4, clearcoatRoughness: .25 });
  std('platine_rand', 0x5e8f3e, .6);
  std('chip', 0x26282c, .5);
  std('stecker', 0xe9e2cd, .55);
  std('flex', 0xb9651d, .42, .1, { side: THREE.DoubleSide });
  std('flex_hell', 0xe4e6ea, .5, 0, { side: THREE.DoubleSide });
  std('blau', 0x2a62c9, .5, 0, { side: THREE.DoubleSide });
  std('akku', 0x6d7178, .55);
  std('halter', 0x1d1f23, .62);
  std('poti', 0x149a94, .5);
  std('sockel', 0x3d8fe0, .5);
  std('hebel', 0x5e6268, .5);
  std('wippe', 0xd0584f, .5);
  std('ring', 0xe8eaee, .4, 0, { transparent: true, opacity: .85 });
  std('kabel_rot', 0xc7202b, .45);
  std('kabel_schwarz', 0x111215, .45);
  std('kabel_weiss', 0xeeeeee, .45);
  std('plektrum', 0x1f6fe5, .35, 0, { clearcoat: .5 });
  std('griff', 0x23252b, .6);
  std('griff_blau', 0x1f6fe5, .5);
  std('spitze_heiss', 0xb9bec4, .35, 1, { emissive: new THREE.Color(0xff5a1c), emissiveIntensity: .9 });
  std('flux', 0xd9b05a, .25, 0, { transparent: true, opacity: .8 });
  std('watte', 0xffffff, .95);
  std('kunststoff_klar', 0xbfd6f2, .2, 0, { transparent: true, opacity: .55 });
  return M;
}

// ---------- Geometrie-Helfer ----------

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function mesh(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
export const boxG = (w, h, d, r = .3) => (r > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d));
// Zylinder entlang z
export const cylG = (r1, h, r2 = r1, seg = 28, open = false) => new THREE.CylinderGeometry(r2, r1, h, seg, 1, open).rotateX(Math.PI / 2);
// Drehkörper um z: Punkte [Radius, z]
const latheG = (pts, seg = 56) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2);
const shapeOf = pts => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
const circleHole = (x, y, r) => { const p = new THREE.Path(); p.absarc(x, y, r, 0, Math.PI * 2, true); return p; };

// Flaches Band entlang einer Kurve (Flexkabel); breite Seite entlang "side"
function ribbonG(points, width, side, thick = .22) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => V(...p)), false, 'centripetal');
  const n = 36, pos = [], idx = [], s = V(...side).normalize().multiplyScalar(width / 2);
  for (let i = 0; i <= n; i++) {
    const p = curve.getPoint(i / n), t = curve.getTangent(i / n);
    const nn = t.clone().cross(s).normalize().multiplyScalar(thick / 2);
    for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) pos.push(p.x + s.x * a + nn.x * b, p.y + s.y * a + nn.y * b, p.z + s.z * a + nn.z * b);
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
    const a = i * 4 + k, b = i * 4 + (k + 1) % 4;
    idx.push(a, b, a + 4, b, b + 4, a + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

// ---------- Platinen-Bild ----------

const BOARD = [[148, 97], [165, 88], [217, 95], [335, 83], [350, 118], [355, 68], [447, 68], [449, 118], [463, 122], [545, 122], [552, 95], [625, 90], [658, 92], [663, 235],
  [683, 238], [683, 345], [692, 350], [692, 498], [545, 498], [494, 458], [489, 440], [312, 440], [306, 458], [258, 498], [110, 498], [110, 352], [120, 345], [120, 238], [138, 235]].map(p => pcb(...p));
const MOUNTS = [[170, 101], [637, 101], [127, 470], [675, 470]].map(p => pcb(...p));
const HOLES = [[184, 229, 1.2], [569, 229, 1.2], [662, 334, 1.3], [137, 334, 1.3]].map(([x, y, r]) => [...pcb(x, y), r]);

function boardTexture(back) {
  const S = 14, W = 82 * S, HH = 62 * S;
  const c = document.createElement('canvas');
  c.width = W; c.height = HH;
  const g = c.getContext('2d');
  const X = x => (x + 41) * S, Y = y => (49.5 - y) * S;
  g.fillStyle = back ? '#1f7a3a' : '#1d7438';
  g.fillRect(0, 0, W, HH);
  let seed = back ? 7 : 19;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Leiterbahnen: nur zur Veranschaulichung, kein echter Schaltplan
  g.lineWidth = 2.2; g.strokeStyle = 'rgba(120,205,120,.34)'; g.lineJoin = 'round';
  for (let i = 0; i < 150; i++) {
    let x = Math.round(rnd() * 82) * S, y = Math.round(rnd() * 62) * S;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 3; k++) {
      const l = (2 + rnd() * 9) * S, a = Math.floor(rnd() * 8) * Math.PI / 4;
      x += Math.cos(a) * l; y += Math.sin(a) * l; g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let i = 0; i < 260; i++) {
    g.fillStyle = 'rgba(225,215,150,.55)'; g.beginPath(); g.arc(rnd() * W, rnd() * HH, 2.6, 0, 7); g.fill();
  }
  for (const s of [-1, 1]) {
    for (const [x, y, k] of JOINTS) {
      g.fillStyle = '#c8cdd2'; g.beginPath(); g.arc(X(s * STICK_X + x), Y(y), (k === 'a' ? 1.25 : .95) * S, 0, 7); g.fill();
      g.fillStyle = '#0c1c12'; g.beginPath(); g.arc(X(s * STICK_X + x), Y(y), (k === 'a' ? .75 : .5) * S, 0, 7); g.fill();
    }
    if (back) {
      g.font = `bold ${2 * S}px sans-serif`; g.fillStyle = '#e8d9a8';
      const [px, py] = WIRE_PADS[s].rot;
      g.save(); g.translate(X(px - s * 2.6), Y(py) + S * .7); g.scale(-1, 1); g.fillText('R', -S * .7, 0); g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 14 Lötpunkte je Stick, bezogen auf die Stick-Mitte.
// a = Metallrahmen, p/q = die zwei Potentiometer, t = Taster (Lage des Tasters aus dem Foto)
export const JOINTS = [
  [-6.325, 5, 'a'], [6.325, 5, 'a'], [-6.325, -5, 'a'], [6.325, -5, 'a'],
  [-2.5, -8.73, 'p'], [0, -8.73, 'p'], [2.5, -8.73, 'p'],
  [-8.73, -2.5, 'q'], [-8.73, 0, 'q'], [-8.73, 2.5, 'q'],
  [-3.25, 5.8, 't'], [3.25, 5.8, 't'], [-3.25, 10.2, 't'], [3.25, 10.2, 't'],
];

// Lötflächen der Motorkabel auf der Rückseite, aus dem Platinenfoto
export const WIRE_PADS = {
  '-1': { rot: pcb(596, 451), schwarz: pcb(600, 424) },
  1: { rot: pcb(212, 448), schwarz: pcb(202, 423) },
};

// ---------- Stick-Modul ----------

function potBody(M) {
  // liegt an der Seite -y; Außenkante laut Zeichnung ca. 9,4 mm von der Mitte
  const s = shapeOf([[-4.8, .4], [4.8, .4], [4.8, 7.6], [3.2, 10.8], [-3.2, 10.8], [-4.8, 7.6]]);
  s.holes.push(circleHole(0, 5.7, 2.1));
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.9, bevelEnabled: true, bevelSize: .2, bevelThickness: .2, bevelSegments: 2, curveSegments: 20 }).rotateX(Math.PI / 2);
  const o = new THREE.Group();
  o.add(mesh(g, M.poti, 0, -7.1, 0));
  for (const x of [-2.5, 0, 2.5]) o.add(mesh(boxG(.7, .35, 4.6, .1), M.metall, x, -8.73, -.7));
  return o;
}
function potWiper(M) {
  const o = new THREE.Group();
  o.add(mesh(cylG(3.1, .5).rotateX(Math.PI / 2), M.ring, 0, -7.4, 5.7), mesh(boxG(1.4, 1.6, 2.8, .2), M.watte, 0, -8, 5.7));
  o.add(mesh(new THREE.TorusGeometry(2.6, .16, 6, 28).rotateX(Math.PI / 2), M.metall, 0, -7.8, 5.7));
  return o;
}

// Teile eines Stick-Moduls, Nullpunkt = Stick-Mitte auf der Platine
export function makeStick(M) {
  const P = {};
  const half = 13.15 / 2, top = 11.2, w = .45;

  P.poti_unten = potBody(M);
  P.poti_seite = potBody(M);
  P.schleifer_unten = potWiper(M);
  P.schleifer_seite = potWiper(M);

  // Metallrahmen: vier Wände plus Deckel mit runder Öffnung
  const roof = shapeOf([[-half + 1.6, -half], [half - 1.6, -half], [half, -half + 1.6], [half, half - 1.6], [half - 1.6, half], [-half + 1.6, half], [-half, half - 1.6], [-half, -half + 1.6]]);
  roof.holes.push(circleHole(0, 0, 5.5));
  const lid = new THREE.Group();
  lid.add(mesh(new THREE.ExtrudeGeometry(roof, { depth: w, bevelEnabled: false, curveSegments: 40 }), M.metall, 0, 0, top - w));
  P.rahmen_deckel = lid;
  // Wände ohne Lötpunkte
  const wallY = s => {
    const g = new THREE.Group();
    const h = shapeOf([[-4.6, 2.5], [4.6, 2.5], [4.6, top - w], [-4.6, top - w]]);
    h.holes.push(circleHole(0, 5.7, 2.4));
    g.add(mesh(new THREE.ExtrudeGeometry(h, { depth: w, bevelEnabled: false }).rotateX(Math.PI / 2), M.metall, 0, s < 0 ? -half + w : half, 0));
    return g;
  };
  P.rahmen_y1 = wallY(-1);
  P.rahmen_y2 = wallY(1);
  // Wände mit je zwei Füßen; werden später oben durchtrennt -> vier Stücke
  let n = 0;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const g = new THREE.Group();
    const s = shapeOf([[0, 7.9], [0, top - w], [half - 1, top - w], [half - 1, 1], [half - 1.1, .8], [half - 1.1, 0], [half - 1.15, -2.6], [half - 2, -2.6], [half - 2.1, 0], [half - 2.6, 1.2], [half - 2.6, 5.4], [2.4, 7.6]]);
    const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false }).rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    if (sy < 0) { geo.scale(1, -1, 1); const ix = geo.index; if (ix) { const a = ix.array; for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; } else flip(geo); geo.computeVertexNormals(); }
    g.add(mesh(geo, M.metall, sx > 0 ? half - w : -half, 0, 0));
    P[`rahmen_fuss${++n}`] = g;
  }

  // Innenleben: Hebel, Wippen, Feder
  const inner = new THREE.Group();
  inner.add(mesh(latheG([[0, 2.2], [2.6, 2.2], [3.4, 5.7], [2.6, 9.2], [2, 10], [2, 18.15], [1.55, 18.95], [.6, 18.95], [.6, 17], [0, 17]]), M.hebel));
  inner.add(mesh(boxG(11.6, 3, 3, .7), M.wippe, 0, 0, 5.7));
  const arch = new THREE.TorusGeometry(4.6, .75, 8, 24, Math.PI).rotateX(Math.PI / 2);
  inner.add(mesh(arch, M.wippe, 0, 1.7, 5.7), mesh(arch, M.wippe, 0, -1.7, 5.7));
  const bow = new THREE.TorusGeometry(5, .6, 8, 24, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
  inner.add(mesh(bow, M.ring, 2.3, 0, 5.4), mesh(bow, M.ring, -2.3, 0, 5.4));
  const spring = new THREE.CatmullRomCurve3(Array.from({ length: 60 }, (_, i) => V(3 * Math.cos(i * .55), 3 * Math.sin(i * .55), 1.4 + i * .035)));
  inner.add(mesh(new THREE.TubeGeometry(spring, 110, .22, 6), M.stahl));
  P.innenteil = inner;

  // Blauer Kunststoffboden, reicht bis unter den Taster
  const base = new THREE.Group();
  base.add(mesh(boxG(11.6, 11.6, 1.3, .3), M.sockel, 0, 0, .75), mesh(boxG(9, 6, 1.1, .3), M.sockel, 0, 8.4, .65));
  base.add(mesh(cylG(.75, .8), M.sockel, -4.3, 0, -.3), mesh(cylG(.75, .8), M.sockel, 4.3, 0, -.3));
  P.sockel = base;

  // Taster (L3/R3) mit Hebelchen
  const btn = new THREE.Group();
  btn.add(mesh(boxG(6, 6, 3.4, .3), M.chip, 0, 8, 2.9), mesh(boxG(6.05, 6.05, .3, .05), M.metall, 0, 8, 4.7), mesh(cylG(1.75, 1.1), M.schwarz, 0, 8, 5.2));
  P.taster = btn;
  const lever = new THREE.Group();
  lever.add(mesh(boxG(7.4, 1.6, 7, .4), M.schwarz, 0, 7.6, 7), mesh(boxG(1.9, 2, 1.7, .4), M.wippe, 0, 8.8, 7.8));
  P.taster_hebel = lever;

  JOINTS.filter(j => j[2] === 't').forEach(([x, y], i) => {
    const g = new THREE.Group();
    g.add(mesh(boxG(.7, .4, 3.4, .1), M.metall, x, y, -.7));
    P[`taster_pin${i + 1}`] = g;
  });
  return P;
}
function flip(geo) {
  for (const a of Object.values(geo.attributes)) {
    const s = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) for (let k = 0; k < s; k++) { const t = arr[i * s + k]; arr[i * s + k] = arr[(i + 1) * s + k]; arr[(i + 1) * s + k] = t; }
  }
}

const solderG = r => latheG([[0, -PCB_T - 1.5], [.35, -PCB_T - 1.45], [.5, -PCB_T - .9], [r * .75, -PCB_T - .3], [r, -PCB_T - .02], [r, -PCB_T + .05], [0, -PCB_T + .05]], 20);

// ---------- Gesamtmodell ----------

// Zeichen auf den vier Aktionstasten
function symbols(M) {
  const o = [], r = 2.3, ln = (x0, y0, x1, y1, cx, cy, z) => {
    const l = Math.hypot(x1 - x0, y1 - y0);
    return mesh(boxG(l + .35, .4, .12, .05), M.zeichen, cx + (x0 + x1) / 2, cy + (y0 + y1) / 2, z, 0, 0, Math.atan2(y1 - y0, x1 - x0));
  };
  const X = 48.6, Y = 21.4, d = 11.3, q = 1.9, t = 2.1;
  o.push(mesh(new THREE.TorusGeometry(r, .2, 6, 36), M.zeichen, X + d, Y, 16.2));
  o.push(ln(-q, -q, q, q, X, Y - d, 16.35), ln(-q, q, q, -q, X, Y - d, 16.35));
  for (const [a, b] of [[[-q, -q], [q, -q]], [[q, -q], [q, q]], [[q, q], [-q, q]], [[-q, q], [-q, -q]]]) o.push(ln(...a, ...b, X - d, Y, 17.1));
  const T = [0, 1, 2].map(i => [Math.sin(i * 2 * Math.PI / 3) * t * 1.2, Math.cos(i * 2 * Math.PI / 3) * t * 1.2 - .4]);
  for (let i = 0; i < 3; i++) o.push(ln(...T[i], ...T[(i + 1) % 3], X, Y + d, 16.85));
  return o;
}

export function buildModel(gltf, M) {
  const root = new THREE.Group();
  const parts = {};
  // Jedes Teil dreht sich um seinen eigenen Mittelpunkt
  const part = (name, children, parent = root, pivot = null) => {
    const g = new THREE.Group(); g.name = name;
    const inner = new THREE.Group();
    inner.add(...[children].flat());
    const c = pivot ? V(...pivot) : new THREE.Box3().setFromObject(inner).getCenter(V(0, 0, 0));
    inner.position.copy(c).negate();
    g.add(inner); g.position.copy(c);
    g.userData.home = c.clone();
    parent.add(g);
    parts[name] = g;
    return g;
  };
  const shell = (name, mat) => {
    let src = null;
    gltf.traverse(o => { if (o.isMesh && (o.name === name || o.parent?.name === name)) src = o; });
    src.updateWorldMatrix(true, false);
    const g = src.geometry.clone();
    // Komprimierte Koordinaten in echte mm umrechnen
    const p = g.attributes.position, out = new Float32Array(p.count * 3), v = V(0, 0, 0);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(src.matrixWorld); out.set([v.x, v.y, v.z], i * 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
    if (g.index) geo.setIndex(g.index);
    geo.computeVertexNormals();
    return mesh(geo, mat);
  };

  // --- Gehäuse aus dem Scan
  part('blende', shell('blende', M.schwarz));
  part('l1', shell('l1', M.glanz));
  part('r1', shell('r1', M.glanz));
  part('rueckseite', shell('rueckseite', M.weiss));

  // --- Vorderseite mit allem, was darin bleibt
  const front = [shell('front', M.weiss), shell('touchpad', M.weiss), shell('tasten', M.taste), shell('tasten_schwarz', M.schwarz), ...symbols(M), shell('l2', M.glanz), shell('r2', M.glanz)];
  for (const s of [-1, 1]) {
    // Trigger-Mechanik
    front.push(mesh(boxG(16, 21, 15, 1.2), M.innen, s * 48.5, 25.5, -5), mesh(boxG(12, 8, 13, 1), M.innen, s * 48.5, 39, -14));
    front.push(mesh(cylG(5.2, 1.6), M.schwarz, s * 48, 22, -13.2), mesh(cylG(1.7, 1.2), M.sockel, s * 48, 22, -14.2));
    front.push(mesh(boxG(9, 11, 1, .2), M.platine_rand, s * 45.5, 32, -13), mesh(boxG(2.4, 7, 1.6, .3), M.stecker, s * 41.8, 29, -13.9));
    // Vibrationsmotor im Griff
    const m = new THREE.Group();
    m.add(mesh(cylG(9.2, 20), M.innen), mesh(cylG(9.7, 3), M.schwarz, 0, 0, -7), mesh(cylG(9.7, 3), M.schwarz, 0, 0, 7), mesh(cylG(2, 23), M.stahl));
    m.position.set(s * 61, -19, -14); m.rotation.set(Math.PI / 2 + .55, 0, s * .22, 'YXZ');
    front.push(m);
    // Gehäusestreben
    front.push(mesh(boxG(13, 2, 9, .5), M.innen, s * 58, -4, -4), mesh(boxG(2, 13, 9, .5), M.innen, s * 41.5, 8, -2));
  }
  front.push(mesh(boxG(62, 25, 2, .8), M.innen, 0, 30, 5.2), mesh(boxG(22, 15, 2.2, .5), M.innen, 0, 7, 6), mesh(boxG(10, 10, 1.4, .3), M.stahl, 0, 7, 4.4));
  part('front', front, root, [0, 0, 0]);

  // --- Schrauben (Länge 6,4 mm laut iFixit)
  const screw = (x, y, zHead, len = 6.4) => {
    const g = new THREE.Group();
    g.add(mesh(latheG([[0, 0], [1.0, 0], [1.9, .25], [2.0, .8], [1.8, 1.4], [.8, 1.5], [.8, len], [.3, len + .5], [0, len + .5]], 24), M.schraube));
    g.add(mesh(boxG(2.2, .5, .5, .05), M.kabel_schwarz, 0, 0, 0), mesh(boxG(.5, 2.2, .5, .05), M.kabel_schwarz, 0, 0, 0));
    const rings = [];
    for (let z = 2; z < len; z += .7) rings.push(new THREE.TorusGeometry(.85, .13, 5, 16).translate(0, 0, z));
    g.add(mesh(mergeGeometries(rings), M.schraube));
    g.position.set(x, y, zHead);
    return g;
  };
  part('schraube_griff_l', screw(-68, -45, -29));
  part('schraube_griff_r', screw(68, -45, -29));
  part('schraube_l1', screw(-43, 40.5, -10.6));
  part('schraube_r1', screw(43, 40.5, -10.6));

  // --- Akku, Halter
  const akku = [mesh(boxG(61, 39, 8, 1.4), M.akku, 0, 20, -9.6), mesh(boxG(56, 34, .2, .05), M.innen, 0, 20, -13.62)];
  akku[1].material = M.akku;
  part('akku', akku);
  const [bx, by] = pcb(648, 188);
  const plug = [mesh(boxG(4, 7, 3, .4), M.stecker, bx, by, -PCB_T - 3.4)];
  for (const i of [-1, 0, 1]) plug.push(mesh(boxG(1, 1, .6, .1), M.metall, bx, by + i * 2, -PCB_T - 5));
  part('akku_stecker', plug);

  const tray = shapeOf([[-33, -1.8], [33, -1.8], [33, 41.6], [-33, 41.6]]);
  for (const [x, y, r] of [[-20, 28, 2.4], [-14, 16, 1.8], [-14.6, 7.8, 1.1], [0, 36, .9], [0, 17, .9]]) tray.holes.push(circleHole(x, y, r));
  const halter = [mesh(new THREE.ExtrudeGeometry(tray, { depth: 1.2, bevelEnabled: false }), M.halter, 0, 0, -5.2)];
  for (const [w, h, x, y] of [[66, 1.1, 0, -1.3], [66, 1.1, 0, 41.1], [1.1, 43.4, -32.5, 19.9], [1.1, 32, 32.5, 25]]) halter.push(mesh(boxG(w, h, 6, .3), M.halter, x, y, -7));
  halter.push(mesh(boxG(6, 5, 2, .4), M.halter, -30, -4, -4), mesh(boxG(6, 5, 2, .4), M.halter, 30, -4, -4), mesh(cylG(3, .8), M.halter, -14.6, 7.8, -5.4));
  part('halter', halter);
  part('schraube_halter', screw(-14.6, 7.8, -6.8));

  // --- Platine mit allem, was fest darauf sitzt
  const outline = shapeOf(BOARD);
  outline.holes.push(...MOUNTS.map(([x, y]) => circleHole(x, y, 1.1)), ...HOLES.map(h => circleHole(...h)));
  const bg = new THREE.ExtrudeGeometry(outline, { depth: PCB_T, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -PCB_T);
  const uv = bg.attributes.uv, bp = bg.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (bp.getX(i) + 41) / 82, (bp.getY(i) + 12.5) / 62);
  const matF = M.platine.clone(), matB = M.platine.clone();
  matF.map = boardTexture(false); matB.map = boardTexture(true);
  // Deckflächen einzeln färben: erst hinten, dann vorne
  const caps = bg.groups[0]; bg.clearGroups();
  bg.addGroup(caps.start, caps.count / 2, 0); bg.addGroup(caps.start + caps.count / 2, caps.count / 2, 1); bg.addGroup(caps.count, Infinity, 2);
  const board = [mesh(bg, [matB, matF, M.platine_rand])];
  const onBack = (x0, y0, x1, y1, h, mat, r = .15) => { const [ax, ay] = pcb((x0 + x1) / 2, (y0 + y1) / 2); board.push(mesh(boxG((x1 - x0) / PX, (y1 - y0) / PX, h, r), mat, ax, ay, -PCB_T - h / 2)); };
  onBack(218, 169, 310, 261, 1.2, M.chip); onBack(436, 194, 489, 249, 1, M.chip); onBack(362, 356, 414, 409, 1, M.chip); onBack(319, 323, 350, 354, .9, M.chip); onBack(568, 138, 594, 161, .8, M.chip); onBack(200, 270, 223, 293, .8, M.stahl);
  onBack(330, 219, 350, 237, 1, M.stahl); onBack(440, 280, 456, 297, 1, M.stahl); onBack(462, 278, 484, 293, 1.2, M.chip); onBack(368, 75, 432, 96, .06, M.gold, 0);
  onBack(134, 238, 156, 314, 1.8, M.stecker); onBack(650, 238, 676, 314, 1.8, M.stecker); onBack(466, 124, 545, 150, 1.8, M.stecker); onBack(323, 445, 361, 465, 1.8, M.stecker); onBack(457, 445, 495, 465, 1.8, M.stecker); onBack(631, 159, 665, 217, 3, M.stecker);
  // Kleinteile
  const tiny = [[330, 180], [345, 190], [360, 250], [410, 200], [425, 210], [500, 230], [515, 200], [530, 215], [540, 260], [430, 300], [300, 320], [290, 340], [350, 300], [445, 330], [430, 350], [345, 390], [430, 390], [250, 150], [270, 150], [290, 150], [530, 150]];
  const tg = tiny.map(([x, y], i) => { const [a, b] = pcb(x, y); return boxG(i % 2 ? 1.6 : .9, i % 2 ? .9 : 1.6, .6, .08).translate(a, b, -PCB_T - .3); });
  board.push(mesh(mergeGeometries(tg), M.stahl));
  { const [x, y] = pcb(478, 422); board.push(mesh(cylG(1.6, .7), M.gold, x, y, -PCB_T - .3)); }
  // Kopfhörerbuchse, USB-C
  board.push(mesh(boxG(9, 14.5, 4.8, .4), M.glanz, 0, -9.3, -4), mesh(boxG(21.5, 2.6, 5.4, .8), M.schwarz, 0, -16.2, -4.3), mesh(cylG(1.9, 1).rotateX(Math.PI / 2), M.kabel_schwarz, 0, -17.1, -4.3));
  board.push(mesh(boxG(9, 7.4, 3.2, 1.4), M.metall, 0, 45.6, 1.6));
  for (const [x, y] of MOUNTS) board.push(mesh(new THREE.TorusGeometry(1.7, .75, 10, 24), M.gummi, x, y, -.6));
  // Vorderseite: Lautsprecher und Abschirmung
  board.push(mesh(boxG(17, 12, 2.6, .6), M.schwarz, 0, 7, 1.3), mesh(boxG(11, 7, .5, .2), M.stahl, 0, 7, 2.7), mesh(boxG(22, 14, 1.4, .3), M.stahl, 8, 27, .7), mesh(boxG(9, 9, 1.1, .2), M.chip, -14, 29, .55));
  for (const s of [-1, 1]) for (const k of ['rot', 'schwarz']) { const [x, y] = WIRE_PADS[s][k]; board.push(mesh(boxG(3, 1.7, .12, 0), M.lot, x, y, -PCB_T - .05)); }
  const platine = part('platine', board, root, [0, 15, 0]);
  const pIn = platine.children[0]; // hier liegen Teile, die mit der Platine wandern

  // --- Sticks: der rechte (vom Spieler aus) bleibt ganz, der linke lässt sich zerlegen
  const solder = { a: solderG(1.25), p: solderG(.95), q: solderG(.95), t: solderG(.95) };
  const PR = makeStick(M), PL = makeStick(M), PN = makeStick(M);
  for (const P of [PR, PL, PN]) for (const k of ['poti_seite', 'schleifer_seite']) P[k].rotation.z = -Math.PI / 2;
  const at = (o, x) => { const g = new THREE.Group(); g.add(...[o].flat()); g.position.x = x; return g; };
  const rj = JOINTS.map(([x, y, k]) => mesh(solder[k], M.lot, x, y, 0));
  part('stick_r', [at([...Object.values(PR), ...rj], STICK_X)], pIn);
  for (const [k, o] of Object.entries(PL)) {
    // Potis kippen an ihrer Unterkante
    const pivot = k === 'poti_unten' ? [-STICK_X, -8, .5] : k === 'poti_seite' ? [-STICK_X - 8, 0, .5]
      : k === 'rahmen_y1' ? [-STICK_X, -6.5, 2.5] : k === 'rahmen_y2' ? [-STICK_X, 6.5, 2.5] : null;
    part(k, at(o, -STICK_X), pIn, pivot);
  }
  JOINTS.forEach(([x, y, k], i) => part(`lot${i + 1}`, mesh(solder[k], M.lot, x - STICK_X, y, 0), pIn));
  part('neuer_stick', at(Object.values(PN), -STICK_X), pIn, [-STICK_X, 0, 6]);
  JOINTS.forEach(([x, y, k], i) => part(`neulot${i + 1}`, mesh(solder[k], M.lot, x - STICK_X, y, 0), pIn));

  // --- Stick-Kappen: sichtbare Form nach dem Scan, Kuppel darunter nach Foto
  const capG = latheG([[2.2, 13.2], [2.2, 21], [0, 21], [0, 22.9], [4.6, 22.9], [5.4, 23.3], [6.6, 24.5], [7.6, 24.7], [8.6, 24.2], [9.1, 23], [9.05, 21.6], [8.4, 20.5], [6.2, 20.1], [5.1, 19.6], [4.9, 17.6],
    [6.4, 16.9], [8.8, 15.2], [10.6, 12.6], [11.5, 9.4], [11.7, 7.6], [10.9, 7.6], [10.2, 10], [8.6, 13], [6, 14.8], [3.4, 15.4], [3.2, 13.2], [2.2, 13.2]], 72);
  part('kappe_l', mesh(capG, M.gummi, -STICK_X, 0, 0), pIn);
  part('kappe_r', mesh(capG, M.gummi, STICK_X, 0, 0), pIn);

  // --- Flachkabel und Mikrofone
  const zc = -PCB_T - 1.9;
  const trigCable = s => {
    const [x, y] = pcb(s > 0 ? 145 : 663, 276);
    return [mesh(ribbonG([[x + s * -.8, y, zc + .2], [x + s * 1.5, y, zc - 2.4], [x + s * 4, y + 3, zc - 7], [s * 41.8, 29, -15.2]], 8, [0, 1, 0]), M.flex),
      mesh(boxG(1.2, 9.4, 1.6, .2), M.schwarz, x - s * .4, y, zc), mesh(boxG(1.4, 8, 1.4, .2), M.blau, s * 41.8, 29, -15.2)];
  };
  part('kabel_r2', trigCable(1));
  part('kabel_l2', trigCable(-1));
  const [mx, my] = pcb(476, 454);
  part('mikro_unten', [mesh(ribbonG([[mx, my - .5, zc], [mx, my - 1.5, zc - 2.6], [mx + 1.4, my + 1, -10.4], [mx + 1.5, my + 3, -12.2]], 4, [1, 0, 0]), M.flex), mesh(boxG(4.6, 1.2, 1.6, .2), M.schwarz, mx, my - .6, zc), mesh(cylG(2, 2.6), M.gummi, mx + 1.5, my + 4, -12.8)]);
  const [ux, uy] = pcb(342, 454);
  part('mikro_oben', [mesh(ribbonG([[ux, uy, zc], [ux, uy - 3, zc - 1.2], [ux + .3, uy - 6.4, -1], [ux - 2, uy - 6, 5]], 4, [1, 0, 0]), M.flex), mesh(boxG(4.6, 1.2, 1.6, .2), M.schwarz, ux, uy + .4, zc)], root, [ux, uy - 6.4, 0]);
  const [tx, ty] = pcb(505, 137);
  part('kabel_touchpad', [mesh(ribbonG([[tx, ty - .6, zc + .2], [tx, ty + 3, zc - .3], [tx, ty + 6, -1.6], [tx, ty + 5.4, 3.4]], 9.6, [1, 0, 0]), M.flex_hell), mesh(boxG(10, 3.4, .5, .1), M.blau, tx, ty + 2.6, zc - .5)], root, [tx, ty + 6, 0]);

  // --- Kabel, die sich mitbiegen
  const cables = [];
  const cable = (name, a, pa, b, pb, mat, r = .45, bulge = [0, 0, -3]) => {
    const m = mesh(new THREE.BufferGeometry(), mat); m.frustumCulled = false; root.add(m);
    cables.push({ name, m, a, pa: V(...pa), b, pb: V(...pb), r, bulge: V(...bulge) });
    return m;
  };
  const cols = [M.kabel_rot, M.kabel_schwarz, M.kabel_weiss];
  [-1, 0, 1].forEach((i, k) => cable(`akku${k}`, 'akku', [-30, 27 + i * 1.6, -9], 'akku_stecker', [bx, by + i * 2, -PCB_T - 5], cols[k], .55, [-4, -3, 0]));
  for (const s of [-1, 1]) for (const [k, dy, mat] of [['rot', .8, M.kabel_rot], ['schwarz', -.8, M.kabel_schwarz]]) {
    const [x, y] = WIRE_PADS[s][k];
    cable(`motor_${k}_${s > 0 ? 'r' : 'l'}`, 'front', [s * 54, -11 + dy, -17], 'platine', [x + s * 1, y, -PCB_T - .5], mat, .5, [0, -3, -3]);
    part(`motorlot_${k}_${s > 0 ? 'r' : 'l'}`, mesh(new THREE.SphereGeometry(1.15, 16, 10).scale(1.2, .8, .6), M.lot, x, y, -PCB_T - .2), pIn);
  }

  const A = V(0, 0, 0), B = V(0, 0, 0), C = V(0, 0, 0);
  // Lose Enden der Motorkabel nach dem Ablöten
  const loose = { on: 0 };
  function updateCables() {
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    for (const c of cables) {
      const pa = parts[c.a], pb = parts[c.b];
      A.copy(c.pa); pa.children[0].localToWorld(A).applyMatrix4(inv);
      B.copy(c.pb);
      if (c.b === 'platine' && loose.on > 0) {
        const s = Math.sign(c.pb.x);
        const free = A.clone().add(V(-s * 10, 7, -7));
        pb.children[0].localToWorld(B).applyMatrix4(inv);
        B.lerp(free, loose.on);
      } else pb.children[0].localToWorld(B).applyMatrix4(inv);
      c.m.visible = pa.visible && (pb.visible || loose.on > 0) && !(c.b === 'platine' && !pa.visible);
      if (!c.m.visible) continue;
      const key = [A.x, A.y, A.z, B.x, B.y, B.z].map(n => n.toFixed(2)).join();
      if (key === c.key) continue;
      c.key = key;
      C.addVectors(A, B).multiplyScalar(.5).add(c.bulge);
      c.m.geometry.dispose();
      c.m.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([A.clone(), C.clone(), B.clone()], false, 'centripetal'), 20, c.r, 8);
    }
  }
  return { root, parts, updateCables, loose };
}
