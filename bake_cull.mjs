import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import fs from 'node:fs';

const txt = fs.readFileSync('src/car_glb.js', 'utf8');
const q0 = txt.indexOf("'", txt.indexOf('CAR_GLB'));
const q1 = txt.indexOf("'", q0 + 1);
const b64 = txt.slice(q0 + 1, q1);
const buf = Buffer.from(b64, 'base64');

function stripGlb(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const jlen = dv.getUint32(12, true);
  const j = JSON.parse(b.slice(20, 20 + jlen).toString('utf8'));
  delete j.images; delete j.textures; delete j.samplers; delete j.materials;
  for (const m of j.meshes) for (const p of m.primitives) delete p.material;
  let js = Buffer.from(JSON.stringify(j), 'utf8');
  while (js.length % 4) js = Buffer.concat([js, Buffer.from(' ')]);
  const rest = b.slice(20 + jlen);
  const out = Buffer.alloc(12 + 8 + js.length + rest.length);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(js.length, 12); out.writeUInt32LE(0x4e4f534a, 16);
  js.copy(out, 20); rest.copy(out, 20 + js.length);
  return out;
}
const buf2 = stripGlb(buf);
const ab = buf2.buffer.slice(buf2.byteOffset, buf2.byteOffset + buf2.byteLength);

const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
const model = gltf.scene;
const box = new THREE.Box3().setFromObject(model);
const size = new THREE.Vector3(); box.getSize(size);
const s = 2.06 / size.x;
model.scale.setScalar(s); model.rotation.y = Math.PI; model.position.y = -box.min.y * s;
model.updateMatrixWorld(true);

let mesh = null; model.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
const geo = mesh.geometry, posA = geo.attributes.position, idx = geo.index;
const M = mesh.matrixWorld.clone();
const nTri = idx.count / 3;
const tri = new Float32Array(nTri * 9);
const v = new THREE.Vector3();
for (let t = 0; t < nTri; t++) {
  for (let k = 0; k < 3; k++) {
    v.fromBufferAttribute(posA, idx.getX(t * 3 + k)).applyMatrix4(M);
    tri[t * 9 + k * 3] = v.x; tri[t * 9 + k * 3 + 1] = v.y; tri[t * 9 + k * 3 + 2] = v.z;
  }
}
const cb = { minx: 1e9, miny: 1e9, minz: 1e9, maxx: -1e9, maxy: -1e9, maxz: -1e9 };
for (let i = 0; i < nTri * 3; i++) {
  const x = tri[i * 3], y = tri[i * 3 + 1], z = tri[i * 3 + 2];
  cb.minx = Math.min(cb.minx, x); cb.maxx = Math.max(cb.maxx, x);
  cb.miny = Math.min(cb.miny, y); cb.maxy = Math.max(cb.maxy, y);
  cb.minz = Math.min(cb.minz, z); cb.maxz = Math.max(cb.maxz, z);
}
const bw = cb.maxx - cb.minx, bl = cb.maxz - cb.minz, bh = cb.maxy - cb.miny;
console.log('car bbox', [cb.minx, cb.miny, cb.minz].map((n) => +n.toFixed(3)), [cb.maxx, cb.maxy, cb.maxz].map((n) => +n.toFixed(3)));

const wheelR = bh * 0.292, wheelW = bw * 0.126;
const occl = [];
const spots = [[-1, bl * 0.319], [1, bl * 0.319], [-1, -bl * 0.263], [1, -bl * 0.263]];
const tyreGeo = new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 24);
const rimGeo = new THREE.CylinderGeometry(wheelR * 0.58, wheelR * 0.58, wheelW * 1.03, 16);
for (const [sx, sz] of spots) {
  for (const g of [tyreGeo, rimGeo]) {
    const m4 = new THREE.Matrix4().makeTranslation(sx * bw * 0.30, wheelR, sz)
      .multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2));
    const p = g.attributes.position, ix = g.index;
    const pv = new THREE.Vector3();
    const n = ix ? ix.count / 3 : p.count / 3;
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) {
        const vi = ix ? ix.getX(t * 3 + k) : t * 3 + k;
        pv.fromBufferAttribute(p, vi).applyMatrix4(m4);
        occl.push(pv.x, pv.y, pv.z);
      }
    }
  }
}
const occlArr = new Float32Array(occl);

// chase poses: camera yaw can trail the car heading, so sweep it
const poses = [];
for (const [dist, h, fov] of [[7.5, 4.95, 70], [8.6, 5.35, 76], [9.6, 5.75, 84]]) {
  for (const yaw of [-24, -12, 0, 12, 24]) {
    for (const aspect of [1.6, 2.4]) {
      poses.push({ cam: [0.95, h, -dist], look: [0, 1.25, 9], fov, aspect, yaw });
    }
  }
}
for (const [dist, h] of [[6.2, 2.35], [6.6, 2.55]]) {
  for (const yaw of [-15, 0, 15]) {
    for (const aspect of [1.6, 2.4]) poses.push({ cam: [0, h, -dist], look: [0, 0.55, 0], fov: 68, aspect, yaw });
  }
}

const W = 1400;
function rasterize(pose, tris) {
  const H = Math.round(W / pose.aspect);
  const cam = new THREE.PerspectiveCamera(pose.fov, pose.aspect, 0.25, 1500);
  const ry = (pose.yaw || 0) * Math.PI / 180;
  const cs = Math.cos(ry), sn = Math.sin(ry);
  const rot = (x, z) => [x * cs + z * sn, -x * sn + z * cs];
  const c0 = rot(pose.cam[0], pose.cam[2]);
  const l0 = rot(pose.look[0], pose.look[2]);
  cam.position.set(c0[0], pose.cam[1], c0[1]);
  cam.lookAt(new THREE.Vector3(l0[0], pose.look[1], l0[1]));
  cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const e = vp.elements;
  const zb = new Float32Array(W * H).fill(Infinity);
  const vis = new Uint8Array(tris.length / 9);
  const sx = new Float32Array(3), sy = new Float32Array(3), sz = new Float32Array(3);
  const n = tris.length / 9;
  for (let t = 0; t < n; t++) {
    let ok = true;
    for (let k = 0; k < 3; k++) {
      const X = tris[t * 9 + k * 3], Y = tris[t * 9 + k * 3 + 1], Z = tris[t * 9 + k * 3 + 2];
      const cx = e[0] * X + e[4] * Y + e[8] * Z + e[12];
      const cy = e[1] * X + e[5] * Y + e[9] * Z + e[13];
      const cw = e[3] * X + e[7] * Y + e[11] * Z + e[15];
      if (cw <= 0.1) { ok = false; break; }
      sx[k] = (cx / cw * 0.5 + 0.5) * W;
      sy[k] = (1 - (cy / cw * 0.5 + 0.5)) * H;
      sz[k] = cw;
    }
    if (!ok) continue;
    const minx = Math.max(0, Math.floor(Math.min(sx[0], sx[1], sx[2])));
    const maxx = Math.min(W - 1, Math.ceil(Math.max(sx[0], sx[1], sx[2])));
    const miny = Math.max(0, Math.floor(Math.min(sy[0], sy[1], sy[2])));
    const maxy = Math.min(H - 1, Math.ceil(Math.max(sy[0], sy[1], sy[2])));
    if (minx > maxx || miny > maxy) continue;
    const d = (sy[1] - sy[2]) * (sx[0] - sx[2]) + (sx[2] - sx[1]) * (sy[0] - sy[2]);
    if (Math.abs(d) < 1e-9) continue;
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const a = ((sy[1] - sy[2]) * (x - sx[2]) + (sx[2] - sx[1]) * (y - sy[2])) / d;
        const b = ((sy[2] - sy[0]) * (x - sx[2]) + (sx[0] - sx[2]) * (y - sy[2])) / d;
        const c = 1 - a - b;
        if (a < 0 || b < 0 || c < 0) continue;
        const z = a * sz[0] + b * sz[1] + c * sz[2];
        const o = y * W + x;
        if (z < zb[o] - 0.015) { zb[o] = z; vis[t] = 1; }
      }
    }
  }
  return vis;
}

const visible = new Uint8Array(nTri);
const both = new Float32Array(tri.length + occlArr.length);
both.set(tri); both.set(occlArr, tri.length);
for (const pose of poses) {
  const vis = rasterize(pose, both);
  let n = 0;
  for (let t = 0; t < nTri; t++) if (vis[t]) { visible[t] = 1; n++; }
  if (n) console.log('pose', JSON.stringify(pose), 'visible', n);
}

// safety ring: keep every triangle that shares a vertex with a visible one,
// so no silhouette triangle can be dropped by a sampling miss
const vmap = new Map();
for (let t = 0; t < nTri; t++) {
  for (let k = 0; k < 3; k++) {
    const vi = idx.getX(t * 3 + k);
    let a = vmap.get(vi);
    if (!a) { a = []; vmap.set(vi, a); }
    a.push(t);
  }
}
const keep = Uint8Array.from(visible);
for (let t = 0; t < nTri; t++) {
  if (!visible[t]) continue;
  for (let k = 0; k < 3; k++) {
    for (const o of vmap.get(idx.getX(t * 3 + k))) keep[o] = 1;
  }
}
let nKeep = 0; for (let t = 0; t < nTri; t++) if (keep[t]) nKeep++;
console.log('after ring: keep', nKeep, 'of', nTri, '=> culled', ((100 * (nTri - nKeep)) / nTri).toFixed(1) + '%');
fs.writeFileSync('/tmp/work/mask.bin', Buffer.from(keep));
fs.writeFileSync('/tmp/work/mask_raw.bin', Buffer.from(visible));
