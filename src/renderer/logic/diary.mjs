// The cats' diary: a few counts per cat per local day. Pure (no files, no DOM, no clock of its own): the diary part of the
// brain adds to it, the main process saves snapshot() about once a minute and on quit, the app window reads it.
// Nothing here records WHEN anything happened or WHERE (no clock times, no display ids, no window titles): only how much,
// per local calendar date. The clock is injected so tests can move it.
import { slugify } from './catdef.mjs';

export const KEEP_DAYS = 7;          // the days the page shows (and the days a normal midnight keeps)
export const MAX_KEYS = 14;          // at most this many dates are read from a file or written to one
export const MAX_CATS = 12;          // at most this many cats per day are read from a file
export const SLEEP_WHERE = ['floor', 'window', 'cushion'];   // where a nap was: the bottom of the screen, a window, the cushion
const MAX_COUNT = 9999, MAX_SLEEP = 960, MAX_WALK = 999;     // a cat naps 16 h at most in a day, wanders 999 screen widths at most

const pad = n => String(n).padStart(2, '0');
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const keyDate = key => {
  const m = typeof key === 'string' ? KEY.exec(key) : null;
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;   // a real date only
};
// The key `n` days before `key` (local calendar arithmetic, so daylight saving can't skip or repeat a day).
export const keyBefore = (key, n) => { const d = keyDate(key); d.setDate(d.getDate() - n); return dayKey(d); };
// Whole calendar days from key a to key b (b later = positive).
export const daysBetween = (a, b) => { const x = keyDate(a), y = keyDate(b); return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 864e5); };

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, max) : 0);
const r2 = n => Math.round(n * 100) / 100;

// One cat's day, validated; null when she has nothing in it. Unknown fields (an old file's `screens`) are dropped.
function normalizeCatDay(raw) {
  if (!isObj(raw)) return null;
  const out = {};
  for (const k of ['windows', 'pets', 'plays']) { const n = Math.floor(num(raw[k], MAX_COUNT)); if (n) out[k] = n; }
  const sleep = r2(num(raw.sleep, MAX_SLEEP));
  if (sleep) out.sleep = sleep;
  if (isObj(raw.sleepAt)) {
    const at = {};
    for (const w of SLEEP_WHERE) { const n = r2(num(raw.sleepAt[w], MAX_SLEEP)); if (n) at[w] = n; }
    if (Object.keys(at).length) out.sleepAt = at;
  }
  const walk = r2(num(raw.walk, MAX_WALK));
  if (walk) out.walk = walk;
  if (isObj(raw.cuddles)) {
    const c = {};
    for (const id of Object.keys(raw.cuddles).slice(0, MAX_CATS)) { const n = Math.floor(num(raw.cuddles[id], MAX_COUNT)); if (n && slugify(id) === id) c[id] = n; }
    if (Object.keys(c).length) out.cuddles = c;
  }
  return Object.keys(out).length ? out : null;
}

// Whatever was read from disk -> { 'YYYY-MM-DD': { catId: day } }, or {} when it is not usable.
// Capped BEFORE anything is processed: the newest MAX_KEYS dates, MAX_CATS cats per date.
export function normalizeDiary(raw) {
  const days = isObj(raw) && isObj(raw.days) ? raw.days : {};
  const keys = Object.keys(days).filter(k => keyDate(k)).sort().reverse().slice(0, MAX_KEYS);
  const out = {};
  for (const key of keys) {
    if (!isObj(days[key])) continue;
    const day = {};
    for (const id of Object.keys(days[key]).slice(0, MAX_CATS)) {
      if (slugify(id) !== id) continue;
      const c = normalizeCatDay(days[key][id]);
      if (c) day[id] = c;
    }
    if (Object.keys(day).length) out[key] = day;
  }
  return out;
}

export function createDiary({ now = () => new Date(), data, enabled = true } = {}) {
  let on = enabled;
  let days = on ? normalizeDiary({ days: data }) : {};
  let dirty = false;

  const today = () => dayKey(now());
  // The newest saved day that is not after `t` (a stray future key must not decide what is old); '' when every key is after t.
  const newest = t => { let n = ''; for (const k of Object.keys(days)) if (k <= t && k > n) n = k; return n; };
  const dropOlderThan = key => { for (const k of Object.keys(days)) if (k < key) { delete days[k]; dirty = true; } };

  // At launch: old days go (judged against the newest saved day that is not after today; if every saved day is after today, nothing is judged old).
  { const t = today(); if (newest(t)) dropOlderThan(keyBefore(t, KEEP_DAYS - 1)); }

  // The record of this cat for today, made on first use; null when the clock cannot be trusted.
  //   a clock EARLIER than every saved day still counts into today's key, but nothing is pruned; a stray future key is ignored when judging what is old (a bad clock never erases days);
  //   a day later than the newest by exactly one is the normal midnight (old days go);
  //   a bigger leap forward counts into the new day but prunes nothing until the next launch.
  function entry(id) {
    const t = today(), n = newest(t);
    if (!days[t]) {
      if (n && daysBetween(n, t) === 1) dropOlderThan(keyBefore(t, KEEP_DAYS - 1));
      days[t] = {};
    }
    const day = days[t];
    if (!day[id] && Object.keys(day).length >= MAX_CATS) return null;
    return (day[id] ??= {});
  }

  return {
    get enabled() { return on; },
    get dirty() { return dirty; },
    markSaved() { dirty = false; },
    today,
    add(id, field, n = 1) {   // field: 'windows' | 'pets' | 'plays'
      if (!on || !(n > 0)) return;
      const c = entry(id);
      if (!c) return;
      c[field] = Math.min(MAX_COUNT, (c[field] || 0) + n);
      dirty = true;
    },
    addSleep(id, minutes, where) {
      if (!on || !(minutes > 0)) return;
      const c = entry(id);
      if (!c) return;
      const had = c.sleep || 0, add = Math.min(minutes, MAX_SLEEP - had);
      if (!(add > 0)) return;
      c.sleep = had + add;
      if (SLEEP_WHERE.includes(where)) { c.sleepAt ??= {}; c.sleepAt[where] = Math.min(MAX_SLEEP, (c.sleepAt[where] || 0) + add); }
      dirty = true;
    },
    addWalk(id, screenWidths) {
      if (!on || !(screenWidths > 0)) return;
      const c = entry(id);
      if (!c) return;
      c.walk = Math.min(MAX_WALK, (c.walk || 0) + screenWidths);
      dirty = true;
    },
    addCuddle(id, partnerId) {
      if (!on || slugify(String(partnerId)) !== partnerId) return;
      const c = entry(id);
      if (!c) return;
      c.cuddles ??= {};
      if (!(partnerId in c.cuddles) && Object.keys(c.cuddles).length >= MAX_CATS) return;
      c.cuddles[partnerId] = Math.min(MAX_COUNT, (c.cuddles[partnerId] || 0) + 1);
      dirty = true;
    },
    // Replace what is held with a loaded file (the app reads the file after the brain exists). Ignored while off.
    load(data) {
      if (!on) return;
      const loaded = normalizeDiary({ days: data });
      for (const k of Object.keys(loaded)) {   // whatever was counted before the load joins the file's numbers
        if (days[k]) for (const id of Object.keys(days[k])) loaded[k][id] = mergeDay(loaded[k][id], days[k][id]);
      }
      days = { ...days, ...loaded };
      const t = today();
      if (newest(t)) dropOlderThan(keyBefore(t, KEEP_DAYS - 1));
      dirty = true;
    },
    // Turning the diary off forgets everything; turning it on starts from nothing.
    setEnabled(v) {
      v = !!v;
      if (v === on) return;
      on = v;
      days = {};
      dirty = true;
    },
    // A copy of what is held (the newest MAX_KEYS dates), safe to save or send. Never prunes: a bad clock cannot erase anything here.
    snapshot() {
      const keys = Object.keys(days).sort().reverse().slice(0, MAX_KEYS);
      return normalizeDiary({ days: Object.fromEntries(keys.map(k => [k, days[k]])) });
    },
  };
}

function mergeDay(a = {}, b = {}) {
  const out = { ...a };
  for (const k of ['windows', 'pets', 'plays', 'sleep', 'walk']) if (b[k]) out[k] = (out[k] || 0) + b[k];
  for (const k of ['sleepAt', 'cuddles']) if (b[k]) { out[k] = { ...(out[k] || {}) }; for (const w of Object.keys(b[k])) out[k][w] = (out[k][w] || 0) + b[k][w]; }
  return out;
}
