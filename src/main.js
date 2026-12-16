import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { buildTrack, envTexture, clamp } from './track.js';
import { buildCity } from './city.js';
import { buildCar } from './car.js';
import { buildRivals, resetRivals, updateRivals } from './rivals.js';
import { makeLevels, loadProgress, saveProgress, scoreRun, isWin } from './levels.js';
import { sfx } from './audio.js';
import { ASSETS } from './assets.js';

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  alpha: false,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setClearColor(0x05060f, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.98;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x151834, 120, 640);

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
    varying vec3 vDir;
    void main() {
      float h = clamp(vDir.y, -1.0, 1.0);
      vec3 col = mix(uHorizon, uMid, smoothstep(-0.03, 0.26, h));
      col = mix(col, uTop, smoothstep(0.20, 0.85, h));
      float d = max(dot(normalize(vDir), normalize(uSun)), 0.0);
      // city glow: magenta near the horizon, cyan higher up
      col += vec3(0.18, 0.55, 0.95) * pow(1.0 - abs(h), 9.0) * 0.35;
      col += uHorizon * pow(d, 5.0) * 0.30;
      col += vec3(0.9, 0.95, 1.0) * pow(d, 2600.0) * 2.2;
      vec3 sd = normalize(vDir);
      // thin cloud bands near the horizon
      float band = sin(sd.x * 5.0 + sd.z * 3.0) * 0.5 + 0.5;
      float cl = smoothstep(0.03, 0.16, h) * (1.0 - smoothstep(0.10, 0.34, h));
      col += vec3(0.5, 0.32, 0.18) * cl * band * 0.35;
      // sparse stars high up
      vec3 cell = floor(sd * 220.0);
      float hs = fract(sin(dot(cell, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
      float star = smoothstep(0.9975, 1.0, hs) * smoothstep(0.25, 0.75, sd.y);
      col += vec3(1.0, 0.96, 0.88) * star * 0.9;
      col += vec3(0.9, 0.7, 0.4) * pow(1.0 - abs(h), 22.0) * 0.18;
      // colours are in linear working space: encode back to sRGB for display
      gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(0.4545)), 1.0);
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(2400, 20, 12), skyMat);
sky.frustumCulled = false;
scene.add(sky);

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
  const rg = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  rg.addColorStop(0, 'rgba(0,0,0,0.85)');
  rg.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 6.0),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.75 }),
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
  crashed: false, mode: 'menu', bestLap: null,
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
  el.addEventListener('pointerleave', up);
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

function fmt(t) {
  if (t == null || !isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60);
  const s2 = t - m * 60;
  return (m > 0 ? m + ':' : '') + (s2 < 10 ? '0' : '') + s2.toFixed(2);
}

function hud() {
  elSpeed.textContent = String(Math.round(state.speed * 3.6));
  elTime.textContent = fmt(race.time);
  elPosNum.textContent = race.position + '/' + (level.rivals + 1);
  if (elHit) elHit.style.opacity = (state.flash || 0).toFixed(2);
  if (elWheel) elWheel.style.transform = 'rotate(' + (state.steerSmooth * 120).toFixed(1) + 'deg)';
  if (elGas) elGas.classList.toggle('down', !!input.throttle);
  if (elBrake) elBrake.classList.toggle('down', !!input.brake);
  elLapNum.textContent = Math.min(state.lap + 1, level.laps) + '/' + level.laps;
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
    input.rawSteer = clamp(aerr * 2.2, -1, 1);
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
  contactShadow.position.set(state.pos.x, state.pos.y + 0.035, state.pos.z);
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
      if (state.best == null || lapT < state.best) {
        state.best = lapT;
        try { localStorage.setItem('racer3d_best', String(lapT)); } catch (e) {}
        showToast('أفضل لفة! ' + fmt(lapT));
      } else {
        showToast('لفة ' + fmt(lapT));
      }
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
    }
  }

  // sun + shadow frustum follow the car
  sun.position.set(state.pos.x - 60, state.pos.y + 105, state.pos.z - 130);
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
  streakMat.opacity = clamp((speedFrac - 0.55) / 0.45, 0, 1) * 0.30;
  streak.rotation.z += dt * 0.6;
  elStreaks.style.opacity = (clamp((speedFrac - 0.5) / 0.5, 0, 1) * 0.35).toFixed(2);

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
const SET_DEF = { sfx: 0.8, music: false, quality: 'auto', vib: true, steer: 1 };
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
  for (let i = 0; i < 3; i++) h += i < n ? '<i>★</i>' : '★';
  return h;
}

function renderLevels() {
  if (!elGrid) return;
  elGrid.innerHTML = '';
  const done = Object.keys(progress.stars).filter((k) => progress.stars[k] > 0).length;
  if (elProgressTxt) elProgressTxt.textContent = done + ' / ' + levels.length;
  const tierName = ['مبتدئ', 'محترف', 'خبير', 'أسطورة'];
  for (const lv of levels) {
    const locked = lv.n > progress.unlocked;
    const st = progress.stars[lv.n] || 0;
    const d = document.createElement('div');
    d.className = 'lv t' + lv.tier + (locked ? ' locked' : '') +
      (lv.n === progress.unlocked ? ' next' : '') + (st ? ' done' : '');
    d.style.backgroundImage = 'url(' + cardArt(lv.tier, lv.n) + ')';
    const chal = lv.kind === 'time' ? 'وقت' : lv.kind === 'clean' ? 'بدون تصادم' : 'مركز ' + lv.place;
    const lockSvg = '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="#dff0ff" stroke-width="2.1" stroke-linecap="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" fill="rgba(8,12,24,.85)"/><path d="M8.4 10.5V8a3.6 3.6 0 0 1 7.2 0v2.5"/></svg>';
    d.innerHTML = '<div class="scrim"></div>' +
      '<div class="tierTag">' + (tierName[lv.tier - 1] || '') + '</div>' +
      '<div class="n">' + lv.n + '</div>' +
      '<div class="meta"><span class="t">' + chal + '</span>' +
      '<span class="stars">' + starsHtml(st) + '</span></div>' +
      (locked ? '<div class="lock">' + lockSvg + '</div>' : '');
    if (!locked) d.addEventListener('pointerdown', (e) => { e.preventDefault(); startLevel(lv.n); });
    elGrid.appendChild(d);
  }
}

// one skyline "poster" per difficulty tier, drawn once and reused on the cards
const cardArts = {};
function cardArt(tier, n) {
  const key = tier + ':' + n;
  if (cardArts[key]) return cardArts[key];
  const W = 256, H = 160;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const skies = {
    1: ['#071a33', '#0e3a63', '#2a86bd'],
    2: ['#160c33', '#3a1560', '#b02a8a'],
    3: ['#25081f', '#5a0f45', '#d63b6a'],
    4: ['#2a1206', '#6a2a08', '#e8a03a'],
  };
  const sky = skies[tier] || skies[1];
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, sky[0]);
  grd.addColorStop(0.58, sky[1]);
  grd.addColorStop(1, sky[2]);
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const gl = g.createRadialGradient(W / 2, H * 0.72, 3, W / 2, H * 0.72, W * 0.75);
  gl.addColorStop(0, 'rgba(255,255,255,0.30)');
  gl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gl;
  g.fillRect(0, 0, W, H);
  // skyline
  let seed = (n || 1) * 7919 + tier * 131 + 13;
  const r = function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let x = -8;
  while (x < W + 12) {
    const w = 11 + r() * 24;
    const h = 24 + r() * 74;
    const y = H * 0.72 - h;
    g.fillStyle = 'rgba(5,9,22,0.94)';
    g.fillRect(x, y, w, h);
    for (let wy = y + 4; wy < H * 0.72 - 3; wy += 6) {
      for (let wx = x + 3; wx < x + w - 3; wx += 5) {
        if (r() > 0.52) {
          g.fillStyle = r() > 0.5 ? 'rgba(185,228,255,0.95)' : 'rgba(255,214,150,0.9)';
          g.fillRect(wx, wy, 2.2, 2.6);
        }
      }
    }
    x += w + 2 + r() * 7;
  }
  // road with glowing edges
  g.fillStyle = '#080b16';
  g.beginPath();
  g.moveTo(W * 0.29, H * 0.72);
  g.lineTo(W * 0.71, H * 0.72);
  g.lineTo(W * 1.1, H);
  g.lineTo(W * -0.1, H);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(232,245,255,0.85)';
  g.lineWidth = 2;
  g.setLineDash([9, 11]);
  g.beginPath();
  g.moveTo(W * 0.5, H * 0.74);
  g.lineTo(W * 0.5, H);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = tier === 4 ? 'rgba(255,205,95,0.95)' : 'rgba(120,235,255,0.95)';
  g.lineWidth = 3;
  g.shadowColor = g.strokeStyle;
  g.shadowBlur = 12;
  g.beginPath(); g.moveTo(W * 0.29, H * 0.72); g.lineTo(W * -0.1, H); g.stroke();
  g.beginPath(); g.moveTo(W * 0.71, H * 0.72); g.lineTo(W * 1.1, H); g.stroke();
  g.shadowBlur = 0;
  const url = c.toDataURL('image/jpeg', 0.84);
  cardArts[key] = url;
  return url;
}

function showMenu() {
  race.mode = 'menu';
  elLevelScreen.classList.add('show');
  elPause.classList.remove('show');
  elResult.classList.remove('show');
  if (elSettings) elSettings.classList.remove('show');
  document.getElementById('hud').style.display = 'none';
  renderLevels();
  sfx.music(SET.music);
}

function startLevel(n) {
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
  state.best = null;
  state.steerSmooth = 0;
  state.camYaw = state.heading;
  state.holdT = 0;
  state.freeCam = false;

  rivals.forEach((r, i) => { r.active = i < lv.rivals; r.mesh.visible = i < lv.rivals; });
  resetRivals(rivals, S, N, 0);
  for (const r of rivals) if (!r.active) r.mesh.visible = false;

  race.over = false;
  race.time = 0;
  race.bestLap = null;
  race.started = false;
  race.position = lv.rivals + 1;
  race.crashed = false;
  race.bestLap = null;

  camPos.set(state.pos.x - Math.sin(state.heading) * 6, state.pos.y + 2.2, state.pos.z - Math.cos(state.heading) * 6);
  camLook.copy(state.pos);
  car.group.position.copy(state.pos);

  elLevelScreen.classList.remove('show');
  elPause.classList.remove('show');
  elResult.classList.remove('show');
  document.getElementById('hud').style.display = 'block';
  race.mode = 'race';
  hud();
  drawMap();
  showToast('المرحلة ' + lv.n + ' · ' + lv.laps + ' لفة');
}

function finishLevel() {
  sfx.engine(false); sfx.scrape(false); sfx.play('win', 0.85);
  race.over = true;
  race.mode = 'result';
  const won = isWin(level, race.position, race.time);
  const stars = won ? Math.max(1, scoreRun(level, race.position, race.time, race.crashed)) : 0;
  if (stars > 0) {
    progress.stars[level.n] = Math.max(progress.stars[level.n] || 0, stars);
    progress.unlocked = Math.max(progress.unlocked, Math.min(level.n + 1, levels.length));
    saveProgress(progress);
  }
  elRTitle.textContent = won ? (level.n === levels.length ? 'أنهيت كل المراحل!' : 'نجحت!') : 'حاول تاني';
  elRStars.innerHTML = starsHtml(stars);
  elRPos.textContent = race.position + '/' + (level.rivals + 1);
  elRTime.textContent = fmt(race.time);
  // best lap of THIS race, never larger than the total: the old line showed the
  // all-time best from storage, which read as "faster than the whole race"
  const bestOfRace = race.bestLap != null ? Math.min(race.bestLap, race.time) : race.time;
  elRBest.textContent = fmt(bestOfRace);
  if (btnNext) btnNext.disabled = !won || level.n >= levels.length;
  elResult.classList.add('show');
}

function pauseRace() {
  if (race.mode !== 'race') return;
  race.mode = 'paused';
  elPause.classList.add('show');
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
const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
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
      if (elCountTxt) { elCountTxt.textContent = String(n); elCountTxt.classList.remove('go'); }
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
    if (state.frameMs > 19.5 && quality > 0.6) {
      quality = Math.max(0.6, quality - 0.15);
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
function wire(id, fn) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('pointerdown', (e) => { e.preventDefault(); fn(); });
}
wire('btnPause', pauseRace);
wire('btnSettings', openSettings);
wire('btnSettings2', openSettings);
wire('btnCloseSettings', closeSettings);
wire('btnResume', resumeRace);
wire('btnRestart', () => startLevel(level.n));
wire('btnMenu', showMenu);
wire('btnRetry', () => startLevel(level.n));
wire('btnToMenu', showMenu);
wire('btnNext', () => startLevel(Math.min(level.n + 1, levels.length)));

// settings controls
const setSteerEl = document.getElementById('setSteer');
if (setSteerEl) {
  setSteerEl.addEventListener('input', () => {
    SET.steer = Number(setSteerEl.value) / 100;
  });
  setSteerEl.addEventListener('change', saveSet);
}
const setSfxEl = document.getElementById('setSfx');
if (setSfxEl) {
  setSfxEl.addEventListener('input', () => {
    SET.sfx = Number(setSfxEl.value) / 100;
    sfx.setVolume(SET.sfx);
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
const setVibEl = document.getElementById('setVib');
if (setVibEl) {
  setVibEl.addEventListener('click', () => {
    SET.vib = !SET.vib;
    buzz(20);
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
showMenu();
camPos.copy(state.pos).addScaledVector(fwd.set(Math.sin(state.heading), 0, Math.cos(state.heading)), -6.4);
camPos.y = state.pos.y + 2.45;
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
