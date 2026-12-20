// One overlay per display. It only draws: the brain (in the main process)
// sends every frame with global positions, and this overlay draws whichever
// cats touch its display. It also hit-tests the cursor so clicks pass through
// everywhere except on a cat, and reports petting and dragging to the brain.
import { INITIAL, clickThrough } from './logic/clickthrough.mjs';
import { normalizeSettings, SIZE, catSize, catScale } from './logic/settings.mjs';
import { accessoryFor } from './logic/accessories.mjs';
import * as pixel from './looks/pixel.mjs';
import * as photo from './looks/photo.mjs';
import { setStyle } from './looks/style.mjs';
import { DEFAULT_PIXEL } from './logic/catdef.mjs';
import { findPairs } from './logic/pairing.mjs';
import { TOY } from './logic/props.mjs';
import { shadowGeometry } from './logic/shadow.mjs';
import { createSnow } from './looks/snow.mjs';
import { createFall } from './looks/snowfall.mjs';
import { spriteHit, clipBoundary, clipInsets } from './logic/hit.mjs';
import { createExtras } from './extras/index.mjs';

const MARGIN = 320;   // draw cats this far outside the display too (they straddle edges)

const stage = document.getElementById('stage');
const mouse = document.createElement('div');
mouse.className = 'felt-mouse';
const cushion = document.createElement('div');
cushion.className = 'cushion';
stage.append(cushion, mouse);
const snow = createSnow(stage);   // winter drift and paw prints (canvases exist only in season): under everything, never takes a click
const fall = createFall(stage);   // falling snow: one canvas while it snows, above the drift, below every cat
const api = window.pet;
const extras = createExtras({ stage, api, setStyle }, undefined, undefined, { onFail: n => console.warn('[DesktopPet] extra not loaded:', n) });   // what behaviours draw besides cats (bed, bird, laser dot, focus ring); none are installed yet

let settings = normalizeSettings(undefined);
let origin = { x: 0, y: 0 };     // this display's top-left, in global DIPs
let frame = null;
const sprites = new Map();       // cat id -> sprite (each remembers the look that made it)
const cats = new Map();          // cat id -> { id, name, pixel, photos, baseUrl, rev }
let pairs = {};                  // pairKey -> { cuddles: [{ url, h, facing }], rev? } combined cuddle photos
const broken = new Set();        // photo cats whose image failed to load: drawn as pixel
const broken3d = new Set();      // 3D cats whose drawing threw: pixel from then on, until the next cats load
const brokenPairs = new Set();   // pairs whose every cuddle picture failed to load
const cuddlePicks = new Map();   // pairKey -> { bad: Set, shown } pictures that failed here, the one drawn
let preloadDone = false;         // the cats' pictures are preloaded once per cats load
const steeringTags = new Set();  // cats whose tag is showing the steering text
const shadowEls = new Map();     // cat id -> ground shadow element (made when first needed)
const shadowOut = { w: 0, h: 0, opacity: 0, cell: 0 };   // shadowGeometry's result, reused every frame
const tags = new Map();          // cat id -> name tag element
const floatEls = new Map();      // floaty key -> element
const cuddleSprites = new Map(); // pairKey -> combined cuddle sprite
let renderNo = 0;                // counts renders, to tell which combined sprites this frame used
const pairPool = [];             // this frame's cuddling pairs { a, b, key }, reused (no per-frame allocation)
let ct = INITIAL;
let press = null;                // { id, sx, sy, grabbed }
let placing = false;             // pinning a perch: this overlay catches the click
let sentIgnore = true;           // click-through state last sent to the main process
let lastCursor = null;
let hovered = null;

// The 3D look is loaded lazily: looks/model.mjs (and so three.js) is imported only once the look
// is '3d', and only once per page. While it loads, and whenever 3D can't run (no WebGL, the model
// failed to load, the GPU context was lost), every cat draws pixel; the saved setting is untouched.
let model = null;                // the looks/model.mjs module, once imported
let model3d = 'idle';            // 'idle' | 'loading' | 'ready' | 'failed' (read-only, via __petOverlay)
let modelStarted = false;
let hooked = false;              // the loss/restore callbacks are registered once per page
// A throwaway WebGL context: without one, 3D can't run, so don't even fetch three.js.
function webglProbe() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch { return false; }
}
function start3d() {
  if (settings.look !== '3d' || modelStarted) return;
  modelStarted = true;
  model3d = 'loading';
  const fail = () => { model3d = 'failed'; render(); };
  if (!webglProbe()) return fail();
  import('./looks/model.mjs').then(async m => {
    model = m;
    if (!m.supported()) return fail();
    if (!hooked) {
      hooked = true;
      m.onLost(fail);
      // The GPU gave the context back: 3D works again, and every cat may try it afresh.
      m.onRestored(() => { if (m.ready()) { model3d = 'ready'; broken3d.clear(); render(); } });
    }
    // The simulator may point this at a missing file (sim only; the app never sets it).
    await m.load(globalThis.__petModelUrl || new URL('../../assets/model/cat.glb', import.meta.url).href);
    model3d = 'ready';
    render();
  }).catch(fail);
}
const can3d = () => model3d === 'ready' && model.supported() && model.ready();

// Pixel when the setting says so, or the cat has no photos (or isn't known
// yet, or its photos failed to load); otherwise photo. 3D when it can run, else pixel.
const hasPhotos = id => !!cats.get(id)?.photos && !broken.has(id);
const lookOf = id => {
  if (settings.look === '3d') return can3d() && !broken3d.has(id) ? '3d' : 'pixel';
  return settings.look === 'pixel' || !hasPhotos(id) ? 'pixel' : 'photo';
};
function removeSprite(s) {
  s.el.remove();
  if (s.lookName === '3d') { try { model.dispose(s); } catch { /* nothing to free */ } }
}
const fallbacks = new Map();     // cat id -> the stand-in used until her definition arrives (one per id)
function catFor(id) {
  const c = cats.get(id);
  if (c) return c;
  let f = fallbacks.get(id);
  if (!f) { f = { id, name: id, pixel: DEFAULT_PIXEL, photos: null }; fallbacks.set(id, f); }
  return f;
}

function spriteFor(id) {
  const want = lookOf(id);
  let s = sprites.get(id);
  if (s && s.lookName !== want) { removeSprite(s); s = null; }
  if (!s) {
    s = (want === '3d' ? model : want === 'photo' ? photo : pixel).createSprite(want === 'photo' ? catFor(id) : id);
    s.lookName = want;
    if (want === 'photo') s.onLoad = render;   // a picture's real shape is known only once it loads
    // A missing frame of an animated pose is skipped (photo.draw shows the last good one);
    // the cat is drawn as pixel only when her still picture, or every frame of the pose, failed.
    if (want === 'photo') s.img.addEventListener('error', () => { if (photo.frameFailed(s)) broken.add(id); render(); });
    stage.appendChild(s.el); sprites.set(id, s);
  }
  return s;
}

const STEER_TAG = "You're steering · Esc to stop";

// The cat's name tag; her steering tag says who is in control instead of her name.
function tagFor(id, steering = false) {
  let t = tags.get(id);
  if (!t) { t = Object.assign(document.createElement('div'), { className: 'tag' }); stage.appendChild(t); tags.set(id, t); }
  const text = steering ? STEER_TAG : catFor(id).name;
  if (t.textContent !== text) t.textContent = text;
  return t;
}

// The ground shadow of a cat: one flat element under her sprite, sized and placed with plain style writes (cached
// by setStyle, so a cat standing still costs nothing). The geometry (and the pixel look's dither cell) comes from
// shadow.mjs; her sprite width already follows her own size. Hidden when the setting is off or she has none
// (held, climbing, leaving or returning, far above her surface).
function drawShadow(id, lookName, state, x, y, gy, bodyW, bodyH) {
  let el = shadowEls.get(id);
  if (!settings.shadows || !shadowGeometry(shadowOut, lookName, state, y, gy, bodyW, bodyH)) {
    if (el) hideShadowEl(el);
    return;
  }
  if (!el) { el = Object.assign(document.createElement('div'), { className: 'shadow' }); stage.appendChild(el); shadowEls.set(id, el); el._sh = { look: '', w: -1, h: -1, o: -1, cell: -1, tx: NaN, ty: NaN, shown: false }; el.style.display = 'none'; }
  const st = el._sh, { w, h, opacity, cell } = shadowOut;
  // Plain numbers are compared first: nothing is built or written for a shadow that has not changed.
  if (st.look !== lookName) { st.look = lookName; el.className = 'shadow ' + lookName; st.cell = -1; }
  if (!st.shown) { st.shown = true; el.style.display = ''; }
  if (st.w !== w) { st.w = w; el.style.width = w + 'px'; }
  if (st.h !== h) { st.h = h; el.style.height = h + 'px'; }
  if (st.o !== opacity) { st.o = opacity; el.style.opacity = opacity; }
  if (st.cell !== cell) { st.cell = cell; el.style.backgroundSize = cell ? `100% 100%, ${cell}px ${cell}px` : ''; }
  const tx = Math.round(x - w / 2), ty = Math.round(y - h / 2);
  if (st.tx !== tx || st.ty !== ty) { st.tx = tx; st.ty = ty; el.style.transform = `translate(${tx}px, ${ty}px)`; }
}
function hideShadowEl(el) { const st = el._sh; if (st.shown) { st.shown = false; el.style.display = 'none'; } }
function hideShadow(id) { const el = shadowEls.get(id); if (el) hideShadowEl(el); }

function dropSprites() {
  for (const s of sprites.values()) removeSprite(s);
  sprites.clear();
  for (const cs of cuddleSprites.values()) cs.el.remove();
  cuddleSprites.clear();
}

// Photo look only: start loading every still picture of every cat with photos.
// Called when cats arrive and when the look changes; does the work once per cats load.
function preloadPhotos() {
  if (preloadDone || settings.look !== 'photo' || !cats.size) return;
  preloadDone = true;
  for (const c of cats.values()) if (c.photos) photo.preload(c);
  for (const [key, info] of Object.entries(pairs)) if (info?.cuddles?.length) photo.preload(combinedFor(key, info));
}

// The pseudo-cat a pair's combined cuddle sprite draws: one pose per cuddle
// picture (c0, c1, ...); the first picture's url is the base the others resolve against (they are absolute).
function combinedFor(key, info) {
  const poses = {}, names = [];
  info.cuddles.forEach((cu, i) => { poses['c' + i] = { file: cu.url, h: cu.h, facing: cu.facing }; names.push('c' + i); });
  return { id: key, baseUrl: info.cuddles[0].url, rev: info.rev, photos: { poses, states: { cuddle: names } } };
}

// Which cuddle picture a pair shows: the brain's choice (the same on every display),
// stepping forward to the next picture that has not failed to load.
function cuddleIndex(key, n) {
  let st = cuddlePicks.get(key);
  if (!st) { st = { bad: new Set(), shown: -1 }; cuddlePicks.set(key, st); }
  const want = Number.isInteger(frame.pairPicks?.[key]) ? ((frame.pairPicks[key] % n) + n) % n : 0;
  for (let k = 0; k < n; k++) {
    const i = (want + k) % n;
    if (!st.bad.has(i)) { st.shown = i; return i; }
  }
  st.shown = want;
  return want;
}

// Per-cat decoration from the frame (set by a behaviour only while it has her engaged): `clip` hides the half of her that
// is behind a window edge (and takes no clicks), `tilt` rotates her (degrees), `lift` raises her (px). The one place they apply.
function applyDecor(sprite, cat) {
  sprite.clip = cat.clip || null;
  sprite.dTilt = cat.tilt || 0;
  sprite.dLift = (cat.lift || 0) + (cat.snowLift || 0);   // the bed's lift and the snow's: she stands on the drift
}

function place(sprite, x, y, mirror) {
  let [ax, ay] = sprite.anchor();
  if (mirror) ax = sprite.width - ax;
  sprite.left = Math.round(x - ax); sprite.top = Math.round(y - ay - (sprite.dLift || 0)); sprite.flip = mirror;
  setStyle(sprite.el, 'transform', `translate(${sprite.left}px, ${sprite.top}px)${mirror ? ' scaleX(-1)' : ''}${sprite.dTilt ? ` rotate(${sprite.dTilt}deg)` : ''}`);
  if (sprite.clip || sprite.clipped) {   // untouched (no style write at all) for a cat with no clip
    if (sprite.clip) {
      const ins = clipInsets(sprite.width, clipBoundary(sprite.clip, origin.x, sprite.left), sprite.clip.side, mirror);
      setStyle(sprite.el, 'clipPath', `inset(0 ${ins.right}px 0 ${ins.left}px)`);
    } else setStyle(sprite.el, 'clipPath', '');
    sprite.clipped = !!sprite.clip;
  }
}

const nearby = (x, y) => x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN;

// Photo cats that have a combined cuddle photo and are cuddling (who pairs is
// decided by the shared findPairs). Fills pairPool and returns how many pairs.
function cuddlePair() {
  if (!frame || settings.look !== 'photo') return 0;
  return findPairs(frame.cats, frame.cushion, frame.placing, pairPool,
    (a, b, key) => hasPhotos(a.id) && hasPhotos(b.id) && !!pairs[key]?.cuddles?.length && !brokenPairs.has(key));
}
function inPair(id, n) {
  for (let k = 0; k < n; k++) if (pairPool[k].a.id === id || pairPool[k].b.id === id) return true;
  return false;
}

function render() {
  if (!frame) return;
  setStyle(mouse, 'display', frame.toy ? '' : 'none');   // cached: a write every frame would repaint both screens
  if (frame.toy) setStyle(mouse, 'transform', `translate(${frame.toy.x-origin.x-13}px,${frame.toy.y-origin.y-7}px)`);
  setStyle(cushion, 'display', frame.cushion ? '' : 'none');
  if (frame.cushion) {
    const p = frame.cushion;
    setStyle(cushion, 'width', p.width + 'px');
    setStyle(cushion, 'opacity', frame.placing ? '0.55' : '1');
    setStyle(cushion, 'transform', `translate(${p.x-origin.x-p.width/2}px,${p.y-origin.y-5}px)`);
  }
  const sz = SIZE[settings.size], dpr = window.devicePixelRatio || 1;
  const np = cuddlePair();
  const now = new Date(api.clock());   // the local date, asked each frame so the hat comes and goes at midnight
  const present = new Set();
  for (const c of frame.cats) {
    present.add(c.id);
    let s = spriteFor(c.id);
    const cat = catFor(c.id);
    const k = catSize(settings, c.id), scale = catScale(settings.size, k);   // her own size on top of the global one
    const x = c.x - origin.x, y = c.y - origin.y;
    const show = nearby(x, y) && !inPair(c.id, np);
    if (!show) {
      setStyle(s.el, 'display', 'none');
      if (!inPair(c.id, np)) hideShadow(c.id);   // a cuddling cat's shadow is the pair's, drawn below
      if (steeringTags.delete(c.id) && tags.get(c.id)) tags.get(c.id).style.opacity = hovered === c.id ? 1 : 0;   // she walked off this screen: its tag goes
      continue;
    }
    if (s.lookName === '3d') {
      let partnerDx = 0;
      if (c.state === 'cuddle' && c.partner) { const o = frame.cats.find(k => k.id === c.partner); if (o) partnerDx = o.x - c.x; }
      try {
        model.draw(s, {
          design: cat.pixel, pose: c.pose, face: c.face, t: c.t, since: c.since, facing: c.facing, partnerDx, scale, dpr,
          collarOverride: settings.cats[c.id]?.collar, accessory: accessoryFor(settings, c.id, now), twitch: c.twitch, fps: settings.fps3d,
        });
      } catch {
        broken3d.add(c.id);          // this cat alone is pixel from now on
        s = spriteFor(c.id);
      }
    }
    setStyle(s.el, 'display', '');
    if (s.lookName === 'photo') photo.draw(s, { cat, pose: c.pose, pick: c.pick, t: c.t, since: c.since, facing: c.facing, photoFactor: sz.photo * k });
    else if (s.lookName === 'pixel') pixel.draw(s, {
      design: cat.pixel, pose: c.pose, face: c.face, t: c.t, scale, dpr,
      collarOverride: settings.cats[c.id]?.collar, accessory: accessoryFor(settings, c.id, now), twitch: c.twitch,
    });
    const sniff = c.state === 'sniff' ? Math.abs(Math.sin((c.t - c.since) * 6)) : 0;
    applyDecor(s, c);
    place(s, x + c.facing * sniff * 3, y + sniff * 2, s.lookName === 'pixel' ? c.facing < 0 : s.lookName === '3d' ? false : s.mirror);
    setStyle(s.el, 'zIndex', c.state === 'held' ? '10' : '1');
    drawShadow(c.id, s.lookName, c.state, x, y, c.gy == null ? null : c.gy - origin.y - (c.snowLift || 0), s.width, s.height);   // the shadow lies on the snow, under her raised feet
    const steering = frame.steered === c.id;
    if (steering || hovered === c.id) {
      const t = tagFor(c.id, steering);
      setStyle(t, 'transform', `translate(${Math.round(x)}px, ${Math.round(y - s.height - 26)}px) translateX(-50%)`);
      if (steering) t.style.opacity = 1;
    }
    if (!steering && steeringTags.delete(c.id)) { const t = tags.get(c.id); if (t) t.style.opacity = hovered === c.id ? 1 : 0; }
    if (steering) steeringTags.add(c.id);
  }
  for (const [id, s] of sprites) if (!present.has(id)) { removeSprite(s); sprites.delete(id); }
  for (const [id, el] of shadowEls) if (!present.has(id)) { el.remove(); shadowEls.delete(id); }

  renderNo++;
  for (let k = 0; k < np; k++) {
    const { a, b, key } = pairPool[k], info = pairs[key];
    let cs = cuddleSprites.get(key);
    if (!cs) {
      const combined = combinedFor(key, info), count = info.cuddles.length;
      cs = photo.createSprite(combined);
      cs.combined = combined;
      cs.onLoad = render;
      cs.img.addEventListener('error', () => {
        // This picture failed: never pick it again. The pair is drawn apart only when none is left.
        const st = cuddlePicks.get(key);
        if (st && st.shown >= 0) st.bad.add(st.shown);   // the picture actually drawn
        if (!st || st.bad.size >= count) brokenPairs.add(key);
        render();
      });
      stage.appendChild(cs.el);
      cuddleSprites.set(key, cs);
    }
    cs.seen = renderNo;
    const x = (a.x + b.x) / 2 - origin.x, y = a.y - origin.y;
    setStyle(cs.el, 'display', nearby(x, y) ? '' : 'none');
    photo.draw(cs, { cat: cs.combined, pose: 'cuddle', pick: cuddleIndex(key, info.cuddles.length), t: a.t, since: a.since, facing: 1,
      // The brain spaces a pair by the larger half width (brain.mjs spaced/cuddle): the combined picture is sized by the larger factor, the same rule.
      photoFactor: sz.photo * Math.max(catSize(settings, a.id), catSize(settings, b.id)) });
    cs.dLift = a.snowLift || 0;   // the pair stands on the drift like a single cat
    place(cs, x, y, false);
    // One shadow under the pair, a little wider than a single cat's; the other cat of the pair has none of her own.
    if (nearby(x, y)) drawShadow(a.id, 'photo', 'cuddle', x, y, y - cs.dLift, cs.width * 1.1, cs.height); else hideShadow(a.id);
    hideShadow(b.id);
  }
  for (const cs of cuddleSprites.values()) if (cs.seen !== renderNo) setStyle(cs.el, 'display', 'none');

  // Hearts and z's (positions from the brain, drawn here).
  const keys = new Set();
  for (const f of frame.floaties) {
    keys.add(f.key);
    let el = floatEls.get(f.key);
    if (!el) {
      el = Object.assign(document.createElement('div'), { className: 'floaty', textContent: f.ch });
      el.style.color = f.color;
      stage.appendChild(el); floatEls.set(f.key, el);
    }
    const u = f.u;
    setStyle(el, 'left', Math.round(f.x - origin.x) + 'px');
    setStyle(el, 'top', Math.round(f.y - origin.y) + 'px');
    setStyle(el, 'display', u < 0 ? 'none' : '');
    setStyle(el, 'transform', `translateY(${Math.round(-54 * Math.max(0, u))}px) scale(${(0.8 + 0.35 * Math.max(0, u)).toFixed(2)})`);
    setStyle(el, 'opacity', (1 - Math.max(0, u)).toFixed(2));
  }
  for (const [k, el] of floatEls) if (!keys.has(k)) { el.remove(); floatEls.delete(k); }
  extras.drawIn(frame, origin, settings, dpr);
}

/* ---------------- mouse ---------------- */

// Clicks pass through unless the cursor is on a cat, or a perch is being
// placed (then the click picks the spot instead of hitting the window below).
function applyClickThrough() {
  const want = placing ? false : ct.ignoring;
  if (want !== sentIgnore) { sentIgnore = want; api.setClickThrough(want); }
}

function feed(ev) {
  ct = clickThrough(ct, ev).state;
  applyClickThrough();
}

// The clipped (hidden) side of a cat catches nothing: logic/hit.mjs. Only cat sprites (and the toy, below) are ever hit-tested.
function hits(sprite, x, y) {
  if (!sprite || sprite.el.style.display === 'none') return false;
  return spriteHit(sprite, x, y, origin.x);
}

function catAt(x, y) {
  if (!frame) return null;
  if (frame.toy && Math.abs(x+origin.x-frame.toy.x) <= 15 && Math.abs(y+origin.y-frame.toy.y) <= 10) return TOY;
  const order = [...frame.cats].sort((a, b) => (b.state === 'held') - (a.state === 'held'));
  for (const c of order) if (hits(sprites.get(c.id), x, y)) return c.id;
  const np = cuddlePair();
  for (let k = 0; k < np; k++) if (hits(cuddleSprites.get(pairPool[k].key), x, y)) return pairPool[k].a.id;
  return null;
}

function showTag(id) {
  if (hovered === id) return;
  if (hovered && tags.get(hovered)) tags.get(hovered).style.opacity = 0;
  hovered = id;
  if (id) tagFor(id).style.opacity = 1;
  render();
}

function hoverAt(x, y) {
  const id = x < 0 ? null : catAt(x, y);
  showTag(id === TOY ? null : id);
  feed(id ? { type: 'hover-cat', at: performance.now() } : { type: 'hover-none', at: performance.now() });
}

function endPress(e) {
  const p = press;
  press = null;
  if (p.grabbed) api.input({ type: 'release' }); else api.input({ type: 'pet', id: p.id });
  feed({ type: 'drag-end', overCat: !!catAt(e.clientX, e.clientY) });
}

// The main process polls the cursor (no system-wide mouse hook) and sends it
// here while clicks are passing through; hovering a cat turns them back on.
api.onCursor(({ x, y }) => {
  lastCursor = x < 0 ? null : { x, y };
  if (!press) hoverAt(x, y);
});

window.addEventListener('mousemove', e => {
  lastCursor = { x: e.clientX, y: e.clientY };
  if (press && e.buttons === 0) return endPress(e);   // the mouseup never arrived
  if (press) {
    if (!press.grabbed && Math.hypot(e.clientX - press.sx, e.clientY - press.sy) > 4) {
      press.grabbed = true;
      api.input({ type: 'grab', id: press.id });       // the brain moves her with the cursor, across screens
    }
    feed({ type: 'hover-cat', at: performance.now() });
    return;
  }
  hoverAt(e.clientX, e.clientY);
});

window.addEventListener('mousedown', e => {
  if (placing) {
    // Left click pins the perch where it was clicked; right click cancels.
    if (e.button === 0) api.input({ type: 'pin', x: e.clientX + origin.x, y: e.clientY + origin.y });
    else if (e.button === 2) api.input({ type: 'cancelPin' });
    e.preventDefault();
    return;
  }
  if (e.button !== 0) return;
  const id = catAt(e.clientX, e.clientY);
  if (!id) return;
  press = { id, sx: e.clientX, sy: e.clientY, grabbed: false };
  feed({ type: 'drag-start' });
  e.preventDefault();
});

window.addEventListener('mouseup', e => { if (press) endPress(e); });

document.documentElement.addEventListener('mouseleave', () => {
  // A grabbed cat keeps following the cursor onto the other screen; the main
  // process lets go of her when the button comes up.
  if (press && !press.grabbed) press = null;
  showTag(null);
  lastCursor = null;
  feed({ type: 'leave' });
});

// Re-test the last cursor position: a cat can walk under a still cursor, and a
// still cursor over a cat must keep clicks on her.
setInterval(() => {
  if (!press && lastCursor) hoverAt(lastCursor.x, lastCursor.y);
  feed({ type: 'tick', at: performance.now() });
}, 250);

/* ---------------- wiring ---------------- */

api.onOrigin(o => { origin = o; snow.resize(o); fall.resize(o); render(); });
window.addEventListener('resize', () => { snow.resize(); fall.resize(); });

api.onSettings(raw => {
  const was = settings.look;
  settings = normalizeSettings(raw);     // sprites whose look no longer fits are replaced in render
  // Choosing 3D again after it failed (say, Pixel and then 3D) tries once more.
  if (settings.look === '3d' && was !== '3d' && model3d === 'failed') { modelStarted = false; model3d = 'idle'; }
  start3d();
  preloadPhotos();
  render();
});

// The cats and their combined cuddle photos; each call replaces the last set.
api.onCats(({ cats: list, pairs: p }) => {
  cats.clear(); fallbacks.clear();
  for (const c of list || []) cats.set(c.id, c);
  pairs = p || {};
  broken.clear(); broken3d.clear(); brokenPairs.clear(); cuddlePicks.clear();
  dropSprites();
  photo.clearCaches();   // a redone picture has a new URL; the old ones' masks are of no use
  preloadDone = false;
  preloadPhotos();
  for (const t of tags.values()) t.remove();
  tags.clear(); steeringTags.clear();
  hovered = null;
  render();
});

const snowSize = { get scale() { return SIZE[settings.size].scale; }, get round() { return settings.look !== 'pixel'; }, scaleOf: id => catScale(settings.size, catSize(settings, id)) };
api.onFrame(f => {
  frame = f;
  snow.update(f, origin, snowSize);
  fall.update(f, origin, snowSize, settings.look, snow.surfaces, settings.graphics);
  if (!!f.placing !== placing) {
    placing = !!f.placing;
    setStyle(document.body, 'cursor', placing ? 'crosshair' : '');
    applyClickThrough();
  }
  render();
});

window.addEventListener('contextmenu', e => e.preventDefault());

// Read-only peek for the dev simulator (tools/sim.html).
globalThis.__petOverlay = { sprites, cuddleSprites, shadowEls, snow, fall, get frame() { return frame; }, get model3d() { return model3d; } };

api.ready();
