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

// The cat page's line for `cat`: "♥♥♥ Friends with Ciggy" for each cat she has bonded with (strongest first); '' when friendships are
// off or nobody is a friend yet. `settings.bonds` is the saved map (numbers).
export function fondLine(settings, cats, cat) {
  if (settings?.friendship === false) return '';
  const friends = cats.filter(o => o.id !== cat.id)
    .map(o => ({ o, n: hearts(settings?.bonds?.[pairKey(cat.id, o.id)]) }))
    .filter(f => f.n > 0).sort((a, b) => b.n - a.n);
  return friends.map(f => `${'♥'.repeat(f.n)} Friends with ${f.o.name}`).join('   ');
}
