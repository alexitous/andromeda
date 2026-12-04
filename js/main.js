import { Engine } from './gpu.js';
import { GAL, KPC_LY, buildOrbit, haloAt, galAcc } from './halo.js';
import { buildGalaxies, FRAMES } from './galaxy.js';
import { Drone } from './audio.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const params = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const snap = params.has('snap');
const fmt = (x, d = 0) => x.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------- vectores ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function camera(eye, target, up, fov, aspect, shift = 0, shiftY = 0) {
  const f = norm(sub(target, eye));
  const r = norm(cross(f, up));
  const u = cross(r, f);
  const view = new Float32Array([
    r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0,
    -dot(r, eye), -dot(u, eye), dot(f, eye), 1,
  ]);
  const tanFov = Math.tan((fov * Math.PI) / 360);
  const near = 0.02, far = 6000;
  const proj = new Float32Array([
    1 / (tanFov * aspect), 0, 0, 0, 0, 1 / tanFov, 0, 0,
    -shift, -shiftY, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0,
  ]);
  const camRot = new Float32Array([...r, ...u, ...mul(f, -1)]);
  return { view, proj, camRot, tanFov, eye, f, r, u, shift, shiftY };
}
function project(cam, p, w, h) {
  const d = sub(p, cam.eye);
  const z = dot(d, cam.f);
  if (z < 0.05) return null;
  const aspect = w / h;
  const x = dot(d, cam.r) / (z * cam.tanFov * aspect) + cam.shift, y = dot(d, cam.u) / (z * cam.tanFov) + cam.shiftY;
  return [(x * 0.5 + 0.5) * w, (0.5 - y * 0.5) * h, z];
}
const frameMat3 = (F) => new Float32Array([F[0][0], F[1][0], F[2][0], F[0][1], F[1][1], F[2][1], F[0][2], F[1][2], F[2][2]]);
const R0 = frameMat3(FRAMES[0]), R1 = frameMat3(FRAMES[1]);
const MW_NORMAL = [FRAMES[0][0][2], FRAMES[0][1][2], FRAMES[0][2][2]];

// ---------- guion: tiempo simulado y cámara por capítulo ----------
// fw: foco (0 = Vía Láctea, 1 = Andrómeda) · d: distancia (kpc) · el/az: ángulos (°) · sun: vista desde el Sol
const KEYS = [
  { t: 0.0,  fw: 0.0,  d: 85,  el: 38, az: -130, fov: 40, sun: 0, ex: 1.0 },
  { t: 2.5,  fw: 0.0,  d: 75,  el: 9,  az: 196,  fov: 52, sun: 0, ex: 1.0 },
  { t: 4.2,  fw: 0.3,  d: 120, el: 20, az: 200,  fov: 72, sun: 1, ex: 0.9 },
  { t: 4.31, fw: 0.55, d: 150, el: 55, az: -100, fov: 45, sun: 0, ex: 0.6 },
  { t: 4.62, fw: 0.55, d: 300, el: 78, az: -70,  fov: 45, sun: 0, ex: 1.4 },
  { t: 5.6,  fw: 0.55, d: 230, el: 32, az: 10,   fov: 45, sun: 0, ex: 1.15 },
  { t: 7.6,  fw: 0.55, d: 170, el: 24, az: 80,   fov: 45, sun: 0, ex: 1.05 },
  { t: 8.5,  fw: 0.55, d: 290, el: 14, az: 125,  fov: 45, sun: 0, ex: 1.2 },
];
function keyAt(f) {
  const i = clamp(Math.floor(f), 0, KEYS.length - 2), u = clamp(f - i, 0, 1), s = smooth(u);
  const a = KEYS[i], b = KEYS[i + 1], o = {};
  for (const k in a) o[k] = k === 'd' ? Math.exp(lerp(Math.log(a.d), Math.log(b.d), s)) : k === 't' ? lerp(a.t, b.t, u) : lerp(a[k], b[k], s);
  // la vista desde el Sol ocupa la mayor parte del capítulo 2
  if (i === 1) o.sun = smooth(clamp((u - 0.45) / 0.4, 0, 1));
  if (i === 2) o.sun = 1 - smooth(clamp((u - 0.1) / 0.4, 0, 1));
  return o;
}

// ---------- estado ----------
const DT = 0.0015; // 1,5 millones de años por paso
const S = {
  k: 0, kTarget: 0, totalSteps: 0, maxSub: 10,
  free: false, playing: false, speed: 0.2, view: 'com', dust: true, labels: true,
  cam: { ...KEYS[0] }, ptr: { x: 0, y: 0, sx: 0, sy: 0 },
  freeCam: { d: 200, el: 30, az: -60 }, sx: 0, sy: 0, f: 0, chapter: -1, time: 0, fps: 60,
};
const simT = () => S.k * DT;

// ---------- arranque ----------
const canvas = $('#gl');
let E;
try { E = new Engine(canvas); } catch (e) {
  $('#loader-text').textContent = 'Tu navegador no puede ejecutar esta simulación (' + e.message + '). Prueba con Chrome, Edge, Firefox o Safari recientes.';
  throw e;
}
const mobile = matchMedia('(max-width: 820px)').matches || /Mobi|Android/i.test(navigator.userAgent);
const side = Number(params.get('n')) || (mobile ? 512 : 1024);
E.scale = Number(params.get('scale')) || (mobile ? 0.75 : 1);
const fixedScale = params.has('scale');
const orbit = buildOrbit();
const peris = orbit.peris.slice(0, 4);
const h0 = haloAt(orbit, 0);
const drone = new Drone();

const loaderText = $('#loader-text');
setTimeout(async () => {
  const data = buildGalaxies(side, h0.c0, h0.c1, h0.v0, h0.v1);
  E.initParticles(side, data);
  sunInit = { p: [data.pos[0], data.pos[1], data.pos[2]], v: [data.vel[0], data.vel[1], data.vel[2]] };
  sun.p = [...sunInit.p]; sun.v = [...sunInit.v];
  loaderText.textContent = 'Compilando la gravedad…';
  try { await E.ready(); } catch (e) { loaderText.textContent = 'Error de shader: ' + e.message; console.error(e); return; }
  const n = fmt(E.N);
  $('#st-n').textContent = n;
  $('#n-intro').textContent = n;
  buildTimeline();
  document.body.classList.remove('loading');
  window.andromeda = { S, E, orbit, ready: true, simT, sun };
  requestAnimationFrame(frame);
}, 30);

// ---------- el Sol: la misma partícula integrada en la CPU (doble precisión) para seguirla ----------
let sunInit = null;
const sun = { p: [0, 0, 0], v: [0, 0, 0] };
function sunAcc(p, h) {
  const a = [0, 0, 0];
  galAcc(GAL[0], p[0] - h.c0[0], p[1] - h.c0[1], p[2] - h.c0[2], a);
  galAcc(GAL[1], p[0] - h.c1[0], p[1] - h.c1[1], p[2] - h.c1[2], a);
  return a;
}
function sunStep(dt, ha, hb) {
  let a = sunAcc(sun.p, ha);
  for (let i = 0; i < 3; i++) { sun.v[i] += a[i] * dt * 0.5; sun.p[i] += sun.v[i] * dt; }
  a = sunAcc(sun.p, hb);
  for (let i = 0; i < 3; i++) sun.v[i] += a[i] * dt * 0.5;
}

// ---------- scroll ----------
const sections = $$('.chapter');
function chapterPos() {
  const mid = window.scrollY + innerHeight / 2;
  const c = sections.map((s) => s.offsetTop + s.offsetHeight / 2);
  c[0] = innerHeight / 2;
  if (mid <= c[0]) return 0;
  for (let i = 0; i < c.length - 1; i++) if (mid < c[i + 1]) return i + (mid - c[i]) / (c[i + 1] - c[i]);
  return c.length - 1;
}
const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('seen', e.isIntersecting)), { threshold: 0.16 });
sections.forEach((s) => io.observe(s));

// ---------- línea temporal ----------
const TL_MAX = 9;
function buildTimeline() {
  const box = $('#tl-ticks');
  for (let g = 0; g <= TL_MAX; g++) {
    const s = document.createElement('span');
    s.style.left = (g / TL_MAX) * 100 + '%';
    s.textContent = g === 0 ? 'hoy' : `${g}.000 M`;
    box.appendChild(s);
  }
  const names = ['1.er paso', '2.º paso', 'fusión'];
  [peris[0], peris[1], peris[3]].forEach((p, i) => {
    if (!p) return;
    const s = document.createElement('span');
    s.className = 'major';
    s.style.left = (p.t / TL_MAX) * 100 + '%';
    s.textContent = names[i];
    box.appendChild(s);
  });
}
$('#timeline').addEventListener('click', (e) => {
  if (!S.free) return;
  const r = e.currentTarget.getBoundingClientRect();
  setFreeTime(clamp((e.clientX - r.left) / r.width, 0, 1) * TL_MAX);
});

// ---------- controles ----------
$('#btn-sound').addEventListener('click', (e) => {
  const on = !drone.on;
  on ? drone.start() : drone.stop();
  e.currentTarget.setAttribute('aria-pressed', String(on));
});
$$('.mark').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); if (S.free) exitFree(); scrollTo({ top: 0, behavior: 'smooth' }); }));
$('#btn-again').addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));

const iTime = $('#i-time'), iSpeed = $('#i-speed');
function setFreeTime(t) { S.kTarget = Math.round(clamp(t, 0, TL_MAX) / DT); syncFree(); }
function syncFree() {
  iTime.value = Math.round(S.kTarget * DT * 1000);
  $('#o-time').textContent = `${fmt(S.kTarget * DT * 1000)} M años`;
  $('#o-speed').textContent = `${fmt(S.speed * 1000)} M años/s`;
  $('#btn-play').textContent = S.playing ? 'Pausa' : 'Reproducir';
  $('#btn-play').setAttribute('aria-pressed', String(S.playing));
}
function enterFree() {
  S.free = true;
  const c = S.cam;
  S.freeCam = { d: clamp(c.sun > 0.5 ? 200 : c.d, 20, 1500), el: c.el, az: c.az };
  S.view = 'com'; $('#sel-view').value = 'com';
  document.body.classList.add('free-mode');
  $('#free').hidden = false;
  syncFree();
}
function exitFree() {
  S.free = false; S.playing = false;
  document.body.classList.remove('free-mode');
  $('#free').hidden = true;
}
$('#btn-explore').addEventListener('click', () => (S.free ? exitFree() : enterFree()));
$('#btn-explore2').addEventListener('click', enterFree);
$('#btn-back').addEventListener('click', exitFree);
$('#btn-play').addEventListener('click', () => {
  S.playing = !S.playing;
  if (S.playing && S.kTarget * DT >= TL_MAX - 0.01) S.kTarget = 0;
  syncFree();
});
iTime.addEventListener('input', () => { S.playing = false; setFreeTime(+iTime.value / 1000); });
iSpeed.addEventListener('input', () => { S.speed = +iSpeed.value / 1000; syncFree(); });
$('#sel-view').addEventListener('change', (e) => { S.view = e.target.value; });
$('#btn-dust').addEventListener('click', (e) => { S.dust = !S.dust; e.currentTarget.setAttribute('aria-pressed', String(S.dust)); });
$('#btn-labels').addEventListener('click', (e) => { S.labels = !S.labels; e.currentTarget.setAttribute('aria-pressed', String(S.labels)); document.body.classList.toggle('no-labels', !S.labels); });
addEventListener('keydown', (e) => {
  if (!S.free) return;
  if (e.key === 'Escape') exitFree();
  if (e.key === ' ') { e.preventDefault(); $('#btn-play').click(); }
});

const pointers = new Map();
let pinch0 = 0, pinchD0 = 0;
canvas.addEventListener('pointerdown', (e) => {
  if (!S.free) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); pinchD0 = S.freeCam.d; }
});
canvas.addEventListener('pointermove', (e) => {
  if (!S.free || !pointers.has(e.pointerId)) return;
  const p = pointers.get(e.pointerId);
  if (pointers.size === 1) {
    S.freeCam.az -= (e.clientX - p.x) * 0.3;
    S.freeCam.el = clamp(S.freeCam.el + (e.clientY - p.y) * 0.25, -85, 85);
  }
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 2 && pinch0 > 0) {
    const [a, b] = [...pointers.values()];
    S.freeCam.d = clamp((pinchD0 * pinch0) / Math.hypot(a.x - b.x, a.y - b.y), 8, 1500);
  }
});
const up = (e) => { pointers.delete(e.pointerId); pinch0 = 0; };
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', (e) => {
  if (!S.free) return;
  e.preventDefault();
  S.freeCam.d = clamp(S.freeCam.d * Math.exp(e.deltaY * 0.0012), 8, 1500);
}, { passive: false });
addEventListener('pointermove', (e) => { S.ptr.x = (e.clientX / innerWidth) * 2 - 1; S.ptr.y = (e.clientY / innerHeight) * 2 - 1; });

// ---------- telemetría ----------
function lyText(kpc) {
  const ly = kpc * KPC_LY;
  if (ly >= 1e6) return `${fmt(ly / 1e6, 2)} millones a. l.`;
  return `${fmt(Math.round(ly / 1000) * 1000)} a. l.`;
}
const tags = { mw: $('#tag-mw'), m31: $('#tag-m31'), sun: $('#tag-sun') };
function placeTag(el, cam, p, vis) {
  const q = project(cam, p, innerWidth, innerHeight);
  if (!q || vis < 0.02 || q[0] < -50 || q[0] > innerWidth + 50 || q[1] < -50 || q[1] > innerHeight + 50) { el.style.opacity = 0; return; }
  el.style.opacity = vis;
  el.style.transform = `translate3d(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px, 0)`;
}

// brillo de los brotes de formación estelar tras cada paso cercano
function burstAt(t) {
  let b = 0;
  peris.forEach((p, i) => {
    if (t > p.t - 0.12) b += Math.exp(-Math.max(0, t - p.t) / 0.45) * smooth(clamp((t - p.t + 0.12) / 0.16, 0, 1)) * (i === 0 ? 1 : 0.7);
  });
  return Math.min(b, 1.3);
}

// ---------- bucle ----------
let last = performance.now(), hudT = 0, qT = 0, qAcc = 0, qN = 0;
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  S.time += dt;
  const f = (S.f = chapterPos());
  const ch = clamp(Math.round(f), 0, 7);
  if (ch !== S.chapter) S.chapter = ch;
  document.body.classList.toggle('at-intro', f < 0.4 && !S.free);

  // tiempo objetivo
  const key = keyAt(f);
  if (!S.free) S.kTarget = Math.round(key.t / DT);
  else if (S.playing) {
    S.kTarget = Math.min(Math.round(TL_MAX / DT), S.kTarget + Math.max(1, Math.round((S.speed * dt) / DT)));
    if (S.kTarget * DT >= TL_MAX) S.playing = false;
    syncFree();
  }
  // integrar hacia el objetivo (adelante o atrás: el salto de rana es reversible)
  const diff = S.kTarget - S.k;
  const n = Math.min(Math.abs(diff), params.has('sub') ? Number(params.get('sub')) : snap ? 150 : S.maxSub);
  const dir = Math.sign(diff);
  for (let i = 0; i < n; i++) {
    const ta = S.k * DT, tb = (S.k + dir) * DT;
    const ha = haloAt(orbit, ta), hb = haloAt(orbit, tb);
    E.step(dir * DT, ha, hb, GAL);
    sunStep(dir * DT, ha, hb);
    S.k += dir; S.totalSteps++;
    if (S.k === 0) { E.resetParticles(); sun.p = [...sunInit.p]; sun.v = [...sunInit.v]; break; }
  }

  const t = simT();
  const H = haloAt(orbit, t);

  // cámara
  const aspect = innerWidth / innerHeight;
  let tgt;
  if (S.free) {
    const fw = S.view === 'mw' ? 0 : S.view === 'm31' ? 1 : 0.55;
    tgt = { ...S.freeCam, fw, fov: 45, sun: S.view === 'sun' ? 1 : 0, ex: clamp(Math.pow(S.freeCam.d / 200, 0.35), 0.7, 1.8) };
  } else {
    tgt = { ...key };
    tgt.az += S.ptr.sx * 5 + Math.sin(S.time * 0.04) * 4;
    tgt.el += S.ptr.sy * 3;
  }
  S.ptr.sx = lerp(S.ptr.sx, S.ptr.x, 1 - Math.exp(-dt * 2));
  S.ptr.sy = lerp(S.ptr.sy, S.ptr.y, 1 - Math.exp(-dt * 2));
  const kk = snap ? 1 : 1 - Math.exp(-dt * (S.free ? 6 : 2.6));
  const c = S.cam;
  c.d = Math.exp(lerp(Math.log(c.d), Math.log(tgt.d), kk));
  for (const k of ['fw', 'el', 'az', 'fov', 'sun', 'ex']) c[k] = lerp(c[k], tgt[k], kk);

  const focus = mix3(H.c0, H.c1, c.fw);
  // los ángulos de cámara se miden respecto a la línea que une las galaxias (congelada tras el primer paso)
  const Ha = haloAt(orbit, Math.min(t, 4.15));
  const axis = Math.atan2(Ha.c1[1] - Ha.c0[1], Ha.c1[0] - Ha.c0[0]);
  const el = (c.el * Math.PI) / 180, az = (c.az * Math.PI) / 180 + axis;
  const orbitEye = add(focus, mul([Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)], c.d));
  // vista desde el Sol: un poco por encima del plano galáctico, mirando a Andrómeda
  const sunEye = add(sun.p, mul(MW_NORMAL, 0.35));
  const s = smooth(clamp(c.sun, 0, 1));
  const eye = mix3(orbitEye, sunEye, s);
  const look = mix3(focus, H.c1, s);
  const upv = norm(mix3([0, 0, 1], MW_NORMAL, s));
  let fov = c.fov;
  if (aspect < 1) fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * Math.min(1.9, 1.15 / aspect)) * 180) / Math.PI;
  S.sx = lerp(S.sx, S.free || aspect < 1.1 ? 0 : 0.3, kk);
  S.sy = lerp(S.sy, !S.free && aspect < 1.1 ? 0.38 : 0, kk);
  const cam = camera(eye, look, upv, fov, aspect, S.sx, S.sy);
  window.andromeda.dbg = { eye, look, c0: H.c0, c1: H.c1, sun: sun.p, sep: H.sep };

  const arm = 1 - smooth(clamp((t - 3.95) / 0.75, 0, 1));
  const burst = burstAt(t);
  E.render({
    view: cam.view, proj: cam.proj, camRot: cam.camRot, tanFov: cam.tanFov, simT: t, time: S.time,
    c0: H.c0, c1: H.c1, R0, R1, arm, burst, exposure: 0.8 * c.ex * (s > 0.5 ? 0.6 : 1), dust: S.dust,
    bloom: 0.85, fade: 1,
  });

  // etiquetas
  const labelVis = S.free ? 1 : clamp(1.6 - f * 0.6, 0, 1) * (1 - s);
  placeTag(tags.mw, cam, H.c0, labelVis * (H.sep > 60 ? 1 : 0));
  placeTag(tags.m31, cam, H.c1, labelVis * (H.sep > 60 ? 1 : 0));
  const sunVis = S.free ? (S.view === 'sun' ? 0 : 1) : clamp(1 - Math.abs(f - 5.8) / 1.0, 0, 1) + clamp(1 - Math.abs(f - 1.3) / 0.6, 0, 1) * (1 - s);
  placeTag(tags.sun, cam, sun.p, clamp(sunVis, 0, 1));

  drone.update(Math.max(1, H.sep / 25), 1);

  hudT += dt;
  if (hudT > 0.08) {
    hudT = 0;
    const my = t * 1000;
    $('#clk-k').textContent = my < 1 ? 'Hoy' : 'Dentro de';
    $('#clk-v').textContent = fmt(my);
    $('#clk-u').textContent = my < 1 ? 'millones de años' : 'millones de años';
    $('#st-sep').textContent = H.sep < 3 ? 'fusionadas' : lyText(H.sep);
    $('#st-vel').textContent = `${fmt(H.vrel)} km/s`;
    $('#sun-dist').textContent = lyText(Math.hypot(...sub(sun.p, H.com)));
    $('#steps-total').textContent = fmt(S.totalSteps);
    const p = clamp(t / TL_MAX, 0, 1) * 100;
    $('#tl-fill').style.width = p + '%';
    $('#tl-head').style.left = p + '%';
    $('#tl-ghost').style.left = clamp((S.kTarget * DT) / TL_MAX, 0, 1) * 100 + '%';
  }

  // calidad adaptativa: menos subpasos o menos resolución si el equipo no llega
  S.fps = lerp(S.fps, 1 / Math.max(dt, 1e-3), 0.05);
  qAcc += dt; qN++; qT += dt;
  if (qT > 0.5) {
    const avg = qAcc / qN;
    if (avg > 0.026) { S.maxSub = Math.max(2, Math.round(S.maxSub * 0.75)); if (!fixedScale && S.maxSub <= 4) E.scale = Math.max(0.5, E.scale * 0.9); }
    else if (avg < 0.0185) { S.maxSub = Math.min(40, S.maxSub + 2); if (!fixedScale) E.scale = Math.min(mobile ? 0.85 : 1, E.scale * 1.03); }
    qT = qAcc = qN = 0;
  }
  requestAnimationFrame(frame);
}
