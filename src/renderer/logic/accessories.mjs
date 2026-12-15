// What a cat can wear (a hat, a bow, a bandana, glasses), and the seasonal rule that dresses
// every cat: a Santa hat Dec 20-26 and a party hat on Dec 31. Pure: no DOM, no network, no clock of its own; the
// caller passes the date (a Date in the local time zone).

export const ACCESSORIES = ['santa', 'party', 'bow', 'bandana', 'glasses'];
export const ACCESSORY_NAMES = { santa: 'Santa hat', party: 'Party hat', bow: 'Bow', bandana: 'Bandana', glasses: 'Glasses' };
export const DEFAULT_BANDANA = '#cc2a30';   // the bandana's colour when the cat has no collar to match

// A cat's setting: 'none' (bare), 'santa', or absent (Auto: the season's hat if seasonal
// hats are on and the date matches). Anything else, from an old or edited file, means Auto.
export const normalizeAccessory = v => (v === 'none' || ACCESSORIES.includes(v) ? v : undefined);

// The season's item for a local date, or null: the Santa hat Dec 20-26 (both ends included)
// and the party hat on Dec 31. Nothing else is automatic; the bow, bandana and glasses are picks.
export function seasonalItem(now) {
  const m = now.getMonth() + 1, d = now.getDate();
  if (m !== 12) return null;
  if (d >= 20 && d <= 26) return spec('santa');
  return d === 31 ? spec('party') : null;
}

// One frozen object per (item, colour), so a look can compare by identity or by key. `colour`
// is for an item that is dyed (the bandana); null means the item's own colours.
const specs = new Map();
export function spec(item, colour = null) {
  const key = colour ? `${item}:${colour}` : item;
  let s = specs.get(key);
  if (!s) { s = Object.freeze({ item, colour, key }); specs.set(key, s); }
  return s;
}

// What a cat wears on `now`: her own pick, else (seasonal hats on) the season's item, else nothing.
export function accessoryFor(settings, id, now) {
  const pick = settings?.cats?.[id]?.accessory;
  if (pick === 'none') return null;
  if (ACCESSORIES.includes(pick)) return spec(pick);
  if (settings?.seasonal === false) return null;
  return seasonalItem(now);
}
