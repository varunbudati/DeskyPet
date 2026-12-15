// Settings shape, defaults and validation. Shared by the main process (via
// dynamic import) and the renderer. Anything unrecognised falls back to its
// default, so a missing, corrupt or old settings.json can never break startup.
import { slugify, MAX_SHOWN } from './catdef.mjs';
import { normalizeAccessory } from './accessories.mjs';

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

export const DEFAULTS = Object.freeze({
  look: 'pixel',
  display: null,
  size: 'M',
  activity: 'normal',
  fps3d: 30,
  cursorPlay: true,
  startWithWindows: false,
  paused: false,
  seasonal: true,            // on matching dates cats wear the season's item unless the owner picked one
  reduceMotion: 'auto',
  hideInPresentations: true,   // step out of the way during a presentation or a full-screen game (Windows)
  cats: Object.freeze({}),   // per cat id: { shown?: bool, collar?: '#rrggbb', accessory?: 'none'|'santa'|... }; absent means shown, design collar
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
    cats[id] = c;
  }
  return {
    look: pick(r.look, LOOKS, DEFAULTS.look),
    display: Number.isFinite(r.display) ? r.display : null,
    size: pick(r.size, SIZES, DEFAULTS.size),
    activity: pick(r.activity, ACTIVITIES, DEFAULTS.activity),
    fps3d: pick(r.fps3d, FPS3D, DEFAULTS.fps3d),
    cursorPlay: bool(r.cursorPlay, DEFAULTS.cursorPlay),
    startWithWindows: bool(r.startWithWindows, DEFAULTS.startWithWindows),
    paused: bool(r.paused, DEFAULTS.paused),
    seasonal: bool(r.seasonal, DEFAULTS.seasonal),
    reduceMotion: pick(r.reduceMotion, REDUCE_MOTION, DEFAULTS.reduceMotion),
    hideInPresentations: bool(r.hideInPresentations, DEFAULTS.hideInPresentations),
    cats,
  };
}
