import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeToDesign, COATS, EYES, COLLARS } from '../src/renderer/logic/describe.mjs';
import { DEFAULT_PIXEL, normalizeCat } from '../src/renderer/logic/catdef.mjs';

const has = (got, want) => { for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, k); };

test('orange tabby, white chest, green eyes, fluffy', () => {
  const d = describeToDesign('orange tabby, white chest, green eyes, fluffy');
  has(d, { pattern: 'tabby', stripes: true, coat: COATS.orange.coat, stripe: COATS.orange.stripe, light: COATS.orange.light, white: 'chest', eyes: EYES.green, fur: 'fluffy' });
});

test('black and white tuxedo with yellow eyes, red collar', () => {
  const d = describeToDesign('black and white tuxedo with yellow eyes, red collar');
  has(d, { pattern: 'tuxedo', stripes: false, coat: COATS.black.coat, white: 'chestSocks', eyes: EYES.yellow, collar: COLLARS.red });
});

test('siamese is pointed, with a dark-point default when no colour is given', () => {
  const d = describeToDesign('siamese');
  has(d, { pattern: 'pointed', stripes: false });
  assert.notEqual(d.coat, DEFAULT_PIXEL.coat);
  assert.notEqual(d.light, d.coat);
  for (const w of ['pointed', 'colorpoint', 'colourpoint']) assert.equal(describeToDesign(w).pattern, 'pointed');
});

test('grey short-haired cat with white paws, no collar', () => {
  const d = describeToDesign('grey short-haired cat with white paws, no collar');
  has(d, { pattern: 'solid', stripes: false, coat: COATS.grey.coat, white: 'socks', fur: 'short', collar: null });
});

test('tortoiseshell and calico', () => {
  const t = describeToDesign('tortoiseshell');
  has(t, { pattern: 'tortie', stripes: false });
  assert.ok(t.patches);
  assert.equal(describeToDesign('tortie').pattern, 'tortie');
  const c = describeToDesign('calico');
  has(c, { pattern: 'calico', stripes: false, white: 'chestSocks' });
  assert.ok(c.patches);
  assert.equal(describeToDesign('calico tabby').stripes, true);
  assert.equal(describeToDesign('calico with white chest').white, 'chest');
});

test('gibberish and empty text leave base unchanged, base is not mutated', () => {
  assert.deepEqual(describeToDesign('xyzzy plugh'), DEFAULT_PIXEL);
  assert.deepEqual(describeToDesign(''), DEFAULT_PIXEL);
  assert.deepEqual(describeToDesign(undefined), DEFAULT_PIXEL);
  const base = { ...DEFAULT_PIXEL, eyes: '#112233' };
  const before = structuredClone(base);
  const d = describeToDesign('black cat', base);
  assert.deepEqual(base, before);
  assert.notEqual(d, base);
  assert.equal(d.eyes, '#112233');
  assert.notEqual(describeToDesign('', base), base);
});

test('colour vocabulary maps to the table', () => {
  for (const [word, key] of [['orange', 'orange'], ['ginger', 'orange'], ['red', 'orange'], ['brown', 'brown'], ['grey', 'grey'],
    ['gray', 'grey'], ['blue', 'grey'], ['black', 'black'], ['white', 'white'], ['cream', 'cream'], ['silver', 'silver']]) {
    const d = describeToDesign(`${word} cat`);
    has(d, { coat: COATS[key].coat, stripe: COATS[key].stripe, light: COATS[key].light, pattern: 'solid', stripes: false });
  }
});

test('phrases bind before the coat colour', () => {
  assert.equal(describeToDesign('red collar').coat, DEFAULT_PIXEL.coat);
  assert.equal(describeToDesign('white chest').coat, DEFAULT_PIXEL.coat);
  assert.equal(describeToDesign('blue eyes').coat, DEFAULT_PIXEL.coat);
  has(describeToDesign('blue eyes, blue collar'), { eyes: EYES.blue, collar: COLLARS.blue });
  has(describeToDesign('white cat with black collar'), { coat: COATS.white.coat, collar: COLLARS.black });
  assert.equal(describeToDesign('black and white cat').coat, COATS.black.coat);
  assert.equal(describeToDesign('white and orange cat').coat, COATS.orange.coat);
});

test('collar and eye phrases never leak into the coat, even with an unknown colour', () => {
  const d = describeToDesign('a silver collar on my black cat');
  has(d, { coat: COATS.black.coat, collar: DEFAULT_PIXEL.collar });
  assert.deepEqual(describeToDesign('orange eyes'), DEFAULT_PIXEL);
  assert.equal(describeToDesign('grey cat with brown collar').coat, COATS.grey.coat);
});

test('eyes, white, fur and collar words', () => {
  for (const w of ['yellow', 'gold', 'amber', 'copper', 'green', 'blue']) assert.equal(describeToDesign(`${w} eyes`).eyes, EYES[w], w);
  assert.equal(describeToDesign('white bib').white, 'chest');
  for (const w of ['socks', 'mittens', 'white paws']) assert.equal(describeToDesign(w).white, 'socks', w);
  assert.equal(describeToDesign('white chest and paws').white, 'chestSocks');
  assert.equal(describeToDesign('white chest and white socks').white, 'chestSocks');
  for (const w of ['fluffy', 'long-haired', 'Long Haired', 'longhair']) assert.equal(describeToDesign(w).fur, 'fluffy', w);
  for (const w of ['short-haired', 'short haired', 'shorthair']) assert.equal(describeToDesign(w).fur, 'short', w);
  assert.equal(describeToDesign('purple collar').collar, COLLARS.purple);
  assert.equal(describeToDesign('NO COLLAR!').collar, null);
});

test('pattern words and the stripes rule', () => {
  for (const w of ['tabby', 'striped', 'mackerel']) has(describeToDesign(`brown ${w}`), { pattern: 'tabby', stripes: true });
  has(describeToDesign('solid'), { pattern: 'solid', stripes: false });
  has(describeToDesign('tuxedo'), { pattern: 'tuxedo', stripes: false, coat: COATS.black.coat });
  has(describeToDesign('grey siamese'), { pattern: 'pointed', coat: COATS.grey.coat });
  // a pattern word with no colour keeps the base coat
  assert.equal(describeToDesign('mackerel', { ...DEFAULT_PIXEL, coat: '#123456' }).coat, '#123456');
  // no pattern word, no colour: stripes untouched
  assert.equal(describeToDesign('fluffy').stripes, DEFAULT_PIXEL.stripes);
});

test('results survive normalizeCat unchanged', () => {
  for (const text of ['orange tabby, white chest, green eyes, fluffy', 'black and white tuxedo with yellow eyes, red collar', 'siamese',
    'grey short-haired cat with white paws, no collar', 'tortoiseshell', 'calico', 'cream mackerel with copper eyes and a pink collar', 'nonsense']) {
    const d = describeToDesign(text);
    assert.deepEqual(normalizeCat({ name: 'x', pixel: d }).cat.pixel, d, text);
  }
});

test('bicolour: "<colour> and white" is that coat with a white chest and socks', () => {
  has(describeToDesign('ginger and white cat'), { coat: COATS.orange.coat, pattern: 'solid', white: 'chestSocks' });
  has(describeToDesign('black and white'), { coat: COATS.black.coat, white: 'chestSocks' });
  has(describeToDesign('grey tabby and white'), { coat: COATS.grey.coat, pattern: 'tabby', stripes: true, white: 'chestSocks' });
  // another white word decides the white
  assert.equal(describeToDesign('ginger and white with white paws').white, 'socks');
  assert.equal(describeToDesign('black and white, white bib').white, 'chest');
  // a plain colour keeps the base white
  assert.equal(describeToDesign('ginger cat').white, DEFAULT_PIXEL.white);
});

test('"pointed" is a pattern only when it is not a body part', () => {
  for (const w of ['pointed ears', 'a cat with pointed ear', 'pointed nose', 'pointed face', 'long pointed tail']) {
    assert.equal(describeToDesign(`grey ${w}`).pattern, 'solid', w);
  }
  for (const w of ['pointed', 'siamese', 'colorpoint', 'colourpoint', 'seal point', 'blue point', 'lilac point', 'chocolate point', 'pointed cat with pointed ears']) {
    assert.equal(describeToDesign(w).pattern, 'pointed', w);
  }
  assert.equal(describeToDesign('pointed ears').pattern, DEFAULT_PIXEL.pattern);
});

test('more white words: feet, toes, boots are socks; belly, tummy, face, muzzle, blaze are chest', () => {
  for (const w of ['feet', 'toes', 'boots']) assert.equal(describeToDesign(`white ${w}`).white, 'socks', w);
  for (const w of ['belly', 'tummy', 'face', 'muzzle', 'blaze']) assert.equal(describeToDesign(`white ${w}`).white, 'chest', w);
  assert.equal(describeToDesign('white belly and paws').white, 'chestSocks');
  assert.equal(describeToDesign('white tummy, white socks').white, 'chestSocks');
  assert.equal(describeToDesign('white face and white boots').white, 'chestSocks');
  assert.equal(describeToDesign('white face').coat, DEFAULT_PIXEL.coat);
});

test('calico with no colour is a dark coat with orange patches and white', () => {
  const d = describeToDesign('calico');
  assert.notEqual(d.coat, DEFAULT_PIXEL.coat);
  has(d, { pattern: 'calico', white: 'chestSocks', patches: '#d98c3b' });
  assert.equal(d.light, '#f6f1e7');
  assert.equal(describeToDesign('calico cat with green eyes').coat, d.coat);
  // a named colour still decides the coat
  assert.equal(describeToDesign('grey calico').coat, COATS.grey.coat);
});

test('filler words before "collar" and "eyes" are not swallowed', () => {
  const t = describeToDesign('a black cat with a collar and big eyes');
  has(t, { coat: COATS.black.coat, collar: DEFAULT_PIXEL.collar, eyes: DEFAULT_PIXEL.eyes });
  // the filler stays in the text, so a following colour word is not eaten either
  has(describeToDesign('white with eyes'), { coat: COATS.white.coat, eyes: DEFAULT_PIXEL.eyes });
  assert.equal(describeToDesign('her green eyes').eyes, EYES.green);
  assert.equal(describeToDesign('the red collar').collar, COLLARS.red);
});
