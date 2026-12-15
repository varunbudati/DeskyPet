// The Santa hat a cat can wear, and the seasonal rule that puts it on every cat
// from Dec 20 to Dec 26. Pure: no DOM, no network, no clock of its own; the
// caller passes the date (a Date in the local time zone).

export const ACCESSORIES = ['santa'];
export const ACCESSORY_NAMES = { santa: 'Santa hat' };

// A cat's setting: 'none' (bare), 'santa', or absent (Auto: the season's hat if seasonal
// hats are on and the date matches). Anything else, from an old or edited file, means Auto.
export const normalizeAccessory = v => (v === 'none' || ACCESSORIES.includes(v) ? v : undefined);

// The season's item for a local date, or null: the Santa hat Dec 20-26 (both ends included).
export function seasonalItem(now) {
  const m = now.getMonth() + 1, d = now.getDate();
  return m === 12 && d >= 20 && d <= 26 ? spec('santa') : null;
}

// One frozen object per item, so a look can compare by identity or by key.
const specs = new Map();
export function spec(item) {
  let s = specs.get(item);
  if (!s) { s = Object.freeze({ item, key: item }); specs.set(item, s); }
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
