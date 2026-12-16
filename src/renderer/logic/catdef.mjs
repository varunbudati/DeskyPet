// Cat definitions: the shape of a cat.json, its defaults and validation. Pure
// (no fs, no node imports) so the renderer and node both load it. Anything
// unrecognised falls back to its default, like normalizeSettings does.

export const PATTERNS = ['solid', 'tabby', 'calico', 'tortie', 'tuxedo', 'pointed'];
export const WHITES = ['none', 'chest', 'socks', 'chestSocks'];
export const FURS = ['short', 'fluffy'];
export const MAX_SHOWN = 6;
export const RESERVED_IDS = ['molly', 'ciggy'];

export const DEFAULT_PIXEL = Object.freeze({
  pattern: 'tabby', stripes: true, coat: '#8a6a45', stripe: '#3a2a1c', light: '#dccaa6',
  patches: null, white: 'none', eyes: '#b9b650', collar: '#2f7de1', tag: '#d3d7df',
  nose: '#d0928a', earIn: '#d9a597', fur: 'fluffy',
});

// How she carries herself (logic/personality.mjs has what each does). Listed here, not imported: the AI kit ships this file
// and validate_cat.mjs on their own, so catdef.mjs cannot depend on another logic file.
export const PERSONALITIES = Object.freeze(['balanced', 'lazy', 'zoomies', 'shy', 'clingy', 'curious']);
export const DEFAULT_PERSONALITY = 'balanced';

export const DEFAULT_TRAITS = Object.freeze({
  personality: DEFAULT_PERSONALITY, likesHeights: false, inspectsEdges: false, rollChance: 0.3, rollSeconds: 2.4,
});

const COLOUR_KEYS = ['coat', 'stripe', 'light', 'eyes', 'tag', 'nose', 'earIn'];
const NULLABLE_COLOUR_KEYS = ['patches', 'collar'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const bool = (v, dflt) => (typeof v === 'boolean' ? v : dflt);
const isColour = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const colour = (v, dflt) => (isColour(v) ? v.toLowerCase() : dflt);
const colourOrNull = (v, dflt) => (v === null ? null : colour(v, dflt));
const inRange = (v, lo, hi, dflt) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : dflt);

export function slugify(name) {
  const s = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '');
  return s || 'cat';
}

export function pairKey(a, b) {
  return [a, b].sort().join('+');
}

// A relative path inside the cat's folder: no colon anywhere (so no drive, no
// URL scheme such as http: or file:, no alternate data stream), no leading
// slash, no "..".
export function isSafeRelPath(p) {
  if (typeof p !== 'string' || p === '' || p.includes('\0') || p.includes(':')) return false;
  if (/^[\\/]/.test(p)) return false;
  return !p.split(/[\\/]/).some(seg => seg === '..');
}

// A photo pose's height on screen at size M, in pixels.
export const POSE_HEIGHT = Object.freeze({ min: 16, max: 600 });
// An animated pose's playback speed, frames per second (outside it, 8 is used).
export const POSE_FPS = Object.freeze({ min: 0.1, max: 60, default: 8 });

// Names that would clash with Object.prototype if used as a pose or state key.
const FORBIDDEN_NAMES = ['__proto__', 'constructor', 'prototype'];
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;

function normalizePixel(raw) {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_PIXEL;
  const out = { pattern: pick(r.pattern, PATTERNS, d.pattern), stripes: bool(r.stripes, d.stripes) };
  for (const k of COLOUR_KEYS) out[k] = colour(r[k], d[k]);
  for (const k of NULLABLE_COLOUR_KEYS) out[k] = colourOrNull(r[k], d[k]);
  out.white = pick(r.white, WHITES, d.white);
  out.fur = pick(r.fur, FURS, d.fur);
  return out;
}

function normalizeTraits(raw) {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_TRAITS;
  return {
    personality: pick(r.personality, PERSONALITIES, d.personality),
    likesHeights: bool(r.likesHeights, d.likesHeights),
    inspectsEdges: bool(r.inspectsEdges, d.inspectsEdges),
    rollChance: inRange(r.rollChance, 0, 1, d.rollChance),
    rollSeconds: inRange(r.rollSeconds, 0.5, 10, d.rollSeconds),
  };
}

function normalizePose(name, p, errors) {
  if (!isObj(p)) { errors.push(`pose ${name}: not an object`); return null; }
  if (!isSafeRelPath(p.file)) { errors.push(`pose ${name}: unsafe file path`); return null; }
  if (!(typeof p.h === 'number' && p.h >= POSE_HEIGHT.min && p.h <= POSE_HEIGHT.max)) {
    errors.push(`pose ${name}: bad height ${JSON.stringify(p.h)} (use ${POSE_HEIGHT.min} to ${POSE_HEIGHT.max})`);
    return null;
  }
  const pose = { file: p.file, h: p.h, facing: pick(p.facing, [-1, 0, 1], 0) };
  if (p.frames !== undefined) {
    if (!Array.isArray(p.frames) || p.frames.length === 0 || !p.frames.every(isSafeRelPath)) {
      errors.push(`pose ${name}: unsafe or empty frames`);
      return null;
    }
    pose.fps = inRange(p.fps, POSE_FPS.min, POSE_FPS.max, POSE_FPS.default);
    pose.frames = p.frames.slice();
  }
  return pose;
}

export const MAX_STATE_POSES = 16;   // most poses one state may list

function normalizePhotos(raw, errors) {
  if (!isObj(raw) || !isObj(raw.poses)) return null;
  const poses = Object.create(null);
  for (const [name, p] of Object.entries(raw.poses)) {
    if (FORBIDDEN_NAMES.includes(name)) { errors.push(`pose ${name}: reserved name`); continue; }
    if (!NAME_RE.test(name)) { errors.push(`pose ${name}: bad name`); continue; }
    const pose = normalizePose(name, p, errors);
    if (pose) poses[name] = pose;
  }
  if (Object.keys(poses).length === 0) return null;
  const states = Object.create(null);
  if (isObj(raw.states)) {
    for (const [state, pose] of Object.entries(raw.states)) {
      if (FORBIDDEN_NAMES.includes(state)) { errors.push(`state ${state}: reserved name`); continue; }
      if (!NAME_RE.test(state)) continue;
      // A state names one pose or lists several; keep the known ones, once each.
      const names = [...new Set([].concat(pose).filter(n => typeof n === 'string' && Object.hasOwn(poses, n)))].slice(0, MAX_STATE_POSES);
      if (names.length) states[state] = names;
    }
  }
  return { poses, states };
}

export function normalizeCat(raw, { id, source } = {}) {
  const r = isObj(raw) ? raw : {};
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 40) : '';
  if (!name) return { ok: false, errors: ['name is required'] };
  const errors = [];
  return {
    ok: true,
    errors,
    cat: {
      id, name, source,
      pixel: normalizePixel(r.pixel),
      traits: normalizeTraits(r.traits),
      photos: normalizePhotos(r.photos, errors),
    },
  };
}

// pairs.json: { "a+b": { cuddle: one picture or a list of them } } -> { pairs:
// { key: { cuddles: [{ file, h, facing }] } }, errors }. A bad picture is
// reported and skipped; a pair left with none is left out.
export function normalizePairs(raw) {
  const pairs = {};
  const errors = [];
  for (const [key, entry] of Object.entries(raw)) {
    const given = isObj(entry) ? entry.cuddle : undefined;
    const list = Array.isArray(given) ? given : [given];
    const cuddles = [];
    list.forEach((c, i) => {
      if (!isObj(c) || !isSafeRelPath(c.file) || !(Number.isFinite(c.h) && c.h > 0)) {
        errors.push(`pair ${key}: cuddle ${i} needs a safe file path and a height above 0`);
        return;
      }
      cuddles.push({ file: c.file, h: c.h, facing: [-1, 0, 1].includes(c.facing) ? c.facing : 0 });
    });
    if (cuddles.length) pairs[key] = { cuddles };
  }
  return { pairs, errors };
}
