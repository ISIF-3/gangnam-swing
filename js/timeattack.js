// Time attack on a route you draw yourself: open the map (T), click the points to pass in order from above,
// then race it. The route is shown in the city as a line on the ground with a light pillar on every
// checkpoint, an arrow at the top of the screen points to the next one, and each route keeps its own best
// time and a ghost of that run.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { sfx } from './sfx.js';
import { buildings, pointInPoly, queryBuildings, scene } from './world.js';
import { PIVOT_Y, character, hero } from './character.js';
import { cam, clamp, mmBase, mmToBase, mmPx, mmTo, mmg, player, popup, resetPlayer, score, state, startGame } from './game.js';

const CP_R = 9;                                                        // pass a checkpoint within 9 m (any height)
const STORE = 'gangnam_swing_ta2', ROUTE_KEY = 'gangnam_swing_route';
// default course: from Gangnam Station east along Teheran-ro
const PRESET = [[40, -8], [160, -53], [306, -108], [461, -167], [565, -206], [700, -257], [829, -305]];

export const route = { points: [] };
try { const r = JSON.parse(localStorage.getItem(ROUTE_KEY) || 'null'); if (Array.isArray(r) && r.length) route.points = r; } catch (e) {}
const routeKey = pts => pts.map(([x, z]) => `${Math.round(x)},${Math.round(z)}`).join(';');
let bests = {};
try { bests = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) {}
function saveBest(key, best) {
  bests[key] = { ...best, at: Date.now() };
  const keys = Object.keys(bests).sort((a, b) => bests[b].at - bests[a].at);
  for (const k of keys.slice(6)) delete bests[k];                      // keep the 6 most recent routes (ghosts take space)
  try { localStorage.setItem(STORE, JSON.stringify(bests)); } catch (e) { delete bests[key].ghost; try { localStorage.setItem(STORE, JSON.stringify(bests)); } catch (e2) {} }
}

export const ta = { state: 'off', t: 0, count: 0, idx: 0, splits: [], rec: [], nextRec: 0, best: null, key: '', cps: [] };
export const fmtTime = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const taBestEl = document.getElementById('taBest'), taEl = document.getElementById('ta'), countEl = document.getElementById('count'), navEl = document.getElementById('nav');
const pathLen = pts => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };

// ----- the route in the city -----
const routeGroup = new THREE.Group(); scene.add(routeGroup);
const lineMat = new THREE.MeshBasicMaterial({ color: 0xffd23d, transparent: true, opacity: 0.55, depthWrite: false });
const pillarGeo = new THREE.CylinderGeometry(1.0, 1.0, 140, 12, 1, true).translate(0, 70, 0);
const zoneGeo = new THREE.RingGeometry(CP_R - 0.6, CP_R, 48).rotateX(-Math.PI / 2);
function buildRouteMeshes() {
  routeGroup.clear();
  const pts = ta.cps;
  for (let i = 1; i < pts.length; i++) {                                 // flat ribbon on the ground along each leg
    const [x0, z0] = pts[i - 1], [x1, z1] = pts[i], L = Math.hypot(x1 - x0, z1 - z0);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.4, L).rotateX(-Math.PI / 2), lineMat);
    m.position.set((x0 + x1) / 2, 0.12, (z0 + z1) / 2); m.rotation.y = Math.atan2(x1 - x0, z1 - z0); m.renderOrder = 2;
    routeGroup.add(m);
  }
  pts.forEach(([x, z], i) => {
    if (i === 0) return;
    const last = i === pts.length - 1;
    const pillar = new THREE.Mesh(pillarGeo, new THREE.MeshBasicMaterial({ color: last ? 0x7dffa8 : 0xffd23d, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
    const zone = new THREE.Mesh(zoneGeo, new THREE.MeshBasicMaterial({ color: last ? 0x7dffa8 : 0xffd23d, transparent: true, opacity: 0.8, depthWrite: false }));
    pillar.position.set(x, 0, z); zone.position.set(x, 0.15, z);
    pillar.userData.cp = zone.userData.cp = i;
    routeGroup.add(pillar, zone);
  });
}
// ground height at a map point (roof if it is inside a building)
function groundAt(x, z) { let h = 0; for (const i of queryBuildings(x - 0.5, x + 0.5, z - 0.5, z + 0.5)) { const b = buildings[i]; if (b.h > h && pointInPoly(b, x, z)) h = b.h; } return h; }

export function startTA() {
  if (route.points.length < 2) { openPlanner(); return; }
  ta.cps = route.points.map(p => p.slice()); ta.key = routeKey(ta.cps); ta.best = bests[ta.key] || null;
  const [x0, z0] = ta.cps[0], [x1, z1] = ta.cps[1];
  const start = new THREE.Vector3(x0, groundAt(x0, z0), z0);
  resetPlayer(start);
  cam.yaw = Math.atan2(-(x1 - x0), -(z1 - z0)); cam.pitch = 0.1;
  Object.assign(ta, { state: 'count', t: 0, count: 3, idx: 1, splits: [], rec: [], nextRec: 0, start });
  ghost.i = 0; ghost.data = null;
  buildRouteMeshes();
  showBest();
  sfx.beep(false);
}
export function stopTA() { ta.state = 'off'; routeGroup.clear(); }
function showBest() {
  const b = bests[routeKey(route.points)];
  taBestEl.textContent = route.points.length >= 2 ? `현재 경로 ${(pathLen(route.points) / 1000).toFixed(2)}km${b ? ` · 최고 기록 ${fmtTime(b.time)}` : ''}` : '';
}
showBest();
// every physics step
export function stepTA(dt) {
  if (ta.state === 'count') {
    player.pos.copy(ta.start); player.vel.set(0, 0, 0); player.grounded = true;
    const before = Math.ceil(ta.count);
    ta.count -= dt;
    if (ta.count <= 0) { ta.state = 'run'; sfx.beep(true); }
    else if (Math.ceil(ta.count) !== before) sfx.beep(false);
    return;
  }
  if (ta.state !== 'run') return;
  ta.t += dt;
  const [cx, cz] = ta.cps[ta.idx];
  if (Math.hypot(player.pos.x - cx, player.pos.z - cz) > CP_R) return;
  ta.splits.push(ta.t);
  const ref = ta.best && ta.best.splits[ta.idx - 1];
  const delta = ref ? ` (${ta.t - ref < 0 ? '−' : '+'}${Math.abs(ta.t - ref).toFixed(2)}초)` : '';
  ta.idx++;
  if (ta.idx < ta.cps.length) { sfx.ring(); popup(`지점 ${ta.idx - 1}/${ta.cps.length - 1}${delta}`); return; }
  ta.state = 'done'; sfx.finish();
  const better = !ta.best || ta.t < ta.best.time;
  popup(`완주! ${fmtTime(ta.t)}${better ? ' · 최고 기록!' : ' (최고 ' + fmtTime(ta.best.time) + ')'}`); score.popT = 4;
  if (better) { ta.best = { time: ta.t, splits: ta.splits.slice(), ghost: packGhost(ta.rec) }; saveBest(ta.key, ta.best); ghost.data = null; showBest(); }
  routeGroup.clear();
}

// ----- route planner (map from above) -----
const routeEl = document.getElementById('route'), cv = document.getElementById('routeMap'), g = cv.getContext('2d'), info = document.getElementById('routeInfo');
const view = { cx: 0, cz: 0, span: 900 };
const toScreen = (x, z) => [(x - view.cx) / view.span * cv.width + cv.width / 2, (z - view.cz) / view.span * cv.height + cv.height / 2];
const toWorld = (sx, sy) => [(sx - cv.width / 2) / cv.width * view.span + view.cx, (sy - cv.height / 2) / cv.height * view.span + view.cz];
export function openPlanner() {
  state.planner = true; state.paused = true;
  document.body.classList.remove('nocursor');
  if (document.pointerLockElement) document.exitPointerLock();
  view.cx = player.pos.x; view.cz = player.pos.z; view.span = 900;
  routeEl.style.display = 'flex';
  drawPlanner();
}
function closePlanner(go) {
  routeEl.style.display = 'none';
  state.planner = false;
  try { localStorage.setItem(ROUTE_KEY, JSON.stringify(route.points)); } catch (e) {}
  showBest();
  if (go) startTA();
  startGame();
}
function drawPlanner() {
  const W = cv.width;
  g.fillStyle = '#20262e'; g.fillRect(0, 0, W, W);
  const [bx, bz] = mmToBase(view.cx, view.cz), half = view.span / 2 * mmPx;
  g.imageSmoothingEnabled = true;
  g.drawImage(mmBase, bx - half, bz - half, half * 2, half * 2, 0, 0, W, W);
  // scale bar
  const m100 = 100 / view.span * W;
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(16, W - 22, m100, 4); g.font = '14px sans-serif'; g.fillText('100 m', 16, W - 28);
  // route
  const pts = route.points.map(([x, z]) => toScreen(x, z));
  if (pts.length > 1) {
    g.strokeStyle = '#ffd23d'; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
  }
  pts.forEach(([x, y], i) => {
    const first = i === 0, last = i === pts.length - 1 && i > 0;
    g.fillStyle = first ? '#3fc1c9' : last ? '#7dffa8' : '#ffd23d';
    g.beginPath(); g.arc(x, y, first || last ? 11 : 9, 0, 6.283); g.fill();
    g.fillStyle = '#0b1620'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(first ? 'S' : last ? 'F' : String(i), x, y + 0.5);
  });
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  // player
  const [px, py] = toScreen(player.pos.x, player.pos.z);
  g.save(); g.translate(px, py); g.rotate(-cam.yaw); g.fillStyle = '#3fc1c9'; g.strokeStyle = '#0b1620'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, -12); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.fill(); g.stroke(); g.restore();
  const b = bests[routeKey(route.points)];
  info.textContent = route.points.length < 2 ? '지점을 2개 이상 찍으면 출발할 수 있어요.'
    : `지점 ${route.points.length - 1}개 · 길이 ${(pathLen(route.points) / 1000).toFixed(2)}km${b ? ` · 이 경로 최고 기록 ${fmtTime(b.time)}` : ' · 아직 기록 없음'}`;
  document.getElementById('routeGo').disabled = route.points.length < 2;
}
let drag = null;
const evPos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height]; };
cv.addEventListener('contextmenu', e => { e.preventDefault(); route.points.pop(); drawPlanner(); });
cv.addEventListener('mousedown', e => { if (e.button === 0) { const [x, y] = evPos(e); drag = { x, y, cx: view.cx, cz: view.cz, moved: false }; } });
window.addEventListener('mousemove', e => {
  if (!drag || routeEl.style.display !== 'flex') return;
  const [x, y] = evPos(e);
  if (Math.hypot(x - drag.x, y - drag.y) > 5) drag.moved = true;
  if (drag.moved) { view.cx = drag.cx - (x - drag.x) / cv.width * view.span; view.cz = drag.cz - (y - drag.y) / cv.height * view.span; drawPlanner(); }
});
window.addEventListener('mouseup', e => {
  if (!drag) return;
  if (!drag.moved && e.button === 0 && routeEl.style.display === 'flex') { const [x, y] = evPos(e); route.points.push(toWorld(x, y).map(v => Math.round(v * 10) / 10)); drawPlanner(); }
  drag = null;
});
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const [x, y] = evPos(e), [wx, wz] = toWorld(x, y);
  view.span = clamp(view.span * (e.deltaY > 0 ? 1.15 : 1 / 1.15), 120, 3200);
  const [nx, nz] = toWorld(x, y); view.cx += wx - nx; view.cz += wz - nz;            // zoom around the cursor
  drawPlanner();
}, { passive: false });
document.getElementById('routeUndo').addEventListener('click', () => { route.points.pop(); drawPlanner(); });
document.getElementById('routeClear').addEventListener('click', () => { route.points = []; drawPlanner(); });
document.getElementById('routePreset').addEventListener('click', () => { route.points = PRESET.map(p => p.slice()); view.cx = 430; view.cz = -150; view.span = 1100; drawPlanner(); });
document.getElementById('routeClose').addEventListener('click', () => closePlanner(false));
document.getElementById('routeGo').addEventListener('click', () => { if (route.points.length >= 2) closePlanner(true); });
window.addEventListener('keydown', e => { if (routeEl.style.display === 'flex' && e.code === 'Escape') closePlanner(false); });

// ----- ghost: the body pose of the best run, sampled 20 times a second and replayed in sync -----
export const GHOST_BONES = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
                     'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r'];
const GF = 8, GQ = (GHOST_BONES.length + 1) * 4;                    // per sample: t, body pos, pelvis pos | body quat + bone quats
const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
export function recordTA() {                                               // every frame while running
  if (ta.state !== 'run' || !hero.ready || ta.t < ta.nextRec) return;
  ta.nextRec = ta.t + 0.05;
  const p = hero.bones.pelvis.position, c = character.position, q = character.quaternion, s = [ta.t, c.x, c.y, c.z, p.x, p.y, p.z, 0, q.x, q.y, q.z, q.w];
  for (const n of GHOST_BONES) { const bq = hero.bones[n].quaternion; s.push(bq.x, bq.y, bq.z, bq.w); }
  ta.rec.push(s);
}
function packGhost(rec) {
  if (!rec.length) return null;
  const f = new Float32Array(rec.length * GF), q = new Int16Array(rec.length * GQ);
  rec.forEach((s, i) => { for (let k = 0; k < GF; k++) f[i * GF + k] = s[k]; for (let k = 0; k < GQ; k++) q[i * GQ + k] = Math.round(s[GF + k] * 32767); });
  return { n: rec.length, f: b64(f.buffer), q: b64(q.buffer) };
}
export const ghost = { root: null, group: null, bones: null, data: null, i: 0 };
const _gq = new THREE.Quaternion(), _gq2 = new THREE.Quaternion();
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
  if (!ghost.data) { const gd = ta.best.ghost; ghost.data = { n: gd.n, f: new Float32Array(unb64(gd.f)), q: new Int16Array(unb64(gd.q)) }; ghost.i = 0; }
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

// every frame: checkpoint highlights, HUD, direction arrow
export function updateTAView() {
  const active = ta.state === 'count' || ta.state === 'run';
  for (const m of routeGroup.children) {
    const cp = m.userData.cp;
    if (cp === undefined) continue;
    m.visible = active && cp >= ta.idx;
    const next = cp === ta.idx;
    m.material.opacity = m.geometry === pillarGeo ? (next ? 0.45 : 0.12) : (next ? 0.9 : 0.25);
  }
  countEl.textContent = ta.state === 'count' ? String(Math.ceil(ta.count)) : ta.state === 'run' && ta.t < 0.8 ? 'GO!' : '';
  const next = active ? ta.cps[ta.idx] : null;
  let dist = 0;
  if (next) {
    const dx = next[0] - player.pos.x, dz = next[1] - player.pos.z; dist = Math.hypot(dx, dz);
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
    navEl.style.display = 'block';
    navEl.style.transform = `rotate(${Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz)}rad)`;
  } else navEl.style.display = 'none';
  taEl.innerHTML = ta.state === 'off' ? '' :
    `타임 어택 ${fmtTime(ta.t)}<small>${ta.state === 'done' ? 'T 다시 하기 · R 그만두기' : `지점 ${Math.min(ta.idx, ta.cps.length - 1)}/${ta.cps.length - 1} · 다음까지 ${dist.toFixed(0)}m`}${ta.best ? ' · 최고 ' + fmtTime(ta.best.time) : ''}</small>`;
}
export function drawTAMinimap() {
  if (ta.state !== 'count' && ta.state !== 'run') return;
  const pts = ta.cps.map(([x, z]) => mmTo(x, z));
  mmg.strokeStyle = 'rgba(255,210,61,0.8)'; mmg.lineWidth = 2.5; mmg.beginPath();
  for (let i = Math.max(0, ta.idx - 1); i < pts.length; i++) (i === Math.max(0, ta.idx - 1) ? mmg.moveTo : mmg.lineTo).call(mmg, pts[i][0], pts[i][1]);
  mmg.stroke();
  for (let i = pts.length - 1; i >= ta.idx; i--) {
    mmg.fillStyle = i === ta.idx ? '#ffd23d' : i === pts.length - 1 ? '#7dffa8' : 'rgba(255,255,255,0.8)';
    mmg.beginPath(); mmg.arc(pts[i][0], pts[i][1], i === ta.idx ? 5 : 3, 0, 6.283); mmg.fill();
  }
}
