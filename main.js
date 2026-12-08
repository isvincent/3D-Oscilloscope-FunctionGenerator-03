// 示波器 3D 實驗室 — 主程式（Three.js + GSAP + Tone.js + Web Speech API）
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* ============================================================
   基本工具
   ============================================================ */
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isTouch = matchMedia('(pointer:coarse)').matches;
gsap.ticker.lagSmoothing(0); // 低幀率時動畫仍依真實時間完成

// 開場動畫波形
(function startWave(){
  const p1 = $('#startWave'), p2 = $('#startWave2'); let t = 0;
  (function f(){
    if (!document.getElementById('start')) return;
    t += 0.04; let d1 = '', d2 = '';
    for (let x = 0; x <= 300; x += 3) {
      const y1 = 23 + 16 * Math.sin(x / 300 * Math.PI * 4 + t);
      const y2 = 23 + 12 * Math.sin(x / 300 * Math.PI * 8 + t * 1.3);
      d1 += (x ? 'L' : 'M') + x + ' ' + y1.toFixed(1);
      d2 += (x ? 'L' : 'M') + x + ' ' + y2.toFixed(1);
    }
    p1.setAttribute('d', d1); p2.setAttribute('d', d2);
    requestAnimationFrame(f);
  })();
})();

try { await Promise.race([document.fonts.load('700 20px "Noto Sans TC"'), sleep(2500)]); } catch(e) {}

/* ============================================================
   狀態
   ============================================================ */
const VDIV = [0.05, 0.1, 0.2, 0.5, 1, 2, 5];
const TDIV = [1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2, 2e-2, 5e-2];
const RANGES = [1, 10, 100, 1000, 10000];
const WAVE_NAME = { sine: '正弦波', square: '方波', tri: '三角波' };

const S = {
  genA: { on: true, wave: 'sine', range: 1000, dial: 1.0, amp: 4, offset: 0, phase: 0 },
  genB: { on: true, wave: 'sine', range: 1000, dial: 1.0, amp: 2, offset: 0, phase: 90 },
  scope: { on: true, mode: 'CH1', vdiv1: 4, vdiv2: 4, tdiv: 7, pos1: 0, pos2: 0, trig: 0, cursors: null },
  audio: false, voice: true, autoplay: false,
  fan: 1, motor: true,
};
const freqOf = g => g.range * g.dial;
const fmtF = f => f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 2 : 3) + ' kHz' : f.toFixed(f >= 100 ? 1 : (f >= 10 ? 2 : 3)) + ' Hz';
const fmtT = t => t >= 1 ? (+t.toPrecision(3)) + ' s' : t >= 1e-3 ? (+(t * 1e3).toPrecision(3)) + ' ms' : (+(t * 1e6).toPrecision(3)) + ' μs';
const fmtV = v => v >= 1 ? v + ' V' : Math.round(v * 1000) + ' mV';
const rangeLabel = r => r >= 1000 ? '×' + (r / 1000) + 'k' : '×' + r;

function genValue(g, t) {
  if (!g.on) return 0;
  let ph = freqOf(g) * t + g.phase / 360;
  ph -= Math.floor(ph);
  let v;
  if (g.wave === 'sine') v = Math.sin(2 * Math.PI * ph);
  else if (g.wave === 'square') v = ph < 0.5 ? 1 : -1;
  else v = ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4;
  return v * g.amp / 2 + g.offset;
}
function findTrigger(g, L) {
  if (!g.on || g.amp <= 0) return null;
  const T = 1 / freqOf(g), n = 720, dt = T / n;
  let prev = genValue(g, 0);
  for (let i = 1; i <= n; i++) {
    const t = i * dt, v = genValue(g, t);
    if (prev < L && v >= L) return t - dt + (L - prev) / (v - prev || 1) * dt;
    prev = v;
  }
  return null;
}
function vrms(g) {
  if (!g.on) return 0;
  const k = g.wave === 'sine' ? Math.SQRT2 : g.wave === 'square' ? 1 : Math.sqrt(3);
  return (g.amp / 2) / k;
}
function ratioText(fx, fy) {
  for (let q = 1; q <= 6; q++) for (let p = 1; p <= 6; p++) {
    if (Math.abs(fy / fx - p / q) < 0.0004 * p / q) return q + ' : ' + p;
  }
  return null;
}

/* ============================================================
   Three.js 場景
   ============================================================ */
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.75 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xd7dfe6);
scene.fog = new THREE.Fog(0xd7dfe6, 14, 30);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.02, 80);
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true; orbit.dampingFactor = 0.08;
orbit.minDistance = 0.18; orbit.maxDistance = 9.5;
orbit.maxPolarAngle = Math.PI * 0.49;
orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
orbit.zoomSpeed = 1.1; orbit.rotateSpeed = 0.75;
const HOME = { p: V3(0.4, 2.55, 5.2), t: V3(0, 1.0, -0.3) };
camera.position.copy(HOME.p); orbit.target.copy(HOME.t);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = camera.aspect < 0.8 ? 68 : 50;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// 光源
scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c3cc, 1.25));
const sun = new THREE.DirectionalLight(0xfff3dd, 2.4);
sun.position.set(-9, 7, 2.5); sun.target.position.set(0, 0, 0);
sun.castShadow = true;
sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 1, far: 25 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
[[-3.2, -2], [3.2, -2], [-3.2, 2.6], [3.2, 2.6]].forEach(([x, z]) => {
  const pl = new THREE.PointLight(0xfff8ee, 9, 9, 1.6); pl.position.set(x, 3.3, z); scene.add(pl);
});

// 材質與幾何工具
const M = (color, rough = 0.6, metal = 0, extra = {}) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: rough, metalness: metal }, extra));
const MAT = {
  wall: M(0xeef0ec, 0.95), wallLow: M(0x9fb4c3, 0.9), ceil: M(0xf6f6f4, 1), epoxy: M(0x23272c, 0.35, 0.05),
  steel: M(0xc3c9cf, 0.35, 0.8), wood: M(0xb98b5c, 0.7), darkMetal: M(0x3b4047, 0.4, 0.6), black: M(0x151719, 0.5),
  white: M(0xf2f2f0, 0.6), glass: new THREE.MeshStandardMaterial({ color: 0xcfe8ff, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.35 }),
  chrome: M(0xdfe3e8, 0.18, 1), gold: M(0xd8b04c, 0.3, 1),
};
function mesh(geo, mat, parent, x = 0, y = 0, z = 0, cast = true, recv = true) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
  m.castShadow = cast; m.receiveShadow = recv; if (parent) parent.add(m); return m;
}
const box = (p, w, h, d, mat, x, y, z, cast = true) => mesh(new THREE.BoxGeometry(w, h, d), mat, p, x, y, z, cast);
const rbox = (p, w, h, d, mat, x, y, z, r = 0.01) => mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.2, h / 2.2, d / 2.2)), mat, p, x, y, z);
const cyl = (p, rt, rb, h, mat, x, y, z, seg = 24) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, p, x, y, z);
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); if (draw) draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { canvas: c, ctx, tex, w, h };
}
const FONT = '"Noto Sans TC", "Microsoft JhengHei", sans-serif';
const MONO = '"JetBrains Mono", Consolas, monospace';
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

// 物件登記（點擊 / 對焦用）
const OBJ = {};
function clickable(obj, name, desc, onClick) { obj.userData.info = { name, desc }; if (onClick) obj.userData.onClick = onClick; return obj; }

/* ============================================================
   建築：地板、牆、窗、門、天花板
   ============================================================ */
const ROOM = { x: 8, z: 6, h: 3.6 };
{
  const ft = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#c9cdc8'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      c.fillStyle = (i + j) % 2 ? '#d5d8d2' : '#c4c9c3'; c.fillRect(i * 256 + 2, j * 256 + 2, 252, 252);
      for (let k = 0; k < 60; k++) { c.fillStyle = `rgba(90,95,90,${Math.random() * 0.12})`; c.fillRect(i * 256 + Math.random() * 250, j * 256 + Math.random() * 250, 3, 3); }
    }
  });
  ft.tex.wrapS = ft.tex.wrapT = THREE.RepeatWrapping; ft.tex.repeat.set(8, 6);
  const floor = mesh(new THREE.PlaneGeometry(ROOM.x * 2, ROOM.z * 2), M(0xffffff, 0.55, 0, { map: ft.tex }), scene, 0, 0, 0, false, true);
  floor.rotation.x = -Math.PI / 2;
  const ceil = mesh(new THREE.PlaneGeometry(ROOM.x * 2, ROOM.z * 2), MAT.ceil, scene, 0, ROOM.h, 0, false, false);
  ceil.rotation.x = Math.PI / 2;
  // 天花板格線
  for (let x = -7; x <= 7; x += 1.2) box(scene, 0.02, 0.01, ROOM.z * 2, M(0xd9dbd8, 1), x, ROOM.h - 0.005, 0, false);
  // 牆
  const wall = (w, x, z, ry) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    mesh(new THREE.PlaneGeometry(w, ROOM.h - 1.0), MAT.wall, g, 0, 1.0 + (ROOM.h - 1.0) / 2, 0, false, true);
    mesh(new THREE.PlaneGeometry(w, 1.0), MAT.wallLow, g, 0, 0.5, 0, false, true);
    box(g, w, 0.05, 0.02, M(0x7d93a3, 0.7), 0, 1.0, 0.01, false);
    box(g, w, 0.1, 0.02, M(0x56636e, 0.7), 0, 0.05, 0.01, false);
    return g;
  };
  wall(ROOM.x * 2, 0, -ROOM.z, 0);          // 後牆
  wall(ROOM.x * 2, 0, ROOM.z, Math.PI);     // 前牆
  wall(ROOM.z * 2, -ROOM.x, 0, Math.PI / 2); // 左牆（窗）
  wall(ROOM.z * 2, ROOM.x, 0, -Math.PI / 2); // 右牆（門）

  // 窗戶
  const sky = canvasTex(512, 384, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#6fb2ec'); g.addColorStop(0.65, '#cfe7fa'); g.addColorStop(1, '#e8f3e0');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,.85)';
    [[90, 80, 50], [150, 70, 38], [330, 110, 44], [390, 100, 30]].forEach(([x, y, r]) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); });
    c.fillStyle = '#5f8a56';
    for (let x = 0; x < w; x += 26) { const r = 30 + Math.random() * 30; c.beginPath(); c.arc(x, h - 30, r, 0, 7); c.fill(); }
    c.fillStyle = '#8aa0a8'; c.fillRect(300, h - 150, 120, 150); c.fillStyle = '#a9bec6';
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) c.fillRect(310 + j * 28, h - 140 + i * 26, 18, 16);
  });
  [-3.5, 0, 3.5].forEach(z => {
    const g = new THREE.Group(); g.position.set(-ROOM.x + 0.02, 1.85, z); g.rotation.y = Math.PI / 2; scene.add(g);
    mesh(new THREE.PlaneGeometry(2.2, 1.6), new THREE.MeshBasicMaterial({ map: sky.tex, toneMapped: false }), g, 0, 0, 0.005, false, false);
    const fm = M(0xe9ecef, 0.4, 0.3);
    box(g, 2.3, 0.07, 0.08, fm, 0, 0.82, 0.03); box(g, 2.3, 0.07, 0.08, fm, 0, -0.82, 0.03);
    box(g, 0.07, 1.7, 0.08, fm, -1.13, 0, 0.03); box(g, 0.07, 1.7, 0.08, fm, 1.13, 0, 0.03);
    box(g, 0.04, 1.6, 0.05, fm, 0, 0, 0.03); box(g, 2.2, 0.04, 0.05, fm, 0, 0.2, 0.03);
    box(g, 2.4, 0.04, 0.2, M(0xdfe3e6, 0.5), 0, -0.86, 0.1);
  });
  // 門（可開關）
  const doorG = new THREE.Group(); doorG.position.set(ROOM.x - 0.02, 0, 4.2); doorG.rotation.y = -Math.PI / 2; scene.add(doorG);
  const fm = M(0x6d7680, 0.5, 0.4);
  box(doorG, 0.06, 2.2, 0.08, fm, -0.53, 1.1, 0.03); box(doorG, 0.06, 2.2, 0.08, fm, 0.53, 1.1, 0.03); box(doorG, 1.12, 0.06, 0.08, fm, 0, 2.2, 0.03);
  const hinge = new THREE.Group(); hinge.position.set(-0.5, 0, 0.04); doorG.add(hinge);
  const leaf = new THREE.Group(); hinge.add(leaf);
  rbox(leaf, 1.0, 2.15, 0.045, M(0x8a5a3b, 0.6), 0.5, 1.08, 0, 0.01);
  box(leaf, 0.3, 0.45, 0.05, MAT.glass, 0.5, 1.6, 0);
  cyl(leaf, 0.018, 0.018, 0.13, MAT.chrome, 0.9, 1.0, 0.06).rotation.z = Math.PI / 2;
  let doorOpen = false;
  clickable(leaf, '實驗室大門', '點一下可以開門或關門', () => {
    doorOpen = !doorOpen; gsap.to(hinge.rotation, { y: doorOpen ? 1.4 : 0, duration: 1.2, ease: 'power2.inOut' });
    toast(doorOpen ? '🚪 門打開了，記得實驗中保持走道暢通！' : '🚪 門關上了');
  });
  // 天花板燈
  [[-3.2, -2], [3.2, -2], [-3.2, 2.6], [3.2, 2.6], [0, -4.5], [0, 4.6]].forEach(([x, z]) => {
    box(scene, 1.25, 0.05, 0.36, M(0xd8dadc, 0.5, 0.4), x, ROOM.h - 0.03, z, false);
    mesh(new THREE.BoxGeometry(1.15, 0.012, 0.28), new THREE.MeshBasicMaterial({ color: 0xfffdf3 }), scene, x, ROOM.h - 0.06, z, false, false);
  });
}

/* ============================================================
   會動的物品：吊扇、時鐘
   ============================================================ */
const fan = new THREE.Group(); fan.position.set(0, ROOM.h, 1.4); scene.add(fan);
{
  cyl(fan, 0.012, 0.012, 0.42, MAT.darkMetal, 0, -0.21, 0);
  cyl(fan, 0.11, 0.13, 0.14, M(0xeeeeee, 0.4, 0.3), 0, -0.48, 0);
  const rot = new THREE.Group(); rot.position.y = -0.55; fan.add(rot); fan.userData.rot = rot;
  cyl(rot, 0.07, 0.07, 0.04, M(0xdddddd, 0.4, 0.3), 0, 0, 0);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group(); arm.rotation.y = i * Math.PI / 2; rot.add(arm);
    const b = box(arm, 0.62, 0.012, 0.14, M(0xa77d55, 0.6), 0.42, 0, 0); b.rotation.x = 0.18;
  }
  clickable(fan, '吊扇', '點擊切換風速（關 / 弱 / 強）', () => {
    S.fan = (S.fan + 1) % 3; toast('🌀 吊扇：' + ['關閉', '弱風', '強風'][S.fan]);
  });
}
const clockG = new THREE.Group(); clockG.position.set(3.4, 2.75, -ROOM.z + 0.03); scene.add(clockG);
{
  const face = canvasTex(256, 256, (c, w) => {
    c.fillStyle = '#fff'; c.beginPath(); c.arc(128, 128, 124, 0, 7); c.fill();
    c.strokeStyle = '#222'; c.lineWidth = 8; c.stroke();
    c.fillStyle = '#222'; c.font = `700 30px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let i = 1; i <= 12; i++) { const a = i / 12 * Math.PI * 2; c.fillText(i, 128 + Math.sin(a) * 92, 128 - Math.cos(a) * 92); }
    for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2, r1 = i % 5 ? 112 : 104; c.lineWidth = i % 5 ? 2 : 4; c.beginPath(); c.moveTo(128 + Math.sin(a) * r1, 128 - Math.cos(a) * r1); c.lineTo(128 + Math.sin(a) * 118, 128 - Math.cos(a) * 118); c.stroke(); }
  });
  const rim = cyl(clockG, 0.27, 0.27, 0.05, M(0x333a42, 0.4, 0.5), 0, 0, 0.02, 40); rim.rotation.x = Math.PI / 2;
  mesh(new THREE.CircleGeometry(0.25, 40), M(0xffffff, 0.8, 0, { map: face.tex }), clockG, 0, 0, 0.047);
  const hand = (len, wid, col, z) => { const g = new THREE.BoxGeometry(wid, len, 0.006); g.translate(0, len / 2 - 0.02, 0); const m = mesh(g, M(col, 0.5), clockG, 0, 0, z, false); return m; };
  clockG.userData.h = hand(0.13, 0.016, 0x111111, 0.055);
  clockG.userData.m = hand(0.2, 0.011, 0x111111, 0.062);
  clockG.userData.s = hand(0.21, 0.004, 0xd02020, 0.069);
  clickable(clockG, '時鐘', '點擊聽現在時間', () => {
    const d = new Date(); speak(`現在時間是 ${d.getHours()} 點 ${d.getMinutes()} 分。實驗要注意時間分配喔！`, 'teacher');
  });
}

/* ============================================================
   白板、海報、牆面螢幕
   ============================================================ */
{
  const wb = new THREE.Group(); wb.position.set(0, 1.85, -ROOM.z + 0.04); scene.add(wb);
  const t = canvasTex(1800, 700, (c, w, h) => {
    c.fillStyle = '#fbfcfd'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1d3c8f'; c.font = `900 64px ${FONT}`; c.fillText('函數波產生器與示波器', 60, 100);
    c.fillStyle = '#b3261e'; c.font = `700 30px ${FONT}`; c.fillText('高一物理 · 電訊號的觀察與測量', 64, 150);
    c.fillStyle = '#222'; c.font = `700 44px ${FONT}`;
    ['① Vpp = 垂直格數 × VOLTS/DIV', '② T = 水平格數 × TIME/DIV', '③ f = 1 / T', '④ 李賽氏：fy : fx = 水平切點 : 垂直切點'].forEach((s, i) => c.fillText(s, 64, 250 + i * 78));
    c.strokeStyle = '#1b7a3c'; c.lineWidth = 6; c.beginPath();
    for (let x = 0; x <= 560; x += 4) { const y = 470 + 120 * Math.sin(x / 560 * Math.PI * 4); x ? c.lineTo(1150 + x, y) : c.moveTo(1150 + x, y); } c.stroke();
    c.strokeStyle = '#555'; c.lineWidth = 3; c.beginPath(); c.moveTo(1150, 470); c.lineTo(1730, 470); c.moveTo(1150, 330); c.lineTo(1150, 610); c.stroke();
    c.strokeStyle = '#b3261e'; c.setLineDash([12, 10]); c.beginPath(); c.moveTo(1150, 350); c.lineTo(1430, 350); c.moveTo(1150, 590); c.lineTo(1430, 590); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#b3261e'; c.font = `700 34px ${FONT}`; c.fillText('Vpp', 1440, 480);
    c.strokeStyle = '#7a4bc4'; c.lineWidth = 5; c.beginPath();
    for (let i = 0; i <= 200; i++) { const a = i / 200 * Math.PI * 2; const x = 1450 + 130 * Math.sin(a), y = 170 + 90 * Math.sin(2 * a); i ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke();
    c.fillStyle = '#7a4bc4'; c.font = `700 30px ${FONT}`; c.fillText('1 : 2', 1610, 120);
  });
  box(wb, 3.75, 1.5, 0.04, M(0xb9c0c7, 0.3, 0.7), 0, 0, 0);
  mesh(new THREE.PlaneGeometry(3.6, 1.4), M(0xffffff, 0.35, 0, { map: t.tex }), wb, 0, 0, 0.022, false);
  box(wb, 3.0, 0.04, 0.1, M(0xb9c0c7, 0.3, 0.7), 0, -0.77, 0.05);
  [[-0.6, 0xd03030], [-0.45, 0x2050d0], [-0.3, 0x208040]].forEach(([x, col]) => { cyl(wb, 0.012, 0.012, 0.13, M(col, 0.5), x, -0.74, 0.06).rotation.z = Math.PI / 2; });
  clickable(wb, '白板', '寫著今天的重要公式');
  OBJ.board = wb;

  const poster = (x, y, z, ry, w, h, draw, name) => {
    const t = canvasTex(Math.round(w * 600), Math.round(h * 600), draw);
    const m = mesh(new THREE.PlaneGeometry(w, h), M(0xffffff, 0.7, 0, { map: t.tex }), scene, x, y, z, false); m.rotation.y = ry;
    clickable(m, name, '');
    return m;
  };
  poster(3.4, 1.55, -ROOM.z + 0.02, 0, 0.9, 1.15, (c, w, h) => {
    c.fillStyle = '#fff6d8'; c.fillRect(0, 0, w, h); c.fillStyle = '#c62828'; c.fillRect(0, 0, w, 110);
    c.fillStyle = '#fff'; c.font = `900 52px ${FONT}`; c.fillText('實驗室安全守則', 40, 75);
    c.fillStyle = '#333'; c.font = `500 30px ${FONT}`;
    ['1. 插拔電源前，雙手保持乾燥', '2. 先接線、再開電源', '3. 輸出振幅由小慢慢調大', '4. 不可將輸出端短路', '5. 實驗結束：關電源、收線', '6. 儀器異常立即告知老師'].forEach((s, i) => c.fillText(s, 40, 180 + i * 72));
  }, '安全守則海報');
  const pz = poster(ROOM.x - 0.02, 1.75, -1.4, -Math.PI / 2, 1.3, 0.95, (c, w, h) => {
    c.fillStyle = '#0f2233'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd84d'; c.font = `900 50px ${FONT}`; c.fillText('示波器小抄', 40, 75);
    c.fillStyle = '#d7e6f3'; c.font = `500 30px ${FONT}`;
    ['VOLTS/DIV ↓ → 波形變高', 'TIME/DIV ↓ → 波形變寬', '波形亂跑 → 調 TRIGGER', 'X-Y 模式 → 李賽氏圖形', 'AUTO → 自動找到波形'].forEach((s, i) => c.fillText(s, 40, 150 + i * 70));
    c.strokeStyle = '#4de1ff'; c.lineWidth = 4; c.beginPath();
    for (let i = 0; i <= 200; i++) { const a = i / 200 * Math.PI * 2; const x = 640 + 100 * Math.sin(a), y = 330 + 100 * Math.sin(a + Math.PI / 2); i ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke();
  }, '示波器小抄海報');
}

// 牆面大螢幕（即時儀表板）
const wallTV = canvasTex(1024, 576);
{
  const g = new THREE.Group(); g.position.set(-4.1, 2.05, -ROOM.z + 0.06); scene.add(g);
  rbox(g, 1.72, 1.0, 0.06, M(0x15181c, 0.3, 0.4), 0, 0, 0, 0.015);
  mesh(new THREE.PlaneGeometry(1.64, 0.92), new THREE.MeshBasicMaterial({ map: wallTV.tex, toneMapped: false }), g, 0, 0, 0.032, false);
  box(g, 0.1, 0.25, 0.08, M(0x333, 0.4, 0.5), 0, 0, -0.05);
  clickable(g, '即時數據儀表板', '同步顯示產生器與示波器的量測數據', () => speak(hudSpeech(), 'teacher'));
  OBJ.tv = g;
}

/* ============================================================
   家具：實驗桌、椅子、櫃子
   ============================================================ */
function makeBench(x, z, w, d) {
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  box(g, w, 0.04, d, MAT.epoxy, 0, 0.88, 0);
  const cabM = M(0xdfe4e8, 0.6, 0.15);
  box(g, w - 0.06, 0.78, d - 0.12, cabM, 0, 0.45, -0.03);
  box(g, w - 0.06, 0.08, d - 0.16, M(0x4a5058, 0.7), 0, 0.04, -0.03);
  const n = Math.max(2, Math.round(w / 0.7));
  for (let i = 0; i < n; i++) {
    const cx = -w / 2 + 0.03 + (w - 0.06) * (i + 0.5) / n;
    box(g, (w - 0.06) / n - 0.02, 0.32, 0.01, M(0xcfd6dc, 0.55, 0.2), cx, 0.66, d / 2 - 0.085);
    box(g, 0.14, 0.02, 0.025, MAT.chrome, cx, 0.74, d / 2 - 0.07);
    box(g, (w - 0.06) / n - 0.02, 0.36, 0.01, M(0xcfd6dc, 0.55, 0.2), cx, 0.27, d / 2 - 0.085);
  }
  // 桌後電源插座軌
  box(g, w * 0.9, 0.06, 0.05, M(0xe6e6e6, 0.5), 0, 0.93, -d / 2 + 0.05);
  for (let i = 0; i < 6; i++) box(g, 0.035, 0.03, 0.005, M(0x333, 0.5), -w * 0.4 + i * w * 0.16, 0.93, -d / 2 + 0.077);
  return g;
}
function makeStool(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  cyl(g, 0.17, 0.17, 0.05, M(0x2d5b8a, 0.6), 0, 0.62, 0, 24);
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; const l = cyl(g, 0.012, 0.012, 0.63, MAT.chrome, Math.cos(a) * 0.12, 0.31, Math.sin(a) * 0.12, 8); l.rotation.set(Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12); }
  const ring = mesh(new THREE.TorusGeometry(0.13, 0.008, 6, 24), MAT.chrome, g, 0, 0.22, 0); ring.rotation.x = Math.PI / 2;
  return g;
}
const mainBench = makeBench(0, 0, 2.8, 1.0);
clickable(mainBench, '主實驗桌', '函數波產生器 A、B、示波器、三用電表與喇叭都在這裡');
OBJ.bench = mainBench;
const leftBench = makeBench(-4.3, 0.5, 2.0, 0.8);
const rightBench = makeBench(4.3, 0.5, 2.0, 0.8);
makeBench(5.7, -3.6, 2.2, 0.8).rotation.y = -Math.PI / 2;
[[-1.0, 0.95], [1.0, 0.95], [-4.8, 1.35], [-3.8, 1.35], [4.8, 1.35], [3.8, 1.35]].forEach(([x, z]) => makeStool(x, z));
// 水槽
{
  const g = new THREE.Group(); g.position.set(ROOM.x - 0.45, 0, -3.6); scene.add(g);
  box(g, 0.55, 0.04, 0.45, M(0x777f86, 0.25, 0.8), 0, 0.905, 0);
  const tap = new THREE.Group(); tap.position.set(0.18, 0.92, 0); g.add(tap);
  cyl(tap, 0.015, 0.015, 0.3, MAT.chrome, 0, 0.15, 0);
  const arc = mesh(new THREE.TorusGeometry(0.08, 0.013, 8, 16, Math.PI), MAT.chrome, tap, -0.08, 0.3, 0); arc.rotation.y = 0;
  clickable(g, '洗手槽', '實驗後記得洗手');
}
// 鐵架與櫃子
{
  const sh = new THREE.Group(); sh.position.set(-6.7, 0, -ROOM.z + 0.3); scene.add(sh);
  const pm = M(0x8592a0, 0.5, 0.6);
  [[-0.8, -0.18], [0.8, -0.18], [-0.8, 0.18], [0.8, 0.18]].forEach(([x, z]) => box(sh, 0.04, 2.2, 0.04, pm, x, 1.1, z));
  const cols = [0xe25d4d, 0x4d7fe2, 0xf2c04b, 0x52b36d, 0x9f6bd6, 0xe08a3c];
  for (let i = 0; i < 5; i++) {
    const y = 0.15 + i * 0.5; box(sh, 1.64, 0.025, 0.4, pm, 0, y, 0);
    let x = -0.72;
    while (x < 0.7) {
      const t = Math.random();
      if (t < 0.45) { const w = 0.15 + Math.random() * 0.2, h = 0.12 + Math.random() * 0.22; box(sh, w, h, 0.3, M(cols[(Math.random() * 6) | 0], 0.7), x + w / 2, y + h / 2 + 0.013, 0); x += w + 0.04; }
      else if (t < 0.8) { const h = 0.12 + Math.random() * 0.12; cyl(sh, 0.04, 0.045, h, MAT.glass, x + 0.05, y + h / 2 + 0.013, 0, 16); x += 0.12; }
      else { const r = mesh(new THREE.TorusGeometry(0.06, 0.025, 10, 20), M(0xb87333, 0.35, 0.9), sh, x + 0.09, y + 0.07, 0); x += 0.2; }
    }
  }
  clickable(sh, '器材架', '存放電阻、電容、線圈、燒杯等實驗器材');
  // 玻璃櫃
  const gc = new THREE.Group(); gc.position.set(6.6, 0, -ROOM.z + 0.3); scene.add(gc);
  box(gc, 1.4, 2.0, 0.42, M(0xe8ebee, 0.5, 0.2), 0, 1.0, -0.02);
  box(gc, 1.32, 1.1, 0.01, MAT.glass, 0, 1.4, 0.2);
  for (let i = 0; i < 3; i++) box(gc, 1.3, 0.02, 0.36, MAT.white, 0, 0.95 + i * 0.36, 0);
  for (let i = 0; i < 9; i++) cyl(gc, 0.03, 0.035, 0.14, MAT.glass, -0.55 + (i % 5) * 0.27, 1.05 + Math.floor(i / 5) * 0.36, 0, 12);
  clickable(gc, '玻璃器材櫃', '易碎器材請小心拿取');
  // 滅火器
  const fe = new THREE.Group(); fe.position.set(ROOM.x - 0.25, 0, 2.6); scene.add(fe);
  cyl(fe, 0.08, 0.08, 0.5, M(0xd01e1e, 0.35, 0.2), 0, 0.3, 0);
  cyl(fe, 0.03, 0.04, 0.08, MAT.black, 0, 0.59, 0);
  box(fe, 0.12, 0.02, 0.03, MAT.black, 0.03, 0.64, 0);
  clickable(fe, '滅火器', '電器火災請先切斷電源，再使用滅火器');
  // 垃圾桶
  cyl(scene, 0.17, 0.14, 0.45, M(0x3c7a55, 0.6), -7.4, 0.225, 4.8);
}

/* ============================================================
   儀器建構器（前面板 = 畫布貼圖 + 真實 3D 旋鈕 / 按鍵 / 接頭）
   ============================================================ */
const CTRL = {};
const DISP = {};
const knobAngle = frac => (0.75 - frac * 1.5) * Math.PI;

function buildInstrument(def) {
  const { w, h, d } = def;
  const g = new THREE.Group(); g.name = def.id;
  const body = rbox(g, w, h, d, M(def.body, 0.5, 0.15), 0, h / 2 + 0.008, 0, 0.012);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => box(g, 0.03, 0.008, 0.03, MAT.black, sx * (w / 2 - 0.03), 0.004, sz * (d / 2 - 0.03)));
  const pw = w * 0.96, ph = h * 0.92, cy = h / 2 + 0.008, pz = d / 2 + 0.0012;
  const PW = 1024, PH = Math.round(1024 * ph / pw), pxm = PW / pw;
  const fs = def.fs || 18;
  const panel = canvasTex(PW, PH, (c) => {
    c.fillStyle = def.panel; c.fillRect(0, 0, PW, PH);
    const gr = c.createLinearGradient(0, 0, 0, PH); gr.addColorStop(0, 'rgba(255,255,255,.07)'); gr.addColorStop(1, 'rgba(0,0,0,.08)');
    c.fillStyle = gr; c.fillRect(0, 0, PW, PH);
    if (def.decorate) def.decorate(c, PW, PH, pxm);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const ct of def.controls) {
      const x = ct.u * PW, y = ct.v * PH;
      c.fillStyle = def.ink || '#e9eef2'; c.strokeStyle = def.ink || '#e9eef2';
      c.font = `700 ${ct.fs || fs}px ${FONT}`;
      if (ct.type === 'knob') {
        const rp = ct.r * pxm;
        c.lineWidth = 2;
        for (let i = 0; i <= 10; i++) {
          const a = (-135 + i * 27) * Math.PI / 180, r1 = rp * 1.32, r2 = rp * (i % 5 ? 1.48 : 1.58);
          c.beginPath(); c.moveTo(x + Math.sin(a) * r1, y - Math.cos(a) * r1); c.lineTo(x + Math.sin(a) * r2, y - Math.cos(a) * r2); c.stroke();
        }
        if (ct.label) c.fillText(ct.label, x, y + rp * 1.62 + (ct.fs || fs) * 0.75);
      } else if (ct.type === 'button') {
        if (ct.label) c.fillText(ct.label, x, y + (ct.bh || 0.014) / 2 * pxm + (ct.fs || fs) * 0.85);
      } else if (ct.type === 'bnc') {
        c.beginPath(); c.arc(x, y, 0.0135 * pxm, 0, 7); c.lineWidth = 3; c.stroke();
        if (ct.label) c.fillText(ct.label, x, y + 0.0135 * pxm + (ct.fs || fs) * 0.9);
      }
    }
  });
  mesh(new THREE.PlaneGeometry(pw, ph), M(0xffffff, 0.55, 0.05, { map: panel.tex }), g, 0, cy, pz, false);
  const toLocal = (u, v) => V3((u - 0.5) * pw, (0.5 - v) * ph + cy, pz);

  for (const dsp of def.displays || []) {
    const dw = (dsp.u2 - dsp.u1) * pw, dh = (dsp.v2 - dsp.v1) * ph;
    const c = toLocal((dsp.u1 + dsp.u2) / 2, (dsp.v1 + dsp.v2) / 2);
    box(g, dw + 0.012, dh + 0.012, 0.006, M(0x0b0c0e, 0.4), c.x, c.y, c.z + 0.001, false);
    const ct = canvasTex(dsp.cw, dsp.ch);
    const m = mesh(new THREE.PlaneGeometry(dw, dh), new THREE.MeshBasicMaterial({ map: ct.tex, toneMapped: false }), g, c.x, c.y, c.z + 0.0045, false, false);
    if (dsp.glass) mesh(new THREE.PlaneGeometry(dw, dh), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.08, clearcoat: 1 }), g, c.x, c.y, c.z + 0.0055, false, false);
    DISP[dsp.id] = Object.assign(ct, { mesh: m });
    clickable(m, dsp.name, dsp.desc);
    OBJ[dsp.id] = m;
  }
  for (const ct of def.controls) {
    const o = makeControl(ct);
    o.position.copy(toLocal(ct.u, ct.v));
    g.add(o);
    CTRL[ct.id] = Object.assign(ct, { obj: o, inst: def.id, z0: o.position.z });
    OBJ[ct.id] = o;
  }
  if (def.extra) def.extra(g, toLocal);
  clickable(body, def.name, def.desc);
  OBJ[def.id] = g;
  return g;
}

function makeControl(ct) {
  const g = new THREE.Group();
  g.userData.ctrl = ct.id;
  if (ct.type === 'knob') {
    const r = ct.r;
    const base = cyl(g, r * 1.22, r * 1.22, 0.003, M(0x2a2d31, 0.5, 0.3), 0, 0, 0.0015, 32); base.rotation.x = Math.PI / 2;
    const spin = new THREE.Group(); g.add(spin); ct.spin = spin;
    const k = cyl(spin, r * 0.9, r, 0.018, M(ct.color || 0x2b2e33, 0.42, 0.15), 0, 0, 0.012, 28); k.rotation.x = Math.PI / 2;
    const ridge = mesh(new THREE.TorusGeometry(r * 0.97, r * 0.06, 6, 28), M(0x1a1c1f, 0.5), spin, 0, 0, 0.006); ridge.castShadow = false;
    const cap = mesh(new THREE.CircleGeometry(r * 0.78, 28), M(ct.cap || 0x9aa3ad, 0.3, 0.8), spin, 0, 0, 0.0215, false);
    box(spin, r * 0.16, r * 0.7, 0.003, M(0xffffff, 0.4, 0, { emissive: 0x333333 }), 0, r * 0.42, 0.023, false);
  } else if (ct.type === 'button') {
    const bw = ct.bw || 0.022, bh = ct.bh || 0.014;
    rbox(g, bw, bh, 0.01, M(ct.color || 0xd9dde1, 0.45, 0.05), 0, 0, 0.005, 0.0025);
    if (ct.sym) {
      const t = canvasTex(128, 80, (c) => { c.fillStyle = '#' + new THREE.Color(ct.color || 0xd9dde1).getHexString(); c.fillRect(0, 0, 128, 80); c.fillStyle = ct.symColor || '#1d2329'; c.font = `900 ${ct.symSize || 52}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(ct.sym, 64, 42); });
      mesh(new THREE.PlaneGeometry(bw * 0.86, bh * 0.82), new THREE.MeshStandardMaterial({ map: t.tex, roughness: 0.5 }), g, 0, 0, 0.0102, false);
    }
    if (ct.led) {
      const lm = new THREE.MeshBasicMaterial({ color: 0x331111 });
      mesh(new THREE.SphereGeometry(0.0028, 10, 8), lm, g, 0, bh / 2 + 0.0065, 0.002, false);
      ct.ledMat = lm;
    }
  } else if (ct.type === 'bnc') {
    const b = cyl(g, 0.0085, 0.0095, 0.016, MAT.chrome, 0, 0, 0.008, 20); b.rotation.x = Math.PI / 2;
    const ins = mesh(new THREE.CircleGeometry(0.0055, 20), M(0xf0efe8, 0.6), g, 0, 0, 0.0162, false);
    const pin = cyl(g, 0.0012, 0.0012, 0.006, MAT.gold, 0, 0, 0.018, 8); pin.rotation.x = Math.PI / 2;
    [-1, 1].forEach(s => box(g, 0.003, 0.003, 0.003, MAT.chrome, s * 0.0095, 0, 0.012, false));
  }
  return g;
}

/* ---------- 函數波產生器 ---------- */
function genDef(K, letter, color) {
  const G = () => S[K];
  const ctrls = [
    { id: K + '_pwr', type: 'button', u: 0.935, v: 0.2, color: 0xc8302c, bw: 0.026, bh: 0.016, label: 'POWER', led: () => G().on, ledColor: 0x30ff70,
      name: `產生器 ${letter} 電源鍵`, desc: '按下開啟或關閉產生器電源。', act: () => setGen(K, { on: !G().on }) },
    ...['sine', 'square', 'tri'].map((wv, i) => ({ id: `${K}_${wv}`, type: 'button', u: 0.47 + i * 0.085, v: 0.27, sym: ['∿', '⊓', '△'][i], label: ['SINE', 'SQUARE', 'TRI'][i], fs: 15,
      led: () => G().wave === wv, ledColor: 0x4dff88, name: `波形選擇：${WAVE_NAME[wv]}`, desc: `把輸出切換成${WAVE_NAME[wv]}。`, act: () => setGen(K, { wave: wv }) })),
    ...RANGES.map((r, i) => ({ id: `${K}_r${r}`, type: 'button', u: 0.07 + i * 0.072, v: 0.75, bw: 0.019, bh: 0.012, label: rangeLabel(r), fs: 15, color: 0x8e99a5,
      led: () => G().range === r, ledColor: 0xffc23d, name: `頻率範圍鍵 ${rangeLabel(r)}`, desc: `頻率 = 旋鈕刻度 × ${r} Hz。`, act: () => setGen(K, { range: r }) })),
    { id: K + '_freq', type: 'knob', u: 0.78, v: 0.38, r: 0.021, label: 'FREQUENCY', cap: 0xd9b45a, name: `產生器 ${letter} 頻率旋鈕`,
      desc: '細調頻率刻度（0.1 ~ 2.0），輸出頻率 = 刻度 × 範圍檔位。', get: () => (G().dial - 0.1) / 1.9,
      step: dir => setGen(K, { dial: clamp(Math.round((G().dial + dir * 0.1) * 10) / 10, 0.1, 2.0) }), text: () => `刻度 ${G().dial.toFixed(2)} → ${fmtF(freqOf(G()))}` },
    { id: K + '_amp', type: 'knob', u: 0.49, v: 0.72, r: 0.014, label: 'AMPLITUDE', fs: 15, name: `產生器 ${letter} 振幅旋鈕`,
      desc: '調整輸出電壓大小（峰對峰值 Vpp，0 ~ 10 V）。', get: () => G().amp / 10,
      step: dir => setGen(K, { amp: clamp(Math.round((G().amp + dir * 0.5) * 10) / 10, 0, 10) }), text: () => G().amp.toFixed(1) + ' Vpp' },
    { id: K + '_ofs', type: 'knob', u: 0.635, v: 0.72, r: 0.014, label: 'OFFSET', fs: 15, name: `產生器 ${letter} 直流偏壓旋鈕`,
      desc: '在訊號上加上直流電壓，使波形上下平移（−5 ~ +5 V）。', get: () => (G().offset + 5) / 10,
      step: dir => setGen(K, { offset: clamp(Math.round((G().offset + dir * 0.5) * 10) / 10, -5, 5) }), text: () => (G().offset >= 0 ? '+' : '') + G().offset.toFixed(1) + ' V' },
    { id: K + '_out', type: 'bnc', u: 0.9, v: 0.72, label: 'OUTPUT', fs: 15, name: `產生器 ${letter} 輸出端（BNC）`,
      desc: `訊號從這裡輸出，經同軸電纜送到示波器 ${letter === 'A' ? 'CH1' : 'CH2'}。` },
  ];
  return {
    id: K, name: `函數波產生器 ${letter}`, desc: '可輸出正弦波、方波、三角波，並調整頻率、振幅與偏壓',
    w: 0.46, h: 0.16, d: 0.34, body: 0xd7dbe0, panel: '#2c3440', fs: 17,
    controls: ctrls,
    displays: [{ id: K + '_lcd', u1: 0.035, v1: 0.1, u2: 0.385, v2: 0.55, cw: 512, ch: 208, glass: true, name: `產生器 ${letter} 顯示幕`, desc: '顯示輸出頻率、波形與振幅' }],
    decorate: (c, W, H) => {
      c.fillStyle = '#c9d3dd'; c.font = `700 17px ${FONT}`; c.textAlign = 'left';
      c.fillText('FUNCTION GENERATOR  FG-2026', W * 0.44, H * 0.08);
      c.fillText('RANGE (Hz)', W * 0.04, H * 0.62);
      c.fillStyle = color; c.fillRect(W - 34, 0, 34, H);
      c.fillStyle = '#111'; c.font = `900 30px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(letter, W - 17, H * 0.55);
      c.strokeStyle = 'rgba(255,255,255,.25)'; c.lineWidth = 2; rr(c, W * 0.42, H * 0.13, W * 0.28, H * 0.33, 10); c.stroke();
      c.textBaseline = 'alphabetic';
    },
  };
}

/* ---------- 示波器 ---------- */
function scopeDef() {
  const SC = () => S.scope;
  const modeBtn = (m, u, lab) => ({ id: 'sc_' + m.toLowerCase().replace('-', ''), type: 'button', u, v: 0.09, label: lab, fs: 15, bw: 0.024, bh: 0.013,
    led: () => SC().mode === m, ledColor: 0x4dff88, name: `模式鍵：${lab}`,
    desc: { CH1: '只顯示 CH1 通道的波形。', CH2: '只顯示 CH2 通道的波形。', DUAL: '同時顯示 CH1 與 CH2 兩個波形，方便比較。', XY: 'CH1 控制水平、CH2 控制垂直，用來觀察李賽氏圖形。' }[m],
    act: () => setScope({ mode: m }) });
  return {
    id: 'scope', name: '雙軌示波器', desc: '把電壓隨時間的變化畫在螢幕上',
    w: 0.62, h: 0.34, d: 0.46, body: 0x5d6873, panel: '#d9dee3', ink: '#1f2a35', fs: 16,
    displays: [{ id: 'sc_screen', u1: 0.035, v1: 0.06, u2: 0.52, v2: 0.8, cw: 640, ch: 512, glass: true, name: '示波器螢幕', desc: '水平 10 格、垂直 8 格；縱軸是電壓、橫軸是時間' }],
    controls: [
      { id: 'sc_pwr', type: 'button', u: 0.06, v: 0.9, color: 0x2f3a46, bw: 0.026, bh: 0.016, label: 'POWER', fs: 14, led: () => SC().on, name: '示波器電源鍵', desc: '開啟或關閉示波器。', act: () => setScope({ on: !SC().on }) },
      { id: 'sc_inten', type: 'knob', u: 0.19, v: 0.88, r: 0.009, label: 'INTEN', fs: 12, name: '亮度旋鈕 INTENSITY', desc: '調整光跡亮度（本模擬為裝飾）。', get: () => 0.6, step: () => {}, text: () => '亮度 60%' },
      { id: 'sc_focus', type: 'knob', u: 0.28, v: 0.88, r: 0.009, label: 'FOCUS', fs: 12, name: '聚焦旋鈕 FOCUS', desc: '調整光跡粗細清晰度（本模擬為裝飾）。', get: () => 0.5, step: () => {}, text: () => '清晰' },
      modeBtn('CH1', 0.6, 'CH1'), modeBtn('CH2', 0.67, 'CH2'), modeBtn('DUAL', 0.74, 'DUAL'), modeBtn('XY', 0.81, 'X-Y'),
      { id: 'sc_auto', type: 'button', u: 0.925, v: 0.09, label: 'AUTO', fs: 15, color: 0x3c8de0, bw: 0.026, bh: 0.014, name: 'AUTO 自動設定鍵', desc: '自動選擇合適的 VOLTS/DIV、TIME/DIV 與觸發準位。', act: () => autoSet() },
      { id: 'sc_vdiv1', type: 'knob', u: 0.63, v: 0.37, r: 0.02, color: 0x1d2229, cap: 0xffd84d, label: 'VOLTS/DIV CH1', fs: 14, name: 'CH1 垂直靈敏度 VOLTS/DIV',
        desc: '每一格代表幾伏特。數值越小，波形越高。', get: () => SC().vdiv1 / (VDIV.length - 1), step: dir => setScope({ vdiv1: clamp(SC().vdiv1 + dir, 0, VDIV.length - 1) }), text: () => fmtV(VDIV[SC().vdiv1]) + ' / 格' },
      { id: 'sc_vdiv2', type: 'knob', u: 0.79, v: 0.37, r: 0.02, color: 0x1d2229, cap: 0x4de1ff, label: 'VOLTS/DIV CH2', fs: 14, name: 'CH2 垂直靈敏度 VOLTS/DIV',
        desc: '每一格代表幾伏特。數值越小，波形越高。', get: () => SC().vdiv2 / (VDIV.length - 1), step: dir => setScope({ vdiv2: clamp(SC().vdiv2 + dir, 0, VDIV.length - 1) }), text: () => fmtV(VDIV[SC().vdiv2]) + ' / 格' },
      { id: 'sc_tdiv', type: 'knob', u: 0.925, v: 0.37, r: 0.021, color: 0x1d2229, cap: 0xffffff, label: 'TIME/DIV', fs: 14, name: '水平掃描 TIME/DIV',
        desc: '每一格代表多少時間。數值越小，波形被拉得越寬。', get: () => SC().tdiv / (TDIV.length - 1), step: dir => setScope({ tdiv: clamp(SC().tdiv + dir, 0, TDIV.length - 1) }), text: () => fmtT(TDIV[SC().tdiv]) + ' / 格' },
      { id: 'sc_pos1', type: 'knob', u: 0.63, v: 0.635, r: 0.011, label: 'POSITION 1', fs: 13, name: 'CH1 垂直位置 POSITION', desc: '把 CH1 波形上下移動，方便對齊格線。',
        get: () => (SC().pos1 + 4) / 8, step: dir => setScope({ pos1: clamp(Math.round((SC().pos1 + dir * 0.5) * 10) / 10, -4, 4) }), text: () => (SC().pos1 >= 0 ? '+' : '') + SC().pos1.toFixed(1) + ' 格' },
      { id: 'sc_pos2', type: 'knob', u: 0.79, v: 0.635, r: 0.011, label: 'POSITION 2', fs: 13, name: 'CH2 垂直位置 POSITION', desc: '把 CH2 波形上下移動，方便對齊格線。',
        get: () => (SC().pos2 + 4) / 8, step: dir => setScope({ pos2: clamp(Math.round((SC().pos2 + dir * 0.5) * 10) / 10, -4, 4) }), text: () => (SC().pos2 >= 0 ? '+' : '') + SC().pos2.toFixed(1) + ' 格' },
      { id: 'sc_trig', type: 'knob', u: 0.925, v: 0.635, r: 0.013, color: 0x6b2a2a, cap: 0xff8a7a, label: 'TRIG LEVEL', fs: 13, name: '觸發準位 TRIGGER LEVEL',
        desc: '設定示波器從哪個電壓開始描繪。準位要在波形範圍內，波形才會穩定。', get: () => (SC().trig + 6) / 12,
        step: dir => setScope({ trig: clamp(Math.round((SC().trig + dir * 0.5) * 10) / 10, -6, 6) }), text: () => (SC().trig >= 0 ? '+' : '') + SC().trig.toFixed(1) + ' V' },
      { id: 'sc_in1', type: 'bnc', u: 0.63, v: 0.87, label: 'CH1  X', fs: 14, name: 'CH1 輸入端', desc: '接收產生器 A 的訊號（紅色電纜）。X-Y 模式時當作水平 X 軸。' },
      { id: 'sc_in2', type: 'bnc', u: 0.79, v: 0.87, label: 'CH2  Y', fs: 14, name: 'CH2 輸入端', desc: '接收產生器 B 的訊號（藍色電纜）。X-Y 模式時當作垂直 Y 軸。' },
      { id: 'sc_ext', type: 'bnc', u: 0.925, v: 0.87, label: 'EXT TRIG', fs: 13, name: '外部觸發輸入', desc: '可接入外部觸發訊號（本課程不使用）。' },
    ],
    decorate: (c, W, H) => {
      c.strokeStyle = '#7b8794'; c.lineWidth = 2; c.fillStyle = '#4c5866'; c.font = `700 15px ${FONT}`; c.textAlign = 'left';
      const sec = (x1, y1, x2, y2, t) => { rr(c, x1 * W, y1 * H, (x2 - x1) * W, (y2 - y1) * H, 10); c.stroke(); c.fillStyle = '#d9dee3'; c.fillRect(x1 * W + 12, y1 * H - 9, c.measureText(t).width + 12, 18); c.fillStyle = '#4c5866'; c.fillText(t, x1 * W + 18, y1 * H + 5); };
      sec(0.565, 0.2, 0.855, 0.76, 'VERTICAL'); sec(0.87, 0.2, 0.985, 0.52, 'HORIZ'); sec(0.87, 0.53, 0.985, 0.76, 'TRIGGER'); sec(0.565, 0.025, 0.985, 0.175, 'MODE');
      c.fillStyle = '#1f2a35'; c.font = `900 19px ${FONT}`; c.fillText('DUAL TRACE OSCILLOSCOPE  OS-620', W * 0.36, H * 0.91);
      c.fillStyle = '#6b7783'; c.font = `500 14px ${FONT}`; c.fillText('20 MHz · 2 CH', W * 0.36, H * 0.955);
    },
    extra: (g) => {
      const hd = new THREE.Group(); hd.position.set(0, 0.35, 0); g.add(hd);
      [-1, 1].forEach(s => box(hd, 0.02, 0.03, 0.03, M(0x2b3138, 0.5), s * 0.26, 0, 0.1));
      box(hd, 0.54, 0.018, 0.03, M(0x2b3138, 0.5), 0, 0.022, 0.1);
      // 散熱孔
      for (let i = 0; i < 10; i++) box(g, 0.003, 0.12, 0.25, M(0x30363c, 0.7), -0.312, 0.17, -0.1 + (i % 2) * 0.0, false).position.z = -0.17 + i * 0.03;
    },
  };
}

const genA = buildInstrument(genDef('genA', 'A', '#ffe14d'));
genA.position.set(-0.86, 0.9, 0.02); scene.add(genA);
const genB = buildInstrument(genDef('genB', 'B', '#4de1ff'));
genB.position.set(-0.86, 0.9 + 0.172, 0.0); scene.add(genB);
const scopeI = buildInstrument(scopeDef());
scopeI.position.set(0.02, 0.9, -0.03); scene.add(scopeI);

/* ---------- 喇叭 ---------- */
const speaker = new THREE.Group(); speaker.position.set(1.08, 0.9, -0.08); speaker.rotation.y = -0.35; scene.add(speaker);
{
  rbox(speaker, 0.24, 0.34, 0.22, M(0x6b4a2e, 0.55), 0, 0.17, 0, 0.012);
  mesh(new THREE.PlaneGeometry(0.22, 0.32), M(0x1a1a1a, 0.9), speaker, 0, 0.17, 0.111, false);
  const cone = new THREE.Group(); cone.position.set(0, 0.13, 0.112); speaker.add(cone); speaker.userData.cone = cone;
  const c1 = mesh(new THREE.CylinderGeometry(0.082, 0.03, 0.035, 32, 1, true), M(0x2c2c2c, 0.85, 0, { side: THREE.DoubleSide }), cone, 0, 0, -0.012); c1.rotation.x = -Math.PI / 2;
  mesh(new THREE.TorusGeometry(0.085, 0.007, 8, 32), M(0x222, 0.8), speaker, 0, 0.13, 0.112);
  const cap = mesh(new THREE.SphereGeometry(0.03, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M(0x444, 0.5), cone, 0, 0, -0.026); cap.rotation.x = Math.PI / 2;
  const tw = mesh(new THREE.SphereGeometry(0.018, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M(0x999, 0.3, 0.6), speaker, 0, 0.275, 0.11); tw.rotation.x = Math.PI / 2;
  clickable(speaker, '喇叭', '接上產生器 A 的訊號就能聽見頻率。開啟右上角「聲音」試試！', () => {
    toggleSound(true); toast('🔊 喇叭播放產生器 A 的訊號：' + fmtF(freqOf(S.genA)));
  });
  OBJ.speaker = speaker;
}

/* ---------- 三用電表 ---------- */
const meter = new THREE.Group(); meter.position.set(0.66, 0.9, 0.28); meter.rotation.y = -0.25; scene.add(meter);
const meterLCD = canvasTex(256, 110);
{
  const body = new THREE.Group(); body.rotation.x = -1.15; body.position.y = 0.04; meter.add(body);
  rbox(body, 0.1, 0.19, 0.04, M(0xf2c21b, 0.55), 0, 0, 0, 0.01);
  box(body, 0.085, 0.17, 0.005, M(0x2d2f33, 0.6), 0, 0, 0.0205);
  mesh(new THREE.PlaneGeometry(0.07, 0.03), new THREE.MeshBasicMaterial({ map: meterLCD.tex, toneMapped: false }), body, 0, 0.06, 0.0235, false);
  const dial = cyl(body, 0.022, 0.024, 0.012, M(0x111, 0.5), 0, -0.01, 0.028, 24); dial.rotation.x = Math.PI / 2;
  box(body, 0.005, 0.018, 0.004, M(0xffffff, 0.5), 0, 0.0, 0.035);
  [[-0.025, 0xd02020], [0, 0x111111], [0.025, 0xd02020]].forEach(([x, c]) => { const j = cyl(body, 0.005, 0.005, 0.006, M(c, 0.4), x, -0.065, 0.025, 12); j.rotation.x = Math.PI / 2; });
  clickable(meter, '三用電表（交流電壓檔）', '量測產生器 A 輸出電壓的有效值 Vrms');
  OBJ.meter = meter;
}

/* ---------- 左側工作站：直流電源供應器 + 馬達 ---------- */
const psuLCD = canvasTex(512, 160);
const motor = new THREE.Group();
{
  const psu = new THREE.Group(); psu.position.set(-4.75, 0.9, 0.42); leftBench.parent.add(psu);
  rbox(psu, 0.34, 0.16, 0.28, M(0xe3e6e9, 0.5, 0.2), 0, 0.088, 0, 0.01);
  box(psu, 0.32, 0.14, 0.004, M(0x2e3741, 0.6), 0, 0.088, 0.141);
  mesh(new THREE.PlaneGeometry(0.22, 0.065), new THREE.MeshBasicMaterial({ map: psuLCD.tex, toneMapped: false }), psu, -0.035, 0.12, 0.1435, false);
  [[0.1, 0.13], [0.1, 0.07]].forEach(([x, y]) => { const k = cyl(psu, 0.014, 0.016, 0.016, M(0x222, 0.5), x, y, 0.15, 20); k.rotation.x = Math.PI / 2; });
  [[-0.1, 0xd02020], [-0.05, 0x111111]].forEach(([x, c]) => { const j = cyl(psu, 0.008, 0.008, 0.02, M(c, 0.4), x, 0.04, 0.15, 12); j.rotation.x = Math.PI / 2; });
  clickable(psu, '直流電源供應器', '提供穩定的直流電壓給馬達使用');
  motor.position.set(-4.1, 0.9, 0.5); leftBench.parent.add(motor);
  box(motor, 0.16, 0.03, 0.12, M(0x444b52, 0.5, 0.4), 0, 0.015, 0);
  const mb = cyl(motor, 0.045, 0.045, 0.1, M(0x9aa3ab, 0.35, 0.8), 0, 0.075, 0, 24); mb.rotation.z = Math.PI / 2;
  const diskT = canvasTex(256, 256, (c) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#e02f2f'; c.beginPath(); c.moveTo(128, 128); c.arc(128, 128, 128, i / 8 * Math.PI * 2, (i + 1) / 8 * Math.PI * 2); c.fill(); } });
  const disk = new THREE.Group(); disk.position.set(0.08, 0.075, 0); motor.add(disk); motor.userData.disk = disk;
  const dm = cyl(disk, 0.07, 0.07, 0.008, M(0xffffff, 0.5, 0, { map: diskT.tex }), 0.0, 0, 0, 32); dm.rotation.z = Math.PI / 2;
  // 電線
  const wire = (pts, col) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.003, 6), M(col, 0.5), leftBench.parent);
  wire([V3(-4.85, 0.94, 0.58), V3(-4.75, 0.905, 0.75), V3(-4.3, 0.905, 0.7), V3(-4.15, 0.96, 0.52)], 0xd02020);
  wire([V3(-4.8, 0.94, 0.58), V3(-4.7, 0.905, 0.72), V3(-4.32, 0.905, 0.66), V3(-4.12, 0.96, 0.5)], 0x111111);
  clickable(motor, '直流馬達', '點擊開關馬達：電能轉換成轉動的動能', () => { S.motor = !S.motor; toast(S.motor ? '⚙️ 馬達啟動！電流增加了' : '⚙️ 馬達停止'); });
}

/* ---------- 右側工作站：電腦（頻譜）+ 筆電（實驗紀錄） ---------- */
const fftScreen = canvasTex(640, 400);
const laptopScreen = canvasTex(512, 320);
{
  const mon = new THREE.Group(); mon.position.set(4.55, 0.9, 0.3); scene.add(mon);
  box(mon, 0.2, 0.015, 0.15, M(0x222, 0.4, 0.4), 0, 0.008, 0);
  box(mon, 0.04, 0.25, 0.03, M(0x222, 0.4, 0.4), 0, 0.13, -0.02);
  rbox(mon, 0.62, 0.4, 0.03, M(0x16181b, 0.35, 0.3), 0, 0.42, 0, 0.008);
  mesh(new THREE.PlaneGeometry(0.59, 0.37), new THREE.MeshBasicMaterial({ map: fftScreen.tex, toneMapped: false }), mon, 0, 0.42, 0.0155, false);
  box(mon, 0.45, 0.015, 0.15, M(0x2a2d31, 0.6), 0, 0.008, 0.28);
  clickable(mon, '頻譜分析電腦', '用傅立葉分析顯示產生器 A 訊號包含哪些頻率成分');
  OBJ.fft = mon;
  const lap = new THREE.Group(); lap.position.set(3.85, 0.9, 0.45); lap.rotation.y = 0.35; scene.add(lap);
  rbox(lap, 0.34, 0.015, 0.24, M(0xb8bec5, 0.35, 0.7), 0, 0.008, 0, 0.005);
  box(lap, 0.3, 0.002, 0.12, M(0x2b2e33, 0.6), 0, 0.016, -0.03);
  const scr = new THREE.Group(); scr.position.set(0, 0.015, -0.12); scr.rotation.x = -0.28; lap.add(scr);
  rbox(scr, 0.34, 0.22, 0.01, M(0xb8bec5, 0.35, 0.7), 0, 0.11, 0, 0.005);
  mesh(new THREE.PlaneGeometry(0.31, 0.195), new THREE.MeshBasicMaterial({ map: laptopScreen.tex, toneMapped: false }), scr, 0, 0.11, 0.0055, false);
  clickable(lap, '筆電：實驗紀錄表', '自動記錄目前的量測數據');
}

/* ---------- 器材推車（可移動） ---------- */
const cart = new THREE.Group(); cart.position.set(5.9, 0, 3.4); cart.rotation.y = -Math.PI / 2; scene.add(cart);
{
  const wheels = [];
  box(cart, 0.9, 0.03, 0.5, M(0x3d6fa8, 0.5, 0.3), 0, 0.22, 0); box(cart, 0.9, 0.03, 0.5, M(0x3d6fa8, 0.5, 0.3), 0, 0.72, 0);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    box(cart, 0.025, 0.62, 0.025, MAT.chrome, sx * 0.43, 0.47, sz * 0.23);
    const wg = new THREE.Group(); wg.position.set(sx * 0.4, 0.06, sz * 0.2); cart.add(wg);
    const wm = cyl(wg, 0.055, 0.055, 0.03, M(0x1b1b1b, 0.7), 0, 0, 0, 16); wm.rotation.x = Math.PI / 2; wheels.push(wg);
  });
  const hdl = mesh(new THREE.TorusGeometry(0.2, 0.012, 8, 16, Math.PI), MAT.chrome, cart, -0.45, 0.85, 0); hdl.rotation.set(0, Math.PI / 2, Math.PI / 2);
  box(cart, 0.3, 0.18, 0.25, M(0xe8b84a, 0.7), -0.2, 0.83, 0); box(cart, 0.22, 0.12, 0.3, M(0x8fa34a, 0.7), 0.2, 0.8, 0.05);
  for (let i = 0; i < 4; i++) { const r = mesh(new THREE.TorusGeometry(0.07, 0.02, 8, 18), M([0xd02020, 0x2050d0, 0x111111, 0xf0c020][i], 0.6), cart, -0.25 + i * 0.16, 0.26, 0); r.rotation.x = Math.PI / 2; }
  let atHome = true, moving = false;
  clickable(cart, '器材推車', '載著 BNC 電纜和鱷魚夾線。點擊讓推車移動！', () => {
    if (moving) return; moving = true;
    const to = atHome ? { x: 2.6, z: 3.6 } : { x: 5.9, z: 3.4 };
    const dist = Math.hypot(to.x - cart.position.x, to.z - cart.position.z);
    toast(atHome ? '🛒 推車送來新的 BNC 電纜！' : '🛒 推車回到原位');
    gsap.to(cart.position, { x: to.x, z: to.z, duration: dist / 1.1, ease: 'power1.inOut', onUpdate: () => wheels.forEach(w => w.rotation.z -= 0.15), onComplete: () => { moving = false; atHome = !atHome; } });
  });
  OBJ.cart = cart;
}

/* ============================================================
   BNC 電纜（含訊號流動光點）
   ============================================================ */
scene.updateMatrixWorld(true);
const cables = [];
function worldOf(id, dz = 0) { const v = new THREE.Vector3(); CTRL[id].obj.getWorldPosition(v); v.z += dz; return v; }
function makeCable(fromId, toId, color, genKey, sag) {
  const a = worldOf(fromId, 0.018), b = worldOf(toId, 0.018);
  const pts = [a, a.clone().add(V3(0, -0.01, 0.07)), V3(lerp(a.x, b.x, 0.35), 0.905 + 0.006, Math.max(a.z, b.z) + sag), V3(lerp(a.x, b.x, 0.7), 0.905 + 0.006, Math.max(a.z, b.z) + sag * 0.8), b.clone().add(V3(0, -0.01, 0.07)), b];
  const curve = new THREE.CatmullRomCurve3(pts);
  mesh(new THREE.TubeGeometry(curve, 120, 0.0035, 8), M(color, 0.45), scene);
  [a, b].forEach(p => { const c = cyl(scene, 0.0075, 0.0075, 0.03, M(color, 0.4), p.x, p.y, p.z + 0.012, 16); c.rotation.x = Math.PI / 2; });
  const pulses = [];
  for (let i = 0; i < 6; i++) { const s = mesh(new THREE.SphereGeometry(0.0055, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.5) }), scene, 0, 0, 0, false, false); pulses.push(s); }
  cables.push({ curve, pulses, genKey });
}
makeCable('genA_out', 'sc_in1', 0xe03535, 'genA', 0.28);
makeCable('genB_out', 'sc_in2', 0x2f6fe0, 'genB', 0.36);
// 產生器 A → 喇叭（桌後細線）
{
  const a = genA.localToWorld(V3(0.2, 0.06, -0.17)), b = speaker.localToWorld(V3(0, 0.1, -0.11));
  const curve = new THREE.CatmullRomCurve3([a, V3(a.x + 0.3, 0.905, -0.4), V3(0.6, 0.905, -0.42), V3(b.x - 0.1, 0.905, b.z - 0.1), b]);
  mesh(new THREE.TubeGeometry(curve, 80, 0.0025, 6), M(0x222222, 0.5), scene);
}

/* ============================================================
   人物（老師、同學）
   ============================================================ */
function makePerson(o) {
  const g = new THREE.Group();
  const mSkin = M(o.skin ?? 0xf0c8a0, 0.75), mHair = M(o.hair ?? 0x2a1c12, 0.9), mTop = M(o.shirt, 0.85), mPants = M(o.pants ?? 0x2e3644, 0.85), mShoe = M(0x1d1d1d, 0.6), mCoat = M(0xf4f6f8, 0.75, 0, { side: THREE.DoubleSide });
  const P = {};
  [-1, 1].forEach(s => {
    const hip = new THREE.Group(); hip.position.set(s * 0.095, 0.92, 0); g.add(hip);
    mesh(new THREE.CapsuleGeometry(0.068, 0.62, 4, 10), mPants, hip, 0, -0.42, 0);
    mesh(new THREE.BoxGeometry(0.11, 0.07, 0.24), mShoe, hip, 0, -0.85, 0.04);
    P[s < 0 ? 'legL' : 'legR'] = hip;
  });
  const torso = new THREE.Group(); torso.position.y = 0.92; g.add(torso); P.torso = torso;
  const chest = mesh(new THREE.CapsuleGeometry(0.17, 0.36, 4, 14), mTop, torso, 0, 0.33, 0); chest.scale.z = 0.72;
  if (o.coat) {
    const coat = mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.8, 20, 1, true, 0.35, Math.PI * 2 - 0.7), mCoat, torso, 0, 0.18, 0); coat.scale.z = 0.8;
    box(torso, 0.07, 0.06, 0.01, M(0x2050d0, 0.6), 0.1, 0.35, 0.155);
    box(torso, 0.1, 0.08, 0.01, mCoat, -0.11, 0.05, 0.16);
  }
  if (o.badge) { box(torso, 0.06, 0.08, 0.01, M(0xffffff, 0.6), -0.09, 0.38, 0.13); }
  [-1, 1].forEach(s => {
    const sh = new THREE.Group(); sh.position.set(s * 0.235, 0.54, 0); torso.add(sh);
    mesh(new THREE.CapsuleGeometry(0.052, 0.4, 4, 10), o.coat ? mCoat : mTop, sh, 0, -0.25, 0);
    mesh(new THREE.SphereGeometry(0.055, 12, 10), mSkin, sh, 0, -0.53, 0);
    sh.rotation.z = s * 0.07; P[s < 0 ? 'armL' : 'armR'] = sh;
  });
  mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.08, 12), mSkin, torso, 0, 0.63, 0);
  const head = new THREE.Group(); head.position.y = 0.79; torso.add(head); P.head = head;
  mesh(new THREE.SphereGeometry(0.13, 24, 18), mSkin, head).scale.set(1, 1.1, 1);
  const hair = mesh(new THREE.SphereGeometry(0.139, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), mHair, head, 0, 0.015, -0.01); hair.rotation.x = -0.4;
  if (o.longHair) { const lh = mesh(new THREE.CapsuleGeometry(0.115, 0.2, 4, 12), mHair, head, 0, -0.1, -0.06); lh.scale.z = 0.6; }
  if (o.ponytail) { mesh(new THREE.SphereGeometry(0.05, 12, 10), mHair, head, 0, 0.02, -0.16); mesh(new THREE.CapsuleGeometry(0.035, 0.14, 4, 8), mHair, head, 0, -0.08, -0.17); }
  const mEye = M(0x111111, 0.3);
  [-1, 1].forEach(s => {
    mesh(new THREE.SphereGeometry(0.017, 10, 8), mEye, head, s * 0.045, 0.02, 0.118, false);
    box(head, 0.04, 0.008, 0.01, mHair, s * 0.046, 0.058, 0.118, false);
    mesh(new THREE.SphereGeometry(0.028, 10, 8), mSkin, head, s * 0.132, 0.0, 0, false).scale.set(0.5, 1, 0.8);
  });
  mesh(new THREE.SphereGeometry(0.018, 10, 8), mSkin, head, 0, -0.012, 0.132, false);
  P.mouth = box(head, 0.045, 0.01, 0.01, M(0x8a3030, 0.6), 0, -0.058, 0.121, false);
  if (o.glasses) {
    const gm = M(0x1a1a1a, 0.3, 0.5);
    [-1, 1].forEach(s => mesh(new THREE.TorusGeometry(0.026, 0.004, 6, 16), gm, head, s * 0.046, 0.02, 0.128, false));
    box(head, 0.03, 0.004, 0.004, gm, 0, 0.025, 0.13, false);
  }
  if (o.scale) g.scale.setScalar(o.scale);
  g.userData.P = P;
  g.userData.A = { walk: false, talk: false, point: false, raise: false, ph: Math.random() * 10 };
  return g;
}
const teacher = makePerson({ shirt: 0x4a6d8c, coat: true, glasses: true, hair: 0x1c1410, pants: 0x30343a, badge: true });
teacher.position.set(1.6, 0, -1.05); scene.add(teacher);
clickable(teacher, '陳老師', '物理老師，點擊會給你操作小提示', () => teacherTip());
const students = [
  { name: '小明', opt: { shirt: 0xe25d4d, pants: 0x2b3a55, scale: 0.93 }, pos: [-1.95, 0.4], ry: Math.PI / 2,
    q: '老師，為什麼我的波形一直左右亂跑，停不下來？',
    a: '這通常是觸發沒設定好。觸發準位如果超出波形的電壓範圍，示波器就找不到起點。把 TRIGGER LEVEL 調回波形範圍內，例如 0 伏特，波形就穩定了。我示範給你看。',
    demo: async () => { applySetup('basic'); setScope({ trig: 3 }); await sleep(3500); setScope({ trig: 0 }); } },
  { name: '小華', opt: { shirt: 0x52b36d, pants: 0x3b3b3b, scale: 0.92, longHair: true, hair: 0x3a2516 }, pos: [1.95, 0.4], ry: -Math.PI / 2,
    q: '老師，示波器上的波形好小，看不太清楚怎麼辦？',
    a: '把 VOLTS/DIV 調小就好。每一格代表的電壓變小，同樣的電壓就要佔更多格，波形自然變高。不過不要調過頭，波形超出螢幕就讀不到波峰了。',
    demo: async () => { applySetup('basic'); setScope({ vdiv1: 6 }); await sleep(2500); setScope({ vdiv1: 5 }); await sleep(1500); setScope({ vdiv1: 4 }); } },
  { name: '小美', opt: { shirt: 0x9f6bd6, pants: 0x2e3644, scale: 0.9, ponytail: true, hair: 0x22160e }, pos: [-4.3, 1.35], ry: Math.PI,
    q: '老師，李賽氏圖形為什麼會一直轉來轉去？',
    a: '因為兩個訊號的頻率不是剛好的整數比，相位差一直在改變，所以圖形會旋轉。把頻率調成剛好整數比，圖形就會停下來。',
    demo: async () => { applySetup('lisDrift'); await sleep(5000); setGen('genB', { dial: 1.0 }); } },
  { name: '阿傑', opt: { shirt: 0xf2c04b, pants: 0x324a6a, scale: 0.95, glasses: true }, pos: [4.3, 1.35], ry: Math.PI,
    q: '老師，方波聽起來為什麼比正弦波刺耳？',
    a: '看看旁邊的頻譜分析電腦！正弦波只有一個頻率；方波除了基本頻率，還包含 3 倍、5 倍等奇數倍的諧波，高頻成分多，所以聽起來比較尖銳。',
    demo: async () => { applySetup('basic'); setGen('genA', { wave: 'square' }); focusOn('fft', 0.9); } },
];
students.forEach(s => {
  const p = makePerson(s.opt); p.position.set(s.pos[0], 0, s.pos[1]); p.rotation.y = s.ry; scene.add(p); s.obj = p;
  clickable(p, '同學 ' + s.name, '點擊聽聽' + s.name + '的問題', () => studentAsk(s));
});
const people = [teacher, ...students.map(s => s.obj)];

function animPerson(p, t, dt) {
  const P = p.userData.P, A = p.userData.A, k = 1 - Math.pow(0.0015, dt);
  const sw = A.walk ? Math.sin(t * 9) : 0;
  P.legL.rotation.x = A.walk ? sw * 0.5 : lerp(P.legL.rotation.x, 0, k);
  P.legR.rotation.x = A.walk ? -sw * 0.5 : lerp(P.legR.rotation.x, 0, k);
  let lx = -sw * 0.45 + Math.sin(t * 1.3 + A.ph) * 0.03, rx = sw * 0.45 + Math.sin(t * 1.3 + A.ph + 1) * 0.03, lz = -0.07, rz = 0.07;
  if (A.talk && !A.walk) { lx = -0.35 + Math.sin(t * 2.4) * 0.25; lz = -0.25; }
  if (A.point) { rx = -1.3 + Math.sin(t * 2) * 0.04; rz = -0.3; }
  if (A.raise) { rx = -2.95; rz = -0.12 + Math.sin(t * 6) * 0.08; }
  P.armL.rotation.x = lerp(P.armL.rotation.x, lx, k); P.armL.rotation.z = lerp(P.armL.rotation.z, lz, k);
  P.armR.rotation.x = lerp(P.armR.rotation.x, rx, k); P.armR.rotation.z = lerp(P.armR.rotation.z, rz, k);
  P.torso.scale.y = 1 + Math.sin(t * 2 + A.ph) * 0.008;
  P.mouth.scale.y = A.talk ? 1 + Math.abs(Math.sin(t * 15)) * 3 : lerp(P.mouth.scale.y, 1, k);
  const cl = p.worldToLocal(camera.position.clone());
  const yaw = clamp(Math.atan2(cl.x, cl.z), -0.75, 0.75);
  P.head.rotation.y = lerp(P.head.rotation.y, yaw, k * 0.6);
  P.head.rotation.x = lerp(P.head.rotation.x, A.talk ? Math.sin(t * 3) * 0.05 : 0, k);
}
function angleTo(from, to) { let d = to - from; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return from + d; }
let walkTl = null;
function walkTo(p, x, z, ry = 0) {
  return new Promise(res => {
    if (walkTl) walkTl.kill();
    const dx = x - p.position.x, dz = z - p.position.z, dist = Math.hypot(dx, dz);
    const A = p.userData.A;
    const tl = gsap.timeline({ onComplete: () => { A.walk = false; res(); } });
    if (dist > 0.05) {
      const head = angleTo(p.rotation.y, Math.atan2(dx, dz));
      tl.to(p.rotation, { y: head, duration: 0.3 });
      tl.add(() => { A.walk = true; });
      tl.to(p.position, { x, z, duration: dist / 1.15, ease: 'none' });
      tl.add(() => { A.walk = false; });
    }
    tl.to(p.rotation, { y: () => angleTo(p.rotation.y, ry), duration: 0.35 });
    walkTl = tl;
  });
}
const TPOS = { center: [1.65, -1.05, -0.3], genA: [-0.55, -0.95, -0.5], scope: [0.5, -0.95, -0.45], speaker: [1.5, -0.8, -0.6] };

/* ============================================================
   畫面繪製：產生器 LCD、示波器、各式儀表
   ============================================================ */
function drawWaveIcon(c, wave, x, y, w, h) {
  c.beginPath();
  for (let i = 0; i <= 40; i++) {
    const ph = i / 40; let v;
    if (wave === 'sine') v = Math.sin(ph * Math.PI * 2);
    else if (wave === 'square') v = ph < 0.5 ? 1 : -1;
    else v = ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4;
    const px = x + ph * w, py = y - v * h / 2;
    if (i === 0) c.moveTo(px, py); else if (wave === 'square' && (i === 20)) { c.lineTo(px, y - h / 2); c.lineTo(px, py); } else c.lineTo(px, py);
  }
  c.stroke();
}
function drawGenLCD(K) {
  const d = DISP[K + '_lcd'], c = d.ctx, W = d.w, H = d.h, g = S[K];
  c.fillStyle = g.on ? '#0b2417' : '#0a0f0c'; c.fillRect(0, 0, W, H);
  if (g.on) {
    c.fillStyle = 'rgba(80,255,150,.05)'; for (let y = 0; y < H; y += 4) c.fillRect(0, y, W, 2);
    c.shadowColor = '#5dffa0'; c.shadowBlur = 12; c.fillStyle = '#8affbd';
    c.font = `700 74px ${MONO}`; c.textAlign = 'right'; c.textBaseline = 'alphabetic';
    const f = freqOf(g); const [num, unit] = fmtF(f).split(' ');
    c.fillText(num, W - 110, 98);
    c.font = `700 40px ${MONO}`; c.textAlign = 'left'; c.fillText(unit, W - 100, 96);
    c.shadowBlur = 6; c.font = `700 30px ${MONO}`; c.fillStyle = '#6ee9a4';
    c.fillText(`${g.amp.toFixed(1)}Vpp`, 92, 170);
    c.fillText(`OFS${g.offset >= 0 ? '+' : ''}${g.offset.toFixed(1)}`, 280, 170);
    c.strokeStyle = '#8affbd'; c.lineWidth = 4; drawWaveIcon(c, g.wave, 18, 158, 58, 34);
    c.font = `700 22px ${MONO}`; c.fillStyle = '#4fc283'; c.fillText(K === 'genA' ? 'CH-A' : 'CH-B', 18, 34);
    c.fillText(rangeLabel(g.range), 18, 64);
    c.shadowBlur = 0;
  }
  d.tex.needsUpdate = true;
}

const SCN = { W: 640, H: 512, div: 64 };
let frameNo = 0;
function drawScope(now) {
  const d = DISP.sc_screen, c = d.ctx, { W, H, div } = SCN, sc = S.scope;
  if (!sc.on) { c.fillStyle = '#050806'; c.fillRect(0, 0, W, H); d.tex.needsUpdate = true; return; }
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = 'rgba(6,18,13,0.5)'; c.fillRect(0, 0, W, H);
  // 格線
  c.strokeStyle = 'rgba(140,220,190,0.22)'; c.lineWidth = 1;
  c.beginPath();
  for (let i = 1; i < 10; i++) { c.moveTo(i * div + 0.5, 0); c.lineTo(i * div + 0.5, H); }
  for (let j = 1; j < 8; j++) { c.moveTo(0, j * div + 0.5); c.lineTo(W, j * div + 0.5); }
  c.stroke();
  c.strokeStyle = 'rgba(140,220,190,0.4)'; c.beginPath();
  for (let i = 0; i <= 50; i++) { const x = i * div / 5; c.moveTo(x, H / 2 - 5); c.lineTo(x, H / 2 + 5); }
  for (let j = 0; j <= 40; j++) { const y = j * div / 5; c.moveTo(W / 2 - 5, y); c.lineTo(W / 2 + 5, y); }
  c.stroke();

  const vd1 = VDIV[sc.vdiv1], vd2 = VDIV[sc.vdiv2], td = TDIV[sc.tdiv];
  let trigd = true;
  c.lineJoin = 'round';
  if (sc.mode === 'XY') {
    const fA = freqOf(S.genA), fB = freqOf(S.genB);
    const span = 4 / Math.min(fA, fB), N = 3200, t0 = now;
    c.strokeStyle = '#9dff6a'; c.shadowColor = '#7dff4a'; c.shadowBlur = 10; c.lineWidth = 2.4;
    c.beginPath();
    for (let i = 0; i <= N; i++) {
      const t = t0 + span * i / N;
      const x = W / 2 + (genValue(S.genA, t) / vd1 + sc.pos1) * div;
      const y = H / 2 - (genValue(S.genB, t) / vd2 + sc.pos2) * div;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke(); c.shadowBlur = 0;
  } else {
    const span = td * 10;
    const srcK = sc.mode === 'CH2' ? 'genB' : 'genA';
    const srcVd = sc.mode === 'CH2' ? vd2 : vd1, srcPos = sc.mode === 'CH2' ? sc.pos2 : sc.pos1;
    let tt = findTrigger(S[srcK], sc.trig);
    let tStart;
    if (tt === null) { trigd = false; tStart = (frameNo * 0.6180339 % 1) * 7.3 * span + Math.random() * span; }
    else tStart = tt - td; // 觸發點放在第 1 格
    const chans = [];
    if (sc.mode === 'CH1' || sc.mode === 'DUAL') chans.push(['genA', vd1, sc.pos1, '#ffe14d']);
    if (sc.mode === 'CH2' || sc.mode === 'DUAL') chans.push(['genB', vd2, sc.pos2, '#4de1ff']);
    const N = 1200;
    for (const [k, vd, pos, col] of chans) {
      c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 9; c.lineWidth = 2.4;
      c.beginPath();
      for (let i = 0; i <= N; i++) {
        const t = tStart + span * i / N;
        const y = clamp(H / 2 - (genValue(S[k], t) / vd + pos) * div, -20, H + 20);
        const x = W * i / N;
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      c.stroke();
    }
    c.shadowBlur = 0;
    // 觸發準位箭頭
    const ty = H / 2 - (sc.trig / srcVd + srcPos) * div;
    c.fillStyle = '#ff8a7a'; c.beginPath(); c.moveTo(W - 2, clamp(ty, 6, H - 6)); c.lineTo(W - 16, clamp(ty, 6, H - 6) - 8); c.lineTo(W - 16, clamp(ty, 6, H - 6) + 8); c.fill();
    // 教學用游標
    if (sc.cursors && trigd && sc.mode !== 'CH2') {
      const g = S.genA;
      c.setLineDash([8, 6]); c.lineWidth = 2; c.strokeStyle = '#ff6bd6'; c.fillStyle = '#ff9be6'; c.font = `700 22px ${FONT}`;
      if (sc.cursors === 'vpp') {
        const yt = H / 2 - ((g.offset + g.amp / 2) / vd1 + sc.pos1) * div, yb = H / 2 - ((g.offset - g.amp / 2) / vd1 + sc.pos1) * div;
        c.beginPath(); c.moveTo(0, yt); c.lineTo(W, yt); c.moveTo(0, yb); c.lineTo(W, yb); c.stroke();
        c.setLineDash([]); c.beginPath(); c.moveTo(W * 0.86, yt + 4); c.lineTo(W * 0.86, yb - 4); c.stroke();
        c.fillText(`${(g.amp / vd1).toFixed(1)} 格`, W * 0.88, (yt + yb) / 2 + 8);
      } else if (sc.cursors === 'period') {
        const T = 1 / freqOf(g), x1 = div, x2 = div + T / td * div;
        c.beginPath(); c.moveTo(x1, 0); c.lineTo(x1, H); c.moveTo(x2, 0); c.lineTo(x2, H); c.stroke();
        c.setLineDash([]); c.beginPath(); c.moveTo(x1 + 4, H * 0.12); c.lineTo(x2 - 4, H * 0.12); c.stroke();
        c.fillText(`${(T / td).toFixed(1)} 格`, (x1 + x2) / 2 - 30, H * 0.1);
      }
      c.setLineDash([]);
    }
  }
  // 資訊列
  c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(0, H - 30, W, 30); c.fillRect(0, 0, W, 28);
  c.font = `700 17px ${MONO}`; c.textAlign = 'left'; c.textBaseline = 'middle';
  c.fillStyle = '#ffe14d'; c.fillText(`CH1 ${fmtV(vd1)}`, 8, H - 15);
  c.fillStyle = '#4de1ff'; c.fillText(`CH2 ${fmtV(vd2)}`, 140, H - 15);
  c.fillStyle = '#e6f2ff';
  if (sc.mode === 'XY') { c.fillText('X-Y MODE', 280, H - 15); const r = ratioText(freqOf(S.genA), freqOf(S.genB)); c.fillText(r ? `fx:fy=${r}` : 'fx:fy≈' + (freqOf(S.genA) / freqOf(S.genB)).toFixed(3), 420, H - 15); }
  else { c.fillText(`M ${fmtT(td)}`, 280, H - 15); c.fillStyle = trigd ? '#7dff9a' : '#ff7a7a'; c.fillText(trigd ? 'Trig\'d' : 'NO TRIG', 420, H - 15); c.fillStyle = '#ff8a7a'; c.fillText(`↑${sc.trig.toFixed(1)}V`, 540, H - 15); }
  c.fillStyle = '#cfe3ff'; c.fillText(sc.mode === 'XY' ? 'X-Y' : sc.mode, 8, 14);
  if (sc.mode !== 'XY' && S.genA.on && sc.mode !== 'CH2') { c.fillStyle = '#ffe14d'; c.fillText(`f=${fmtF(freqOf(S.genA))}  Vpp=${S.genA.amp.toFixed(2)}V`, 110, 14); }
  else if (sc.mode === 'CH2' && S.genB.on) { c.fillStyle = '#4de1ff'; c.fillText(`f=${fmtF(freqOf(S.genB))}  Vpp=${S.genB.amp.toFixed(2)}V`, 110, 14); }
  d.tex.needsUpdate = true;
}

function drawMeter() {
  const c = meterLCD.ctx, W = 256, H = 110; c.fillStyle = '#b9c4a8'; c.fillRect(0, 0, W, H);
  const v = vrms(S.genA) * (1 + (Math.random() - 0.5) * 0.002);
  c.fillStyle = '#1b2015'; c.font = `700 62px ${MONO}`; c.textAlign = 'right'; c.textBaseline = 'alphabetic';
  c.fillText(v.toFixed(3), 210, 82); c.font = `700 22px ${MONO}`; c.textAlign = 'left'; c.fillText('V', 214, 82);
  c.font = `700 18px ${MONO}`; c.fillText('AC  Vrms', 10, 24);
  meterLCD.tex.needsUpdate = true;
}
function drawPSU(t) {
  const c = psuLCD.ctx, W = 512, H = 160; c.fillStyle = '#120a0a'; c.fillRect(0, 0, W, H);
  const cur = S.motor ? 0.42 + Math.sin(t * 7) * 0.015 + Math.random() * 0.006 : 0.0;
  c.font = `700 70px ${MONO}`; c.textBaseline = 'middle'; c.textAlign = 'right';
  c.shadowBlur = 10; c.shadowColor = '#ff4040'; c.fillStyle = '#ff5a4a'; c.fillText('12.00', 230, 80);
  c.shadowColor = '#40ff80'; c.fillStyle = '#5dff8a'; c.fillText(cur.toFixed(2), 470, 80); c.shadowBlur = 0;
  c.font = `700 24px ${MONO}`; c.fillStyle = '#ff9a8a'; c.fillText('V', 255, 120); c.fillStyle = '#9affb7'; c.fillText('A', 495, 120);
  psuLCD.tex.needsUpdate = true;
}
function drawFFT(t) {
  const c = fftScreen.ctx, W = 640, H = 400, g = S.genA;
  c.fillStyle = '#0d1520'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#dce8f5'; c.font = `700 24px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.fillText('頻譜分析（傅立葉）產生器 A', 20, 36);
  c.fillStyle = '#8fa3b8'; c.font = `500 18px ${FONT}`; c.fillText(`${WAVE_NAME[g.wave]} · 基頻 ${fmtF(freqOf(g))}`, 20, 64);
  c.strokeStyle = '#2a3a4c'; c.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { c.beginPath(); c.moveTo(50, 340 - i * 60); c.lineTo(620, 340 - i * 60); c.stroke(); }
  for (let n = 1; n <= 11; n++) {
    let a = 0;
    if (g.on) { if (g.wave === 'sine') a = n === 1 ? 1 : 0; else if (g.wave === 'square') a = n % 2 ? 1 / n : 0; else a = n % 2 ? 1 / (n * n) : 0; }
    a *= g.amp / 6;
    const x = 40 + n * 50, h = Math.min(240, a * 240) + (g.on ? Math.random() * 3 : 0);
    const gr = c.createLinearGradient(0, 340 - h, 0, 340); gr.addColorStop(0, '#ffd84d'); gr.addColorStop(1, '#ff7a3d');
    c.fillStyle = gr; c.fillRect(x - 14, 340 - h, 28, h);
    c.fillStyle = '#8fa3b8'; c.font = `500 15px ${MONO}`; c.textAlign = 'center'; c.fillText(n + 'f', x, 362);
  }
  c.textAlign = 'left'; c.fillStyle = '#6f8499'; c.font = `500 15px ${FONT}`; c.fillText('諧波次數 →', 520, 388);
  fftScreen.tex.needsUpdate = true;
}
function drawLaptop() {
  const c = laptopScreen.ctx, W = 512, H = 320; c.fillStyle = '#f4f6f9'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#2b5fb4'; c.fillRect(0, 0, W, 40); c.fillStyle = '#fff'; c.font = `700 20px ${FONT}`; c.textBaseline = 'middle'; c.fillText('實驗紀錄表 ─ 示波器量測', 14, 20);
  const g = S.genA, sc = S.scope, vd = VDIV[sc.vdiv1], td = TDIV[sc.tdiv], T = 1 / freqOf(g);
  const rows = [['項目', '數值'], ['設定頻率', fmtF(freqOf(g))], ['VOLTS/DIV', fmtV(vd)], ['垂直格數', (g.amp / vd).toFixed(2) + ' 格'], ['Vpp = 格數×V/格', g.amp.toFixed(2) + ' V'], ['TIME/DIV', fmtT(td)], ['週期格數', (T / td).toFixed(2) + ' 格'], ['T = 格數×t/格', fmtT(T)]];
  c.font = `500 17px ${FONT}`;
  rows.forEach((r, i) => { const y = 64 + i * 32; c.fillStyle = i === 0 ? '#dfe7f3' : i % 2 ? '#fff' : '#f0f3f7'; c.fillRect(10, y - 15, W - 20, 30); c.fillStyle = '#223'; c.fillText(r[0], 22, y); c.fillText(r[1], 300, y); });
  laptopScreen.tex.needsUpdate = true;
}
function drawWallTV(t) {
  const c = wallTV.ctx, W = 1024, H = 576, A = S.genA, B = S.genB, sc = S.scope;
  const bg = c.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0d1b2c'); bg.addColorStop(1, '#152a40'); c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.fillStyle = '#fff'; c.font = `900 38px ${FONT}`; c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.fillText('實驗數據即時儀表板', 36, 60);
  const d = new Date(); c.textAlign = 'right'; c.font = `700 30px ${MONO}`; c.fillStyle = '#8fb3d6'; c.fillText(d.toLocaleTimeString('zh-TW', { hour12: false }), W - 36, 58);
  const card = (x, y, w, h, title, val, col) => { c.fillStyle = 'rgba(255,255,255,.06)'; rr(c, x, y, w, h, 16); c.fill(); c.textAlign = 'left'; c.fillStyle = '#8fa9c2'; c.font = `500 24px ${FONT}`; c.fillText(title, x + 20, y + 38); c.fillStyle = col; c.font = `700 44px ${MONO}`; c.fillText(val, x + 20, y + 94); };
  const fA = freqOf(A);
  card(36, 90, 300, 120, '產生器 A 頻率', A.on ? fmtF(fA) : 'OFF', '#ffe14d');
  card(362, 90, 300, 120, '週期 T = 1/f', A.on ? fmtT(1 / fA) : '—', '#ffe14d');
  card(688, 90, 300, 120, '峰對峰值 Vpp', A.on ? A.amp.toFixed(1) + ' V' : '—', '#ffe14d');
  card(36, 228, 300, 120, '產生器 B 頻率', B.on ? fmtF(freqOf(B)) : 'OFF', '#4de1ff');
  card(362, 228, 300, 120, '示波器模式', sc.on ? (sc.mode === 'XY' ? 'X-Y' : sc.mode) : 'OFF', '#9dff6a');
  const r = ratioText(fA, freqOf(B));
  card(688, 228, 300, 120, '頻率比 fx : fy', r || (fA / freqOf(B)).toFixed(3), '#ff9be6');
  // 迷你波形
  c.fillStyle = 'rgba(0,0,0,.3)'; rr(c, 36, 368, 952, 176, 16); c.fill();
  c.strokeStyle = 'rgba(255,255,255,.08)'; c.lineWidth = 1; for (let i = 1; i < 10; i++) { c.beginPath(); c.moveTo(36 + i * 95.2, 368); c.lineTo(36 + i * 95.2, 544); c.stroke(); }
  const drawW = (g, col) => { if (!g.on) return; c.strokeStyle = col; c.lineWidth = 3; c.beginPath(); const f = freqOf(g), span = 3 / fA; for (let i = 0; i <= 400; i++) { const tt = span * i / 400; const v = genValue(g, tt + t * 0); const x = 36 + 952 * i / 400, y = 456 - v / 6 * 80; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke(); };
  drawW(A, '#ffe14d'); if (sc.mode !== 'CH1') drawW(B, '#4de1ff');
  wallTV.tex.needsUpdate = true;
}

/* ============================================================
   狀態更新
   ============================================================ */
function setGen(K, patch) { Object.assign(S[K], patch); onStateChange(); }
function setScope(patch) { Object.assign(S.scope, patch); onStateChange(); }
function autoSet() {
  const pick = g => { const need = (Math.abs(g.offset) + g.amp / 2) / 3.5; let i = VDIV.findIndex(v => v >= need); return i < 0 ? VDIV.length - 1 : i; };
  const f = freqOf(S.genA); let ti = TDIV.findIndex(t => t * 10 >= 2.2 / f); if (ti < 0) ti = TDIV.length - 1;
  setScope({ on: true, vdiv1: pick(S.genA), vdiv2: pick(S.genB), tdiv: ti, trig: S.genA.offset, pos1: 0, pos2: 0 });
  toast('🤖 AUTO：已自動調整 VOLTS/DIV、TIME/DIV 與觸發準位');
}
function syncControls() {
  for (const id in CTRL) {
    const ct = CTRL[id];
    if (ct.type === 'knob' && ct.get && ct.spin) {
      const target = knobAngle(ct.get());
      if (Math.abs(ct.spin.rotation.z - target) > 1e-4) gsap.to(ct.spin.rotation, { z: target, duration: 0.35, ease: 'power2.out', overwrite: true });
    }
    if (ct.ledMat) ct.ledMat.color.setHex(ct.led() ? (ct.ledColor || 0xff3b30) : 0x2a1515);
  }
}
let audio = { ready: false };
function onStateChange() {
  drawGenLCD('genA'); drawGenLCD('genB');
  syncControls(); updateUI(); updateAudio(); updateHUD(); refreshPop();
}

/* ============================================================
   Tone.js 音訊
   ============================================================ */
async function initAudio() {
  if (audio.ready || !window.Tone) return;
  try {
    await Tone.start();
    const mk = pan => { const osc = new Tone.Oscillator(440, 'sine'); const p = new Tone.Panner(pan); const v = new Tone.Volume(-80); osc.chain(p, v, Tone.Destination); osc.start(); return { osc, v }; };
    audio.A = mk(-0.3); audio.B = mk(0.3);
    audio.click = new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.02 }, volume: -22 }).toDestination();
    audio.ready = true; updateAudio();
  } catch (e) { console.warn('audio init failed', e); }
}
function updateAudio() {
  if (!audio.ready) return;
  const set = (o, g, allow) => {
    const f = freqOf(g); const audible = S.audio && allow && g.on && g.amp > 0 && f >= 20 && f <= 16000;
    o.osc.type = g.wave === 'tri' ? 'triangle' : g.wave;
    o.osc.frequency.rampTo(clamp(f, 20, 16000), 0.05);
    const db = audible ? -24 + 20 * Math.log10(Math.max(g.amp, 0.05) / 10) - (g.wave === 'square' ? 8 : 0) : -80;
    o.v.volume.rampTo(db, 0.08);
  };
  set(audio.A, S.genA, true);
  set(audio.B, S.genB, S.scope.mode !== 'CH1');
}
function clickSound() { if (audio.ready) try { audio.click.triggerAttackRelease('A6', '64n'); } catch (e) {} }
async function toggleSound(force) {
  S.audio = force === undefined ? !S.audio : force;
  if (S.audio) await initAudio();
  $('#bSound').classList.toggle('on', S.audio);
  updateAudio();
}

/* ============================================================
   語音（Web Speech API）
   ============================================================ */
let voices = [];
const loadVoices = () => { voices = 'speechSynthesis' in window ? speechSynthesis.getVoices() : []; };
loadVoices(); if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = loadVoices;
const pickVoice = () => voices.find(v => /zh[-_]TW/i.test(v.lang) && /natural|online/i.test(v.name)) || voices.find(v => /zh[-_]TW/i.test(v.lang)) || voices.find(v => /zh[-_](HK|Hant)/i.test(v.lang)) || voices.find(v => /^zh/i.test(v.lang)) || null;
function toSpeech(s) {
  return s.replace(/VOLTS\/DIV/g, 'VOLTS per DIV').replace(/TIME\/DIV/g, 'TIME per DIV').replace(/V\/格/g, '伏特每格')
    .replace(/Vpp/g, '峰對峰值').replace(/kHz/g, '千赫').replace(/Hz/g, '赫茲').replace(/(\d)\s*ms/g, '$1毫秒').replace(/μs/g, '微秒')
    .replace(/(\d)\s*V\b/g, '$1伏特').replace(/×\s*(\d+)k/g, '乘以$1千').replace(/×/g, '乘以').replace(/=/g, '等於')
    .replace(/1\s*\/\s*T/g, 'T分之1').replace(/°/g, '度').replace(/(\d)\s*:\s*(\d)/g, '$1比$2').replace(/X-Y/g, 'X Y').replace(/fx/g, 'f x').replace(/fy/g, 'f y')
    .replace(/[∿⊓△「」]/g, '');
}
let speakTok = 0;
function stopSpeech() { speakTok++; if ('speechSynthesis' in window) speechSynthesis.cancel(); people.forEach(p => p.userData.A.talk = false); }
async function speak(text, who = 'teacher', name) {
  stopSpeech();
  const my = speakTok;
  const person = who === 'teacher' ? teacher : (name && students.find(s => s.name === name)?.obj);
  $('#who').textContent = who === 'teacher' ? '👩‍🏫 陳老師' : '🧑‍🎓 ' + (name || '同學');
  $('#subTxt').textContent = text;
  if (person) person.userData.A.talk = true;
  const useVoice = S.voice && 'speechSynthesis' in window;
  if (!useVoice) {
    const ms = Math.max(2600, text.length * 200);
    const t0 = performance.now();
    while (performance.now() - t0 < ms && my === speakTok) await sleep(100);
  } else {
    const chunks = toSpeech(text).split(/(?<=[。！？；])/).map(s => s.trim()).filter(Boolean);
    const voice = pickVoice();
    for (const ch of chunks) {
      if (my !== speakTok) break;
      await new Promise(res => {
        const u = new SpeechSynthesisUtterance(ch);
        u.lang = voice?.lang || 'zh-TW'; if (voice) u.voice = voice;
        u.rate = 1.02; u.pitch = who === 'teacher' ? 1.0 : 1.35;
        let done = false; const fin = () => { if (!done) { done = true; clearTimeout(to); res(); } };
        const to = setTimeout(fin, ch.length * 420 + 4000);
        u.onend = fin; u.onerror = fin;
        speechSynthesis.speak(u);
      });
    }
  }
  if (person && my === speakTok) person.userData.A.talk = false;
  return my === speakTok;
}

/* ============================================================
   課程內容
   ============================================================ */
const CHAPTERS = ['開場導覽', '函數波產生器介面', '示波器介面', '基本操作與讀數', '應用：波形與聲音', '應用：李賽氏圖形', '總結'];
const SETUPS = {
  basic: () => { Object.assign(S.genA, { on: true, wave: 'sine', range: 1000, dial: 1, amp: 4, offset: 0, phase: 0 }); Object.assign(S.genB, { on: true, wave: 'sine', range: 1000, dial: 1, amp: 2, offset: 0, phase: 90 }); Object.assign(S.scope, { on: true, mode: 'CH1', vdiv1: 4, vdiv2: 4, tdiv: 7, pos1: 0, pos2: 0, trig: 0 }); },
  lis: (dialB, phase, dialA = 1) => { Object.assign(S.genA, { on: true, wave: 'sine', range: 1000, dial: dialA, amp: 6, offset: 0, phase: 0 }); Object.assign(S.genB, { on: true, wave: 'sine', range: 1000, dial: dialB, amp: 6, offset: 0, phase }); Object.assign(S.scope, { on: true, mode: 'XY', vdiv1: 4, vdiv2: 4, pos1: 0, pos2: 0 }); },
  lis11_0: () => SETUPS.lis(1, 0), lis11_90: () => SETUPS.lis(1, 90), lis12: () => SETUPS.lis(2, 0), lis23: () => SETUPS.lis(1.5, 30), lis34: () => SETUPS.lis(2, 30, 1.5), lisDrift: () => SETUPS.lis(1.001, 0),
};
function applySetup(k) { SETUPS[k](); S.scope.cursors = null; onStateChange(); }

const L = [
  { ch: 0, title: '歡迎來到物理實驗室', focus: 'HOME', teacher: 'center',
    text: '同學們好！歡迎來到物理實驗室。今天要認識兩台好朋友：函數波產生器負責「產生」電壓訊號，示波器負責把看不見的電壓變化「畫」在螢幕上。你可以拖曳旋轉場景、用滾輪或雙指縮放；點擊儀器、旋鈕、同學和我，都會有互動喔！' },
  { ch: 0, title: '實驗桌配置', focus: 'bench', dist: 2.3, teacher: 'center', setup: 'basic',
    text: '實驗桌上，左邊疊放兩台函數波產生器 A 和 B，中間是雙軌示波器，右邊有三用電表和喇叭。紅色電纜把產生器 A 接到示波器 CH1，藍色電纜把產生器 B 接到 CH2。電纜上流動的光點，代表訊號正在傳送。' },
  { ch: 1, title: '函數波產生器', focus: 'genA', dist: 0.8, teacher: 'genA',
    text: '這是函數波產生器 A。它能輸出正弦波、方波、三角波等週期性的電壓訊號，而且頻率、振幅和直流偏壓都可以自由調整。上面那台 B 的面板完全相同。' },
  { ch: 1, title: '頻率顯示幕', focus: 'genA_lcd', dist: 0.3,
    text: '左上方的顯示幕會顯示目前的輸出頻率，單位是赫茲 Hz。1 kHz 代表每秒振動一千次。下方小字則顯示波形、峰對峰電壓和偏壓。' },
  { ch: 1, title: '波形選擇鍵', focus: ['genA_sine', 'genA_tri'], dist: 0.3, demo: 'waves',
    text: '這三個是波形選擇鍵：正弦波、方波、三角波。按下哪一個，上方的指示燈就會亮起。看看示波器，波形正在跟著切換！' },
  { ch: 1, title: '頻率範圍鍵與 FREQUENCY 旋鈕', focus: ['genA_r1', 'genA_freq'], dist: 0.42, demo: 'freq',
    text: '設定頻率分兩步：先按下方的範圍鍵選擇檔位，例如 ×1k；再轉動 FREQUENCY 旋鈕調整刻度。輸出頻率等於刻度乘以檔位，例如刻度 1.5 乘以一千，就是 1500 Hz。' },
  { ch: 1, title: 'AMPLITUDE 振幅旋鈕', focus: 'genA_amp', dist: 0.28, demo: 'amp',
    text: 'AMPLITUDE 振幅旋鈕控制輸出電壓的大小，通常用峰對峰值 Vpp 表示，也就是波峰到波谷的電壓差。看示波器上的波形，正在變高又變矮。' },
  { ch: 1, title: 'OFFSET 直流偏壓旋鈕', focus: 'genA_ofs', dist: 0.28, demo: 'offset',
    text: 'OFFSET 直流偏壓旋鈕會在訊號上加一個固定電壓，讓整個波形往上或往下平移。一般實驗開始前，要先把它歸零。' },
  { ch: 1, title: 'OUTPUT 輸出端', focus: 'genA_out', dist: 0.28,
    text: 'OUTPUT 是 BNC 輸出接頭，用同軸電纜把訊號送到示波器。電纜中心的導線傳送訊號，外層金屬網接地，可以減少雜訊干擾。' },
  { ch: 2, title: '雙軌示波器', focus: 'scope', dist: 1.0, teacher: 'scope',
    text: '這是雙軌示波器，可以同時觀察 CH1 和 CH2 兩個通道的電壓隨時間變化。它就像一台「電壓攝影機」，把非常快速的電壓變化畫成看得見的圖形。' },
  { ch: 2, title: '螢幕與格線', focus: 'sc_screen', dist: 0.42,
    text: '螢幕上有格線：水平方向 10 格，垂直方向 8 格，每一大格叫做一個 div。縱軸代表電壓，橫軸代表時間。用示波器讀數，就是在「數格子」！' },
  { ch: 2, title: 'VOLTS/DIV 垂直靈敏度', focus: ['sc_vdiv1', 'sc_vdiv2'], dist: 0.42, demo: 'vdiv',
    text: 'VOLTS/DIV 旋鈕設定垂直方向每一格代表幾伏特。數值調小，每格代表的電壓變小，波形就看起來比較高；數值調大，波形就變矮。黃色帽蓋控制 CH1，藍色帽蓋控制 CH2。' },
  { ch: 2, title: 'TIME/DIV 水平掃描', focus: 'sc_tdiv', dist: 0.3, demo: 'tdiv',
    text: 'TIME/DIV 旋鈕設定水平方向每一格代表多少時間。數值調小，波形被拉寬，螢幕上看到的波變少；數值調大，波形被壓縮，可以看到更多個波。' },
  { ch: 2, title: 'POSITION 位置旋鈕', focus: ['sc_pos1', 'sc_pos2'], dist: 0.36, demo: 'pos',
    text: 'POSITION 旋鈕可以把波形上下移動，方便把波峰或波谷對齊格線，讓讀數更準確。' },
  { ch: 2, title: 'TRIGGER 觸發準位', focus: 'sc_trig', dist: 0.3,
    text: 'TRIGGER LEVEL 觸發準位旋鈕非常重要。它讓示波器每次都從同一個電壓、同一個上升位置開始描繪，這樣波形才會穩穩地停在螢幕上。螢幕右側的紅色小箭頭，就是觸發準位。' },
  { ch: 2, title: '模式按鍵與 AUTO', focus: ['sc_ch1', 'sc_auto'], dist: 0.42, demo: 'modes',
    text: '上排是模式按鍵：CH1、CH2 只顯示單一通道；DUAL 同時顯示兩個通道；X-Y 模式把 CH1 當水平軸、CH2 當垂直軸，用來觀察李賽氏圖形。藍色的 AUTO 鍵會自動調到合適的設定。' },
  { ch: 2, title: '訊號輸入端', focus: ['sc_in1', 'sc_in2'], dist: 0.32,
    text: '下方的 BNC 接頭是 CH1 和 CH2 的訊號輸入端。紅色電纜來自產生器 A，藍色電纜來自產生器 B。' },
  { ch: 3, title: '步驟一：開機與接線', focus: 'bench', dist: 1.6, teacher: 'genA', setup: 'basic',
    text: '開始實作！步驟一：打開函數波產生器與示波器的電源，並確認 BNC 電纜已經把產生器 A 的輸出接到示波器 CH1。記得：先接線，再開電源。' },
  { ch: 3, title: '步驟二：設定訊號', focus: 'genA', dist: 0.62, setup: 'basic',
    text: '步驟二：在產生器上選擇正弦波，範圍鍵按 ×1k，頻率刻度轉到 1.0，得到 1 kHz；振幅調到 4 Vpp，偏壓歸零。' },
  { ch: 3, title: '步驟三：設定示波器', focus: 'scope', dist: 0.8, teacher: 'scope', setup: 'basic',
    text: '步驟三：示波器模式選 CH1，VOLTS/DIV 設為 1 V，TIME/DIV 設為 0.2 ms，觸發準位調到 0 V。現在螢幕上出現了兩個完整而穩定的正弦波。' },
  { ch: 3, title: '步驟四：讀電壓', focus: 'sc_screen', dist: 0.42, setup: 'basic', cursors: 'vpp',
    text: '步驟四：讀電壓。波峰到波谷在垂直方向佔 4 格，所以峰對峰電壓 Vpp = 4 格 × 1 V/格 = 4 V；振幅，也就是峰值，是它的一半，2 V。' },
  { ch: 3, title: '步驟五：讀週期與頻率', focus: 'sc_screen', dist: 0.42, setup: 'basic', cursors: 'period',
    text: '步驟五：讀時間。一個完整波形在水平方向佔 5 格，週期 T = 5 格 × 0.2 ms = 1 ms。頻率 f = 1/T = 1000 Hz，和產生器顯示的 1 kHz 完全一致！' },
  { ch: 3, title: '觸發的重要性', focus: ['sc_screen', 'sc_trig'], dist: 0.5, setup: 'basic', demo: 'trigger',
    text: '注意看：我把觸發準位調到 3 V，超過了波峰的 2 V，示波器找不到觸發點，波形就左右亂跑。把觸發準位調回 0 V，波形又穩定了。' },
  { ch: 3, title: '改變 TIME/DIV', focus: 'sc_screen', dist: 0.42, setup: 'basic', demo: 'tdiv2',
    text: '再試試 TIME/DIV：調到 0.5 ms 時，螢幕可以看到 5 個波；調到 0.1 ms 時，只看到 1 個波。訊號本身沒有改變，改變的只是我們觀察的時間尺度。' },
  { ch: 4, title: '比較三種波形', focus: ['genA', 'scope'], dist: 1.0, teacher: 'genA', setup: 'basic', demo: 'waves2',
    text: '應用一：比較波形。方波在高、低兩個電壓之間快速切換，常見於數位電路的時脈訊號；三角波的電壓等速上升、又等速下降；正弦波則是最基本的交流電波形。' },
  { ch: 4, title: '頻譜：波形的成分', focus: 'fft', dist: 0.9, setup: 'basic', demo: 'fft',
    text: '旁邊的電腦正在做頻譜分析。正弦波只有一個頻率；方波和三角波除了基本頻率，還含有 3 倍、5 倍等奇數倍的諧波。所以同樣的頻率，不同波形聽起來的音色不一樣。' },
  { ch: 4, title: '聽見頻率', focus: 'speaker', dist: 0.75, teacher: 'speaker', setup: 'basic', demo: 'sound',
    text: '應用二：把訊號接到喇叭，就能「聽見」電訊號。頻率越高，音調越高；振幅越大，聲音越大。按右上角的「聲音」按鈕，一起聽聽頻率掃描的效果！' },
  { ch: 4, title: '三用電表比一比', focus: 'meter', dist: 0.45, setup: 'basic',
    text: '三用電表的交流電壓檔量到的是「有效值」。正弦波的有效值等於峰值除以根號 2。4 Vpp 的正弦波，峰值 2 V，有效值約 1.41 V，和電表顯示相同。' },
  { ch: 5, title: '李賽氏圖形是什麼', focus: 'scope', dist: 0.85, teacher: 'scope', setup: 'lis11_0',
    text: '應用三：李賽氏圖形。把產生器 A 接 CH1 當作 X 軸，產生器 B 接 CH2 當作 Y 軸，再把示波器切到 X-Y 模式。光點同時被水平和垂直兩個訊號推動，就會畫出漂亮的圖形。' },
  { ch: 5, title: '頻率比 1:1 與相位差', focus: 'sc_screen', dist: 0.42, setup: 'lis11_0', demo: 'phase',
    text: '兩個訊號頻率相同，也就是 1:1。相位差 0° 時，圖形是一條斜直線；相位差慢慢增加，直線張開成橢圓；相位差 90°、振幅相同時，就變成一個圓！' },
  { ch: 5, title: '頻率比 1:2', focus: 'sc_screen', dist: 0.42, setup: 'lis12',
    text: '把產生器 B 調到 2 kHz，頻率比 fx:fy = 1:2，圖形變成像數字 8 的形狀。' },
  { ch: 5, title: '用切點判斷頻率比', focus: 'sc_screen', dist: 0.42, setup: 'lis23',
    text: '怎麼從圖形判斷頻率比？數一數圖形碰到上邊界的切點數，和碰到右邊界的切點數，fy:fx 就等於水平切點數比垂直切點數。現在圖形上邊有 3 個切點、右邊有 2 個，所以 fy:fx = 3:2。' },
  { ch: 5, title: '會旋轉的圖形', focus: 'sc_screen', dist: 0.42, setup: 'lisDrift',
    text: '如果頻率比不是剛好的整數比，例如 1000 Hz 對 1001 Hz，相位差會不斷改變，圖形就慢慢旋轉翻滾。早期的工程師，就是用這個方法拿已知頻率去測量未知頻率！' },
  { ch: 6, title: '課程總結', focus: 'HOME', teacher: 'center', setup: 'basic',
    text: '總結一下：函數波產生器負責產生訊號，示波器負責觀察訊號。讀電壓看 VOLTS/DIV，讀時間看 TIME/DIV，頻率是週期的倒數，波形不穩就調觸發。最後，到右側面板的「測驗」挑戰看看吧！' },
];

let lessonTok = 0, cur = -1;
const waitT = (ms, tok) => new Promise(r => setTimeout(() => r(tok === lessonTok), ms));
const DEMOS = {
  waves: async tok => { for (const w of ['square', 'tri', 'sine']) { if (!await waitT(2200, tok)) return; setGen('genA', { wave: w }); } },
  freq: async tok => { if (!await waitT(3500, tok)) return; setGen('genA', { dial: 1.5 }); if (!await waitT(3000, tok)) return; setGen('genA', { dial: 2.0 }); if (!await waitT(2500, tok)) return; setGen('genA', { dial: 1.0 }); },
  amp: async tok => { for (const a of [2, 6, 4]) { if (!await waitT(2200, tok)) return; setGen('genA', { amp: a }); } },
  offset: async tok => { for (const o of [1.5, -1.5, 0]) { if (!await waitT(2300, tok)) return; setGen('genA', { offset: o }); } },
  vdiv: async tok => { for (const v of [3, 5, 4]) { if (!await waitT(2600, tok)) return; setScope({ vdiv1: v }); } },
  tdiv: async tok => { for (const v of [8, 6, 7]) { if (!await waitT(2600, tok)) return; setScope({ tdiv: v }); } },
  pos: async tok => { for (const v of [1.5, -1.5, 0]) { if (!await waitT(1800, tok)) return; setScope({ pos1: v }); } },
  modes: async tok => { for (const m of ['DUAL', 'CH2', 'XY', 'CH1']) { if (!await waitT(3000, tok)) return; setScope({ mode: m }); } },
  trigger: async tok => { if (!await waitT(2500, tok)) return; setScope({ trig: 3 }); if (!await waitT(5500, tok)) return; setScope({ trig: 0 }); },
  tdiv2: async tok => { if (!await waitT(2500, tok)) return; setScope({ tdiv: 8 }); if (!await waitT(4000, tok)) return; setScope({ tdiv: 6 }); if (!await waitT(4000, tok)) return; setScope({ tdiv: 7 }); },
  waves2: async tok => { if (!await waitT(1800, tok)) return; setGen('genA', { wave: 'square' }); if (!await waitT(4500, tok)) return; setGen('genA', { wave: 'tri' }); if (!await waitT(4500, tok)) return; setGen('genA', { wave: 'sine' }); },
  fft: async tok => { for (const w of ['square', 'tri', 'sine', 'square']) { if (!await waitT(3000, tok)) return; setGen('genA', { wave: w }); } },
  sound: async tok => {
    if (!S.audio) toast('🎵 按右上角「聲音」按鈕，就能聽到喇叭的聲音');
    if (!await waitT(2500, tok)) return;
    const o = { d: 0.3 };
    await new Promise(r => gsap.to(o, { d: 1.6, duration: 7, ease: 'sine.inOut', onUpdate: () => { if (tok === lessonTok) setGen('genA', { dial: +o.d.toFixed(3) }); }, onComplete: r }));
    if (tok === lessonTok) setGen('genA', { dial: 1.0 });
  },
  phase: async tok => {
    if (!await waitT(3000, tok)) return;
    const o = { p: 0 };
    gsap.to(o, { p: 90, duration: 7, ease: 'none', onUpdate: () => { if (tok === lessonTok) setGen('genB', { phase: Math.round(o.p) }); } });
  },
};
function resolveTargets(f) { return (Array.isArray(f) ? f : [f]).map(k => OBJ[k]).filter(Boolean); }
function boxOf(objs) { const b = new THREE.Box3(); objs.forEach(o => b.expandByObject(o)); return b; }
function flyTo(p, t, dur = 1.6) {
  gsap.to(camera.position, { x: p.x, y: p.y, z: p.z, duration: dur, ease: 'power2.inOut', overwrite: true });
  gsap.to(orbit.target, { x: t.x, y: t.y, z: t.z, duration: dur, ease: 'power2.inOut', overwrite: true });
}
function focusOn(f, dist = 0.8) {
  const objs = resolveTargets(f); if (!objs.length) return;
  const b = boxOf(objs), c = b.getCenter(new THREE.Vector3());
  // 物件朝向（大多面向 +z）
  const q = new THREE.Quaternion(); objs[0].getWorldQuaternion(q);
  const fwd = V3(0, 0, 1).applyQuaternion(q); fwd.y = 0; fwd.normalize();
  const d = dist * (camera.aspect < 0.8 ? 1.5 : 1);
  const p = c.clone().addScaledVector(fwd, d).add(V3(0, d * 0.32, 0));
  flyTo(p, c);
}
function goHome() {
  const p = camera.aspect < 0.8 ? HOME.t.clone().lerp(HOME.p, 1.45) : HOME.p;
  flyTo(p, HOME.t, 1.8); clearHighlight();
}

// 高亮框
const hlBox = new THREE.Box3();
const hlHelper = new THREE.Box3Helper(hlBox, 0xffd84d); hlHelper.visible = false; hlHelper.raycast = () => {}; scene.add(hlHelper);
hlHelper.material.transparent = true; hlHelper.material.depthTest = false; hlHelper.renderOrder = 10;
let hlText = '';
function highlight(f, text) {
  const objs = resolveTargets(f); if (!objs.length) return clearHighlight();
  hlBox.copy(boxOf(objs)); const s = hlBox.getSize(new THREE.Vector3()); hlBox.expandByScalar(Math.max(0.006, Math.min(s.x, s.y, s.z) * 0.08));
  hlHelper.visible = true; hlText = text; $('#hl').textContent = text; $('#hl').style.display = 'block';
}
function clearHighlight() { hlHelper.visible = false; $('#hl').style.display = 'none'; hlText = ''; }

async function playStep(i) {
  if (i < 0 || i >= L.length) return;
  lessonTok++; const tok = lessonTok; cur = i;
  const st = L[i];
  if (st.setup) SETUPS[st.setup]();
  S.scope.cursors = st.cursors || null;
  onStateChange();
  if (st.focus === 'HOME') goHome(); else { focusOn(st.focus, st.dist); highlight(st.focus, st.title); }
  if (st.teacher) { const [x, z, ry] = TPOS[st.teacher]; walkTo(teacher, x, z, ry); }
  teacher.userData.A.point = st.focus !== 'HOME';
  $('#stepTitle').textContent = `${CHAPTERS[st.ch]} › ${st.title}`;
  updateLessonUI();
  if (st.demo && DEMOS[st.demo]) DEMOS[st.demo](tok);
  const ok = await speak(st.text, 'teacher');
  teacher.userData.A.point = false;
  if (!ok || tok !== lessonTok) return;
  if (S.autoplay) {
    if (i < L.length - 1) { if (await waitT(1100, tok)) playStep(i + 1); }
    else { S.autoplay = false; updatePlayBtn(); }
  }
}
function updatePlayBtn() { $('#bPlay').textContent = S.autoplay ? '⏸ 暫停' : '▶ 播放'; }

// 學生提問 / 老師提示
async function studentAsk(s) {
  lessonTok++; S.autoplay = false; updatePlayBtn();
  const tok = lessonTok;
  const A = s.obj.userData.A; A.raise = true;
  gsap.fromTo(s.obj.position, { y: 0 }, { y: 0.08, duration: 0.18, yoyo: true, repeat: 1 });
  const b = boxOf([s.obj]), c = b.getCenter(new THREE.Vector3());
  flyTo(c.clone().add(V3(0.6, 0.5, 2.0)).lerp(camera.position, 0.3), c.clone().add(V3(0, 0.1, 0)));
  $('#stepTitle').textContent = `同學提問`;
  const ok = await speak(s.q, 'student', s.name);
  A.raise = false;
  if (!ok || tok !== lessonTok) return;
  teacher.userData.A.point = true;
  if (s.demo) s.demo();
  await speak(s.a, 'teacher');
  teacher.userData.A.point = false;
}
const TIPS = [
  '小提示：點擊旋鈕會跳出調整視窗，按加號或減號就能轉動旋鈕喔！',
  '小提示：波形不穩定時，先檢查觸發準位是否在波形的電壓範圍內。',
  '小提示：讀數前，先用 POSITION 把波形對齊格線，數格子會更準確。',
  '小提示：右側面板的「示波器」分頁裡有李賽氏圖形的快速設定按鈕，試試看 2:3 的圖形！',
  '小提示：覺得找不到波形？按示波器上藍色的 AUTO 鍵，讓儀器幫你自動設定。',
  '同學們好！有任何不懂的地方，都可以點擊身邊的同學，聽聽他們的問題喔。',
];
let tipI = 0;
function teacherTip() { lessonTok++; S.autoplay = false; updatePlayBtn(); $('#stepTitle').textContent = '老師的小提示'; speak(TIPS[tipI++ % TIPS.length], 'teacher'); gsap.fromTo(teacher.rotation, { y: teacher.rotation.y }, { y: teacher.rotation.y + Math.PI * 2, duration: 0.8, ease: 'power2.inOut' }); }

/* ============================================================
   UI：面板、儀表、測驗
   ============================================================ */
function buildLessonTab() {
  const el = $('#tab-lesson'); let html = '<p class="note">點選任一步驟即可跳到該段講解。按下方 ▶ 會自動連續播放。</p>';
  CHAPTERS.forEach((ch, ci) => {
    html += `<div class="ch"><h4>${ci + 1}. ${ch}</h4>`;
    L.forEach((st, i) => { if (st.ch === ci) html += `<button class="st" data-step="${i}">${st.title}</button>`; });
    html += '</div>';
  });
  html += `<div class="sec"><h3>🧭 操作說明</h3><div class="note">
    <b>桌機</b>：左鍵拖曳旋轉、滾輪縮放、右鍵拖曳平移。<br>
    <b>手機</b>：單指旋轉、雙指縮放 / 平移。<br>
    <b>點擊</b>儀器上的旋鈕會跳出調整視窗；按鍵會直接切換。<br>
    隨時按右上角 🏠 回到全景。</div></div>`;
  el.innerHTML = html;
  el.addEventListener('click', e => { const b = e.target.closest('[data-step]'); if (b) { S.autoplay = true; updatePlayBtn(); playStep(+b.dataset.step); } });
}
function genPanelHTML(K, title, col) {
  return `<div class="sec" data-k="${K}">
    <h3><span class="dot" style="background:${col}"></span>${title}<button class="pwr" data-a="pwr">電源</button></h3>
    <div class="row"><label>波形</label><div class="seg" data-a="wave">
      <button data-v="sine">∿ 正弦</button><button data-v="square">⊓ 方波</button><button data-v="tri">△ 三角</button></div></div>
    <div class="row"><label>範圍檔位</label><div class="seg" data-a="range">${RANGES.map(r => `<button data-v="${r}">${rangeLabel(r)}</button>`).join('')}</div></div>
    <div class="row"><label>頻率刻度</label><input type="range" min="0.1" max="2" step="0.001" data-i="dial"><span class="val" data-s="freq"></span></div>
    <div class="row"><label>振幅 Vpp</label><input type="range" min="0" max="10" step="0.1" data-i="amp"><span class="val" data-s="amp"></span></div>
    <div class="row"><label>直流偏壓</label><input type="range" min="-5" max="5" step="0.1" data-i="offset"><span class="val" data-s="offset"></span></div>
    ${K === 'genB' ? `<div class="row"><label>相位差*</label><input type="range" min="-180" max="180" step="1" data-i="phase"><span class="val" data-s="phase"></span></div>
    <div class="note">*相位差為教學模擬功能，用來觀察李賽氏圖形的變化。</div>` : ''}
  </div>`;
}
function buildGenTab() {
  const el = $('#tab-gen');
  el.innerHTML = genPanelHTML('genA', '產生器 A → CH1', '#ffe14d') + genPanelHTML('genB', '產生器 B → CH2', '#4de1ff') +
    `<div class="note">頻率 = 刻度 × 範圍檔位。例如刻度 1.000、檔位 ×1k → 1.000 kHz。</div>`;
  el.addEventListener('click', e => {
    const sec = e.target.closest('[data-k]'); if (!sec) return; const K = sec.dataset.k;
    if (e.target.closest('[data-a="pwr"]')) { setGen(K, { on: !S[K].on }); clickSound(); return; }
    const b = e.target.closest('.seg button'); if (!b) return;
    const a = b.parentElement.dataset.a;
    if (a === 'wave') setGen(K, { wave: b.dataset.v }); else if (a === 'range') setGen(K, { range: +b.dataset.v });
    clickSound();
  });
  el.addEventListener('input', e => {
    const i = e.target.dataset.i; if (!i) return; const K = e.target.closest('[data-k]').dataset.k;
    setGen(K, { [i]: +e.target.value });
  });
}
function buildScopeTab() {
  const el = $('#tab-scope');
  const stepper = (id, lab) => `<div class="row"><label>${lab}</label><div class="stepper"><button class="mini" data-st="${id}" data-d="-1">−</button><span class="val" data-s="${id}"></span><button class="mini" data-st="${id}" data-d="1">＋</button></div></div>`;
  el.innerHTML = `<div class="sec"><h3>📺 示波器<button class="pwr" data-a="spwr">電源</button></h3>
    <div class="row"><label>顯示模式</label><div class="seg" data-a="mode"><button data-v="CH1">CH1</button><button data-v="CH2">CH2</button><button data-v="DUAL">DUAL</button><button data-v="XY">X-Y</button></div></div>
    ${stepper('vdiv1', 'CH1 V/格')}${stepper('vdiv2', 'CH2 V/格')}${stepper('tdiv', '時間/格')}
    <div class="row"><label>CH1 位置</label><input type="range" min="-4" max="4" step="0.1" data-si="pos1"><span class="val" data-s="pos1"></span></div>
    <div class="row"><label>CH2 位置</label><input type="range" min="-4" max="4" step="0.1" data-si="pos2"><span class="val" data-s="pos2"></span></div>
    <div class="row"><label>觸發準位</label><input type="range" min="-6" max="6" step="0.05" data-si="trig"><span class="val" data-s="trig"></span></div>
    <div class="row"><button class="mini" data-a="auto">🤖 AUTO 自動設定</button><button class="mini" data-a="cur">📏 讀數輔助線</button></div>
  </div>
  <div class="sec"><h3>🌀 李賽氏圖形快速設定</h3>
    <div class="seg" data-a="lis">
      <button data-v="lis11_0">1:1 · 0°</button><button data-v="lis11_90">1:1 · 90°</button><button data-v="lis12">1:2</button>
      <button data-v="lis23">2:3</button><button data-v="lis34">3:4</button><button data-v="lisDrift">1:1.001 旋轉</button></div>
    <p class="note">fx = 產生器 A（CH1，水平）、fy = 產生器 B（CH2，垂直）。<br><b>fy : fx = 水平邊切點數 : 垂直邊切點數</b></p>
  </div>`;
  el.addEventListener('click', e => {
    const t = e.target;
    const st = t.closest('[data-st]');
    if (st) {
      const k = st.dataset.st, d = +st.dataset.d, max = k === 'tdiv' ? TDIV.length - 1 : VDIV.length - 1;
      setScope({ [k]: clamp(S.scope[k] + d, 0, max) }); clickSound(); return;
    }
    const a = t.closest('[data-a]')?.dataset.a;
    if (a === 'spwr') setScope({ on: !S.scope.on });
    else if (a === 'auto') autoSet();
    else if (a === 'cur') { const order = [null, 'vpp', 'period']; setScope({ cursors: order[(order.indexOf(S.scope.cursors) + 1) % 3] }); toast(S.scope.cursors ? '📏 顯示' + (S.scope.cursors === 'vpp' ? '電壓（Vpp）' : '週期') + '輔助線' : '📏 關閉輔助線'); }
    const b = t.closest('.seg button');
    if (b) {
      const sa = b.parentElement.dataset.a;
      if (sa === 'mode') setScope({ mode: b.dataset.v });
      if (sa === 'lis') { applySetup(b.dataset.v); focusOn('sc_screen', 0.45); highlight('sc_screen', '李賽氏圖形'); }
    }
    clickSound();
  });
  el.addEventListener('input', e => { const k = e.target.dataset.si; if (k) setScope({ [k]: +e.target.value }); });
}
const QUIZ = [
  { q: '示波器上，波峰到波谷佔 6 格，VOLTS/DIV 為 0.5 V，則 Vpp 為多少？', o: ['1.5 V', '3 V', '6 V', '12 V'], a: 1, ex: 'Vpp = 6 格 × 0.5 V/格 = 3 V。' },
  { q: '一個完整週期佔 4 格，TIME/DIV 為 0.5 ms，訊號頻率為多少？', o: ['125 Hz', '200 Hz', '500 Hz', '2 kHz'], a: 2, ex: 'T = 4 × 0.5 ms = 2 ms，f = 1/T = 500 Hz。' },
  { q: '想讓螢幕上的波形「看起來更高」，應該怎麼做？', o: ['把 VOLTS/DIV 調小', '把 VOLTS/DIV 調大', '把 TIME/DIV 調小', '把 OFFSET 調大'], a: 0, ex: '每格代表的電壓變小，同樣的電壓會佔更多格。' },
  { q: '波形一直左右亂跑、無法穩定，最應該調整哪一個？', o: ['AMPLITUDE', 'TRIGGER LEVEL', 'FOCUS', 'OFFSET'], a: 1, ex: '觸發準位要在波形的電壓範圍內，波形才能穩定。' },
  { q: '函數波產生器範圍鍵按 ×100，頻率刻度 1.5，輸出頻率為？', o: ['15 Hz', '150 Hz', '1.5 kHz', '15 kHz'], a: 1, ex: '1.5 × 100 = 150 Hz。' },
  { q: 'X-Y 模式下，圖形與水平邊有 2 個切點、與垂直邊有 1 個切點，fy : fx = ？', o: ['1 : 2', '2 : 1', '1 : 1', '4 : 1'], a: 1, ex: 'fy : fx = 水平切點數 : 垂直切點數 = 2 : 1。' },
  { q: '兩個同頻率、同振幅的正弦波，相位差 90° 時，李賽氏圖形是？', o: ['斜直線', '圓', '數字 8', '拋物線'], a: 1, ex: 'x = sin θ、y = cos θ，軌跡是圓。' },
];
let score = 0, answered = 0;
function buildQuizTab() {
  const el = $('#tab-quiz');
  el.innerHTML = `<p class="note">共 ${QUIZ.length} 題，選擇後立即顯示解析。得分：<span id="score">0</span> / ${QUIZ.length}　<button class="mini" id="qReset">重新作答</button></p>` +
    QUIZ.map((q, i) => `<div class="q" data-q="${i}"><p><b>${i + 1}.</b> ${q.q}</p><div class="opts">${q.o.map((o, j) => `<button data-o="${j}">${'ABCD'[j]}. ${o}</button>`).join('')}</div><div class="ex">💡 ${q.ex}</div></div>`).join('');
  el.addEventListener('click', e => {
    if (e.target.id === 'qReset') { score = answered = 0; buildQuizTabFresh(); return; }
    const b = e.target.closest('[data-o]'); if (!b) return;
    const qd = b.closest('.q'); if (qd.classList.contains('done')) return;
    const q = QUIZ[+qd.dataset.q], j = +b.dataset.o; qd.classList.add('done'); answered++;
    qd.querySelectorAll('[data-o]')[q.a].classList.add('right');
    if (j === q.a) { score++; speak('答對了！' + q.ex, 'teacher'); } else { b.classList.add('wrong'); speak('再想想喔。' + q.ex, 'teacher'); }
    $('#score').textContent = score;
    if (answered === QUIZ.length) setTimeout(() => speak(`測驗完成！你答對了 ${score} 題，${score >= 6 ? '非常厲害，你已經是示波器高手了！' : score >= 4 ? '表現不錯，再複習一下會更好。' : '建議重新播放課程，再挑戰一次！'}`, 'teacher'), 3500);
  });
}
function buildQuizTabFresh() { const el = $('#tab-quiz'); const n = el.cloneNode(false); el.replaceWith(n); n.classList.add('on'); buildQuizTab(); }

function updateUI() {
  for (const K of ['genA', 'genB']) {
    const sec = document.querySelector(`#tab-gen [data-k="${K}"]`); if (!sec) continue; const g = S[K];
    const p = sec.querySelector('[data-a="pwr"]'); p.classList.toggle('on', g.on); p.textContent = g.on ? '● 電源 ON' : '○ 電源 OFF';
    sec.querySelectorAll('[data-a="wave"] button').forEach(b => b.classList.toggle('on', b.dataset.v === g.wave));
    sec.querySelectorAll('[data-a="range"] button').forEach(b => b.classList.toggle('on', +b.dataset.v === g.range));
    sec.querySelectorAll('input[data-i]').forEach(inp => { if (document.activeElement !== inp) inp.value = g[inp.dataset.i]; });
    sec.querySelector('[data-s="freq"]').textContent = fmtF(freqOf(g));
    sec.querySelector('[data-s="amp"]').textContent = g.amp.toFixed(1) + ' V';
    sec.querySelector('[data-s="offset"]').textContent = (g.offset >= 0 ? '+' : '') + g.offset.toFixed(1) + ' V';
    const ph = sec.querySelector('[data-s="phase"]'); if (ph) ph.textContent = g.phase + '°';
  }
  const el = $('#tab-scope'), sc = S.scope;
  if (el.firstChild) {
    const p = el.querySelector('[data-a="spwr"]'); p.classList.toggle('on', sc.on); p.textContent = sc.on ? '● 電源 ON' : '○ 電源 OFF';
    el.querySelectorAll('[data-a="mode"] button').forEach(b => b.classList.toggle('on', b.dataset.v === sc.mode));
    el.querySelector('[data-s="vdiv1"]').textContent = fmtV(VDIV[sc.vdiv1]);
    el.querySelector('[data-s="vdiv2"]').textContent = fmtV(VDIV[sc.vdiv2]);
    el.querySelector('[data-s="tdiv"]').textContent = fmtT(TDIV[sc.tdiv]);
    el.querySelectorAll('input[data-si]').forEach(inp => { if (document.activeElement !== inp) inp.value = sc[inp.dataset.si]; });
    el.querySelector('[data-s="pos1"]').textContent = sc.pos1.toFixed(1) + ' 格';
    el.querySelector('[data-s="pos2"]').textContent = sc.pos2.toFixed(1) + ' 格';
    el.querySelector('[data-s="trig"]').textContent = sc.trig.toFixed(2) + ' V';
  }
}
function updateLessonUI() {
  document.querySelectorAll('#tab-lesson .st').forEach(b => b.classList.toggle('cur', +b.dataset.step === cur));
  $('#stepNum').textContent = `${cur + 1} / ${L.length}`;
  $('#progBar').style.width = ((cur + 1) / L.length * 100) + '%';
  const curBtn = document.querySelector('#tab-lesson .st.cur'); if (curBtn && $('#tab-lesson').classList.contains('on')) curBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function updateHUD() {
  const A = S.genA, B = S.genB, sc = S.scope, vd1 = VDIV[sc.vdiv1], td = TDIV[sc.tdiv];
  const fA = freqOf(A), fB = freqOf(B);
  let read = '';
  if (!sc.on) read = '<span class="k">示波器電源關閉</span>';
  else if (sc.mode === 'XY') { const r = ratioText(fA, fB); read = `<span class="k">頻率比 fx:fy</span> <span class="m">${r || '非整數比（圖形旋轉）'}</span><br><span class="k">相位差</span> <span class="m">${B.phase}°</span>`; }
  else {
    const g = sc.mode === 'CH2' ? B : A, vd = sc.mode === 'CH2' ? VDIV[sc.vdiv2] : vd1, T = 1 / freqOf(g);
    read = `<span class="k">垂直</span> <span class="m">${(g.amp / vd).toFixed(2)} 格 × ${fmtV(vd)} = ${g.amp.toFixed(2)} V</span><br>
      <span class="k">週期</span> <span class="m">${(T / td).toFixed(2)} 格 × ${fmtT(td)} = ${fmtT(T)}</span><br>
      <span class="k">頻率</span> <span class="m">f = 1/T = ${fmtF(1 / T)}</span>`;
  }
  $('#hud').innerHTML = `<h5>📊 即時儀表板 <span class="k">${sc.on ? (sc.mode === 'XY' ? 'X-Y' : sc.mode) : 'OFF'}</span></h5>
    <div><span class="ca">■ 產生器 A</span> <span class="m">${A.on ? `${fmtF(fA)} · ${WAVE_NAME[A.wave]} · ${A.amp.toFixed(1)}Vpp` : 'OFF'}</span></div>
    <div><span class="cb">■ 產生器 B</span> <span class="m">${B.on ? `${fmtF(fB)} · ${WAVE_NAME[B.wave]} · ${B.amp.toFixed(1)}Vpp` : 'OFF'}</span></div>
    <hr><div><span class="k">VOLTS/DIV</span> <span class="m">${fmtV(vd1)} | ${fmtV(VDIV[sc.vdiv2])}</span>　<span class="k">TIME/DIV</span> <span class="m">${fmtT(td)}</span></div>
    <hr><div>${read}</div>`;
}
function hudSpeech() {
  const A = S.genA; return `目前產生器 A 輸出${WAVE_NAME[A.wave]}，頻率 ${fmtF(freqOf(A))}，峰對峰電壓 ${A.amp.toFixed(1)} V。週期是 ${fmtT(1 / freqOf(A))}。`;
}

// 小工具：toast / tip / 旋鈕彈窗
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
let popId = null;
function openPop(id) {
  const c = CTRL[id]; popId = id;
  $('#popName').textContent = c.name; $('#popDesc').textContent = c.desc; refreshPop();
  $('#pop').classList.add('show'); highlight(id, c.name);
}
function refreshPop() { if (popId) $('#popVal').textContent = CTRL[popId].text ? CTRL[popId].text() : ''; }
function closePop() { $('#pop').classList.remove('show'); popId = null; }
$('#popX').onclick = () => { closePop(); clearHighlight(); };
const popStep = d => { if (!popId) return; CTRL[popId].step(d); clickSound(); onStateChange(); };
$('#popM').onclick = () => popStep(-1); $('#popP').onclick = () => popStep(1);

/* ============================================================
   點擊 / 懸停偵測
   ============================================================ */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(cx, cy) {
  const r = canvas.getBoundingClientRect();
  ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(scene.children, true);
  for (const h of hits) {
    let o = h.object;
    while (o) {
      if (o.userData.ctrl) return { ctrl: o.userData.ctrl, obj: o };
      if (o.userData.onClick || o.userData.info) return { obj: o };
      o = o.parent;
    }
    return null; // 被牆或其他物體擋住
  }
  return null;
}
let downP = null;
canvas.addEventListener('pointerdown', e => { downP = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', e => {
  if (!downP) return; const moved = Math.hypot(e.clientX - downP.x, e.clientY - downP.y), dt = performance.now() - downP.t; downP = null;
  if (moved > 8 || dt > 600) return;
  const hit = pick(e.clientX, e.clientY); if (!hit) return;
  if (hit.ctrl) {
    const c = CTRL[hit.ctrl];
    if (c.type === 'knob') openPop(hit.ctrl);
    else if (c.type === 'button') {
      gsap.fromTo(c.obj.position, { z: c.z0 }, { z: c.z0 - 0.004, duration: 0.08, yoyo: true, repeat: 1 });
      c.act(); clickSound(); onStateChange(); toast(`👆 ${c.name}：${c.desc}`); closePop();
    } else { toast(`🔌 ${c.name}：${c.desc}`, 3500); highlight(hit.ctrl, c.name); }
    return;
  }
  let o = hit.obj; while (o && !o.userData.onClick && !o.userData.info) o = o.parent;
  if (!o) return;
  if (o.userData.onClick) { clickSound(); o.userData.onClick(); }
  else if (o.userData.info) toast(`ℹ️ ${o.userData.info.name}${o.userData.info.desc ? '：' + o.userData.info.desc : ''}`, 3200);
});
let hoverT = 0;
canvas.addEventListener('pointermove', e => {
  if (isTouch || e.buttons) { $('#tip').style.display = 'none'; return; }
  const now = performance.now(); if (now - hoverT < 70) return; hoverT = now;
  const hit = pick(e.clientX, e.clientY);
  const tip = $('#tip');
  if (hit) {
    let name;
    if (hit.ctrl) name = CTRL[hit.ctrl].name + (CTRL[hit.ctrl].text ? '：' + CTRL[hit.ctrl].text() : '');
    else { let o = hit.obj; while (o && !o.userData.info) o = o.parent; name = o?.userData.info.name; }
    if (name) { tip.textContent = name; tip.style.display = 'block'; tip.style.left = (e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; canvas.style.cursor = 'pointer'; return; }
  }
  tip.style.display = 'none'; canvas.style.cursor = 'grab';
});
canvas.addEventListener('pointerleave', () => $('#tip').style.display = 'none');

/* ============================================================
   按鈕綁定
   ============================================================ */
$('#bHome').onclick = () => { goHome(); closePop(); };
$('#bVoice').onclick = () => { S.voice = !S.voice; $('#bVoice').classList.toggle('on', S.voice); if (!S.voice && 'speechSynthesis' in window) speechSynthesis.cancel(); toast(S.voice ? '🗣️ 語音講解：開' : '🔇 語音講解：關（保留字幕）'); };
$('#bSound').onclick = () => { toggleSound(); toast(S.audio ? '🎵 喇叭聲音：開（聽到的是產生器的訊號）' : '🎵 喇叭聲音：關'); };
$('#bHud').onclick = () => { const h = $('#hud').classList.toggle('hide'); $('#bHud').classList.toggle('on', !h); };
$('#bPanel').onclick = () => { const h = $('#panel').classList.toggle('hide'); $('#bPanel').classList.toggle('on', !h); };
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tabc').forEach(x => x.classList.toggle('on', x.id === 'tab-' + b.dataset.tab));
});
$('#bPlay').onclick = () => {
  S.autoplay = !S.autoplay; updatePlayBtn();
  if (S.autoplay) playStep(cur < 0 || cur >= L.length - 1 ? (cur < 0 ? 0 : cur) : cur);
  else { lessonTok++; stopSpeech(); }
};
$('#bNext').onclick = () => playStep(Math.min(L.length - 1, cur + 1));
$('#bPrev').onclick = () => playStep(Math.max(0, cur - 1));
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowRight') $('#bNext').click(); else if (e.key === 'ArrowLeft') $('#bPrev').click();
  else if (e.key === ' ') { e.preventDefault(); $('#bPlay').click(); } else if (e.key === 'h' || e.key === 'Home') goHome();
});

buildLessonTab(); buildGenTab(); buildScopeTab(); buildQuizTab();
if (innerWidth <= 900) { $('#panel').classList.add('hide'); $('#bPanel').classList.remove('on'); }
if (innerWidth <= 640) { $('#hud').classList.add('hide'); $('#bHud').classList.remove('on'); }
onStateChange();
$('#stepNum').textContent = `0 / ${L.length}`;

/* ============================================================
   動畫迴圈
   ============================================================ */
const clock = new THREE.Clock();
const projV = new THREE.Vector3();
let fanSpeed = 0, motorSpeed = 0;
function loop() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  frameNo++;
  orbit.update();
  camera.position.x = clamp(camera.position.x, -ROOM.x + 0.3, ROOM.x - 0.3);
  camera.position.y = clamp(camera.position.y, 0.25, ROOM.h - 0.15);
  camera.position.z = clamp(camera.position.z, -ROOM.z + 0.3, ROOM.z - 0.3);

  fanSpeed = lerp(fanSpeed, [0, 4, 11][S.fan], dt * 1.2);
  fan.userData.rot.rotation.y += fanSpeed * dt;
  const d = new Date(), sec = d.getSeconds() + d.getMilliseconds() / 1000, min = d.getMinutes() + sec / 60, hr = (d.getHours() % 12) + min / 60;
  clockG.userData.s.rotation.z = -sec / 60 * Math.PI * 2; clockG.userData.m.rotation.z = -min / 60 * Math.PI * 2; clockG.userData.h.rotation.z = -hr / 12 * Math.PI * 2;
  motorSpeed = lerp(motorSpeed, S.motor ? 18 : 0, dt * 1.5);
  motor.userData.disk.rotation.x += motorSpeed * dt;
  // 喇叭振動
  const ga = S.genA;
  speaker.userData.cone.position.z = 0.112 + (ga.on ? Math.sin(t * 90) * 0.0012 * ga.amp / 4 * (S.audio ? 1.6 : 0.6) : 0);
  // 電纜訊號光點
  for (const cb of cables) {
    const g = S[cb.genKey], on = g.on && g.amp > 0;
    const sp = 0.12 + Math.log10(freqOf(g) + 1) * 0.05;
    cb.pulses.forEach((p, i) => {
      p.visible = on;
      if (on) { const u = (t * sp + i / cb.pulses.length) % 1; cb.curve.getPointAt(u, p.position); p.scale.setScalar(0.7 + 0.5 * Math.abs(Math.sin(u * Math.PI * 6))); }
    });
  }
  people.forEach(p => animPerson(p, t, dt));
  // 顯示器
  drawScope(performance.now() / 1000);
  if (frameNo % 6 === 0) drawMeter();
  if (frameNo % 5 === 0) drawPSU(t);
  if (frameNo % 4 === 0) drawFFT(t);
  if (frameNo % 15 === 0) { drawWallTV(t); drawLaptop(); }
  // 高亮
  if (hlHelper.visible) {
    hlHelper.material.opacity = 0.55 + 0.45 * Math.sin(t * 5);
    projV.set((hlBox.min.x + hlBox.max.x) / 2, hlBox.max.y, (hlBox.min.z + hlBox.max.z) / 2).project(camera);
    const el = $('#hl');
    if (projV.z < 1 && Math.abs(projV.x) < 1.1 && Math.abs(projV.y) < 1.1) { el.style.display = 'block'; el.style.left = ((projV.x + 1) / 2 * innerWidth) + 'px'; el.style.top = ((1 - projV.y) / 2 * innerHeight) + 'px'; }
    else el.style.display = 'none';
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
drawWallTV(0); drawLaptop(); drawMeter(); drawPSU(0); drawFFT(0);
loop();

/* ============================================================
   開始畫面
   ============================================================ */
$('#loadmsg').textContent = '實驗室準備完成！建議使用 Chrome / Edge 以獲得最佳語音效果。';
$('#bStartTour').disabled = false; $('#bStartFree').disabled = false;
async function enter(tour) {
  const st = $('#start'); st.style.transition = 'opacity .5s'; st.style.opacity = 0; st.style.pointerEvents = 'none'; setTimeout(() => st.remove(), 600);
  initAudio();
  if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
  if (tour) { S.autoplay = true; updatePlayBtn(); playStep(0); }
  else { $('#subTxt').textContent = '自由探索模式：點擊儀器、旋鈕、老師和同學看看吧！想聽講解，按下方 ▶ 播放。'; }
}
$('#bStartTour').onclick = () => enter(true);
$('#bStartFree').onclick = () => enter(false);
window.__lab = { S, L, playStep, CTRL, OBJ, camera, orbit, scene, renderer, drawScope, drawFFT, drawWallTV };
