// Time attack course, timer and best-run ghost
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { sfx } from './sfx.js';
import { buildings, closestOnPoly, pointInPoly, queryBuildings, scene } from './world.js';
import { PIVOT_Y, character, hero } from './character.js';
import { ROPE_ATTACH_Y, _cp3, cam, clamp, last, mmCx, mmCz, mmg, player, popup, prevPos, renderPos, resetPlayer, score } from './game.js';

// ====================================================================
// Time attack: rings along Teheran-ro, timed on the physics clock, with a ghost of the best run
// ====================================================================
// Course: from Gangnam Station east along Teheran-ro (road centre line from the map data). Rings are
// spaced along it at swinging height, rising and dipping; the last one, near the ground, is the finish.
export const TA_PATH = [[40, -8], [62, -16], [98, -30], [160, -53], [234, -81], [306, -108], [388, -139], [461, -167], [565, -206], [700, -257], [771, -283], [829, -305]];
export const TA_KEY = 'gangnam_swing_ta', RING_R = 3.6, RING_HIT = 4.3;
export const taRings = [];
{
  const seg = [];
  let total = 0;
  for (let i = 0; i + 1 < TA_PATH.length; i++) {
    const [x0, z0] = TA_PATH[i], [x1, z1] = TA_PATH[i + 1], L = Math.hypot(x1 - x0, z1 - z0);
    seg.push({ x0, z0, ux: (x1 - x0) / L, uz: (z1 - z0) / L, L, s0: total }); total += L;
  }
  const at = s => { const g = seg.find(q => s <= q.s0 + q.L) || seg[seg.length - 1], d = s - g.s0; return { x: g.x0 + g.ux * d, z: g.z0 + g.uz * d, ux: g.ux, uz: g.uz }; };
  const clear = (x, y, z) => {
    for (const i of queryBuildings(x - 5, x + 5, z - 5, z + 5)) {
      const b = buildings[i];
      if (y - RING_R - 1 < b.h && (pointInPoly(b, x, z) || closestOnPoly(b, x, z).d < RING_R + 1)) return false;
    }
    return true;
  };
  const n = Math.floor((total - 40) / 70);
  for (let i = 1; i <= n + 1; i++) {
    const last = i === n + 1, p = at(last ? total - 8 : i * 70);
    let y = last ? 4.5 : 13 + 13 * (0.5 - 0.5 * Math.cos(i * 1.2)), x = p.x, z = p.z;
    for (const off of [0, 4, -4, 8, -8]) { if (clear(p.x - p.uz * off, y, p.z + p.ux * off)) { x = p.x - p.uz * off; z = p.z + p.ux * off; break; } }
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(RING_R, last ? 0.32 : 0.22, 8, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
    mesh.position.set(x, y, z); mesh.rotation.y = Math.atan2(p.ux, p.uz); mesh.visible = false; scene.add(mesh);
    taRings.push({ pos: mesh.position, mesh, last });
  }
}
export const taStart = new THREE.Vector3(TA_PATH[0][0], 0, TA_PATH[0][1]);
export const taStartYaw = Math.atan2(-(TA_PATH[1][0] - TA_PATH[0][0]), -(TA_PATH[1][1] - TA_PATH[0][1]));
// light beam under the next ring, so it can be found from far away
export const taBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1, true).translate(0, 0.5, 0),
  new THREE.MeshBasicMaterial({ color: 0xffd23d, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
taBeam.visible = false; scene.add(taBeam);

export const ta = { state: 'off', t: 0, count: 0, idx: 0, splits: [], rec: [], nextRec: 0, best: null };
try { const s = JSON.parse(localStorage.getItem(TA_KEY) || 'null'); if (s && s.time) ta.best = s; } catch (e) {}
export const fmtTime = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
export const taBestEl = document.getElementById('taBest'), taEl = document.getElementById('ta'), countEl = document.getElementById('count');
export const showBest = () => { taBestEl.textContent = ta.best ? `최고 기록 ${fmtTime(ta.best.time)}` : ''; };
showBest();

export function startTA() {
  resetPlayer();
  player.pos.copy(taStart); prevPos.copy(taStart); renderPos.copy(taStart);
  cam.yaw = taStartYaw; cam.pitch = 0.1;
  Object.assign(ta, { state: 'count', t: 0, count: 3, idx: 0, splits: [], rec: [], nextRec: 0 });
  ghost.i = 0;
  sfx.beep(false);
}
export function stopTA() { ta.state = 'off'; }
// every physics step
export function stepTA(dt) {
  if (ta.state === 'count') {
    player.pos.copy(taStart); player.vel.set(0, 0, 0); player.grounded = true;
    const before = Math.ceil(ta.count);
    ta.count -= dt;
    if (ta.count <= 0) { ta.state = 'run'; sfx.beep(true); }
    else if (Math.ceil(ta.count) !== before) sfx.beep(false);
    return;
  }
  if (ta.state !== 'run') return;
  ta.t += dt;
  const ring = taRings[ta.idx];
  _cp3.copy(player.pos).y += ROPE_ATTACH_Y;
  if (_cp3.distanceTo(ring.pos) > RING_HIT) return;
  ta.splits.push(ta.t);
  const ref = ta.best && ta.best.splits[ta.idx];
  const delta = ref ? ` (${ta.t - ref < 0 ? '−' : '+'}${Math.abs(ta.t - ref).toFixed(2)}초)` : '';
  ta.idx++;
  if (ta.idx < taRings.length) { sfx.ring(); popup(`링 ${ta.idx}/${taRings.length}${delta}`); return; }
  // finish
  ta.state = 'done'; sfx.finish();
  const better = !ta.best || ta.t < ta.best.time;
  popup(`완주! ${fmtTime(ta.t)}${better ? ' · 최고 기록!' : ' (최고 ' + fmtTime(ta.best.time) + ')'}`); score.popT = 4;
  if (better) {
    ta.best = { time: ta.t, splits: ta.splits.slice(), ghost: packGhost(ta.rec) };
    try { localStorage.setItem(TA_KEY, JSON.stringify(ta.best)); } catch (e) {}
    ghost.data = null; showBest();
  }
}

// ----- ghost: the body pose of the best run, sampled 20 times a second and replayed in sync -----
export const GHOST_BONES = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
                     'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r'];
export const GF = 8, GQ = (GHOST_BONES.length + 1) * 4;                    // per sample: t, body pos, pelvis pos | body quat + bone quats
export const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
export function recordTA() {                                               // every frame while running
  if (ta.state !== 'run' || !hero.ready || ta.t < ta.nextRec) return;
  ta.nextRec = ta.t + 0.05;
  const p = hero.bones.pelvis.position, c = character.position, q = character.quaternion, s = [ta.t, c.x, c.y, c.z, p.x, p.y, p.z, 0, q.x, q.y, q.z, q.w];
  for (const n of GHOST_BONES) { const bq = hero.bones[n].quaternion; s.push(bq.x, bq.y, bq.z, bq.w); }
  ta.rec.push(s);
}
export function packGhost(rec) {
  if (!rec.length) return null;
  const f = new Float32Array(rec.length * GF), q = new Int16Array(rec.length * GQ);
  rec.forEach((s, i) => { for (let k = 0; k < GF; k++) f[i * GF + k] = s[k]; for (let k = 0; k < GQ; k++) q[i * GQ + k] = Math.round(s[GF + k] * 32767); });
  return { n: rec.length, f: b64(f.buffer), q: b64(q.buffer) };
}
export const ghost = { root: null, group: null, bones: null, data: null, i: 0 };
export const _gq = new THREE.Quaternion(), _gq2 = new THREE.Quaternion();
export function updateGhost() {                                            // every frame
  const on = (ta.state === 'run' || ta.state === 'count') && ta.best && ta.best.ghost && hero.ready;
  if (ghost.group) ghost.group.visible = !!on;
  if (!on) return;
  if (!ghost.group) {
    ghost.root = cloneSkinned(hero.root);
    ghost.root.traverse(o => { if (o.isMesh) { o.material = new THREE.MeshBasicMaterial({ color: 0x8ff6ff, transparent: true, opacity: 0.3, depthWrite: false }); o.castShadow = false; } });
    ghost.bones = {}; ghost.root.traverse(o => { if (o.isBone) ghost.bones[o.name] = o; });
    const m = new THREE.Group(); m.position.y = -PIVOT_Y; m.add(ghost.root);
    ghost.group = new THREE.Group(); ghost.group.add(m); scene.add(ghost.group);
  }
  if (!ghost.data) { const g = ta.best.ghost; ghost.data = { n: g.n, f: new Float32Array(unb64(g.f)), q: new Int16Array(unb64(g.q)) }; ghost.i = 0; }
  const d = ghost.data, t = ta.t;
  while (ghost.i < d.n - 2 && d.f[(ghost.i + 1) * GF] <= t) ghost.i++;
  const i = ghost.i, j = Math.min(d.n - 1, i + 1), t0 = d.f[i * GF], t1 = d.f[j * GF], k = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0;
  const F = (n, c) => d.f[n * GF + c], Q = (n, c) => d.q[n * GQ + c] / 32767;
  ghost.group.position.set(F(i, 1) + (F(j, 1) - F(i, 1)) * k, F(i, 2) + (F(j, 2) - F(i, 2)) * k, F(i, 3) + (F(j, 3) - F(i, 3)) * k);
  const slerpTo = (target, o) => { _gq.set(Q(i, o), Q(i, o + 1), Q(i, o + 2), Q(i, o + 3)).normalize(); _gq2.set(Q(j, o), Q(j, o + 1), Q(j, o + 2), Q(j, o + 3)).normalize(); target.copy(_gq).slerp(_gq2, k); };
  slerpTo(ghost.group.quaternion, 0);
  GHOST_BONES.forEach((n, b) => slerpTo(ghost.bones[n].quaternion, 4 + b * 4));
  ghost.bones.pelvis.position.set(F(i, 4) + (F(j, 4) - F(i, 4)) * k, F(i, 5) + (F(j, 5) - F(i, 5)) * k, F(i, 6) + (F(j, 6) - F(i, 6)) * k);
}

export function updateTAView() {                                           // every frame: rings, beam, HUD
  const active = ta.state === 'count' || ta.state === 'run';
  taRings.forEach((r, i) => {
    r.mesh.visible = active && i >= ta.idx;
    const next = i === ta.idx;
    r.mesh.material.color.set(next ? (r.last ? 0x7dffa8 : 0xffd23d) : 0xffffff);
    r.mesh.material.opacity = next ? 0.95 : 0.3;
  });
  const nr = taRings[ta.idx];
  taBeam.visible = active && !!nr;
  if (taBeam.visible) { taBeam.position.set(nr.pos.x, 0, nr.pos.z); taBeam.scale.set(1, Math.max(0.1, nr.pos.y - RING_R), 1); }
  countEl.textContent = ta.state === 'count' ? String(Math.ceil(ta.count)) : ta.state === 'run' && ta.t < 0.8 ? 'GO!' : '';
  taEl.innerHTML = ta.state === 'off' ? '' :
    `타임 어택 ${fmtTime(ta.t)}<small>${ta.state === 'done' ? 'T 다시 하기 · R 그만두기' : `링 ${Math.min(ta.idx + 1, taRings.length)}/${taRings.length}`}${ta.best ? ' · 최고 ' + fmtTime(ta.best.time) : ''}</small>`;
}
export function drawTAMinimap(sc) {
  if (ta.state !== 'count' && ta.state !== 'run') return;
  for (let i = taRings.length - 1; i >= ta.idx; i--) {
    const r = taRings[i], x = (r.pos.x - mmCx) * sc + 180, z = (r.pos.z - mmCz) * sc + 180;
    mmg.fillStyle = i === ta.idx ? '#ffd23d' : 'rgba(255,255,255,0.7)';
    mmg.beginPath(); mmg.arc(x, z, i === ta.idx ? 5 : 2.5, 0, 6.283); mmg.fill();
  }
}
