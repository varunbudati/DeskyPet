// Photo look: cutouts of a cat from real photos. Each state shows one still
// cutout (or loops a few frames); movement is suggested with a bob, sway or
// squish. Every file resolves against the cat's baseUrl, with her revision
// in the URL (photoUrl), so the caches below are keyed by full URLs.

const masks = new Map();          // full url -> { w, h, alpha: Uint8Array } for hit testing
const warmed = new Set();         // the full frame urls (joined) of each animated pose whose frames are preloaded
const preloaded = new Set();      // Image objects of preload(): held so the files stay fetched and cached by the browser

export const hasCombinedCuddle = true;

import { resolvePose, frameFile, photoUrl } from '../logic/metrics.mjs';
import { setStyle } from './style.mjs';
export { resolvePose };

// The cat list changed (start, RELOAD CATS): forget every hit mask and
// preloaded loop. Pictures still in use are measured again when next hovered.
export function clearCaches() { masks.clear(); warmed.clear(); preloaded.clear(); }

// Start loading every still picture of a cat, so a pick made later never
// shows a blank while its file loads. Loop frames are warmed by draw() instead.
export function preload(cat) {
  for (const p of Object.values(cat.photos?.poses || {})) {
    if (!p.file) continue;
    const im = new Image();
    im.src = photoUrl(cat, p.file);
    preloaded.add(im);
  }
}

function maskFor(img, url) {
  if (masks.has(url) || !img.naturalWidth) return masks.get(url);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const alpha = new Uint8Array(c.width * c.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = d[i * 4 + 3] > 40 ? 1 : 0;
  const m = { w: c.width, h: c.height, alpha };
  masks.set(url, m);
  return m;
}

export function createSprite(cat) {
  const el = document.createElement('div');
  el.className = 'sprite photo';
  const img = document.createElement('img');
  img.draggable = false;
  el.appendChild(img);
  const sprite = {
    id: cat?.id, el, img, file: '', url: '', warm: null, frames: null, bad: new Set(), lastGood: '', ratio: 1, onLoad: null, pose: 'sit', facing: 1, mirror: false, w: 100, h: 100,
    get width() { return this.w; },
    get height() { return this.h; },
    anchor() {
      // place() mirrors the anchor of a flipped sprite, so a flipped climber hands it over pre-mirrored: she stays on the wall side.
      if (this.pose === 'climb') { const ax = this.facing === 1 ? this.w : 0; return [this.mirror ? this.w - ax : ax, this.h]; }
      if (this.pose === 'held') return [this.w / 2, this.h * 0.12];
      return [this.w / 2, this.h];
    },
    hitTest(lx, ly) {
      const m = maskFor(this.img, this.url);
      if (!m) return false;
      const x = Math.floor(lx * m.w / this.w), y = Math.floor(ly * m.h / this.h);
      return x >= 0 && y >= 0 && x < m.w && y < m.h && m.alpha[y * m.w + x] === 1;
    },
  };
  img.addEventListener('load', () => {
    sprite.lastGood = sprite.file;
    // draw() sized the sprite before the picture's shape was known: draw again.
    const r = img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
    if (r !== sprite.ratio && sprite.onLoad) sprite.onLoad();
  });
  return sprite;
}

// The sprite's current picture failed to load. Returns true when the cat
// should be drawn as pixel instead: her still picture failed, or every frame
// of the animated pose has. Otherwise only that frame is skipped: draw() shows
// the last good frame (or the next one that works) in its place.
export function frameFailed(sprite) {
  sprite.bad.add(sprite.file);
  const frames = sprite.frames;
  if (!frames || !frames.length) return true;
  for (const f of frames) if (!sprite.bad.has(f)) return false;
  return true;
}

export function draw(sprite, { cat, pose, pick = 0, t, facing = 1, photoFactor = 1, since = 0 }) {
  const p = resolvePose(cat.photos, pose, pick);
  if (p.frames && sprite.warm !== p.name) {
    // Decode every frame of an animated pose up front so the loop never flickers
    // (checked when the sprite's pose changes; a sprite draws one cat all its life).
    sprite.warm = p.name;
    const urls = p.frames.map(f => photoUrl(cat, f));
    const key = urls.join(' ');
    if (!warmed.has(key)) {
      warmed.add(key);
      for (const u of urls) { const im = new Image(); im.src = u; }
    }
  }
  sprite.frames = p.frames || null;
  let file = frameFile(p, t, since);
  if (p.frames && sprite.bad.size && sprite.bad.has(file)) {
    file = sprite.lastGood && !sprite.bad.has(sprite.lastGood) && p.frames.includes(sprite.lastGood) ? sprite.lastGood
      : p.frames.find(f => !sprite.bad.has(f)) || file;
  }
  if (sprite.file !== file) {
    sprite.file = file;
    sprite.url = photoUrl(cat, file);
    sprite.img.src = sprite.url;
  }
  sprite.pose = pose;
  sprite.facing = facing;
  sprite.mirror = p.facing !== 0 && p.facing !== facing;
  const h = Math.round(p.h * photoFactor);
  const ratio = sprite.img.naturalWidth ? sprite.img.naturalWidth / sprite.img.naturalHeight : 1;
  sprite.ratio = ratio;
  sprite.h = h; sprite.w = Math.round(h * ratio);
  setStyle(sprite.el, 'width', sprite.w + 'px');
  setStyle(sprite.el, 'height', h + 'px');
  setStyle(sprite.img, 'width', '100%');
  setStyle(sprite.img, 'height', '100%');

  // Movement cues on the inner image (the engine owns the outer transform).
  const dt = t - since;
  let fx = '', origin = '50% 100%';
  if (pose === 'walk' && !p.frames) fx = `translateY(${-Math.abs(Math.sin(dt * 9)) * 6}px)`;
  else if (pose === 'stretch') {
    const reach = Math.sin(Math.PI * Math.min(1, dt / 1.5));
    fx = `scale(${1 + .18 * reach},${1 - .23 * reach})`;
  } else if (pose === 'bellyroll') {
    fx = `rotate(${Math.sin(dt * 9) * 9 * Math.exp(-dt * 1.8)}deg)`;
  } else if (pose === 'bat') fx = `skewX(${-p.facing * Math.sin(Math.PI * Math.min(1, dt/.45)) * 10}deg)`;
  else if (pose === 'pet') { const s = 1 + .04 * Math.sin(dt * 14) * Math.max(0, 1 - dt / 1.2); fx = `scale(${s})`; }
  else if (pose === 'sleep' || pose === 'cuddle') fx = `scale(1, ${1 + .012 * Math.sin(t * 1.6)})`;
  else if (pose === 'climb') fx = `rotate(${Math.sin(dt * 8) * 3}deg)`;
  else if (pose === 'held') { fx = `rotate(${Math.sin(t * 3) * 6}deg)`; origin = '50% 0%'; }
  else if (pose === 'fall') fx = `rotate(${Math.sin(dt * 20) * 4}deg)`;
  setStyle(sprite.img, 'transformOrigin', origin);
  setStyle(sprite.img, 'transform', fx);
  return true;
}
