import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coatOf, hexToRgb } from '../src/renderer/looks/coat.mjs';
import { DEFAULT_PIXEL, PATTERNS, WHITES } from '../src/renderer/logic/catdef.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(`../assets/cats/${n}/cat.json`, import.meta.url), 'utf8'));
const molly = load('molly'), ciggy = load('ciggy');

test('coatOf: Molly and Ciggy designs', () => {
  const m = coatOf(molly.pixel), c = coatOf(ciggy.pixel);
  assert.equal(m.pattern, 'tabby'); assert.equal(m.whiteChest, false); assert.equal(m.whiteSocks, false);
  assert.equal(m.fluffy, true); assert.equal(m.faceLight, true);
  assert.deepEqual(m.collar, hexToRgb('#7c3fa9'));
  assert.deepEqual(m.coat, hexToRgb('#9c7c50'));
  assert.equal(c.pattern, 'calico'); assert.equal(c.whiteChest, true); assert.equal(c.whiteSocks, true);
  assert.deepEqual(c.collar, hexToRgb('#cc2a30'));
  assert.deepEqual(c.patches, hexToRgb('#d98c3b'));
  assert.equal(m.patches, null);
});

test('coatOf: rgb values are sRGB floats in 0-1', () => {
  assert.deepEqual(hexToRgb('#ff0000'), [1, 0, 0]);
  assert.deepEqual(hexToRgb('#000000'), [0, 0, 0]);
  for (const v of coatOf(ciggy.pixel).coat) assert.ok(v >= 0 && v <= 1);
});

test('coatOf: every pattern and white value gives the effective coat', () => {
  for (const pattern of PATTERNS) for (const white of WHITES) {
    const k = coatOf({ ...DEFAULT_PIXEL, pattern, white, patches: '#d98c3b' });
    for (const f of ['coat', 'stripe', 'light', 'eyes', 'nose', 'earIn']) assert.equal(k[f].length, 3);
    const eff = pattern === 'tuxedo' ? 'chestSocks' : pattern === 'tortie' || pattern === 'pointed' ? 'none' : white;
    assert.equal(k.whiteChest, eff === 'chest' || eff === 'chestSocks', pattern + white);
    assert.equal(k.whiteSocks, eff === 'socks' || eff === 'chestSocks', pattern + white);
    assert.equal(k.faceLight, pattern !== 'pointed');
    assert.equal(k.mottled, pattern === 'tortie');
    assert.equal(k.points, pattern === 'pointed');
    assert.equal(k.patches !== null, pattern === 'calico' || pattern === 'tortie');
    assert.equal(typeof k.key, 'string');
  }
});

test('coatOf: tuxedo, tortie and pointed spelled out', () => {
  const tux = coatOf({ ...DEFAULT_PIXEL, pattern: 'tuxedo', white: 'none' });
  assert.equal(tux.whiteChest, true); assert.equal(tux.whiteSocks, true);
  assert.deepEqual(tux.muzzle, hexToRgb('#f6f1e7'));
  const tort = coatOf({ ...DEFAULT_PIXEL, pattern: 'tortie', white: 'chestSocks', patches: '#d98c3b' });
  assert.equal(tort.whiteChest, false); assert.equal(tort.whiteSocks, false);
  assert.equal(tort.mottled, true); assert.deepEqual(tort.patches, hexToRgb('#d98c3b'));
  assert.deepEqual(tort.muzzle, hexToRgb(DEFAULT_PIXEL.light));
  const pt = coatOf({ ...DEFAULT_PIXEL, pattern: 'pointed', white: 'chestSocks' });
  assert.equal(pt.whiteChest, false); assert.equal(pt.whiteSocks, false);
  assert.equal(pt.points, true); assert.equal(pt.muzzle, null); assert.equal(pt.faceLight, false);
  assert.equal(coatOf({ ...DEFAULT_PIXEL, pattern: 'tabby', patches: '#d98c3b' }).patches, null);
});

test('coatOf: collar override wins; empty falls back to the design; key changes', () => {
  const d = molly.pixel;
  const base = coatOf(d), over = coatOf(d, '#00ff00'), none = coatOf(d, null), empty = coatOf(d, '');
  assert.deepEqual(over.collar, [0, 1, 0]);
  assert.deepEqual(none.collar, base.collar);
  assert.deepEqual(empty.collar, base.collar);
  assert.notEqual(over.key, base.key);
  assert.equal(none.key, base.key);
  const bare = coatOf({ ...d, collar: null });
  assert.equal(bare.collar, null); assert.equal(bare.tag, null);
  assert.deepEqual(coatOf({ ...d, collar: null }, '#00ff00').collar, [0, 1, 0]);
  assert.notEqual(bare.key, base.key);
});

test('coatOf: key changes with every field', () => {
  const B = { ...DEFAULT_PIXEL, pattern: 'calico' };
  const base = coatOf(B);
  const keys = new Set([base.key]);
  for (const patch of [{ pattern: 'tortie' }, { stripes: !B.stripes }, { coat: '#123456' }, { stripe: '#123456' },
    { light: '#123456' }, { patches: '#123456' }, { white: 'chest' }, { eyes: '#123456' }, { tag: '#123456' },
    { nose: '#123456' }, { earIn: '#123456' }, { fur: DEFAULT_PIXEL.fur === 'fluffy' ? 'short' : 'fluffy' }]) {
    keys.add(coatOf({ ...B, ...patch }).key);
  }
  assert.equal(keys.size, 13);
});

test('coatOf: effective stripes, paw and bib like the pixel look', () => {
  const W = hexToRgb('#f6f1e7'), L = hexToRgb(DEFAULT_PIXEL.light), C = hexToRgb(DEFAULT_PIXEL.coat);
  assert.equal(coatOf({ ...DEFAULT_PIXEL, pattern: 'solid', stripes: true }).stripes, false);
  assert.equal(coatOf({ ...DEFAULT_PIXEL, pattern: 'tabby', stripes: true }).stripes, true);
  const pt = coatOf({ ...DEFAULT_PIXEL, pattern: 'pointed', white: 'chestSocks' });
  assert.deepEqual(pt.paw, C); assert.deepEqual(pt.bib, L);
  const so = coatOf({ ...DEFAULT_PIXEL, pattern: 'solid', white: 'none' });
  assert.deepEqual(so.paw, L); assert.equal(so.bib, null);
  const so2 = coatOf({ ...DEFAULT_PIXEL, pattern: 'solid', white: 'chestSocks' });
  assert.deepEqual(so2.paw, W); assert.deepEqual(so2.bib, W);
  const tx = coatOf({ ...DEFAULT_PIXEL, pattern: 'tuxedo', white: 'none' });
  assert.deepEqual(tx.paw, W); assert.deepEqual(tx.bib, W);
  const tb = coatOf({ ...DEFAULT_PIXEL, pattern: 'tabby', white: 'chest' });
  assert.deepEqual(tb.paw, L); assert.deepEqual(tb.bib, W);
  // near-white light: the white is the light colour itself
  const nw = coatOf({ ...DEFAULT_PIXEL, pattern: 'tuxedo', light: '#f6f1e8' });
  assert.deepEqual(nw.bib, hexToRgb('#f6f1e8'));
});
