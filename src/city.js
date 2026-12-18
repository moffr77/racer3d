import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Night-city set dressing: ferris wheel, suspension bridge, neon signs and the
// glowing chevrons along the track edge.

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------- chevrons
function chevronTexture() {
  const W = 128, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.strokeStyle = '#7ff0ff';
  g.lineWidth = 17;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.shadowColor = '#38d8ff';
  g.shadowBlur = 16;
  for (const off of [-26, 26]) {
    g.beginPath();
    g.moveTo(W * 0.30 + off, H * 0.16);
    g.lineTo(W * 0.62 + off, H * 0.5);
    g.lineTo(W * 0.30 + off, H * 0.84);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- neon signs
const SIGN_WORDS = ['RACE', 'LEGENDS', 'TURBO', 'NITRO', 'CITY', 'NIGHT', 'DRIVE', 'MAX'];

function signTexture(word, hue) {
  const W = 128, H = 384;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(6,8,18,0.92)';
  g.fillRect(0, 0, W, H);
  const col = hue === 0 ? '#ff4d8d' : hue === 1 ? '#7ff0ff' : '#ffd166';
  g.strokeStyle = col;
  g.lineWidth = 5;
  g.shadowColor = col;
  g.shadowBlur = 18;
  g.strokeRect(6, 6, W - 12, H - 12);
  g.fillStyle = col;
  g.font = 'bold 74px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const letters = word.split('');
  const step = (H - 40) / letters.length;
  letters.forEach((ch, i) => {
    g.fillText(ch, W / 2, 20 + step * (i + 0.5));
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- build
export function buildCity(scene, S, N, HW) {
  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const rnd = mulberry(4242);

  // ---- glowing chevrons on the outside of the corners ----
  const chevMat = new THREE.MeshBasicMaterial({
    map: chevronTexture(),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
  });
  const chevGeo = new THREE.PlaneGeometry(3.0, 1.8);
  const spots = [];
  for (let i = 0; i < N; i += 7) {
    const s = S[i];
    if (Math.abs(s.turn) < 0.012) continue;
    // outside of the turn: right vector points right of travel, so for a left
    // turn (positive y) the outside is the right side.
    const side = s.turn > 0 ? 1 : -1;
    spots.push({ i, side });
  }
  const chev = new THREE.InstancedMesh(chevGeo, chevMat, Math.max(1, spots.length));
  let ci = 0;
  for (const sp of spots) {
    const s = S[sp.i];
    const p = new THREE.Vector3().copy(s.p).addScaledVector(s.r, sp.side * (HW - 0.2));
    p.y += 0.95;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(s.t.x, s.t.z) + Math.PI / 2);
    m4.compose(p, q, new THREE.Vector3(1, 1, 1));
    chev.setMatrixAt(ci++, m4);
  }
  chev.count = ci;
  chev.instanceMatrix.needsUpdate = true;
  chev.frustumCulled = false;
  group.add(chev);

  // ---- neon signs on posts along the track ----
  const poleGeo = new THREE.CylinderGeometry(0.18, 0.26, 11, 6);
  poleGeo.translate(0, 5.5, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x141826, roughness: 0.6, metalness: 0.6 });
  const signCount = 14;
  for (let k = 0; k < signCount; k++) {
    const idx = Math.floor((k / signCount) * N + rnd() * 20) % N;
    const s = S[idx];
    const side = rnd() > 0.5 ? 1 : -1;
    const off = HW + 9 + rnd() * 5;
    const base = new THREE.Vector3().copy(s.p).addScaledVector(s.r, side * off);
    base.y -= 0.4;
    const yaw = Math.atan2(s.t.x, s.t.z);

    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.copy(base);
    group.add(pole);

    const word = SIGN_WORDS[k % SIGN_WORDS.length];
    const tex = signTexture(word, k % 3);
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 10.2), mat);
    board.position.copy(base);
    board.position.y += 12.4;
    board.rotation.y = yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
    group.add(board);
  }

  // ferris wheel removed: its torus rims read as stray rings from the chase camera

  // ---- suspension bridge in the distance ----
  const bridge = new THREE.Group();
  bridge.position.set(-40, -16, -620);
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x10131f, roughness: 0.8, metalness: 0.2 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(900, 4, 26), deckMat);
  deck.position.y = 26;
  bridge.add(deck);
  // deck lights
  const deckLightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffd9a0, emissiveIntensity: 2.0, roughness: 0.4,
  });
  const dlGeo = new THREE.BoxGeometry(2.2, 0.6, 0.6);
  const dlCount = 44;
  const deckLights = new THREE.InstancedMesh(dlGeo, deckLightMat, dlCount);
  for (let i = 0; i < dlCount; i++) {
    const x = -440 + (i / (dlCount - 1)) * 880;
    m4.compose(new THREE.Vector3(x, 29, 12), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    deckLights.setMatrixAt(i, m4);
  }
  deckLights.instanceMatrix.needsUpdate = true;
  bridge.add(deckLights);
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x161a28, roughness: 0.75, metalness: 0.3 });
  // The cables used to glow cyan at 0.55. At 620 m a 0.7 m cable is half a pixel
  // wide, so the emissive turned the whole span into a pale scratch drawn across
  // the city. A real suspension bridge that far away is a dark silhouette with lit
  // deck; the cables now read that way and the deck lights describe the structure.
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0x0e1120, emissive: 0x2b6f85, emissiveIntensity: 0.10, roughness: 0.6,
  });
  // The towers and the 96 catenary segments are static, so they are baked into
  // one geometry per material instead of ~100 separate draw calls.
  const towerParts = [];
  const cableParts = [];
  const bake = (geo, x, y, z, rz) => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz || 0)),
      new THREE.Vector3(1, 1, 1),
    );
    geo.applyMatrix4(m);
    return geo;
  };
  for (const tx of [-210, 210]) {
    for (const tz of [-11, 11]) {
      towerParts.push(bake(new THREE.BoxGeometry(6, 96, 6), tx, 26 + 46, tz));
    }
    towerParts.push(bake(new THREE.BoxGeometry(6, 5, 30), tx, 26 + 78, 0));
    // catenary cables: short segments falling from the tower tops
    for (const tz of [-11, 11]) {
      const segs = 12;
      for (let i = 0; i < segs; i++) {
        const x0 = (i / segs) * 420;
        const x1 = ((i + 1) / segs) * 420;
        const y0 = 26 + 78 - Math.pow(i / segs, 1.7) * 74;
        const y1 = 26 + 78 - Math.pow((i + 1) / segs, 1.7) * 74;
        const len = Math.hypot(x1 - x0, y1 - y0);
        const ang = Math.atan2(y1 - y0, x1 - x0);
        cableParts.push(bake(new THREE.BoxGeometry(len, 1.1, 1.1), tx + (x0 + x1) / 2, (y0 + y1) / 2, tz, ang));
        cableParts.push(bake(new THREE.BoxGeometry(len, 1.1, 1.1), tx - (x0 + x1) / 2, (y0 + y1) / 2, tz, -ang));
      }
    }
  }
  bridge.add(new THREE.Mesh(mergeGeometries(towerParts, false), towerMat));
  bridge.add(new THREE.Mesh(mergeGeometries(cableParts, false), cableMat));
  group.add(bridge);

  // ---- slow rotation for the wheel ----
  return {
    update(dt) {

    },
    group,
  };
}
