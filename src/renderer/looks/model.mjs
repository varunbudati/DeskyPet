// The 3D look. One rigged cat model (assets/model/cat.glb) is cloned per cat,
// painted from her pixel design (coatOf), posed by the clip that matches her
// pose, and drawn by ONE offscreen WebGL renderer; the result is copied into
// her own 2D canvas, which has the pixel look's frame (64x48 logical px) and
// anchors. The sprite is never mirrored: she yaws instead.
//
// Nothing may import this statically except the overlay's lazy import(): it
// pulls in three.js, which Pixel and Photo users should never load.
import * as THREE from '../vendor/three/three.module.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { clone as cloneSkinned } from '../vendor/three/SkeletonUtils.js';
import { coatOf } from './coat.mjs';
import { pixelAnchor, PIXEL_HEIGHT } from '../logic/metrics.mjs';
import { LW, LH } from './pixel.mjs';
import { BW, BH } from './bed.mjs';
import { DEFAULT_BANDANA } from '../logic/accessories.mjs';

const RAD = Math.PI / 180;
const TILT = 15 * RAD;           // the camera looks this far down
const FADE = 0.25;               // seconds of cross-fade between clips
const TURN = 720;                // degrees a second she turns at when her facing changes
// Climbing and being held are taller than the 64x48 frame at full size, so those two poses get a
// taller canvas (logical px of extra rows above / below) instead of being drawn smaller.
const EXTRA = { climb: { up: 8, down: 0 }, held: { up: 0, down: 5 } };
const NO_EXTRA = { up: 0, down: 0 };
// A worn item that rises above (or hangs below) her in a pose gets rows of its own, only while she wears it,
// so a bare cat keeps her exact frame. { item: { pose: { up, down } } }, measured by the 3d-accessories scenario.
const EXTRA_WORN = {
  santa: { jump: { up: 6 }, fall: { up: 16 }, pet: { up: 14 }, bellyroll: { down: 10 }, stretch: { down: 10 } },
  party: { jump: { up: 6 }, fall: { up: 16 }, pet: { up: 12 }, bellyroll: { down: 8 }, stretch: { down: 8 } },
  bow: { fall: { up: 12 }, pet: { up: 6 }, bellyroll: { down: 6 } },
  bandana: { fall: { up: 12 } },
};
// The merged frame size per item and pose, built once so the per-frame callers allocate nothing.
const MERGED = {};
for (const [item, poses] of Object.entries(EXTRA_WORN)) {
  MERGED[item] = {};
  for (const [pose, w] of Object.entries(poses)) { const base = EXTRA[pose] || NO_EXTRA; MERGED[item][pose] = Object.freeze({ up: Math.max(base.up, w.up || 0), down: Math.max(base.down, w.down || 0) }); }
}
export const extraFor = (pose, acc) => (acc && MERGED[acc.item]?.[pose]) || EXTRA[pose] || NO_EXTRA;
const FEET_LIFT = 1.5;           // her lowest paw renders about this far (logical px) below the model origin under the camera tilt; lifting keeps her feet on the anchor line
const WALL_X = 8;                // in `climb` her paws grip the plane x = +8 of the model
const ONE_SHOT = new Set(['stretch', 'jump', 'bat']);   // hold their last frame
const SLOW = new Set(['sit', 'loaf', 'sleep', 'cuddle', 'stand', 'pet']);   // same set as pixel's: resting

/* ---------- pure helpers (tested) ---------- */

export const clipFor = pose => (pose === 'sniff' ? 'stand' : pose);

// Yaw in radians from "facing the viewer"; positive turns her towards screen right.
// walk/jump/fall: profile turned 15 deg to the viewer; climb: facing the wall;
// held: nearly front-on; cuddle: three-quarters towards the partner; the rest: three-quarters.
export function yawFor(pose, facing, partnerDx = 0) {
  const f = facing < 0 ? -1 : 1;
  switch (pose) {
    case 'walk': case 'jump': case 'fall': return f * 75 * RAD;
    case 'climb': return f * 90 * RAD;
    case 'held': return f * 15 * RAD;
    case 'cuddle': return (partnerDx < 0 ? -1 : partnerDx > 0 ? 1 : f) * 50 * RAD;
    default: return f * 45 * RAD;
  }
}

// Time is painted in steps: `moving` fps (the smoothness setting) while she moves, a cross-fade
// or a turn runs (`fast`), 4 fps while she rests. The same step decides when to repaint and which
// moment of the clip is drawn.
export const stepFps = (pose, fast, moving = 20) => (SLOW.has(pose) && !fast ? 4 : moving);
export const frameStep = (pose, t, fast = false, moving = 20) => Math.floor(t * stepFps(pose, fast, moving) + 1e-9);

// Sleeping and cuddling cats have their eyes shut; the brain only sends blink/happy/wide/open.
export const faceFor = (pose, face) => (pose === 'sleep' || pose === 'cuddle' ? 'sleep' : face);

// One step of turning `current` (radians) towards `target` by the short way, at `degPerSec`.
export function turnToward(current, target, dt, degPerSec) {
  if (!(dt > 0)) return current;
  let d = (target - current) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
  const max = degPerSec * RAD * dt;
  if (Math.abs(d) <= max) return target;
  return current + Math.sign(d) * max;
}

// Which clips to blend, and how, at real time `t` (sampled at `ts`, which a slow step may hold a
// little behind). `s` is the cat's clip state; a clip switch starts a cross-fade from the old clip's
// own time at the switch, which then only moves forward.
export function planClip(s, clip, t, ts, since) {
  if (s.clip !== clip) {
    if (s.clip) { s.prev = { clip: s.clip, time: t - s.clipSince }; s.fadeStart = t; s.fadeEnd = t + FADE; }
    s.clip = clip; s.clipSince = since;
  } else if (since !== s.clipSince) s.clipSince = since;
  const cur = { clip, time: ts - s.clipSince, weight: 1 };
  if (s.prev && t < s.fadeEnd) {
    const w = Math.min(1, Math.max(0, (ts - s.fadeStart) / FADE));
    cur.weight = w;
    return { cur, prev: { clip: s.prev.clip, time: s.prev.time + Math.max(0, ts - s.fadeStart), weight: 1 - w } };
  }
  s.prev = null;
  return { cur, prev: null };
}

// A JS mirror of the shader's calico/tortie patch noise (same hash, same octaves), so a test
// can measure how much of a cat the patches cover. `kind` is 'calico' or 'tortie'.
const fract = x => x - Math.floor(x);
function h31(x, y, z) { x = fract(x * 0.3183099 + 0.1) * 17; y = fract(y * 0.3183099 + 0.1) * 17; z = fract(z * 0.3183099 + 0.1) * 17; return fract(x * y * z * (x + y + z)); }
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = fract(x), fy = fract(y), fz = fract(z);
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const H = (a, b, c) => h31(ix + a, iy + b, iz + c), mx = (a, b, t) => a + (b - a) * t;
  return mx(mx(mx(H(0, 0, 0), H(1, 0, 0), fx), mx(H(0, 1, 0), H(1, 1, 0), fx), fy), mx(mx(H(0, 0, 1), H(1, 0, 1), fx), mx(H(0, 1, 1), H(1, 1, 1), fx), fy), fz);
}
export const PATCH = {
  calico: { f1: 0.14, f2: 0.3, w1: 0.65, edge: [0.585, 0.635] },   // a few distinct blobs, about a fifth of the coat
  tortie: { f1: 0.2, f2: 0.45, w1: 0.6, edge: [0.47, 0.53] },      // mottled, about half
};
export function patchNoise(kind, x, y, z, seed) {
  const c = PATCH[kind], sx = seed * 7.13, sy = seed * 3.7, sz = seed * 5.1;
  return vnoise(x * c.f1 + sx, y * c.f1 + sy, z * c.f1 + sz) * c.w1 + vnoise(x * c.f2 + sx, y * c.f2 + sy, z * c.f2 + sz) * (1 - c.w1);
}
// Seeded from the cat's id (not her coat), so her markings never move when something else about her changes.
export const patchSeed = key => { let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 9973; return 1 + h / 9973 * 6; };

/* ---------- support probe ---------- */

let supportedCache;
export function supported() {
  if (unusable) return false;
  if (supportedCache !== undefined) return supportedCache;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    supportedCache = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { supportedCache = false; }
  return supportedCache;
}

// The shared renderer can lose its GPU context (driver reset, GPU process crash). While it is
// lost, or if it cannot be created at all, 3D is unusable: supported() returns false, draw() throws
// a clean Error, and onLost callbacks run so the overlay can fall back to pixel (a callback added
// while already unusable runs at once). If the browser restores the context, 3D is usable again
// and onRestored callbacks run.
let unusable = false;
const lostCbs = [], restoredCbs = [];
export function onLost(cb) { lostCbs.push(cb); if (unusable) cb(); }
export function onRestored(cb) { restoredCbs.push(cb); }
const run = cbs => { for (const cb of [...cbs]) { try { cb(); } catch { /* a callback must not break the others */ } } };
function markUnusable() {
  if (unusable) return;
  unusable = true; supportedCache = false;
  run(lostCbs);
}
function markRestored() {
  if (!unusable) return;
  unusable = false; supportedCache = undefined;
  cacheEpoch++;                       // every cat repaints
  resetBed();                         // the bed object is made afresh and its picture painted again
  run(restoredCbs);
}
// For the simulator: force a loss / restore of the shared context (WEBGL_lose_context).
export function loseContext(restore = false) {
  const ext = renderer?.getContext().getExtension('WEBGL_lose_context');
  if (!ext) return false;
  ext.loseContext();
  if (restore) setTimeout(() => { try { ext.restoreContext(); } catch { /* already restored */ } }, 50);
  return true;
}

/* ---------- model loading ---------- */

let model = null, loadPromise = null;
export function load(url) {
  if (!loadPromise) {
    loadPromise = new GLTFLoader().loadAsync(url).then(g => {
      const clips = new Map(g.animations.map(a => [a.name, a]));
      model = { scene: g.scene, clips };
      const probe = makeInstance('');           // measured once, here, so the first pick-up does not hitch
      try { measureHeld(probe); } finally { freeInstance(probe); }
    }).catch(e => { loadPromise = null; model = null; throw e; });   // a later look change may try again
  }
  return loadPromise;
}
export const ready = () => !!model;

/* ---------- the one renderer ---------- */

let renderer, scene, camera, canvasW = 0, canvasH = 0;
const onContextLost = ev => { ev.preventDefault(); markUnusable(); };
// Let go of everything this module holds: the renderer and its GPU context, the model and its geometry. For a window that
// drew with it only for a while (the photo booth); a later load() / draw() builds them again.
export function disposeAll() {
  if (renderer) {
    const el = renderer.domElement;
    el.removeEventListener('webglcontextlost', onContextLost);
    el.removeEventListener('webglcontextrestored', markRestored);   // freeing the context on purpose is not a loss
    try { renderer.dispose(); renderer.forceContextLoss(); } catch { /* already gone */ }
    renderer = scene = camera = undefined; canvasW = canvasH = 0;
  }
  if (model) { try { model.scene.traverse(o => { o.geometry?.dispose?.(); }); } catch { /* nothing to free */ } }
  model = null; loadPromise = null; cacheEpoch++;
  resetBed();
}
function setup() {
  if (renderer) return;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'low-power' });
  } catch (e) {
    markUnusable();
    throw new Error('3D look unavailable: ' + (e && e.message || e));
  }
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', markRestored);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.setScissorTest(true);
  scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb9a99a, 1.55);
  const sun = new THREE.DirectionalLight(0xfff4e6, 1.9);
  sun.position.set(-40, 80, 70);
  scene.add(hemi, sun);
  camera = new THREE.OrthographicCamera(-32, 32, 45, -3, 1, 400);
  camera.position.set(0, Math.sin(TILT), Math.cos(TILT)).multiplyScalar(150);
  camera.lookAt(0, 0, 0);
}

/* ---------- coat material ---------- */

const lin = c => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
const WHITE_RGB = [1, 1, 1];

const VERT_DECL = `varying vec3 vRest; varying vec4 vMask; attribute vec4 color;\n`;
const FRAG_DECL = `
varying vec3 vRest; varying vec4 vMask;
uniform vec3 uCoat, uStripe, uLight, uPatch, uPaw, uBib, uMuzzle;
uniform vec4 uA; // x stripes, y patches (1 calico, 2 tortie), z points, w seed
uniform vec4 uB; // x hasBib, y hasMuzzle, z whiteChest, w socks-or-points
float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float band(float v, float width) { return smoothstep(1.0 - width - 0.18, 1.0 - width + 0.1, v); }
`;
const F3 = n => n.toFixed(3);
const FRAG_COLOR = `
{
  vec3 p = vRest;
  vec3 seedp = vec3(uA.w * 7.13, uA.w * 3.7, uA.w * 5.1);
  float head = smoothstep(6.5, 9.5, p.x) * smoothstep(9.5, 13.0, p.y);
  float tail = 1.0 - smoothstep(-17.5, -15.5, p.x);
  float ear = smoothstep(24.8, 26.4, p.y) * smoothstep(3.0, 6.0, p.x);
  float torso = (1.0 - head) * (1.0 - tail);
  vec3 col = uA.z > 0.5 ? uLight : uCoat;
  float patchMask = 0.0;
  // calico / tortie patches: seeded noise in object space
  if (uA.y > 0.5) {
    bool tortie = uA.y > 1.5;
    float n = tortie ? vnoise(p * ${F3(PATCH.tortie.f1)} + seedp) * ${F3(PATCH.tortie.w1)} + vnoise(p * ${F3(PATCH.tortie.f2)} + seedp) * ${F3(1 - PATCH.tortie.w1)}
                     : vnoise(p * ${F3(PATCH.calico.f1)} + seedp) * ${F3(PATCH.calico.w1)} + vnoise(p * ${F3(PATCH.calico.f2)} + seedp) * ${F3(1 - PATCH.calico.w1)};
    patchMask = tortie ? smoothstep(${F3(PATCH.tortie.edge[0])}, ${F3(PATCH.tortie.edge[1])}, n) : smoothstep(${F3(PATCH.calico.edge[0])}, ${F3(PATCH.calico.edge[1])}, n);
    // one face patch over a cheek and an eye, like the pixel look's, plus a blaze over the brow and
    // forehead, so it also shows from the other side of her head
    float cheek = smoothstep(2.0, 5.0, -p.z) * smoothstep(8.0, 11.0, p.x) * smoothstep(12.0, 16.0, p.y) * (1.0 - smoothstep(24.0, 27.0, p.y) * 0.4);
    float blaze = (1.0 - smoothstep(2.0, 5.0, abs(p.z + 1.0))) * smoothstep(10.0, 13.0, p.x) * smoothstep(16.0, 19.5, p.y);
    float face = max(cheek, blaze);
    patchMask = max(patchMask, uA.y < 1.5 ? face : face * 0.95);
    col = mix(col, uPatch, patchMask);
  }
  // pointed: light body, coat-coloured ears, face mask, tail
  float pointsMask = 0.0;
  if (uA.z > 0.5) {
    float mask = max(smoothstep(0.1, 0.5, vMask.b) * smoothstep(12.5, 14.5, p.x), ear);
    pointsMask = max(max(mask, tail), smoothstep(0.2, 0.6, vMask.g));
    col = mix(col, uCoat, pointsMask);
  }
  // tabby markings from rest-pose positions, so they stay put as she moves
  if (uA.x > 0.5) {
    float wob = vnoise(p * 0.28 + seedp) * 2.2;
    float bodyBands = band(sin((p.x + wob + p.y * 0.18) * 0.85) * 0.5 + 0.5, 0.24);
    bodyBands *= smoothstep(7.0, 13.5, p.y);                       // fade out on the belly
    float legZone = (1.0 - smoothstep(8.5, 11.0, p.y));
    float legBands = band(sin(p.y * 1.25 + wob * 0.3) * 0.5 + 0.5, 0.3) * legZone * (1.0 - smoothstep(0.6, 3.2, vMask.g));
    float d = length(p.xy - vec2(-14.0, 12.0));
    float tailBands = band(sin(d * 1.1) * 0.5 + 0.5, 0.38);
    float fore = band(sin(p.z * 1.35) * 0.5 + 0.5, 0.35) * smoothstep(20.5, 23.5, p.y) * (1.0 - smoothstep(24.5, 28.5, p.y) * 0.5) * smoothstep(7.0, 9.5, p.x) * (1.0 - smoothstep(15.0, 17.5, p.x));
    float m = bodyBands * torso * (1.0 - head) + legBands * torso + tailBands * tail + fore * head;
    m = max(m, 0.0);
    if (uA.z > 0.5) m *= pointsMask;
    vec3 sc = mix(uStripe, uPatch * 0.5, patchMask * (uA.y > 0.5 ? 1.0 : 0.0));
    col = mix(col, sc, clamp(m, 0.0, 1.0) * 0.92);
    // dark tail tip
    col = mix(col, sc, smoothstep(0.35, 0.7, vMask.a));
  } else if (uA.z > 0.5) {
    col = mix(col, uCoat, smoothstep(0.35, 0.7, vMask.a));
  }
  // white parts from the masks
  if (uB.x > 0.5) col = mix(col, uBib, smoothstep(0.15, 0.55, vMask.r) * (uB.z > 0.5 ? 1.0 : 0.85));
  if (uB.w > 0.5) col = mix(col, uPaw, smoothstep(0.2, 0.6, vMask.g));
  if (uB.y > 0.5) col = mix(col, uMuzzle, smoothstep(0.3, 0.72, vMask.b));
  diffuseColor.rgb = col;
}
`;

function makeCoatMaterial() {
  const u = {
    uCoat: { value: new THREE.Color() }, uStripe: { value: new THREE.Color() }, uLight: { value: new THREE.Color() },
    uPatch: { value: new THREE.Color() }, uPaw: { value: new THREE.Color() }, uBib: { value: new THREE.Color() }, uMuzzle: { value: new THREE.Color() },
    uA: { value: new THREE.Vector4() }, uB: { value: new THREE.Vector4() },
  };
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = VERT_DECL + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vMask = color;');
    sh.fragmentShader = FRAG_DECL + sh.fragmentShader.replace('#include <color_fragment>', FRAG_COLOR);
  };
  m.customProgramCacheKey = () => 'catcoat1';
  m.userData.u = u;
  return m;
}


function paintCoat(mat, coat, seed) {
  const u = mat.userData.u;
  u.uCoat.value.copy(lin(coat.coat)); u.uStripe.value.copy(lin(coat.stripe)); u.uLight.value.copy(lin(coat.light));
  u.uPatch.value.copy(lin(coat.patches || coat.coat));
  u.uPaw.value.copy(lin(coat.paw)); u.uBib.value.copy(lin(coat.bib || WHITE_RGB)); u.uMuzzle.value.copy(lin(coat.muzzle || WHITE_RGB));
  u.uA.value.set(coat.stripes ? 1 : 0, coat.patches ? (coat.mottled ? 2 : 1) : 0, coat.points ? 1 : 0, seed);
  u.uB.value.set(coat.bib ? 1 : 0, coat.muzzle ? 1 : 0, coat.whiteChest ? 1 : 0, coat.whiteSocks || coat.points ? 1 : 0);
}

// Everything that depends only on the coat: the coat material, the small parts' colours and
// whether the collar shows. Runs when a cat's coat changes, not per repaint.
function paintCat(inst, coat) {
  inst.coatKey = coat.key;
  paintCoat(inst.mats.Coat, coat, inst.seed);
  const m = inst.mats;
  m.Eye?.color.copy(lin(coat.eyes)); m.Nose?.color.copy(lin(coat.nose)); m.EarIn?.color.copy(lin(coat.earIn));
  m.Collar?.color.copy(lin(coat.collar || coat.eyes)); m.Tag?.color.copy(lin(coat.tag || coat.eyes));
  for (const o of inst.parts.Collar || []) o.visible = !!coat.collar;
  for (const o of inst.parts.Tag || []) o.visible = !!coat.collar;
}

let cacheEpoch = 0;
const coatByDesign = new WeakMap();
function coatFor(design, collarOverride) {
  const co = collarOverride || '';
  let by = coatByDesign.get(design);
  if (!by) { by = new Map(); coatByDesign.set(design, by); }
  let c = by.get(co);
  if (!c) { c = coatOf(design, collarOverride); by.set(co, c); }
  return c;
}


/* ---------- accessories ---------- */
// Built in code (small three.js meshes), not in the glb: a few primitives each, no extra file or
// build step. Each is placed in the model's rest pose (x forward, y up, z sideways; the head's
// centre is about (11, 20, 0)) and parented to the head bone through its inverse bind matrix, so it
// follows every clip. Colours are sRGB hex.
const ACC = { red: 0xc8283a, white: 0xf6f1e7, pink: 0xe8588c, darkPink: 0xb03a6a, yellow: 0xffd84a, blue: 0x5ec8e8, glass: 0x2a2018 };
function accMesh(geo, color, pos, rot, scale) {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
  m.position.set(...pos); if (rot) m.rotation.set(...rot); if (scale) m.scale.set(...scale);
  return m;
}
const sph = r => new THREE.SphereGeometry(r, 12, 8);
// The pieces of an accessory, in rest-pose coordinates. `bandana` is the colour of the bandana (hex string).
export function buildAccessory(item, bandana) {
  const g = new THREE.Group();
  if (item === 'santa') {
    const hat = new THREE.Group();
    hat.add(accMesh(new THREE.ConeGeometry(6.2, 12, 20, 1, true), ACC.red, [0, 6, 0]));
    hat.add(accMesh(new THREE.TorusGeometry(6.4, 1.5, 8, 24), ACC.white, [0, .4, 0], [Math.PI / 2, 0, 0]));
    hat.add(accMesh(sph(2.1), ACC.white, [0, 12.2, 0]));
    hat.position.set(10.2, 25.1, 0); hat.rotation.z = 0.5;
    g.add(hat);
  } else if (item === 'party') {
    const hat = new THREE.Group();
    hat.add(accMesh(new THREE.ConeGeometry(4, 11, 20, 1, true), ACC.pink, [0, 5.5, 0]));
    for (const [y, c] of [[2.6, ACC.yellow], [5.8, ACC.blue]]) hat.add(accMesh(new THREE.TorusGeometry(4 * (1 - y / 11) + .15, .45, 6, 20), c, [0, y, 0], [Math.PI / 2, 0, 0]));
    hat.add(accMesh(sph(1.4), ACC.yellow, [0, 11.2, 0]));
    hat.position.set(11, 25.6, 0); hat.rotation.z = 0.12;
    g.add(hat);
  } else if (item === 'bow') {
    const bow = new THREE.Group();
    for (const s of [-1, 1]) bow.add(accMesh(sph(1), ACC.pink, [s * 2.6, 0, 0], [0, 0, s * .35], [2.6, 1.7, 1]));
    bow.add(accMesh(sph(1.4), ACC.darkPink, [0, 0, 0]));
    bow.position.set(10, 27, 5.5); bow.rotation.set(.2, .3, -.2);
    g.add(bow);
  } else if (item === 'bandana') {
    const c = new THREE.Color(bandana || DEFAULT_BANDANA);
    const cloth = new THREE.Group();
    cloth.add(accMesh(new THREE.TorusGeometry(5.7, 1, 8, 28), c, [0, 0, 0], [Math.PI / 2, 0, 0]));
    cloth.add(accMesh(new THREE.ConeGeometry(5.2, 7.5, 3), c, [4.6, -2.6, 0], [0, 0, Math.PI + .25], [.45, 1, 1.15]));
    cloth.position.set(12, 12.6, 0);
    g.add(cloth);
  } else if (item === 'glasses') {
    for (const s of [-1, 1]) g.add(accMesh(new THREE.TorusGeometry(2.7, .5, 6, 20), ACC.glass, [18.2, 20.6, s * 4.6], [0, Math.PI / 2, 0]));
    g.add(accMesh(new THREE.CylinderGeometry(.4, .4, 3.4, 6), ACC.glass, [18.3, 20.9, 0], [Math.PI / 2, 0, 0]));
  }
  return g;
}
// Poses an item is left off in: carried by the scruff her head is at the top edge of the frame and a hat
// would be cut off (as on 1.6.1). Everything else fits, with extra rows while worn (EXTRA_WORN).
export const hiddenIn3d = (item, pose) => (item === 'santa' || item === 'party') && pose === 'held';
function disposeGroup(g) { g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); g.removeFromParent(); }
// Wear (or take off) an accessory. The head bone's inverse bind matrix turns rest-pose coordinates
// into the bone's own space, so the piece moves with the head in every clip.
// Only the bandana is dyed (it follows the collar), so only its key carries a colour: a collar-colour
// drag never rebuilds a hat, bow or glasses.
export function wear(inst, acc, bandana) {
  const dye = acc && acc.item === 'bandana' ? (acc.colour || bandana || DEFAULT_BANDANA) : '';
  const key = acc ? (dye ? `${acc.key}|${dye}` : acc.key) : '';
  if (inst.accKey === key) return;
  inst.accKey = key;
  if (inst.accGroup) { disposeGroup(inst.accGroup); inst.accGroup = null; }
  if (!acc || !inst.head) return;
  const sk = [...inst.skeletons].find(k => k.bones.includes(inst.head));
  if (!sk) console.warn('3D look: the head bone is in no skeleton; the accessory is not placed');
  const g = buildAccessory(acc.item, dye);
  g.matrixAutoUpdate = false;
  g.matrix.copy(sk ? sk.boneInverses[sk.bones.indexOf(inst.head)] : new THREE.Matrix4());
  inst.head.add(g);
  inst.accGroup = g;
}

/* ---------- per-cat instance ---------- */

// face -> the model's morph target. `chatter` (a bird watcher's quick jaw) has no target of its own: wide eyes, so it never flickers to a neutral face between wide and chatter.
export const FACE_KEY = { blink: 'blink', happy: 'happy', sleep: 'sleep', wide: 'wide', chatter: 'wide' };
function makeInstance(id) {
  const root = cloneSkinned(model.scene);
  const mats = {};
  const meshes = [];
  const parts = {};
  const skeletons = new Set();
  root.traverse(o => {
    if (!o.isSkinnedMesh && !o.isMesh) return;
    o.frustumCulled = false;
    if (o.skeleton) skeletons.add(o.skeleton);
    const name = o.material.name;
    let m = mats[name];
    if (!m) {
      if (name === 'Coat') m = makeCoatMaterial();
      else if (name === 'Shine') m = new THREE.MeshBasicMaterial({ color: 0xffffff });
      else m = new THREE.MeshLambertMaterial({ color: o.material.color.clone(), side: THREE.DoubleSide });
      if (name === 'Pupil') m.color.set(0x0a0907);
      m.name = name; mats[name] = m;
    }
    o.material = m;
    if (name === 'Collar' || name === 'Tag') (parts[name] ||= []).push(o);
    meshes.push(o);
  });
  const head = root.getObjectByName('head');
  return { id, seed: patchSeed(String(id)), yaw: null, yawT: 0, turning: false, root, mixer: new THREE.AnimationMixer(root), mats, meshes, parts, head, skeletons, actions: new Map(),
    clip: null, clipSince: 0, prev: null, fadeStart: -9, coatKey: '', faceKey: '', fadeEnd: -9, accKey: '', accGroup: null };
}

function actionOf(inst, name) {
  let a = inst.actions.get(name);
  if (!a) {
    const clip = model.clips.get(name) || model.clips.get('stand');
    a = inst.mixer.clipAction(clip); a.setLoop(THREE.LoopRepeat, Infinity); a.play(); a.enabled = true; a.weight = 0;
    inst.actions.set(name, a);
  }
  return a;
}
function timeIn(a, name, ct) {
  const dur = a.getClip().duration;
  return ONE_SHOT.has(name) ? Math.min(Math.max(ct, 0), dur - 1e-4) : ((ct % dur) + dur) % dur;
}

function applyClip(inst, clip, t, ts, since) {
  const p = planClip(inst, clip, t, ts, since);
  for (const [n, a] of inst.actions) if (n !== clip && !(p.prev && n === p.prev.clip)) a.weight = 0;
  const cur = actionOf(inst, clip);
  cur.time = timeIn(cur, clip, p.cur.time); cur.weight = p.cur.weight;
  if (p.prev) {
    const pa = actionOf(inst, p.prev.clip);
    pa.time = timeIn(pa, p.prev.clip, p.prev.time); pa.weight = p.prev.weight;
  }
  inst.mixer.update(0);
}

function applyFace(inst, face, twitch, fluffy) {
  const key = `${face}|${twitch}|${fluffy}`;
  if (key === inst.faceKey) return;
  inst.faceKey = key;
  const want = { blink: 0, happy: 0, sleep: 0, wide: 0, twitch: twitch ? 1 : 0, fluffCheeks: fluffy ? 1 : 0, fluffTail: fluffy ? 1 : 0 };
  if (FACE_KEY[face]) want[FACE_KEY[face]] = 1;
  for (const m of inst.meshes) {
    const d = m.morphTargetDictionary; if (!d) continue;
    for (const k in want) if (d[k] !== undefined) m.morphTargetInfluences[d[k]] = want[k];
  }
}

// Where, in the model's own units, the top-centre of her head sits in `held` (measured once, in load()).
let heldTop = null;
function measureHeld(inst) {
  const clip = model.clips.get('held');
  const a = actionOf(inst, 'held');
  for (const [, x] of inst.actions) x.weight = 0;
  a.weight = 1;
  const ys = [], xs = [], zs = [], box = new THREE.Box3(), v = new THREE.Vector3();
  inst.root.rotation.set(0, 0, 0); inst.root.scale.setScalar(1); inst.root.position.set(0, 0, 0);
  for (let k = 0; k < 6; k++) {
    a.time = clip.duration * k / 6 * 0.999; inst.mixer.update(0);
    inst.root.updateMatrixWorld(true);
    let top = -1e9;
    for (const m of inst.meshes) { if (m.geometry.attributes.position.count < 100 && !m.isSkinnedMesh) continue; m.computeBoundingBox(); box.copy(m.boundingBox).applyMatrix4(m.matrixWorld); top = Math.max(top, box.max.y); }
    inst.head.getWorldPosition(v);
    ys.push(top); xs.push(v.x); zs.push(v.z);
  }
  const avg = l => l.reduce((s, q) => s + q, 0) / l.length;
  heldTop = { y: Math.max(...ys), x: avg(xs), z: avg(zs) };
  a.weight = 0;
}

function freeInstance(inst) {
  if (inst.accGroup) { disposeGroup(inst.accGroup); inst.accGroup = null; }
  inst.mixer.stopAllAction(); inst.mixer.uncacheRoot(inst.root);
  for (const sk of inst.skeletons) sk.dispose();   // its bone texture; the geometry is shared, so it stays
  for (const m of Object.values(inst.mats)) m.dispose();
  inst.root.removeFromParent();
}

/* ---------- look interface ---------- */

export function createSprite(catId) {
  const el = document.createElement('canvas');
  el.className = 'sprite model';
  return {
    id: catId, el, ctx: el.getContext('2d'), scale: 3, dpr: 1, rows: LH, sized: false, pose: 'stand', facing: 1, inst: null, worn: null,
    // what was last painted, compared as plain values so an idle repaint check allocates nothing
    last: { design: null, co: undefined, acc: null, pose: '', face: '', step: -1, fast: false, facing: 0, pdx: 0, sq: -1, twitch: false, scale: 0, dpr: 0, epoch: -1 },
    get width() { return LW * this.scale; },
    get height() { return PIXEL_HEIGHT * this.scale; },       // her visible height (for the name tag)
    get cssHeight() { return this.rows * this.scale; },       // the canvas: climbing and held have extra rows
    anchor() {
      let [ax, ay] = pixelAnchor(this.pose);
      if (this.pose === 'climb' && this.facing < 0) ax = LW - ax;   // 3D sprites are placed unmirrored
      return [ax * this.scale, (ay + extraFor(this.pose, this.worn).up) * this.scale];
    },
    hitTest(lx, ly) {
      const x = Math.floor(lx * this.dpr), y = Math.floor(ly * this.dpr);
      if (x < 0 || y < 0 || x >= el.width || y >= el.height) return false;
      return this.ctx.getImageData(x, y, 1, 1).data[3] > 40;
    },
  };
}

export function draw(sprite, { design, pose, face = 'open', t, since = 0, facing = 1, partnerDx = 0, scale = 3, dpr = 1, collarOverride, accessory = null, twitch = false, fps = 20 }) {
  if (!model) return false;
  if (unusable) throw new Error('3D look unavailable: the WebGL context was lost');
  const inst0 = sprite.inst, L = sprite.last;
  const clip = clipFor(pose), f = facing < 0 ? -1 : 1, shown = faceFor(pose, face);
  const target = yawFor(pose, f, partnerDx);
  // A clip switch, a cross-fade in progress or a turn runs at the moving rate even for resting poses.
  const switching = !!inst0 && !!inst0.clip && inst0.clip !== clip;
  const fast = !!inst0 && (switching || t < inst0.fadeEnd || inst0.yaw !== null && inst0.yaw !== target);
  const step = frameStep(pose, t, fast, fps);
  const pdx = pose === 'cuddle' ? Math.sign(partnerDx) : 0, sq = Math.floor(Math.max(0, since) * 4);
  sprite.pose = pose; sprite.facing = f;
  if (L.step === step && L.fast === fast && L.pose === pose && L.design === design && L.co === collarOverride && L.acc === accessory && L.face === shown && L.facing === f
      && L.pdx === pdx && L.sq === sq && L.twitch === twitch && L.scale === scale && L.dpr === dpr && L.epoch === cacheEpoch) return false;
  L.step = step; L.fast = fast; L.pose = pose; L.design = design; L.co = collarOverride; L.acc = accessory; L.face = shown; L.facing = f;
  L.pdx = pdx; L.sq = sq; L.twitch = twitch; L.scale = scale; L.dpr = dpr; L.epoch = cacheEpoch;
  const coat = coatFor(design, collarOverride);
  setup();

  const worn = accessory && !hiddenIn3d(accessory.item, pose) ? accessory : null;
  sprite.worn = worn;
  const ex = extraFor(pose, worn), rows = LH + ex.up + ex.down;
  const w = LW * scale * dpr, h = rows * scale * dpr;
  if (sprite.scale !== scale || sprite.dpr !== dpr || sprite.rows !== rows || !sprite.sized) {
    sprite.sized = true;
    sprite.scale = scale; sprite.dpr = dpr; sprite.rows = rows;
    sprite.el.width = w; sprite.el.height = h;
    sprite.el.style.width = LW * scale + 'px'; sprite.el.style.height = rows * scale + 'px';
  }
  const inst = sprite.inst || (sprite.inst = makeInstance(sprite.id));
  if (inst.coatKey !== coat.key) paintCat(inst, coat);   // colours only change with the coat
  wear(inst, worn, collarOverride || design.collar);

  if (pose === 'held' && !heldTop) { measureHeld(inst); inst.clip = null; inst.prev = null; inst.faceKey = ''; }   // only if load() could not
  // A switch starts its cross-fade at the real time; otherwise she is drawn at the step's time.
  applyClip(inst, clip, t, switching ? t : step / stepFps(pose, fast, fps), since);
  applyFace(inst, shown, twitch, coat.fluffy);

  // She turns to her new facing instead of snapping (the first frame of a turn holds the old yaw).
  const yaw = inst.yaw === null ? target : turnToward(inst.yaw, target, inst.turning ? Math.min(0.25, t - inst.yawT) : 0, TURN);
  inst.yaw = yaw; inst.yawT = t; inst.turning = yaw !== target;

  // Placement: the model's origin (feet centre) lands on the anchor pixel (ox, oy), counted from the
  // top of the normal frame (the canvas starts `ex.up` rows higher).
  const rot = yaw - Math.PI / 2;           // the model faces +X; yaw 0 faces the viewer (+Z)
  inst.root.rotation.set(0, rot, 0);
  inst.root.scale.setScalar(1);
  let ox = 32, oy = 45 - FEET_LIFT;
  if (pose === 'climb') { ox = f < 0 ? LW - 47 + WALL_X : 47 - WALL_X; oy = 45; }
  else if (pose === 'held' && heldTop) {
    // the top of her head, rotated by her yaw, goes to the held anchor [32, 3]
    const hx = heldTop.x * Math.cos(rot) + heldTop.z * Math.sin(rot), hz = -heldTop.x * Math.sin(rot) + heldTop.z * Math.cos(rot);
    ox = 32 - hx; oy = 3 + heldTop.y * Math.cos(TILT) - hz * Math.sin(TILT);
  }
  camera.left = -ox; camera.right = LW - ox; camera.top = oy + ex.up; camera.bottom = oy + ex.up - rows;
  camera.updateProjectionMatrix();

  if (w > canvasW || h > canvasH) {
    canvasW = Math.max(canvasW, w); canvasH = Math.max(canvasH, h);
    renderer.setSize(canvasW, canvasH, false);
  }
  renderer.setViewport(0, 0, w, h);
  renderer.setScissor(0, 0, w, h);
  renderer.clear();
  scene.add(inst.root);
  renderer.render(scene, camera);
  scene.remove(inst.root);

  const c = sprite.ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  c.drawImage(renderer.domElement, 0, canvasH - h, w, h, 0, 0, w, h);
  return true;
}

/* ---------- the cat bed (the bed object only; the cats are not touched) ---------- */

// A squashed torus for the rim, a dish inside it and a base disc, in the cats' own scene and light (1 unit = 1 logical pixel, origin = the
// middle of the floor under it). Painted once per look and size by the overlay extra (extras/bed.mjs), not per frame.
// A lost GPU context (or disposeAll) throws the object away; the next drawBed makes it again, and bedGeneration() changes so the extra repaints.
let bedObj = null, bedGen = 0;
export const bedGeneration = () => bedGen;
function resetBed() {
  if (bedObj) { try { bedObj.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); } catch { /* already gone */ } }
  bedObj = null; bedGen++;
}
function makeBed() {
  const g = new THREE.Group();
  const cloth = new THREE.MeshLambertMaterial({ color: 0xdb8a76 });
  const dish = new THREE.MeshLambertMaterial({ color: 0xa6615a });
  const base = new THREE.MeshLambertMaterial({ color: 0x9d4a42 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(27, 7, 16, 56), cloth);
  rim.rotation.x = Math.PI / 2; rim.scale.set(1, 1, 0.75); rim.position.y = 5.25;
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(27, 27, 2, 48), dish);
  inner.position.y = 3;
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 3, 48), base);
  floor.position.y = 1.5;
  g.add(floor, inner, rim);
  return g;
}

// Paint the bed into `canvas` (2D, already sized BW x BH logical pixels at scale * dpr).
export function drawBed(canvas, scale, dpr) {
  if (!model) throw new Error('3D look not loaded');
  if (unusable) throw new Error('3D look unavailable: the WebGL context was lost');
  setup();
  if (!bedObj) bedObj = makeBed();
  const w = BW * scale * dpr, h = BH * scale * dpr;
  camera.left = -BW / 2; camera.right = BW / 2; camera.top = 18; camera.bottom = 18 - BH;
  camera.updateProjectionMatrix();
  if (w > canvasW || h > canvasH) {
    canvasW = Math.max(canvasW, w); canvasH = Math.max(canvasH, h);
    renderer.setSize(canvasW, canvasH, false);
  }
  renderer.setViewport(0, 0, w, h);
  renderer.setScissor(0, 0, w, h);
  renderer.clear();
  scene.add(bedObj);
  renderer.render(scene, camera);
  scene.remove(bedObj);
  const c = canvas.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, w, h);
  c.drawImage(renderer.domElement, 0, canvasH - h, w, h, 0, 0, w, h);
}

export function dispose(sprite) {
  if (sprite.inst) { freeInstance(sprite.inst); sprite.inst = null; }
  sprite.last.epoch = -1;
}
