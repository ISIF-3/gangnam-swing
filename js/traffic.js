// Traffic: cars and buses driving the map's roads around the player.
// Right-hand traffic on every road 7 m or wider; at the end of a road a car turns onto another road that
// meets there (or makes a U-turn). Cars keep their distance, brake and honk for the player, can be stood on
// (you ride along), hooked with a rope (you get towed), and hurt you if they hit you.
import * as THREE from 'three';
import { DATA, scene, mulberry32 } from './world.js';
import { sfx } from './sfx.js';

const rnd = mulberry32(777);
const MAX_CARS = 40, NEAR = 260, FAR = 330, MIN_SPAWN = 70;

// ----- road network -----
const roads = [];
for (const [w, arr] of DATA.roads) {
  if (w < 7 || arr.length < 4) continue;
  const n = arr.length / 2, cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(arr[2 * i] - arr[2 * i - 2], arr[2 * i + 1] - arr[2 * i - 1]));
  if (cum[n - 1] < 8) continue;
  roads.push({ w, pts: arr, n, cum, len: cum[n - 1], lane: w >= 9 ? w / 4 : 1.6, vmax: w >= 22 ? 16 : w >= 18 ? 14 : w >= 14 ? 12 : w >= 11 ? 10 : 7.5 });
}
// every vertex in a grid, to find the roads that meet where a car reaches the end of its road
const VC = 8, vgrid = new Map(), vkey = (x, z) => Math.floor(x / VC) * 100003 + Math.floor(z / VC);
roads.forEach((r, ri) => { for (let i = 0; i < r.n; i++) { const k = vkey(r.pts[2 * i], r.pts[2 * i + 1]); if (!vgrid.has(k)) vgrid.set(k, []); vgrid.get(k).push([ri, i]); } });
function linksAt(x, z, notRoad) {
  const out = [];
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
    for (const [ri, i] of vgrid.get(vkey(x + dx * VC, z + dz * VC)) || []) {
      if (ri === notRoad) continue;
      const r = roads[ri];
      if (Math.hypot(r.pts[2 * i] - x, r.pts[2 * i + 1] - z) < 3) out.push([ri, i]);
    }
  return out;
}
// segments in a grid, to pick spawn spots near the player
const SC = 60, sgrid = new Map(), skey = (x, z) => Math.floor(x / SC) * 100003 + Math.floor(z / SC);
roads.forEach((r, ri) => { for (let i = 0; i + 1 < r.n; i++) { const mx = (r.pts[2 * i] + r.pts[2 * i + 2]) / 2, mz = (r.pts[2 * i + 1] + r.pts[2 * i + 3]) / 2, k = skey(mx, mz); if (!sgrid.has(k)) sgrid.set(k, []); sgrid.get(k).push([ri, i, mx, mz]); } });

// point at arc length s along road r (native order), with the unit direction of that segment
function along(r, s, out) {
  let i = 0, hi = r.n - 2;
  while (i < hi) { const m = (i + hi + 1) >> 1; if (r.cum[m] <= s) i = m; else hi = m - 1; }
  const x0 = r.pts[2 * i], z0 = r.pts[2 * i + 1], x1 = r.pts[2 * i + 2], z1 = r.pts[2 * i + 3];
  const L = r.cum[i + 1] - r.cum[i] || 1, f = (s - r.cum[i]) / L;
  out.x = x0 + (x1 - x0) * f; out.z = z0 + (z1 - z0) * f; out.ux = (x1 - x0) / L; out.uz = (z1 - z0) / L;
  return out;
}

// ----- car models: one vertex-coloured body mesh + one unlit mesh for the lights -----
const TYPES = {
  sedan: { L: 4.5, W: 1.8, H: 1.42, cabin: [0.55, 2.3, -0.15], wheels: 0.33 },
  suv: { L: 4.7, W: 1.9, H: 1.75, cabin: [0.75, 2.7, -0.2], wheels: 0.38 },
  taxi: { L: 4.6, W: 1.8, H: 1.45, cabin: [0.55, 2.3, -0.15], wheels: 0.33, sign: true },
  bus: { L: 11, W: 2.5, H: 3.1, cabin: null, wheels: 0.5 },
};
const CAR_COLORS = [0xf2f2f0, 0xc7cacf, 0x2a2c30, 0x2f4a78, 0xa8252b, 0x7a7f86, 0x355e3b];
const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true }), lightMat = new THREE.MeshBasicMaterial({ vertexColors: true });
const geoCache = new Map();
function box(parts, w, h, l, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, l).toNonIndexed().translate(x, y, z), c = new THREE.Color(color), n = g.attributes.position.count;
  const col = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(col, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); parts.push(g);
}
function merge(parts) {
  let n = 0; for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0; for (const p of parts) { pos.set(p.attributes.position.array, o * 3); nor.set(p.attributes.normal.array, o * 3); col.set(p.attributes.color.array, o * 3); o += p.attributes.position.count; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function carGeometry(type, color) {
  const key = type + color;
  if (geoCache.has(key)) return geoCache.get(key);
  const t = TYPES[type], P = [], Lt = [], glass = 0x26303a, tyre = 0x1b1b1d;
  const wy = t.wheels, hw = t.W / 2;
  if (type === 'bus') {
    box(P, t.W, t.H - 0.45, t.L, 0, 0.45 + (t.H - 0.45) / 2, 0, color);
    box(P, t.W + 0.02, 0.95, t.L - 1.2, 0, 2.1, -0.2, glass);                           // window band
    box(P, t.W + 0.02, 1.0, 0.05, 0, 2.0, t.L / 2 + 0.01, glass);                        // windscreen
    box(P, t.W - 0.2, 0.12, t.L - 0.4, 0, t.H + 0.06, 0, 0xd8dade);                      // roof units
  } else {
    box(P, t.W, t.H * 0.5, t.L, 0, wy + t.H * 0.25, 0, color);                            // lower body
    const [ch, cl, cz] = t.cabin;
    box(P, t.W - 0.12, ch, cl, 0, wy + t.H * 0.5 + ch / 2 - 0.02, cz, color);             // cabin
    box(P, t.W - 0.1, ch * 0.78, cl - 0.25, 0, wy + t.H * 0.5 + ch / 2 - 0.04, cz, glass); // windows (inset glass band)
    if (t.sign) box(P, 0.55, 0.22, 0.25, 0, wy + t.H * 0.5 + ch + 0.08, cz, 0xffffff);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const g = new THREE.CylinderGeometry(wy, wy, 0.26, 12).rotateZ(Math.PI / 2).toNonIndexed().translate(sx * (hw - 0.08), wy, sz * (t.L / 2 - (type === 'bus' ? 2.0 : 0.85)));
    const c = new THREE.Color(tyre), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); P.push(g);
  }
  const ly = type === 'bus' ? 0.9 : wy + t.H * 0.32;
  for (const sx of [-1, 1]) {
    box(Lt, 0.38, 0.14, 0.05, sx * (hw - 0.3), ly, t.L / 2 + 0.03, 0xfff3c8);              // headlights (front = +z)
    box(Lt, 0.34, 0.14, 0.05, sx * (hw - 0.28), ly, -t.L / 2 - 0.03, 0xe0261e);            // tail lights
  }
  const res = [merge(P), merge(Lt)];
  geoCache.set(key, res);
  return res;
}

// ----- cars -----
export const cars = [];
const _a = { x: 0, z: 0, ux: 0, uz: 0 };
function spawnCar(px, pz) {
  for (let tries = 0; tries < 40; tries++) {
    const ang = rnd() * Math.PI * 2, d = MIN_SPAWN + rnd() * (NEAR - MIN_SPAWN);
    const list = sgrid.get(skey(px + Math.cos(ang) * d, pz + Math.sin(ang) * d));
    if (!list || !list.length) continue;
    const [ri, i, mx, mz] = list[Math.floor(rnd() * list.length)];
    if (Math.hypot(mx - px, mz - pz) < MIN_SPAWN) continue;
    const r = roads[ri], dir = rnd() < 0.5 ? 1 : -1, s = (r.cum[i] + r.cum[i + 1]) / 2;
    if (cars.some(c => c.road === ri && c.dir === dir && Math.abs(c.s - s) < 15)) continue;
    const u = rnd(), type = r.w >= 14 && u < 0.12 ? 'bus' : u < 0.3 ? 'taxi' : u < 0.55 ? 'suv' : 'sedan';
    const color = type === 'bus' ? (rnd() < 0.5 ? 0x3aa04a : 0x2a6ad8) : type === 'taxi' ? 0xf0a030 : CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)];
    const [bg, lg] = carGeometry(type, color);
    const group = new THREE.Group();
    const body = new THREE.Mesh(bg, bodyMat), lights = new THREE.Mesh(lg, lightMat);
    body.castShadow = true; body.receiveShadow = true; group.add(body, lights); scene.add(group);
    const t = TYPES[type];
    const car = { type, road: ri, dir, s, speed: r.vmax * 0.6, vmax: (type === 'bus' ? 0.8 : 1) * r.vmax * (0.85 + rnd() * 0.3),
                  x: 0, z: 0, yaw: 0, vx: 0, vz: 0, hx: t.W / 2, hz: t.L / 2, h: type === 'bus' ? t.H + 0.12 : t.wheels + t.H * 0.5 + t.cabin[0] - 0.02,   // roof height
                  group, brake: 0, honkT: 0, hooked: 0 };
    place(car, true);
    cars.push(car);
    return car;
  }
  return null;
}
function place(car, snap) {
  const r = roads[car.road];
  along(r, car.s, _a);
  const tx = _a.ux * car.dir, tz = _a.uz * car.dir;
  const x = _a.x - tz * r.lane, z = _a.z + tx * r.lane;             // right-hand lane: offset to the right of travel
  const yaw = Math.atan2(tx, tz);
  if (snap) { car.x = x; car.z = z; car.yaw = yaw; return; }
  // smooth the small jumps at corners and junctions
  let dy = yaw - car.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
  car.yaw += dy * 0.06;
  car.x += (x - car.x) * 0.06; car.z += (z - car.z) * 0.06;
}
function despawn(i) { scene.remove(cars[i].group); cars.splice(i, 1); }

// fixed-step simulation (physics rate): speed control, moving along the road, junction choices
export function stepTraffic(dt, player) {
  for (const c of cars) {
    const r = roads[c.road];
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    // distance to whatever is ahead in this lane: other cars, and the player when on the street
    let gap = Infinity;
    for (const o of cars) {
      if (o === c) continue;
      const dx = o.x - c.x, dz = o.z - c.z, ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      if (ahead > 0 && ahead < 30 && side < 2.2) gap = Math.min(gap, ahead - c.hz - o.hz);
    }
    const pdx = player.pos.x - c.x, pdz = player.pos.z - c.z, pa = pdx * fx + pdz * fz, ps = Math.abs(pdx * fz - pdz * fx);
    const playerAhead = player.pos.y < c.h + 1 && player.car !== c && pa > 0 && pa < 25 && ps < c.hx + 1.2;
    if (playerAhead) gap = Math.min(gap, pa - c.hz - 0.5);
    let target = c.vmax;
    if (gap < 40) target = Math.min(target, Math.max(0, (gap - 3) * 0.9));
    if (c.brake > 0) { c.brake -= dt; target = 0; }
    c.speed += Math.max(-9 * dt, Math.min(2.5 * dt, target - c.speed));
    c.honkT -= dt;
    if (playerAhead && pa < 14 && c.speed > 2 && c.honkT <= 0) { c.honkT = 3; sfx.honk(Math.max(0, 1 - Math.hypot(pdx, pdz) / 40)); }
    // advance; past the end of the road, continue on a road that meets there (or turn around)
    c.s += c.speed * dt * c.dir;
    if (c.s < 0 || c.s > r.len) {
      const endI = c.s < 0 ? 0 : r.n - 1, ex = r.pts[2 * endI], ez = r.pts[2 * endI + 1];
      const links = linksAt(ex, ez, c.road);
      if (links.length) {
        const [ri, i] = links[Math.floor(rnd() * links.length)], nr = roads[ri];
        const dir = i === 0 ? 1 : i === nr.n - 1 ? -1 : (rnd() < 0.5 ? 1 : -1);
        c.road = ri; c.dir = dir; c.s = nr.cum[i] + dir * 0.5;
        c.speed *= 0.7;
      } else { c.dir = -c.dir; c.s = Math.max(0, Math.min(r.len, c.s)); c.speed = 0; }
    }
    const ox = c.x, oz = c.z;
    c.px = c.x; c.pz = c.z; c.pyaw = c.yaw;                         // where it was at the start of this step (riders follow it)
    place(c, false);
    c.vx = (c.x - ox) / dt; c.vz = (c.z - oz) / dt;
  }
}
// every frame: keep cars around the player, update meshes
export function updateTraffic(dt, ppos) {
  for (let i = cars.length - 1; i >= 0; i--) if (!cars[i].hooked && Math.hypot(cars[i].x - ppos.x, cars[i].z - ppos.z) > FAR) despawn(i);
  for (let k = 0; k < 3 && cars.length < MAX_CARS; k++) spawnCar(ppos.x, ppos.z);
  for (const c of cars) { c.group.position.set(c.x, 0, c.z); c.group.rotation.y = c.yaw; }
}

// ----- interaction with the player -----
// pos: feet position (pushed out of cars). Returns the highest roof under the player (for standing on),
// and the hardest side hit this step.
const res = { roof: -1, roofCar: null, hit: false, car: null, rel: 0, nx: 0, nz: 0 };
export function collideCars(pos, vel, prevFeet, radius) {
  res.roof = -1; res.roofCar = null; res.car = null; res.hit = false; res.rel = 0;
  for (const c of cars) {
    const dx = pos.x - c.x, dz = pos.z - c.z;
    if (dx * dx + dz * dz > (c.hz + 3) ** 2) continue;
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = fz, rz = -fx;
    const lx = dx * rx + dz * rz, lz = dx * fx + dz * fz;
    // on the roof
    if (Math.abs(lx) < c.hx + 0.1 && Math.abs(lz) < c.hz + 0.1 && prevFeet >= c.h - 0.45 && pos.y <= c.h + 0.05) {
      if (c.h > res.roof) { res.roof = c.h; res.roofCar = c; }
      continue;
    }
    if (pos.y >= c.h - 0.3 || pos.y + 1.7 < 0) continue;
    const px = c.hx + radius - Math.abs(lx), pz = c.hz + radius - Math.abs(lz);
    if (px <= 0 || pz <= 0) continue;
    // push out along the shallower side
    let nx, nz, pen;
    if (px < pz) { const s = Math.sign(lx) || 1; nx = rx * s; nz = rz * s; pen = px; }
    else { const s = Math.sign(lz) || 1; nx = fx * s; nz = fz * s; pen = pz; }
    pos.x += nx * pen; pos.z += nz * pen;
    const cv = c.vx * nx + c.vz * nz, pv = vel.x * nx + vel.z * nz;
    const rel = Math.max(cv - pv, 0);
    if (pv < cv) { vel.x += (cv - pv) * nx; vel.z += (cv - pv) * nz; }   // no moving into the car / carried by its push
    if (rel > res.rel) { res.hit = true; res.rel = rel; res.nx = nx; res.nz = nz; res.car = c; }
  }
  return res;
}
// ray vs car boxes (for hooking ropes); returns the nearest hit closer than maxT
const _lo = new THREE.Vector3(), _ld = new THREE.Vector3();
export function raycastCars(o, d, maxT) {
  let best = null;
  for (const c of cars) {
    const dx = o.x - c.x, dz = o.z - c.z;
    if (Math.hypot(dx, dz) > maxT + c.hz + 2) continue;
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = fz, rz = -fx;
    _lo.set(dx * rx + dz * rz, o.y, dx * fx + dz * fz); _ld.set(d.x * rx + d.z * rz, d.y, d.x * fx + d.z * fz);
    const mn = [-c.hx, 0.2, -c.hz], mx = [c.hx, c.h, c.hz], oo = [_lo.x, _lo.y, _lo.z], dd = [_ld.x, _ld.y, _ld.z];
    let t0 = 0, t1 = best ? best.t : maxT, axis = -1, sgn = 1;
    let ok = true;
    for (let k = 0; k < 3 && ok; k++) {
      if (Math.abs(dd[k]) < 1e-9) { if (oo[k] < mn[k] || oo[k] > mx[k]) ok = false; continue; }
      let ta = (mn[k] - oo[k]) / dd[k], tb = (mx[k] - oo[k]) / dd[k], s = -1;
      if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; s = 1; }
      if (ta > t0) { t0 = ta; axis = k; sgn = s; }
      t1 = Math.min(t1, tb); if (t0 > t1) ok = false;
    }
    if (!ok || axis < 0) continue;
    const local = new THREE.Vector3(oo[0] + dd[0] * t0, oo[1] + dd[1] * t0, oo[2] + dd[2] * t0);
    const ln = [0, 0, 0]; ln[axis] = sgn;
    const normal = new THREE.Vector3(ln[0] * rx + ln[2] * fx, ln[1], ln[0] * rz + ln[2] * fz);
    best = { t: t0, point: new THREE.Vector3(o.x + d.x * t0, o.y + d.y * t0, o.z + d.z * t0), normal, car: c, local, b: { h: c.h } };
  }
  return best;
}
// world position of a point given in a car's local frame (x right, y up, z forward)
export function carAnchor(c, local, out) {
  const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = fz, rz = -fx;
  return out.set(c.x + rx * local.x + fx * local.z, local.y, c.z + rz * local.x + fz * local.z);
}
