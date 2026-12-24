'use strict';

// 3D-Ansicht der Reparatur-Anleitung (three.js mit WebGPU, auf älteren Geräten automatisch WebGL 2).
// Wird erst geladen, wenn jemand die Anleitung öffnet.

import * as THREE from 'three/webgpu';
import { pass, mrt, normalView, screenUV, builtinAOContext } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildModel, makeMaterials } from './teile.js';
import { makeTools } from './werkzeuge.js';
import { ABLAUF } from './ablauf.js';

export const STEP_COUNT = ABLAUF.length;

const ease = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const phase = (t, [a, b]) => ease((t - a) / Math.max(1e-6, b - a));
const v3 = a => new THREE.Vector3(...(a || [0, 0, 0]));
const quat = (a = [0, 0, 0]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...a));
const ONE = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

// Lage des Controllers auf dem Tisch: Vorderseite oder Rückseite oben
const LAGE = {
  vorn: { p: v3([0, 42.2, 0]), q: quat([-Math.PI / 2, 0, 0]) },
  hinten: { p: v3([0, 25, 0]), q: quat([-Math.PI / 2, 0, 0]).multiply(quat([0, Math.PI, 0])) },
};

export async function createViewer(host, { glbUrl, dark = false, reducedMotion = false, onTime = () => {}, forceWebGL = false } = {}) {
  const small = Math.min(screen.width, screen.height) < 700;
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL });
  await renderer.init();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .82;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 1.75 : 2));
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 20, 1600);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, .04).texture;
  scene.environmentIntensity = .42;
  room.dispose(); pmrem.dispose();

  const key = new THREE.DirectionalLight(0xfff4e6, 3.1);
  key.position.set(-150, 330, 150);
  key.castShadow = true;
  key.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -230, right: 230, top: 230, bottom: -230, near: 60, far: 700 });
  key.shadow.bias = -.0006; key.shadow.normalBias = .35; key.shadow.radius = 5;
  const fill = new THREE.DirectionalLight(0xbcd4ff, .7);
  fill.position.set(220, 160, -120);
  scene.add(key, key.target, fill);

  const matte = new THREE.MeshStandardNodeMaterial({ roughness: .92 });
  const table = new THREE.Mesh(new THREE.CircleGeometry(1500, 64).rotateX(-Math.PI / 2), matte);
  table.receiveShadow = true;
  scene.add(table);
  function setDark(d) {
    const c = new THREE.Color(d ? 0x262a33 : 0xd4dae4);
    matte.color.copy(c);
    scene.background = new THREE.Color(d ? 0x1c1f27 : 0xdfe4ec);
    scene.fog = new THREE.Fog(scene.background, 500, 1200);
  }
  setDark(dark);

  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(glbUrl);
  const M = makeMaterials();
  const { root, parts, updateCables, loose } = buildModel(gltf.scene, M);
  scene.add(root);
  const tools = makeTools(M);
  scene.add(...Object.values(tools));

  // Markierungsringe
  const ringMat = new THREE.MeshBasicNodeMaterial({ color: 0xff7a1a, transparent: true, depthTest: false, side: THREE.DoubleSide });
  const ringGeo = new THREE.RingGeometry(.84, 1, 48);
  const rings = Array.from({ length: 16 }, () => { const m = new THREE.Mesh(ringGeo, ringMat); m.renderOrder = 10; m.visible = false; scene.add(m); return m; });

  // ---------- Bildaufbau mit Umgebungsverdeckung (GTAO) ----------
  const pipeline = new THREE.RenderPipeline(renderer);
  const prePass = pass(scene, camera, { samples: 0 });
  prePass.transparent = false;
  prePass.setMRT(mrt({ output: normalView }));
  const aoPass = ao(prePass.getTextureNode('depth'), prePass.getTextureNode(), camera);
  aoPass.radius.value = 9;
  aoPass.scale.value = 1.5;
  aoPass.thickness.value = 4;
  aoPass.resolutionScale = small ? .5 : 1;
  const scenePass = pass(scene, camera);
  scenePass.contextNode = builtinAOContext(aoPass.getTextureNode().sample(screenUV).r);
  pipeline.outputNode = scenePass;

  // ---------- Zustände: jede Bewegung baut auf den vorigen Schritten auf ----------
  const start = {};
  for (const k of Object.keys(parts)) start[k] = { p: v3(), q: quat(), s: /^(neuer_stick|neulot)/.test(k) ? 0 : 1 };
  const makeState = (prev, m) => ({
    tisch: m.tisch !== undefined ? true : m.p || m.r ? false : prev.tisch,
    p: m.tisch ? v3(m.tisch) : m.p ? v3(m.p) : prev.p,
    q: m.tisch || m.r || m.p ? quat(m.r) : prev.q,
    s: m.s ?? 1 * prev.s,
  });
  const plan = []; // je Schritt: Startzustand und Bewegungen mit fertigen Zielen
  {
    let cur = { ...start }, lage = 'vorn', los = 0;
    for (const st of ABLAUF) {
      const e = { begin: { ...cur }, lage0: lage, los0: los, moves: {} };
      for (const m of st.moves || []) for (const k of [m.part].flat()) {
        if (!cur[k]) throw new Error(`Unbekanntes Teil: ${k}`);
        const to = makeState(cur[k], m);
        (e.moves[k] ||= []).push({ from: cur[k], to, t: m.t || [0, 1], lift: m.lift ?? (to.tisch && !cur[k].tisch ? 25 : 0) });
        cur = { ...cur, [k]: to };
      }
      if (st.lage) lage = st.lage;
      if (st.lose !== undefined) los = st.lose;
      e.lage1 = lage; e.los1 = los;
      plan.push(e);
    }
  }
  const order = [];
  root.traverse(o => { if (parts[o.name] === o) order.push(o.name); }); // Eltern zuerst

  const wm = new THREE.Matrix4(), inv = new THREE.Matrix4(), pa = v3(), pb = v3(), qa = quat(), qb = quat(), sc = v3();
  const worldOf = (o, st, p, q) => {
    if (st.tisch) { p.copy(st.p); q.copy(st.q); return; }
    wm.compose(sc.copy(o.userData.home).add(st.p), st.q, ONE).premultiply(o.parent.matrixWorld).decompose(p, q, v3());
  };
  const place = (o, p, q, s) => {
    inv.copy(o.parent.matrixWorld).invert();
    wm.compose(p, q, ONE).premultiply(inv).decompose(o.position, o.quaternion, o.scale);
    o.visible = s > .002; o.scale.setScalar(Math.max(s, .001));
    o.updateMatrixWorld(true);
  };

  let step = 0, time = 0, playing = false, camFree = false, needs = true, disposed = false;
  const relPoint = (p, rel) => {
    const o = parts[rel || 'front'] || root;
    return rel === 'welt' ? v3(p) : rel ? o.children[0].localToWorld(v3(p)) : root.localToWorld(v3(p));
  };

  function pose(i, t) {
    const st = ABLAUF[i], e = plan[i];
    const u = phase(t, st.lageT || [0, .35]), L0 = LAGE[e.lage0], L1 = LAGE[e.lage1];
    root.position.lerpVectors(L0.p, L1.p, u);
    if (e.lage0 !== e.lage1) root.position.y += Math.sin(Math.PI * u) * 75;
    root.quaternion.slerpQuaternions(L0.q, L1.q, u);
    root.updateMatrixWorld(true);
    for (const k of order) {
      const o = parts[k];
      let from = e.begin[k], to = from, f = 0, lift = 0;
      for (const m of e.moves[k] || []) { if (t < m.t[0] && m !== e.moves[k][0]) break; from = m.from; to = m.to; f = phase(t, m.t); lift = m.lift; }
      worldOf(o, from, pa, qa);
      if (f > 0) {
        worldOf(o, to, pb, qb);
        pa.lerp(pb, f); pa.y += Math.sin(Math.PI * f) * lift;
        qa.slerp(qb, f);
      }
      place(o, pa, qa, from.s + (to.s - from.s) * f);
    }
    loose.on = e.los0 + (e.los1 - e.los0) * phase(t, st.loseT || [.3, .8]);
    updateCables();

    for (const o of Object.values(tools)) o.visible = false;
    for (const w of st.tools || []) {
      const o = tools[w.tool], K = w.keys, a = K[0].t, b = K[K.length - 1].t;
      if (t < a - .06 || t > b + .06) continue;
      let k = 0; while (k < K.length - 2 && t > K[k + 1].t) k++;
      const A = K[k], B = K[Math.min(k + 1, K.length - 1)], f = K.length > 1 ? ease((t - A.t) / Math.max(1e-6, B.t - A.t)) : 0;
      o.position.copy(relPoint(A.p, A.rel ?? w.rel)).lerp(relPoint(B.p, B.rel ?? w.rel), f);
      const dir = v3(A.a || w.a || [.3, 1, .4]).normalize().lerp(v3(B.a || A.a || w.a || [.3, 1, .4]).normalize(), f).normalize();
      o.quaternion.setFromUnitVectors(UP, dir);
      o.rotateY((w.spin || 0) + (w.turns || 0) * Math.PI * 2 * THREE.MathUtils.clamp((t - a) / (b - a), 0, 1));
      const away = w.fix ? 0 : Math.max(0, (a - t) / .06, (t - b) / .06); // kommt entlang der Achse herein und geht wieder
      o.position.addScaledVector(dir, away * 70);
      if (w.tool === 'pumpe') { const n = (w.klick || []).reduce((s, c) => s + (t > c && t < c + .08 ? Math.sin((t - c) / .08 * Math.PI) : 0), 0); o.getObjectByName('kolben').position.y = n * 16; }
      o.visible = true;
    }
    rings.forEach(r => { r.visible = false; });
    (st.mark || []).forEach((m, n) => {
      const r = rings[n]; if (!r) return;
      const [a, b] = m.t || [0, .45];
      if (t < a || t > b) return;
      r.position.copy(relPoint(m.p, m.rel));
      r.quaternion.copy(camera.quaternion);
      r.scale.setScalar((m.r || 4) * (1 + .12 * Math.sin(t * 40)));
      r.visible = true;
    });
  }

  // ---------- Kamera ----------
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !reducedMotion;
  controls.minDistance = 45; controls.maxDistance = 700; controls.maxPolarAngle = Math.PI * .497;
  controls.addEventListener('start', () => { camFree = true; cam = null; });
  controls.addEventListener('change', () => { needs = true; });
  let cam = null;
  const camOf = i => {
    const c = ABLAUF[i].cam, asp = camera.aspect;
    const d = c.d * Math.max(1, Math.min(2.1, 1.45 / asp)), az = c.az * Math.PI / 180, el = c.el * Math.PI / 180;
    const target = v3(c.z);
    return { target, pos: target.clone().add(v3([Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d])) };
  };
  function flyTo(i, instant) {
    camFree = false;
    const to = camOf(i);
    if (instant || reducedMotion) { camera.position.copy(to.pos); controls.target.copy(to.target); cam = null; controls.update(); needs = true; return; }
    cam = { from: { pos: camera.position.clone(), target: controls.target.clone() }, to, f: 0 };
  }

  // ---------- Ablauf ----------
  function draw() { pose(step, time); pipeline.render(); needs = false; }
  let last = 0, slow = 0, ratio = renderer.getPixelRatio();
  function frame(now) {
    if (disposed) return;
    const raw = now - last, dt = Math.min(.05, raw / 1000 || 0); last = now;
    // Ruckelt es auf einem schwachen Gerät, wird das Bild etwas gröber statt langsamer
    slow = (playing || cam) && raw < 1000 ? Math.max(0, slow + (raw > 42 ? 1 : -1)) : 0;
    if (slow > 25 && ratio > .8) { ratio = Math.max(.8, ratio * .75); renderer.setPixelRatio(ratio); slow = 0; resize(); }
    if (host.offsetParent === null) return; // Ansicht ist gerade verdeckt
    if (cam) {
      cam.f = Math.min(1, cam.f + dt / 1.1);
      const f = ease(cam.f);
      camera.position.lerpVectors(cam.from.pos, cam.to.pos, f);
      controls.target.lerpVectors(cam.from.target, cam.to.target, f);
      if (cam.f >= 1) cam = null;
      needs = true;
    }
    if (controls.update()) needs = true;
    if (playing) {
      time = Math.min(1, time + dt / (ABLAUF[step].dur || 6));
      if (time >= 1) playing = false;
      onTime(time, playing); needs = true;
    }
    if (needs) draw();
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    if (!camFree && !cam) flyTo(step, true);
    needs = true;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  const api = {
    backend: renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2',
    show(i, { play = !reducedMotion, instant = false } = {}) {
      step = i; time = play ? 0 : 1; playing = play;
      flyTo(i, instant); onTime(time, playing); needs = true;
    },
    play() { if (time >= 1) time = 0; playing = true; onTime(time, playing); },
    pause() { playing = false; onTime(time, playing); },
    seek(t) { time = t; playing = false; onTime(time, playing); needs = true; },
    home() { flyTo(step); },
    setDark(d) { setDark(d); needs = true; },
    // Einzelbild für Tests
    async still(i, t) { renderer.setAnimationLoop(null); step = i; time = t; flyTo(i, true); draw(); draw(); },
    dispose() {
      disposed = true; renderer.setAnimationLoop(null); ro.disconnect(); controls.dispose();
      pipeline.dispose(); renderer.dispose(); renderer.domElement.remove();
    },
  };
  api.show(0, { instant: true, play: false });
  renderer.setAnimationLoop(frame);
  return api;
}
