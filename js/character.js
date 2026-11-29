// Character: materials and outfit colours, the simple jointed body, and the skinned mocap hero
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { scene } from './world.js';

// ====================================================================
// Character (simple original humanoid, faces -Z, origin at feet)
// ====================================================================
// An original runner in a navy tech jacket, grey pants and white sneakers, with cyan rope launchers on both wrists.
export const lam = color => new THREE.MeshLambertMaterial({ color });
export const skinMat = lam(0xd9a582), hairMat = lam(0x2b2119), jacketMat = lam(0x2e3b52), jacketDark = lam(0x222b3b),
      pantsMat = lam(0x3b4048), shoeMat = lam(0xe8e8e4), soleMat = lam(0x2a2a2a), accentMat = lam(0x3fc1c9), eyeMat = lam(0x161616);

// outfit colours (settings menu): the skinned body reads these material colours as shader uniforms,
// so changing them recolours the clothes immediately
export const OUTFIT_KEY = 'gangnam_swing_outfit';
export const OUTFIT_DEFAULT = { jacket: '#2e3b52', pants: '#3b4048', shoes: '#e8e8e4', accent: '#3fc1c9' };
export const OUTFIT = [['jacket', '재킷', jacketMat], ['pants', '바지', pantsMat], ['shoes', '신발', shoeMat], ['accent', '포인트', accentMat]];
export const outfit = { ...OUTFIT_DEFAULT };
try { Object.assign(outfit, JSON.parse(localStorage.getItem(OUTFIT_KEY) || '{}')); } catch (e) {}
export const outfitInputs = {};
export function applyOutfit() {
  for (const [k, , mat] of OUTFIT) mat.color.set(outfit[k]);
  jacketDark.color.copy(jacketMat.color).multiplyScalar(0.72);       // hem and collar: a darker shade of the jacket
  for (const k in outfitInputs) outfitInputs[k].value = outfit[k];
}
for (const [k, label] of OUTFIT) {
  const l = document.createElement('label'); l.textContent = label;
  const inp = document.createElement('input'); inp.type = 'color';
  inp.addEventListener('input', () => { outfit[k] = inp.value; applyOutfit(); try { localStorage.setItem(OUTFIT_KEY, JSON.stringify(outfit)); } catch (e) {} });
  l.appendChild(inp); document.getElementById('outfit').appendChild(l); outfitInputs[k] = inp;
}
applyOutfit();

// `character` is the body pivot, placed at the chest (where rope force acts) so the whole body
// can tilt along the rope. `model` holds the parts with feet at local y = -PIVOT_Y.
export const PIVOT_Y = 1.3;
export const character = new THREE.Group();
scene.add(character);
export const model = new THREE.Group();
model.position.y = -PIVOT_Y;
character.add(model);
// Jointed body: pelvis -> spine -> chest -> neck -> head, two-bone arms and legs posed by IK each frame.
export function joint(parent, x, y, z) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }
export function part(geo, mat, parent, x, y, z) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; }
export const HIP_Y = 0.95, ANKLE_Y = 0.08;
// tapered limb / torso piece: cylinder from radius r0 (top) to r1 (bottom), optionally flattened front-to-back
export function taper(r0, r1, len, mat, parent, y, depth = 1) {
  const m = part(new THREE.CylinderGeometry(r0, r1, len, 14), mat, parent, 0, y, 0);
  m.scale.z = depth; return m;
}
export const ball = (r, mat, parent, x, y, z) => part(new THREE.SphereGeometry(r, 14, 10), mat, parent, x, y, z);

export const pelvis = joint(model, 0, HIP_Y, 0);
taper(0.15, 0.165, 0.2, pantsMat, pelvis, 0.0, 0.7);                       // hips
export const spine = joint(pelvis, 0, 0.08, 0);
taper(0.15, 0.155, 0.26, jacketMat, spine, 0.11, 0.72);                    // waist
taper(0.165, 0.172, 0.05, jacketDark, spine, 0.0, 0.74);                   // jacket hem
part(new THREE.BoxGeometry(0.012, 0.26, 0.01), accentMat, spine, 0, 0.12, -0.114);   // zipper
export const chest = joint(spine, 0, 0.22, 0);
taper(0.205, 0.155, 0.32, jacketMat, chest, 0.14, 0.64);                   // ribcage, wide at the shoulders
ball(0.085, jacketMat, chest, -0.075, 0.19, -0.068).scale.set(1, 0.7, 0.5);   // chest
ball(0.085, jacketMat, chest, 0.075, 0.19, -0.068).scale.set(1, 0.7, 0.5);
part(new THREE.BoxGeometry(0.012, 0.3, 0.01), accentMat, chest, 0, 0.14, -0.12).rotation.x = 0.11;   // zipper
ball(0.12, jacketDark, chest, 0, 0.3, 0.075).scale.set(1.2, 0.45, 0.9);   // hood folded at the back of the neck
taper(0.07, 0.2, 0.08, jacketMat, chest, 0.29, 0.55);                      // trapezius slope to the shoulders
export const neck = joint(chest, 0, 0.3, 0);
taper(0.046, 0.054, 0.12, skinMat, neck, 0.04);
export const head = joint(neck, 0, 0.14, 0);
ball(0.105, skinMat, head, 0, 0, 0).scale.set(0.92, 1.12, 1);              // skull / face
ball(0.078, skinMat, head, 0, -0.065, -0.025).scale.set(0.9, 0.8, 0.95);   // jaw
export const hair = part(new THREE.SphereGeometry(0.112, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.47), hairMat, head, 0, 0.02, 0.01);
hair.scale.set(0.95, 1.12, 1.05); hair.rotation.x = 0.38;                  // short hair, hairline higher in front
for (const s of [-1, 1]) {
  ball(0.035, skinMat, head, s * 0.096, -0.01, 0.008).scale.set(0.4, 0.85, 0.6);             // ear
  ball(0.012, eyeMat, head, s * 0.035, 0.012, -0.096);                                        // eye
  part(new THREE.BoxGeometry(0.038, 0.008, 0.01), hairMat, head, s * 0.036, 0.038, -0.099);   // eyebrow
}
part(new THREE.BoxGeometry(0.024, 0.045, 0.03), skinMat, head, 0, -0.018, -0.106);            // nose
part(new THREE.BoxGeometry(0.04, 0.006, 0.006), eyeMat, head, 0, -0.068, -0.099);            // mouth

export function makeArm(side) {
  const root = joint(chest, side * 0.25, 0.25, 0);
  ball(0.072, jacketMat, root, 0, 0, 0);                                   // shoulder
  taper(0.06, 0.05, 0.3, jacketMat, root, -0.15);                          // upper arm (sleeve)
  part(new THREE.BoxGeometry(0.012, 0.22, 0.03), accentMat, root, side * 0.055, -0.15, 0);   // sleeve stripe
  const mid = joint(root, 0, -0.3, 0);
  ball(0.05, jacketMat, mid, 0, 0, 0);                                     // elbow
  taper(0.05, 0.043, 0.22, jacketMat, mid, -0.11);                         // forearm sleeve
  taper(0.046, 0.046, 0.03, jacketDark, mid, -0.225);                      // cuff
  taper(0.036, 0.033, 0.05, skinMat, mid, -0.255);                         // wrist
  const end = joint(mid, 0, -0.27, 0);                                     // wrist joint: the rope fires from here
  taper(0.045, 0.045, 0.045, accentMat, end, 0.03);                        // rope launcher band
  // hand (bone frame: -Y along the arm, +Z = back, palm faces the body)
  part(new THREE.BoxGeometry(0.03, 0.085, 0.078), skinMat, end, 0, -0.05, 0);                    // palm
  part(new THREE.BoxGeometry(0.025, 0.075, 0.072), skinMat, end, -side * 0.008, -0.125, 0).rotation.z = -side * 0.25;  // fingers, curled in
  part(new THREE.BoxGeometry(0.022, 0.05, 0.022), skinMat, end, -side * 0.018, -0.05, -0.046).rotation.x = 0.5;       // thumb
  return { root, mid, end, L1: 0.3, L2: 0.27, cur: new THREE.Vector3(side * 0.29, 0.92, 0), lastN: new THREE.Vector3(0, 0, 1) };
}
export function makeLeg(side) {
  const root = joint(pelvis, side * 0.1, -0.02, 0);
  taper(0.088, 0.064, 0.43, pantsMat, root, -0.215);                       // thigh
  const mid = joint(root, 0, -0.43, 0);
  ball(0.062, pantsMat, mid, 0, 0, -0.008);                                // knee
  taper(0.06, 0.046, 0.42, pantsMat, mid, -0.21);                          // shin
  ball(0.052, pantsMat, mid, 0, -0.14, 0.022).scale.set(0.9, 1.6, 0.8);    // calf
  const end = joint(mid, 0, -0.42, 0);
  part(new THREE.BoxGeometry(0.1, 0.08, 0.235), shoeMat, end, 0, -0.03, -0.03);            // sneaker
  part(new THREE.BoxGeometry(0.106, 0.025, 0.25), soleMat, end, 0, -0.068, -0.03);         // sole
  part(new THREE.BoxGeometry(0.108, 0.016, 0.1), accentMat, end, 0, -0.03, 0.0);           // side stripe
  taper(0.05, 0.054, 0.05, pantsMat, end, 0.03);                           // pant cuff
  return { root, mid, end, L1: 0.43, L2: 0.42, legs: true, cur: new THREE.Vector3(side * 0.1, ANKLE_Y, 0), lastN: new THREE.Vector3(0, 0, -1) };
}
export const armL = makeArm(-1), armR = makeArm(1), legL = makeLeg(-1), legR = makeLeg(1);
export const wristL = armL.end, wristR = armR.end;
character.traverse(o => { if (o.isMesh) o.castShadow = true; });

// Two-bone IK: bend `limb` so its end reaches `target` (world), bending toward `pole` (world direction).
export const DOWN = new THREE.Vector3(0, -1, 0);
export const _ikA = new THREE.Vector3(), _ikD = new THREE.Vector3(), _ikN = new THREE.Vector3(), _ikE = new THREE.Vector3(), _ikQ = new THREE.Quaternion(),
      _ikP = new THREE.Vector3(), _bX = new THREE.Vector3(), _bY = new THREE.Vector3(), _bZ = new THREE.Vector3(), _bM = new THREE.Matrix4(), _bQ = new THREE.Quaternion();
// Point `bone` (which extends along its local -Y) along world `dir`, with its local +Z turned toward `pole`,
// so the limb has a stable twist (hands and kneecaps face the right way).
export function aimBone(bone, dir, pole) {
  _bY.copy(dir).normalize().negate();
  _bZ.copy(pole).addScaledVector(_bY, -pole.dot(_bY));
  if (_bZ.lengthSq() < 1e-8) _bZ.set(0, 0, 1).addScaledVector(_bY, -_bY.z);
  _bZ.normalize();
  _bX.crossVectors(_bY, _bZ);
  _bQ.setFromRotationMatrix(_bM.makeBasis(_bX, _bY, _bZ));
  bone.parent.getWorldQuaternion(_ikQ).invert();
  bone.quaternion.copy(_ikQ).multiply(_bQ);
  bone.updateMatrixWorld(true);
}
export function solveIK(limb, target, pole) {
  const { root, mid, L1, L2 } = limb;
  root.getWorldPosition(_ikA);
  _ikD.subVectors(target, _ikA);
  let dist = _ikD.length();
  if (dist < 1e-4) return;
  _ikD.divideScalar(dist);
  // reach limit eased in over the last 6%, so a target crossing it does not jolt the limb straight
  const Lmax = (L1 + L2) * 0.999, knee = Lmax * 0.94;
  if (dist > knee) dist = knee + (Lmax - knee) * Math.tanh((dist - knee) / (Lmax - knee));
  dist = Math.max(dist, Math.abs(L1 - L2) + 0.05);
  const A = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist))));
  _ikN.copy(pole).addScaledVector(_ikD, -pole.dot(_ikD));
  // memory of last frame's bend direction: when the reach lines up with the pole (pole gives no clear
  // side), the elbow / knee keeps bending the way it did instead of flipping over in one frame
  _ikN.addScaledVector(_ikP.copy(limb.lastN).addScaledVector(_ikD, -limb.lastN.dot(_ikD)), 0.6);
  if (_ikN.lengthSq() < 1e-6) _ikN.set(0, 0, 1).addScaledVector(_ikD, -_ikD.z);
  _ikN.normalize();
  limb.lastN.copy(_ikN);
  _ikE.copy(_ikD).multiplyScalar(Math.cos(A)).addScaledVector(_ikN, Math.sin(A)).multiplyScalar(L1).add(_ikA);   // elbow / knee
  // bone +Z faces back like the rest pose: arms bend backward (toward the pole), legs forward (away from +Z)
  const back = limb.legs ? _ikP.copy(pole).negate() : pole;
  aimBone(root, _ikN.subVectors(_ikE, _ikA), back);
  aimBone(mid, _ikN.copy(_ikA).addScaledVector(_ikD, dist).sub(_ikE), back);
}

// ----- skinned character -----
// Body: Quaternius "Universal Base Characters", motion: Quaternius "Universal Animation Library" (both CC0,
// in assets/char). Loaded in the background; until it arrives (or if it fails) the simple body above is shown.
// The free base model wears only underwear, so clothes are painted on in the shader by body region.
// Mocap clips drive the body; the game-specific parts (rope arms, dive, lean, head look) are layered on top.
export const hero = { ready: false, phase: 0, sp: 0, airT: 0, jumped: false, landT: 9, landK: 0, t: 0, vy: 0, swP: 0, swK: 0,
               ropeDir: { L: new THREE.Vector3(-0.3, 0.9, 0), R: new THREE.Vector3(0.3, 0.9, 0) } };
// locomotion clips: name, native ground speed (m/s), cycle phase where the left foot is planted (synced by phase)
export const LOCO = [['Idle_Loop', 0, 0], ['Walk_Loop', 1.0, 0.28], ['Jog_Fwd_Loop', 5.6, 0.12], ['Sprint_Loop', 9.2, 0.17]], RATE_MAX = 1.45;
export const CLOTHES_GLSL = `{
  vec3 p = vBind / vec3(uBodyScale, 1.0); float ax = abs(p.x);   // bind pose: T-pose, feet at y = 0, facing +z (scaled to the male body)
  vec3 c = diffuseColor.rgb;
  if (ax > 0.2 && p.y > 1.28) {                     // arms
    if (ax < 0.655) c = cJacket; else if (ax < 0.7) c = cAccent;   // sleeve, rope launcher band at the wrist
  } else if (p.y < 1.49 + 0.12 * smoothstep(0.055, 0.09, ax)) {   // below a crew neckline
    if (p.y > 1.0) c = (ax < 0.008 && p.z > 0.0) ? cAccent : cJacket;   // jacket, zipper down the front
    else if (p.y > 0.95) c = cDark;                 // jacket hem
    else if (p.y > 0.14) c = cPants;
    else if (p.y > 0.03) c = cShoe;
    else c = cSole;
  }
  diffuseColor.rgb = c;
}`;
export function clothed(map) {
  return clothedWith(map, { jacket: jacketMat.color, dark: jacketDark.color, pants: pantsMat.color, shoe: shoeMat.color, sole: soleMat.color, accent: accentMat.color });
}
// clothes in the given colours; scale = the body's arm span / height relative to the male body (for the female body)
export function clothedWith(map, col, scale = [1, 1]) {
  const m = new THREE.MeshLambertMaterial({ map });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { cJacket: { value: col.jacket }, cDark: { value: col.dark }, cPants: { value: col.pants },
                                 cShoe: { value: col.shoe }, cSole: { value: col.sole }, cAccent: { value: col.accent },
                                 uBodyScale: { value: new THREE.Vector2(...scale) } });
    sh.vertexShader = 'varying vec3 vBind;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    sh.fragmentShader = 'varying vec3 vBind;\nuniform vec3 cJacket, cDark, cPants, cShoe, cSole, cAccent;\nuniform vec2 uBodyScale;\n' +
      sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + CLOTHES_GLSL);
  };
  return m;
}
// the start button shows loading progress and unlocks once the character is in (or failed to load)
export const playBtn = document.getElementById('play');
export function playReady() { playBtn.disabled = false; playBtn.textContent = '클릭해서 시작'; }
export async function loadHero() {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (url, done, total) => { if (playBtn.disabled) playBtn.textContent = `캐릭터 불러오는 중… ${Math.round(100 * done / Math.max(total, 9))}%`; };
  const L = new GLTFLoader(manager);
  const [body, hairG, animG] = await Promise.all(['hero.gltf', 'hair.gltf', 'anims.glb'].map(f => L.loadAsync('assets/char/' + f)));
  const root = body.scene, bones = {};
  root.rotation.y = Math.PI;                                    // the model faces +Z, the game's body faces -Z
  root.traverse(o => { if (o.isBone) bones[o.name] = o; });
  const meshes = [];
  root.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
  // the hair is skinned to its own copy of the skeleton: bind it to the body's bones instead
  hairG.scene.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
  for (const m of meshes) {
    if (m.skeleton.bones[0] !== bones[m.skeleton.bones[0].name]) {
      m.bind(new THREE.Skeleton(m.skeleton.bones.map(b => bones[b.name]), m.skeleton.boneInverses), m.bindMatrix);
      meshes[0].parent.add(m);
    }
    const map = m.material.map;
    m.material = m.name === 'SuperHero_Male' ? clothed(map)
      : new THREE.MeshLambertMaterial({ map, color: m.name === 'Eyes' ? 0xffffff : 0x8a7060, alphaTest: 0.5, side: THREE.DoubleSide });
    m.castShadow = true; m.frustumCulled = false;
  }
  // clips: rotations of every bone plus the pelvis height, scaled from the animation rig to this body
  const k = 0.949 / 0.917, clips = {};
  for (const c of animG.animations) {
    for (const t of c.tracks) if (t.name === 'pelvis.position') for (let i = 0; i < t.values.length; i++) t.values[i] *= k;
    clips[c.name] = c;
  }
  const mixer = new THREE.AnimationMixer(root), act = {};
  for (const name in clips) { act[name] = mixer.clipAction(clips[name]); act[name].play(); act[name].setEffectiveWeight(0); }
  const bind = {};
  for (const n of ['thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r']) bind[n] = bones[n].quaternion.clone();
  // grip: each finger joint curls toward the palm (palms face down in the T-pose) by a set angle.
  // The curl axis is found from the bind pose (bones point along +Y), stored in the bone's own frame.
  root.updateMatrixWorld(true);
  const grip = { L: [], R: [] }, PALM = new THREE.Vector3(0, -1, 0), CURL = [1.25, 1.45, 0.95], THUMB = [0.3, 0.55, 0.6];
  for (const [side, s] of [['L', 'l'], ['R', 'r']]) for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) for (let j = 0; j < 3; j++) {
    const bone = bones[`${f}_0${j + 1}_${s}`]; if (!bone) continue;
    const wq = bone.getWorldQuaternion(new THREE.Quaternion());
    const d = new THREE.Vector3(0, 1, 0).applyQuaternion(wq);
    // fingers curl toward the palm; the thumb wraps across, over the curled middle finger
    const n = f !== 'thumb' ? PALM : bones['middle_02_' + s].getWorldPosition(new THREE.Vector3()).addScaledVector(PALM, 0.03)
      .sub(bone.getWorldPosition(new THREE.Vector3())).normalize();
    const axis = new THREE.Vector3().crossVectors(d, n).normalize().applyQuaternion(wq.clone().invert());
    const ang = (f === 'thumb' ? THUMB : CURL)[j] * (f === 'pinky' ? 1.08 : 1);
    grip[side].push({ bone, q: bone.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis, ang)) });
  }
  // ropes leave from inside the closed fist: forward along the hand and a little toward the palm
  const wrist = side => {
    const h = bones['hand_' + side], o = new THREE.Object3D(), ws = h.getWorldScale(new THREE.Vector3()).x;
    o.position.set(0, 0.08, 0).addScaledVector(PALM.clone().applyQuaternion(h.getWorldQuaternion(new THREE.Quaternion()).invert()), 0.03).divideScalar(ws);
    h.add(o); return o;
  };
  const eye = new THREE.Object3D(); eye.position.set(0, 0.17, 0.02); bones.neck_01.add(eye);
  Object.assign(hero, { root, bones, mixer, act, clips, bind, eye, grip,
    arms: { L: { up: bones.upperarm_l, lo: bones.lowerarm_l, hand: bones.hand_l, side: -1 },
            R: { up: bones.upperarm_r, lo: bones.lowerarm_r, hand: bones.hand_r, side: 1 } } });
  hero.wrist = { L: wrist('l'), R: wrist('r') };               // the ropes fire from these (see the rope section)
  pelvis.visible = false;                                        // retire the simple body
  model.add(root);
  hero.ready = true;
}
export const heroLoaded = loadHero().catch(e => console.warn('character model failed to load, keeping the simple body', e)).finally(playReady);
setTimeout(playReady, 20000);                                   // a very slow connection can still play with the simple body
