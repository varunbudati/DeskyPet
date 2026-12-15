// The photo booth's drawing. capture() draws each cat from the snapshot main
// sends (the brain's last frame: her pose, facing, look, size and collar) with
// the same look modules the overlays use, into offscreen canvases; compose()
// puts them on a backdrop. Nothing here reads the screen: the picture is made
// of the cats alone, so no window, title or desktop content can get into it.
import * as pixel from '../looks/pixel.mjs';
import { resolvePose, frameFile, photoUrl } from '../logic/metrics.mjs';
import { findPairs } from '../logic/pairing.mjs';
import { DEFAULT_PIXEL } from '../logic/catdef.mjs';
import { accessoryFor } from '../logic/accessories.mjs';
import { layout, HORIZON, visibleCats, sizeFactor, pairSize, PHOTO_SCALE, fallbackScale } from '../logic/booth.mjs';

const MODEL_URL = new URL('../../../assets/model/cat.glb', import.meta.url).href;
const SEEN = 10;            // alpha above this counts as part of the cat

// Decoded pictures, kept only while the Photo page is open (release() empties it) so a long
// session with many photo frames never holds their bitmaps in memory.
const images = new Map();
function loadImage(url) {
  if (!images.has(url)) {
    images.set(url, new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => { images.delete(url); rej(new Error(`could not load ${url}`)); };
      im.src = url;
    }));
  }
  return images.get(url);
}

const newCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, w), height: Math.max(1, h) });

// The visible part of a canvas as a new canvas, optionally mirrored; null when nothing is drawn.
function trim(src, mirror = false) {
  const w = src.width, h = src.height;
  const d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > SEEN) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const out = newCanvas(x1 - x0 + 1, y1 - y0 + 1), c = out.getContext('2d');
  if (mirror) { c.translate(out.width, 0); c.scale(-1, 1); }
  c.drawImage(src, -x0, -y0);
  return out;
}

function pixelDrawing(cat, c, settings, now, scale) {
  const s = pixel.createSprite(c.id);
  pixel.draw(s, { design: cat.pixel, pose: c.pose, face: c.face === 'blink' ? 'open' : c.face, t: c.t, scale, dpr: 1, collarOverride: settings.cats?.[c.id]?.collar, accessory: accessoryFor(settings, c.id, now) });
  return trim(s.el, c.facing < 0);
}

async function photoDrawing(cat, pose, pick, t, since, facing) {
  const p = resolvePose(cat.photos, pose, pick);
  const img = await loadImage(photoUrl(cat, frameFile(p, t, since)));
  const h = Math.round(p.h * PHOTO_SCALE), w = Math.round(h * img.naturalWidth / img.naturalHeight);
  const cv = newCanvas(w, h);
  cv.getContext('2d').drawImage(img, 0, 0, w, h);
  return trim(cv, p.facing !== 0 && p.facing !== facing);
}

let model = null;
async function loadModel() {
  if (model) return model;
  const m = await import('../looks/model.mjs');
  if (!m.supported()) throw new Error('no WebGL');
  await m.load(MODEL_URL);
  model = m;
  return m;
}
function modelDrawing(m, cat, c, partner, settings, now) {
  const s = m.createSprite(c.id);
  try {
    m.draw(s, {
      design: cat.pixel, pose: c.pose, face: c.face === 'blink' ? 'open' : c.face, t: c.t, since: c.since, facing: c.facing,
      partnerDx: c.state === 'cuddle' && partner ? partner.x - c.x : 0, scale: 3, dpr: 2, collarOverride: settings.cats?.[c.id]?.collar, accessory: accessoryFor(settings, c.id, now), fps: 60,
    });
    return trim(s.el, false);
  } finally { m.dispose(s); }
}

// snap = { frame, cats, pairs, settings } from main. Returns { look, items, note } where each item is
// { id, x, w, h, group?, canvas, crisp }; `look` is what was really drawn (a cat that can't be drawn in the
// chosen look is drawn pixel, and `note` says so).
export async function capture(snap, now = new Date()) {
  const { settings } = snap;
  // Only cats that are out: not hidden, not away (gone), nobody while paused. Main filters too; this is the second line.
  const frame = { ...snap.frame, cats: visibleCats(snap.frame?.cats, settings) };
  if (!frame.cats.length) return null;
  const byId = new Map(snap.cats.map(c => [c.id, c]));
  const catOf = id => byId.get(id) || { id, name: id, pixel: null, photos: null };
  let look = settings.look, note = '';
  let m = null;
  if (look === '3d') {
    try { m = await loadModel(); } catch { look = 'pixel'; note = "3D isn't available here, so the photo uses pixel cats."; }
  }
  const hasPhotos = id => !!byId.get(id)?.photos;
  const accept = look === 'photo' ? (a, b, key) => hasPhotos(a.id) && hasPhotos(b.id) && !!snap.pairs?.[key]?.cuddles?.length : null;
  const pairs = [];
  const pool = [];
  const n = findPairs(frame.cats, frame.cushion, frame.placing, pool, accept);
  for (let i = 0; i < n; i++) pairs.push({ a: pool[i].a, b: pool[i].b, key: pool[i].key });

  const items = [];
  const add = (id, x, canvas, crisp, group, size = 1) => { if (canvas) items.push({ id, x, w: canvas.width, h: canvas.height, canvas, crisp, group, size }); return !!canvas; };
  const done = new Set();
  let fell = 0;

  if (look === 'photo') {
    for (const { a, b, key } of pairs) {
      const info = snap.pairs[key];
      const pick = Number.isInteger(frame.pairPicks?.[key]) ? ((frame.pairPicks[key] % info.cuddles.length) + info.cuddles.length) % info.cuddles.length : 0;
      const cu = info.cuddles[pick];
      try {
        const cv = await photoDrawing({ id: key, baseUrl: cu.url, rev: info.rev, photos: { poses: { c: { file: cu.url, h: cu.h, facing: cu.facing } }, states: { cuddle: ['c'] } } }, 'cuddle', 0, a.t, a.since, 1);
        if (add(key, (a.x + b.x) / 2, cv, false, undefined, pairSize(settings, a.id, b.id))) { done.add(a.id); done.add(b.id); }
      } catch { /* both are drawn one by one below */ }
    }
  }
  const pairOf = new Map();
  for (const { a, b, key } of pairs) { pairOf.set(a.id, key); pairOf.set(b.id, key); }

  for (const c of frame.cats) {
    if (done.has(c.id)) continue;
    const cat = catOf(c.id);
    const group = pairOf.get(c.id);
    const partner = c.partner && frame.cats.find(k => k.id === c.partner);
    let cv = null, crisp = false;
    try {
      if (look === 'photo' && cat.photos) cv = await photoDrawing(cat, c.pose, c.pick, c.t, c.since, c.facing);
      else if (look === '3d' && m) cv = modelDrawing(m, cat, c, partner, settings, now);
    } catch { cv = null; }
    if (!cv) {
      cv = pixelDrawing({ ...cat, pixel: cat.pixel || DEFAULT_PIXEL }, c, settings, now, fallbackScale(look)); crisp = true;   // same multiple of her desktop size as the photo / 3D cats beside her
      if (look !== 'pixel') fell++;
    }
    add(c.id, c.x, cv, crisp, group, sizeFactor(settings, c.id));
  }
  if (fell && !note) note = look === 'photo' ? 'A cat without usable photos is drawn as pixel.' : 'A cat that could not be drawn in 3D is drawn as pixel.';
  return { look, items, note };
}

// Let go of everything a photo held: the decoded pictures and the 3D module reference (its sprites are
// disposed as each cat is drawn). Called when the Photo page closes.
export const imageCount = () => images.size;
export function release() {
  images.clear();
  if (model) { try { model.disposeAll(); } catch { /* nothing to free */ } }
  model = null;
}

// A copy of the picture on opaque white, for the clipboard: Windows may drop the alpha channel of a
// pasted image and show a transparent backdrop as black. SAVE keeps the transparency.
export function opaque(canvas) {
  const out = newCanvas(canvas.width, canvas.height), c = out.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, out.width, out.height);
  c.drawImage(canvas, 0, 0);
  return out;
}

/* ---------- backdrops ---------- */

function studio(c, W, H) {
  const hz = Math.round(H * HORIZON);
  let g = c.createLinearGradient(0, 0, 0, hz);
  g.addColorStop(0, '#f8f2ff'); g.addColorStop(1, '#e2d6f4');
  c.fillStyle = g; c.fillRect(0, 0, W, hz);
  const spot = c.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.6);
  spot.addColorStop(0, 'rgba(255,255,255,.75)'); spot.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = spot; c.fillRect(0, 0, W, hz);
  g = c.createLinearGradient(0, hz, 0, H);
  g.addColorStop(0, '#cbbce6'); g.addColorStop(1, '#a898cf');
  c.fillStyle = g; c.fillRect(0, hz, W, H - hz);
  c.fillStyle = 'rgba(255,255,255,.45)'; c.fillRect(0, hz, W, Math.max(2, Math.round(H * 0.006)));
}

// Pixel room: drawn at a quarter of the size and scaled up unsmoothed, so every pixel is a 4x4 block.
function pixelRoom(c, W, H) {
  const B = 4, w = Math.ceil(W / B), h = Math.ceil(H / B), hz = Math.round(h * HORIZON);
  const s = newCanvas(w, h), g = s.getContext('2d');
  g.fillStyle = '#3b3762'; g.fillRect(0, 0, w, hz);
  g.fillStyle = '#433f70';
  for (let x = 0; x < w; x += 12) g.fillRect(x, 0, 6, hz);                  // soft wall stripes
  g.fillStyle = '#120f22'; g.fillRect(0, hz - 4, w, 4);                      // skirting
  g.fillStyle = '#4a4578'; g.fillRect(0, hz - 5, w, 1);
  // a window with a gold frame
  const wx = Math.round(w * 0.12), wy = Math.round(hz * 0.14), ww = Math.round(w * 0.16), wh = Math.round(hz * 0.5);
  g.fillStyle = '#ffd166'; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
  g.fillStyle = '#9fd4ff'; g.fillRect(wx, wy, ww, wh);
  g.fillStyle = '#d7efff'; g.fillRect(wx, wy, ww, Math.round(wh * 0.35));
  g.fillStyle = '#ffd166'; g.fillRect(wx + Math.round(ww / 2) - 1, wy, 2, wh); g.fillRect(wx, wy + Math.round(wh / 2), ww, 2);
  // floor planks
  g.fillStyle = '#b07a4a'; g.fillRect(0, hz, w, h - hz);
  g.fillStyle = '#9c6a3e';
  for (let y = hz + 6, r = 0; y < h; y += 10, r++) { g.fillRect(0, y, w, 1); for (let x = (r % 2) * 18; x < w; x += 36) g.fillRect(x, y - 9, 1, 9); }
  g.fillStyle = '#c28d5a'; g.fillRect(0, hz, w, 1);
  c.imageSmoothingEnabled = false;
  c.drawImage(s, 0, 0, w * B, h * B);
}

function shadow(c, x, y, w, h, hard) {
  c.save();
  c.fillStyle = 'rgba(30,20,60,.28)';
  c.beginPath();
  if (hard) c.rect(x - w / 2, y - Math.round(h / 2), w, Math.round(h));
  else c.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

// The finished picture: a canvas of the preset's size. `backdrop`: 'studio' | 'pixel' | 'clear'.
// Returns null when nobody is out (a layout with `empty`).
export function compose(items, preset, backdrop, mark, { integer = false } = {}) {
  const lay = layout(items, preset, { integer });
  if (lay.empty) return null;
  const W = preset.width, H = preset.height;
  const cv = newCanvas(W, H), c = cv.getContext('2d');
  if (backdrop === 'studio') studio(c, W, H); else if (backdrop === 'pixel') pixelRoom(c, W, H);
  const byId = new Map(items.map(i => [i.id, i]));
  if (backdrop !== 'clear') for (const p of lay.cats) shadow(c, p.x + p.w / 2, lay.floorY - 2, p.w * 0.9, Math.max(8, p.h * 0.1), backdrop === 'pixel');
  for (const p of lay.cats) {
    const it = byId.get(p.id);
    c.imageSmoothingEnabled = !it.crisp; c.imageSmoothingQuality = 'high';
    c.drawImage(it.canvas, p.x, p.y, p.w, p.h);
  }
  if (mark) {
    const px = Math.max(12, Math.round(H * 0.03)), m = Math.round(H * 0.03);
    c.font = `700 ${px}px "Cascadia Mono", Consolas, monospace`;
    c.textAlign = 'right'; c.textBaseline = 'bottom';
    if (backdrop === 'clear') { c.lineWidth = Math.max(2, px / 6); c.strokeStyle = 'rgba(255,255,255,.85)'; c.strokeText('DesktopPet', W - m, H - m); c.fillStyle = 'rgba(40,30,70,.8)'; }
    else c.fillStyle = backdrop === 'pixel' ? 'rgba(242,238,229,.8)' : 'rgba(60,45,100,.6)';
    c.fillText('DesktopPet', W - m, H - m);
  }
  return cv;
}
