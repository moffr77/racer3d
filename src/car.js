import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLB } from './glbdata.js';
import { CAR_GLB } from './car_glb.js';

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

      // This GLB is a single mesh that carries a tiny palette texture: body,
      // glass, tyres and lights are all colour-coded by UV swatch. Sampling that
      // texture aliases into colour noise on the big flat panels (the roof) at
      // any distance, and no filtering setting fixes it. So the triangles are
      // split into material groups by their swatch and each group gets a plain
      // material instead: no texture, no noise, and the lights and glass read as
      // their own surfaces.
      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: 0x8e0a12, metalness: 0.45, roughness: 0.36, envMapIntensity: 0.72,
        clearcoat: 0.9, clearcoatRoughness: 0.14,
      });
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0x0a0e14, metalness: 0.25, roughness: 0.07, envMapIntensity: 1.2,
        clearcoat: 1, clearcoatRoughness: 0.04,
      });
      const metalMat = new THREE.MeshStandardMaterial({ color: 0xa9b2bc, metalness: 0.95, roughness: 0.3 });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.4, roughness: 0.62 });
      const headMat = new THREE.MeshStandardMaterial({
        color: 0xdfe9ff, emissive: 0xcfe4ff, emissiveIntensity: 1.1, roughness: 0.32,
      });
      const tailMat = new THREE.MeshStandardMaterial({
        color: 0x3a0308, emissive: 0xff2233, emissiveIntensity: 1.6, roughness: 0.4,
      });
      const matList = [bodyMat, glassMat, metalMat, trimMat, headMat, tailMat];
      // palette swatches: 13 glass, 10/11 lamp lenses, 1/5 red lenses,
      // 2/3/4/9 chrome, 6/7 dark plastic, everything else body paint (this also
      // covers the badge swatch, so no emblem is drawn, and the transparent
      // fender swatch, which used to draw as a black patch)
      const swatchMat = (sw) => {
        if (sw === 13) return 1;
        if (sw === 10 || sw === 11) return 4;
        if (sw === 1 || sw === 5) return 5;
        if (sw === 2 || sw === 3 || sw === 4 || sw === 9) return 2;
        if (sw === 6 || sw === 7) return 3;
        return 0;
      };
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = false;
        const geo = o.geometry, idx = geo.index, uvA = geo.attributes.uv;
        if (!idx || !uvA) { o.material = bodyMat; return; }
        const buckets = matList.map(() => []);
        for (let i = 0; i < idx.count; i += 3) {
          const a = idx.getX(i);
          buckets[swatchMat(Math.floor(uvA.getX(a) * 16))].push(a, idx.getX(i + 1), idx.getX(i + 2));
        }
        const flat = new Uint32Array(idx.count);
        geo.clearGroups();
        const order = [];
        let start2 = 0;
        buckets.forEach((tris, m) => {
          if (!tris.length) return;
          order.push(m);
          geo.addGroup(start2, tris.length, order.length - 1);
          flat.set(tris, start2);
          start2 += tris.length;
        });
        geo.setIndex(new THREE.BufferAttribute(flat.subarray(0, start2), 1));
        o.material = order.map((m) => matList[m]);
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

      // the lights are part of the material split above; main.js drives their
      // emissive intensity (brake lights, headlights)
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
