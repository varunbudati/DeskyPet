// What the Cats page says about each cat, and the six-cat rule. Pure, so
// node tests load it too.
import { MAX_SHOWN } from '../logic/catdef.mjs';
import { isShown } from '../logic/settings.mjs';

const WORDS = {
  sleep: 'napping', loaf: 'napping', cuddle: 'cuddling', walk: 'wandering',
  climb: 'climbing', jump: 'climbing', fall: 'climbing', held: 'being held', pet: 'purring',
};

const shownIds = (settings, cats) => cats.filter(c => isShown(settings, c.id)).map(c => c.id);

// One cat's status line. `status` is main's report ({ [id]: { state, screen } },
// screens counted from 1); `screens` is how many displays there are. The brain
// puts out the first MAX_SHOWN shown cats in list order, so any later one waits.
export function statusLine({ settings, cats, status, screens, away }, id) {
  if (!isShown(settings, id)) return 'hidden';
  if (settings.paused) return 'paused';
  if (away?.reasons?.hide || (away?.reasons?.presenting && !away.override)) return 'out of the way';
  if (!shownIds(settings, cats).slice(0, MAX_SHOWN).includes(id)) return `waiting (${MAX_SHOWN} max)`;
  const s = status?.[id];
  if (!s) return '…';
  const word = WORDS[s.state];
  if (!word) return s.screen ? `on screen ${s.screen}` : 'out';
  return screens > 1 && s.screen ? `${word} · screen ${s.screen}` : word;
}

// May this cat be turned on? (Turning one off is always fine.)
export function canShow(settings, cats, id) {
  return isShown(settings, id) || shownIds(settings, cats).length < MAX_SHOWN;
}

// A settings patch for one cat. Main replaces a cat's whole entry, so the
// rest of it (the collar) is carried along.
export function catPatch(settings, id, patch) {
  return { cats: { [id]: { ...settings.cats?.[id], ...patch } } };
}

// A settings patch giving a cat a collar colour, or (null) going back to the
// one in her design.
export function collarPatch(settings, id, collar) {
  const { collar: _old, ...rest } = settings.cats?.[id] || {};
  return { cats: { [id]: collar ? { ...rest, collar } : rest } };
}

// A settings patch giving a cat an accessory ('none', an item), or (null) back to automatic.
export function accessoryPatch(settings, id, accessory) {
  const { accessory: _old, ...rest } = settings.cats?.[id] || {};
  return { cats: { [id]: accessory ? { ...rest, accessory } : rest } };
}
