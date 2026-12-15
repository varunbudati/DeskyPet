// The photo booth's pure parts (no DOM): the preset sizes, the backdrops, the
// file name, and the layout that puts the cats side by side on the picture.
// The cats are drawn by the looks; this only decides where each goes.
import * as settingsLogic from './settings.mjs';

export const PRESETS = {
  wide:   { id: 'wide',   label: 'WIDE',   width: 1200, height: 630 },    // link-preview shape
  square: { id: 'square', label: 'SQUARE', width: 1080, height: 1080 },
};
export const BACKDROPS = ['studio', 'pixel', 'clear'];
export const BACKDROP_LABELS = { studio: 'STUDIO', pixel: 'PIXEL ROOM', clear: 'TRANSPARENT' };
export const EMPTY_TEXT = 'No cats are out';

export const normalizePreset = v => (v in PRESETS ? v : 'wide');
export const normalizeBackdrop = v => (BACKDROPS.includes(v) ? v : 'studio');

const two = n => String(n).padStart(2, '0');
// desktoppet-YYYY-MM-DD.png, from the local date.
export function photoFileName(date = new Date()) {
  return `desktoppet-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.png`;
}

// Who may be in the picture: the cats of the brain's frame that are out (not gone and not leaving or entering: hidden by
// the owner, or away), and nobody at all while paused. The frame already leaves out gone cats;
// the filter is repeated here so the picture can never show one that is not on the desktop.
export function visibleCats(cats, settings) {
  if (!Array.isArray(cats) || settings?.paused) return [];
  return cats.filter(c => c && !c.gone && !c.leaving && settingsLogic.isShown(settings, c.id));
}

// One picture, one scale for every cat in it (layout gives them all the same), so every drawing is made at the same
// multiple of her on-screen size: a photo cat at PHOTO_SCALE x her desktop height, a 3D cat at 2x (scale 3, dpr 2). A cat
// drawn as pixel in the Photo or 3D look is made at that same multiple of her desktop pixel scale, or she would be ~6x too small
// beside a photo cat. In the Pixel look every cat is pixel, so scale 1 (layout then grows them all in whole steps).
export const PHOTO_SCALE = 2;
export const fallbackScale = look => (look === 'pixel' ? 1 : PHOTO_SCALE * settingsLogic.SIZE.M.scale / settingsLogic.SIZE.M.photo);

// A cat's own size factor (0.7 to 1.3, 1 when she has none).
export const sizeFactor = (settings, id) => settingsLogic.catSize(settings, id);

// A cuddling pair's one picture is drawn at the larger of her two size factors (as the overlay does).
export const pairSize = (settings, a, b) => Math.max(sizeFactor(settings, a), sizeFactor(settings, b));

// Where things sit in a picture of height H: the wall meets the floor at
// HORIZON, and the cats' feet stand on BASE.
export const HORIZON = 0.66, BASE = 0.86;

// Items are the cats (or a cuddling pair's single combined picture) as drawn:
// { id, x, w, h, size?, group? } with size her factor (default 1; w and h are at size 1) and x the cat's on-screen x (only its order matters),
// w and h the size of her drawing trimmed to what is visible, and `group` a key
// shared by cats that must stay together (a cuddling pair).
// Returns { empty: true, text } when there is nobody, otherwise
// { empty: false, scale, floorY, cats: [{ id, x, y, w, h }] } with x, y the top-left of each
// drawing in the picture (feet on floorY), laid out left to right by on-screen x.
// `integer` keeps the scale a whole number (pixel art stays crisp) when it can.
export function layout(items, preset, { integer = false } = {}) {
  if (!items || !items.length) return { empty: true, text: EMPTY_TEXT };
  const W = preset.width, H = preset.height;
  // Groups, each at the mean x of its members; members left to right.
  const groups = new Map();
  items.forEach((it, i) => {
    const key = it.group ?? `#${i}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  });
  const sz = c => (Number.isFinite(c.size) && c.size > 0 ? c.size : 1);
  const list = [...groups.values()].map(m => ({ members: m.slice().sort((a, b) => a.x - b.x), x: m.reduce((s, c) => s + c.x, 0) / m.length }));
  list.sort((a, b) => a.x - b.x);
  const flat = list.flatMap(g => g.members);

  const avgW = flat.reduce((s, c) => s + c.w * sz(c), 0) / flat.length;
  const gapBetween = Math.round(avgW * 0.22), gapInside = -Math.round(avgW * 0.06);   // a cuddling pair touches
  // Natural-size x of each item, left to right.
  const at = [];
  let x = 0, total = 0;
  list.forEach((g, gi) => g.members.forEach((c, mi) => {
    if (gi || mi) x += mi ? gapInside : gapBetween;
    at.push(x); x += c.w * sz(c);
  }));
  total = x;
  const tallest = Math.max(...flat.map(c => c.h * sz(c)));
  const maxScale = integer ? 12 : 2;   // pixel art may grow in whole steps; a photo is never blown up past twice
  let scale = Math.min(maxScale, (W * 0.86) / total, (H * 0.58) / tallest);
  if (integer && scale >= 1) scale = Math.floor(scale);
  const floorY = Math.round(H * BASE);
  const left = (W - total * scale) / 2;
  const cats = flat.map((c, i) => {
    const w = Math.round(c.w * sz(c) * scale), h = Math.round(c.h * sz(c) * scale);
    return { id: c.id, x: Math.round(left + at[i] * scale), y: floorY - h, w, h };
  });
  return { empty: false, scale, floorY, cats };
}
