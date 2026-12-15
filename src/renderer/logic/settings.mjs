// Settings shape, defaults and validation. Shared by the main process (via
// dynamic import) and the renderer. Anything unrecognised falls back to its
// default, so a missing, corrupt or old settings.json can never break startup.
import { slugify, MAX_SHOWN } from './catdef.mjs';
import { normalizeAccessory } from './accessories.mjs';
import { SNOW_MODES } from './snow.mjs';

export const LOOKS = ['pixel', 'photo', '3d'];
export const FPS3D = [12, 20, 30, 60];   // frames a second while a 3D cat moves
export const SIZES = ['S', 'M', 'L'];
export const ACTIVITIES = ['calm', 'normal', 'playful'];
export const REDUCE_MOTION = ['auto', 'on', 'off'];   // auto follows the operating system's "reduce motion" setting

export const SIZE = {
  S: { scale: 2, photo: 0.67 },
  M: { scale: 3, photo: 1 },
  L: { scale: 4, photo: 1.33 },
};

// A cat's own size, on top of the global one: 1 is the usual size, 0.7 a kitten, 1.3 a big tom.
export const SIZE_STEP = 0.05;
export const CAT_SIZE = Object.freeze({ min: 0.7, max: 1.3, step: SIZE_STEP, default: 1 });
export const SIZE_TICKS = Object.freeze([0.7, 0.85, 1, 1.15, 1.3]);   // slider detents (cosmetic)
const clampSize = v => Math.min(CAT_SIZE.max, Math.max(CAT_SIZE.min, Math.round(v / SIZE_STEP) * SIZE_STEP));

// A cat's size factor from settings: 0.7..1.3 in steps of 0.05; 1 when unset or not a number (strings, NaN, Infinity).
export function catSize(settings, id) {
  const v = settings?.cats?.[id]?.size;
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(clampSize(v) * 100) / 100 : CAT_SIZE.default;
}

// The pixel scale (also the 3D scale) a cat is drawn at: the global size's scale times her own
// factor, in eighths so the 64x48 frame stays a whole number of device pixels. At factor 1 it is
// exactly the global scale. The photo look multiplies SIZE[..].photo by the factor instead (no rounding).
export const catScale = (size, factor = 1) => Math.round((SIZE[size] || SIZE.M).scale * factor * 8) / 8;

export const DEFAULTS = Object.freeze({
  look: 'pixel',
  display: null,
  size: 'M',
  activity: 'normal',
  fps3d: 30,
  cursorPlay: true,
  shadows: true,             // a soft shadow under each cat
  startWithWindows: false,
  paused: false,
  seasonal: true,            // on matching dates cats wear the season's item unless the owner picked one
  reduceMotion: 'auto',
  snow: 'auto',              // 'auto': snow in winter (Dec 1 to the end of Feb); 'off': never
  hideInPresentations: true,   // step out of the way during a presentation or a full-screen game (Windows)
  cats: Object.freeze({}),   // per cat id: { shown?: bool, collar?: '#rrggbb', accessory?: 'none'|'santa'|..., size?: 0.7..1.3 }; absent means shown, design collar
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const bool = (v, dflt) => (typeof v === 'boolean' ? v : dflt);
const colour = (v, dflt) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : dflt);

// Whether the cats should move less: always on, never, or (auto) as the OS asks.
// Applied by the brain (setReduceMotion) without touching the saved activity: the
// 'reduced' activity in behavior.mjs (calm, never walks to another screen) and no
// chasing the pointer. Steering by the user is not limited.
export const motionReduced = (settings, osPrefersReduced) =>
  settings?.reduceMotion === 'on' || (settings?.reduceMotion !== 'off' && !!osPrefersReduced);

// A cat is shown unless its entry says otherwise.
export const isShown = (settings, id) => settings?.cats?.[id]?.shown !== false;

// A cat missing from settings is shown, unless six are already shown. `cats`
// is the list as loaded (in order), `knownIds` the cats loaded before (none
// at app start). Every new cat that would be shown fills a free place in list
// order; once six are shown, the rest start hidden. Returns the settings
// patch that hides them (entries kept whole), or null when none needs it.
export function hideNewPastMax(settings, cats, knownIds, max = MAX_SHOWN) {
  const known = new Set(knownIds);
  let shown = cats.filter(c => known.has(c.id) && isShown(settings, c.id)).length;
  const patch = {};
  for (const c of cats) {
    if (known.has(c.id) || !isShown(settings, c.id)) continue;
    if (shown < max) shown++;
    else patch[c.id] = { ...settings?.cats?.[c.id], shown: false };
  }
  return Object.keys(patch).length ? { cats: patch } : null;
}

export function normalizeSettings(raw) {
  const r = isObj(raw) ? raw : {};
  const rc = isObj(r.cats) ? r.cats : {};
  const cats = {};
  for (const id of Object.keys(rc)) {
    if (slugify(id) !== id || !isObj(rc[id])) continue;
    const c = {};
    if (typeof rc[id].shown === 'boolean') c.shown = rc[id].shown;
    const collar = colour(rc[id].collar, null);
    if (collar) c.collar = collar;
    const accessory = normalizeAccessory(rc[id].accessory);
    if (accessory) c.accessory = accessory;
    if (typeof rc[id].size === 'number' && Number.isFinite(rc[id].size)) {
      const sz = catSize({ cats: { [id]: rc[id] } }, id);
      if (sz !== CAT_SIZE.default) c.size = sz;   // 1 is the default: not stored
    }
    cats[id] = c;
  }
  return {
    look: pick(r.look, LOOKS, DEFAULTS.look),
    display: Number.isFinite(r.display) ? r.display : null,
    size: pick(r.size, SIZES, DEFAULTS.size),
    activity: pick(r.activity, ACTIVITIES, DEFAULTS.activity),
    fps3d: pick(r.fps3d, FPS3D, DEFAULTS.fps3d),
    cursorPlay: bool(r.cursorPlay, DEFAULTS.cursorPlay),
    shadows: bool(r.shadows, DEFAULTS.shadows),
    startWithWindows: bool(r.startWithWindows, DEFAULTS.startWithWindows),
    paused: bool(r.paused, DEFAULTS.paused),
    seasonal: bool(r.seasonal, DEFAULTS.seasonal),
    reduceMotion: pick(r.reduceMotion, REDUCE_MOTION, DEFAULTS.reduceMotion),
    snow: pick(r.snow, SNOW_MODES, DEFAULTS.snow),
    hideInPresentations: bool(r.hideInPresentations, DEFAULTS.hideInPresentations),
    cats,
  };
}
