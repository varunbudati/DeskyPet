// What the cat page and the Add page work out: names for colours, a cat's
// one-line summary, the designer's coat and pattern rules, the photo pose
// tiles, and what a reload brought. Pure, so node tests load it too.
import { COATS, COLLARS } from '../logic/describe.mjs';
import { poseList, resolvePose } from '../logic/metrics.mjs';

const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const hex = parts => '#' + parts.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

// The key of the entry in `table` whose colour (or colour[field]) is nearest.
function nearest(table, colour, field) {
  const [r, g, b] = rgb(colour);
  let best = null, dist = Infinity;
  for (const [key, v] of Object.entries(table)) {
    const [r2, g2, b2] = rgb(field ? v[field] : v);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < dist) { dist = d; best = key; }
  }
  return best;
}
export const coatName = colour => nearest(COATS, colour, 'coat');
export const collarName = colour => (colour ? nearest(COLLARS, colour) : null);

/* ---------- the designer ---------- */

// A custom coat colour: stripes about 45% darker, the light fur (muzzle,
// belly) about 55% of the way to white.
export function deriveCoat(colour) {
  const c = rgb(colour);
  return {
    coat: colour.toLowerCase(),
    stripe: hex(c.map(v => v * 0.55)),
    light: hex(c.map(v => v + (255 - v) * 0.55)),
  };
}

// The coat swatch a design matches, or null for a custom colour.
export const coatRow = design => Object.keys(COATS).find(k => COATS[k].coat === design.coat) ?? null;

export function withCoatRow(design, key) {
  const { coat, stripe, light, patches } = COATS[key];
  return { ...design, coat, stripe, light, patches };
}

export const withCustomCoat = (design, colour) => ({ ...design, ...deriveCoat(colour) });

// Switching pattern sets its stripes default (only a tabby is striped; the
// switch can still flip it), and gives calico and tortie a patch colour.
// The white choice is kept even where the pattern overrides it. A calico is
// white with orange and dark patches, so it starts with a white chest and socks.
export function withPattern(design, pattern) {
  const d = { ...design, pattern, stripes: pattern === 'tabby' };
  if (pattern === 'calico' && d.white === 'none') d.white = 'chestSocks';
  if ((pattern === 'calico' || pattern === 'tortie') && !d.patches) d.patches = COATS[coatName(d.coat)].patches;
  return d;
}

// The white the pixel renderer always draws for a pattern, whatever the
// design says (see styleFor in looks/pixel.mjs); null when the choice counts.
const FORCED_WHITE = { tuxedo: 'chestSocks', tortie: 'none', pointed: 'none' };
export const forcedWhite = pattern => FORCED_WHITE[pattern] ?? null;

/* ---------- the cat page ---------- */

const PATTERN_WORDS = {
  solid: c => `solid ${c}`, tabby: c => `${c} tabby`,
  calico: () => 'calico', tortie: () => 'tortie', tuxedo: () => 'tuxedo', pointed: () => 'pointed',
};

// "brown tabby · purple collar · likes high perches". `collar` is the one
// she wears (the settings override, if any, else her design's).
export function catSummary(cat, collar) {
  const p = cat.pixel;
  const parts = [(PATTERN_WORDS[p.pattern] || PATTERN_WORDS.solid)(coatName(p.coat))];
  parts.push(collar ? `${collarName(collar)} collar` : 'no collar');
  if (cat.traits?.personality && cat.traits.personality !== 'balanced') parts.push(cat.traits.personality);
  if (cat.traits?.likesHeights) parts.push('likes high perches');
  if (cat.traits?.inspectsEdges) parts.push('inspects edges');
  return parts.join(' · ');
}

// The note under a user cat's pixel version: when the desktop uses it, for
// the look that is on now (the Pixel and 3D looks always use it; the Photo
// look does once the cat has photos).
export function pixelNote(hasPhotos, look) {
  if (!hasPhotos) return 'Used in the Pixel and 3D looks, and in the Photo look until the cat has photos.';
  const used = 'Used in the Pixel and 3D looks.';
  if (look === 'photo') return `${used} The Photo look is on now, so the desktop shows the photos.`;
  return `${used} The ${look === '3d' ? '3D' : 'Pixel'} look is on now.`;
}

// The brain states the photo look draws, in the order the cat page shows them.
export const PHOTO_STATES = ['sit', 'sleep', 'loaf', 'walk', 'stretch', 'bat', 'pet', 'fall', 'climb', 'held', 'bellyroll'];
const STATE_WORDS = { bat: 'bat toy', pet: 'petted', bellyroll: 'roll' };

// One tile per photo state: the file the photo look shows for it, whether
// that pose is a filmed loop, how many photos it rotates through, and, for a
// state the cat has no photo of, what it borrows (her sit photo, or else her first pose).
export function poseTiles(photos) {
  const has = s => [].concat(photos.states?.[s] ?? []).some(n => !!photos.poses[n]);
  return PHOTO_STATES.map(state => {
    const pose = resolvePose(photos, state);
    return {
      state,
      label: STATE_WORDS[state] || state,
      file: pose.file,
      loop: !!pose.frames?.length,
      count: poseList(photos, state).length,
      borrows: has(state) ? null : state !== 'sit' && has('sit') ? 'sit' : pose.name,
    };
  });
}

/* ---------- Add page: after RELOAD CATS ---------- */

const poseCount = c => (c?.photos ? Object.keys(c.photos.poses).length : 0);

// What a reload brought. `target` is the id the AI assistant was asked to
// fill and `name` the cat's name, when known. A cat whose poses are the same
// but whose files were rewritten (a redone pose: a new revision) is updated.
// Returns { kind: 'new'|'photos'|'updated'|'problem'|'none', id?, text }.
export function reloadNews({ before, after, problems = [], target, name }) {
  const had = new Map(before.map(c => [c.id, c]));
  const cat = target && after.find(c => c.id === target);
  const trouble = target && problems.find(p => p.id === target);
  const why = trouble?.errors?.[0] || 'unknown problem';
  if (cat) {
    const skipped = trouble ? ` Some poses were skipped: ${why}.` : '';
    if (!had.has(target)) return { kind: 'new', id: target, text: `${cat.name} is here.${skipped}` };
    const prev = had.get(target);
    if (JSON.stringify(cat.photos) !== JSON.stringify(prev.photos)) {
      return { kind: 'photos', id: target, text: `${cat.name} has ${poseCount(cat)} photo poses now.${skipped}` };
    }
    if (cat.rev !== prev.rev) return { kind: 'updated', id: target, text: `${cat.name} is updated.${skipped}` };
  } else if (trouble) {
    return { kind: 'problem', id: target, text: `${had.get(target)?.name || name || target}'s folder didn't load: ${why}.` };
  }
  const added = after.filter(c => !had.has(c.id));
  if (added.length) return { kind: 'new', id: added[0].id, text: `New: ${added.map(c => c.name).join(', ')}.` };
  return { kind: 'none', text: "Nothing new yet. When the assistant says it's done, press RELOAD CATS again." };
}

// A rejected invoke's message without Electron's wrapper.
export function errorText(err) {
  return String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': /, '').replace(/^Error: /, '');
}
