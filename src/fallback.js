// RACER 3D — الوضع المبسّط (Canvas 2D).
// Loaded only when WebGL is missing, or when the 3D context is lost for good.
// Same circuit, same HUD, same controls; drawn with a 2D canvas instead of WebGL.
import { CONTROL, HALF_WIDTH } from './trackdata.js';
import { makeLevels, loadProgress, saveProgress, isWin, scoreRun } from './levels.js';
import { cardArt } from './cardart.js';

// HUD numbers are Latin digits: the Arabic-Indic zero is a dot and «٥» a small
// ring, so a lone «٠» read as a broken glyph on a phone screen.
const ar = (v) => String(v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const $ = (id) => document.getElementById(id);

const HW = HALF_WIDTH;
const MAX_SPEED = 46;
const DS = 2.2; // metres between centre-line samples

// ---------------------------------------------------------------- the track
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

const RAW = [];
{
  const n = CONTROL.length;
  const steps = 24;
  for (let i = 0; i < n; i++) {
    const a = CONTROL[(i - 1 + n) % n], b = CONTROL[i], c = CONTROL[(i + 1) % n], d = CONTROL[(i + 2) % n];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      RAW.push([catmull(a[0], b[0], c[0], d[0], t), catmull(a[2], b[2], c[2], d[2], t)]);
    }
  }
}

// dense polyline with cumulative length, then resampled every DS metres
const DENSE = [];
let TRACK_LEN = 0;
{
  const n = RAW.length;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const a = RAW[i], b = RAW[(i + 1) % n];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(seg / 0.5));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      DENSE.push({ x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, d: acc + seg * t });
    }
    acc += seg;
  }
  DENSE.push({ x: RAW[0][0], z: RAW[0][1], d: acc });
  TRACK_LEN = acc;
}

const S = [];
const COUNT = Math.round(TRACK_LEN / DS);
{
  let p = 0;
  for (let i = 0; i < COUNT; i++) {
    const target = (i / COUNT) * TRACK_LEN;
    while (p < DENSE.length - 2 && DENSE[p + 1].d < target) p++;
    const a = DENSE[p], b = DENSE[p + 1];
    const t = b.d > a.d ? clamp((target - a.d) / (b.d - a.d), 0, 1) : 0;
    S.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  }
  for (let i = 0; i < COUNT; i++) {
    const a = S[(i - 1 + COUNT) % COUNT], b = S[(i + 1) % COUNT];
    const tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    S[i].tx = tx / l;
    S[i].tz = tz / l;
    S[i].nx = S[i].tz; // right-hand normal
    S[i].nz = -S[i].tx;
  }
}

function sampleAt(i) { return S[((i % COUNT) + COUNT) % COUNT]; }

function nearestIdx(x, z, around) {
  let best = around, bestD = Infinity;
  for (let k = -30; k <= 30; k++) {
    const i = (around + k + COUNT * 2) % COUNT;
    const d = (S[i].x - x) ** 2 + (S[i].z - z) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { idx: best, dist: Math.sqrt(bestD) };
}

// ---------------------------------------------------------------- levels
// The simplified mode plays the same 50 levels as the 3D one, from the same
// generator and the same saved progress. It used to carry its own five-level
// table, so a player whose phone could not run 3D silently lost 45 levels.
const LEVELS = makeLevels();
let progress = loadProgress();

// ---------------------------------------------------------------- state
const input = { steer: 0, throttle: false, brake: false, raw: 0 };
const car = { x: 0, z: 0, heading: 0, speed: 0, idx: 0, lap: 0, onRoad: true, bestLap: null, lapStart: 0 };
const race = { mode: 'menu', count: 0, countN: 4, time: 0, limit: 0, position: 1, finished: false, timedOut: false };
let level = LEVELS[0];
let rivals = [];
let autopilot = false;

const elSpeed = $('speed'), elTime = $('time'), elPosNum = $('posNum'), elLapNum = $('lapNum');
const elHud = $('hud'), elLevel = $('levelScreen'), elPause = $('pauseScreen'), elResult = $('resultScreen');
const elCount = $('countdown'), elCountTxt = $('countTxt');
// The page's #c canvas may already hold a WebGL context from the failed 3D
// boot, and a canvas can only ever have one context type: asking that canvas
// for '2d' returns null and the soft mode would silently do nothing. So the
// 2D mode always builds its own canvas.
const old = $('c');
const canvas = document.createElement('canvas');
canvas.id = 'c';
if (old && old.parentNode) old.parentNode.replaceChild(canvas, old);
const ctx = canvas.getContext('2d');

// ---------------------------------------------------------------- clock text
function clockText(t) {
  if (t == null || !isFinite(t)) return '--';
  const total = Math.max(0, t);
  const m = Math.floor(total / 60);
  const s = Math.floor(total - m * 60);
  const two = (v) => (v < 10 ? '0' : '') + v;
  return (m > 0 ? ar(m) + ' د ' : '') + ar(two(s)) + ' ث';
}
function scoreClock(t) {
  const total = Math.max(0, Math.round(t));
  const m = Math.floor(total / 60), sec = total % 60;
  // under a minute: «٤٨ ث» with no leading zero field. The Arabic-Indic zero is
  // a dot, so «٠:٤٨» read as «:٤٨» on a phone screen.
  if (m === 0) return ar(sec) + '<span class="u">ث</span>';
  return ar(m) + '<span class="u">د</span>' + ar(sec) + '<span class="u">ث</span>';
}

function clockHTML(t) {
  if (t == null || !isFinite(t)) return '<span class="tn">--</span>';
  const total = Math.max(0, t);
  const m = Math.floor(total / 60);
  const s = Math.floor(total - m * 60);
  const two = (v) => (v < 10 ? '0' : '') + v;
  // same clock as the 3D mode: m:ss with a colon. The unit letters at 0.6em
  // read as punctuation on a phone, and the simplified mode is the one weak
  // phones get, so it must not be the worse of the two clocks.
  return '<span class="tn">' + ar(m) + '</span>'
    + '<span class="tsep">:</span>'
    + '<span class="tn">' + ar(two(s)) + '</span>';
}

// ---------------------------------------------------------------- race flow
function startLevel(n) {
  level = LEVELS[clamp(n - 1, 0, LEVELS.length - 1)];
  const s = S[0];
  car.x = s.x; car.z = s.z;
  car.heading = Math.atan2(s.tx, s.tz);
  car.speed = 0; car.idx = 0; car.lap = 0; car.onRoad = true; car.lapStart = 0;
  race.mode = 'race'; race.count = 3.2; race.countN = 4; race.time = 0;
  race.limit = level.timeLimit; race.finished = false; race.timedOut = false; race.position = 1;
  rivals = [];
  for (let i = 0; i < level.rivals; i++) {
    rivals.push({ dist: -12 - i * 9, speed: TRACK_LEN / (63.1 + i * 1.6), color: i === 0 ? '#5a7fd6' : '#c9a24a' });
  }
  elLevel.classList.remove('show');
  elPause.classList.remove('show');
  elResult.classList.remove('show');
  if (typeof showLeave === 'function') showLeave(false);
  if (elCount) elCount.classList.add('on');
  if (elCountTxt) { elCountTxt.textContent = '3'; elCountTxt.classList.remove('go'); }
  hud();
}

function showMenu() {
  race.mode = 'menu';
  elPause.classList.remove('show');
  elResult.classList.remove('show');
  if (typeof showLeave === 'function') showLeave(false);
  elLevel.classList.add('show');
  if (elCount) elCount.classList.remove('on');
  buildGrid();
}

function finish(win, timedOut) {
  race.mode = 'done';
  race.finished = !!win; race.timedOut = !!timedOut;
  // the same pass rule, the same stars and the same saved progress as the 3D
  // mode: a level cleared here must unlock the next one there too
  const won = !timedOut && isWin(level, race.position, race.time);
  const stars = won ? Math.max(1, scoreRun(level, race.position, race.time, false)) : 0;
  if (stars > 0) {
    progress = loadProgress();
    progress.stars[level.n] = Math.max(progress.stars[level.n] || 0, stars);
    progress.unlocked = Math.max(progress.unlocked, Math.min(level.n + 1, LEVELS.length));
    saveProgress(progress);
  }
  const prevBest = progress.best[level.n] || 0;
  const record = won && (!prevBest || race.time < prevBest);
  if (record) { progress.best[level.n] = race.time; saveProgress(progress); }
  const t = $('rTitle');
  if (t) t.textContent = timedOut ? 'خلص الوقت' : !won ? 'حاول تاني'
    : record ? 'رقم جديد!'
      : level.n === LEVELS.length ? 'أنهيت كل المراحل!' : (stars >= 2 ? 'خلصت السباق!' : 'خلصت المرحلة');
  const st = $('rStars');
  if (st) st.innerHTML = starsHtml(stars);
  const pos = $('rPos');
  if (pos) pos.textContent = ar(race.position) + '/' + ar(level.rivals + 1);
  const rt = $('rTime');
  if (rt) rt.innerHTML = scoreClock(race.time);
  const rb = $('rBest');
  if (rb) rb.innerHTML = scoreClock(car.bestLap != null ? car.bestLap : race.time);
  const next = $('btnNext');
  if (next) next.disabled = !won || level.n >= LEVELS.length;
  if (elResult) elResult.classList.add('show');
}

// ---------------------------------------------------------------- simulation
function update(dt) {
  if (race.mode !== 'race') return;
  if (race.count > 0) {
    const before = race.count;
    race.count -= dt;
    const n = Math.ceil(race.count);
    if (n !== race.countN && n > 0) {
      race.countN = n;
      if (elCountTxt) { elCountTxt.textContent = ar(n); elCountTxt.classList.remove('go'); }
    }
    if (race.count <= 0 && before > 0) {
      race.countN = 0;
      if (elCountTxt) { elCountTxt.textContent = 'انطلق!'; elCountTxt.classList.add('go'); }
      setTimeout(() => { if (elCount) elCount.classList.remove('on'); }, 550);
    }
    return;
  }
  race.time += dt;
  if (race.time >= race.limit) { finish(false, true); return; }

  if (autopilot) {
    const look = (car.idx + 8 + Math.floor(car.speed * 0.4)) % COUNT;
    const want = Math.atan2(S[look].x - car.x, S[look].z - car.z);
    let e = want - car.heading;
    while (e > Math.PI) e -= Math.PI * 2;
    while (e < -Math.PI) e += Math.PI * 2;
    input.raw = clamp(e * 2.4, -1, 1);
    input.throttle = true; input.brake = false;
  }

  // steering: a car that only turns while it is moving
  const grip = clamp(car.speed / 13, 0, 1);
  car.heading += input.raw * 1.75 * grip * dt;
  input.steer = input.raw;

  const frac = car.speed / MAX_SPEED;
  const off = car.onRoad ? 1 : 0.45;
  if (input.throttle) car.speed += 8.6 * off * (1 - 0.62 * frac) * dt;
  if (input.brake) car.speed -= 19 * dt;
  if (!input.throttle && !input.brake) car.speed -= (2.6 + 0.0016 * car.speed * car.speed) * dt;
  if (!car.onRoad) car.speed -= 3.5 * dt;
  const cap = car.onRoad ? MAX_SPEED : MAX_SPEED * 0.55;
  if (car.speed > cap) car.speed -= (car.speed - cap) * 2.4 * dt;
  if (car.speed < 0) car.speed = 0;

  car.x += Math.sin(car.heading) * car.speed * dt;
  car.z += Math.cos(car.heading) * car.speed * dt;

  const near = nearestIdx(car.x, car.z, car.idx);
  const prev = car.idx;
  car.idx = near.idx;
  car.onRoad = near.dist <= HW;
  if (prev > COUNT * 0.75 && car.idx < COUNT * 0.25) {
    car.lap += 1;
    const lapT = race.time - car.lapStart;
    car.lapStart = race.time;
    if (lapT > 3 && (car.bestLap == null || lapT < car.bestLap)) car.bestLap = lapT;
    if (car.lap >= level.laps) { finish(true, false); return; }
  } else if (prev < COUNT * 0.25 && car.idx > COUNT * 0.75) {
    car.lap = Math.max(0, car.lap - 1);
  }

  const mine = car.lap * TRACK_LEN + car.idx * DS;
  let ahead = 0;
  for (const r of rivals) {
    r.dist += r.speed * dt;
    if (r.dist > mine) ahead++;
  }
  race.position = 1 + ahead;
}

// ---------------------------------------------------------------- drawing
// A chase-camera view, drawn with plain canvas: the centre line is projected
// into perspective, so the road curves away to a horizon with sky above it.
// No WebGL, but it reads as a racing game instead of a flat map.
let W = 0, H = 0, focal = 420, horizon = 0;
let skyGrad = null, groundGrad = null, gradH = 0;
let vignette = null, vignetteW = 0, vignetteH = 0;
let headlight = null, headlightW = 0, headlightH = 0;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  focal = Math.max(H * 1.05, W * 0.55);
  horizon = Math.round(H * 0.40);
  gradH = 0;
}

// project a world point into screen space, relative to the car
const proj = { x: 0, y: 0, s: 0, ok: false };
function project(px, pz) {
  const dx = px - car.x, dz = pz - car.z;
  const ch = Math.cos(car.heading), sh = Math.sin(car.heading);
  const f = dx * sh + dz * ch;         // distance ahead
  const r = dx * ch - dz * sh;         // distance to the right
  if (f < 1.2) { proj.ok = false; return proj; }
  const k = focal / f;
  proj.x = W / 2 + r * k;
  proj.y = horizon + (2.4 * k);
  proj.s = k;
  proj.ok = true;
  return proj;
}

function buildGradients() {
  skyGrad = ctx.createLinearGradient(0, 0, 0, horizon);
  skyGrad.addColorStop(0, '#05070f');
  skyGrad.addColorStop(0.55, '#0b1020');
  skyGrad.addColorStop(1, '#1d1b2c');
  groundGrad = ctx.createLinearGradient(0, horizon, 0, H);
  groundGrad.addColorStop(0, '#161a13');
  groundGrad.addColorStop(1, '#0b0d09');
  gradH = H;
}

let starField = null, starW = 0, starH = 0;
function buildStars() {
  const n = 90, out = [];
  let seed = 20261218;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) out.push([rnd(), rnd() * 0.82, 0.25 + rnd() * 0.75, rnd() < 0.15 ? 2 : 1]);
  starField = out; starW = W; starH = horizon;
}
function drawSky() {
  if (!skyGrad || gradH !== H) buildGradients();
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, horizon);
  if (!starField || starW !== W || starH !== horizon) buildStars();
  for (const st of starField) {
    const x = st[0] * W, y = st[1] * horizon, a = st[2], r = st[3];
    ctx.fillStyle = 'rgba(226,236,255,' + (a * 0.75).toFixed(2) + ')';
    ctx.fillRect(x, y, r, r);
  }
  const mx = W * 0.3, my = horizon * 0.3, mr = Math.max(9, Math.min(W, H) * 0.045);
  const halo = ctx.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 4.2);
  halo.addColorStop(0, 'rgba(226,232,255,.22)');
  halo.addColorStop(1, 'rgba(226,232,255,0)');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(mx, my, mr * 4.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#eef1f8';
  ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(196,204,224,.55)';
  ctx.beginPath(); ctx.arc(mx - mr * 0.3, my - mr * 0.25, mr * 0.22, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(mx + mr * 0.35, my + mr * 0.2, mr * 0.15, 0, Math.PI * 2); ctx.fill();
  // city glow on the horizon
  const g = ctx.createLinearGradient(0, horizon - H * 0.10, 0, horizon);
  g.addColorStop(0, 'rgba(240,190,110,0)');
  g.addColorStop(1, 'rgba(240,190,110,.16)');
  ctx.fillStyle = g;
  ctx.fillRect(0, horizon - H * 0.10, W, H * 0.10);
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, horizon, W, H - horizon);
}

const SEG_FAR = 130, SEG_NEAR = 6;

function drawRoad() {
  const pts = [];
  for (let i = car.idx + SEG_FAR; i >= car.idx - SEG_NEAR; i--) {
    const a = sampleAt(i), b = sampleAt(i + 1);
    const l0 = project(a.x + a.nx * HW, a.z + a.nz * HW);
    const l = l0.ok ? { x: l0.x, y: l0.y } : null;
    const r0 = project(a.x - a.nx * HW, a.z - a.nz * HW);
    const r = r0.ok ? { x: r0.x, y: r0.y } : null;
    const l1 = project(b.x + b.nx * HW, b.z + b.nz * HW);
    const lb = l1.ok ? { x: l1.x, y: l1.y } : null;
    const r1 = project(b.x - b.nx * HW, b.z - b.nz * HW);
    const rb = r1.ok ? { x: r1.x, y: r1.y } : null;
    if (!l || !r || !lb || !rb) continue;
    pts.push({ i, l, r, lb, rb });
  }
  // far to near
  for (const p of pts) {
    const odd = ((p.i % 12) + 12) % 12 < 6;
    ctx.beginPath();
    ctx.moveTo(p.l.x, p.l.y); ctx.lineTo(p.r.x, p.r.y);
    ctx.lineTo(p.rb.x, p.rb.y); ctx.lineTo(p.lb.x, p.lb.y);
    ctx.closePath();
    ctx.fillStyle = odd ? '#23262f' : '#20232b';
    ctx.fill();
    // kerbs and lane markings are built from the segment's own projected
    // corners, so they always follow the road instead of guessing at offsets.
    const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const quad = (f0, f1, t0, t1, col) => {
      const a0 = lerp(p.l, p.r, f0), a1 = lerp(p.l, p.r, f1);
      const b0 = lerp(p.lb, p.rb, f0), b1 = lerp(p.lb, p.rb, f1);
      const m0 = lerp(a0, b0, t1), m1 = lerp(a1, b1, t1);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y);
      ctx.lineTo(m1.x, m1.y); ctx.lineTo(m0.x, m0.y);
      ctx.closePath(); ctx.fill();
    };
    // painted edge lines
    quad(0.012, 0.032, 0, 1, odd ? 'rgba(226,178,74,.42)' : 'rgba(240,198,92,.62)');
    quad(0.968, 0.988, 0, 1, odd ? 'rgba(226,178,74,.42)' : 'rgba(240,198,92,.62)');
    // dashed lane dividers, running along the direction of travel
    if (((p.i % 8) + 8) % 8 < 4) {
      for (const f of [0.265, 0.5, 0.735]) quad(f - 0.007, f + 0.007, 0, 0.52, 'rgba(244,247,255,.82)');
    }
  }
  // the road must run off the bottom of the screen: the segments closest to the
  // camera are skipped by project() (f < 1.2), and the ground gradient showing
  // through that gap read as a grey bar across the track.
  const near = pts[pts.length - 1];
  if (near) {
    const ext = (a, b) => {
      const dx = a.x - b.x, dy = a.y - b.y;
      if (dy <= 0.001) return { x: a.x, y: H + 60 };
      const t = (H + 60 - a.y) / dy;
      return { x: a.x + dx * t, y: H + 60 };
    };
    const lE = ext(near.l, near.lb), rE = ext(near.r, near.rb);
    const oddN = ((near.i % 12) + 12) % 12 < 6;
    ctx.beginPath();
    ctx.moveTo(near.l.x, near.l.y); ctx.lineTo(near.r.x, near.r.y);
    ctx.lineTo(rE.x, rE.y); ctx.lineTo(lE.x, lE.y);
    ctx.closePath();
    ctx.fillStyle = oddN ? '#23262f' : '#20232b';
    ctx.fill();
    const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const strip = (f0, f1, col) => {
      const a0 = mix(near.l, near.r, f0), a1 = mix(near.l, near.r, f1);
      const b0 = mix(lE, rE, f0), b1 = mix(lE, rE, f1);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y);
      ctx.lineTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y);
      ctx.closePath(); ctx.fill();
    };
    const goldN = oddN ? 'rgba(226,178,74,.42)' : 'rgba(240,198,92,.62)';
    strip(0.012, 0.032, goldN);
    strip(0.968, 0.988, goldN);
    for (const f of [0.265, 0.5, 0.735]) strip(f - 0.007, f + 0.007, 'rgba(244,247,255,.82)');
  }
  // start/finish band on the first sample
  const s0 = S[0];
  const c0 = project(s0.x, s0.z);
  if (c0.ok) {
    const k = c0.s;
    const cells = 8, bandH = Math.max(2, 1.6 * k);
    for (let i = 0; i < cells; i++) {
      for (let r = 0; r < 2; r++) {
        const off = -HW + (i * 2 * HW) / cells;
        const px = c0.x + off * k, py = c0.y + (r * bandH) / 2;
        ctx.fillStyle = (i + r) % 2 ? '#f2f4f8' : '#20242e';
        ctx.fillRect(px, py, (2 * HW / cells) * k, bandH / 2);
      }
    }
  }
}

function drawProps() {
  for (let i = car.idx - 4; i < car.idx + SEG_FAR; i += 5) {
    const s = sampleAt(i);
    const side = ((i * 7919) % 3) === 0 ? 1 : -1;
    const off = HW + 2.4 + ((i * 37) % 5);
    const px = s.x + s.nx * off * side, pz = s.z + s.nz * off * side;
    const p = project(px, pz);
    if (!p.ok) continue;
    const k = p.s;
    if (k < 1.2) continue;
    const kind = ((i % 15) + 15) % 15;
    if (kind < 5) {
      // lamp post with a warm glow
      const hh = 5.2 * k;
      ctx.strokeStyle = '#3a3f4a';
      ctx.lineWidth = Math.max(1, 0.16 * k);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - hh); ctx.stroke();
      ctx.fillStyle = 'rgba(255,214,140,.28)';
      ctx.beginPath(); ctx.arc(p.x, p.y - hh, Math.max(3, 1.5 * k), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,236,190,.85)';
      ctx.beginPath(); ctx.arc(p.x, p.y - hh, Math.max(1.2, 0.42 * k), 0, Math.PI * 2); ctx.fill();
    } else if (kind < 11) {
      // tree: trunk + canopy
      const hh = 3.6 * k;
      ctx.fillStyle = '#241f16';
      ctx.fillRect(p.x - 0.14 * k, p.y - hh * 0.45, 0.28 * k, hh * 0.45);
      ctx.fillStyle = '#1d2b1e';
      ctx.beginPath(); ctx.arc(p.x, p.y - hh * 0.6, Math.max(1.5, 1.1 * k), 0, Math.PI * 2); ctx.fill();
    } else {
      // rock
      ctx.fillStyle = '#2a2c2a';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, Math.max(1.5, 0.9 * k), Math.max(1, 0.55 * k), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// a car seen from behind: shadow, tyres, body, cabin, rear glass, tail lights
function drawCarSprite(g, cx, cy, k, body, roof) {
  const w = Math.max(6, 1.9 * k), h = Math.max(5, 1.16 * k);
  const R = (x, y, ww, hh, r) => {
    g.beginPath();
    if (g.roundRect) { g.roundRect(x, y, ww, hh, r); return; }
    g.moveTo(x + r, y);
    g.arcTo(x + ww, y, x + ww, y + hh, r);
    g.arcTo(x + ww, y + hh, x, y + hh, r);
    g.arcTo(x, y + hh, x, y, r);
    g.arcTo(x, y, x + ww, y, r);
    g.closePath();
  };
  const lw = Math.max(0.5, w * 0.011);
  const bl = cx - w / 2, br = cx + w / 2, bt = cy - h * 0.22, bb = cy + h * 0.5;

  // contact shadow
  g.fillStyle = 'rgba(0,0,0,.55)';
  g.beginPath(); g.ellipse(cx, cy + h * 0.58, w * 0.63, h * 0.2, 0, 0, Math.PI * 2); g.fill();

  // rear tyres + rims, standing proud of the body so the car is not a slab
  const tw = Math.max(2, w * 0.14), th = h * 0.4;
  g.fillStyle = '#0a0b10';
  R(cx - w * 0.55, cy - h * 0.02, tw, th, tw * 0.34); g.fill();
  R(cx + w * 0.55 - tw, cy - h * 0.02, tw, th, tw * 0.34); g.fill();
  g.fillStyle = 'rgba(198,204,218,.45)';
  g.fillRect(cx - w * 0.55 + tw * 0.32, cy + h * 0.08, tw * 0.36, th * 0.42);
  g.fillRect(cx + w * 0.55 - tw * 0.68, cy + h * 0.08, tw * 0.36, th * 0.42);

  // body: bumper to shoulders
  g.beginPath();
  g.moveTo(bl + w * 0.03, bb);
  g.lineTo(bl, cy + h * 0.1);
  g.lineTo(bl + w * 0.06, bt);
  g.lineTo(br - w * 0.06, bt);
  g.lineTo(br, cy + h * 0.1);
  g.lineTo(br - w * 0.03, bb);
  g.closePath();
  g.fillStyle = body;
  g.fill();
  const sh = g.createLinearGradient(bl, 0, br, 0);
  sh.addColorStop(0, 'rgba(0,0,0,.45)');
  sh.addColorStop(0.2, 'rgba(255,255,255,.11)');
  sh.addColorStop(0.5, 'rgba(255,255,255,.02)');
  sh.addColorStop(0.8, 'rgba(255,255,255,.11)');
  sh.addColorStop(1, 'rgba(0,0,0,.45)');
  g.fillStyle = sh;
  g.fill();
  const sh2 = g.createLinearGradient(0, bt, 0, bb);
  sh2.addColorStop(0, 'rgba(255,255,255,.17)');
  sh2.addColorStop(0.35, 'rgba(255,255,255,0)');
  sh2.addColorStop(1, 'rgba(0,0,0,.44)');
  g.fillStyle = sh2;
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,.5)';
  g.lineWidth = lw;
  g.stroke();

  // rear window + reflection
  g.beginPath();
  g.moveTo(cx - w * 0.34, cy - h * 0.24);
  g.lineTo(cx - w * 0.27, cy - h * 0.62);
  g.lineTo(cx + w * 0.27, cy - h * 0.62);
  g.lineTo(cx + w * 0.34, cy - h * 0.24);
  g.closePath();
  g.fillStyle = 'rgba(26,34,48,.96)';
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,.45)';
  g.stroke();
  g.fillStyle = 'rgba(150,190,235,.2)';
  g.beginPath();
  g.moveTo(cx - w * 0.3, cy - h * 0.27);
  g.lineTo(cx - w * 0.245, cy - h * 0.57);
  g.lineTo(cx - w * 0.07, cy - h * 0.57);
  g.lineTo(cx - w * 0.14, cy - h * 0.27);
  g.closePath();
  g.fill();

  // roof
  g.beginPath();
  g.moveTo(cx - w * 0.26, cy - h * 0.62);
  g.lineTo(cx - w * 0.21, cy - h * 0.9);
  g.lineTo(cx + w * 0.21, cy - h * 0.9);
  g.lineTo(cx + w * 0.26, cy - h * 0.62);
  g.closePath();
  g.fillStyle = roof;
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,.16)';
  g.lineWidth = Math.max(0.5, w * 0.007);
  g.stroke();

  // boot lip and spoiler
  g.fillStyle = 'rgba(0,0,0,.34)';
  g.fillRect(cx - w * 0.44, cy - h * 0.05, w * 0.88, Math.max(1, h * 0.07));
  g.fillStyle = 'rgba(18,20,26,.92)';
  g.fillRect(cx - w * 0.33, cy - h * 0.29, w * 0.66, Math.max(1.2, h * 0.07));

  // tail lights with bloom
  const tW = Math.max(2, w * 0.2), tH = Math.max(1.2, h * 0.1);
  for (const sx of [-1, 1]) {
    const x = cx + sx * w * 0.34, y = cy + h * 0.16;
    const gl = g.createRadialGradient(x, y, 0, x, y, tW * 1.9);
    gl.addColorStop(0, 'rgba(255,64,64,.5)');
    gl.addColorStop(1, 'rgba(255,64,64,0)');
    g.fillStyle = gl;
    g.beginPath(); g.arc(x, y, tW * 1.9, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ff3b3b';
    R(x - tW / 2, y - tH / 2, tW, tH, tH * 0.4); g.fill();
    g.fillStyle = 'rgba(255,222,222,.7)';
    g.fillRect(x - tW * 0.32, y - tH * 0.18, tW * 0.2, tH * 0.36);
  }

  // plate + exhaust
  g.fillStyle = 'rgba(226,232,240,.7)';
  g.fillRect(cx - w * 0.11, cy + h * 0.3, w * 0.22, Math.max(1, h * 0.09));
  g.fillStyle = 'rgba(126,132,144,.8)';
  g.fillRect(cx + w * 0.17, cy + h * 0.44, w * 0.07, Math.max(1, h * 0.05));
}

function draw() {
  drawSky();
  drawRoad();
  drawProps();

  // rivals, far to near so the nearer car overlaps
  const cars = [];
  for (const r of rivals) {
    const i = ((Math.round(r.dist / DS) % COUNT) + COUNT) % COUNT;
    const s = S[i];
    const p = project(s.x, s.z);
    if (p.ok && p.s > 1) cars.push({ x: p.x, y: p.y, k: p.s, color: r.color });
  }
  cars.sort((a, b) => a.k - b.k);
  for (const c of cars) drawCarSprite(ctx, c.x, c.y, c.k, c.color, 'rgba(12,14,20,.92)');

  // the player's car sits low and centred; it leans with the steering
  const baseY = H * 0.845;
  const lean = (input.steer || 0) * W * 0.012;
  // the projected car grows with focal, which is tall in portrait: cap it so the
  // car never eats the bottom third of a phone screen and the road stays visible.
  // At 0.36 of the width it filled the bottom third and hid the corner ahead;
  // 0.24 keeps the car readable and leaves the road to the horizon.
  const pk = Math.min(focal / 8.8, (W * 0.24) / 1.9);
  drawCarSprite(ctx, W / 2 + lean, baseY, pk, '#c8323c', 'rgba(16,18,26,.95)');

  // headlight pool ahead of the car (gradient cached per size)
  if (!headlight || headlightW !== W || headlightH !== H) {
    headlight = ctx.createRadialGradient(W / 2, H * 0.72, 0, W / 2, H * 0.72, W * 0.5);
    headlight.addColorStop(0, 'rgba(255,240,200,.10)');
    headlight.addColorStop(1, 'rgba(255,240,200,0)');
    headlightW = W; headlightH = H;
  }
  ctx.fillStyle = headlight;
  ctx.fillRect(0, H * 0.45, W, H * 0.55);

  // vignette (built once per size)
  if (!vignette || vignetteW !== W || vignetteH !== H) {
    vignette = ctx.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.2, W / 2, H * 0.55, Math.max(W, H) * 0.75);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,.6)');
    vignetteW = W; vignetteH = H;
  }
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  drawMini();
}


let mini = null;
let miniBase = null;
function buildMiniBase(c) {
  const bg = document.createElement('canvas');
  bg.width = c.width; bg.height = c.height;
  const g = bg.getContext('2d');
  g.fillStyle = 'rgba(7,8,12,.62)';
  g.fillRect(0, 0, c.width, c.height);
  g.beginPath();
  mini.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,.9)'; g.stroke();
  g.lineWidth = 5; g.strokeStyle = 'rgba(240,198,92,.95)'; g.stroke();
  g.lineWidth = 2; g.strokeStyle = 'rgba(255,248,228,.95)'; g.stroke();
  return bg;
}
function drawMini() {
  const c = $('minimap');
  if (!c) return;
  const g = c.getContext('2d');
  if (!mini) {
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const s of S) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
    }
    const pad = 18, w = c.width, h = c.height;
    const sc = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxZ - minZ));
    mini = {
      sc,
      ox: (w - (maxX - minX) * sc) / 2 - minX * sc,
      oz: (h - (maxZ - minZ) * sc) / 2 - minZ * sc,
      pts: S.map((s) => [s.x * sc + (w - (maxX - minX) * sc) / 2 - minX * sc, s.z * sc + (h - (maxZ - minZ) * sc) / 2 - minZ * sc]),
    };
  }
  if (!miniBase) miniBase = buildMiniBase(c);
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(miniBase, 0, 0);
  const dot = (x, z, col, r, ring) => {
    const px = x * mini.sc + mini.ox, py = z * mini.sc + mini.oz;
    g.beginPath(); g.arc(px, py, r + 1.8, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,.9)'; g.fill();
    g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2);
    g.fillStyle = col; g.fill();
    if (ring) {
      g.beginPath(); g.arc(px, py, r + 2.6, 0, Math.PI * 2);
      g.strokeStyle = ring; g.lineWidth = 1.8; g.stroke();
    }
  };
  for (const r of rivals) {
    const i = ((Math.round(r.dist / DS) % COUNT) + COUNT) % COUNT;
    dot(S[i].x, S[i].z, '#ff5f6d', 3.4);
  }
  dot(car.x, car.z, '#ffffff', 4.4, '#f0c65c');
}

// ---------------------------------------------------------------- HUD
function hud() {
  if (elSpeed) {
    const kmh = Math.round(car.speed * 3.6);
    elSpeed.textContent = ar(kmh);
  }
  const left = Math.max(0, race.limit - race.time);
  if (elTime) {
    elTime.innerHTML = clockHTML(left);
    elTime.classList.toggle('low', left <= 15);
  }
  if (elPosNum) elPosNum.textContent = ar(race.position) + '/' + ar(level.rivals + 1);
  if (elLapNum) elLapNum.textContent = ar(Math.min(car.lap + 1, level.laps)) + '/' + ar(level.laps);
}

// ---------------------------------------------------------------- level grid
function starsHtml(n) {
  let h = '';
  for (let i = 0; i < 3; i++) h += i < n ? '<i>\u2605</i>' : '\u2606';
  return h;
}

function buildGrid() {
  const grid = $('levelGrid');
  if (!grid) return;
  progress = loadProgress();
  grid.innerHTML = '';
  const tierName = ['مبتدئ', 'محترف', 'خبير', 'أسطورة'];
  const lockSvg = '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="#dff0ff" stroke-width="2.1" stroke-linecap="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" fill="rgba(8,12,24,.85)"/><path d="M8.4 10.5V8a3.6 3.6 0 0 1 7.2 0v2.5"/></svg>';
  for (const L of LEVELS) {
    const locked = L.n > progress.unlocked;
    const st = progress.stars[L.n] || 0;
    const bt = progress.best[L.n] || 0;
    const d = document.createElement('div');
    d.className = 'lv t' + L.tier + (locked ? ' locked' : '') +
      (L.n === progress.unlocked ? ' next' : '') + (st ? ' done' : '');
    // the same artwork the 3D level screen draws: a card with no picture read
    // as a broken screen, which is the opposite of what a fallback is for
    d.style.backgroundImage = 'url(' + cardArt(L.tier, L.n) + ')';
    const chal = L.kind === 'time' ? 'وقت' : L.kind === 'clean' ? 'بدون تصادم'
      : L.place > L.rivals ? 'خلص السباق' : L.place === 1 ? 'فوز' : 'مركز ' + ar(L.place) + ' أو أحسن';
    d.innerHTML = '<div class="scrim"></div>'
      + '<div class="tierTag">' + (tierName[L.tier - 1] || '') + '</div>'
      + '<div class="n">' + ar(L.n) + '</div>'
      + '<div class="meta"><span class="t">' + (bt ? 'أفضل ' + scoreClock(bt) : chal) + '</span>'
      + '<span class="stars">' + starsHtml(st) + '</span></div>'
      + (locked ? '<div class="lock">' + lockSvg + '</div>' : '');
    if (!locked) d.addEventListener('click', () => startLevel(L.n));
    grid.appendChild(d);
  }
  const p = $('progressTxt');
  const done = Object.keys(progress.stars).filter((k) => progress.stars[k] > 0).length;
  // «2 / 50» did not say what the 2 counted: it is levels finished, not levels
  // open, and next to a padlocked card it read as a blocked progression
  if (p) p.innerHTML = '<span class="pc">خلصت</span><span>' + ar(done) + '</span><span>/</span><span>' + ar(LEVELS.length) + '</span>';
}

// ---------------------------------------------------------------- input
function bindHold(el, on, off) {
  if (!el) return;
  const down = (e) => { e.preventDefault(); on(); };
  const up = (e) => { if (e) e.preventDefault(); off(); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  // a finger that drifts a little keeps the press: no pointerleave
}
bindHold($('padL'), () => { input.raw = -1; }, () => { if (input.raw < 0) input.raw = 0; });
bindHold($('padR'), () => { input.raw = 1; }, () => { if (input.raw > 0) input.raw = 0; });
bindHold($('btnGas'), () => { input.throttle = true; }, () => { input.throttle = false; });
bindHold($('btnBrake'), () => { input.brake = true; }, () => { input.brake = false; });

addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') input.raw = -1;
  else if (e.key === 'ArrowRight') input.raw = 1;
  else if (e.key === 'ArrowUp') input.throttle = true;
  else if (e.key === 'ArrowDown') input.brake = true;
});
addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' && input.raw < 0) input.raw = 0;
  else if (e.key === 'ArrowRight' && input.raw > 0) input.raw = 0;
  else if (e.key === 'ArrowUp') input.throttle = false;
  else if (e.key === 'ArrowDown') input.brake = false;
});

// ---------------------------------------------------------------- back key
// Same rule as the 3D mode: back pauses a race instead of quitting the app,
// and the second press asks before the run is thrown away.
const elLeave = $('leaveScreen');
const elGlLost = $('glLost');

function showLeave(on) {
  if (elLeave) elLeave.classList.toggle('show', !!on);
}

function backStep() {
  if (elGlLost && elGlLost.classList.contains('show')) return 'exit';
  if (elLeave && elLeave.classList.contains('show')) { showLeave(false); return 'paused'; }
  if (race.mode === 'race') {
    race.mode = 'paused';
    if (elPause) elPause.classList.add('show');
    return 'paused';
  }
  if (race.mode === 'paused') { showLeave(true); return 'paused'; }
  if (race.mode === 'done') { showMenu(); return 'menu'; }
  return 'exit';
}

const btnStayRace = $('btnStayRace');
if (btnStayRace) btnStayRace.addEventListener('click', () => showLeave(false));
const btnLeaveRace = $('btnLeaveRace');
if (btnLeaveRace) btnLeaveRace.addEventListener('click', () => { showLeave(false); showMenu(); });

const btnPause = $('btnPause');
if (btnPause) btnPause.addEventListener('click', () => {
  if (race.mode !== 'race') return;
  race.mode = 'paused';
  if (elPause) elPause.classList.add('show');
});
// leaving the app pauses the race here too: it must not run on without the player
addEventListener('visibilitychange', () => {
  if (document.hidden && race.mode === 'race') { race.mode = 'paused'; if (elPause) elPause.classList.add('show'); }
});

const btnResume = $('btnResume');
if (btnResume) btnResume.addEventListener('click', () => {
  if (elPause) elPause.classList.remove('show');
  race.mode = 'race';
});
const btnRestart = $('btnRestart');
if (btnRestart) btnRestart.addEventListener('click', () => startLevel(level.n));
const btnMenu = $('btnMenu');
if (btnMenu) btnMenu.addEventListener('click', showMenu);
const btnRetry = $('btnRetry');
if (btnRetry) btnRetry.addEventListener('click', () => startLevel(level.n));
const btnToMenu = $('btnToMenu');
if (btnToMenu) btnToMenu.addEventListener('click', showMenu);
const btnNext = $('btnNext');
if (btnNext) btnNext.addEventListener('click', () => startLevel(Math.min(level.n + 1, LEVELS.length)));

// the 3D-only settings panel has nothing to configure here: hide its buttons
for (const id of ['btnSettings', 'btnSettings2']) {
  const b = $(id);
  if (b) b.style.display = 'none';
}

// ---------------------------------------------------------------- loop
let last = performance.now();
let hudAcc = 0;
let physAcc = 0;
// fixed 60 Hz simulation: the 2D mode must keep the same pace as the 3D one
// even when the canvas only manages a few frames a second
const PHYS = 1 / 60;
function frame(now) {
  window.__softFrames = (window.__softFrames || 0) + 1;
  const real = Math.min((now - last) / 1000, 0.25);
  last = now;
  physAcc += real;
  let n = 0;
  while (physAcc >= PHYS && n < 30) { update(PHYS); physAcc -= PHYS; n++; }
  if (n === 30) physAcc = 0;
  if (race.mode === 'race' || race.mode === 'paused' || race.mode === 'done') draw();
  hudAcc += real;
  if (hudAcc > 0.15) { hudAcc = 0; hud(); }
  requestAnimationFrame(frame);
}

resize();
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 120));
const s0 = S[0];
car.x = s0.x; car.z = s0.z; car.heading = Math.atan2(s0.tx, s0.tz);
showMenu();
requestAnimationFrame(frame);

// Say that the switch happened without covering anything: the band that used to
// sit over the level cards is gone, and the mode button, which already reads
// «الوضع: مبسّط», pulses once instead.
(function announceSoft() {
  const b = $('btnMode');
  if (b) {
    b.textContent = 'الوضع: مبسط';
    b.classList.add('flash');
    setTimeout(() => b.classList.remove('flash'), 1800);
  }
})();

window.__soft = {
  start: startLevel,
  back: backStep,
  autopilot: (on) => { autopilot = !!on; },
  car, race, levels: LEVELS,
  info: () => ({ mode: race.mode, speed: car.speed, lap: car.lap, idx: car.idx, onRoad: car.onRoad, position: race.position, time: race.time, len: TRACK_LEN, count: COUNT }),
};
window.__racer3dOK = true; // the watchdog in index.html stops waiting

// a level picked on the 3D level screen before this file loaded: the menu was
// shown above, so start the chosen level now that everything is wired
if (window.__racerPendingLevel) {
  const pending = window.__racerPendingLevel;
  window.__racerPendingLevel = 0;
  startLevel(pending);
}
