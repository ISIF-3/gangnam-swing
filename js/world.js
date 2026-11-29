// Renderer, scene and the city: buildings, roads, street props, collision queries, day / night
import * as THREE from 'three';
import { S } from './settings.js';

// ====================================================================
// Renderer / scene
// ====================================================================
export const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.domElement.id = 'view';
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

export const SKY = 0xa9c8e8;
export const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 300, 1300);

export const camera = new THREE.PerspectiveCamera(S.fov, window.innerWidth / window.innerHeight, 0.05, 4000);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

export const hemi = new THREE.HemisphereLight(0xe4f0ff, 0x6e6a5c, 1.1);
scene.add(hemi);
export const sun = new THREE.DirectionalLight(0xfff0dc, 2.2);
export const SUN_DIR = new THREE.Vector3(-0.45, 1.0, 0.35).normalize();
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 10, far: 900 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);

// ====================================================================
// City data -> buildings
// ====================================================================
export function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DATA = window.CITY_DATA;
export const buildings = [];
export const WALL_PALETTE = [[0.80, 0.79, 0.76], [0.71, 0.71, 0.73], [0.84, 0.79, 0.71], [0.63, 0.65, 0.69], [0.76, 0.71, 0.66], [0.88, 0.87, 0.84], [0.68, 0.62, 0.58]];
export const GLASS_PALETTE = [[0.56, 0.67, 0.79], [0.49, 0.59, 0.67], [0.63, 0.71, 0.77], [0.52, 0.62, 0.72]];
export let estimated = 0;

DATA.buildings.forEach(([hRaw, arr], i) => {
  const n = arr.length / 2;
  if (n < 3) return;
  let area = 0, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let k = 0; k < n; k++) {
    const x0 = arr[2 * k], z0 = arr[2 * k + 1];
    const k1 = (k + 1) % n, x1 = arr[2 * k1], z1 = arr[2 * k1 + 1];
    area += x0 * z1 - x1 * z0;
    if (x0 < minX) minX = x0; if (x0 > maxX) maxX = x0;
    if (z0 < minZ) minZ = z0; if (z0 > maxZ) maxZ = z0;
  }
  area *= 0.5;
  if (Math.abs(area) < 6) return;
  const rnd = mulberry32(i * 7919 + 17);
  let h = hRaw;
  if (!h) {
    // Missing height in OSM -> seeded random height based on footprint size
    const a = Math.abs(area);
    let floors;
    if (a < 120) floors = 2 + Math.floor(rnd() * 4);
    else if (a < 400) floors = 3 + Math.floor(rnd() * 6);
    else if (a < 1200) floors = 5 + Math.floor(rnd() * 11);
    else floors = 10 + Math.floor(rnd() * 21);
    h = floors * 3.4;
    estimated++;
  }
  h = Math.max(3, h);
  const glass = h > 45 && rnd() < 0.7;
  const pal = glass ? GLASS_PALETTE : WALL_PALETTE;
  const base = pal[Math.floor(rnd() * pal.length)];
  const jitter = 0.94 + rnd() * 0.1;
  buildings.push({ pts: arr, n, h, area, minX, maxX, minZ, maxZ, color: base.map(c => Math.min(1, c * jitter)) });
});

// ----- spatial grid -----
export const CELL = 40;
export const grid = new Map();
export const cellKey = (cx, cz) => (cx + 1000) * 4000 + (cz + 1000);
export function gridAdd(b, idx) {
  for (let cx = Math.floor(b.minX / CELL); cx <= Math.floor(b.maxX / CELL); cx++)
    for (let cz = Math.floor(b.minZ / CELL); cz <= Math.floor(b.maxZ / CELL); cz++) {
      const k = cellKey(cx, cz);
      let list = grid.get(k); if (!list) grid.set(k, list = []);
      list.push(idx);
    }
}
buildings.forEach(gridAdd);
export const _qSet = new Set();
export function queryBuildings(minX, maxX, minZ, maxZ) {
  _qSet.clear();
  for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++)
    for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
      const list = grid.get(cellKey(cx, cz));
      if (list) for (const i of list) _qSet.add(i);
    }
  return _qSet;
}

export function pointInPoly(b, x, z) {
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
  const p = b.pts, n = b.n;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[2 * i], zi = p[2 * i + 1], xj = p[2 * j], zj = p[2 * j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// closest point on polygon boundary; returns outward normal of that edge
export const _cp = { x: 0, z: 0, d: 0, nx: 0, nz: 0 };
export function closestOnPoly(b, x, z) {
  const p = b.pts, n = b.n, sgn = b.area > 0 ? 1 : -1;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = p[2 * i], az = p[2 * i + 1], bx = p[2 * j], bz = p[2 * j + 1];
    const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
    if (L2 < 1e-8) continue;
    let t = ((x - ax) * ex + (z - az) * ez) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + ex * t, pz = az + ez * t, d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d; _cp.x = px; _cp.z = pz;
      const L = Math.sqrt(L2); _cp.nx = (ez / L) * sgn; _cp.nz = (-ex / L) * sgn;
    }
  }
  _cp.d = best;
  return _cp;
}

// ----- street furniture: lamps and trees along the roads -----
// Placed from the road data with a fixed seed. Lamp poles and tree trunks are added as tiny solid
// "buildings" (prop: true), so they block movement and ropes can catch on them like on any wall.
export const LAMP_H = 8, TRUNK_H = 2.6;
export const lamps = [], trees = [];
export function addProp(x, z, half, h) {
  const b = { pts: [x - half, z - half, x + half, z - half, x + half, z + half, x - half, z + half], n: 4, h, area: (2 * half) ** 2,
              minX: x - half, maxX: x + half, minZ: z - half, maxZ: z + half, color: [0.35, 0.36, 0.38], prop: true };
  gridAdd(b, buildings.push(b) - 1);
}
{
  const rnd = mulberry32(4242);
  // road segments in a coarse grid, to keep props off the carriageway of crossing roads
  const segs = [], sgrid = new Map();
  for (const [w, arr] of DATA.roads) for (let i = 0; i + 3 < arr.length; i += 2) {
    const s = { x0: arr[i], z0: arr[i + 1], x1: arr[i + 2], z1: arr[i + 3], hw: w / 2 }, k = segs.push(s) - 1;
    for (let cx = Math.floor((Math.min(s.x0, s.x1) - s.hw) / CELL); cx <= Math.floor((Math.max(s.x0, s.x1) + s.hw) / CELL); cx++)
      for (let cz = Math.floor((Math.min(s.z0, s.z1) - s.hw) / CELL); cz <= Math.floor((Math.max(s.z0, s.z1) + s.hw) / CELL); cz++) {
        const key = cellKey(cx, cz); if (!sgrid.has(key)) sgrid.set(key, []); sgrid.get(key).push(k);
      }
  }
  const onRoad = (x, z) => (sgrid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL))) || []).some(k => {
    const s = segs[k], ex = s.x1 - s.x0, ez = s.z1 - s.z0, L2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - s.x0) * ex + (z - s.z0) * ez) / L2));
    return Math.hypot(x - s.x0 - ex * t, z - s.z0 - ez * t) < s.hw + 0.8;
  });
  const placed = new Map(), pkey = (x, z) => Math.floor(x / 8) * 10007 + Math.floor(z / 8);
  const crowded = (x, z) => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
      for (const [px, pz] of placed.get(pkey(x + dx * 8, z + dz * 8)) || []) if (Math.hypot(px - x, pz - z) < 7) return true;
    return false;
  };
  const freeSpot = (x, z) => {
    if (crowded(x, z) || onRoad(x, z)) return false;
    for (const i of queryBuildings(x - 1.5, x + 1.5, z - 1.5, z + 1.5)) {
      const b = buildings[i];
      if (pointInPoly(b, x, z) || closestOnPoly(b, x, z).d < 1.2) return false;
    }
    return true;
  };
  const STEP = 14;
  for (const [w, arr] of DATA.roads) {
    if (w < 5) continue;                                         // footpaths and tiny alleys get none
    const sides = w >= 9 ? [-1, 1] : [1];
    let along = rnd() * STEP, count = 0;
    for (let i = 0; i + 3 < arr.length; i += 2) {
      const x0 = arr[i], z0 = arr[i + 1], dx = arr[i + 2] - x0, dz = arr[i + 3] - z0, L = Math.hypot(dx, dz);
      if (L < 0.01) continue;
      const ux = dx / L, uz = dz / L;
      for (; along < L; along += STEP, count++) {
        const tree = count % 2 === 1;
        if (tree && w < 7) continue;
        for (const side of sides) {
          const off = w / 2 + 1.3, x = x0 + ux * along - uz * off * side, z = z0 + uz * along + ux * off * side;
          if (!freeSpot(x, z)) continue;
          const k = pkey(x, z); if (!placed.has(k)) placed.set(k, []); placed.get(k).push([x, z]);
          if (tree) { trees.push({ x, z, s: 0.8 + rnd() * 0.45, yaw: rnd() * 6.283 }); addProp(x, z, 0.16, TRUNK_H); }
          else { lamps.push({ x, z, yaw: Math.atan2(-uz * side, ux * side) }); addProp(x, z, 0.13, LAMP_H); }
        }
      }
      along -= L;
    }
  }
}

// Ray vs extruded building polygons. Returns {t, point, normal} or null. Ground hits return null.
export function raycastCity(o, d, maxT) {
  const cand = new Set();
  const step = CELL * 0.5, steps = Math.ceil(maxT / step);
  for (let s = 0; s <= steps; s++) {
    const t = Math.min(maxT, s * step), x = o.x + d.x * t, z = o.z + d.z * t;
    for (const i of queryBuildings(x - CELL * 0.5, x + CELL * 0.5, z - CELL * 0.5, z + CELL * 0.5)) cand.add(i);
  }
  let best = maxT, hit = null;
  if (d.y < -1e-6) { const tg = -o.y / d.y; if (tg > 0 && tg < best) { best = tg; hit = 'ground'; } }
  let nx = 0, ny = 0, nz = 0;
  for (const idx of cand) {
    const b = buildings[idx];
    if (Math.abs(d.y) > 1e-6) {
      const t = (b.h - o.y) / d.y;
      if (t > 0 && t < best && pointInPoly(b, o.x + d.x * t, o.z + d.z * t)) { best = t; hit = b; nx = 0; ny = 1; nz = 0; }
    }
    const p = b.pts, n = b.n, sgn = b.area > 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = p[2 * i], az = p[2 * i + 1], ex = p[2 * j] - ax, ez = p[2 * j + 1] - az;
      const denom = d.x * ez - d.z * ex;
      if (Math.abs(denom) < 1e-9) continue;
      const wx = ax - o.x, wz = az - o.z;
      const t = (wx * ez - wz * ex) / denom;
      if (t <= 0 || t >= best) continue;
      const s = (wx * d.z - wz * d.x) / denom;
      if (s < 0 || s > 1) continue;
      const y = o.y + d.y * t;
      if (y < 0 || y > b.h) continue;
      best = t; hit = b;
      const L = Math.hypot(ex, ez); nx = (ez / L) * sgn; ny = 0; nz = (-ex / L) * sgn;
    }
  }
  if (!hit || hit === 'ground') return null;
  return { t: best, point: new THREE.Vector3(o.x + d.x * best, o.y + d.y * best, o.z + d.z * best), normal: new THREE.Vector3(nx, ny, nz), b: hit };
}

// ----- building meshes -----
export function makeWindowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 64);
  const grd = g.createLinearGradient(0, 14, 0, 52);
  grd.addColorStop(0, '#53657a'); grd.addColorStop(1, '#8fa3b8');
  g.fillStyle = grd; g.fillRect(7, 14, 50, 36);
  g.fillStyle = '#e3e9ee'; g.fillRect(31, 14, 2, 36);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

// Walls: one window per 4 m x 3.4 m texture tile. At night some windows light up: each tile gets a
// fixed random number from its position on the wall and the building's colour, and the dark glass
// part of the texture glows warm (or, for a few, cool office white) when that number is high enough.
export const nightU = { value: 0 };
export const wallMat = new THREE.MeshLambertMaterial({ map: makeWindowTexture(), vertexColors: true });
wallMat.onBeforeCompile = sh => {
  sh.uniforms.uNight = nightU;
  sh.fragmentShader = 'uniform float uNight;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (uNight > 0.0) {
    // integer cell + quantized building colour -> stable hash (no per-pixel noise from interpolation)
    vec3 q = vec3(floor(vMapUv), floor(vColor.r * 255.0 + 0.5) + 7.0 * floor(vColor.g * 255.0 + 0.5));
    q = fract(q * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    float h = fract((q.x + q.y) * q.z);
    float glass = 1.0 - smoothstep(0.55, 0.8, texture2D(map, vMapUv).r);
    vec3 lamp = h > 0.9 ? vec3(0.75, 0.86, 1.0) : vec3(1.0, 0.76, 0.42);
    totalEmissiveRadiance += uNight * step(0.6, h) * glass * lamp * (0.75 + 0.5 * fract(h * 17.0));
  }`);
};
export function buildCityMeshes() {
  const wP = [], wN = [], wU = [], wC = [];
  const rP = [], rN = [], rC = [];
  for (const b of buildings) {
    if (b.prop) continue;
    const p = b.pts, n = b.n, h = b.h, sgn = b.area > 0 ? 1 : -1;
    const [cr, cg, cb] = b.color;
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = p[2 * i], z0 = p[2 * i + 1], x1 = p[2 * j], z1 = p[2 * j + 1];
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
      if (L < 1e-4) continue;
      const nx = (dz / L) * sgn, nz = (-dx / L) * sgn;
      const u0 = acc / 4, u1 = (acc + L) / 4, vt = h / 3.4;
      acc += L;
      const A = [x0, 0, z0, u0, 0], B = [x1, 0, z1, u1, 0], C = [x1, h, z1, u1, vt], D = [x0, h, z0, u0, vt];
      const tris = sgn > 0 ? [A, C, B, A, D, C] : [A, B, C, A, C, D];
      for (const v of tris) { wP.push(v[0], v[1], v[2]); wN.push(nx, 0, nz); wU.push(v[3], v[4]); wC.push(cr, cg, cb); }
    }
    const contour = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(p[2 * i], p[2 * i + 1]));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { faces = []; }
    const rr = cr * 0.72, rg = cg * 0.72, rb = cb * 0.74;
    for (const [a, bI, c] of faces) {
      const va = contour[a], vb = contour[bI], vc = contour[c];
      if (!va || !vb || !vc) continue;
      const cy = (vb.y - va.y) * (vc.x - va.x) - (vb.x - va.x) * (vc.y - va.y);
      const order = cy >= 0 ? [va, vb, vc] : [va, vc, vb];
      for (const v of order) { rP.push(v.x, h, v.y); rN.push(0, 1, 0); rC.push(rr, rg, rb); }
    }
  }
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wP, 3));
  wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wN, 3));
  wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wU, 2));
  wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wC, 3));
  const walls = new THREE.Mesh(wallGeo, wallMat);
  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(rP, 3));
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(rN, 3));
  roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(rC, 3));
  const roofs = new THREE.Mesh(roofGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  for (const m of [walls, roofs]) { m.castShadow = true; m.receiveShadow = true; scene.add(m); }
}

export function buildGroundAndRoads() {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: 0x9c9f98 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const P = [];
  const y = 0.03;
  for (const [w, arr] of DATA.roads) {
    for (let i = 0; i + 3 < arr.length; i += 2) {
      let x0 = arr[i], z0 = arr[i + 1], x1 = arr[i + 2], z1 = arr[i + 3];
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
      if (L < 0.01) continue;
      const ux = dx / L, uz = dz / L, e = w * 0.5;
      x0 -= ux * e; z0 -= uz * e; x1 += ux * e; z1 += uz * e;
      const px = -uz * w * 0.5, pz = ux * w * 0.5;
      const a = [x0 + px, z0 + pz], b = [x0 - px, z0 - pz], c = [x1 - px, z1 - pz], d = [x1 + px, z1 + pz];
      for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
        const cy = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]);
        const tri = cy >= 0 ? [p, q, r] : [p, r, q];
        for (const v of tri) P.push(v[0], y, v[1]);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.computeVertexNormals();
  const roads = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x3f4247, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  roads.receiveShadow = true; scene.add(roads);
}

export function buildStreetProps() {
  const metal = new THREE.MeshLambertMaterial({ color: 0x5a6068 });
  const inst = (geo, mat, list, place) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length)), mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    list.forEach((it, i) => { const sc = place(it); m.setMatrixAt(i, mtx.compose(new THREE.Vector3(it.x, 0, it.z), q.setFromAxisAngle(UP_AXIS, it.yaw), s.setScalar(sc))); });
    m.count = list.length; m.castShadow = true; scene.add(m);
  };
  // lamp: tapered pole, arm reaching over the road (local -Z), glowing head
  inst(new THREE.CylinderGeometry(0.07, 0.12, LAMP_H, 8).translate(0, LAMP_H / 2, 0), metal, lamps, () => 1);
  inst(new THREE.BoxGeometry(0.07, 0.07, 1.9).translate(0, LAMP_H - 0.12, -0.9), metal, lamps, () => 1);
  inst(new THREE.BoxGeometry(0.3, 0.1, 0.55).translate(0, LAMP_H - 0.22, -1.75), new THREE.MeshBasicMaterial({ color: 0xfff1c4 }), lamps, () => 1);
  // tree: trunk + chunky crown
  inst(new THREE.CylinderGeometry(0.11, 0.16, TRUNK_H + 0.8, 7).translate(0, (TRUNK_H + 0.8) / 2, 0), new THREE.MeshLambertMaterial({ color: 0x6b4f36 }), trees, t => t.s);
  inst(new THREE.IcosahedronGeometry(1.7, 1).scale(1, 1.15, 1).translate(0, TRUNK_H + 1.4, 0),
       new THREE.MeshLambertMaterial({ color: 0x5c8c46, flatShading: true }), trees, t => t.s);
}
export const UP_AXIS = new THREE.Vector3(0, 1, 0);

buildGroundAndRoads();
buildCityMeshes();
buildStreetProps();

// ----- day / night -----
// Night: dark blue sky and fog, dim moonlight, lit windows, and a warm pool of light under every street lamp
// (flat glowing discs drawn additively on the street, so 2,400 lamps cost nothing extra in lighting).
export const night = { on: false, k: 0 };
export const lampPools = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,214,150,1)'); grd.addColorStop(0.45, 'rgba(255,190,110,0.45)'); grd.addColorStop(1, 'rgba(255,170,90,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2), mat, Math.max(1, lamps.length));
  const mtx = new THREE.Matrix4();
  lamps.forEach((l, i) => m.setMatrixAt(i, mtx.makeTranslation(l.x - 1.75 * Math.sin(l.yaw), 0.06, l.z - 1.75 * Math.cos(l.yaw))));
  m.count = lamps.length; m.visible = false; m.renderOrder = 1; scene.add(m);
  return m;
})();
export const DAY = { sky: new THREE.Color(SKY), hemiSky: new THREE.Color(0xe4f0ff), hemiGround: new THREE.Color(0x6e6a5c), sun: new THREE.Color(0xfff0dc) };
export const NIGHT = { sky: new THREE.Color(0x0b1424), hemiSky: new THREE.Color(0x6f84b8), hemiGround: new THREE.Color(0x26262f), sun: new THREE.Color(0xa8b8ff) };
export const nightBtn = document.getElementById('night');
export function setNight(on) {
  night.on = on; nightBtn.textContent = on ? '낮으로' : '밤으로';
  try { localStorage.setItem('gangnam_swing_night', on ? '1' : '0'); } catch (e) {}
}
nightBtn.addEventListener('click', () => setNight(!night.on));
try { if (localStorage.getItem('gangnam_swing_night') === '1') { setNight(true); night.k = 1; } } catch (e) {}
export function updateNight(dt, force) {
  const target = night.on ? 1 : 0;
  if (!force && night.k === target) return;
  night.k = target > night.k ? Math.min(target, night.k + dt / 1.5) : Math.max(target, night.k - dt / 1.5);
  const k = night.k;
  scene.background.lerpColors(DAY.sky, NIGHT.sky, k); scene.fog.color.copy(scene.background);
  scene.fog.far = 1300 - 450 * k;
  hemi.color.lerpColors(DAY.hemiSky, NIGHT.hemiSky, k); hemi.groundColor.lerpColors(DAY.hemiGround, NIGHT.hemiGround, k);
  hemi.intensity = 1.1 - 0.75 * k;
  sun.color.lerpColors(DAY.sun, NIGHT.sun, k); sun.intensity = 2.2 - 1.75 * k;
  nightU.value = k;
  lampPools.visible = k > 0.01; lampPools.material.opacity = 0.6 * k;
  document.body.style.background = '#' + scene.background.getHexString();
}
updateNight(0, true);
