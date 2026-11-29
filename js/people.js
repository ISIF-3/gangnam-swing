// Pedestrians: people walking the sidewalks around the player, chatting, sitting on benches.
// Male and female bodies (Quaternius CC0) with several hairstyles and random clothes, animated with mocap
// clips. They react to you: step back from a near miss, run from a hard landing or a rush past, fall over
// if you crash into them, and cheer when you swing or fly by overhead.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { DATA, scene, mulberry32, benches, queryBuildings, buildings, pointInPoly } from './world.js';
import { clothedWith, heroLoaded } from './character.js';
import { sfx } from './sfx.js';

const rnd = mulberry32(99);
const MAX_PEOPLE = 28, NEAR = 95, FAR = 125, MIN_SPAWN = 25;

// ----- sidewalks: a line 2 m outside the kerb on both sides of every road -----
const walks = [];
for (const [w, arr] of DATA.roads) {
  if (w < 5 || arr.length < 4) continue;
  const n = arr.length / 2, cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(arr[2 * i] - arr[2 * i - 2], arr[2 * i + 1] - arr[2 * i - 1]));
  if (cum[n - 1] < 10) continue;
  walks.push({ pts: arr, n, cum, len: cum[n - 1], off: w / 2 + 2.0 });
}
const SC = 50, sgrid = new Map(), skey = (x, z) => Math.floor(x / SC) * 100003 + Math.floor(z / SC);
walks.forEach((r, ri) => { for (let i = 0; i + 1 < r.n; i++) { const mx = (r.pts[2 * i] + r.pts[2 * i + 2]) / 2, mz = (r.pts[2 * i + 1] + r.pts[2 * i + 3]) / 2, k = skey(mx, mz); if (!sgrid.has(k)) sgrid.set(k, []); sgrid.get(k).push([ri, i]); } });
const _a = { x: 0, z: 0, ux: 0, uz: 0 };
function along(r, s, out) {
  s = Math.max(0, Math.min(r.len, s));
  let i = 0, hi = r.n - 2;
  while (i < hi) { const m = (i + hi + 1) >> 1; if (r.cum[m] <= s) i = m; else hi = m - 1; }
  const x0 = r.pts[2 * i], z0 = r.pts[2 * i + 1], x1 = r.pts[2 * i + 2], z1 = r.pts[2 * i + 3];
  const L = r.cum[i + 1] - r.cum[i] || 1, f = (s - r.cum[i]) / L;
  out.x = x0 + (x1 - x0) * f; out.z = z0 + (z1 - z0) * f; out.ux = (x1 - x0) / L; out.uz = (z1 - z0) / L;
  return out;
}
function walkPoint(p, out) {
  const r = walks[p.walk];
  along(r, p.s, _a);
  out.x = _a.x - _a.uz * r.off * p.side; out.z = _a.z + _a.ux * r.off * p.side;
  out.dx = _a.ux * p.dir; out.dz = _a.uz * p.dir;
  return out;
}
const blocked = (x, z) => { for (const i of queryBuildings(x - 0.5, x + 0.5, z - 0.5, z + 0.5)) if (pointInPoly(buildings[i], x, z)) return true; return false; };

// ----- models -----
const JACKETS = [0xf2f2ee, 0x1d1f24, 0x2e3b52, 0xc8b28e, 0xa33a3a, 0x3f6b4a, 0x8c8f94, 0xd99aa8, 0xe2c25a, 0x5a7fb0];
const PANTS = [0x3a5378, 0x1e2024, 0xa89474, 0x63666c, 0x2f3440];
const SHOES = [0xf0f0ec, 0x1c1c1e, 0x6a4a30];
const HAIR_TINT = [0x2a2420, 0x3b2a1e, 0x6b4a30, 0x1a1a1c, 0x9a7650];
let lib = null;                                       // loaded models and clips
export let deathClip = null;                          // also used for the player falling down
export const peopleReady = heroLoaded.then(load).catch(e => console.warn('people failed to load', e));
async function load() {
  const L = new GLTFLoader();
  const [male, hairP, fem, hairs, a1, a2] = await Promise.all(
    ['hero.gltf', 'hair.gltf', 'people_f.glb', 'hairs.glb', 'anims.glb', 'people_anims.glb'].map(f => L.loadAsync('assets/char/' + f)));
  const want = ['Walk_Loop', 'Idle_Loop', 'Jog_Fwd_Loop', 'Idle_Talking_Loop', 'Sitting_Idle_Loop', 'Death01', 'Hit_Chest', 'Dance_Loop', 'Walk_Formal_Loop'];
  const base = [...a1.animations, ...a2.animations].filter(c => want.includes(c.name));
  // hip height differs between the animation rig and each body: scale the pelvis track to fit
  const scaled = k => Object.fromEntries(base.map(c => {
    const cc = c.clone();
    for (const t of cc.tracks) if (t.name === 'pelvis.position') for (let i = 0; i < t.values.length; i++) t.values[i] *= k;
    return [c.name, cc];
  }));
  const clips = { m: scaled(0.949 / 0.917), f: scaled(0.932 / 0.917) };
  deathClip = clips.m.Death01;
  const findHair = (g, name) => { let m = null; g.scene.traverse(o => { if (!m && o.isSkinnedMesh && (!name || o.name.startsWith(name))) m = o; }); return m; };
  const variant = (body, hair, female) => {
    const root = cloneSkinned(body.scene), bones = {};
    root.traverse(o => { if (o.isBone) bones[o.name] = o; });
    let parent = null; root.traverse(o => { if (!parent && o.isSkinnedMesh) parent = o.parent; });
    // hair comes with its own copy of the skeleton: bind it to this body's bones (duplicate names get "_1" suffixes)
    const h = new THREE.SkinnedMesh(hair.geometry, hair.material);
    h.bind(new THREE.Skeleton(hair.skeleton.bones.map(b => bones[b.name] || bones[b.name.replace(/_\d+$/, '')]), hair.skeleton.boneInverses), hair.bindMatrix);
    h.name = 'Hair'; parent.add(h);
    return { root, female };
  };
  lib = {
    clips,
    variants: [
      variant(male, findHair(hairP), false),
      variant(male, findHair(hairs, 'Hair_Buzzed'), false),
      variant(fem, findHair(hairs, 'Hair_Long'), true),
      variant(fem, findHair(hairs, 'Hair_Buns'), true),
    ],
    hairMats: new Map(), eyeMat: null,
  };
}
const pick = a => a[Math.floor(rnd() * a.length)];
function hairMat(map, tint) {
  const k = (map ? map.uuid : '') + tint;
  if (!lib.hairMats.has(k)) lib.hairMats.set(k, new THREE.MeshLambertMaterial({ map, color: tint, alphaTest: 0.5, side: THREE.DoubleSide }));
  return lib.hairMats.get(k);
}
function makePerson() {
  const v = pick(lib.variants);
  const root = cloneSkinned(v.root);
  const jacket = new THREE.Color(pick(JACKETS));
  const col = { jacket, dark: jacket.clone().multiplyScalar(0.75), pants: new THREE.Color(pick(PANTS)), shoe: new THREE.Color(pick(SHOES)),
                sole: new THREE.Color(0x2a2a2a), accent: jacket.clone().multiplyScalar(0.85) };
  const tint = pick(HAIR_TINT);
  root.traverse(o => {
    if (!o.isMesh) return;
    const map = o.material.map;
    if (/Superhero/i.test(o.name)) o.material = clothedWith(map, col, v.female ? [0.908, 0.978] : [1, 1]);
    else if (o.name === 'Hair' || /Eyebrows/.test(o.name)) o.material = hairMat(map, tint);
    else o.material = new THREE.MeshLambertMaterial({ map });
    o.castShadow = true;
  });
  const group = new THREE.Group(); group.add(root);
  const s = (v.female ? 0.97 : 1) * (0.94 + rnd() * 0.1); group.scale.setScalar(s);
  const mixer = new THREE.AnimationMixer(root), act = {};
  const clips = lib.clips[v.female ? 'f' : 'm'];
  for (const n in clips) act[n] = mixer.clipAction(clips[n]);
  for (const n of ['Death01', 'Hit_Chest']) { act[n].setLoop(THREE.LoopOnce); act[n].clampWhenFinished = true; }
  let head = null; root.traverse(o => { if (o.isBone && o.name === 'Head') head = o; });
  scene.add(group);
  return { group, root, mixer, act, head, cur: null, female: v.female };
}

// ----- people -----
export const people = [];
const _p = { x: 0, z: 0, dx: 0, dz: 0 };
function play(p, name, fade = 0.3) {
  if (p.cur === name) return;
  const a = p.act[name];
  a.reset(); a.setEffectiveWeight(1); a.fadeIn(fade); a.play();
  if (p.cur) p.act[p.cur].fadeOut(fade);
  p.cur = name;
}
function spawn(px, pz) {
  // a few sit on benches, the rest stand somewhere along a sidewalk
  if (rnd() < 0.18) {
    const b = benches.find(b => !b.taken && Math.hypot(b.x - px, b.z - pz) > MIN_SPAWN && Math.hypot(b.x - px, b.z - pz) < NEAR - 10 && rnd() < 0.5);
    if (b) {
      const p = Object.assign(makePerson(), { state: 'sit', bench: b, x: b.x + Math.sin(b.yaw) * 0.12, z: b.z + Math.cos(b.yaw) * 0.12, yaw: b.yaw, t: 0, cheerCool: 0, walk: -1 });
      b.taken = true; play(p, 'Sitting_Idle_Loop', 0); people.push(p); return;
    }
  }
  for (let tries = 0; tries < 30; tries++) {
    const ang = rnd() * Math.PI * 2, d = MIN_SPAWN + rnd() * (NEAR - MIN_SPAWN);
    const list = sgrid.get(skey(px + Math.cos(ang) * d, pz + Math.sin(ang) * d));
    if (!list || !list.length) continue;
    const [ri, i] = list[Math.floor(rnd() * list.length)], r = walks[ri];
    const p0 = { walk: ri, s: r.cum[i] + rnd() * (r.cum[i + 1] - r.cum[i]), side: rnd() < 0.5 ? 1 : -1, dir: rnd() < 0.5 ? 1 : -1 };
    walkPoint(p0, _p);
    if (blocked(_p.x, _p.z) || Math.hypot(_p.x - px, _p.z - pz) < MIN_SPAWN) continue;
    const talk = rnd() < 0.2;
    const p = Object.assign(makePerson(), p0, { state: talk ? 'idle' : 'walk', x: _p.x, z: _p.z, yaw: Math.atan2(_p.dx, _p.dz) + (talk ? rnd() * 6 : 0),
                                                speed: 1.05 + rnd() * 0.45, formal: rnd() < 0.35, t: talk ? 6 + rnd() * 20 : 0, cheerCool: 0, checkT: 0 });
    play(p, talk ? 'Idle_Talking_Loop' : p.formal ? 'Walk_Formal_Loop' : 'Walk_Loop', 0);
    people.push(p); return;
  }
}
function remove(i) { const p = people[i]; if (p.bench) p.bench.taken = false; scene.remove(p.group); people.splice(i, 1); }
// a hard landing or crash nearby makes people run off
export function startle(x, z, radius) {
  for (const p of people) if (p.state !== 'down' && Math.hypot(p.x - x, p.z - z) < radius) flee(p, x, z);
}
function flee(p, fx, fz) {
  if (p.state === 'sit') { p.bench.taken = false; p.bench = null; }
  p.state = 'flee'; p.t = 2.5 + rnd() * 1.5;
  const dx = p.x - fx, dz = p.z - fz, d = Math.hypot(dx, dz) || 1;
  p.fx = dx / d; p.fz = dz / d;
  play(p, 'Jog_Fwd_Loop', 0.2);
}
let cheerGlobal = 0;
export function peopleNear(x, z, r) { return people.filter(p => Math.hypot(p.x - x, p.z - z) < r).length; }

// every frame
export function updatePeople(dt, player, hooks) {
  if (!lib) return;
  const P = player.pos, V = player.vel, pspeed = V.length(), hspeed = Math.hypot(V.x, V.z);
  for (let i = people.length - 1; i >= 0; i--) if (Math.hypot(people[i].x - P.x, people[i].z - P.z) > FAR) remove(i);
  if (people.length < MAX_PEOPLE) spawn(P.x, P.z);
  cheerGlobal -= dt;
  for (const p of people) {
    const dx = P.x - p.x, dz = P.z - p.z, d = Math.hypot(dx, dz);
    p.cheerCool -= dt; p.t -= dt;
    // --- reactions to the player ---
    if (p.state !== 'down' && d < 0.7 && P.y < 1.6 && dt > 0) {
      if (hspeed > 5) {                                       // ran into them: they fall over
        if (p.bench) { p.bench.taken = false; p.bench = null; }
        p.state = 'down'; p.t = 4; p.yaw = Math.atan2(-dx, -dz) + Math.PI;
        play(p, 'Death01', 0.1); sfx.oof();
        V.x *= 0.6; V.z *= 0.6;
        hooks.penalty(30); hooks.popup('행인과 부딪힘 -30');
      } else { p.x -= dx / (d || 1) * 0.6 * dt; p.z -= dz / (d || 1) * 0.6 * dt; }   // gently pushed aside
    } else if ((p.state === 'walk' || p.state === 'idle' || p.state === 'sit') && d < 6 && pspeed > 14 && P.y < 4) {
      flee(p, P.x, P.z);                                      // rushed past: run off
    } else if ((p.state === 'walk' || p.state === 'idle') && d < 35 && d > 6 && P.y > 3 && pspeed > 16 && p.cheerCool <= 0 && rnd() < 0.02) {
      p.state = 'cheer'; p.t = 2.2; p.cheerCool = 25;          // flying by overhead: some stop and cheer
      play(p, 'Dance_Loop', 0.25);
      if (cheerGlobal <= 0) { cheerGlobal = 3; hooks.addStyle(15, '구경꾼 환호'); sfx.cheer(); }
    }
    // --- movement per state ---
    let ty = p.yaw, moveX = 0, moveZ = 0;
    if (p.state === 'walk') {
      p.s += p.dir * p.speed * dt;
      const r = walks[p.walk];
      if (p.s <= 0 || p.s >= r.len) p.dir = -p.dir;
      walkPoint(p, _p);
      p.checkT -= dt;
      if (p.checkT <= 0) { p.checkT = 0.5; if (blocked(_p.x + _p.dx * 1.5, _p.z + _p.dz * 1.5)) p.dir = -p.dir; }
      const k = Math.min(1, 3 * dt);
      p.x += (_p.x - p.x) * k; p.z += (_p.z - p.z) * k;
      ty = Math.atan2(_p.dx, _p.dz);
      p.act[p.cur].timeScale = p.speed / 1.0;
      if (rnd() < dt / 40) { p.state = 'idle'; p.t = 3 + rnd() * 6; play(p, rnd() < 0.5 ? 'Idle_Talking_Loop' : 'Idle_Loop'); }
    } else if (p.state === 'idle') {
      if (p.t <= 0 && p.walk >= 0) { p.state = 'walk'; play(p, p.formal ? 'Walk_Formal_Loop' : 'Walk_Loop'); }
    } else if (p.state === 'flee') {
      moveX = p.fx * 3.6; moveZ = p.fz * 3.6;
      if (blocked(p.x + p.fx * 1.2, p.z + p.fz * 1.2)) { p.fx = -p.fx; p.fz = -p.fz; }
      ty = Math.atan2(p.fx, p.fz);
      p.act.Jog_Fwd_Loop.timeScale = 3.6 / 5.6;
      if (p.t <= 0) { p.state = p.walk >= 0 ? 'walk' : 'idle'; p.t = 5; play(p, p.walk >= 0 ? 'Walk_Loop' : 'Idle_Loop'); }
    } else if (p.state === 'cheer') {
      ty = Math.atan2(dx, dz);
      if (p.t <= 0) { p.state = 'walk'; play(p, p.formal ? 'Walk_Formal_Loop' : 'Walk_Loop'); }
    } else if (p.state === 'down') {
      if (p.t <= 0) { p.state = 'idle'; p.t = 1.5; play(p, 'Idle_Loop', 0.6); }
    }
    p.x += moveX * dt; p.z += moveZ * dt;
    let dy = ty - p.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    p.yaw += dy * Math.min(1, 6 * dt);
    p.group.position.set(p.x, 0, p.z); p.group.rotation.y = p.yaw;
    p.group.visible = d < NEAR + 15;
    if (!p.group.visible) continue;
    p.mixer.update(dt);
    // look at the player when close
    if (p.head && d < 14 && p.state !== 'down') {
      let a = Math.atan2(dx, dz) - p.yaw; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI;
      p.head.rotateY(Math.max(-1.1, Math.min(1.1, a)) * 0.8);
    }
  }
}
