// "Describe your cat": turns a sentence like "orange tabby, white chest, green
// eyes" into a pixel design, offline. Pure (imports only catdef) so the renderer
// loads it. It only changes the fields the text mentions; unknown words are ignored.

import { DEFAULT_PIXEL } from './catdef.mjs';

// One row per coat colour; stripe, light and patches derive from the coat here.
// light is the muzzle/belly (and the body of a pointed cat); patches is the
// second patch colour for calico and tortie (orange, or dark on an orange cat).
export const COATS = {
  orange: { coat: '#d98a3d', stripe: '#8f4a1b', light: '#f4d9a8', patches: '#3a2a1c' },
  brown:  { coat: '#8a6a45', stripe: '#3a2a1c', light: '#dccaa6', patches: '#d98c3b' },
  grey:   { coat: '#8d929b', stripe: '#4a4e57', light: '#d4d7dc', patches: '#d98c3b' },
  black:  { coat: '#2b2b30', stripe: '#121214', light: '#6a6a72', patches: '#d98c3b' },
  white:  { coat: '#f1eee8', stripe: '#c9c4ba', light: '#ffffff', patches: '#d98c3b' },
  cream:  { coat: '#ead7ac', stripe: '#b89a64', light: '#f8eed6', patches: '#d98c3b' },
  silver: { coat: '#b8bcc4', stripe: '#6c7079', light: '#e6e8ec', patches: '#d98c3b' },
};

// Siamese with no colour named: cream body, seal-brown points.
const SEAL_POINTS = { coat: '#4a3a30', stripe: '#2a1f1a', light: '#f1e6d0' };

// Calico with no colour named: a dark coat with orange patches and a white chest and socks.
const CALICO_PRESET = { coat: '#2b2b30', stripe: '#121214', light: '#f6f1e7', patches: '#d98c3b' };

const COAT_WORDS = {
  orange: 'orange', ginger: 'orange', red: 'orange', brown: 'brown', grey: 'grey', gray: 'grey',
  blue: 'grey', black: 'black', white: 'white', cream: 'cream', silver: 'silver',
};

export const EYES = {
  green: '#6fb04f', yellow: '#d6cc4b', gold: '#d8a63a', amber: '#cf8f2e', copper: '#b8652e', blue: '#4f8fd6',
};

export const COLLARS = {
  red: '#cc2a30', blue: '#2f7de1', green: '#3f9e4d', purple: '#7c3fa9', pink: '#e56fa6', yellow: '#ecc94a',
  orange: '#e8873a', black: '#26262b', white: '#f0f0f0', teal: '#2ba3a3',
};

// Checked in order: when several are named ("calico tabby"), the first wins.
const PATTERN_WORDS = [
  ['calico', /\bcalico\b/],
  ['tortie', /\b(?:tortoiseshell|tortie|torbie)\b/],
  ['tuxedo', /\btuxedo\b/],
  // "pointed ears" describe a body part, not the coat pattern.
  ['pointed', /\b(?:siamese|colou?rpoint|(?:seal|blue|lilac|chocolate) point|pointed(?! (?:ears?|nose|face|tail)\b))\b/],
  ['tabby', /\b(?:tabby|striped|mackerel)\b/],
  ['solid', /\bsolid\b/],
];
const STRIPE_WORD = /\b(?:tabby|striped|mackerel)\b/;
const NO_STRIPES = new Set(['solid', 'tortie', 'tuxedo', 'pointed', 'calico']);

const NO_COLLAR = /\b(?:no collar|collarless|without a collar)\b/g;
const COLLAR = /\b([a-z]+) collar\b/g;
const EYE = /\b([a-z]+) eye(?:s|d)\b/g;
const WHITE_PART = '(chest|bib|belly|tummy|face|muzzle|blaze|paws?|feet|toes|boots|socks|mittens)';
const WHITE_PHRASE = new RegExp(`\\bwhite ${WHITE_PART}(?: and (?:white )?${WHITE_PART})?`, 'g');
const BARE_WHITE_PART = /\b(socks|mittens|bib)\b/g;
const FLUFFY = /\b(?:fluffy|fuzzy|long ?hair(?:ed)?)\b/g;
const SHORT = /\bshort ?hair(?:ed)?\b/g;

const isChest = w => /^(?:chest|bib|belly|tummy|face|muzzle|blaze)$/.test(w);
// Words that can sit before "collar" or "eyes" without being its colour ("a collar", "my eyes").
const FILLER = new Set(['a', 'an', 'the', 'my', 'her', 'his', 'their', 'with', 'and', 'big', 'little']);
// "ginger and white", "black tabby and white": a bicolour cat.
const BICOLOUR = new RegExp(`\\b(?:${Object.keys(COAT_WORDS).filter(w => w !== 'white').join('|')})(?: (?:tabby|striped|mackerel))? and white\\b`);

// Removes every match of re from the text; fn gets the groups and may return false to keep the match.
function take(text, re, fn) {
  return text.replace(re, (m, ...groups) => (fn(...groups) === false ? m : ' '));
}

export function describeToDesign(text, base = DEFAULT_PIXEL) {
  const d = { ...base };
  let t = ` ${String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;

  // Phrases first, so "red collar" never makes the coat red.
  t = take(t, NO_COLLAR, () => { d.collar = null; });
  // The whole phrase is consumed even when the colour is unknown, so it can't leak into the coat.
  t = take(t, COLLAR, w => { if (FILLER.has(w)) return false; if (Object.hasOwn(COLLARS, w)) d.collar = COLLARS[w]; });
  t = take(t, EYE, w => { if (FILLER.has(w)) return false; if (Object.hasOwn(EYES, w)) d.eyes = EYES[w]; });
  let chest = false, socks = false;
  const markWhite = w => { if (w) { if (isChest(w)) chest = true; else socks = true; } };
  t = take(t, WHITE_PHRASE, (a, b) => { markWhite(a); markWhite(b); });
  t = take(t, BARE_WHITE_PART, markWhite);
  const bicolour = BICOLOUR.test(t);
  if (chest || socks) d.white = chest && socks ? 'chestSocks' : chest ? 'chest' : 'socks';
  t = take(t, FLUFFY, () => { d.fur = 'fluffy'; });
  t = take(t, SHORT, () => { d.fur = 'short'; });

  const pattern = PATTERN_WORDS.find(([, re]) => re.test(t))?.[0] ?? null;
  const stripeWord = STRIPE_WORD.test(t);

  // "black and white" means a black coat: white only wins when it is the only colour named.
  const named = [...new Set(t.split(' ').map(w => COAT_WORDS[w]).filter(Boolean))];
  const colour = named.find(c => c !== 'white') ?? named[0] ?? null;

  let row = colour ? COATS[colour] : null;
  if (!row && pattern === 'tuxedo') row = COATS.black;
  if (!row && pattern === 'pointed') row = SEAL_POINTS;
  if (!row && pattern === 'calico') row = CALICO_PRESET;
  if (row) { d.coat = row.coat; d.stripe = row.stripe; d.light = row.light; }
  if (pattern === 'calico' || pattern === 'tortie') d.patches = (colour ? COATS[colour] : pattern === 'calico' ? CALICO_PRESET : COATS.brown).patches;
  if (pattern === 'tuxedo') d.white = 'chestSocks';
  if (pattern === 'calico' && !chest && !socks) d.white = 'chestSocks';
  if (bicolour && !chest && !socks && pattern !== 'tortie' && pattern !== 'pointed') d.white = 'chestSocks';

  d.pattern = pattern ?? (colour ? 'solid' : base.pattern);
  if (stripeWord) d.stripes = true;
  else if (NO_STRIPES.has(d.pattern) && (pattern || colour)) d.stripes = false;
  return d;
}
