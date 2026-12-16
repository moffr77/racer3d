import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLB } from './glbdata.js';
import { CAR_GLB } from './car_glb.js';
import { CAR_PAL } from './car_pal.js';

// Player car: Kenney "race" car (Car Kit 3.1, CC0) with its four wheels pulled
// out into steer/spin rigs. The GLB is embedded as base64 so the page needs no
// extra fetches (works from file:// and from the Android asset folder).

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

const TARGET_WIDTH = 2.06; // metres across the car

function contactShadow(group) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.8)');
  grd.addColorStop(0.6, 'rgba(0,0,0,0.3)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 4.6),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.03;
  group.add(blob);
}

export function buildCar(scene) {
  const group = new THREE.Group();
  scene.add(group);
  contactShadow(group);

  const wheels = [];
  const api = { group, wheels, headMat: { emissiveIntensity: 1 }, tailMat: { emissiveIntensity: 1 }, ready: false };

  const loader = new GLTFLoader();
  loader.parse(
    b64ToBuf(CAR_GLB),
    '',
    (gltf) => {
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const s = TARGET_WIDTH / size.x;
      model.scale.setScalar(s);
      // the model's nose points down -Z, but the car group's +Z is the
      // direction of travel, so the body is turned to face forward
      model.rotation.y = Math.PI;
      // sit the tyres on the road
      model.position.y = -box.min.y * s;

      // This GLB is a single mesh that carries a tiny palette texture: the
      // body, glass, tyres and lights are all colour-coded by UV. Keep the
      // palette map (dropping it turns the whole car one flat colour) and
      // upgrade the material to a clearcoated paint so it reads as metal.
      // The palette is a 64x4 strip of flat swatches. Any filtering blends
      // neighbouring swatches and speckles the paint, so it is sampled exactly.
      // A recoloured copy is used so the badge swatch matches the body.
      const paletteMap = new THREE.TextureLoader().load('data:image/png;base64,' + CAR_PAL, (t) => {
        t.magFilter = THREE.NearestFilter;
        t.minFilter = THREE.NearestFilter;
        t.generateMipmaps = false;
        t.needsUpdate = true;
        paintMat.map = t;
        paintMat.needsUpdate = true;
      });
      const paintMat = new THREE.MeshPhysicalMaterial({
        map: paletteMap, color: 0x8e0a12,
        metalness: 0.45, roughness: 0.36, envMapIntensity: 0.72,
        clearcoat: 0.9, clearcoatRoughness: 0.14,
      });
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = false;
        o.material = paintMat;
        // the manufacturer emblem is a small raised decal in the middle of the
        // nose. It is dropped from the geometry so no trademark is drawn
        // anywhere: badge-coloured triangles plus the light decal swatches that
        // sit inside a small box around the nose badge.
        const geo = o.geometry, idx = geo.index, uvA = geo.attributes.uv;
        const pA = geo.attributes.position;
        if (!idx || !uvA || !pA) return;
        group.updateMatrixWorld(true);
        const toGroup = new THREE.Matrix4().copy(group.matrixWorld).invert().multiply(o.matrixWorld);
        const v = new THREE.Vector3();
        const keep = [];
        for (let i = 0; i < idx.count; i += 3) {
          const a = idx.getX(i), b2 = idx.getX(i + 1), c2 = idx.getX(i + 2);
          const sw = Math.floor(uvA.getX(a) * 16);
          // the nose shield is a small decal: it uses the badge swatch (14) plus
          // the accent swatches (13, 10, 3) on its own vertices, so the whole
          // triangle is dropped when any corner sits in the nose box
          let drop = false;
          for (let k = 0; k < 3 && !drop; k++) {
            const ai = idx.getX(i + k);
            const s2 = Math.floor(uvA.getX(ai) * 16);
            if (s2 === 14) drop = true;
            else if (s2 === 13 || s2 === 10 || s2 === 3) {
              v.set(pA.getX(ai), pA.getY(ai), pA.getZ(ai)).applyMatrix4(toGroup);
              drop = v.z > 1.35 && Math.abs(v.x) < 0.40 && v.y > 0.05 && v.y < 0.60;
            }
          }
          if (drop) continue;
          keep.push(a, b2, c2);
        }
        if (keep.length !== idx.count) geo.setIndex(keep);

        // The fender inserts are painted with the palette's transparent swatch,
        // and this material is opaque, so they drew as two black patches on the
        // hood. Repaint those triangles with the body swatch.
        const bodyU = (12 + 0.5) / 16;
        for (let i = 0; i < idx.count; i += 3) {
          let fix = false;
          for (let k = 0; k < 3; k++) {
            const ai = idx.getX(i + k);
            if (Math.floor(uvA.getX(ai) * 16) !== 15) continue;
            v.set(pA.getX(ai), pA.getY(ai), pA.getZ(ai)).applyMatrix4(toGroup);
            if (v.z > 0.85 && v.z < 2.0 && Math.abs(v.x) > 0.2 && Math.abs(v.x) < 1.05 && v.y > 0.42) fix = true;
          }
          if (!fix) continue;
          for (let k = 0; k < 3; k++) uvA.setX(idx.getX(i + k), bodyU);
        }
        uvA.needsUpdate = true;

        // The model ships small decal plates on the flanks and arches. Their
        // palette rows include a fully transparent swatch, and this material is
        // opaque, so they were drawing as hard black patches on the fenders.
        // They are decoration only, so hide them.
        const triCount = geo.index ? geo.index.count / 3 : pA.count / 3;
        if (triCount > 4 && triCount <= 220) o.visible = false;
      });

      // pull the wheels out into steer (pivot) + spin (spinner) rigs
      const wheelMeshes = [];
      model.traverse((o) => {
        if (o.isMesh && /^wheel/i.test(o.name)) wheelMeshes.push(o);
      });
      for (const w of wheelMeshes) {
        const parent = w.parent;
        const pivot = new THREE.Group();
        pivot.position.copy(w.position);
        pivot.rotation.copy(w.rotation);
        const spinner = new THREE.Group();
        w.position.set(0, 0, 0);
        w.rotation.set(0, 0, 0);
        parent.add(pivot);
        pivot.add(spinner);
        spinner.add(w);
        wheels.push({ pivot, mesh: spinner, front: /front/i.test(w.name) });
      }

      group.add(model);

      // The model is a single mesh with its wheels baked into the body, so the
      // baked wheels cannot turn. Four real wheel rigs are placed exactly over
      // them. The numbers come from measuring the model's own geometry in car
      // space: body 2.06 x 1.13 x 4.14 m, wheel centres at x = +-0.30*width,
      // front z = +0.319*length, rear z = -0.263*length, tyre radius 0.333*height.
      const bw = size.x * s, bl = size.z * s, bh = size.y * s;
      // the arch tops out just under 0.66 m: a bigger tyre pokes through the
      // fender and reads as a black patch on the hood
      const wheelR = bh * 0.292;
      const wheelW = bw * 0.126;
      const tyreMat = new THREE.MeshStandardMaterial({
        color: 0x0b0b0e, metalness: 0.1, roughness: 0.92,
      });
      const rimMat = new THREE.MeshStandardMaterial({
        color: 0xa9b2bc, metalness: 0.95, roughness: 0.3,
      });
      const tyreGeo = new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 24);
      const rimGeo = new THREE.CylinderGeometry(wheelR * 0.58, wheelR * 0.58, wheelW * 1.03, 16);
      const spokeGeo = new THREE.BoxGeometry(wheelW * 1.05, wheelR * 1.1, wheelR * 0.14);
      const spots = [
        [-1, bl * 0.319, true], [1, bl * 0.319, true],
        [-1, -bl * 0.263, false], [1, -bl * 0.263, false],
      ];
      for (const [sx, sz, front] of spots) {
        const pivot = new THREE.Group();
        pivot.position.set(sx * bw * 0.30, wheelR, sz);
        const spinner = new THREE.Group();
        const tyre = new THREE.Mesh(tyreGeo, tyreMat);
        tyre.rotation.z = Math.PI / 2;
        tyre.castShadow = true;
        spinner.add(tyre);
        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.rotation.z = Math.PI / 2;
        spinner.add(rim);
        const sp1 = new THREE.Mesh(spokeGeo, rimMat);
        spinner.add(sp1);
        const sp2 = new THREE.Mesh(spokeGeo, rimMat);
        sp2.rotation.x = Math.PI / 2;
        spinner.add(sp2);
        pivot.add(spinner);
        group.add(pivot);
        wheels.push({ pivot, mesh: spinner, front });
      }

      // lights so the car reads as a car from the chase camera
      const wb = new THREE.Box3().setFromObject(model);
      const tailMat = new THREE.MeshStandardMaterial({
        color: 0x3a0308, emissive: 0xff2233, emissiveIntensity: 4.5, roughness: 0.4,
      });
      const headMat = new THREE.MeshStandardMaterial({
        color: 0xdfe9ff, emissive: 0xcfe4ff, emissiveIntensity: 2.0, roughness: 0.35,
      });
      // the sports-car model has its own tail/head light meshes, so no extra bars
      api.tailMat = tailMat;
      api.headMat = headMat;
      api.ready = true;
    },
    (err) => {
      // eslint-disable-next-line no-console
      console.warn('car model failed to load', err);
    }
  );

  return api;
}
