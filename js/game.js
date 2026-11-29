// Game: player state, ropes, physics, character posing, camera, HUD, score, coins, input and the main loop
import * as THREE from 'three';
import { DEFAULTS, S, saveSettings, sliderInputs } from './settings.js';
import { sfx } from './sfx.js';
import { DATA, SUN_DIR, buildings, camera, closestOnPoly, estimated, mulberry32, night, pointInPoly, queryBuildings, raycastCity, renderer, scene, sun, daytime, nextPhase, phaseName, clockText, updateDaytime, parks, benches, busStops } from './world.js';
import { cars, updateTraffic, stepTraffic, collideCars, raycastCars, carAnchor } from './traffic.js';
import { updatePeople, peopleNear, startle, peopleReady, deathClip } from './people.js';
import { ANKLE_Y, HIP_Y, LOCO, OUTFIT_DEFAULT, OUTFIT_KEY, PIVOT_Y, RATE_MAX, applyOutfit, armL, armR, character, head, hero, heroLoaded, legL, legR, model, outfit, solveIK, spine, wristL, wristR } from './character.js';
import { drawTAMinimap, ghost, recordTA, startTA, stepTA, stopTA, ta, route, openPlanner, updateGhost, updateTAView } from './timeattack.js';

// ====================================================================
// Game state
// ====================================================================
export const BODY_RADIUS = 0.38, STEP_UP = 0.4, ROPE_ATTACH_Y = 1.3;
export const player = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), grounded: true, facing: 0, walkPhase: 0, fwd: new THREE.Vector3(0, 0, -1),
                 fx: { roll: 0, crouch: 0 },                                   // landing animations (seconds left)
                 wall: { touch: false, nx: 0, nz: 0, since: 9, time: 0, mode: '', top: 0, push: 0 },   // wall contact: run / cling / climb / jump
                 hp: 100, hurtT: 9, dead: 0, car: null };     // health, seconds left lying down, car being ridden
export const cam = { yaw: 0, pitch: -0.12, mode: 'third', dist: 5.5, actualDist: 5.5 };
export const keys = {};
export const state = { paused: true, fallback: false, aimHit: null, aimInRange: false, mouseX: 0, mouseY: 0, mouseIn: false, tensionG: 0, shake: 0 };

export function findSpawn() {
  for (let r = 0; r < 200; r += 4) {
    for (let a = 0; a < 16; a++) {
      const x = r * Math.cos(a * Math.PI / 8), z = r * Math.sin(a * Math.PI / 8);
      let blocked = false;
      for (const i of queryBuildings(x - 2, x + 2, z - 2, z + 2)) {
        const b = buildings[i];
        if (pointInPoly(b, x, z) || closestOnPoly(b, x, z).d < 2) { blocked = true; break; }
      }
      if (!blocked) return new THREE.Vector3(x, 0, z);
      if (r === 0) break;
    }
  }
  return new THREE.Vector3(0, 0, 0);
}
export const SPAWN = findSpawn();
// physics runs at a fixed rate; visuals draw the body between the last two physics states
export const PHYS_DT = 1 / 240;
export let physAcc = 0;
export const prevPos = new THREE.Vector3(), renderPos = new THREE.Vector3();
export function resetPlayer(at) {
  const p = at || SPAWN;
  player.pos.copy(p); player.vel.set(0, 0, 0); player.grounded = true;
  prevPos.copy(p); renderPos.copy(p); physAcc = 0;
  player.hp = 100; player.hurtT = 9; player.dead = 0; player.car = null;
  player.wall.mode = '';
  cam.yaw = 0; cam.pitch = -0.12; player.facing = 0;
  player.fwd.set(0, 0, -1); character.quaternion.identity(); anim.qBase.identity();
  anim.prevGrounded = true; anim.dip = anim.dipV = 0; anim.prevV.set(0, 0, 0); anim.acc.set(0, 0, 0);
  player.fx.roll = player.fx.crouch = 0; Object.assign(player.wall, { touch: false, since: 9, time: 0, mode: '' });
  for (const r of Object.values(ropes)) { r.state = 'idle'; r.held = false; r.tension = r.tensionRaw = 0; unhookCar(r); }
  endCombo(false);
}

// ====================================================================
// Ropes
// ====================================================================
export const ropeGeo = new THREE.CylinderGeometry(0.016, 0.016, 1, 6, 1, true);
export const ropeMat = new THREE.MeshBasicMaterial({ color: 0xf4f8fa });
export const anchorGeo = new THREE.SphereGeometry(0.18, 10, 8);
// all rope pieces of both ropes are drawn as instances of one thin cylinder
export const ROPE_SAG_SEGS = 12, MAX_PIVOTS = 4;
export const ropeSegs = new THREE.InstancedMesh(ropeGeo, ropeMat, 2 * (ROPE_SAG_SEGS + MAX_PIVOTS));
ropeSegs.frustumCulled = false; ropeSegs.count = 0; scene.add(ropeSegs);
export function makeRope(side, wrist) {
  const dot = new THREE.Mesh(anchorGeo, ropeMat); dot.visible = false; scene.add(dot);
  return { side, wrist, dot, state: 'idle', held: false, hit: false, anchor: new THREE.Vector3(), launch: new THREE.Vector3(), dir: new THREE.Vector3(), tip: new THREE.Vector3(), tipDist: 0, targetDist: 0, len: 0, targetLen: 0,
           reeling: 0, tensionRaw: 0, tension: 0, tdir: new THREE.Vector3(),
           pivots: [], wrapCool: 0,     // pivots: building corners the rope is wrapped around (last = current swing center)
           car: null, carLocal: null }; // a car the rope is hooked to (the anchor moves with it)
}
export const ropes = { L: makeRope('L', wristL), R: makeRope('R', wristR) };
heroLoaded.then(() => { if (hero.ready) { ropes.L.wrist = hero.wrist.L; ropes.R.wrist = hero.wrist.R; } });   // fire from the skinned hands
export const swingCenter = r => r.pivots.length ? r.pivots[r.pivots.length - 1] : r.anchor;

export function camDir(out) {
  const cp = Math.cos(cam.pitch);
  return out.set(-Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), -Math.cos(cam.yaw) * cp);
}
export const _dir = new THREE.Vector3(), _o = new THREE.Vector3(), _w = new THREE.Vector3(), _chest = new THREE.Vector3();

export function computeAim() {
  camDir(_dir);
  const skip = cam.mode === 'third' ? cam.actualDist : 0;
  _o.copy(camera.position).addScaledVector(_dir, skip);
  let hit = raycastCity(_o, _dir, S.ropeRange + 30);
  // cars can be hooked too: whichever is nearer along the aim
  const ch = raycastCars(_o, _dir, hit ? hit.t : S.ropeRange + 30);
  if (ch) hit = ch;
  _chest.copy(player.pos).y += ROPE_ATTACH_Y;
  state.aimHit = hit;
  state.aimInRange = !!hit && hit.point.distanceTo(_chest) <= S.ropeRange;
  return hit;
}

export function fireRope(side) {
  const r = ropes[side];
  if (player.dead > 0) return;
  const hit = computeAim();
  r.wrist.getWorldPosition(_w);
  r.launch.copy(_w);
  unhookCar(r);
  if (hit && state.aimInRange) {
    r.hit = true; r.anchor.copy(hit.point).addScaledVector(hit.normal, 0.05);
    if (hit.car) { r.car = hit.car; r.carLocal = hit.local.clone(); hit.car.hooked++; }   // the anchor rides with the car
    r.dir.subVectors(r.anchor, _w); r.targetDist = r.dir.length(); r.dir.normalize();
  } else {
    r.hit = false;
    const aimPoint = _o.clone().addScaledVector(_dir, S.ropeRange);
    r.dir.subVectors(aimPoint, _w).normalize(); r.targetDist = S.ropeRange;
  }
  r.tipDist = 0; r.tip.copy(_w); r.state = 'flying'; r.held = true;
  sfx.shoot();
}
export function releaseRope(side) { ropes[side].held = false; }
export function unhookCar(r) { if (r.car) { r.car.hooked = Math.max(0, r.car.hooked - 1); r.car = null; } }

// Letting go while swinging upward gives a small boost along the motion (timing reward).
export function applyReleaseBoost(r) {
  const v = player.vel, sp = v.length();
  if (player.grounded || r.tension < 2 || v.y <= 0 || sp < 3 || S.releaseBoost <= 0) return;
  v.addScaledVector(v, (Math.min(6, sp * 0.12) * S.releaseBoost) / sp);
  v.y += 2.5 * S.releaseBoost;
  addStyle(60, '타이밍 가속'); bumpMult(0.25);
}

// Space while hanging: snap the rope in hard and let go -> slingshot toward / past the anchor.
export function yank() {
  const att = Object.values(ropes).filter(r => r.state === 'attached');
  if (!att.length) return false;
  const dir = new THREE.Vector3();
  _chest.copy(player.pos).y += ROPE_ATTACH_Y;
  for (const r of att) {
    dir.subVectors(swingCenter(r), _chest).normalize();
    const vr = player.vel.dot(dir);
    if (vr < 0) player.vel.addScaledVector(dir, -vr);      // cancel motion away from the anchor
    player.vel.addScaledVector(dir, S.yankPower / att.length);
    r.state = 'retracting'; r.held = false; r.tip.copy(r.anchor); r.tension = r.tensionRaw = 0;
  }
  player.vel.y += 3;
  if (player.grounded) { player.grounded = false; player.pos.y += 0.05; }
  state.shake = Math.max(state.shake, 0.3);
  sfx.yank();
  if (!player.grounded) addStyle(40, '잡아채기');
  return true;
}

// rope flight / attach / release: runs inside the fixed physics step so timing matches at any fps
export function stepRopes(dt) {
  for (const r of Object.values(ropes)) {
    if (r.car) {                                             // hooked to a car: the anchor moves with it
      if (r.state === 'idle' || r.state === 'retracting') unhookCar(r);
      else { carAnchor(r.car, r.carLocal, r.anchor); r.pivots.length = 0; }
    }
    if (r.state === 'flying') {
      if (r.car) { r.dir.subVectors(r.anchor, r.launch); r.targetDist = r.dir.length(); r.dir.normalize(); }
      if (!r.held) r.state = 'retracting';
      else {
        r.tipDist = Math.min(r.targetDist, r.tipDist + S.ropeSpeed * dt);
        r.tip.copy(r.launch).addScaledVector(r.dir, r.tipDist);
        if (r.tipDist >= r.targetDist) {
          if (r.hit) {
            r.state = 'attached'; r.tip.copy(r.anchor);
            _chest.copy(player.pos).y += ROPE_ATTACH_Y;
            r.len = Math.max(1.5, _chest.distanceTo(r.anchor));
            r.targetLen = Math.max(1.5, r.len * (1 - S.ropePull));
            r.pivots.length = 0; r.wrapCool = 0;
            sfx.attach();
            if (!player.grounded) { addStyle(25, ''); bumpMult(0.25); }
          } else r.state = 'retracting';
        }
      }
    } else if (r.state === 'attached') {
      if (!r.held) { applyReleaseBoost(r); sfx.release(); r.state = 'idle'; r.tension = r.tensionRaw = 0; }
      else r.tip.copy(r.anchor);
    }
  }
}
export function updateRopes(dt) {
  for (const r of Object.values(ropes)) {
    r.wrist.getWorldPosition(_w);
    if (r.state === 'retracting') {
      const d = r.tip.distanceTo(_w), stepD = Math.max(S.ropeSpeed * 1.5, 150) * dt;
      if (d <= stepD) r.state = 'idle';
      else r.tip.lerp(_w, stepD / d);
    }
  }
  // visuals: wrist -> current swing center as a sagging curve, then straight pieces over wrapped corners
  segCount = 0;
  for (const r of Object.values(ropes)) {
    r.dot.visible = r.state === 'attached';
    if (r.state === 'idle') continue;
    r.wrist.getWorldPosition(_w);
    const end = r.state === 'attached' ? swingCenter(r) : r.tip, d = _w.distanceTo(end);
    // slack -> sag depth of a parabola with the same arc length (arc ~ d + 8 s^2 / 3d)
    let slack = d * (r.state === 'flying' ? 0.004 : 0.03);
    if (r.state === 'attached') slack = Math.max(0, r.len - _sb.copy(renderPos).setY(renderPos.y + ROPE_ATTACH_Y).distanceTo(end));
    const sag = Math.min(d * 0.5, Math.sqrt((3 * d * slack) / 8));
    const thick = r.state === 'attached' ? 1 + Math.min(1, r.tension / 45) * 0.4 : 1;   // rope under heavy load looks a bit thicker
    for (let i = 0; i < ROPE_SAG_SEGS; i++) {
      const t0 = i / ROPE_SAG_SEGS, t1 = (i + 1) / ROPE_SAG_SEGS;
      _sa.lerpVectors(_w, end, t0); _sa.y -= 4 * sag * t0 * (1 - t0);
      _sb.lerpVectors(_w, end, t1); _sb.y -= 4 * sag * t1 * (1 - t1);
      drawSeg(_sa, _sb, thick);
    }
    if (r.state === 'attached') {
      for (let i = r.pivots.length - 1; i >= 0; i--) drawSeg(r.pivots[i], i ? r.pivots[i - 1] : r.anchor, thick);
      r.dot.position.copy(r.anchor);
    }
  }
  ropeSegs.count = segCount;
  ropeSegs.instanceMatrix.needsUpdate = true;
}
export const _sa = new THREE.Vector3(), _sb = new THREE.Vector3(), _sd = new THREE.Vector3(), _sc = new THREE.Vector3(), _sk = new THREE.Vector3(),
      _sq = new THREE.Quaternion(), _sm = new THREE.Matrix4();
export let segCount = 0;
export function drawSeg(a, b, thick) {
  _sd.subVectors(b, a);
  const L = _sd.length();
  if (L < 0.01) return;
  _sq.setFromUnitVectors(UP, _sd.divideScalar(L));
  ropeSegs.setMatrixAt(segCount++, _sm.compose(_sc.addVectors(a, b).multiplyScalar(0.5), _sq, _sk.set(thick, L, thick)));
}

// Rope wrap: if something blocks the line from the chest to the swing center, the rope catches on that
// building's nearest corner (or roof edge), which becomes the new swing center with the remaining length.
export const _wd = new THREE.Vector3();
export function updateWrap(r, chestPos, dt) {
  r.wrapCool -= dt;
  if (r.wrapCool > 0) return;
  const c = swingCenter(r);
  if (r.pivots.length) {
    const prev = r.pivots.length > 1 ? r.pivots[r.pivots.length - 2] : r.anchor;
    if (lineClear(chestPos, prev)) { const back = c.distanceTo(prev); r.len += back; r.targetLen += back; r.pivots.pop(); r.wrapCool = 0.1; return; }
  }
  if (r.pivots.length >= MAX_PIVOTS) return;
  _wd.subVectors(c, chestPos);
  const d = _wd.length();
  if (d < 2) return;
  const hit = raycastCity(chestPos, _wd.divideScalar(d), d - 0.4);
  if (!hit || hit.normal.y !== 0) return;
  const b = hit.b, p = hit.point;
  let best = Infinity, vx = 0, vz = 0;
  for (let i = 0; i < b.n; i++) {
    const dd = Math.hypot(b.pts[2 * i] - p.x, b.pts[2 * i + 1] - p.z);
    if (dd < best) { best = dd; vx = b.pts[2 * i]; vz = b.pts[2 * i + 1]; }
  }
  const piv = new THREE.Vector3();
  if (b.h - p.y < best) piv.set(p.x + hit.normal.x * 0.15, b.h + 0.15, p.z + hit.normal.z * 0.15);   // over the roof edge
  else {                                                                                            // around a vertical corner
    const ox = vx - (b.minX + b.maxX) / 2, oz = vz - (b.minZ + b.maxZ) / 2, ol = Math.hypot(ox, oz) || 1;
    piv.set(vx + (ox / ol) * 0.2, p.y, vz + (oz / ol) * 0.2);
  }
  const used = piv.distanceTo(c);
  if (used >= r.len - 1) return;
  r.len -= used; r.targetLen = Math.max(1.5, r.targetLen - used);
  r.pivots.push(piv); r.wrapCool = 0.1;
}
export function lineClear(a, b) {
  _wd.subVectors(b, a);
  const d = _wd.length();
  return d < 0.5 || !raycastCity(a, _wd.divideScalar(d), d - 0.3);
}

// ====================================================================
// Physics
// ====================================================================
export const UP = new THREE.Vector3(0, 1, 0);
export const _in = { x: 0, z: 0 };
export function moveInput() {
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
  let x = fx * f + rx * s, z = fz * f + rz * s;
  const l = Math.hypot(x, z); if (l > 1) { x /= l; z /= l; }
  if (player.dead > 0) x = z = 0;
  _in.x = x; _in.z = z;
  return _in;
}

export const _P = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3();
export const MAX_SPEED = 95, MIN_ROPE = 2.5, AUTO_REEL = 14;
export function physicsStep(dt) {
  const pos = player.pos, vel = player.vel;
  const input = moveInput();
  const attached = ropes.L.state === 'attached' || ropes.R.state === 'attached';
  const shift = !!(keys.ShiftLeft || keys.ShiftRight);
  const fx = player.fx, wall = player.wall;
  fx.roll = Math.max(0, fx.roll - dt); fx.crouch = Math.max(0, fx.crouch - dt);

  // health: down -> wait, then get up right where you fell (once on the ground); otherwise heal a while after the last hit
  player.hurtT += dt;
  if (player.dead > 0) {
    player.dead -= dt;
    if (player.dead <= 0) { if (player.grounded) respawn(); else player.dead = 0.01; }
  } else if (player.hurtT > 3) player.hp = Math.min(100, player.hp + 10 * dt);
  // riding a car roof: the car carries you along and turns you with it (your own velocity stays relative to it)
  if (player.car) {
    const c = player.car, dx = pos.x - c.px, dz = pos.z - c.pz, a = c.yaw - c.pyaw, ca = Math.cos(a), sa = Math.sin(a);
    pos.x = c.x + dx * ca + dz * sa; pos.z = c.z - dx * sa + dz * ca;
    cam.yaw += a;                                                   // the view turns with the car too
  }

  // Wall climb: push into a wall (on the ground, hold it a moment) to stick to it and climb with WASD.
  // It holds until you jump off (Space), reach the top (you vault over the edge) or lose the wall.
  const prevMode = wall.mode;
  wall.mode = '';
  if (player.grounded || attached) wall.time = 0;
  const into = -(input.x * wall.nx + input.z * wall.nz);       // how much the input points into the wall
  const touching = wall.since < 0.12 && !attached && !player.dead;
  if (touching && prevMode === 'climb' && wall.top - pos.y < 1.5 && into > 0.3) {
    vel.set(-wall.nx * 3.5, 7, -wall.nz * 3.5);                // top out: pull up and over the edge
    wall.push = 0; sfx.jump(); addStyle(20, '');
  } else if (touching && wall.top > pos.y + 0.6) {
    if (prevMode === 'climb' && !(player.grounded && into < -0.3)) wall.mode = 'climb';
    else if (into > 0.7) { wall.push += dt; if (!player.grounded || wall.push > 0.18) wall.mode = 'climb'; }
    else wall.push = 0;
  } else wall.push = 0;

  // Wall run / wall cling: airborne, touching a wall, pressing a move key that is not pointing away from it.
  // Fast along the wall -> run along it with little gravity; slow -> slide down slowly. Limited time per contact.
  const wantWall = !wall.mode && !player.grounded && !attached && wall.since < 0.05 && wall.time < WALL_TIME &&
                   (input.x || input.z) && input.x * wall.nx + input.z * wall.nz < 0.3;
  let gScale = 1;
  if (wall.mode === 'climb') {
    const tx = -wall.nz, tz = wall.nx, side = input.x * tx + input.z * tz;
    const sp = shift ? 6.5 : 4;
    vel.y = into * sp;
    vel.x = tx * side * sp * 0.8 - wall.nx * 2; vel.z = tz * side * sp * 0.8 - wall.nz * 2;   // and keep pressed to the wall
    gScale = 0; player.climbSpeed = Math.hypot(vel.y, side * sp * 0.8);
  } else if (wantWall) {
    const vn = vel.x * wall.nx + vel.z * wall.nz, along = Math.hypot(vel.x - wall.nx * vn, vel.z - wall.nz * vn);
    wall.mode = along > 7 ? 'run' : 'cling';
    gScale = wall.mode === 'run' ? 0.25 : 1;
    vel.x -= wall.nx * 4 * dt; vel.z -= wall.nz * 4 * dt;          // stay pressed against the wall
    wall.time += dt;
    if (wall.mode === 'run') addStyle(30 * dt, '');
  }

  // Dive (free flight only): hold Shift to tuck in and fall faster.
  // Only from a fresh Shift press in the air (holding Shift from sprinting into a jump does not dive),
  // only while falling, and only with real height below - a hop off the street is just a jump.
  if (player.grounded || attached || !shift) player.diveArmed = false;
  let diving = player.diveArmed && !wall.mode && vel.y < 0;
  if (diving && player.airMode !== 'dive') {
    let below = 0;
    for (const i of queryBuildings(pos.x - 0.1, pos.x + 0.1, pos.z - 0.1, pos.z + 0.1)) {
      const b = buildings[i];
      if (b.h <= pos.y && b.h > below && pointInPoly(b, pos.x, pos.z)) below = b.h;
    }
    diving = pos.y - below > 5;
  }
  player.airMode = diving ? 'dive' : '';
  if (player.airMode === 'dive') gScale = 1.8;

  vel.y -= S.gravity * gScale * dt;
  if (wall.mode === 'cling') vel.y = Math.max(vel.y, -2.5);
  if (wall.mode === 'run' && vel.y < -2) vel.y += (-2 - vel.y) * Math.min(1, 6 * dt);
  if (wall.mode === 'climb') { /* velocity set above */ }
  else if (player.grounded) {
    // rolling keeps its momentum; a hard landing (crouch) slows you down
    const speed = player.dead ? 0 : fx.crouch > 0 ? 1.5 : shift && !attached ? 15 : 7.5;
    const k = fx.roll > 0 ? 1 - Math.exp(-0.8 * dt) : 1 - Math.exp(-12 * dt);
    vel.x += (input.x * speed - vel.x) * k;
    vel.z += (input.z * speed - vel.z) * k;
  } else {
    const a = (attached ? 16 : 7) * S.airControl;
    vel.x += input.x * a * dt; vel.z += input.z * a * dt;
    const sp = vel.length();
    if (player.airMode !== 'dive') vel.multiplyScalar(Math.max(0, 1 - 0.0012 * sp * dt));   // diving body has little drag
  }

  const prevFeet = pos.y;
  // Continuous collision: at high speed one step can be longer than the body is wide, so first check
  // the path for a wall and stop at it instead of jumping through thin buildings.
  const stepLen = vel.length() * dt;
  let moved = false;
  if (stepLen > BODY_RADIUS * 0.5) {
    _P.copy(pos).y += 0.9; _t.copy(vel).divideScalar(stepLen / dt);
    const hit = raycastCity(_P, _t, stepLen + BODY_RADIUS);
    if (hit && hit.normal.y === 0) {
      pos.addScaledVector(_t, Math.max(0, hit.t - BODY_RADIUS));
      hitWall(hit.normal.x, hit.normal.z, hit.b.h);
      moved = true;
    }
  }
  if (!moved) pos.addScaledVector(vel, dt);

  // Rope shortening: automatic tension right after attaching, plus manual reel-in while Shift is held.
  // When the rope is taut, angular momentum about the anchor is conserved (r * v_t = const),
  // so reeling in makes the swing faster, like a skater pulling in their arms.
  for (const r of Object.values(ropes)) {
    r.reeling = 0;
    if (r.state !== 'attached') continue;
    let rate = 0, floor = r.targetLen;
    if (r.len > r.targetLen) rate = AUTO_REEL;
    if (shift) { rate = Math.max(rate, S.reelSpeed); floor = MIN_ROPE; }
    if (rate <= 0 || r.len <= floor) continue;
    const newLen = Math.max(floor, r.len - rate * dt);
    _P.copy(pos).y += ROPE_ATTACH_Y;
    _n.subVectors(_P, swingCenter(r));
    const dist = _n.length();
    if (dist > r.len - 0.2 && dist > 1e-3) {
      _n.divideScalar(dist);
      const vr = vel.dot(_n);
      _t.copy(vel).addScaledVector(_n, -vr);                 // tangential part
      vel.copy(_n).multiplyScalar(vr).addScaledVector(_t, r.len / newLen);
      // when the automatic take-up finishes, drop most of the inward speed so the swing
      // continues on a taut arc instead of the body flying inward and the rope going slack
      if (!shift && newLen <= r.targetLen + 1e-6) {
        const vr2 = vel.dot(_n);
        if (vr2 < 0) vel.addScaledVector(_n, -vr2 * 0.85);
      }
    }
    r.len = newLen; r.reeling = rate;
    if (shift) r.targetLen = Math.min(r.targetLen, newLen);
  }

  // rope constraints (two passes so two ropes settle together)
  for (let pass = 0; pass < 2; pass++) {
    for (const r of Object.values(ropes)) {
      if (r.state !== 'attached') continue;
      _P.copy(pos).y += ROPE_ATTACH_Y;
      _n.subVectors(_P, swingCenter(r));
      const dist = _n.length();
      if (dist <= r.len || dist < 1e-6) continue;
      _n.divideScalar(dist);
      // the rope does not stretch: hold the body exactly at rope length, remove outward speed
      pos.copy(swingCenter(r)).addScaledVector(_n, r.len); pos.y -= ROPE_ATTACH_Y;
      const want = -(r.reeling || 0);
      const vr = vel.dot(_n); if (vr > want) vel.addScaledVector(_n, want - vr);
    }
  }

  // ground / roofs
  let support = 0;
  const cand = [...queryBuildings(pos.x - 2, pos.x + 2, pos.z - 2, pos.z + 2)];
  for (const i of cand) {
    const b = buildings[i];
    if (b.h <= prevFeet + STEP_UP && b.h > support && pointInPoly(b, pos.x, pos.z)) support = b.h;
  }
  // cars: a roof under you is ground (and you ride along); hitting one from the side pushes you away
  const wasCar = player.car;
  const cr = collideCars(pos, vel, prevFeet, BODY_RADIUS);
  player.car = null;
  if (cr.roof > support && pos.y <= cr.roof) { support = cr.roof; player.car = cr.roofCar; }
  if (wasCar && !player.car) { vel.x += wasCar.vx; vel.z += wasCar.vz; }   // stepping or falling off keeps the car's speed
  if (cr.hit) carHitPlayer(cr);
  if (pos.y <= support) {
    if (!player.grounded) land(vel.y);
    pos.y = support; if (vel.y < 0) vel.y = 0; player.grounded = true;
  } else player.grounded = false;

  // walls
  wall.touch = false;
  let nearWall = Infinity;
  for (const i of cand) {
    const b = buildings[i];
    if (pos.y >= b.h - STEP_UP) continue;
    const inside = pointInPoly(b, pos.x, pos.z);
    const c = closestOnPoly(b, pos.x, pos.z);
    let nx, nz;
    if (inside) { nx = c.nx; nz = c.nz; }
    else if (c.d < BODY_RADIUS && c.d > 1e-6) { nx = (pos.x - c.x) / c.d; nz = (pos.z - c.z) / c.d; }
    else { nearWall = Math.min(nearWall, c.d); continue; }
    pos.x = c.x + nx * BODY_RADIUS; pos.z = c.z + nz * BODY_RADIUS;
    hitWall(nx, nz, b.h);
  }
  wall.since = wall.touch ? 0 : wall.since + dt;
  // flying fast right past a wall without touching it
  score.nearCool -= dt;
  if (!player.grounded && nearWall < 1.6 && vel.length() > 22 && score.nearCool <= 0) { addStyle(40, '아슬아슬'); score.nearCool = 0.8; }

  for (const r of Object.values(ropes)) if (r.state === 'attached') updateWrap(r, _P.copy(pos).setY(pos.y + ROPE_ATTACH_Y), dt);

  const LIM = 1600;
  pos.x = Math.max(-LIM, Math.min(LIM, pos.x)); pos.z = Math.max(-LIM, Math.min(LIM, pos.z));
  const sp = vel.length(); if (sp > MAX_SPEED) vel.multiplyScalar(MAX_SPEED / sp);

  // Rope tension (as acceleration, m/s^2) for each taut rope.
  // Radial balance on a circle: T - g_toward_anchor = v_t^2 / r  ->  T = v_t^2 / r - G * n.y
  // (n points from anchor to body; below the anchor n.y < 0, so gravity adds to the tension).
  for (const r of Object.values(ropes)) {
    r.tensionRaw = 0;
    if (r.state !== 'attached') continue;
    _P.copy(pos).y += ROPE_ATTACH_Y;
    _n.subVectors(_P, swingCenter(r));
    const dist = _n.length();
    // The rope never hangs loose: when the body moves toward the swing center (in the air or walking on
    // the ground) the launcher takes up the slack, so the rope is always taut. It never gets longer.
    if (dist < r.len - 0.02 && dist > MIN_ROPE) { r.len = dist; r.targetLen = Math.min(r.targetLen, dist); }
    if (dist < r.len - 0.05 || dist < 1e-3) continue;        // closer than the minimum length: pulls nothing
    _n.divideScalar(dist);
    const vr = vel.dot(_n), vt2 = Math.max(0, vel.lengthSq() - vr * vr);
    let T = vt2 / dist - S.gravity * _n.y;
    if (r.reeling) T += r.reeling * 1.5;
    r.tensionRaw = Math.min(Math.max(0, T), 120);
    r.tdir.copy(_n).negate();                                 // toward the anchor
  }
}

// Wall contact with outward normal (nx, nz). Gentle contact just stops the motion into the wall;
// a hard hit bounces off a little, shakes the camera and (very hard) breaks the combo.
export function hitWall(nx, nz, top = 0) {
  const vel = player.vel, wall = player.wall;
  wall.touch = true; wall.nx = nx; wall.nz = nz; wall.top = top;
  const vn = vel.x * nx + vel.z * nz;
  if (vn >= 0) return;
  const into = -vn;
  if (into > 16 && !player.grounded) {
    vel.x -= nx * vn * 1.3; vel.z -= nz * vn * 1.3;          // remove the inward speed + 30% bounce
    vel.x *= 0.75; vel.z *= 0.75;
    state.shake = Math.max(state.shake, Math.min(0.8, into / 45));
    sfx.bump(Math.min(1, (into - 16) / 20));
    damage((into - 18) * 0.9, '벽 충돌');                    // hurts (a little) instead of wiping the combo
  } else { vel.x -= nx * vn; vel.z -= nz * vn; }
}
// Touching down with vertical speed vy (< 0): a fast fall rolls forward if moving, otherwise crouches.
// A long fall hurts; rolling out of it takes most of the impact.
export function land(vy) {
  const v = player.vel, hs = Math.hypot(v.x, v.z), fx = player.fx;
  if (vy < -5) sfx.land(Math.min(1, (-vy - 5) / 25));
  if (vy > -14) return;
  const rolled = hs > 6 && !player.dead;
  if (rolled) { fx.roll = ROLL_TIME; v.x *= 0.85; v.z *= 0.85; addStyle(50, '구르기 착지'); sfx.roll(); }
  else fx.crouch = CROUCH_TIME;
  state.shake = Math.max(state.shake, Math.min(0.6, -vy / 60));
  if (player.pos.y < 1) startle(player.pos.x, player.pos.z, 12);   // people nearby run from the impact
  damage(rolled ? (-vy - 24) * 2.5 : (-vy - 17) * 3.5, '낙하');
}

// ----- health -----
const hurtEl = document.getElementById('hurt'), hpFill = document.getElementById('hpFill'), hpText = document.getElementById('hpText');
let hurtFlash = 0;
export function damage(amount, why) {
  if (player.dead > 0 || amount < 1) return;
  player.hp = Math.max(0, player.hp - amount); player.hurtT = 0;
  hurtFlash = Math.min(1, hurtFlash + 0.35 + amount / 60);
  sfx.hurt(Math.min(1, amount / 50));
  if (player.hp <= 0) die();
  else if (why) popup(`${why} -${Math.round(amount)}`);
}
function die() {
  player.dead = 3;                                            // seconds before getting up again
  endCombo(true);
  for (const s of ['L', 'R']) releaseRope(s);
  player.wall.mode = '';
  sfx.down();
  popup('쓰러졌어요… 잠시 후 다시 일어나요'); score.popT = 2.8;
}
function respawn() {
  const yaw = cam.yaw, pitch = cam.pitch, at = player.pos.clone();   // get up where you fell
  resetPlayer(at);
  cam.yaw = yaw; cam.pitch = pitch;
  hurtFlash = 0;
}
// hit by a car from the side: thrown off its path, hurt by the speed difference
function carHitPlayer(cr) {
  const rel = cr.rel;
  if (rel > 3) {
    player.vel.set(cr.car.vx + cr.nx * (4 + rel * 0.4), 3 + rel * 0.25, cr.car.vz + cr.nz * (4 + rel * 0.4));
    player.grounded = false; player.pos.y += 0.05;
    state.shake = Math.max(state.shake, Math.min(0.8, rel / 20));
    sfx.bump(Math.min(1, rel / 15)); sfx.honk();
    damage(rel * 1.2, '차에 치임');
    cr.car.brake = 2;
  }
}
function updateHealthView(dt) {
  hurtFlash = Math.max(0, hurtFlash - dt * 1.2);
  const low = player.hp < 30 && !player.dead ? 0.25 + 0.15 * Math.sin(performance.now() / 180) : 0;
  hurtEl.style.opacity = Math.max(hurtFlash, low, player.dead > 0 ? 0.6 : 0).toFixed(2);
  hpFill.style.width = player.hp.toFixed(1) + '%';
  hpText.textContent = Math.ceil(player.hp);
}
export const WALL_TIME = 1.6, ROLL_TIME = 0.55, CROUCH_TIME = 0.35;
export function jump() {
  const w = player.wall;
  if (player.dead > 0) return;
  if (w.mode === 'climb') {                                   // jump off the wall you are climbing
    player.vel.set(w.nx * 7, 6.5, w.nz * 7); w.mode = ''; w.push = 0; w.since = 9; sfx.jump();
    return;
  }
  if (player.grounded) {
    player.vel.y = 9; player.grounded = false; player.pos.y += 0.02; player.fx.roll = 0; sfx.jump();
    if (player.car) { player.vel.x += player.car.vx; player.vel.z += player.car.vz; player.car = null; }   // keep the car's speed
  }
  else if (w.since < 0.15 && w.time < WALL_TIME) {
    // wall jump: kick off the wall, up and away. Each jump uses up wall time, so climbing by
    // jumping is limited until you touch the ground or a rope again.
    player.vel.x += w.nx * 9; player.vel.z += w.nz * 9; player.vel.y = Math.max(player.vel.y, 0) + 8.5;
    w.time += 0.4; w.since = 9; sfx.jump(); sfx.release();
    addStyle(40, '벽 점프'); bumpMult(0.25);
  }
}

// ====================================================================
// Character pose / camera
// ====================================================================
export const X_AXIS = new THREE.Vector3(1, 0, 0);
export const _q = new THREE.Quaternion(), _wt = new THREE.Vector3(), _pole = new THREE.Vector3(), _sh = new THREE.Vector3();
export function wrapAngle(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }

export const _acc = new THREE.Vector3(), _up = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3(),
      _bk = new THREE.Vector3(), _lv = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _qBody = new THREE.Quaternion(),
      _qInv = new THREE.Quaternion(), _qLeg = new THREE.Quaternion();
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function updateCharacter(dt) {
  const v = player.vel, hs = Math.hypot(v.x, v.z), sp = v.length();

  // --- net rope pull (sum of tension vectors) ---
  _acc.set(0, 0, 0);
  for (const r of Object.values(ropes)) {
    r.tension += (r.tensionRaw - r.tension) * Math.min(1, 14 * dt);
    if (r.state === 'attached' && r.tension > 0.01) _acc.addScaledVector(r.tdir, r.tension);
  }
  const pull = _acc.length();
  state.tensionG = pull / 9.81;

  const fx = player.fx, wall = player.wall, W = anim.w;
  anim.t += dt;

  // --- which motion are we in? Every motion keeps a weight that eases toward 1 (active) or 0, and all
  // poses below are mixed by these weights, so switching motion cross-fades instead of snapping. ---
  const mode = player.dead > 0 ? (player.grounded ? 'ground' : 'air') : player.airMode === 'dive' ? 'dive' : wall.mode === 'climb' ? 'climb' : wall.mode ? 'wall'
             : player.grounded ? 'ground' : attachedAny() ? 'swing' : 'air';
  const rate = mode === 'ground' && !anim.prevGrounded ? 16 : 9;           // plant the feet quickly on landing
  for (const m of MODES) W[m] += ((m === mode ? 1 : 0) - W[m]) * (1 - Math.exp(-rate * dt));
  anim.roll += ((fx.roll > 0 ? 1 : 0) - anim.roll) * (1 - Math.exp(-(fx.roll > 0 ? 16 : 10) * dt));
  const gaitW = W.ground + W.wall, flyW = W.air + W.swing + W.climb;

  // landing: the hips dip and spring back up (a damped spring kicked by the fall speed)
  if (player.grounded && !anim.prevGrounded) anim.dipV += Math.min(3, Math.max(0, -anim.prevVy) * 0.11);
  anim.dipV += (-140 * anim.dip - 13 * anim.dipV) * dt;
  anim.dip = Math.max(-0.05, anim.dip + anim.dipV * dt);
  anim.prevGrounded = player.grounded; anim.prevVy = v.y;
  // smoothed acceleration: runners lean into speeding up and into turns
  if (dt > 0) { _tmp.subVectors(v, anim.prevV).divideScalar(dt); anim.acc.lerp(_tmp, 1 - Math.exp(-6 * dt)); }
  anim.prevV.copy(v);

  // --- target "up" axis of the body, mixed from each motion ---
  _up.set(0, 0, 0);
  const addUp = (w, x, y, z) => { if (w > 1e-3) _up.addScaledVector(_tmp.set(x, y, z).normalize(), w); };
  const gl = hero.ready ? 0.4 : 1;                                     // the mocap run already leans forward
  addUp(W.ground, clamp((anim.acc.x * 0.03 + v.x * 0.01) * gl, -0.35, 0.35), 1, clamp((anim.acc.z * 0.03 + v.z * 0.01) * gl, -0.35, 0.35));
  addUp(W.air, clamp(v.x * 0.02, -0.5, 0.5), 1, clamp(v.z * 0.02, -0.5, 0.5));       // free fall: lean into motion
  if (pull > 1.5) addUp(W.swing, _acc.x, _acc.y + 1.5, _acc.z);                   // hang along the rope
  else addUp(W.swing, clamp(v.x * 0.02, -0.5, 0.5), 1, clamp(v.z * 0.02, -0.5, 0.5));
  // lean out from the wall; running along it the body lies far over (~60 deg) so the feet tread the wall
  anim.wallRun += ((wall.mode === 'run' ? 1 : 0) - anim.wallRun) * (1 - Math.exp(-8 * dt));
  const wl = 0.45 + 1.25 * anim.wallRun;
  addUp(W.wall, wall.nx * wl, 1, wall.nz * wl);
  addUp(W.climb, 0, 1, 0);                                                        // climbing: upright against the wall
  // dive: tips over gradually toward head-first as the fall speeds up (upright at first, head-first by ~30 m/s)
  if (W.dive > 1e-3) { const k = clamp((sp - 6) / 24, 0, 1); _dv.copy(v).normalize().multiplyScalar(k).addScaledVector(UP, 1 - k); addUp(W.dive, _dv.x, _dv.y, _dv.z); }
  if (_up.lengthSq() < 0.01) _up.set(0, 1, 0).applyQuaternion(anim.qBase);
  _up.normalize();

  // --- target forward: direction of travel, kept perpendicular to the up axis ---
  const yawFwdX = -Math.sin(cam.yaw), yawFwdZ = -Math.cos(cam.yaw);
  if (mode === 'climb') _fw.set(-wall.nx, 0, -wall.nz);         // climbing: face the wall
  else if (mode === 'dive' && sp > 1) {                       // face the travel direction, then the ground as it tips over
    const k = clamp((sp - 6) / 24, 0, 1);
    _fw.set(v.x, 0, v.z).normalize().multiplyScalar(1 - k); _fw.y -= k;
  }
  else if (cam.mode === 'first') _fw.set(yawFwdX, 0, yawFwdZ);
  else if (player.grounded) { if (hs > 0.6) _fw.set(v.x, 0, v.z); else _fw.copy(player.fwd); }
  else if (sp > 1.5) _fw.copy(v);
  else _fw.copy(player.fwd);
  _fw.addScaledVector(_up, -_fw.dot(_up));
  if (_fw.lengthSq() < 0.02) { _fw.copy(player.fwd).addScaledVector(_up, -player.fwd.dot(_up)); }
  if (_fw.lengthSq() < 0.02) { _fw.set(yawFwdX, 0, yawFwdZ).addScaledVector(_up, -(yawFwdX * _up.x + yawFwdZ * _up.z)); }
  _fw.normalize();
  player.fwd.copy(_fw);

  // --- build body orientation (x = right, y = up, z = back) and follow it with some inertia ---
  _bk.copy(_fw).negate();
  _rt.crossVectors(_up, _bk).normalize();
  _bk.crossVectors(_rt, _up);
  _m4.makeBasis(_rt, _up, _bk);
  _qBody.setFromRotationMatrix(_m4);
  const turnRate = W.ground * (cam.mode === 'first' ? 30 : 12) + (W.air + W.swing + W.wall) * 5.5 + W.dive * 4 + W.climb * 10;
  anim.qBase.slerp(_qBody, 1 - Math.exp(-turnRate * dt));
  // forward roll on a hard landing: one full turn around the right axis on top of the normal orientation
  const rollAngle = fx.roll > 0 && !hero.ready ? -2 * Math.PI * (1 - fx.roll / ROLL_TIME) : 0;   // the mocap roll turns over by itself
  character.quaternion.copy(anim.qBase).multiply(_q.setFromAxisAngle(X_AXIS, rollAngle));

  // --- gait (walk -> run): stance foot glued to the ground sliding back under the body, swing foot lifted
  // and brought forward; stride, cadence, bounce and arm pump all grow smoothly with speed ---
  const gs = hs, moveF = Math.min(1, gs / 1.2);
  anim.run += (clamp((gs - 3) / 3, 0, 1) - anim.run) * (1 - Math.exp(-4 * dt));
  // cadence is set so the planted foot moves back exactly as fast as the body moves forward (no skating),
  // up to a sprinter's ~2.6 strides/s; running lowers the hips so the knees stay a little bent
  const run = anim.run, A = Math.min(0.44, 0.25 + 0.06 * gs) * moveF, duty = 0.62 - 0.29 * run;
  if (gaitW > 0.01 && gs > 0.05) anim.phase = (anim.phase + Math.min(2.8, (gs * duty) / (2 * Math.max(A, 0.1))) * dt) % 1;
  const lift = (0.1 + 0.16 * run) * moveF;
  const bob = (0.012 + 0.04 * run) * moveF * (0.5 + 0.5 * Math.cos(4 * Math.PI * (anim.phase - duty / 2))) * gaitW;
  const groundY = anim.dip + bob + 0.1 * run * moveF * gaitW;             // ground height in body space

  // body height: lowered by landing dip and running bounce; balled up around the hips while rolling
  // (the mocap body brings its own bounce, landing and roll, so it just stands on the ground)
  character.position.copy(renderPos).y += PIVOT_Y + (hero.ready ? 0 : (0.5 - PIVOT_Y) * anim.roll);
  // leaning far over on a wall run, the chest moves out from the wall so the feet (not the hips) touch it
  const wallOut = W.wall * anim.wallRun * 0.7 - W.climb * 0.12;                 // climbing: chest close to the wall
  character.position.x += wall.nx * wallOut; character.position.z += wall.nz * wallOut;
  model.position.y = hero.ready ? -PIVOT_Y : (-PIVOT_Y - groundY) * (1 - anim.roll) - (HIP_Y - 0.05) * anim.roll;
  character.updateMatrixWorld(true);

  _qInv.copy(character.quaternion).invert();
  _lv.copy(v).applyQuaternion(_qInv);                         // velocity in body space (-z = forward)
  const trail = clamp(_lv.z * 0.03, -1.1, 1.1), spread = clamp(-_lv.x * 0.02, -0.5, 0.5);
  const tuck = mode === 'air' && v.y > 3 ? 1 : 0;              // knees up while rising freely

  // --- legs: mix each motion's ankle target, then IK ---
  const legZ = {};
  for (const [leg, side, off] of [[legL, -1, 0], [legR, 1, 0.5]]) {
    _blend.set(0, 0, 0);
    if (gaitW > 1e-3) _blend.addScaledVector(gaitFoot((anim.phase + off) % 1, A, duty, lift, run, side, groundY), gaitW);
    if (flyW > 1e-3) {
      // flying: legs trail behind the motion (drag); straighter under strong pull
      const th = trail + (side < 0 ? 0.3 : -0.18) * (pull > 15 ? 0.35 : 1);
      const reach = (leg.L1 + leg.L2) * (pull > 15 ? 0.97 : 0.86 - 0.24 * tuck);
      _blend.addScaledVector(_tmp.set(side * 0.13 + spread, HIP_Y - 0.02 - Math.cos(th) * reach, -Math.sin(th) * reach), flyW);
    }
    if (W.dive > 1e-3) _blend.addScaledVector(_tmp.set(side * 0.06, HIP_Y - 0.86, 0.03), W.dive);   // legs together, pointed
    _blend.divideScalar(gaitW + flyW + W.dive || 1);
    _blend.lerp(_tmp.set(side * 0.13, HIP_Y - 0.32, -0.32), anim.roll);                           // tucked for the roll
    legZ[side] = _blend.z;
    leg.cur.lerp(_blend, 1 - Math.exp(-60 * dt));
    _pole.set(0, 0.15, -1).transformDirection(model.matrixWorld);          // knees bend forward
    solveIK(leg, model.localToWorld(_wt.copy(leg.cur)), _pole);
    // foot: level with the ground when standing, with the body otherwise
    _q.setFromAxisAngle(UP, Math.atan2(-player.fwd.x, -player.fwd.z));
    _qLeg.copy(character.quaternion).slerp(_q, W.ground * (1 - anim.roll));
    leg.mid.getWorldQuaternion(_q).invert();
    leg.end.quaternion.copy(_q).multiply(_qLeg);
  }

  // --- arms: mix each motion's hand target; a rope arm fades into reaching along its rope ---
  const armZ = {};
  for (const [arm, rope, side] of [[armL, ropes.L, -1], [armR, ropes.R, 1]]) {
    _blend.set(0, 0, 0);
    if (gaitW > 1e-3) {
      // swing opposite to the same-side leg; running: elbows bent ~90 deg, hands pump higher in front
      const z = 0.35 * Math.tanh((-legZ[side] * (0.55 + 0.2 * run)) / 0.35);              // soft limit, no kinks
      _blend.addScaledVector(_tmp.set(side * (0.29 - 0.06 * run), 0.9 + run * (0.12 + 0.1 * Math.tanh(-z / 0.3)), z), gaitW);
    }
    if (flyW > 1e-3) _blend.addScaledVector(_tmp.set(side * 0.78, 1.42, clamp(0.12 + _lv.z * 0.01, -0.3, 0.4)), flyW);  // out for balance
    if (W.dive > 1e-3) _blend.addScaledVector(_tmp.set(side * 0.2, 1.0, 0.14), W.dive);              // pinned back along the body
    _blend.divideScalar(gaitW + flyW + W.dive || 1);
    _blend.lerp(_tmp.set(side * 0.2, HIP_Y - 0.05, -0.42), anim.roll);                              // hugging the knees
    armZ[side] = _blend.z;
    const rw = anim.rope[rope.side] += ((rope.state !== 'idle' ? 1 : 0) - anim.rope[rope.side]) * (1 - Math.exp(-(rope.state !== 'idle' ? 18 : 7) * dt));
    const ropeTgt = anim.ropeTgt[rope.side];
    if (rope.state !== 'idle') {
      arm.root.getWorldPosition(_sh);
      _wt.subVectors(rope.state === 'attached' ? swingCenter(rope) : rope.tip, _sh).normalize().multiplyScalar((arm.L1 + arm.L2) * 0.97).add(_sh);
      ropeTgt.copy(model.worldToLocal(_wt));                // remembered, so the arm eases down from here after letting go
    }
    if (rw > 1e-3) {
      // turn the arm around the shoulder (direction and reach blended separately): sliding the hand target
      // in a straight line from "up along the rope" to "down by the hip" would pass through the shoulder
      // and flip the elbow
      model.worldToLocal(arm.root.getWorldPosition(_sh));
      const d0 = _blend.sub(_sh).length(), d1 = _wt.subVectors(ropeTgt, _sh).length();
      _blend.divideScalar(d0 || 1); _wt.divideScalar(d1 || 1);
      _blend.applyQuaternion(_q.setFromUnitVectors(_blend, _wt).slerp(_qId, 1 - rw)).multiplyScalar(d0 + (d1 - d0) * rw).add(_sh);
    }
    arm.cur.lerp(_blend, 1 - Math.exp(-30 * dt));
    _pole.set(side * 0.4, -0.4, 1).transformDirection(model.matrixWorld);  // elbows bend back and out
    solveIK(arm, model.localToWorld(_wt.copy(arm.cur)), _pole);
  }

  // --- spine: posture per motion, shoulders counter-twist against the hips when running, breathing at rest ---
  const lean = W.ground * (0.04 + 0.18 * run * moveF) + W.wall * 0.15 - W.swing * 0.08 + anim.roll * 0.7 + anim.dip * 0.8;
  spine.rotation.x = -lean + 0.012 * Math.sin(anim.t * 1.8) * W.ground * (1 - moveF);
  spine.rotation.y = 0.25 * Math.tanh((0.5 * ((armZ[-1] || 0) - (armZ[1] || 0)) * run * gaitW) / 0.25);
  // head: steady (undoes the spine motion) and turns toward where the camera looks
  const bodyYaw = Math.atan2(-player.fwd.x, -player.fwd.z);
  head.rotation.set(clamp(cam.pitch, -0.5, 0.5) * 0.6 + lean * 0.7,
                    clamp(wrapAngle(cam.yaw - bodyYaw), -0.9, 0.9) * (0.5 + 0.5 * W.ground) - spine.rotation.y, 0);
  head.visible = cam.mode !== 'first';
  if (hero.ready) poseHero(dt, gs, moveF, W.wall * 0.15 - W.swing * 0.08,
                           clamp(cam.pitch, -0.5, 0.5) * 0.6, clamp(wrapAngle(cam.yaw - bodyYaw), -0.9, 0.9) * (0.5 + 0.5 * W.ground));
  character.updateMatrixWorld(true);
}

// ----- mocap body pose: clip weights from the motion weights above, then game-specific layers -----
export const _hS = new THREE.Vector3(), _hE = new THREE.Vector3(), _hH = new THREE.Vector3(), _hG = new THREE.Vector3(), _hD = new THREE.Vector3(),
      _hN = new THREE.Vector3(), _hA = new THREE.Vector3(), _hB = new THREE.Vector3(), _hT = new THREE.Vector3(),
      _hQ = new THREE.Quaternion(), _hQ2 = new THREE.Quaternion(), _hQu = new THREE.Quaternion(), _hQl = new THREE.Quaternion();
// world-space rotation `q` applied to `bone`
export function rotateBone(bone, q) {
  bone.getWorldQuaternion(_hQ2).premultiply(q);
  bone.parent.getWorldQuaternion(_hQ).invert();
  bone.quaternion.copy(_hQ).multiply(_hQ2);
  bone.updateMatrixWorld(true);
}
// two-bone IK on the mocap arm, mixed over the animated pose by weight w
export function heroArmIK(a, target, pole, w) {
  if (w < 1e-3) return;
  _hQu.copy(a.up.quaternion); _hQl.copy(a.lo.quaternion);
  a.up.getWorldPosition(_hS); a.lo.getWorldPosition(_hE); a.hand.getWorldPosition(_hH);
  const l1 = _hS.distanceTo(_hE), l2 = _hE.distanceTo(_hH);
  _hD.subVectors(target, _hS);
  let dist = _hD.length(); if (dist < 1e-4) return;
  _hD.divideScalar(dist);
  dist = clamp(dist, Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.999);
  const A = Math.acos(clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1));
  _hN.copy(pole).addScaledVector(_hD, -pole.dot(_hD));
  if (_hN.lengthSq() < 1e-6) _hN.set(0, 1, 0).addScaledVector(_hD, -_hD.y);
  _hN.normalize();
  _hG.copy(_hD).multiplyScalar(Math.cos(A)).addScaledVector(_hN, Math.sin(A)).multiplyScalar(l1);   // new elbow, from the shoulder
  rotateBone(a.up, _hQ.setFromUnitVectors(_hA.subVectors(_hE, _hS).normalize(), _hG.normalize()));
  a.lo.getWorldPosition(_hE); a.hand.getWorldPosition(_hH);
  _hG.copy(_hS).addScaledVector(_hD, dist);                                                         // wrist goal
  rotateBone(a.lo, _hQ.setFromUnitVectors(_hA.subVectors(_hH, _hE).normalize(), _hB.subVectors(_hG, _hE).normalize()));
  if (w < 1) {
    _hQ.copy(a.up.quaternion); a.up.quaternion.copy(_hQu).slerp(_hQ, w);
    _hQ.copy(a.lo.quaternion); a.lo.quaternion.copy(_hQl).slerp(_hQ, w);
    a.up.updateMatrixWorld(true);
  }
}
export function poseHero(dt, gs, moveF, lean, headPitch, headYaw) {
  const W = anim.w, fx = player.fx, act = hero.act, v = player.vel;
  hero.t += dt;
  // takeoff / touchdown timers for the jump and landing clips
  if (player.grounded) {
    if (hero.airT > 0.2 && fx.roll <= 0 && hero.vy < -4) { hero.landT = 0; hero.landK = clamp((-hero.vy - 4) / 10, 0.35, 1); }
    hero.airT = 0; hero.jumped = v.y > 1.5;
  } else {
    if (hero.airT === 0) hero.jumped = v.y > 1.5;
    hero.airT += dt;
  }
  hero.landT += dt; hero.vy = v.y;
  // locomotion: speed picks the two neighbouring clips; one shared phase keeps their footfalls in step
  hero.sp += (gs - hero.sp) * (1 - Math.exp(-8 * dt));
  const s = hero.sp, lw = [0, 0, 0, 0];
  let i = 0; while (i < 3 && s >= LOCO[i + 1][1]) i++;
  if (i === 3) lw[3] = 1;
  else { const f = (s - LOCO[i][1]) / (LOCO[i + 1][1] - LOCO[i][1]); lw[i] = 1 - f; lw[i + 1] = f; }
  let rate = 0, rw = 0;
  // playback speeds up with the run (up to 1.45x); past that the sprint stride lengthens instead (below)
  for (let j = 1; j < 4; j++) if (lw[j] > 0) { rate += lw[j] * Math.min(RATE_MAX, s / LOCO[j][1]) / hero.clips[LOCO[j][0]].duration; rw += lw[j]; }
  const ph0 = hero.phase;
  if (rw > 0) hero.phase = (hero.phase + rate / rw * dt) % 1;
  // footsteps: the left foot plants at phase 0, the right at 0.5
  if (player.grounded && fx.roll <= 0 && s > 0.6 && (hero.phase < ph0 || (ph0 < 0.5 && hero.phase >= 0.5))) sfx.step(clamp(s / 10, 0, 1));
  // mix: roll > landing > (locomotion vs. air)
  const loco = W.ground + W.wall, air = W.air + W.swing + W.dive + W.climb, sum = loco + air || 1;
  const roll = anim.roll;
  const landW = (1 - roll) * hero.landK * (1 - 0.7 * moveF) * clamp(1 - (hero.landT - 0.45) / 0.25, 0, 1);
  const rest = 1 - roll - landW, startW = hero.jumped ? clamp((1 - hero.airT) / 0.3, 0, 1) : 0;
  // knocked out: everything fades into the fall-down clip
  hero.deadW = (hero.deadW || 0) + ((player.dead > 0 && act.Death01 ? 1 : 0) - (hero.deadW || 0)) * (1 - Math.exp(-8 * dt));
  const alive = 1 - hero.deadW;
  const set = (name, w, t) => { const a = act[name]; a.setEffectiveWeight(w * alive); a.time = Math.min(t, a.getClip().duration * 0.999); };
  if (act.Death01) { act.Death01.setEffectiveWeight(hero.deadW); act.Death01.time = Math.min(act.Death01.getClip().duration * 0.999, Math.max(0, 3 - player.dead) * 1.1); }
  for (let j = 0; j < 4; j++) {
    const d = hero.clips[LOCO[j][0]].duration;
    set(LOCO[j][0], rest * loco / sum * lw[j], j === 0 ? hero.t % d : ((hero.phase + LOCO[j][2]) % 1) * d);
  }
  set('Jump_Start', rest * air / sum * startW, 0.2 + hero.airT);
  set('Jump_Loop', rest * air / sum * (1 - startW), hero.t % hero.clips.Jump_Loop.duration);
  set('Jump_Land', landW, hero.landT * 1.5);
  set('Roll', roll, (0.28 + 0.6 * clamp(1 - fx.roll / ROLL_TIME, 0, 1)) * hero.clips.Roll.duration);   // from hands-down to standing
  hero.mixer.update(0);
  const b = hero.bones;
  // faster than the sprint clip can step: swing the thighs further (extrapolated from standing) so each
  // stride covers the ground the body moves and the planted foot does not skate
  const stride = lw[3] * rest * loco / sum * (Math.max(1, s / (LOCO[3][1] * RATE_MAX)) - 1);
  if (stride > 1e-3) for (const n of ['thigh_l', 'thigh_r']) b[n].quaternion.copy(_hQ.copy(hero.bind[n]).slerp(b[n].quaternion, 1 + 1.3 * stride));
  // dive: legs straighten and close up
  if (W.dive > 1e-3) for (const n in hero.bind) b[n].quaternion.slerp(hero.bind[n], W.dive * 0.85);
  // hands close into a fist around a rope while it is out
  for (const side of ['L', 'R']) {
    const w = anim.rope[side];
    if (w > 1e-3) for (const g of hero.grip[side]) g.bone.quaternion.slerp(g.q, w);
  }
  hero.root.updateMatrixWorld(true);
  // posture on top of the clip: lean off a wall, hang back a little on the rope
  _hA.set(1, 0, 0).applyQuaternion(character.quaternion);
  // swing legs, following the arc (by vertical speed, so reeling and pulls count too): trailing with bent
  // knees on the way down, kicking forward through the bottom, knees tucked up while rising
  const sp = v.length(), tgtP = clamp(v.y / Math.max(5, 0.45 * sp), -1, 1);
  const tgtK = attachedAny() ? clamp((sp - 3) / 6, 0, 1) : 0;
  hero.swP += (tgtP - hero.swP) * (1 - Math.exp(-6 * dt));
  hero.swK += (tgtK * W.swing * (1 - roll) - hero.swK) * (1 - Math.exp(-5 * dt));
  if (hero.swK > 1e-3) {
    const p = hero.swP, sm = (a, c, x) => { const t = clamp((x - a) / (c - a), 0, 1); return t * t * (3 - 2 * t); };
    const hip = -0.2 + 0.75 * sm(-0.6, 0.05, p) + 0.55 * sm(0.15, 0.8, p);
    const knee = 0.45 - 0.3 * sm(-0.6, -0.05, p) + 1.15 * sm(0.15, 0.8, p);
    for (const [s, off] of [['l', 0], ['r', 1]]) {               // right leg a little more bent: relaxed, not mirrored
      rotateBone(b['thigh_' + s], _hQ.setFromAxisAngle(_hA, (hip + 0.12 * off) * hero.swK));
      rotateBone(b['calf_' + s], _hQ.setFromAxisAngle(_hA, -(knee + 0.2 * off) * hero.swK));
    }
  }
  if (Math.abs(lean) > 1e-3) rotateBone(b.spine_01, _hQ.setFromAxisAngle(_hA, -lean));
  // climbing: hands reach hand over hand up the wall, knees step up alternately and point out to the sides
  if (W.climb > 1e-3 && alive > 0.5) {
    const wall = player.wall, cw = W.climb;
    hero.climbPh = ((hero.climbPh || 0) + (player.wall.mode === 'climb' ? (player.climbSpeed || 0) : 0) * dt / 0.9) % 1;
    const ph = hero.climbPh * Math.PI * 2;
    _hN.set(0, 0, -1).applyQuaternion(character.quaternion);                               // body forward (into the wall)
    for (const [s, side, off] of [['l', -1, 0], ['r', 1, Math.PI]]) {
      const k = Math.sin(ph + off);
      rotateBone(b['thigh_' + s], _hQ.setFromAxisAngle(_hA, (0.55 + 0.4 * k) * cw));
      rotateBone(b['thigh_' + s], _hQ.setFromAxisAngle(_hN, -side * 0.35 * cw));
      rotateBone(b['calf_' + s], _hQ.setFromAxisAngle(_hA, -(1.0 + 0.45 * k) * cw));
    }
    for (const side of ['L', 'R']) {
      const a = hero.arms[side], k = Math.sin(ph + (side === 'L' ? Math.PI : 0));
      _hT.set(renderPos.x - wall.nx * (BODY_RADIUS - 0.08), renderPos.y + 1.7 + 0.24 * k, renderPos.z - wall.nz * (BODY_RADIUS - 0.08)).addScaledVector(_hA, a.side * 0.28);
      _hB.copy(_hA).multiplyScalar(a.side * 0.6).add(_hD.set(wall.nx * 0.4, -1, wall.nz * 0.4));   // elbows down and out
      heroArmIK(a, _hT, _hB, cw * (1 - anim.rope[side]));
    }
  }
  // arms: pinned back in a dive, reaching along the rope while it is out
  for (const side of ['L', 'R']) {
    const a = hero.arms[side], rope = ropes[side];
    _hB.set(a.side * 0.3, 0, 1).applyQuaternion(character.quaternion);                     // elbows bend back
    heroArmIK(a, model.localToWorld(_hT.set(a.side * 0.24, 0.98, 0.12)), _hB, W.dive);
    if (rope.state !== 'idle') {
      a.up.getWorldPosition(_hS);
      _hD.subVectors(rope.state === 'attached' ? swingCenter(rope) : rope.tip, _hS).normalize();
      hero.ropeDir[side].copy(_hD).applyQuaternion(_hQ.copy(character.quaternion).invert());   // remembered for letting go
    }
    const w = anim.rope[side];
    if (w > 1e-3) {
      a.up.getWorldPosition(_hS);
      _hG.copy(hero.ropeDir[side]).applyQuaternion(character.quaternion).multiplyScalar(0.48).add(_hS);
      _hB.set(a.side * 0.4, -0.4, 1).applyQuaternion(character.quaternion);              // elbows bend back and out
      heroArmIK(a, _hG, _hB, w);
    }
  }
  // head turns toward where the camera looks; hidden in first person
  _hN.set(0, 1, 0).applyQuaternion(character.quaternion);
  rotateBone(b.Head, _hQ.setFromAxisAngle(_hN, headYaw).multiply(_hQ2.setFromAxisAngle(_hA, headPitch)));
  b.Head.scale.setScalar(cam.mode === 'first' ? 0.001 : 1);
}

// Ankle target (body space) for one leg at gait phase u (0..1): planted for the first `duty` of the
// cycle (sliding from front to back under the moving body), then lifted and swung forward.
// The swing is a Hermite curve that leaves and lands with the planted foot's speed (no jolt at lift-off
// or touch-down): it naturally trails a bit behind first and reaches a bit forward before landing.
export function gaitFoot(u, A, duty, lift, run, side, groundY) {
  let y = 0, z;
  if (u < duty) z = -A + 2 * A * (u / duty);
  else {
    const s = (u - duty) / (1 - duty), s2 = s * s, s3 = s2 * s, m = (2 * A * (1 - duty)) / duty;
    z = (2 * s3 - 3 * s2 + 1) * A + (s3 - 2 * s2 + s) * m + (-2 * s3 + 3 * s2) * -A + (s3 - s2) * m;
    y = lift * 16 * s2 * (1 - s) * (1 - s)                          // lift, flat at both ends
      + run * 0.22 * 28.9 * s2 * (1 - s) ** 3;                      // heel kick early in the swing when running
  }
  return _gf.set(side * 0.11, ANKLE_Y + groundY + y, z);
}
export const MODES = ['ground', 'air', 'swing', 'wall', 'dive', 'climb'];
export const anim = {
  w: { ground: 1, air: 0, swing: 0, wall: 0, dive: 0, climb: 0 }, roll: 0, rope: { L: 0, R: 0 },
  ropeTgt: { L: new THREE.Vector3(-0.29, 0.92, 0), R: new THREE.Vector3(0.29, 0.92, 0) },
  phase: 0, run: 0, dip: 0, dipV: 0, prevGrounded: true, prevVy: 0, t: 0, wallRun: 0,
  qBase: new THREE.Quaternion(), acc: new THREE.Vector3(), prevV: new THREE.Vector3(),
};
export const _blend = new THREE.Vector3(), _tmp = new THREE.Vector3(), _gf = new THREE.Vector3(), _qId = new THREE.Quaternion(), _dv = new THREE.Vector3();
export const attachedAny = () => ropes.L.state === 'attached' || ropes.R.state === 'attached';

export function cameraBlocked(x, y, z) {
  if (y < 0.25) return true;
  for (const i of queryBuildings(x - 0.3, x + 0.3, z - 0.3, z + 0.3)) {
    const b = buildings[i];
    if (!b.prop && y < b.h + 0.3 && (pointInPoly(b, x, z) || closestOnPoly(b, x, z).d < 0.3)) return true;
  }
  return false;
}

export const _tgt = new THREE.Vector3(), _cd = new THREE.Vector3();
export function updateCamera(dt) {
  camDir(_cd);
  const speed = player.vel.length();
  const fov = S.fov + Math.max(0, Math.min(18, (speed - 15) * 0.35));
  camera.fov += (fov - camera.fov) * Math.min(1, 4 * dt);
  camera.updateProjectionMatrix();
  if (cam.mode === 'first') {
    (hero.ready ? hero.eye : head).getWorldPosition(_tgt);
    // looking down, the eye moves out over a point just in front of the chest, so your chest, hands and feet
    // come into view below you instead of the inside of the body (also when leaning into a sprint)
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
    if (hero.ready) {
      const down = Math.max(0, -Math.sin(cam.pitch)) ** 2;
      hero.bones.spine_03.getWorldPosition(_cd);
      _tgt.x += (_cd.x + fx * 0.3 - _tgt.x) * down; _tgt.z += (_cd.z + fz * 0.3 - _tgt.z) * down;
      camDir(_cd);
    } else { _tgt.x += fx * 0.08; _tgt.z += fz * 0.08; }
    camera.position.copy(_tgt);
    cam.actualDist = 0;
  } else {
    const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
    _tgt.copy(renderPos); _tgt.y += 1.6; _tgt.x += rx * 0.7; _tgt.z += rz * 0.7;
    let d = 0;
    for (; d < cam.dist; d += 0.25) {
      if (cameraBlocked(_tgt.x - _cd.x * d, _tgt.y - _cd.y * d, _tgt.z - _cd.z * d)) break;
    }
    d = Math.max(0.6, Math.min(cam.dist, d - 0.2));
    cam.actualDist = d < cam.actualDist ? d : cam.actualDist + (d - cam.actualDist) * Math.min(1, 6 * dt);
    camera.position.copy(_tgt).addScaledVector(_cd, -cam.actualDist);
  }
  camera.lookAt(_tgt.copy(camera.position).add(_cd));
  // 3rd person: camera rolls slightly with the body's sideways tilt so the swing's pull is felt
  let rollTarget = 0;
  if (cam.mode === 'third') {
    _up.set(0, 1, 0).applyQuaternion(anim.qBase);
    rollTarget = -Math.asin(clamp(_up.x * Math.cos(cam.yaw) - _up.z * Math.sin(cam.yaw), -1, 1)) * 0.3 * anim.w.swing;   // only on the rope
  }
  cam.roll = (cam.roll || 0) + (rollTarget - (cam.roll || 0)) * Math.min(1, 4 * dt);
  camera.rotateZ(cam.roll);
  // short shake on yanks, wall hits and hard landings
  if (state.shake > 0) {
    const a = state.shake * 0.05;
    camera.rotateX((Math.random() - 0.5) * a); camera.rotateY((Math.random() - 0.5) * a);
    state.shake = Math.max(0, state.shake - dt * 1.6);
  }
  // keep shadow camera around the player
  sun.target.position.copy(player.pos);
  sun.position.copy(player.pos).addScaledVector(SUN_DIR, 400);
}

// ----- speed lines: streaks flowing out of the point you are flying toward, more and brighter with speed -----
export const speedCv = document.getElementById('speed'), speedG = speedCv.getContext('2d');
export const streaks = Array.from({ length: 70 }, () => ({ a: Math.random() * 6.283, r: Math.random(), v: 0.6 + Math.random() * 0.8, len: 0.06 + Math.random() * 0.1 }));
export let speedK = 0, speedDrawn = false;
export const _vp = new THREE.Vector3();
export function updateSpeedLines(dt) {
  const sp = player.vel.length();
  speedK += ((player.grounded ? 0 : clamp((sp - 14) / 26, 0, 1)) - speedK) * Math.min(1, 4 * dt);
  if (speedK < 0.02) { if (speedDrawn) { speedG.clearRect(0, 0, speedCv.width, speedCv.height); speedDrawn = false; } return; }
  const W = window.innerWidth, H = window.innerHeight;
  if (speedCv.width !== W || speedCv.height !== H) { speedCv.width = W; speedCv.height = H; }
  speedG.clearRect(0, 0, W, H); speedDrawn = true;
  // vanishing point: where the velocity points on screen (screen centre if it points behind the camera)
  _vp.copy(player.vel).normalize().multiplyScalar(500).add(camera.position).project(camera);
  let cx = W / 2, cy = H / 2;
  if (_vp.z < 1) { cx = clamp((_vp.x * 0.5 + 0.5) * W, W * 0.15, W * 0.85); cy = clamp((-_vp.y * 0.5 + 0.5) * H, H * 0.15, H * 0.85); }
  const R = Math.hypot(W, H) * 0.6;
  speedG.lineCap = 'round';
  for (const s of streaks) {
    s.r += dt * s.v * (1 + 2.5 * speedK);
    if (s.r > 1.1) { s.r = 0.3 + Math.random() * 0.3; s.a = Math.random() * 6.283; }
    const r0 = s.r * R, r1 = (s.r + s.len * (1 + speedK)) * R, ca = Math.cos(s.a), sa = Math.sin(s.a);
    speedG.strokeStyle = `rgba(255,255,255,${(speedK * 0.5 * clamp((s.r - 0.3) * 3, 0, 1)).toFixed(3)})`;
    speedG.lineWidth = 1 + 1.5 * speedK;
    speedG.beginPath(); speedG.moveTo(cx + ca * r0, cy + sa * r0); speedG.lineTo(cx + ca * r1, cy + sa * r1); speedG.stroke();
  }
}

// ====================================================================
// HUD + minimap
// ====================================================================
export const hud = document.getElementById('hud');
export const crosshair = document.getElementById('crosshair');
export const mm = document.getElementById('minimap'), mmg = mm.getContext('2d');
export let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
for (const b of buildings) { bMinX = Math.min(bMinX, b.minX); bMaxX = Math.max(bMaxX, b.maxX); bMinZ = Math.min(bMinZ, b.minZ); bMaxZ = Math.max(bMaxZ, b.maxZ); }
export const mmSpan = Math.max(bMaxX - bMinX, bMaxZ - bMinZ) * 1.04, mmCx = (bMinX + bMaxX) / 2, mmCz = (bMinZ + bMaxZ) / 2;
// The whole map is drawn once into a large image (about 1.5 m per pixel); the minimap shows a 700 m
// window of it centred on the player, and the route planner reuses the same image.
export const MM_RES = 2048, MM_VIEW = 700;
export const mmBase = document.createElement('canvas'); mmBase.width = mmBase.height = MM_RES;
export const mmPx = MM_RES / mmSpan;                                  // base-image pixels per metre
export const mmToBase = (x, z) => [(x - mmCx) * mmPx + MM_RES / 2, (z - mmCz) * mmPx + MM_RES / 2];
// world -> minimap canvas (360 px) around the player
export const mmTo = (x, z) => [(x - player.pos.x) / MM_VIEW * 360 + 180, (z - player.pos.z) / MM_VIEW * 360 + 180];
{
  const g = mmBase.getContext('2d'), sc = mmPx;
  const tx = x => (x - mmCx) * sc + MM_RES / 2, tz = z => (z - mmCz) * sc + MM_RES / 2;
  g.fillStyle = '#3a414a'; g.fillRect(0, 0, MM_RES, MM_RES);
  g.fillStyle = '#5f8a4a';
  for (const p of parks) { g.beginPath(); for (let i = 0; i < p.n; i++) (i ? g.lineTo : g.moveTo).call(g, tx(p.pts[2 * i]), tz(p.pts[2 * i + 1])); g.closePath(); g.fill(); }
  g.strokeStyle = 'rgba(28,31,36,0.95)'; g.lineCap = 'round'; g.lineJoin = 'round';
  for (const [w, arr] of DATA.roads) {
    g.lineWidth = Math.max(1, w * sc); g.beginPath();
    for (let i = 0; i < arr.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, tx(arr[i]), tz(arr[i + 1]));
    g.stroke();
  }
  for (const b of buildings) {
    if (b.prop) continue;
    const t = Math.min(1, b.h / 120);
    g.fillStyle = `rgb(${150 + t * 90 | 0},${160 + t * 70 | 0},${175 + t * 60 | 0})`;
    g.beginPath();
    for (let i = 0; i < b.n; i++) (i ? g.lineTo : g.moveTo).call(g, tx(b.pts[2 * i]), tz(b.pts[2 * i + 1]));
    g.closePath(); g.fill();
  }
}
export function drawMinimap() {
  mmg.fillStyle = '#20262e'; mmg.fillRect(0, 0, 360, 360);
  const [bx, bz] = mmToBase(player.pos.x, player.pos.z), half = MM_VIEW / 2 * mmPx;
  mmg.drawImage(mmBase, bx - half, bz - half, half * 2, half * 2, 0, 0, 360, 360);
  const x = 180, z = 180;
  mmg.fillStyle = '#ffc83d';                                  // coins (gems stay hidden)
  for (const c of coins) if (!c.gem && !c.got) { const [cx, cz] = mmTo(c.pos.x, c.pos.z); if (cx > -4 && cx < 364 && cz > -4 && cz < 364) mmg.fillRect(cx - 2, cz - 2, 4, 4); }
  if (player.hp < 100) {                                      // first-aid kits show up on the map when you are hurt
    mmg.fillStyle = '#ff4d55';
    kits.forEach((k, i) => { if (!kitAvailable(i)) return; const [kx, kz] = mmTo(k.x, k.z); if (kx > -6 && kx < 366 && kz > -6 && kz < 366) { mmg.fillRect(kx - 5, kz - 1.5, 10, 3); mmg.fillRect(kx - 1.5, kz - 5, 3, 10); } });
  }
  for (const r of Object.values(ropes)) if (r.state === 'attached') {
    const [ax, az] = mmTo(swingCenter(r).x, swingCenter(r).z);
    mmg.strokeStyle = '#ffffff'; mmg.lineWidth = 2; mmg.beginPath();
    mmg.moveTo(x, z); mmg.lineTo(ax, az); mmg.stroke();
  }
  drawTAMinimap();
  mmg.save(); mmg.translate(x, z); mmg.rotate(-cam.yaw);
  mmg.fillStyle = '#3fc1c9'; mmg.strokeStyle = '#0b1620'; mmg.lineWidth = 2;
  mmg.beginPath(); mmg.moveTo(0, -11); mmg.lineTo(7, 8); mmg.lineTo(0, 4); mmg.lineTo(-7, 8); mmg.closePath(); mmg.fill(); mmg.stroke();
  mmg.restore();
}
export let hudTimer = 0;
export const ROPE_LABEL = { idle: '—', flying: '발사 중', attached: '연결', retracting: '회수' };
export const comboEl = document.getElementById('combo'), popEl = document.getElementById('pop');
export function updateHUD(dt) {
  crosshair.classList.toggle('ok', state.aimInRange);
  score.popT -= dt;
  popEl.style.opacity = score.popT > 0 ? Math.min(1, score.popT * 3) : 0;
  if (score.popT > 0 && popEl.textContent !== score.pop) popEl.textContent = score.pop;
  hudTimer += dt; if (hudTimer < 0.1) return; hudTimer = 0;
  comboEl.innerHTML = score.active
    ? `콤보 ×${score.mult.toFixed(2)} · ${Math.round(score.combo)} <small>= ${Math.round(score.combo * score.mult)}점 · 땅에 내려서면 확정</small>` : '';
  const nCoin = coins.filter(c => c.got && !c.gem).length, nGem = coins.filter(c => c.got && c.gem).length;
  const kmh = player.vel.length() * 3.6;
  const dist = state.aimHit ? state.aimHit.point.distanceTo(_chest.copy(player.pos).setY(player.pos.y + ROPE_ATTACH_Y)) : null;
  hud.innerHTML =
    `점수 <b>${score.total}</b> · 최고 콤보 <b>${score.best}</b> · 코인 <b>${nCoin}/${COIN_TOTAL}</b> · 보석 <b>${nGem}/${GEM_TOTAL}</b><br>` +
    `시간 <b>${clockText()}</b> · <b>${phaseName()}</b> · 속도 <b>${kmh.toFixed(0)}</b> km/h · 높이 <b>${player.pos.y.toFixed(1)}</b> m<br>` +
    `시점 <b>${cam.mode === 'third' ? '3인칭' : '1인칭'}</b> · 조준 거리 <b>${dist === null ? '—' : dist.toFixed(0) + ' m'}</b>${dist !== null && !state.aimInRange ? ' (사거리 밖)' : ''}<br>` +
    `왼손 줄 <b>${ROPE_LABEL[ropes.L.state]}</b> · 오른손 줄 <b>${ROPE_LABEL[ropes.R.state]}</b>` +
    ` · 장력 <b>${(state.tensionG || 0).toFixed(1)}</b> G${(ropes.L.reeling || ropes.R.reeling) && (keys.ShiftLeft || keys.ShiftRight) ? ' · <b>감는 중</b>' : ''}` +
    (player.wall.mode ? ` · <b>${{ run: '벽 달리기', cling: '벽 붙기', climb: '벽 타기' }[player.wall.mode]}</b>` : '') +
    (player.car ? ' · <b>차 위</b>' : '') +
    (player.airMode ? ' · <b>다이브</b>' : '') +
    (state.fallback ? `<br><span style="color:#ffcf7a">마우스 고정 없음 모드 · 마우스를 화면 끝으로 밀거나 방향키로 시야 회전</span>` : '');
  drawMinimap();
}

// ====================================================================
// Style score (combo) + coins
// ====================================================================
// Staying in the air earns combo points (speed, swings, wall runs, near misses, good release timing);
// each swing / trick raises the multiplier. Standing on the ground for a moment banks the combo,
// a hard wall hit throws it away.
export const BEST_KEY = 'gangnam_swing_best', COIN_KEY = 'gangnam_swing_coins_v2';   // v2: wider map, coins moved
export const score = { total: 0, combo: 0, mult: 1, active: false, groundT: 0, nearCool: 0, best: 0, pop: '', popT: 0 };
try { score.best = +localStorage.getItem(BEST_KEY) || 0; } catch (e) {}
export function popup(text) { score.pop = text; score.popT = 1.4; }
export function addStyle(points, label) {
  if (!score.active) { score.active = true; score.combo = 0; score.mult = 1; }
  score.combo += points;
  if (label) popup(`${label} +${Math.round(points)}`);
}
export function bumpMult(by) { if (score.active) score.mult = Math.min(5, score.mult + by); }
export function endCombo(crashed) {
  if (!score.active) return;
  score.active = false;
  const pts = Math.round(score.combo * score.mult);
  if (crashed) { if (pts > 0) popup(`쓰러짐! 콤보 ${pts}점 잃음`); sfx.crash(); return; }
  if (pts <= 0) return;
  sfx.combo();
  score.total += pts; popup(`콤보 확정 +${pts}`);
  if (pts > score.best) { score.best = pts; try { localStorage.setItem(BEST_KEY, String(pts)); } catch (e) {} }
}
export function updateScore(dt) {                                    // every physics step
  const sp = player.vel.length();
  if (!player.grounded && sp > 14) addStyle((sp - 14) * 0.6 * dt, '');
  if (player.grounded && player.fx.roll <= 0) { score.groundT += dt; if (score.groundT > 0.6) endCombo(false); }
  else score.groundT = 0;
}

// Coins are placed once from the map with a fixed seed, so everyone gets the same spots:
// rooftops, mid-air between tall buildings (only reachable by swinging), and rarer gems on the
// tallest roofs and down in narrow alleys. Collected ones are remembered in this browser.
export let gotCoins = new Set();
try { gotCoins = new Set(JSON.parse(localStorage.getItem(COIN_KEY) || '[]')); } catch (e) {}
export const coins = [];
{
  const rnd = mulberry32(20261123);
  const free = (x, y, z, clear) => {
    for (const i of queryBuildings(x - clear, x + clear, z - clear, z + clear)) {
      const b = buildings[i];
      if (y < b.h + 1.5 && (pointInPoly(b, x, z) || closestOnPoly(b, x, z).d < clear)) return false;
    }
    return true;
  };
  const roofSpot = b => {
    for (let k = 0; k < 30; k++) {
      const x = b.minX + (b.maxX - b.minX) * (k ? rnd() : 0.5), z = b.minZ + (b.maxZ - b.minZ) * (k ? rnd() : 0.5);
      if (pointInPoly(b, x, z) && free(x, b.h + 1.6, z, 0)) return new THREE.Vector3(x, b.h + 1.6, z);
    }
    return null;
  };
  const byHeight = buildings.filter(b => Math.abs(b.area) > 150).sort((a, b) => b.h - a.h);
  for (const b of byHeight.slice(0, 10)) { const p = roofSpot(b); if (p) coins.push({ pos: p, gem: true }); }
  const roofs = byHeight.slice(6).filter(b => b.h > 12);
  for (let i = 0; i < 90 && roofs.length; i++) {
    const p = roofSpot(roofs.splice(Math.floor(rnd() * roofs.length), 1)[0]);
    if (p) coins.push({ pos: p, gem: false });
  }
  const rx = () => bMinX + 40 + rnd() * (bMaxX - bMinX - 80), rz = () => bMinZ + 40 + rnd() * (bMaxZ - bMinZ - 80);
  for (let tries = 0, n = 0; n < 70 && tries < 8000; tries++) {
    const x = rx(), z = rz(), y = 12 + rnd() * 38;
    if (!free(x, y, z, 3)) continue;
    let anchorable = false;
    for (const i of queryBuildings(x - 60, x + 60, z - 60, z + 60)) if (buildings[i].h > y + 8) { anchorable = true; break; }
    if (anchorable) { coins.push({ pos: new THREE.Vector3(x, y, z), gem: false }); n++; }
  }
  for (let tries = 0, n = 0; n < 12 && tries < 12000; tries++) {
    const x = rx(), z = rz();
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 80 || !free(x, 1.2, z, 1.0)) continue;
    let walls = 0;
    for (const i of queryBuildings(x - 3.5, x + 3.5, z - 3.5, z + 3.5)) if (!buildings[i].prop && closestOnPoly(buildings[i], x, z).d < 3.5) walls++;
    if (walls >= 2) { coins.push({ pos: new THREE.Vector3(x, 1.2, z), gem: true }); n++; }
  }
  coins.forEach((c, i) => { c.got = gotCoins.has(i); });
}
export const COIN_TOTAL = coins.filter(c => !c.gem).length, GEM_TOTAL = coins.length - COIN_TOTAL;
export const coinMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.45, 0.09, 20).rotateX(Math.PI / 2),
  new THREE.MeshLambertMaterial({ color: 0xffc83d, emissive: 0x6a4a00 }), Math.max(1, COIN_TOTAL));
export const gemMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.6),
  new THREE.MeshLambertMaterial({ color: 0x6ff7ff, emissive: 0x1d6670 }), Math.max(1, GEM_TOTAL));
for (const m of [coinMesh, gemMesh]) { m.frustumCulled = false; scene.add(m); }
{ let ci = 0, gi = 0; for (const c of coins) c.slot = c.gem ? gi++ : ci++; }
export const _cm = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cs = new THREE.Vector3(), _cp3 = new THREE.Vector3();
export let clock = 0;
export function updateCoins(dt) {                                    // visuals, every frame
  clock += dt;
  coins.forEach((c, i) => {
    _cp3.copy(c.pos).y += Math.sin(clock * 2 + i) * 0.15;
    _cq.setFromAxisAngle(UP, clock * 2.5 + i);
    (c.gem ? gemMesh : coinMesh).setMatrixAt(c.slot, _cm.compose(_cp3, _cq, _cs.setScalar(c.got ? 0 : 1)));
  });
  coinMesh.instanceMatrix.needsUpdate = gemMesh.instanceMatrix.needsUpdate = true;
}
export function collectCoins() {                                     // every physics step
  _cp3.copy(player.pos).y += 1;
  coins.forEach((c, i) => {
    if (c.got || c.pos.distanceToSquared(_cp3) > 1.5 * 1.5) return;
    c.got = true; gotCoins.add(i);
    try { localStorage.setItem(COIN_KEY, JSON.stringify([...gotCoins])); } catch (e) {}
    score.total += c.gem ? 500 : 100;
    popup(c.gem ? '보석 발견! +500' : '코인 +100');
    sfx.coin(c.gem);
  });
}
// ----- first-aid kits: +35 health, back 45 s after being taken -----
// At every bus shelter, beside some benches and on some rooftops (fixed seed). Taken only when hurt.
export const kits = [];
{
  const rnd = mulberry32(31337);
  for (const s of busStops) kits.push(new THREE.Vector3(s.x + Math.sin(s.yaw) * 0.9, 1.0, s.z + Math.cos(s.yaw) * 0.9));
  benches.forEach((b, i) => { if (i % 18 === 7) kits.push(new THREE.Vector3(b.x + Math.cos(b.yaw) * 1.3, 0.8, b.z - Math.sin(b.yaw) * 1.3)); });
  const roofs = buildings.filter(b => !b.prop && b.h > 10 && b.h < 80 && Math.abs(b.area) > 300);
  for (let n = 0, tries = 0; n < 50 && tries < 500; tries++) {
    const b = roofs[Math.floor(rnd() * roofs.length)], x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
    if (pointInPoly(b, x, z)) { kits.push(new THREE.Vector3(x, b.h + 1.0, z)); n++; }
  }
}
const kitT = new Float32Array(kits.length);                          // seconds until it is back (0 = there)
const kitBox = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.46, 0.46), new THREE.MeshLambertMaterial({ color: 0xf4f4f2, emissive: 0x333333 }), Math.max(1, kits.length));
const kitCross = new THREE.InstancedMesh(
  (() => { const a = new THREE.BoxGeometry(0.42, 0.12, 0.48).toNonIndexed(), b = new THREE.BoxGeometry(0.12, 0.42, 0.48).toNonIndexed();
           const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal']) g.setAttribute(k, new THREE.Float32BufferAttribute([...a.attributes[k].array, ...b.attributes[k].array], 3)); return g; })(),
  new THREE.MeshBasicMaterial({ color: 0xe0262e }), Math.max(1, kits.length));
for (const m of [kitBox, kitCross]) { m.frustumCulled = false; scene.add(m); }
export function updateKits(dt) {                                     // visuals, every frame
  kits.forEach((k, i) => {
    if (kitT[i] > 0) kitT[i] = Math.max(0, kitT[i] - dt);
    _cp3.copy(k).y += Math.sin(clock * 2 + i) * 0.12;
    _cq.setFromAxisAngle(UP, clock * 1.5 + i);
    _cm.compose(_cp3, _cq, _cs.setScalar(kitT[i] > 0 ? 0 : 1));
    kitBox.setMatrixAt(i, _cm); kitCross.setMatrixAt(i, _cm);
  });
  kitBox.instanceMatrix.needsUpdate = kitCross.instanceMatrix.needsUpdate = true;
}
export function collectKits() {                                      // every physics step
  if (player.hp >= 100 || player.dead > 0) return;
  _cp3.copy(player.pos).y += 1;
  kits.forEach((k, i) => {
    if (kitT[i] > 0 || k.distanceToSquared(_cp3) > 1.6 * 1.6) return;
    kitT[i] = 45; player.hp = Math.min(100, player.hp + 35);
    popup('구급상자 +35'); sfx.heal();
  });
}
export const kitAvailable = i => kitT[i] <= 0;

document.getElementById('reset').addEventListener('click', () => {
  Object.assign(S, DEFAULTS); saveSettings();
  for (const k in sliderInputs) { sliderInputs[k].input.value = S[k]; sliderInputs[k].show(); }
  Object.assign(outfit, OUTFIT_DEFAULT); applyOutfit(); try { localStorage.removeItem(OUTFIT_KEY); } catch (e) {}
});
document.getElementById('resetCoins').addEventListener('click', () => {
  gotCoins.clear(); for (const c of coins) c.got = false;
  try { localStorage.removeItem(COIN_KEY); } catch (e) {}
});

// ====================================================================
// Input
// ====================================================================
export const overlay = document.getElementById('overlay'), msg = document.getElementById('msg');
export const canvas = renderer.domElement;
export const isLocked = () => document.pointerLockElement === canvas;

// Game can run in two modes:
//  - pointer lock (normal): mouse moves the view without limits
//  - fallback (browsers/panes without pointer lock): mouse movement still turns the view,
//    pushing the cursor to a screen edge keeps turning, arrow keys also turn.
export function setActive(on, fallback) {
  state.paused = !on;
  state.fallback = !!(on && fallback);
  overlay.classList.toggle('hidden', on);
  document.body.classList.toggle('nocursor', on && !!fallback);
  if (!on) { releaseRope('L'); releaseRope('R'); for (const k in keys) keys[k] = false; }
}
export function enterFallback() {
  if (!state.paused || isLocked()) return;
  setActive(true, true);
}
export function startGame() {
  msg.textContent = '';
  sfx.init();
  let p;
  try { p = canvas.requestPointerLock(); } catch (e) { enterFallback(); return; }
  if (p && p.then) p.then(() => {}, enterFallback);
  else setTimeout(() => { if (!isLocked()) enterFallback(); }, 400);
}
document.getElementById('play').addEventListener('click', startGame);
document.addEventListener('pointerlockerror', enterFallback);
document.addEventListener('pointerlockchange', () => {
  if (isLocked()) setActive(true, false);
  else if (state.planner) { for (const k in keys) keys[k] = false; releaseRope('L'); releaseRope('R'); }   // route planner open: stay paused, no menu
  else if (!state.fallback) setActive(false);
});
document.addEventListener('mousemove', e => {
  state.mouseX = e.clientX; state.mouseY = e.clientY; state.mouseIn = true;
  if (state.paused) return;
  const k = 0.0022 * S.sensitivity;
  cam.yaw -= e.movementX * k;
  cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch - e.movementY * k));
});
document.addEventListener('mouseleave', () => { state.mouseIn = false; });
document.addEventListener('mousedown', e => {
  if (state.paused) return;
  e.preventDefault();
  sfx.init();
  if (e.button === 0) fireRope('L');
  else if (e.button === 2) fireRope('R');
});
document.addEventListener('mouseup', e => {
  if (e.button === 0) releaseRope('L');
  else if (e.button === 2) releaseRope('R');
});
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('keydown', e => {
  if (state.paused) return;
  if (e.code === 'Escape' && state.fallback) { setActive(false); return; }
  keys[e.code] = true;
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'Space' && !e.repeat) { if (!yank()) jump(); }
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat && !player.grounded) player.diveArmed = true;
  if (e.code === 'KeyV' && !e.repeat) cam.mode = cam.mode === 'third' ? 'first' : 'third';
  if (e.code === 'KeyR' && !e.repeat) { stopTA(); resetPlayer(); }
  if (e.code === 'KeyT' && !e.repeat) { if (ta.state === 'done' || ta.state === 'run' || ta.state === 'count') startTA(); else openPlanner(); }
  if (e.code === 'KeyN' && !e.repeat) popup(`${nextPhase()} (${clockText()})`);
});
document.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; releaseRope('L'); releaseRope('R'); });

export function updateLookKeys(dt) {
  const yawRate = 2.2, pitchRate = 1.5;
  let dy = (keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0);
  let dp = (keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0);
  if (state.fallback && state.mouseIn) {
    const ex = state.mouseX / window.innerWidth, ey = state.mouseY / window.innerHeight, m = 0.05;
    if (ex < m) dy += 1 - ex / m; else if (ex > 1 - m) dy -= 1 - (1 - ex) / m;
    if (ey < m) dp += 1 - ey / m; else if (ey > 1 - m) dp -= 1 - (1 - ey) / m;
  }
  cam.yaw += dy * yawRate * dt;
  cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + dp * pitchRate * dt));
}

// ====================================================================
// Main loop
// ====================================================================
resetPlayer();
export let last = performance.now();
export function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  tick(dt);
}
export function tick(dt) {
  if (!state.paused) {
    updateLookKeys(dt);
    physAcc += dt;
    while (physAcc >= PHYS_DT) {
      prevPos.copy(player.pos); stepTraffic(PHYS_DT, player); stepRopes(PHYS_DT); physicsStep(PHYS_DT); collectCoins(); collectKits(); updateScore(PHYS_DT); stepTA(PHYS_DT);
      physAcc -= PHYS_DT;
    }
    updateDaytime(dt);
  }
  renderPos.lerpVectors(prevPos, player.pos, physAcc / PHYS_DT);
  updateCharacter(dt);
  recordTA(); updateGhost(); updateTAView();
  if (!state.paused) updateRopes(dt);
  updateTraffic(dt, player.pos, night.k);
  updatePeople(state.paused ? 0 : dt, player, peopleHooks);
  updateCoins(dt);
  updateKits(dt);
  updateCamera(dt);
  updateSpeedLines(dt);
  updateHealthView(dt);
  computeAim();
  updateHUD(dt);
  sfx.update(player.vel.length(), !state.paused);
  renderer.render(scene, camera);
}
// what pedestrians can do to the game (kept as callbacks so people.js does not depend on this file)
const peopleHooks = { popup, addStyle, penalty: n => { score.total = Math.max(0, score.total - n); } };
// the player uses the people's fall-down clip when knocked out
peopleReady.then(() => { if (hero.ready && deathClip) { const a = hero.mixer.clipAction(deathClip); a.play(); a.setEffectiveWeight(0); hero.act.Death01 = a; } });
document.getElementById('loading').remove();
requestAnimationFrame(frame);

// debug/test hooks
window.__game = { player, cam, ropes, state, keys, fireRope, releaseRope, jump, yank, resetPlayer, buildings, S, estimated, tick, character, score, coins, anim, hero, camera, renderer, scene, sfx, ta, route, startTA, stopTA, openPlanner, ghost, night, daytime, nextPhase, outfit, applyOutfit, cars, damage, peopleNear };
console.log(`buildings: ${buildings.length} (estimated heights: ${estimated}), roads: ${DATA.roads.length}, snapshot: ${DATA.snapshot}`);
