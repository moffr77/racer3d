import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLB } from './glbdata.js';

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

const ACCENTS = [0xc0392b, 0x2f6fd0, 0xd9a825, 0x2f8f6a, 0x8e44ad];

function contactTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  rg.addColorStop(0, 'rgba(0,0,0,0.8)');
  rg.addColorStop(0.55, 'rgba(0,0,0,0.4)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function buildRivals(scene, count, S, N, HW) {
  const rivals = [];
  const shadowTex = contactTexture();
  const shadowGeo = new THREE.PlaneGeometry(2.7, 5.2);
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Group();
    // ground the rival the same way the player car is grounded
    const sh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({
      map: shadowTex, transparent: true, depthWrite: false, opacity: 0.6,
    }));
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    sh.renderOrder = 2;
    mesh.add(sh);
    scene.add(mesh);
    rivals.push({
      mesh,
      tint: ACCENTS[i % ACCENTS.length],
      idx: 0,
      pos: new THREE.Vector3(),
      heading: 0,
      speed: 0,
      lat: 0,
      lane: (i % 2 === 0 ? -1 : 1) * (1.6 + (i % 3) * 0.9),
      lap: 0,
      progress: 0,
      skill: 0.80 + (i * 0.032),
      finished: false,
      finishTime: 0,
      q: new THREE.Quaternion(),
    });
  }
  // one Kenney CC0 car model, cloned per rival and tinted
  new GLTFLoader().parse(
    b64ToBuf(GLB['hatchback-sports']),
    '',
    (gltf) => {
      const base = gltf.scene;
      const box = new THREE.Box3().setFromObject(base);
      const size = new THREE.Vector3();
      box.getSize(size);
      const s = 1.9 / size.x;
      for (const r of rivals) {
        const m = base.clone(true);
        m.scale.setScalar(s);
        m.position.y = -box.min.y * s;
        const bodyMat = new THREE.MeshStandardMaterial({
          color: r.tint, metalness: 0.6, roughness: 0.3, envMapIntensity: 1.3,
        });
        const tyreMat = new THREE.MeshStandardMaterial({
          color: 0x0d0d10, metalness: 0.2, roughness: 0.85,
        });
        m.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = true;
          const n = (o.name || '').toLowerCase();
          o.material = /wheel/.test(n) ? tyreMat : bodyMat;
        });
        r.mesh.add(m);
      }
    },
    (e) => console.warn('rival model failed', e)
  );
  return rivals;
}

export function resetRivals(rivals, S, N, startIdx) {
  rivals.forEach((r, i) => {
    const idx = (startIdx + 14 + i * 9) % N;
    const s = S[idx];
    r.idx = idx;
    r.pos.copy(s.p).addScaledVector(s.r, r.lane);
    r.heading = Math.atan2(s.t.x, s.t.z);
    r.speed = 0;
    r.lap = 0;
    r.progress = 0;
    r.finished = false;
    r.finishTime = 0;
    r.mesh.position.copy(r.pos);
    r.mesh.quaternion.setFromEuler(new THREE.Euler(0, r.heading, 0, 'YXZ'));
    r.mesh.visible = true;
  });
}

function nearestIdx(p, hint, S, N) {
  let best = hint, bestD = Infinity;
  for (let k = -24; k <= 24; k++) {
    const i = (hint + k + N) % N;
    const s = S[i];
    const dx = p.x - s.p.x, dz = p.z - s.p.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = i; }
  }
  if (bestD > 3600) {
    for (let i = 0; i < N; i += 8) {
      const s = S[i];
      const dx = p.x - s.p.x, dz = p.z - s.p.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return best;
}

export function updateRivals(rivals, dt, S, N, HW, raceTime, playerPos, playerLap) {
  const maxSpeed = 41;
  for (const r of rivals) {
    if (r.finished || r.active === false) continue;
    const s = S[r.idx];
    // corner speed from upcoming curvature
    let curv = 0;
    for (let k = 4; k < 26; k += 4) curv = Math.max(curv, Math.abs(S[(r.idx + k) % N].turn));
    const targetSpeed = Math.max(20, maxSpeed * r.skill * (1 - Math.min(curv * 9, 0.34)));

    if (r.speed < targetSpeed) r.speed += (13 + 7 * r.skill) * dt;
    else r.speed -= 15 * dt;
    r.speed = Math.max(0, Math.min(r.speed, targetSpeed + 4));

    // pure pursuit toward a point ahead, offset into their lane
    const ahead = 8 + Math.floor(r.speed * 0.35);
    const t = S[(r.idx + ahead) % N];
    const tx = t.p.x + t.r.x * r.lane;
    const tz = t.p.z + t.r.z * r.lane;
    const desired = Math.atan2(tx - r.pos.x, tz - r.pos.z);
    let err = desired - r.heading;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    const turnRate = 1.6 * Math.max(0.25, 1 - r.speed / 70);
    r.heading += Math.max(-turnRate * dt, Math.min(turnRate * dt, err * 3.0 * dt));

    r.pos.x += Math.sin(r.heading) * r.speed * dt;
    r.pos.z += Math.cos(r.heading) * r.speed * dt;

    // keep them on the tarmac
    const prevIdx = r.idx;
    r.idx = nearestIdx(r.pos, r.idx, S, N);
    const cs = S[r.idx];
    const dx = r.pos.x - cs.p.x, dz = r.pos.z - cs.p.z;
    const lat = dx * cs.r.x + dz * cs.r.z;
    const lim = HW - 1.5;
    if (Math.abs(lat) > lim) {
      const push = (Math.abs(lat) - lim) * Math.sign(lat);
      r.pos.x -= cs.r.x * push;
      r.pos.z -= cs.r.z * push;
      r.heading += -Math.sign(lat) * 0.6 * dt;
    }
    const along = dx * cs.t.x + dz * cs.t.z;
    const nb = S[(r.idx + (along >= 0 ? 1 : N - 1)) % N];
    const segLen = Math.max(0.001, cs.p.distanceTo(nb.p));
    const f = Math.max(0, Math.min(1, Math.abs(along) / segLen));
    r.pos.y = cs.p.y + (nb.p.y - cs.p.y) * f;

    // lap tracking
    let d = r.idx - prevIdx;
    if (d > N / 2) d -= N;
    if (d < -N / 2) d += N;

    // stuck recovery: if a rival stops making progress, put it back on the line
    if (Math.abs(d) < 0.4) r.stuckT = (r.stuckT || 0) + dt;
    else r.stuckT = 0;
    if (r.stuckT > 2.5) {
      const rs = S[r.idx];
      r.pos.copy(rs.p);
      r.heading = Math.atan2(rs.t.x, rs.t.z);
      r.speed = 16;
      r.stuckT = 0;
    }
    r.progress += d;
    if (r.progress >= N) {
      r.progress -= N;
      r.lap += 1;
      if (r.lap >= 3) { r.finished = true; r.finishTime = raceTime; }
    }

    // placement
    r.mesh.position.copy(r.pos);
    const pitch = Math.asin(Math.max(-1, Math.min(1, cs.t.y)));
    r.q.setFromEuler(new THREE.Euler(pitch, r.heading, cs.bank * 0.9, 'YXZ'));
    r.mesh.quaternion.slerp(r.q, 1 - Math.exp(-dt * 12));
  }

  // simple car-vs-car separation
  for (let i = 0; i < rivals.length; i++) {
    for (let j = i + 1; j < rivals.length; j++) {
      const a = rivals[i], b = rivals[j];
      if (a.finished || b.finished || a.active === false || b.active === false) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 23 && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = (4.8 - d) * 0.55;
        const nx = dx / d, nz = dz / d;
        a.pos.x -= nx * push; a.pos.z -= nz * push;
        b.pos.x += nx * push; b.pos.z += nz * push;
        a.speed *= 0.985; b.speed *= 0.985;
      }
    }
    const a = rivals[i];
    if (a.finished || a.active === false) continue;
    const dx = a.pos.x - playerPos.x, dz = a.pos.z - playerPos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 23 && d2 > 0.0001) {
      const d = Math.sqrt(d2);
      const push = (4.8 - d) * 0.6;
      a.pos.x += (dx / d) * push;
      a.pos.z += (dz / d) * push;
      a.speed *= 0.97;
    }
  }
}

export function rivalProgress(r) {
  return r.lap * 1000 + r.progress * 0.001;
}
