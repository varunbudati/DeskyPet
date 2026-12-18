// Friendship between two cats: one small number per pair (0 to 100) that grows when they cuddle, nap together
// or play, and slowly fades when they do not. Pure: the friends part (parts/friends.mjs) keeps the live values
// as { v, at } (the value as it stood at brain time `at`, in seconds); settings.json keeps plain numbers per
// pairKey (settings.bonds, normalised by settings.mjs).
import { pruneBonds, normalizeSettings, BONDS_MAX } from './settings.mjs';
import { pairKey } from './catdef.mjs';

export const MAX_BOND = 100;
export const DECAY_PER_DAY = 2;          // points lost a day: a full friendship takes about 50 days to fade
const DAY_S = 86400;

// The value of a live entry at brain time `nowS`: faded, kept inside 0..100.
export function bondValue(entry, nowS) {
  if (!entry || !Number.isFinite(entry.v) || !Number.isFinite(entry.at)) return 0;
  const v = entry.v - DECAY_PER_DAY * Math.max(0, nowS - entry.at) / DAY_S;
  return Math.min(MAX_BOND, Math.max(0, v));
}

// Growth slows as the bond fills, so it never needs a cap check to stay sensible.
export function grow(entry, amount, nowS) {
  const v = bondValue(entry, nowS);
  const next = Math.min(MAX_BOND, v + Math.max(0, amount) * (1 - v / (MAX_BOND * 1.25)));
  return { v: next, at: nowS };
}

// 0..1, what the behaviour uses.
export const bondLevel = (entry, nowS) => bondValue(entry, nowS) / MAX_BOND;

// 0..5 hearts for the cat page, from a saved number (0 hearts while the pair are only just acquainted).
export const hearts = value => {
  const v = Number.isFinite(value) ? Math.min(MAX_BOND, Math.max(0, value)) : 0;
  return v < 1 ? 0 : Math.min(5, Math.ceil(v / 20));
};

// What settings.json holds for a map of live entries: plain numbers, faded to now, zeros dropped, strongest BONDS_MAX kept.
export function toSaved(live, nowS) {
  const list = [];
  for (const [key, e] of live) {
    const v = Math.round(bondValue(e, nowS) * 100) / 100;
    if (v > 0) list.push([key, v]);
  }
  list.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(list.slice(0, BONDS_MAX));
}

// Anything read from a file: only sorted `a+b` slug pairs with a finite number inside 0..100 survive, decayed-to-0 entries are
// dropped, at most BONDS_MAX are kept (the strongest). With `knownIds` (an array or Set, once the cat list is known) a pair naming
// an unknown cat is dropped too; without it nothing is pruned (a settings load before the cats are read never loses a bond).
export function normalizeBonds(raw, knownIds = null) {
  return pruneBonds(normalizeSettings({ bonds: raw }).bonds, knownIds);
}

// Pairs faded by `seconds` of time the app was off (same rate as bondValue), rounded like toSaved, values at or under 0 dropped.
export function fadeSaved(bonds, seconds) {
  const loss = DECAY_PER_DAY * Math.max(0, Number.isFinite(seconds) ? seconds : 0) / DAY_S;
  const out = {};
  for (const [key, v] of Object.entries(bonds && typeof bonds === 'object' ? bonds : {})) {
    const n = Math.round(Math.min(MAX_BOND, v - loss) * 100) / 100;
    if (n > 0) out[key] = n;
  }
  return out;
}

// The settings patch that fades the saved friendships by the time since they were last written (`settings.bondsAt`, epoch ms), or null.
// No stamp (an upgrade from 1.10.x) = only a stamp; a stamp in the future (clock set back) = restamp, no fade; under an hour = no write.
export const FADE_MIN_S = 3600;
export function bondsFadePatch(settings, nowMs) {
  if (!Number.isFinite(nowMs)) return null;
  const bonds = settings?.bonds && typeof settings.bonds === 'object' ? settings.bonds : {};
  if (!Object.keys(bonds).length) return null;
  const at = settings?.bondsAt;
  if (!Number.isFinite(at) || at <= 0 || at > nowMs) return { bondsAt: Math.floor(nowMs) };
  const seconds = (nowMs - at) / 1000;
  if (seconds < FADE_MIN_S) return null;
  return { bonds: fadeSaved(bonds, seconds), bondsAt: Math.floor(nowMs) };
}

// The cat page's friends, for `cat`: [{ hearts: "♥♥♥", name: "Ciggy" }] for each cat she has bonded with (strongest first); [] when
// friendships are off or nobody is a friend yet. `settings.bonds` is the saved map (numbers). The page draws the hearts apart from the
// words (the hearts are hidden from screen readers, "Friends with X" is read).
export function fondParts(settings, cats, cat) {
  if (settings?.friendship === false) return [];
  return cats.filter(o => o.id !== cat.id)
    .map(o => ({ o, n: hearts(settings?.bonds?.[pairKey(cat.id, o.id)]) }))
    .filter(f => f.n > 0).sort((a, b) => b.n - a.n)
    .map(f => ({ hearts: '♥'.repeat(f.n), name: f.o.name }));
}

// The same as one line: "♥♥♥ Friends with Ciggy" for each friend; '' when there is none.
export const fondLine = (settings, cats, cat) => fondParts(settings, cats, cat).map(p => `${p.hearts} Friends with ${p.name}`).join('   ');
