import * as THREE from 'three';
import { ASSETS } from './assets.js';
import { CONTROL, HALF_WIDTH } from './trackdata.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---------- helpers ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Asphalt texture with gold edge lines + dashed center line, generated on a canvas.
function roadTexture() {
  const W = 256, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#0d0f18';
  g.fillRect(0, 0, W, H);
  // asphalt noise
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    d[i] = clamp(d[i] + n, 0, 255);
    d[i + 1] = clamp(d[i + 1] + n, 0, 255);
    d[i + 2] = clamp(d[i + 2] + n, 0, 255);
  }
  g.putImageData(img, 0, 0);
  // gold edge lines (they were cyan and bloomed into a glowing neon strip)
  g.fillStyle = '#d9b45a';
  g.fillRect(9, 0, 7, H);
  g.fillRect(W - 16, 0, 7, H);
  // dashed centre line
  g.fillStyle = 'rgba(235,245,255,0.85)';
  for (let y = 0; y < H; y += 64) g.fillRect(W / 2 - 3, y, 6, 36);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  // grazing angles on a 6 km ground plane smear into long streaks at 4x; take
  // whatever the GPU allows instead
  t.anisotropy = 16;
  return t;
}

function checkerTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const n = 8, s = S / n;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      g.fillStyle = (x + y) % 2 ? '#0b0b0d' : '#f2f6ff';
      g.fillRect(x * s, y * s, s, s);
    }
  }
  return new THREE.CanvasTexture(c);
}

// Warm dusk equirect used as environment (cheap reflections on the black paint).
export function envTexture() {
  const W = 256, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0.0, '#1a2436');
  grd.addColorStop(0.42, '#4a3a44');
  grd.addColorStop(0.53, '#e8b45a');
  grd.addColorStop(0.60, '#5a4222');
  grd.addColorStop(1.0, '#0c0a0c');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  // a couple of bright bands so the car paint catches a highlight
  g.fillStyle = 'rgba(255,220,150,0.85)';
  g.fillRect(W * 0.58, H * 0.5, W * 0.1, H * 0.035);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fillRect(W * 0.15, H * 0.42, W * 0.06, H * 0.02);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- the circuit ----------

export function buildTrack(scene) {
  const pts = CONTROL.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
  const N = 900;
  const P = curve.getSpacedPoints(N); // N+1 points, arc-length spaced

  // Smooth and soften the elevation profile. Sharp crests made the road vanish
  // edge-on at a distance, which reads as "the road cuts and continues".
  {
    const raw = P.map((p) => p.y);
    const sm = [];
    for (let i = 0; i <= N; i++) {
      let sum = 0;
      for (let k = -40; k <= 40; k++) sum += raw[(i + k + N) % N];
      sm.push(sum / 81);
    }
    const mean = sm.reduce((a, b) => a + b, 0) / sm.length;
    for (let i = 0; i <= N; i++) P[i].y = mean + (sm[i] - mean) * 0.7;
    P[N].y = P[0].y;
  }

  // per-sample frames
  const S = [];
  let dist = 0;
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= N; i++) {
    const p = P[i];
    const a = P[(i - 1 + N) % N];
    const b = P[(i + 1) % N];
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    const r = new THREE.Vector3().crossVectors(t, up).normalize();
    if (i > 0) dist += p.distanceTo(P[i - 1]);
    S.push({ p: p.clone(), t, r, dist, bank: 0, turn: 0 });
  }
  // curvature + banking
  for (let i = 0; i <= N; i++) {
    const prev = S[(i - 1 + N) % N].t;
    const cur = S[i].t;
    const turn = prev.x * cur.z - prev.z * cur.x; // signed y of cross
    S[i].turn = turn;
    S[i].bank = clamp(turn * 26, -0.12, 0.12);
  }
  // smooth bank
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i <= N; i++) {
      const a = S[(i - 1 + N) % N].bank, b = S[(i + 1) % N].bank;
      S[i].bank = S[i].bank * 0.5 + (a + b) * 0.25;
    }
  }
  const totalLength = dist;

  // ---------- road ribbon ----------
  const HW = HALF_WIDTH; // half width
  const roadPos = [];
  const roadUv = [];
  const roadNrm = [];
  const idx = [];
  const rightV = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const s = S[i];
    // banked right vector
    rightV.copy(s.r).applyAxisAngle(s.t, s.bank);
    const l = new THREE.Vector3().copy(s.p).addScaledVector(rightV, -HW);
    const r = new THREE.Vector3().copy(s.p).addScaledVector(rightV, HW);
    roadPos.push(l.x, l.y, l.z, r.x, r.y, r.z);
    const nrm = new THREE.Vector3().crossVectors(rightV, s.t).normalize();
    if (nrm.y < 0) nrm.negate();
    roadNrm.push(nrm.x, nrm.y, nrm.z, nrm.x, nrm.y, nrm.z);
    const v = s.dist / 8;
    roadUv.push(0, v, 1, v);
    if (i < N) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNrm, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadGeo.setIndex(idx);
  roadGeo.computeBoundingSphere();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTexture(),
    roughness: 0.82,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  // PBR detail from Poly Haven (CC0): keep the painted canvas map (it carries
  // the lane markings) and add real normal + roughness on top.
  const texLoad = new THREE.TextureLoader();
  texLoad.load(ASSETS.asphaltNor, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 1);
    roadMat.normalMap = t;
    roadMat.normalScale = new THREE.Vector2(0.75, 0.75);
    roadMat.needsUpdate = true;
  });
  texLoad.load(ASSETS.asphaltRough, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    roadMat.roughnessMap = t;
    roadMat.needsUpdate = true;
  });
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.receiveShadow = true;
  road.name = 'road';
  scene.add(road);

  // ---------- kerb and shoulder ----------
  // The barriers stood straight on the grass with no transition, so the road read
  // as a ribbon laid on a field. A dark kerb strip and a packed-dirt shoulder give
  // it an edge the eye can follow.
  {
    const kerbMat = new THREE.MeshStandardMaterial({ color: 0x3d3d33, roughness: 0.95, metalness: 0.02, side: THREE.DoubleSide });
    const shoulderMat = new THREE.MeshStandardMaterial({ color: 0x4f4a39, roughness: 1, metalness: 0, side: THREE.DoubleSide });
    const band = (a0, a1, lift) => {
      const pos = [], id2 = [];
      const rv = new THREE.Vector3();
      for (let i = 0; i <= N; i++) {
        const s = S[i];
        rv.copy(s.r).applyAxisAngle(s.t, s.bank);
        const p0 = new THREE.Vector3().copy(s.p).addScaledVector(rv, a0);
        const p1 = new THREE.Vector3().copy(s.p).addScaledVector(rv, a1);
        pos.push(p0.x, p0.y + lift, p0.z, p1.x, p1.y + lift, p1.z);
        if (i < N) { const a = i * 2; id2.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(id2);
      g.computeVertexNormals();
      return g;
    };
    const pieces = [
      new THREE.Mesh(band(-(HW + 0.6), -HW, 0.014), kerbMat),
      new THREE.Mesh(band(HW, HW + 0.6, 0.014), kerbMat),
      new THREE.Mesh(band(-(HW + 1.62), -(HW + 0.58), 0.006), shoulderMat),
      new THREE.Mesh(band(HW + 0.58, HW + 1.62, 0.006), shoulderMat),
    ];
    for (const m of pieces) { m.receiveShadow = true; scene.add(m); }
  }

  // ---------- terrain apron that follows the road ----------
  // NOTE: the apron used to start exactly at the road edge and only sample every
  // 3rd ring, so on curves its chords cut across the tarmac and swallowed the road
  // from ~80 m out (the "road cuts in the middle" bug). Start it outside the road
  // edge, drop it a little, and follow the curve closely.
  const STRIDE = 2;
  // keep the apron narrow: at 160 m the ring folded over itself on tight
  // corners and left black wedges in the ground
  const OFF = [HW + 0.4, HW + 2.4, HW + 12, HW + 46];
  const DROP = [-0.3, -0.25, -1.4, -3.2];   // gentle falloff so the ground meets the city plain
  const tPos = [];
  const tCol = [];
  const tUv = [];
  const tIdx = [];
  const rows = Math.floor(N / STRIDE);
  // the apron multiplies these by the ground texture, so they carry the tone:
  // both were dark enough that the product came out near black
  const dark = new THREE.Color(0x5a5744);
  const warm = new THREE.Color(0x6f6849);
  let row = 0;
  for (let i = 0; i <= rows; i++) {
    const s = S[(i * STRIDE) % N];
    const rv = new THREE.Vector3().copy(s.r);
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      for (let j = 0; j < OFF.length; j++) {
        const p = new THREE.Vector3().copy(s.p).addScaledVector(rv, sign * OFF[j]);
        p.y += DROP[j];
        tPos.push(p.x, p.y, p.z);
        // 5 m per tile, not 14: at 14 m one tile covered most of the lower screen
        // and the ground read as a flat void either side of the road
        tUv.push(sign * OFF[j] / 5, s.dist / 5);
        const mix = j / (OFF.length - 1);
        const dune = 0.5 + 0.5 * Math.sin(s.dist * 0.035 + j * 1.7) * Math.cos(s.dist * 0.017);
        const c = dark.clone().lerp(warm, clamp(mix * 0.5 + dune * 0.45 + Math.random() * 0.10, 0, 1));
        // patches of lighter and darker ground at a ~110 m / 40 m scale, so the
        // surface is not one flat tone all the way to the horizon
        const patch = 0.5 + 0.5 * Math.sin(s.dist * 0.055 + OFF[j] * 0.16 + side * 1.3);
        c.multiplyScalar((0.80 + patch * 0.42) * (0.94 + Math.random() * 0.12));
        tCol.push(c.r, c.g, c.b);
      }
    }
    if (row > 0) {
      const NCOL = OFF.length;
      const cur = row * NCOL * 2, prev = (row - 1) * NCOL * 2;
      for (let side = 0; side < 2; side++) {
        const o = side * NCOL;
        for (let j = 0; j < NCOL - 1; j++) {
          const a = prev + o + j, b = prev + o + j + 1;
          const c2 = cur + o + j, d2 = cur + o + j + 1;
          if (side === 0) tIdx.push(a, c2, b, b, c2, d2);
          else tIdx.push(a, b, c2, b, d2, c2);
        }
      }
    }
    row++;
  }
  const terrGeo = new THREE.BufferGeometry();
  terrGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  terrGeo.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
  terrGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  terrGeo.setIndex(tIdx);
  terrGeo.computeVertexNormals();
  const groundTex = (() => {
    const S2 = 256;
    const c = document.createElement('canvas');
    c.width = S2; c.height = S2;
    const g = c.getContext('2d');
    // ground, not paper: dark base, clumps of dry grass and dirt, small stones.
    // The apron multiplies this by its vertex colours, so the pattern carries the
    // visible structure and the vertex colour only shifts the tone.
    // the apron multiplies this texture by its vertex colours, and both were dark,
    // so the product came out near black and the ground read as a void. Keep the
    // texture mid-toned and let the vertex colours do the shading.
    g.fillStyle = '#77775f';
    g.fillRect(0, 0, S2, S2);
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * S2, y = Math.random() * S2, r = 6 + Math.random() * 26;
      const t = Math.random();
      g.fillStyle = t < 0.4 ? 'rgba(58,68,44,0.55)' : t < 0.72 ? 'rgba(104,92,60,0.5)' : 'rgba(132,126,96,0.4)';
      g.beginPath(); g.ellipse(x, y, r, r * (0.5 + Math.random() * 0.7), Math.random() * 3.14, 0, 6.283); g.fill();
    }
    for (let i = 0; i < 2400; i++) {
      const v = 90 + Math.random() * 120;
      g.fillStyle = `rgba(${v},${v * 0.95},${v * 0.8},${0.22 + Math.random() * 0.5})`;
      const r = 0.7 + Math.random() * 2.2;
      g.beginPath(); g.arc(Math.random() * S2, Math.random() * S2, r, 0, 6.283); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 16;
    return t;
  })();
  const terr = new THREE.Mesh(
    terrGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: groundTex,
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
  );
  terr.receiveShadow = false;
  scene.add(terr);

  // far ground plate so the horizon is never empty
  // the far plate now shares the apron's ground texture so any gap or edge
  // reads as more ground instead of a flat black seam
  const plateTex = groundTex.clone();
  plateTex.wrapS = plateTex.wrapT = THREE.RepeatWrapping;
  plateTex.repeat.set(800, 800);   // ~5 m per tile, so the ground reads as ground
  plateTex.needsUpdate = true;
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x3d3c2c, map: plateTex, roughness: 1, metalness: 0 })
  );
  // the far plate must not receive shadows: outside the 92 m shadow camera the
  // depth compare produced long black acne streaks across the ground
  plate.receiveShadow = false;
  plate.rotation.x = -Math.PI / 2;
  // the plate must sit below the LOWEST point of the circuit: pinned at a fixed
  // -3.2 it swallowed the view wherever the track dipped under it (the camera
  // ended up underneath the plate, which read as a giant slab across the screen)
  let lowY = Infinity;
  for (const sm of S) if (sm.p.y < lowY) lowY = sm.p.y;
  plate.position.set(0, lowY - 6, -140);
  const PLATE_Y = lowY - 6;
  scene.add(plate);

  // ---------- start / finish line ----------
  // start line as a ribbon that follows the road surface (a flat plane cut
  // through the banking and half of it sank under the tarmac)
  {
    const pos = [], uv = [], idx = [];
    const steps = 3;
    for (let k = 0; k <= steps; k++) {
      const sm = S[k % N];
      const rv = new THREE.Vector3().copy(sm.r).applyAxisAngle(sm.t, sm.bank);
      const l = new THREE.Vector3().copy(sm.p).addScaledVector(rv, -HW);
      const r2 = new THREE.Vector3().copy(sm.p).addScaledVector(rv, HW);
      pos.push(l.x, l.y + 0.05, l.z, r2.x, r2.y + 0.05, r2.z);
      uv.push(0, k / steps, 1, k / steps);
      if (k < steps) {
        const a = k * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g2.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g2.setIndex(idx);
    g2.computeVertexNormals();
    const sfMat = new THREE.MeshStandardMaterial({
      map: checkerTexture(), roughness: 0.7,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    });
    const sf = new THREE.Mesh(g2, sfMat);
    scene.add(sf);
  }

  // ---------- continuous red / white barrier along both road edges ----------
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const barrierTex = (() => {
    const W2 = 256, H2 = 64;
    const c = document.createElement('canvas');
    c.width = W2; c.height = H2;
    const g = c.getContext('2d');
    g.fillStyle = '#e9eef8';
    g.fillRect(0, 0, W2, H2);
    g.fillStyle = '#d0243a';
    g.fillRect(0, 0, W2 / 2, H2);
    // grime + panel seams
    g.fillStyle = 'rgba(8,10,20,0.30)';
    g.fillRect(0, H2 - 10, W2, 10);
    g.fillStyle = 'rgba(8,10,20,0.55)';
    g.fillRect(0, 0, 3, H2);
    g.fillRect(W2 / 2, 0, 3, H2);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const BAR_H = 0.95;
  const barrierMat = new THREE.MeshStandardMaterial({
    map: barrierTex,
    emissive: 0xffffff,
    emissiveMap: barrierTex,
    emissiveIntensity: 0.05,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  // a thin steel rail, not a neon tube: the old emissive value bloomed into a
  // glowing cyan line that washed out the red/white barrier stripes
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xdfe6f2, emissive: 0x9fc4e0, emissiveIntensity: 0.10, roughness: 0.55, metalness: 0.35,
  });
  for (const sign of [-1, 1]) {
    const bPos = [];
    const bUv = [];
    const bIdx = [];
    const rPos = [];
    const rIdx = [];
    for (let i = 0; i <= N; i++) {
      const s = S[i];
      const p = new THREE.Vector3().copy(s.p).addScaledVector(s.r, sign * (HW + 1.55));
      p.y += 0.02;
      const u = s.dist / 4.2;
      bPos.push(p.x, p.y, p.z, p.x, p.y + BAR_H, p.z);
      bUv.push(u, 0, u, 1);
      // thin lit rail on top
      rPos.push(p.x, p.y + BAR_H, p.z, p.x, p.y + BAR_H + 0.11, p.z);
      if (i < N) {
        const a = i * 2;
        bIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        rIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute(bUv, 2));
    bg.setIndex(bIdx);
    bg.computeVertexNormals();
    scene.add(new THREE.Mesh(bg, barrierMat));

    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    rg.setIndex(rIdx);
    rg.computeVertexNormals();
    scene.add(new THREE.Mesh(rg, railMat));
  }

  // ---------- boulders along the roadside (instanced) ----------
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x22242f, roughness: 0.95, metalness: 0.05, flatShading: true });
  const rockCount = 90;
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  const rr = mulberry(2024);
  for (let i = 0; i < rockCount; i++) {
    const s = S[Math.floor(rr() * N)];
    const side = rr() > 0.5 ? 1 : -1;
    const off = HW + 12 + rr() * 46;
    const p = new THREE.Vector3().copy(s.p).addScaledVector(s.r, side * off);
    const scl = 0.8 + rr() * 2.6;
    // sit the boulder on the ground: follow the apron falloff and sink only a
    // little, instead of dropping them metres into the dirt
    p.y -= clamp((off - HW) / 160, 0, 1) * 3.0 + scl * 0.28;
    q.setFromAxisAngle(new THREE.Vector3(0.3, 1, 0.2).normalize(), rr() * Math.PI * 2);
    m4.compose(p, q, new THREE.Vector3(scl, scl * (0.5 + rr() * 0.7), scl * (0.7 + rr() * 0.6)));
    rocks.setMatrixAt(i, m4);
  }
  rocks.instanceMatrix.needsUpdate = true;
  scene.add(rocks);
  // a flat dark disc under every boulder: without it they float on the dirt
  {
    const shGeo = new THREE.CircleGeometry(1, 12);
    const shMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false });
    const rockSh = new THREE.InstancedMesh(shGeo, shMat, rockCount);
    const flatQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    const rm = new THREE.Matrix4();
    for (let i = 0; i < rockCount; i++) {
      rocks.getMatrixAt(i, rm);
      const rp = new THREE.Vector3().setFromMatrixPosition(rm);
      const rs = new THREE.Vector3().setFromMatrixScale(rm);
      rp.y -= rs.y * 0.34;
      m4.compose(rp, flatQ, new THREE.Vector3(rs.x * 1.15, rs.z * 1.15, 1));
      rockSh.setMatrixAt(i, m4);
    }
    rockSh.instanceMatrix.needsUpdate = true;
    scene.add(rockSh);
  }

  // a second, wider scatter out on the plain: without it the ground around the
  // circuit reads as an empty flat plane
  const farRocks = new THREE.InstancedMesh(rockGeo, rockMat, 260);
  const fr = mulberry(9091);
  for (let i = 0; i < 260; i++) {
    const a = fr() * Math.PI * 2;
    const rad = 170 + fr() * 520;
    const px = Math.cos(a) * rad;
    const pz = -140 + Math.sin(a) * rad;
    const scl = 1.2 + fr() * 4.5;
    const p = new THREE.Vector3(px, -3.2 + scl * 0.18, pz);
    q.setFromAxisAngle(new THREE.Vector3(0.25, 1, 0.15).normalize(), fr() * Math.PI * 2);
    m4.compose(p, q, new THREE.Vector3(scl, scl * (0.45 + fr() * 0.5), scl * (0.7 + fr() * 0.5)));
    farRocks.setMatrixAt(i, m4);
  }
  farRocks.instanceMatrix.needsUpdate = true;
  scene.add(farRocks);

  // ---------- ground detail: dry tufts and stones along the apron ----------
  // Flat ground either side of the road read as an unfinished void; a few hundred
  // instanced tufts give the eye something to land on near the car.
  {
    const tuftGeo = new THREE.ConeGeometry(0.15, 0.42, 4);
    tuftGeo.translate(0, 0.21, 0);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x4e5238, roughness: 1, metalness: 0 });
    const tuftCount = 2600;
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);
    const rt = mulberry(3311);
    const tq = new THREE.Quaternion();
    const tCol2 = new THREE.Color();
    for (let i = 0; i < tuftCount; i++) {
      const s = S[Math.floor(rt() * N)];
      const side = rt() > 0.5 ? 1 : -1;
      const off = HW + 2.5 + rt() * 88;
      const p = new THREE.Vector3().copy(s.p).addScaledVector(s.r, side * off);
      p.y -= clamp((off - HW) / 60, 0, 1) * 2.9;
      const sc = 0.5 + rt() * 1.1;
      tCol2.setHSL(0.18 + rt() * 0.08, 0.22 + rt() * 0.18, 0.20 + rt() * 0.14);
      tq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rt() * Math.PI * 2);
      m4.compose(p, tq, new THREE.Vector3(sc, sc * (0.7 + rt() * 0.9), sc));
      tufts.setMatrixAt(i, m4);
      tufts.setColorAt(i, tCol2);
    }
    tufts.instanceMatrix.needsUpdate = true;
    if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
    scene.add(tufts);
  }

  // ---------- palm trees (instanced, merged trunk + fronds) ----------
  const palmGeo = (() => {
    const parts2 = [];
    const trunk = new THREE.CylinderGeometry(0.16, 0.26, 5.2, 6, 1);
    trunk.translate(0, 2.6, 0);
    const tc = new THREE.Color(0x2e2a33);
    const pc = new THREE.Color(0x1d3a2e);
    const paintG = (g, c) => {
      const gg = g.index ? g.toNonIndexed() : g;
      const n = gg.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i*3]=c.r; arr[i*3+1]=c.g; arr[i*3+2]=c.b; }
      gg.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      gg.deleteAttribute('uv');
      return gg;
    };
    parts2.push(paintG(trunk, tc));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const frond = new THREE.BoxGeometry(0.5, 0.12, 2.9);
      frond.translate(0, 0, 1.25);
      frond.rotateX(-0.42);
      frond.rotateY(a);
      frond.translate(0, 5.2, 0);
      parts2.push(paintG(frond, pc));
    }
    return mergeGeometries(parts2, false);
  })();
  const palmMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02 });
  const palmCount = 90;
  const palms = new THREE.InstancedMesh(palmGeo, palmMat, palmCount);
  const rp = mulberry(991);
  for (let i = 0; i < palmCount; i++) {
    const s = S[Math.floor(rp() * N)];
    const side = rp() > 0.5 ? 1 : -1;
    const off = HW + 7 + rp() * 26;
    const p = new THREE.Vector3().copy(s.p).addScaledVector(s.r, side * off);
    p.y -= clamp((off - HW) / 90, 0, 1) * 6;
    const sc2 = 0.8 + rp() * 0.7;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rp() * Math.PI * 2);
    m4.compose(p, q, new THREE.Vector3(sc2, sc2 * (0.85 + rp() * 0.5), sc2));
    palms.setMatrixAt(i, m4);
  }
  palms.instanceMatrix.needsUpdate = true;
  scene.add(palms);

  // ---------- grandstands: concrete steps, crowd, roof (3 blocks) ----------
  const standSpots = [0.16, 0.46, 0.72];
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa89a84, roughness: 0.92, metalness: 0.02 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x23212a, roughness: 0.7, metalness: 0.25 });
  const crowdGeo = new THREE.BoxGeometry(0.44, 0.66, 0.44);
  const crowdMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 });
  const ROOF_H = 9.2;

  for (const frac of standSpots) {
    const idx = Math.floor(frac * N);
    const s = S[idx];
    const base = new THREE.Vector3().copy(s.p).addScaledVector(s.r, HW + 17);
    const yaw = Math.atan2(-s.t.z, s.t.x);
    const LEN = 34;

    // stepped concrete
    const steps = [];
    const ROWS = 6;
    for (let i = 0; i < ROWS; i++) {
      const g = new THREE.BoxGeometry(LEN, 1.05, 1.9);
      g.translate(0, 0.52 + i * 1.05, i * 1.85);
      steps.push(g);
    }
    const stand = new THREE.Mesh(mergeGeometries(steps, false), concrete);
    stand.position.copy(base);
    stand.rotation.y = yaw;
    stand.receiveShadow = false;
    scene.add(stand);

    // back wall + roof
    const roofParts = [];
    const backWall = new THREE.BoxGeometry(LEN, ROOF_H, 0.5);
    backWall.translate(0, ROOF_H / 2, (ROWS - 1) * 1.85 + 1.2);
    roofParts.push(backWall);
    const roofSlab = new THREE.BoxGeometry(LEN + 2, 0.3, 11.5);
    roofSlab.translate(0, ROOF_H, 4.6);
    roofParts.push(roofSlab);
    for (const x of [-LEN / 2 + 1.2, 0, LEN / 2 - 1.2]) {
      const col = new THREE.BoxGeometry(0.42, ROOF_H, 0.42);
      col.translate(x, ROOF_H / 2, -1.9);
      roofParts.push(col);
    }
    const roofM = new THREE.Mesh(mergeGeometries(roofParts, false), roofMat);
    roofM.position.copy(base);
    roofM.rotation.y = yaw;
    scene.add(roofM);

    // gold trim along the roof edge
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(LEN + 2, 0.16, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x2a2210, emissive: 0xc9a227, emissiveIntensity: 0.5, metalness: 0.85, roughness: 0.35 })
    );
    trim.position.copy(base);
    trim.position.y += ROOF_H + 0.2;
    trim.rotation.y = yaw;
    const fwd = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    trim.position.addScaledVector(fwd, -1.2);
    scene.add(trim);

    // crowd on the steps
    const rows = ROWS, perRow = 26;
    const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, rows * perRow);
    const rc = mulberry(idx + 31);
    const col = new THREE.Color();
    const off = new THREE.Vector3();
    const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    let ci = 0;
    for (let ri = 0; ri < rows; ri++) {
      for (let j = 0; j < perRow; j++) {
        off.set(-LEN / 2 + 1.1 + j * 1.24, 1.05 + ri * 1.05 + 0.33, ri * 1.85 - 0.25);
        off.applyQuaternion(qy);
        m4.compose(
          new THREE.Vector3(base.x + off.x, base.y + off.y, base.z + off.z),
          qy,
          new THREE.Vector3(1, 0.85 + rc() * 0.4, 1)
        );
        crowd.setMatrixAt(ci, m4);
        const hue = rc();
        col.setHSL(hue < 0.55 ? 0.02 + hue * 0.12 : 0.55 + (hue - 0.55) * 0.5, 0.55 + rc() * 0.35, 0.42 + rc() * 0.35);
        crowd.setColorAt(ci, col);
        ci++;
      }
    }
    crowd.instanceMatrix.needsUpdate = true;
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    scene.add(crowd);
  }

  // ---------- street light poles ----------
  const poleParts = [];
  // the pole runs 2 m below the road surface: beside the track the apron drops
  // away, so a pole that started at road level hung in the air
  const pole = new THREE.CylinderGeometry(0.12, 0.16, 10.6, 6, 1);
  pole.translate(0, 3.2, 0);
  poleParts.push(pole);
  const arm = new THREE.BoxGeometry(1.9, 0.14, 0.14);
  arm.translate(0.95, 8.4, 0);
  poleParts.push(arm);
  const poleGeo = mergeGeometries(poleParts, false);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x1a1e2a, roughness: 0.7, metalness: 0.5 });
  const lampGeo = new THREE.BoxGeometry(0.9, 0.22, 0.4);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xdfeeff, emissive: 0xbfe4ff, emissiveIntensity: 0.85, roughness: 0.5 });
  const poleStep = 26;
  const poleCount = Math.floor(N / poleStep) * 2;
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, poleCount);
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, poleCount);
  let pi = 0;
  for (let i = 0; i < N; i += poleStep) {
    const s = S[i];
    for (const sign of [-1, 1]) {
      const p = new THREE.Vector3().copy(s.p).addScaledVector(s.r, sign * (HW + 3.4));
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(s.t.x, s.t.z) + (sign > 0 ? Math.PI : 0));
      m4.compose(p, q, new THREE.Vector3(1, 1, 1));
      poles.setMatrixAt(pi, m4);
      const lp = new THREE.Vector3().copy(p).addScaledVector(s.r, sign * -0.9);
      lp.y += 8.3;
      m4.compose(lp, q, new THREE.Vector3(1, 1, 1));
      lamps.setMatrixAt(pi, m4);
      pi++;
    }
  }
  poles.instanceMatrix.needsUpdate = true;
  lamps.instanceMatrix.needsUpdate = true;
  scene.add(poles);
  scene.add(lamps);

  // ---------- city blocks: lit towers near and far ----------
  const bGeo = new THREE.BoxGeometry(1, 1, 1);
  bGeo.translate(0, 0.5, 0);
  const NEAR = 70;
  const FAR = 120;
  const bCount = NEAR + FAR;
  // One facade for every tower made the district read as the same box repeated:
  // identical cell size, spacing, lit probability and temperature. Six variants,
  // distributed across the buildings, break that up for six draw calls.
  const FACADE_VARIANTS = 6;
  const facadeTexture = (v) => {
    const rv = mulberry(900 + v * 137);
    const W2 = 128, H2 = 256;
    const c = document.createElement('canvas');
    c.width = W2; c.height = H2;
    const g = c.getContext('2d');
    g.fillStyle = ['#151b29', '#1a2133', '#171d2c', '#1b2231', '#161c2a', '#191f2e'][v];
    g.fillRect(0, 0, W2, H2);
    const cols = [4, 6, 5, 8, 7, 9][v];
    const rows = [9, 14, 11, 18, 16, 20][v];
    const litP = [0.20, 0.62, 0.38, 0.14, 0.48, 0.70][v];
    const warmBias = [0.92, 0.30, 0.66, 0.80, 0.42, 0.55][v];
    const cw = W2 / cols, ch = H2 / rows;
    for (let y = 0; y < rows; y++) {
      if (rv() > litP + 0.35) continue;            // a whole dark floor
      for (let x = 0; x < cols; x++) {
        if (rv() > litP + 0.25) continue;          // a dark room
        const warm = rv() < warmBias;
        const t2 = rv();
        g.fillStyle = warm
          ? (t2 < 0.6 ? '#ffd9a0' : t2 < 0.9 ? '#ffe3b0' : '#ffc07a')
          : (t2 < 0.6 ? '#cfe4ff' : t2 < 0.9 ? '#e8f2ff' : '#a9c8ec');
        g.fillRect(x * cw + cw * 0.14, y * ch + ch * 0.24, cw * 0.72, ch * 0.44);
      }
    }
    // a darker ledge every few floors: what stops a facade reading as graph paper
    g.fillStyle = 'rgba(9,12,20,0.85)';
    const band = v % 2 === 0 ? 5 : 4;
    for (let y = 0; y < rows; y += band) g.fillRect(0, y * ch, W2, Math.max(2, ch * 0.14));
    // plant every tower on the street instead of leaving it sitting on it
    const grad = g.createLinearGradient(0, H2, 0, H2 * 0.72);
    grad.addColorStop(0, 'rgba(4,6,12,0.92)');
    grad.addColorStop(1, 'rgba(4,6,12,0)');
    g.fillStyle = grad;
    g.fillRect(0, H2 * 0.72, W2, H2 * 0.28);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const bMeshes = [];
  const bUsed = [];
  for (let v = 0; v < FACADE_VARIANTS; v++) {
    const tex = facadeTexture(v);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2a3348,
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 1.45,
      roughness: 0.7,
      metalness: 0.3,
    });
    const mesh = new THREE.InstancedMesh(bGeo, mat, bCount);
    mesh.count = 0;
    mesh.frustumCulled = false;
    bMeshes.push(mesh);
    bUsed.push(0);
    scene.add(mesh);
  }
  const bInfo = new Array(bCount);
  const beacons = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xff3355, emissive: 0xff2244, emissiveIntensity: 2.6, roughness: 0.5 }),
    bCount
  );
  // every tower stands on a slightly wider concrete plinth: without a base the
  // dark facades read as boxes floating over the plain
  const plinths = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    new THREE.MeshStandardMaterial({ color: 0x161a22, roughness: 0.95, metalness: 0.05 }),
    bCount
  );
  const rb = mulberry(5150);
  const bTint = new THREE.Color();
  // distance from a point to the nearest point on the circuit (coarse: every 5th sample)
  const trackSamples = [];
  for (let i = 0; i < N; i += 5) trackSamples.push(S[i].p);
  const distToTrack = (x, z) => {
    let best = 1e9;
    for (const tp of trackSamples) {
      const dx = x - tp.x, dz = z - tp.z;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  for (let i = 0; i < bCount; i++) {
    const near = i < NEAR;
    let px = 0, pz = 0, guard = 0;
    do {
      const a = rb() * Math.PI * 2;
      const rad = near ? 210 + rb() * 260 : 460 + rb() * 800;
      px = Math.cos(a) * rad;
      pz = -140 + Math.sin(a) * rad;
      guard++;
    } while (distToTrack(px, pz) < (near ? 105 : 95) && guard < 40);
    const p = new THREE.Vector3(px, PLATE_Y, pz);
    const h = near ? 30 + rb() * 70 : 26 + rb() * 130;
    const w = near ? 16 + rb() * 22 : 12 + rb() * 26;
    const d = w * (0.55 + rb() * 0.9);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rb() * Math.PI);
    m4.compose(p, q, new THREE.Vector3(w, h, d));
    const v = i % FACADE_VARIANTS;
    const mesh = bMeshes[v];
    const k = bUsed[v]++;
    mesh.setMatrixAt(k, m4);
    bInfo[i] = { p: p.clone(), h, w, d };
    m4.compose(p, q, new THREE.Vector3(w * 1.14, 5.2, d * 1.14));
    plinths.setMatrixAt(i, m4);
    bTint.setHSL(0.55 + rb() * 0.18, 0.25 + rb() * 0.3, 0.5 + rb() * 0.22);
    mesh.setColorAt(k, bTint);
    // rooftop beacon
    const bp = new THREE.Vector3(p.x, p.y + h + 0.6, p.z);
    m4.compose(bp, q, new THREE.Vector3(1.8, 1.8, 1.8));
    beacons.setMatrixAt(i, m4);
  }
  for (let v = 0; v < FACADE_VARIANTS; v++) {
    const mesh = bMeshes[v];
    mesh.count = bUsed[v];
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  beacons.instanceMatrix.needsUpdate = true;
  plinths.instanceMatrix.needsUpdate = true;
  scene.add(plinths);

  // Contact shadows under the towers. The sun's shadow map only covers 92 m
  // around the car, so nothing out here ever receives a real shadow and every
  // tower read as pasted onto the ground. A soft dark disc plus a wider
  // pavement ring gives each one a base the eye can attach to.
  {
    const sc2 = document.createElement('canvas');
    sc2.width = sc2.height = 128;
    const g2 = sc2.getContext('2d');
    const grd = g2.createRadialGradient(64, 64, 6, 64, 64, 62);
    grd.addColorStop(0, 'rgba(0,0,0,0.72)');
    grd.addColorStop(0.55, 'rgba(0,0,0,0.34)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g2.fillStyle = grd;
    g2.fillRect(0, 0, 128, 128);
    const shTex = new THREE.CanvasTexture(sc2);
    const discGeo = new THREE.PlaneGeometry(1, 1);
    const shadows = new THREE.InstancedMesh(
      discGeo,
      new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: 0.85 }),
      bCount
    );
    const pads = new THREE.InstancedMesh(
      discGeo,
      new THREE.MeshStandardMaterial({ color: 0x2b2b22, roughness: 1, metalness: 0 }),
      bCount
    );
    const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    for (let i = 0; i < bCount; i++) {
      const b = bInfo[i];
      const pos = b.p.clone();
      const sca = { x: b.w, z: b.d };
      pos.y = PLATE_Y + 0.05;
      m4.compose(pos, flat, new THREE.Vector3(sca.x * 2.1, sca.z * 2.1, 1));
      shadows.setMatrixAt(i, m4);
      pos.y = PLATE_Y + 0.02;
      m4.compose(pos, flat, new THREE.Vector3(sca.x * 1.45, sca.z * 1.45, 1));
      pads.setMatrixAt(i, m4);
    }
    shadows.instanceMatrix.needsUpdate = true;
    pads.instanceMatrix.needsUpdate = true;
    scene.add(pads);
    scene.add(shadows);
  }
  scene.add(beacons);

  // ---------- distant mountain ridge (instanced) ----------
  const ridgeGeo = new THREE.ConeGeometry(1, 1, 5);
  ridgeGeo.translate(0, 0.5, 0);
  // vertical gradient: the foot of each ridge takes the fog/haze tone so it melts
  // into the horizon, the peak stays dark. A flat silhouette read as a paper cut-out.
  {
    const pos = ridgeGeo.attributes.position;
    const cols = [];
    const foot = new THREE.Color(0x4a4534);
    const peak = new THREE.Color(0x1d1a24);
    const tmpC = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = clamp(pos.getY(i), 0, 1);
      tmpC.copy(foot).lerp(peak, Math.pow(t, 0.75));
      cols.push(tmpC.r, tmpC.g, tmpC.b);
    }
    ridgeGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  }
  const ridgeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1, metalness: 0, flatShading: true });
  const ridgeCount = 64;
  const ridge = new THREE.InstancedMesh(ridgeGeo, ridgeMat, ridgeCount);
  const r2 = mulberry(77);
  // The ridge ring used to sit at a fixed 820 m from the world origin, but the
  // circuit is far wider than that, so single cones landed right beside the road
  // and read as a purple wall across the view. Anchor the ring to the track's own
  // extent and keep every cone's near edge well outside it.
  let trackReach = 0;
  for (const sm of S) {
    const d = Math.hypot(sm.p.x, sm.p.z + 140);
    if (d > trackReach) trackReach = d;
  }
  const ridgeTint = new THREE.Color();
  for (let i = 0; i < ridgeCount; i++) {
    // three staggered rings: nearer ridges taller and warmer, far ones lower and
    // hazier, so the skyline has depth instead of one cut-out edge
    const band = i % 3;
    const a = (i / ridgeCount) * Math.PI * 2 + r2() * 0.12;
    const h = (band === 0 ? 110 : band === 1 ? 85 : 60) + r2() * 90;
    const w = (band === 0 ? 380 : band === 1 ? 300 : 240) + r2() * 420;
    const rad = trackReach + w * 0.9 + 260 + band * 380 + r2() * 320;
    const p = new THREE.Vector3(Math.cos(a) * rad, -34 - band * 6, -140 + Math.sin(a) * rad);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r2() * Math.PI);
    m4.compose(p, q, new THREE.Vector3(w, h, w));
    ridge.setMatrixAt(i, m4);
    const v = 0.72 + r2() * 0.5 - band * 0.08;
    ridgeTint.setRGB(v, v * 0.96, v * 1.02);
    ridge.setColorAt(i, ridgeTint);
  }
  ridge.instanceMatrix.needsUpdate = true;
  if (ridge.instanceColor) ridge.instanceColor.needsUpdate = true;
  scene.add(ridge);

  // ---------- START / FINISH banner over the line ----------
  const bannerTex = (() => {
    const W2 = 512, H2 = 128;
    const c = document.createElement('canvas');
    c.width = W2; c.height = H2;
    const g = c.getContext('2d');
    g.fillStyle = '#0a0e1c';
    g.fillRect(0, 0, W2, H2);
    // checker strip
    const cell = 16;
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < W2 / cell; x++) {
        g.fillStyle = (x + y) % 2 ? '#f2f5ff' : '#0a0e1c';
        g.fillRect(x * cell, y * cell, cell, cell);
        g.fillRect(x * cell, H2 - (y + 1) * cell, cell, cell);
      }
    }
    g.fillStyle = '#eaf4ff';
    g.font = 'bold 52px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('START  /  FINISH', W2 / 2, H2 / 2 + 2);
    g.strokeStyle = '#59d8ff';
    g.lineWidth = 6;
    g.strokeRect(3, 3, W2 - 6, H2 - 6);
    return new THREE.CanvasTexture(c);
  })();
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex, emissive: 0xffffff, emissiveMap: bannerTex, emissiveIntensity: 0.55,
    side: THREE.DoubleSide, roughness: 0.6, metalness: 0.1,
  });
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2.1, 1.45), bannerMat);
  // hang the gantry just before the line, so it is behind the car on the grid
  // and you drive under it as you complete a lap
  const sB = S[(N - 8) % N];
  banner.position.copy(sB.p);
  banner.position.y += 6.4;
  banner.rotation.y = Math.atan2(sB.t.x, sB.t.z) + Math.PI;
  scene.add(banner);

  return { samples: S, N, totalLength, halfWidth: HW, curve };
}

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export { clamp };
