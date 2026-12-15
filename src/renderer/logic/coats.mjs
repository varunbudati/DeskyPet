// Coat presets and "Surprise me" for the pixel designer: whole, believable
// coats in one click. Pure (imports only catdef and describe) so the renderer
// and node tests both load it. A preset sets pattern, colours, white and eyes;
// it never touches the collar, tag, nose, ear or fur length, so the user's
// choices stay (a Siamese can be fluffy).

import { DEFAULT_PIXEL } from './catdef.mjs';
import { COATS, EYES } from './describe.mjs';

const row = k => { const { coat, stripe, light, patches } = COATS[k]; return { coat, stripe, light, patches }; };
const NO_PATCHES = { patches: null };

// Order is the order of the swatches.
export const COAT_PRESETS = [
  { id: 'orange-tabby', name: 'Orange tabby', design: { pattern: 'tabby', stripes: true, ...row('orange'), patches: null, white: 'none', eyes: EYES.gold } },
  { id: 'brown-tabby', name: 'Brown tabby', design: { pattern: 'tabby', stripes: true, ...row('brown'), patches: null, white: 'none', eyes: EYES.green } },
  { id: 'grey-tabby', name: 'Grey tabby', design: { pattern: 'tabby', stripes: true, ...row('grey'), patches: null, white: 'none', eyes: EYES.yellow } },
  { id: 'black', name: 'Black', design: { pattern: 'solid', stripes: false, ...row('black'), patches: null, white: 'none', eyes: EYES.gold } },
  { id: 'white', name: 'White', design: { pattern: 'solid', stripes: false, ...row('white'), patches: null, white: 'none', eyes: EYES.blue } },
  { id: 'tuxedo', name: 'Tuxedo', design: { pattern: 'tuxedo', stripes: false, ...row('black'), light: '#f3efe6', patches: null, white: 'chestSocks', eyes: EYES.green } },
  { id: 'calico', name: 'Calico', design: { pattern: 'calico', stripes: false, coat: '#2b2b30', stripe: '#121214', light: '#f6f1e7', patches: '#d98c3b', white: 'chestSocks', eyes: EYES.amber } },
  { id: 'tortie', name: 'Tortie', design: { pattern: 'tortie', stripes: false, coat: '#2b2b30', stripe: '#121214', light: '#c99a6a', patches: '#d98c3b', white: 'none', eyes: EYES.copper } },
  { id: 'siamese', name: 'Siamese', design: { pattern: 'pointed', stripes: false, coat: '#4a3a30', stripe: '#2a1f1a', light: '#f1e6d0', ...NO_PATCHES, white: 'none', eyes: EYES.blue } },
  { id: 'blue', name: 'Grey (blue)', design: { pattern: 'solid', stripes: false, ...row('grey'), patches: null, white: 'none', eyes: EYES.green } },
  { id: 'cream', name: 'Cream', design: { pattern: 'solid', stripes: false, ...row('cream'), patches: null, white: 'none', eyes: EYES.amber } },
];

// What a preset does to a design: its coat fields over the current design.
export function applyPreset(design, preset) {
  return { ...design, ...preset.design };
}

// A preset on its own, for a thumbnail: over the app's default cat.
export const presetDesign = preset => applyPreset(DEFAULT_PIXEL, preset);

/* ---------- Surprise me ---------- */

// A seeded generator for tests (mulberry32).
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng, list) => list[Math.floor(rng() * list.length) % list.length];
// [value, weight] pairs.
const weighted = (rng, pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [v, w] of pairs) { if ((r -= w) < 0) return v; }
  return pairs[pairs.length - 1][0];
};

// Eyes that real cats of each coat have.
const EYES_FOR = {
  orange: ['gold', 'amber', 'copper', 'green'],
  brown: ['green', 'gold', 'amber', 'yellow'],
  grey: ['yellow', 'green', 'gold', 'amber'],
  black: ['gold', 'amber', 'yellow', 'green', 'copper'],
  white: ['blue', 'blue', 'green', 'gold', 'amber'],
  cream: ['amber', 'gold', 'blue', 'green'],
  silver: ['green', 'yellow', 'gold'],
};
const POINTS = [
  { coat: '#4a3a30', stripe: '#2a1f1a', light: '#f1e6d0' },   // seal
  { coat: '#6a7280', stripe: '#3c424c', light: '#eceef0' },   // blue
  { coat: '#7a5640', stripe: '#4a3022', light: '#f6ecda' },   // chocolate
];

// A random but believable cat: a real coat, eyes that go with it, white only
// where that coat has it, patches only on calico and tortie. Pass a seeded
// rng for repeatable results. Collar, fur length, tag, nose and ear colours
// stay as given in `base`.
export function surpriseDesign(rng = Math.random, base = DEFAULT_PIXEL) {
  const pattern = weighted(rng, [['tabby', 34], ['solid', 22], ['tuxedo', 10], ['calico', 9], ['tortie', 9], ['pointed', 8], ['bicolour', 8]]);
  const d = { ...base, patches: null, stripes: false };
  let coatKey;
  if (pattern === 'tabby') {
    coatKey = weighted(rng, [['orange', 28], ['brown', 28], ['grey', 24], ['cream', 8], ['silver', 8], ['black', 4]]);
    Object.assign(d, row(coatKey), { pattern: 'tabby', stripes: true, patches: null });
    d.white = weighted(rng, [['none', 60], ['chest', 15], ['socks', 10], ['chestSocks', 15]]);
  } else if (pattern === 'solid' || pattern === 'bicolour') {
    coatKey = weighted(rng, [['black', 28], ['grey', 22], ['white', 16], ['orange', 16], ['cream', 10], ['brown', 8]]);
    Object.assign(d, row(coatKey), { pattern: 'solid', patches: null });
    // A bicolour is a solid cat with white on it; a plain solid has little or none.
    d.white = pattern === 'bicolour' && coatKey !== 'white'
      ? pick(rng, ['chest', 'socks', 'chestSocks', 'chestSocks'])
      : (coatKey === 'white' ? 'none' : weighted(rng, [['none', 85], ['chest', 15]]));
  } else if (pattern === 'tuxedo') {
    coatKey = weighted(rng, [['black', 85], ['grey', 15]]);
    Object.assign(d, row(coatKey), { pattern: 'tuxedo', light: '#f3efe6', patches: null, white: 'chestSocks' });
  } else if (pattern === 'calico') {
    // A calico is white with two patch colours: dark and orange, or the paler dilute pair.
    const dilute = rng() < 0.25;
    coatKey = dilute ? 'grey' : 'black';
    Object.assign(d, dilute
      ? { coat: '#8d929b', stripe: '#4a4e57', light: '#f6f1e7', patches: '#e0b983' }
      : { coat: '#2b2b30', stripe: '#121214', light: '#f6f1e7', patches: '#d98c3b' },
    { pattern: 'calico', white: 'chestSocks' });
  } else if (pattern === 'tortie') {
    const brown = rng() < 0.3;
    coatKey = brown ? 'brown' : 'black';
    Object.assign(d, brown
      ? { coat: '#6b4a34', stripe: '#3a2a1c', light: '#c99a6a', patches: '#d98c3b' }
      : { coat: '#2b2b30', stripe: '#121214', light: '#c99a6a', patches: '#d98c3b' },
    { pattern: 'tortie', white: 'none' });
  } else {
    coatKey = 'point';
    Object.assign(d, pick(rng, POINTS), { pattern: 'pointed', patches: null, white: 'none' });
  }
  d.eyes = coatKey === 'point' ? EYES.blue : EYES[pick(rng, EYES_FOR[coatKey])];
  return d;
}
