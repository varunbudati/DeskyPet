import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COAT_PRESETS, applyPreset, presetDesign, surpriseDesign, seededRng } from '../src/renderer/logic/coats.mjs';
import { coatOf } from '../src/renderer/looks/coat.mjs';
import { DEFAULT_PIXEL, normalizeCat, PATTERNS } from '../src/renderer/logic/catdef.mjs';

const norm = pixel => normalizeCat({ name: 'T', pixel }, { id: 't', source: 'user' }).cat.pixel;
const lum = c => { const n = parseInt(c.slice(1), 16); return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255); };

test('there are eleven presets with unique ids and names', () => {
  assert.equal(COAT_PRESETS.length, 11);
  assert.equal(new Set(COAT_PRESETS.map(p => p.id)).size, 11);
  assert.equal(new Set(COAT_PRESETS.map(p => p.name)).size, 11);
});

test('coats: every preset normalises to itself', () => {
  for (const p of COAT_PRESETS) {
    const d = presetDesign(p);
    assert.deepEqual(norm(d), d, p.id);
    assert.ok(PATTERNS.includes(d.pattern), p.id);
  }
});

test('coats: applying any preset keeps fur, collar, tag', () => {
  const mine = { ...DEFAULT_PIXEL, collar: '#cc2a30', fur: 'fluffy', tag: '#00ff00' };
  for (const p of COAT_PRESETS) {
    const d = applyPreset(mine, p);
    assert.equal(d.collar, '#cc2a30', p.id);
    assert.equal(d.fur, 'fluffy', p.id);
    assert.equal(d.tag, '#00ff00', p.id);
    assert.equal(d.pattern, p.design.pattern, p.id);
  }
});

test('coats: Siamese and Surprise never change fur', () => {
  for (const fur of ['short', 'fluffy']) {
    const base = { ...DEFAULT_PIXEL, fur, collar: '#cc2a30' };
    assert.equal(applyPreset(base, COAT_PRESETS.find(p => p.id === 'siamese')).fur, fur);
    const rng = seededRng(11);
    for (let i = 0; i < 200; i++) {
      const d = surpriseDesign(rng, base);
      assert.equal(d.fur, fur, 'cat ' + i + ' (' + d.pattern + ')');
      assert.equal(d.collar, '#cc2a30', 'cat ' + i + ' collar');
    }
  }
  for (const p of COAT_PRESETS) assert.ok(!('fur' in p.design) && !('collar' in p.design), p.id);
});

test('presets are sensible', () => {
  const by = Object.fromEntries(COAT_PRESETS.map(p => [p.id, presetDesign(p)]));
  for (const id of ['calico', 'tortie']) assert.ok(by[id].patches, id);
  assert.equal(by.tuxedo.white, 'chestSocks');
  assert.equal(by.siamese.pattern, 'pointed');
  assert.ok(lum(by.siamese.light) > lum(by.siamese.coat) + 80);
  assert.equal(by.siamese.eyes, '#4f8fd6');
  for (const id of ['orange-tabby', 'brown-tabby', 'grey-tabby']) assert.equal(by[id].stripes, true);
  assert.equal(by.black.stripes, false);
});

test('coats: 500 seeded Surprise cats valid, plausible (patches only calico/tortie, siamese blue, pointed light body)', () => {
  const rng = seededRng(2026);
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const d = surpriseDesign(rng);
    assert.deepEqual(norm(d), d, `cat ${i} survives normalising`);
    seen.add(d.pattern);
    if (d.pattern === 'calico' || d.pattern === 'tortie') assert.ok(d.patches, `${d.pattern} has patches`);
    else assert.equal(d.patches, null, `${d.pattern} has no patches`);
    if (d.pattern === 'calico') assert.equal(d.white, 'chestSocks');
    if (d.pattern === 'tuxedo') assert.equal(d.white, 'chestSocks');
    if (d.pattern === 'pointed') {
      assert.ok(lum(d.light) > lum(d.coat) + 80, 'pointed has a light body');
      assert.equal(d.eyes, '#4f8fd6', 'pointed has blue eyes');
    }
    assert.equal(d.stripes, d.pattern === 'tabby', 'only tabbies are striped');
    if (d.coat === '#f1eee8') assert.equal(d.white, 'none', 'white cat has no extra white');
    assert.equal(d.collar, DEFAULT_PIXEL.collar, 'collar stays as given');
    assert.equal(d.fur, DEFAULT_PIXEL.fur, 'fur stays as given');
  }
  for (const p of PATTERNS) assert.ok(seen.has(p), `${p} turns up`);
});

test('coats: Surprise is repeatable for a seed', () => {
  assert.deepEqual(surpriseDesign(seededRng(7)), surpriseDesign(seededRng(7)));
  const set = new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(surpriseDesign(seededRng(i)))));
  assert.ok(set.size > 20);
});

test('coats: every preset and Surprise cat gives a sensible 3D coat', () => {
  const ok = (d, what) => {
    const c = coatOf(d);
    assert.equal(c.pattern, d.pattern, what);
    assert.equal(c.points, d.pattern === 'pointed', what);
    assert.equal(!!c.patches, d.pattern === 'calico' || d.pattern === 'tortie', what);
    assert.equal(c.stripes, d.pattern === 'tabby', what);
    for (const k of ['coat', 'stripe', 'light']) assert.ok(c[k].every(v => v >= 0 && v <= 1), what + ' ' + k);
  };
  for (const p of COAT_PRESETS) ok(presetDesign(p), p.id);
  const rng = seededRng(5);
  for (let i = 0; i < 200; i++) ok(surpriseDesign(rng), 'surprise ' + i);
});
