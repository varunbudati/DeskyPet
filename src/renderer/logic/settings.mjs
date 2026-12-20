// Settings shape, defaults and validation. Shared by the main process (via
// dynamic import) and the renderer. Anything unrecognised falls back to its
// default, so a missing, corrupt or old settings.json can never break startup.
import { slugify, MAX_SHOWN } from './catdef.mjs';
import { normalizeAccessory } from './accessories.mjs';
import { SNOW_MODES, FALL_MODES } from './snow.mjs';
import { GRAPHICS, GRAPHICS_DEFAULT } from './graphics.mjs';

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
  fallingSnow: 'all',        // flakes in snow season: 'off' | 'showers' | 'all'; ignored when snow is 'off'
  graphics: GRAPHICS_DEFAULT,   // frame rate of falling snow and every surprise: light | balanced | smooth
  hideInPresentations: true,   // step out of the way during a presentation or a full-screen game (Windows)
  // 1.9.0 behaviours (the features read these; see logic/parts/ and app/behaviours.mjs)
  friendship: true,          // cats make friends: bonds grow, they play and nap side by side
  bonds: Object.freeze({}),  // 'a+b' (pairKey, ids sorted) -> 0..100, at most BONDS_MAX entries; zero bonds are not kept
  dayPresence: true,         // night weights, the morning stretch, curling up when you leave the PC, a greeting when you return
  lastMorning: '',           // 'YYYY-MM-DD' of the last morning stretch ('' = never), so a restart does not repeat it
  diary: true,               // counts per cat per day (kept on this PC, deleted when turned off)
  bed: Object.freeze({ on: false, x: null }),   // the cat bed: on/off and the placed x (a window top keeps its place relative to the window)
  birds: true,               // a bird visits now and then
  surprises: true,           // small rare happenings: a snow plough, a shooting star, Santa's sleigh, cat facts
  windowPlay: true,          // lying in wait beside a window, the startle when you drag one, a toy batted off a window top
  bondsAt: 0,                // epoch ms of the last friendship write, so the fade can count the time the app was off; 0 = unknown
  focusMinutes: 40,          // the third "Focus for..." length, 1..180
  cats: Object.freeze({}),   // per cat id: { shown?: bool, collar?: '#rrggbb', accessory?: 'none'|'santa'|..., size?: 0.7..1.3 }; absent means shown, design collar
});

export const BONDS_MAX = 64;
export const FOCUS_MINUTES = Object.freeze({ min: 1, max: 180, default: 40 });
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

// Bonds: { 'a+b': 0..100 } for slug ids only, sorted pairs; zero, NaN and out-of-range values are fixed or dropped; at most
// BONDS_MAX entries (the strongest are kept). The cat list is not known here: T1's normalizeBonds prunes unknown cats later.
function normalizeBondMap(v) {
  if (!isObj(v)) return {};
  const list = [];
  for (const key of Object.keys(v)) {
    const ids = key.split('+');
    if (ids.length !== 2 || ids[0] === ids[1] || !ids.every(id => id && slugify(id) === id) || ids.slice().sort().join('+') !== key) continue;
    const n = v[key];
    if (typeof n !== 'number' || !Number.isFinite(n)) continue;
    const bond = Math.round(Math.min(100, Math.max(0, n)) * 100) / 100;
    if (bond > 0) list.push([key, bond]);
  }
  list.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(list.slice(0, BONDS_MAX));
}
// Drop bonds that name a cat not in `knownIds` (a cat that was deleted), once the cat list is known. No list (null/undefined) = no prune,
// so a settings load before the cats are read never loses a bond. Returns a new map; same shape as normalizeSettings().bonds.
export function pruneBonds(bonds, knownIds) {
  if (!Array.isArray(knownIds) && !(knownIds instanceof Set)) return isObj(bonds) ? { ...bonds } : {};
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds);
  const out = {};
  for (const [key, v] of Object.entries(isObj(bonds) ? bonds : {})) if (key.split('+').every(id => known.has(id))) out[key] = v;
  return out;
}
// The settings patch that drops bonds of cats that no longer exist, or null: no loaded cats (an empty or failed list never prunes),
// or nothing to drop (so the caller writes nothing and rebuilds nothing).
// `problems` is loadCats' list of folders that failed to load ({ id: folder name, ... }): such a cat still exists (a half-saved edit, a file
// OneDrive is syncing), so her bonds stay; only an id with no folder at all is pruned. Without that list (not an array) nothing is pruned.
export function bondsPrunePatch(settings, cats, problems) {
  if (!Array.isArray(cats) || !cats.length || !Array.isArray(problems)) return null;
  const now = isObj(settings?.bonds) ? settings.bonds : {};
  const pruned = pruneBonds(now, [...cats.map(c => c.id), ...problems.map(p => p?.id)]);
  return Object.keys(pruned).length === Object.keys(now).length ? null : { bonds: pruned };
}
const validDate = v => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
  const d = new Date(v + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : '';
};
function normalizeBed(v) {
  const r = isObj(v) ? v : {};
  return { on: bool(r.on, false), x: typeof r.x === 'number' && Number.isFinite(r.x) ? r.x : null };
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
    fallingSnow: pick(r.fallingSnow, FALL_MODES, DEFAULTS.fallingSnow),
    graphics: pick(r.graphics, GRAPHICS, DEFAULTS.graphics),
    hideInPresentations: bool(r.hideInPresentations, DEFAULTS.hideInPresentations),
    friendship: bool(r.friendship, DEFAULTS.friendship),
    bonds: normalizeBondMap(r.bonds),
    bondsAt: Number.isFinite(r.bondsAt) && r.bondsAt >= 0 && r.bondsAt <= 8.64e15 ? Math.floor(r.bondsAt) : 0,
    dayPresence: bool(r.dayPresence, DEFAULTS.dayPresence),
    lastMorning: validDate(r.lastMorning),
    diary: bool(r.diary, DEFAULTS.diary),
    bed: normalizeBed(r.bed),
    birds: bool(r.birds, DEFAULTS.birds),
    surprises: bool(r.surprises, DEFAULTS.surprises),
    windowPlay: bool(r.windowPlay, DEFAULTS.windowPlay),
    focusMinutes: typeof r.focusMinutes === 'number' && Number.isFinite(r.focusMinutes)
      ? Math.min(FOCUS_MINUTES.max, Math.max(FOCUS_MINUTES.min, Math.round(r.focusMinutes))) : FOCUS_MINUTES.default,
    cats,
  };
}
