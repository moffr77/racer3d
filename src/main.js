import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { buildTrack, envTexture, clamp } from './track.js';
import { buildCity } from './city.js';
import { buildCar } from './car.js';
import { buildRivals, resetRivals, updateRivals } from './rivals.js';
import { makeLevels, loadProgress, saveProgress, scoreRun, isWin } from './levels.js';
import { cardArt } from './cardart.js';
import { MOODS, moodForLevel } from './mood.js';
import { sfx } from './audio.js';
import { ASSETS } from './assets.js';

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('c');
// A device without WebGL, or one whose driver refuses a context, throws right
// here. Catch it and hand a real message to the boot screen instead of dying
// with a blank canvas.
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
} catch (err) {
  if (window.__racerFatal) {
    window.__racerFatal(
      'جهازك مش بيدعم الرسومات المطلوبة',
      'اللعبة محتاجة WebGL للرسومات ثلاثية الأبعاد. جرّب تحديث «Android System WebView» من Google Play، أو العب بالوضع المبسّط.',
      (err && err.message ? err.message : 'WebGL context could not be created'));
  }
  throw err;
}
renderer.setClearColor(0x05060f, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.98;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

// ---- WebGL context loss -------------------------------------------------
// A driver reset or a backgrounded app can take the context away. Without
// these two handlers the canvas stays black while the race keeps running
// invisibly. Here the race stops gently and picks up where it was when the
// context comes back; if it never comes back the player can switch to the
// Canvas-2D mode from the message.
let contextLost = false;
canvas.addEventListener('webglcontextlost', (e) => {
  // preventDefault is what allows the browser to restore the context at all
  if (e && e.preventDefault) e.preventDefault();
  contextLost = true;
  try {
    state.freeze = true;
    window.__racerLostWasRacing = race.mode === 'race';
    if (race.mode === 'race') race.mode = 'paused';
    const box = document.getElementById('glLost');
    if (box) box.classList.add('show');
    if (typeof sfx.music === 'function') sfx.music(false);
  } catch (err) { /* the message still shows */ }
}, false);

canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  try {
    state.freeze = false;
    const box = document.getElementById('glLost');
    if (box) box.classList.remove('show');
    if (window.__racerLostWasRacing) { race.mode = 'race'; window.__racerLostWasRacing = false; }
    resize();
    if (SET.music) sfx.music(true);
  } catch (err) { /* keep playing */ }
}, false);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x1b1d14, 90, 430);

// environment for the metallic paint
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
const envRT = pmrem.fromEquirectangular(envTexture());
scene.environment = envRT.texture;
// real HDRI (Poly Haven, CC0) replaces the procedural env once decoded
new THREE.TextureLoader().load(ASSETS.env, (t) => {
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.PMREMGenerator(renderer);
  g.compileEquirectangularShader();
  const rt = g.fromEquirectangular(t);
  scene.environment = rt.texture;
  g.dispose();
  t.dispose();
});
pmrem.dispose();

// ---------------------------------------------------------------- sky
const SUN_DIR = new THREE.Vector3(-0.34, 0.62, -0.70).normalize();
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    uTop: { value: new THREE.Color(0x070a1c) },
    uMid: { value: new THREE.Color(0x241a4e) },
    uHorizon: { value: new THREE.Color(0xff3d7a) },
    uSun: { value: SUN_DIR.clone() },
    // per-mood sky weights; the defaults are exactly the shipped night look
    uGlow: { value: 0.35 },     // cyan city glow near the horizon
    uSunGlow: { value: 0.30 },  // warm halo around the sun
    uSunDisc: { value: 2.2 },   // the sun disc itself
    uCloud: { value: 0.35 },    // thin cloud bands
    uStar: { value: 0.9 },      // stars
    uWarm: { value: 0.18 },     // warm band right at the horizon
  },
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uSun;
    uniform float uGlow; uniform float uSunGlow; uniform float uSunDisc; uniform float uCloud; uniform float uStar; uniform float uWarm;
    varying vec3 vDir;
    void main() {
      float h = clamp(vDir.y, -1.0, 1.0);
      vec3 col = mix(uHorizon, uMid, smoothstep(-0.03, 0.26, h));
      col = mix(col, uTop, smoothstep(0.20, 0.85, h));
      float d = max(dot(normalize(vDir), normalize(uSun)), 0.0);
      // city glow: magenta near the horizon, cyan higher up
      col += vec3(0.18, 0.55, 0.95) * pow(1.0 - abs(h), 9.0) * uGlow;
      col += uHorizon * pow(d, 5.0) * uSunGlow;
      col += vec3(0.9, 0.95, 1.0) * pow(d, 2600.0) * uSunDisc;
      vec3 sd = normalize(vDir);
      // dusk cloud: two soft layers, one long and one broken, so the sky is not a
      // plain two-stop gradient with a hard horizon
      float c1 = sin(sd.x * 3.1 + sd.z * 1.7) * 0.5 + 0.5;
      float c2 = sin(sd.x * 7.9 - sd.z * 4.3 + 1.7) * 0.5 + 0.5;
      float band = pow(c1 * 0.65 + c2 * 0.35, 1.6);
      float cl = smoothstep(0.02, 0.10, h) * (1.0 - smoothstep(0.22, 0.62, h));
      col += vec3(0.62, 0.42, 0.34) * cl * band * (uCloud + 0.5);
      col += vec3(0.42, 0.26, 0.30) * cl * (1.0 - band) * 0.35;
      // haze sitting on the horizon line, so distant towers stand in air
      col += vec3(0.30, 0.17, 0.20) * pow(1.0 - smoothstep(0.0, 0.09, abs(h)), 2.0);
      // sparse stars high up
      vec3 cell = floor(sd * 220.0);
      float hs = fract(sin(dot(cell, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
      float star = smoothstep(0.9975, 1.0, hs) * smoothstep(0.25, 0.75, sd.y);
      col += vec3(1.0, 0.96, 0.88) * star * uStar;
      col += vec3(0.9, 0.7, 0.4) * pow(1.0 - abs(h), 22.0) * uWarm;
      // colours are in linear working space: encode back to sRGB for display
      gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(0.4545)), 1.0);
    }`,
});
// The dome used to be a fixed 2400 m sphere at the world origin while the
// camera far plane sits at 1500 m, so everything past the far plane was clipped
// away and the sky lost its far half: a straight cut across the whole width,
// navy on one side and dusk on the other. The dome is now a unit sphere pinned
// to the camera and scaled inside the far plane, drawn first with no depth test.
const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), skyMat);
sky.frustumCulled = false;
sky.renderOrder = -1;
skyMat.depthTest = false;
scene.add(sky);
function followSky() {
  sky.position.copy(camera.position);
  sky.scale.setScalar(camera.far * 0.9);
}

// ---------------------------------------------------------------- lights
const hemi = new THREE.HemisphereLight(0x7f9fd8, 0x1a1626, 0.8);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xbfd4ff, 2.1);
sun.castShadow = true;
sun.shadow.mapSize.set(768, 768);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 260;
const SH = 46;
sun.shadow.camera.left = -SH;
sun.shadow.camera.right = SH;
sun.shadow.camera.top = SH;
sun.shadow.camera.bottom = -SH;
sun.shadow.bias = -0.0012;
sun.shadow.normalBias = 0.09;
scene.add(sun);
scene.add(sun.target);

const fill = new THREE.DirectionalLight(0xff5c9a, 0.75);
fill.position.set(40, 30, 60);
scene.add(fill);

// key light that rides with the camera so the player car always reads
const key = new THREE.DirectionalLight(0xdcecff, 1.15);
scene.add(key);
scene.add(key.target);

// ---------------------------------------------------------------- world
const track = buildTrack(scene);
const city = buildCity(scene, track.samples, track.N, track.halfWidth);
const car = buildCar(scene);

// soft contact shadow under the car: the shadow map is too coarse to ground the
// car at speed, so a gradient blob follows it and sells the contact.
const contactShadow = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  // a soft core with a firm edge: at 0.45 through the middle the shadow only
  // darkened the road by ~12% and could not be seen at all under the car
  const rg = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  rg.addColorStop(0, 'rgba(0,0,0,0.96)');
  rg.addColorStop(0.42, 'rgba(0,0,0,0.86)');
  rg.addColorStop(0.74, 'rgba(0,0,0,0.42)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  // The road carries polygonOffset -2 to keep its markings off the tarmac, which
  // wins the depth test against a shadow 3.5 cm above it: the car had no contact
  // shadow at all. Sit it higher and give it its own offset so it always wins.
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 7.4),
    new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, opacity: 1.0,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 2;
  const grp = new THREE.Group();
  grp.add(mesh);
  scene.add(grp);
  return grp;
})();

// ---------------------------------------------------------------- race
const RIVAL_MAX = 5;
const levels = makeLevels();
let progress = loadProgress();
let level = levels[Math.max(0, Math.min(progress.unlocked - 1, levels.length - 1))];
const rivals = buildRivals(scene, RIVAL_MAX, track.samples, track.N, track.halfWidth);
const race = {
  started: false, time: 0, over: false, position: 1, playerTime: 0,
  crashed: false, mode: 'menu', bestLap: null, timedOut: false,
};

// ---------------------------------------------------------------- tyre dust
const DUST_N = 90;
const dustPos = new Float32Array(DUST_N * 3);
const dustLife = new Float32Array(DUST_N);
const dustVel = new Float32Array(DUST_N * 3);
for (let i = 0; i < DUST_N; i++) { dustPos[i * 3 + 1] = -999; dustLife[i] = 0; }
const dustGeo = new THREE.BufferGeometry();
dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
const dustTex = (() => {
  const S = 32;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(226,206,168,0.85)');
  grd.addColorStop(1, 'rgba(226,206,168,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
})();
const dust = new THREE.Points(
  dustGeo,
  new THREE.PointsMaterial({
    size: 1.1, map: dustTex, transparent: true, opacity: 0.5,
    depthWrite: false, blending: THREE.NormalBlending, color: 0xd8c49a, sizeAttenuation: true,
  })
);
dust.frustumCulled = false;
scene.add(dust);
let dustIdx = 0;

function updateDust(dt, speedFrac) {
  const rate = state.onRoad ? 0 : 1;
  const emit = rate * clamp((state.speed - 5) / 20, 0, 1);
  if (emit > 0.02 && Math.random() < emit * 0.9) {
    for (let k = 0; k < 2; k++) {
      const i = dustIdx++ % DUST_N;
      const side = k === 0 ? 1 : -1;
      dustPos[i * 3] = state.pos.x - Math.sin(state.heading) * 1.6 + Math.cos(state.heading) * 0.9 * side;
      dustPos[i * 3 + 1] = state.pos.y + 0.25;
      dustPos[i * 3 + 2] = state.pos.z - Math.cos(state.heading) * 1.6 - Math.sin(state.heading) * 0.9 * side;
      dustVel[i * 3] = (Math.random() - 0.5) * 1.6;
      dustVel[i * 3 + 1] = 0.6 + Math.random() * 0.9;
      dustVel[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
      dustLife[i] = 0.55 + Math.random() * 0.35;
    }
  }
  for (let i = 0; i < DUST_N; i++) {
    if (dustLife[i] > 0) {
      dustLife[i] -= dt;
      dustPos[i * 3] += dustVel[i * 3] * dt;
      dustPos[i * 3 + 1] += dustVel[i * 3 + 1] * dt;
      dustPos[i * 3 + 2] += dustVel[i * 3 + 2] * dt;
      dustVel[i * 3 + 1] -= dt * 0.9;
      if (dustLife[i] <= 0) dustPos[i * 3 + 1] = -999;
    }
  }
  dustGeo.attributes.position.needsUpdate = true;
}

// ---------------------------------------------------------------- speed streak overlay
const streakTex = (() => {
  const Sz = 256;
  const c = document.createElement('canvas');
  c.width = Sz; c.height = Sz;
  const g = c.getContext('2d');
  g.translate(Sz / 2, Sz / 2);
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2;
    const r0 = Sz * (0.16 + Math.random() * 0.22);
    const r1 = r0 + Sz * (0.1 + Math.random() * 0.22);
    g.strokeStyle = 'rgba(200,235,255,' + (0.05 + Math.random() * 0.2) + ')';
    g.lineWidth = 1 + Math.random() * 2.2;
    g.beginPath();
    g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    g.stroke();
  }
  return new THREE.CanvasTexture(c);
})();
const streakMat = new THREE.MeshBasicMaterial({
  map: streakTex, transparent: true, opacity: 0, depthWrite: false, depthTest: false,
  blending: THREE.AdditiveBlending,
});
const streak = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), streakMat);
streak.position.set(0, 0, -1.2);
streak.scale.set(3.2, 2.0, 1);
streak.renderOrder = 10;

// ---------------------------------------------------------------- camera
const camera = new THREE.PerspectiveCamera(64, 1, 0.25, 1500);
camera.add(streak);
scene.add(camera);
const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();

// ---------------------------------------------------------------- state
const N = track.N;
const S = track.samples;
const HW = track.halfWidth;
const MAX_SPEED = 46; // m/s  (~165 km/h)

const state = {
  pos: new THREE.Vector3().copy(S[0].p),
  heading: Math.atan2(S[0].t.x, S[0].t.z),
  speed: 0,
  clock: 0,
  steerSmooth: 0,
  camYaw: 0,
  holdT: 0,
  idx: 0,
  lat: 0,
  onRoad: true,
  started: false,
  lapStart: 0,
  lapTime: 0,
  best: null,
  lap: 0,
  progress: 0,
  lapFlash: 0,
  quality: 1,
  freeCam: false,
  frameMs: 16.7,
  fps: 60,
};
try {
  const b = localStorage.getItem('racer3d_best');
  if (b) state.best = parseFloat(b);
} catch (e) {}

const input = { steer: 0, rawSteer: 0, throttle: 0, brake: 0, tiltLatch: false };

// ---------------------------------------------------------------- input
const keys = new Set();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

const pointers = new Map(); // pointerId -> 'left' | 'right' | 'gas' | 'brake'
function bindPad(el, role, visual) {
  if (!el) return;
  const vis = visual || el;
  const down = (e) => {
    e.preventDefault();
    pointers.set(e.pointerId, role);
    vis.classList.add('on');
    if (el.setPointerCapture) {
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
    }
  };
  const up = (e) => {
    pointers.delete(e.pointerId);
    vis.classList.remove('on');
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  // No pointerleave: a thumb that rolls two pixels off the button keeps the
  // press. The pointer is captured, so the release still arrives here.
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindPad(document.getElementById('padL'), 'left');
bindPad(document.getElementById('padR'), 'right');
bindPad(document.getElementById('gasZone'), 'gas', document.getElementById('btnGas'));
bindPad(document.getElementById('brakeZone'), 'brake', document.getElementById('btnBrake'));
bindPad(document.getElementById('tiltZone'), 'tilt', document.getElementById('btnTilt'));

// ---------- tilt (gyroscope) steering ----------
const tilt = { enabled: false, available: false, raw: 0, center: null, value: 0 };

function tiltAxis() {
  // which euler axis steers depends on how the device is rotated
  const a = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  return Math.abs(a) === 90 ? 'beta' : 'gamma';
}

function onOrient(e) {
  const axis = tiltAxis();
  const v = axis === 'beta' ? e.beta : e.gamma;
  if (v == null || !isFinite(v)) return;
  tilt.available = true;
  if (tilt.center == null) tilt.center = v;
  let d = v - tilt.center;
  // landscape right vs left invert the sign
  const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  if (ang === -90 || ang === 270) d = -d;
  const dz = 2.2;
  if (Math.abs(d) < dz) d = 0;
  else d -= Math.sign(d) * dz;
  tilt.raw = clamp(d / 24, -1, 1);
  const st = document.getElementById('tiltState');
  if (st) st.textContent = tilt.enabled ? 'إمالة' : 'لمس';
}
addEventListener('deviceorientation', onOrient, true);

function toggleTilt() {
  tilt.enabled = !tilt.enabled;
  tilt.center = null;
  const b = document.getElementById('btnTilt');
  if (b) b.classList.toggle('active', tilt.enabled);
  const st = document.getElementById('tiltState');
  if (st) st.textContent = tilt.enabled ? 'إمالة' : 'لمس';
}

function readInput() {
  let btnSteer = 0, thr = 0, brk = 0, tiltBtn = false;
  for (const role of pointers.values()) {
    if (role === 'left') btnSteer -= 1;
    else if (role === 'right') btnSteer += 1;
    else if (role === 'gas') thr = 1;
    else if (role === 'brake') brk = 1;
    else if (role === 'tilt') tiltBtn = true;
  }
  if (tiltBtn && !input.tiltLatch) { input.tiltLatch = true; toggleTilt(); }
  if (!tiltBtn) input.tiltLatch = false;

  if (keys.has('ArrowLeft') || keys.has('KeyA')) btnSteer -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) btnSteer += 1;
  if (keys.has('ArrowUp') || keys.has('KeyW')) thr = 1;
  if (keys.has('ArrowDown') || keys.has('KeyS') || keys.has('Space')) brk = 1;
  if (keys.has('KeyT')) { if (!input.tiltLatch) { input.tiltLatch = true; toggleTilt(); } } else if (!tiltBtn) input.tiltLatch = false;

  input.rawSteer = clamp(btnSteer, -1, 1);
  input.throttle = thr;
  input.brake = brk;
}

// ---------------------------------------------------------------- HUD
const elSpeed = document.getElementById('speed');
const elTime = document.getElementById('time');
const elPosNum = document.getElementById('posNum');
const elLapNum = document.getElementById('lapNum');
const elToast = document.getElementById('toast');
const elCount = document.getElementById('countdown');
const elCountTxt = document.getElementById('countTxt');
const elHit = document.getElementById('hitFlash');
const elWheel = document.getElementById('wheel');
const elGas = document.getElementById('btnGas');
const elBrake = document.getElementById('btnBrake');
const elStreaks = document.getElementById('streaks');
const mapCanvas = document.getElementById('minimap');
const mapCtx = mapCanvas ? mapCanvas.getContext('2d') : null;

// HUD numbers are Latin digits (0-9): at phone sizes the Arabic-Indic zero is a
// bare dot and «٥» is a small ring, so a lone «٠» read as a broken glyph. Arabic
// text keeps its own numerals in prose; game numbers stay Latin.
function ar(v) {
  return String(v);
}

// ONE clock formatter for every time the player reads (HUD countdown, result
// time, best lap, lap toast). Minutes and seconds are separate fields and each
// carries its own unit, so a line scanned right-to-left can never read the
// seconds field as "87": the old "3:08.78" looked like 87.80:3 to an RTL reader.
function clockParts(t) {
  if (t == null || !isFinite(t)) return null;
  const total = Math.max(0, t);
  const m = Math.floor(total / 60);
  let s = Math.floor(total - m * 60);
  let cs = Math.round((total - m * 60 - s) * 100);
  if (cs >= 100) { cs -= 100; s += 1; }
  const mm = s >= 60 ? m + 1 : m;
  const ss = s >= 60 ? 0 : s;
  return { m: mm, s: ss, cs };
}

function clockText(t, withCs) {
  const p = clockParts(t);
  if (!p) return '--';
  const two = (v) => (v < 10 ? '0' : '') + v;
  const sec = ar(two(p.s)) + (withCs ? ('.' + two(p.cs)) : '');
  return (p.m > 0 ? ar(p.m) + ' د ' : '') + sec + ' ث';
}

// result-screen clock: minutes:seconds with a colon. «٥٠ ث» read as a lone dot
// at small sizes, and the colon keeps the two fields apart on every screen.
function scoreClock(t) {
  const total = Math.max(0, Math.round(t));
  const m = Math.floor(total / 60), sec = total % 60;
  // under a minute: «٤٨ ث» with no leading zero field. The Arabic-Indic zero is
  // a dot, so «٠:٤٨» read as «:٤٨» on a phone screen.
  if (m === 0) return ar(sec) + '<span class="u">ث</span>';
  return ar(m) + '<span class="u">د</span>' + ar(sec) + '<span class="u">ث</span>';
}

function clockHTML(t, withCs) {
  const p = clockParts(t);
  if (!p) return '<span class="tn">--</span>';
  const two = (v) => (v < 10 ? '0' : '') + v;
  // «3د4ث» was the HUD countdown: the unit letters sit at 0.6em of a 3.2vmin
  // field, about 7 px on a phone, and read as punctuation. The field is isolated
  // LTR, so a colon holds the two numbers apart with no direction risk, and the
  // unit letters are gone from the countdown.
  return '<span class="tn">' + ar(p.m) + '</span>'
    + '<span class="tsep">:</span>'
    + '<span class="tn">' + ar(two(p.s)) + '</span>'
    + (withCs ? '<span class="tcs">' + ar('\u066B' + two(p.cs)) + '</span>' : '');
}

function hud() {
  // every number in the HUD is Arabic-Indic. A counter shows the digit «٠»: the
  // word «صفر» belongs in prose, and inside a gauge it reads as a label, not a
  // number.
  const kmh = Math.round(state.speed * 3.6);
  elSpeed.textContent = ar(kmh);
  // the clock is the stage limit counting down: it starts at a real number
  // instead of four Arabic-Indic zeros, which render as four dots
  const left = Math.max(0, (level.timeLimit || 0) - race.time);
  elTime.innerHTML = clockHTML(left, false);
  elTime.classList.toggle('low', left <= 15);
  elPosNum.textContent = ar(race.position) + '/' + ar(level.rivals + 1);
  if (elHit) elHit.style.opacity = (state.flash || 0).toFixed(2);
  if (elWheel) elWheel.style.transform = 'rotate(' + (state.steerSmooth * 120).toFixed(1) + 'deg)';
  if (elGas) elGas.classList.toggle('down', !!input.throttle);
  if (elBrake) elBrake.classList.toggle('down', !!input.brake);
  elLapNum.textContent = ar(Math.min(state.lap + 1, level.laps)) + '/' + ar(level.laps);
}

// ---- minimap
const mapPath = (() => {
  if (!mapCtx) return null;
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const s2 of S) {
    minX = Math.min(minX, s2.p.x); maxX = Math.max(maxX, s2.p.x);
    minZ = Math.min(minZ, s2.p.z); maxZ = Math.max(maxZ, s2.p.z);
  }
  const pad = 18;
  const w = mapCanvas.width, h = mapCanvas.height;
  const sc = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxZ - minZ));
  const ox = (w - (maxX - minX) * sc) / 2 - minX * sc;
  const oz = (h - (maxZ - minZ) * sc) / 2 - minZ * sc;
  return {
    pts: S.map((s2) => [s2.p.x * sc + ox, s2.p.z * sc + oz]),
    at(x, z) { return [x * sc + ox, z * sc + oz]; },
  };
})();

function drawMap() {
  if (!mapCtx || !mapPath) return;
  const w = mapCanvas.width, h = mapCanvas.height;
  mapCtx.clearRect(0, 0, w, h);
  mapCtx.lineJoin = 'round';
  mapCtx.strokeStyle = 'rgba(120,200,255,0.28)';
  mapCtx.lineWidth = 7;
  mapCtx.beginPath();
  mapPath.pts.forEach(([x, y], i) => (i ? mapCtx.lineTo(x, y) : mapCtx.moveTo(x, y)));
  mapCtx.closePath();
  mapCtx.stroke();
  mapCtx.strokeStyle = 'rgba(150,225,255,0.75)';
  mapCtx.lineWidth = 2.4;
  mapCtx.stroke();
  // rivals
  for (const r of rivals) {
    if (!r.active) continue;
    const [x, y] = mapPath.at(r.pos.x, r.pos.z);
    mapCtx.fillStyle = 'rgba(255,255,255,0.55)';
    mapCtx.beginPath(); mapCtx.arc(x, y, 3, 0, 6.283); mapCtx.fill();
  }
  // start line
  const [sx, sy] = mapPath.pts[0];
  mapCtx.fillStyle = '#ffd166';
  mapCtx.beginPath(); mapCtx.arc(sx, sy, 4, 0, 6.283); mapCtx.fill();
  // player
  const [px, py] = mapPath.at(state.pos.x, state.pos.z);
  mapCtx.fillStyle = '#ff4d6d';
  mapCtx.beginPath(); mapCtx.arc(px, py, 5.5, 0, 6.283); mapCtx.fill();
  mapCtx.strokeStyle = 'rgba(255,120,150,.9)';
  mapCtx.lineWidth = 2;
  mapCtx.beginPath(); mapCtx.arc(px, py, 9, 0, 6.283); mapCtx.stroke();
}

// ---------------------------------------------------------------- physics
const fwd = new THREE.Vector3();
const tmpV = new THREE.Vector3();

function nearestIndex(p, hint) {
  let best = hint, bestD = Infinity;
  const span = 26;
  for (let k = -span; k <= span; k++) {
    const i = (hint + k + N) % N;
    const s = S[i];
    const dx = p.x - s.p.x, dz = p.z - s.p.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = i; }
  }
  // sanity: if we are far from the local window, do a coarse global scan
  if (bestD > 60 * 60) {
    for (let i = 0; i < N; i += 6) {
      const s = S[i];
      const dx = p.x - s.p.x, dz = p.z - s.p.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return best;
}

function step(dt, dtReal) {
  state.clock += dt;
  readInput();
  if (race.count > 0) {
    // lights still red: hold the car at the line, engine free to rev
    state.revInput = input.throttle;
    input.throttle = 0; input.brake = 0; input.rawSteer = 0; input.steer = 0;
    state.speed = 0;
  } else if (state.revInput) {
    state.revInput = 0;
  }
  if (state.autopilot) {
    // demo driver: aims a few samples down the road (used for capture videos)
    const look = (state.idx + 10 + Math.floor(state.speed * 0.45)) % N;
    const ap = S[look];
    const desired = Math.atan2(ap.p.x - state.pos.x, ap.p.z - state.pos.z);
    let aerr = desired - state.heading;
    while (aerr > Math.PI) aerr -= Math.PI * 2;
    while (aerr < -Math.PI) aerr += Math.PI * 2;
    // the yaw model applies -steer, so the demo driver has to negate the error
    // or it steers away from the road and grinds along the barrier
    input.rawSteer = clamp(-aerr * 2.2, -1, 1);
    input.throttle = 1;
    input.brake = 0;
  }
  if (race.mode !== 'race') { input.throttle = 0; input.brake = 0; input.rawSteer = 0; }

  // longitudinal
  const speedFrac = state.speed / MAX_SPEED;
  // --- audio: engine follows speed, scrape off-road, crash on hard hits
  const revving = race.count > 0 && state.revInput;
  const engineFrac = revving ? 0.10 + 0.22 * Math.abs(Math.sin(state.clock * 3.4)) : speedFrac;
  sfx.engineUpdate(engineFrac, (input.throttle || state.revInput) ? 1 : 0, state.onRoad);
  sfx.scrape(!state.onRoad && state.speed > 6);
  sfx.squeal(state.onRoad && state.speed > 15 && Math.abs(state.steerSmooth || 0) > 0.45, speedFrac);
  const dSpeed = (state._prevSpeed || state.speed) - state.speed;
  state._prevSpeed = state.speed;
  if (dSpeed > 11 && state.speed > 4) {
    sfx.play('crash', 0.75, 0.9 + Math.random() * 0.25);
    buzz(28);
    state.shake = Math.min(1, 0.30 + dSpeed / 26);
    state.flash = Math.min(0.75, 0.30 + dSpeed / 40);
  }
  state.shake = Math.max(0, (state.shake || 0) - dt * 2.4);
  state.flash = Math.max(0, (state.flash || 0) - dt * 1.8);
  const offPenalty = state.onRoad ? 1 : 0.42;
  if (input.throttle) {
    const a = 8.6 * offPenalty * (1 - 0.62 * speedFrac);
    state.speed += a * dt;
  }
  if (input.brake) {
    state.speed -= 19 * dt;
  }
  if (!input.throttle && !input.brake) {
    state.speed -= (2.6 + 0.0016 * state.speed * state.speed) * dt;
  }
  if (!state.onRoad) state.speed -= 3.5 * dt;
  // engine braking near top speed (and a hard ceiling off-road)
  const cap = state.onRoad ? MAX_SPEED : MAX_SPEED * 0.55;
  if (state.speed > cap) state.speed -= (state.speed - cap) * 2.4 * dt;
  if (state.speed > MAX_SPEED * 1.02) state.speed = MAX_SPEED * 1.02;
  if (state.speed < 0) state.speed = 0;

  // steering: analog target (tilt is analog, buttons ramp up while held)
  let target;
  const sens = SET.steer || 1;
  if (tilt.enabled && tilt.available) {
    target = clamp(tilt.raw * sens, -1, 1);
    if (Math.abs(input.rawSteer) > 0.1) target = clamp(input.rawSteer * sens, -1, 1); // buttons still work
  } else {
    if (input.rawSteer !== 0) {
      state.holdT = Math.min(state.holdT + dt, 1.2);
      const ramp = 0.45 + 0.55 * Math.min(1, state.holdT / 0.7);
      target = clamp(input.rawSteer * ramp * sens, -1, 1);
    } else {
      state.holdT = Math.max(0, state.holdT - dt * 3);
      target = 0;
    }
  }
  state.steerSmooth += (target - state.steerSmooth) * (1 - Math.exp(-dt * (input.rawSteer === 0 && !(tilt.enabled && tilt.available) ? 7.5 : 5.2)));
  const steerAngle = state.steerSmooth;
  const grip = state.onRoad ? 1 : 0.55;
  // bicycle-style yaw: the car turns around its own vertical axis, and it always
  // travels along the direction its nose points.
  const speedFactor = clamp(state.speed / 9, 0, 1) * (1 - 0.45 * speedFrac);
  // screen-right = world -X for a camera looking down +Z, so the yaw sign is
  // flipped here to match the button the player pressed
  const yawRate = -1.05 * steerAngle * speedFactor * grip * (state.speed < 0 ? -1 : 1);
  state.heading += yawRate * dt;

  // integrate along the nose direction
  fwd.set(Math.sin(state.heading), 0, Math.cos(state.heading));
  state.pos.x += fwd.x * state.speed * dt;
  state.pos.z += fwd.z * state.speed * dt;

  // project onto the circuit
  const prevIdx = state.idx;
  const idx = nearestIndex(state.pos, state.idx);
  state.idx = idx;
  const s = S[idx];
  const dx = state.pos.x - s.p.x, dz = state.pos.z - s.p.z;
  const lat = dx * s.r.x + dz * s.r.z;
  const along = dx * s.t.x + dz * s.t.z;
  state.lat = lat;
  state.onRoad = Math.abs(lat) <= HW;

  // ---- gentle help: only when the car is already running wide, ease the nose
  // back toward the road so it stays playable (no lateral sliding).
  if (state.onRoad && state.speed > 2) {
    const tHead = Math.atan2(s.t.x, s.t.z);
    let dh = tHead - state.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const wide = clamp((Math.abs(lat) / HW - 0.62) / 0.38, 0, 1);
    state.heading += dh * wide * 0.55 * dt;
  }

  // ---- soft guard rail: never let the car slide off the tarmac
  const RAIL = HW - 1.05;
  if (Math.abs(lat) > RAIL) {
    const over = Math.abs(lat) - RAIL;
    const sg = Math.sign(lat);
    state.pos.x -= s.r.x * sg * over;
    state.pos.z -= s.r.z * sg * over;
    state.speed *= Math.max(0, 1 - 1.4 * dt);
    state.lat = sg * RAIL;
    // scraping the barrier must not let the car spin in place: bleed the nose
    // back toward the road while it is pressed against the wall.
    const intoWall = sg * (fwd.x * s.r.x + fwd.z * s.r.z);
    if (intoWall > 0.02) {
      const tHead = Math.atan2(s.t.x, s.t.z);
      let dh2 = tHead - state.heading;
      while (dh2 > Math.PI) dh2 -= Math.PI * 2;
      while (dh2 < -Math.PI) dh2 += Math.PI * 2;
      state.heading += dh2 * Math.min(1, dt * 5.0);
      state.steerSmooth *= Math.max(0, 1 - dt * 6);
    }
  }

  // height: interpolate along the segment using the neighbour sample
  const nb = S[(idx + (along >= 0 ? 1 : N - 1)) % N];
  const segLen = Math.max(0.001, s.p.distanceTo(nb.p));
  const f = clamp(Math.abs(along) / segLen, 0, 1);
  const roadY = s.p.y + (nb.p.y - s.p.y) * f;
  let y = roadY;
  if (!state.onRoad) {
    const over = Math.abs(lat) - HW;
    y = roadY - Math.min(over / 70, 1) * 11;
  }
  state.pos.y = y;

  // keep the car roughly on the circuit when it strays very far
  if (Math.abs(lat) > 90) {
    state.pos.x = s.p.x + s.r.x * Math.sign(lat) * 40;
    state.pos.z = s.p.z + s.r.z * Math.sign(lat) * 40;
    state.speed *= 0.5;
  }

  // orientation from road slope + banking
  const pitch = state.onRoad ? Math.asin(clamp(s.t.y, -1, 1)) : 0;
  const roll = state.onRoad ? s.bank * 1.1 : 0;
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(pitch, state.heading, roll, 'YXZ')
  );
  car.group.position.copy(state.pos);
  car.group.quaternion.slerp(q, 1 - Math.exp(-dt * 14));
  contactShadow.position.set(state.pos.x, state.pos.y + 0.07, state.pos.z);
  contactShadow.rotation.y = state.heading;

  // wheels
  const spin = (state.speed / 0.37) * dt;
  for (const w of car.wheels) {
    w.mesh.rotation.x -= spin;
    if (w.front) w.pivot.rotation.y = -state.steerSmooth * 0.42;
  }
  car.headMat.emissiveIntensity = 1.5;
  car.tailMat.emissiveIntensity = input.brake ? 3.2 : 1.0;

  // lap timing
  const now = state.clock;
  if (!state.started && race.count <= 0 && (input.throttle || state.speed > 0.5)) {
    state.started = true;
    state.lapStart = now;
  }
  if (state.started) {
    state.lapTime = now - state.lapStart;
      let dd = idx - prevIdx;
    if (dd > N / 2) dd -= N;
    if (dd < -N / 2) dd += N;
    if (Math.abs(dd) < 40 && state.speed > 1) state.progress += dd;
    if (state.progress >= N) state.progress -= N;
    if (state.progress < -10) state.progress = 0;
    // a lap counts when the car actually drives across the start line on the road
    const crossed = prevIdx > N - 70 && idx < 70 && state.speed > 3 && Math.abs(lat) < HW * 1.6;
    if (crossed && now - state.lapStart > 8) {
      const lapT = now - state.lapStart;
      state.lap += 1;
      race.bestLap = Math.min(race.bestLap == null ? Infinity : race.bestLap, lapT);
      // state.best is the all-time best lap, kept across races. A first lap with
      // no previous record is saved silently; only a lap that beats a real
      // previous best is announced as a record.
      const prevBest = state.best;
      if (prevBest == null) {
        state.best = lapT;
        try { localStorage.setItem('racer3d_best', String(lapT)); } catch (e) {}
      } else if (lapT < prevBest) {
        state.best = lapT;
        try { localStorage.setItem('racer3d_best', String(lapT)); } catch (e) {}
        showToast('أفضل لفة! ' + clockText(lapT, false));
      } else {
        showToast('لفة ' + clockText(lapT, false));
      }
      sfx.lap();
      buzz(18);
      state.lapStart = now;
    }
  }

  // ---- race state
  if (state.started && race.mode === 'race') {
    race.time += dt;
    updateRivals(rivals, dt, S, N, HW, race.time, state.pos, state.lap);
    let ahead = 0;
    const myProg = state.lap * N + state.progress;
    for (const r of rivals) {
      if (!r.active) continue;
      if (r.finished) { ahead++; continue; }
      const rp = r.lap * N + r.progress;
      if (rp > myProg + 2) ahead++;
    }
    race.position = ahead + 1;
    if (state.lap >= level.laps) {
      race.playerTime = race.time;
      finishLevel();
    } else if (race.time >= level.timeLimit) {
      // the clock is real: run out of time and the race ends here
      race.timedOut = true;
      race.playerTime = race.time;
      finishLevel();
    }
  }

  // sun + shadow frustum follow the car
  sun.position.set(state.pos.x + mood.sunOffset.x, state.pos.y + mood.sunOffset.y, state.pos.z + mood.sunOffset.z);
  sun.target.position.copy(state.pos);
  sun.target.updateMatrixWorld();

  // camera: a real chase cam that sits behind the car's heading and swings
  // round with it, so the road turns on screen instead of the car sliding.
  if (state.freeCam) return;
  let cdh = state.heading - state.camYaw;
  while (cdh > Math.PI) cdh -= Math.PI * 2;
  while (cdh < -Math.PI) cdh += Math.PI * 2;
  // small lag only: the camera yaw trails the car by a few degrees, never more
  state.camYaw += cdh * (1 - Math.exp(-Math.min(dtReal, 0.1) * 9.0));
  // a touch higher and further back: the old rig sat so low that the horizon
  // filled the top third and you could not read the road ahead
  const camDist = 7.9 + speedFrac * 1.5;
  const camHeight = 5.15 + speedFrac * 0.45;
  // rigid rig: the camera is always exactly behind the car along camYaw, so the
  // car stays dead centre on screen while the world swings past it.
  // slight side offset: a 3/4 chase view reads far better than dead-behind
  const camSide = 0.95;
  const rgt = { x: Math.cos(state.camYaw), z: -Math.sin(state.camYaw) };
  camPos.set(
    state.pos.x - Math.sin(state.camYaw) * camDist + rgt.x * camSide,
    state.pos.y + camHeight,
    state.pos.z - Math.cos(state.camYaw) * camDist + rgt.z * camSide
  );
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  // a hint of body roll through the corners, like a real chase camera
  camera.rotateZ(-state.steerSmooth * 0.035);
  if (state.shake > 0.01) {
    const sk = state.shake * 0.55;
    camera.position.x += (Math.random() - 0.5) * sk;
    camera.position.y += (Math.random() - 0.5) * sk * 0.7;
  }
  if (!state.onRoad && state.speed > 4) {
    camera.position.x += (Math.random() - 0.5) * 0.08;
    camera.position.y += (Math.random() - 0.5) * 0.08;
  } else if (speedFrac > 0.5) {
    const sh = (speedFrac - 0.5) * 0.05;
    camera.position.x += (Math.random() - 0.5) * sh;
    camera.position.y += (Math.random() - 0.5) * sh;
  }
  camLook.set(
    state.pos.x + Math.sin(state.camYaw) * 9.0,
    state.pos.y + 1.25,
    state.pos.z + Math.cos(state.camYaw) * 9.0
  );
  camera.lookAt(camLook);

  // key light from the camera side, aimed at the car
  key.position.copy(camera.position).add(new THREE.Vector3(0, 3.2, 0));
  key.target.position.copy(state.pos);

  // rim light from behind: separates the car from the dark road
  if (rim) {
    rim.position.set(
      state.pos.x - Math.sin(state.camYaw) * 5.5,
      state.pos.y + 2.6,
      state.pos.z - Math.cos(state.camYaw) * 5.5
    );
    rim.target.position.copy(state.pos);
  }

  const fov = 64 + 15 * speedFrac * speedFrac;
  if (Math.abs(camera.fov - fov) > 0.15) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  updateDust(dt, speedFrac);

  // speed streaks
  // the camera-attached streak plane also painted over the grass and sky: the
  // speed feel comes from the FOV and the dust instead.
  streakMat.opacity = 0;
  streak.rotation.z += dt * 0.6;
  // the full-screen streak overlay is gone: it painted over the sky, the city and
  // the grass, and read as scratches on the lens. The in-scene streak mesh stays.
  elStreaks.style.opacity = '0';

  // lap flash
  if (state.lapFlash > 0) {
    state.lapFlash -= dt;
    if (state.lapFlash <= 0) elToast.classList.remove('show');
  }
}

// ---------------------------------------------------------------- screens
const elLevelScreen = document.getElementById('levelScreen');
const elSettings = document.getElementById('settingsScreen');

// ---------------------------------------------------------------- settings
const SET_DEF = { sfx: 0.8, music: true, musicVol: 0.5, quality: 'auto', vib: true, steer: 1 };
const SET = Object.assign({}, SET_DEF);
try {
  const raw = localStorage.getItem('racer3d.settings');
  if (raw) Object.assign(SET, JSON.parse(raw));
} catch (e) { /* private mode: keep defaults */ }

function saveSet() {
  try { localStorage.setItem('racer3d.settings', JSON.stringify(SET)); } catch (e) {}
}

function buzz(ms) {
  if (!SET.vib) return;
  if (navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) {} }
}

function applySet() {
  sfx.setVolume(SET.sfx);
  sfx.setMusicVolume(SET.musicVol == null ? 0.5 : SET.musicVol);
  sfx.music(SET.music);
  // 'mid' drops shadows and post-processing: the two heaviest things on a weak phone
  if (sun) sun.castShadow = SET.quality !== 'mid';
  if (SET.quality === 'auto') {
    quality = 1;
  } else {
    quality = SET.quality === 'high' ? 1 : 0.72;
  }
  resize();
  // reflect the state in the panel
  const rng = document.getElementById('setSfx');
  if (rng) rng.value = String(Math.round(SET.sfx * 100));
  const mb = document.getElementById('setMusic');
  if (mb) { mb.textContent = SET.music ? 'شغالة' : 'مقفولة'; mb.classList.toggle('on', SET.music); }
  const vb = document.getElementById('setVib');
  if (vb) { vb.textContent = SET.vib ? 'مفتوح' : 'مقفول'; vb.classList.toggle('on', SET.vib); }
  const sb = document.getElementById('setSteer');
  if (sb) sb.value = String(Math.round((SET.steer || 1) * 100));
  const mv = document.getElementById('setMusicVol');
  if (mv) mv.value = String(Math.round((SET.musicVol == null ? 0.5 : SET.musicVol) * 100));
  const pf = document.getElementById('setPerf');
  if (pf) pf.textContent = SET.perf ? 'مفتوحة' : 'مقفولة';
  const sv = (id, v) => {
    const e = document.getElementById(id);
    if (e) e.innerHTML = '<span class="sv">' + ar(Math.round(v)) + '</span><span class="su">٪</span>';
  };
  sv('setSfxVal', (SET.sfx == null ? 0.8 : SET.sfx) * 100);
  sv('setMusicVolVal', (SET.musicVol == null ? 0.5 : SET.musicVol) * 100);
  sv('setSteerVal', (SET.steer == null ? 1 : SET.steer) * 100);
  const q = document.getElementById('setQuality');
  if (q) {
    for (const b of q.querySelectorAll('button')) b.classList.toggle('on', b.dataset.q === SET.quality);
  }
}

function openSettings() {
  applySet();
  if (elSettings) elSettings.classList.add('show');
}

function closeSettings() {
  if (elSettings) elSettings.classList.remove('show');
  saveSet();
}
const elGrid = document.getElementById('levelGrid');
const elProgressTxt = document.getElementById('progressTxt');
const elPause = document.getElementById('pauseScreen');
const elResult = document.getElementById('resultScreen');
const elRStars = document.getElementById('rStars');
const elRPos = document.getElementById('rPos');
const elRTime = document.getElementById('rTime');
const elRBest = document.getElementById('rBest');
const elRTitle = document.getElementById('rTitle');
const btnNext = document.getElementById('btnNext');

function starsHtml(n) {
  let h = '';
  // earned stars are solid, missing ones are hollow, so the difference reads at a glance
  for (let i = 0; i < 3; i++) h += i < n ? '<i>\u2605</i>' : '\u2606';
  return h;
}

function renderLevels() {
  if (!elGrid) return;
  elGrid.innerHTML = '';
  const done = Object.keys(progress.stars).filter((k) => progress.stars[k] > 0).length;
  // Arabic-Indic digits are bidi class AN and reverse inside an RTL line, so
  // each number gets its own isolated span: the counter always reads 0 / 50.
  if (elProgressTxt) {
    elProgressTxt.innerHTML = '<span class="pc">خلصت</span><span>' + ar(done) + '</span><span>/</span><span>' + ar(levels.length) + '</span>';
  }
  const tierName = ['مبتدئ', 'محترف', 'خبير', 'أسطورة'];
  for (const lv of levels) {
    const locked = lv.n > progress.unlocked;
    const st = progress.stars[lv.n] || 0;
    const bt = progress.best[lv.n] || 0;
    const d = document.createElement('div');
    d.className = 'lv t' + lv.tier + (locked ? ' locked' : '') +
      (lv.n === progress.unlocked ? ' next' : '') + (st ? ' done' : '');
    d.style.backgroundImage = 'url(' + cardArt(lv.tier, lv.n) + ')';
    // «مركز 3» on its own did not say what it wanted: it is a finishing
    // position, and on the first levels the target is simply to finish, which
    // the same words made look like a real requirement.
    const chal = lv.kind === 'time' ? 'وقت' : lv.kind === 'clean' ? 'بدون تصادم'
      : lv.place > lv.rivals ? 'خلص السباق' : lv.place === 1 ? 'فوز' : 'مركز ' + ar(lv.place) + ' أو أحسن';
    const lockSvg = '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="#dff0ff" stroke-width="2.1" stroke-linecap="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" fill="rgba(8,12,24,.85)"/><path d="M8.4 10.5V8a3.6 3.6 0 0 1 7.2 0v2.5"/></svg>';
    d.innerHTML = '<div class="scrim"></div>' +
      '<div class="tierTag">' + (tierName[lv.tier - 1] || '') + '</div>' +
      '<div class="n">' + ar(lv.n) + '</div>' +
      '<div class="meta"><span class="t">' + (bt ? 'أفضل ' + scoreClock(bt) : chal) + '</span>' +
      '<span class="stars">' + starsHtml(st) + '</span></div>' +
      (locked ? '<div class="lock">' + lockSvg + '</div>' : '');
    if (!locked) d.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (racerMode() === 'soft') { startSoftAt(lv.n); return; }
      startLevel(lv.n);
    });
    elGrid.appendChild(d);
  }
}

// one skyline "poster" per difficulty tier, drawn once and reused on the cards

function showMenu() {
  race.mode = 'menu';
  elLevelScreen.classList.add('show');
  elPause.classList.remove('show');
  elResult.classList.remove('show');
  showLeave(false);
  if (elSettings) elSettings.classList.remove('show');
  document.getElementById('hud').style.display = 'none';
  renderLevels();
  sfx.music(SET.music);
}

function startLevel(n) {
  try { sessionStorage.setItem('racer3d_lastLevel', JSON.stringify({ n, ts: Date.now() })); } catch (e) {}
  sfx.init(); sfx.engine(true);
  sfx.music(false);
  const lv = levels[Math.max(0, Math.min(n - 1, levels.length - 1))];
  level = lv;
  progress.unlocked = Math.max(progress.unlocked, lv.n);
  saveProgress(progress);

  state.pos.copy(S[0].p);
  state.heading = Math.atan2(S[0].t.x, S[0].t.z);
  state.speed = 0;
  state.idx = 0;
  state.lap = 0;
  state.progress = 0;
  state.started = false;
  state.clock = 0;
  race.count = 3.0;
  race.countN = 4;
  state.lapStart = 0;
  state.steerSmooth = 0;
  state.camYaw = state.heading;
  state.holdT = 0;
  state.freeCam = false;

  rivals.forEach((r, i) => { r.active = i < lv.rivals; r.mesh.visible = i < lv.rivals; });
  resetRivals(rivals, S, N, 0);
  for (const r of rivals) if (!r.active) r.mesh.visible = false;

  applyMood(moodForLevel(lv.n));
  race.over = false;
  race.time = 0;
  race.bestLap = null;
  race.started = false;
  race.timedOut = false;
  race.position = lv.rivals + 1;
  race.crashed = false;
  race.bestLap = null;

  camPos.set(state.pos.x - Math.sin(state.heading) * 6, state.pos.y + 2.2, state.pos.z - Math.cos(state.heading) * 6);
  camLook.copy(state.pos);
  car.group.position.copy(state.pos);

  elLevelScreen.classList.remove('show');
  elPause.classList.remove('show');
  elResult.classList.remove('show');
  showLeave(false);
  document.getElementById('hud').style.display = 'block';
  race.mode = 'race';
  hud();
  drawMap();
  showToast('المرحلة ' + ar(lv.n) + ' · ' + ar(lv.laps) + ' لفة');
}

function finishLevel() {
  sfx.engine(false); sfx.scrape(false); sfx.play('win', 0.85);
  race.over = true;
  race.mode = 'result';
  const won = !race.timedOut && isWin(level, race.position, race.time);
  const stars = won ? Math.max(1, scoreRun(level, race.position, race.time, race.crashed)) : 0;
  if (stars > 0) {
    progress.stars[level.n] = Math.max(progress.stars[level.n] || 0, stars);
    progress.unlocked = Math.max(progress.unlocked, Math.min(level.n + 1, levels.length));
    saveProgress(progress);
  }
  // a star count alone never told the player whether they got faster: the level
  // keeps its best time, and a run that beats it is announced
  const prevBest = progress.best[level.n] || 0;
  const record = won && (!prevBest || race.time < prevBest);
  if (record) { progress.best[level.n] = race.time; saveProgress(progress); }
  // "نجحت" only when the run actually earned it: last place on a level whose
  // target is just to finish still passes the level, but it is not a win.
  const title = race.timedOut ? 'خلص الوقت'
    : !won ? 'حاول تاني'
      : record ? 'رقم جديد!'
        : level.n === levels.length ? 'أنهيت كل المراحل!'
          : (stars >= 2 ? 'خلصت السباق!' : 'خلصت المرحلة');
  elRTitle.textContent = title;
  elRStars.innerHTML = starsHtml(stars);
  elRPos.textContent = ar(race.position) + '/' + ar(level.rivals + 1);
  elRTime.innerHTML = scoreClock(race.time);
  // best lap of THIS race, never larger than the total: the old line showed the
  // all-time best from storage, which read as "faster than the whole race"
  const bestOfRace = race.bestLap != null ? Math.min(race.bestLap, race.time) : race.time;
  elRBest.innerHTML = scoreClock(bestOfRace);
  if (btnNext) btnNext.disabled = !won || level.n >= levels.length;
  elResult.classList.add('show');
}

// ---------------------------------------------------------------- back key
// A back press never throws a race away. The first press pauses it, the second
// asks whether to leave, and the run survives both: a thumb on the wrong edge
// of the phone used to quit the app and lose the race.
const elLeave = document.getElementById('leaveScreen');
const elGlLost = document.getElementById('glLost');

function showLeave(on) {
  if (elLeave) elLeave.classList.toggle('show', !!on);
}

function backStep() {
  // a card that has to be read (lost graphics, a boot failure) is not a race to
  // pause: back there means "let me out"
  if (elGlLost && elGlLost.classList.contains('show')) return 'exit';
  // the question itself is the first thing to close, so back never stacks it
  if (elLeave && elLeave.classList.contains('show')) { showLeave(false); return 'paused'; }
  if (elSettings && elSettings.classList.contains('show')) {
    closeSettings();
    return race.mode === 'paused' ? 'paused' : 'menu';
  }
  if (race.mode === 'race') { pauseRace(); return 'paused'; }
  if (race.mode === 'paused') { showLeave(true); return 'paused'; }
  if (race.mode === 'result') { showMenu(); return 'menu'; }
  return 'exit';
}
window.__racer3dBack = backStep;

// A phone call or an app switch must not cost the run: the moment the page is
// hidden the race pauses itself, so the player comes back to the same corner.
addEventListener('visibilitychange', () => {
  if (document.hidden && race.mode === 'race') pauseRace();
});

function pauseRace() {
  if (race.mode !== 'race') return;
  race.mode = 'paused';
  elPause.classList.add('show');
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  const r = renderer;
  const perfBox = document.getElementById('perfBox');
  if (perfBox) perfBox.classList.toggle('on', !!SET.perf);
  if (SET.perf) {
    set('perfFps', ar(Math.round(state.fps || 0)));
    set('perfMs', ar((state.frameMs || 0).toFixed(1)));
    set('perfQ', ar((state.quality || 1).toFixed(2)));
  }
  // Arabic-Indic digits are bidi class AN, so "1000×450" written as one string
  // comes out visually reversed (450 first) inside an RTL card even with
  // direction:ltr. Each number gets its own isolated box instead, laid out
  // left to right, so the readout is always width x height.
  const resEl = document.getElementById('perfRes');
  if (resEl) {
    resEl.innerHTML = '<span>' + ar(r.domElement.width) + '</span>' +
      '<span class="mul">×</span><span>' + ar(r.domElement.height) + '</span>';
  }
}

function resumeRace() {
  if (race.mode !== 'paused') return;
  race.mode = 'race';
  elPause.classList.remove('show');
}

function showToast(text) {
  elToast.textContent = text;
  elToast.classList.add('show');
  state.lapFlash = 2.0;
}

// ---------------------------------------------------------------- loop
const rim = new THREE.DirectionalLight(0xbfe4ff, 2.4);
rim.target.position.set(0, 0, 0);
scene.add(rim);
scene.add(rim.target);

// ---------------------------------------------------------------- moods
// A mood only changes colours, light intensities, fog and bloom. It adds no
// meshes, so a level's draw calls and triangle count are identical in every mood.
const mood = { name: 'night', sunOffset: new THREE.Vector3(-60, 105, -130) };
function applyMood(name) {
  const m = MOODS[name] || MOODS.night;
  mood.name = name;
  renderer.setClearColor(m.clear, 1);
  renderer.toneMappingExposure = m.exposure;
  if (scene.fog) { scene.fog.color.setHex(m.fog.color); scene.fog.near = m.fog.near; scene.fog.far = m.fog.far; }
  if (skyMat.uniforms) {
    skyMat.uniforms.uTop.value.setHex(m.sky.top);
    skyMat.uniforms.uMid.value.setHex(m.sky.mid);
    skyMat.uniforms.uHorizon.value.setHex(m.sky.horizon);
    if (m.skyWeights) {
      const w = m.skyWeights;
      skyMat.uniforms.uGlow.value = w.glow;
      skyMat.uniforms.uSunGlow.value = w.sunGlow;
      skyMat.uniforms.uSunDisc.value = w.sunDisc;
      skyMat.uniforms.uCloud.value = w.cloud;
      skyMat.uniforms.uStar.value = w.star;
      skyMat.uniforms.uWarm.value = w.warm;
    }
  }
  const d = new THREE.Vector3(m.sun.dir[0], m.sun.dir[1], m.sun.dir[2]).normalize();
  mood.sunOffset.copy(d).multiplyScalar(170);
  if (skyMat.uniforms && skyMat.uniforms.uSun) skyMat.uniforms.uSun.value.copy(d);
  sun.color.setHex(m.sun.color); sun.intensity = m.sun.intensity;
  hemi.color.setHex(m.hemi.sky); hemi.groundColor.setHex(m.hemi.ground); hemi.intensity = m.hemi.intensity;
  fill.color.setHex(m.fill.color); fill.intensity = m.fill.intensity;
  key.color.setHex(m.key.color); key.intensity = m.key.intensity;
  rim.color.setHex(m.sun.color); rim.intensity = m.sun.intensity * 0.9;
  if (bloomPass) { bloomPass.strength = m.bloom.strength; bloomPass.radius = m.bloom.radius; bloomPass.threshold = m.bloom.threshold; }
}

// subtle bloom on the neon and the lights
let composer = null;
let bloomPass = null;
{
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  // Bloom runs at half resolution: it is a soft glow, so half res is visually
  // identical and costs a quarter of the fill rate.
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth * 0.5, window.innerHeight * 0.5), 0.11, 0.42, 1.45);
  composer.addPass(bloomPass);
}

let last = performance.now();
let acc = 0, frames = 0, adaptT = 0;
// physics runs on a fixed 120 Hz clock so handling feels the same on a 30 fps
// phone and a 60 fps one (variable dt made the car twitchy at low frame rates)
const PHYS_DT = 1 / 120;
let physAcc = 0;
// Phones report 2.5-3x. Capping at 1.25 upscaled the whole game and softened
// every edge, window and barrier; render at up to 2x and let the frame-time
// guard below step the resolution back down if the device cannot hold it.
const dpr = Math.min(window.devicePixelRatio || 1, 2);
let quality = 1;

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(dpr * quality);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (composer) {
    composer.setSize(w, h);
    if (bloomPass) bloomPass.setSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));
  }
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 120));

function loop(now) {
  // the 2D mode has taken the canvas: two renderers on one page fight over it
  // and over the HUD, so the 3D loop stops for good instead of drawing to a
  // canvas that is no longer in the document
  if (window.__racerStop3D) return;
  const realDt = (now - last) / 1000;
  const dt = Math.min(realDt, 1 / 25);
  last = now;
  if (race.count > 0 && race.mode === 'race') {
    // lights-out countdown: 3 - 2 - 1 - GO. The car is held still until GO.
    const before = race.count;
    race.count -= Math.min(realDt, 0.1); // never skip a number on a slow frame
    const n = Math.ceil(race.count);
    if (n !== race.countN && n > 0) {
      race.countN = n;
      if (elCountTxt) { elCountTxt.textContent = ar(n); elCountTxt.classList.remove('go'); }
      if (elCount) elCount.classList.add('on');
      if (elCountTxt) { elCountTxt.classList.add('pop'); setTimeout(() => elCountTxt && elCountTxt.classList.remove('pop'), 180); }
      sfx.play('beep', 0.55, 1);
    }
    if (race.count <= 0 && before > 0) {
      race.countN = 0;
      if (elCountTxt) { elCountTxt.textContent = 'انطلق!'; elCountTxt.classList.add('go'); }
      sfx.play('go', 0.7, 1);
      state.started = true;
      state.lapStart = state.clock;
      setTimeout(() => { if (elCount) elCount.classList.remove('on'); }, 550);
    }
  }
  if (!state.freeze) {
    physAcc += dt;
    let n = 0;
    while (physAcc >= PHYS_DT && n < 6) { step(PHYS_DT, PHYS_DT); physAcc -= PHYS_DT; n++; }
    if (n === 6) physAcc = 0;
  }
  city.update(dt);
  followSky();
  // 'mid' quality drops post-processing entirely: the cheapest big win on weak phones
  if (composer && SET.quality !== 'mid') composer.render(); else renderer.render(scene, camera);
  frames++;
  acc += Math.min(realDt, 0.5);
  adaptT += dt;
  if (acc >= 0.5) {
    state.fps = frames / acc;
    state.frameMs = (acc * 1000) / frames;
    frames = 0;
    acc = 0;
    hud();
    if (race.mode === 'race') drawMap();
  }
  if (adaptT > 3 && SET.quality === 'auto') {
    adaptT = 0;
    if (state.frameMs > 19.5 && quality > 0.55) {
      quality = Math.max(0.55, quality - 0.15);
      resize();
    } else if (state.frameMs < 12.5 && quality < 1) {
      quality = Math.min(1, quality + 0.1);
      resize();
    }
    state.quality = quality;
  }
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- boot
// Renderer choice. The simple (Canvas 2D) renderer is the default until the 3D
// scene is finished: it is the version the player should see first. The toggle
// on the level screen switches back to 3D at any time.
function racerMode() {
  try { return localStorage.getItem('racer3d.mode') === 'soft' ? 'soft' : '3d'; } catch (e) { return '3d'; }
}
function setRacerMode(m) {
  try { localStorage.setItem('racer3d.mode', m); } catch (e) {}
}
function startSoftAt(n) {
  window.__racerPendingLevel = n;
  if (window.__soft) { window.__soft.start(n); return; }
  if (window.__racerSoft) window.__racerSoft();
}
function modeLabel() {
  const b = document.getElementById('btnMode');
  if (b) b.textContent = racerMode() === 'soft' ? 'الوضع: مبسط' : 'الوضع: 3D';
}

function wire(id, fn) {
  const el = document.getElementById(id);
  // once the 2D mode owns the page these handlers must go quiet: the buttons are
  // shared, and a 3D handler firing on top of the 2D one would pause or restart
  // a game that is no longer running
  if (el) el.addEventListener('pointerdown', (e) => { e.preventDefault(); if (window.__racerStop3D) return; fn(); });
}
wire('btnPause', pauseRace);
wire('btnSettings', openSettings);
wire('btnSettings2', openSettings);
wire('btnCloseSettings', closeSettings);
wire('btnResume', resumeRace);
wire('btnStayRace', () => showLeave(false));
wire('btnLeaveRace', () => { showLeave(false); showMenu(); });
wire('btnRestart', () => startLevel(level.n));
wire('btnMenu', showMenu);
wire('btnRetry', () => startLevel(level.n));
wire('btnToMenu', showMenu);
wire('btnNext', () => startLevel(Math.min(level.n + 1, levels.length)));
wire('btnMode', () => {
  const next = racerMode() === 'soft' ? '3d' : 'soft';
  setRacerMode(next);
  modeLabel();
  // Switching mode used to write localStorage and repaint the label, and that
  // was all: the 3D kept running, so the button looked alive and did nothing
  // until the next launch. Switch now, and boot the other renderer properly.
  if (next === 'soft') {
    if (window.__racerSoft) window.__racerSoft();
    else location.reload();
  } else {
    // a WebGL context that was given up is not coming back: start clean
    location.reload();
  }
});
modeLabel();

// settings controls
const setSteerEl = document.getElementById('setSteer');
if (setSteerEl) {
  setSteerEl.addEventListener('input', () => {
    SET.steer = Number(setSteerEl.value) / 100;
    const sv = document.getElementById('setSteerVal');
    if (sv) sv.textContent = ar(Math.round(SET.steer * 100)) + '٪';
  });
  setSteerEl.addEventListener('change', saveSet);
}
const setSfxEl = document.getElementById('setSfx');
if (setSfxEl) {
  setSfxEl.addEventListener('input', () => {
    SET.sfx = Number(setSfxEl.value) / 100;
    sfx.setVolume(SET.sfx);
    const v = document.getElementById('setSfxVal');
    if (v) v.textContent = ar(Math.round(SET.sfx * 100)) + '٪';
  });
  setSfxEl.addEventListener('change', saveSet);
}
const setMusicEl = document.getElementById('setMusic');
if (setMusicEl) {
  setMusicEl.addEventListener('click', () => {
    SET.music = !SET.music;
    sfx.init();
    sfx.music(SET.music);
    applySet();
    saveSet();
  });
}
const setMusicVolEl = document.getElementById('setMusicVol');
if (setMusicVolEl) {
  setMusicVolEl.addEventListener('input', () => {
    SET.musicVol = Number(setMusicVolEl.value) / 100;
    sfx.setMusicVolume(SET.musicVol);
    const v = document.getElementById('setMusicVolVal');
    if (v) v.textContent = ar(Math.round(SET.musicVol * 100)) + '٪';
  });
  setMusicVolEl.addEventListener('change', saveSet);
}
const setVibEl = document.getElementById('setVib');
if (setVibEl) {
  setVibEl.addEventListener('click', () => {
    SET.vib = !SET.vib;
    buzz(20);
    applySet();
    saveSet();
  });
}
const setPerfEl = document.getElementById('setPerf');
if (setPerfEl) {
  setPerfEl.addEventListener('click', () => {
    SET.perf = !SET.perf;
    applySet();
    saveSet();
  });
}
const setQEl = document.getElementById('setQuality');
if (setQEl) {
  setQEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !b.dataset.q) return;
    SET.quality = b.dataset.q;
    applySet();
    saveSet();
  });
}

rivals.forEach((r, i) => { r.active = i < level.rivals; r.mesh.visible = i < level.rivals; });
resetRivals(rivals, S, N, 0);
for (const r of rivals) if (!r.active) r.mesh.visible = false;
resize();
applySet();
// resume the stage the player was on if the page was reloaded a moment ago
// (a rotation that recreates the WebView, or the process being killed)
(function resumeOrMenu() {
  let n = 0;
  try {
    const raw = sessionStorage.getItem('racer3d_lastLevel');
    if (raw) {
      const snap = JSON.parse(raw);
      if (snap && snap.n && Date.now() - snap.ts < 180000) n = snap.n;
    }
  } catch (e) {}
  if (n && racerMode() !== 'soft') startLevel(n); else showMenu();
  // the saved choice is the simplified mode: do not boot the 3D first and leave
  // the player looking at it while the label says otherwise
  if (racerMode() === 'soft' && window.__racerSoft) window.__racerSoft();
})();
// portrait phones see a narrower horizontal field, so the chase camera sits
// further back and a little higher there: the car keeps the bottom of the frame
// and the track ahead stays visible instead of being cropped by the bonnet.
const portrait = window.innerHeight > window.innerWidth;
// closer and lower: the car should sit in the bottom quarter of the frame with
// the road filling the rest, not float in the middle of a wide empty runway
const camBack = portrait ? 6.4 : 5.6;
const camUp = portrait ? 2.35 : 2.05;
camPos.copy(state.pos).addScaledVector(fwd.set(Math.sin(state.heading), 0, Math.cos(state.heading)), -camBack);
camPos.y = state.pos.y + camUp;
camLook.copy(state.pos);
car.group.position.copy(state.pos);
hud();
requestAnimationFrame(loop);

// audio unlock on the first gesture, plus UI clicks
const unlockAudio = () => { sfx.init(); };
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });
document.addEventListener('click', (e) => {
  const t = e.target;
  if (t && t.closest && t.closest('button')) sfx.play('click', 0.45);
});

// test / debug hooks
window.__game = {
  THREE,
  state,
  input,
  track,
  camera,
  renderer,
  scene,
  setSteer: (v) => { input.rawSteer = v; },
  setThrottle: (v) => { input.throttle = v; },
  setBrake: (v) => { input.brake = v; },
  tilt,
  setSpeed: (v) => { state.speed = v; },
  finishLevel,
  startLevel,
  tick: (dt, n) => { for (let i = 0; i < n; i++) step(dt, dt); },
  freeCam: (on) => { state.freeCam = !!on; },
  freeze: (on) => { state.freeze = !!on; },
  setMood: (name) => applyMood(name),
  autopilot: (on) => { state.autopilot = !!on; },
  teleport: (i) => {
    const s = S[i % N];
    state.pos.copy(s.p);
    state.idx = i % N;
    state.heading = Math.atan2(s.t.x, s.t.z);
    state.speed = 20;
  },
  race,
  rivals,
  car,
  sfx,
  restart: () => startLevel(level.n),
  startLevel,
  showMenu,
  levels,
  progress,
  info: () => ({
    calls: renderer.info.render.calls,
    tris: renderer.info.render.triangles,
    fps: state.fps,
    frameMs: state.frameMs,
    quality: state.quality,
    speed: state.speed,
    lap: state.lap,
    best: state.best,
    idx: state.idx,
    heading: state.heading,
    pos: { x: state.pos.x, y: state.pos.y, z: state.pos.z },
    onRoad: state.onRoad,
    lat: state.lat,
    started: state.started,
    position: race.position,
    raceTime: +race.time.toFixed(1),
    over: race.over,
    rivals: rivals.map((r) => ({ lap: r.lap, prog: Math.round(r.progress), sp: Math.round(r.speed), idx: r.idx })),
    tilt: { enabled: tilt.enabled, available: tilt.available, raw: +tilt.raw.toFixed(2) },
  }),
};

// the boot watchdog in index.html waits for this before it gives up
window.__racer3dOK = true;
