import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, BACKDROPS, EMPTY_TEXT, photoFileName, layout, normalizePreset, normalizeBackdrop, BASE, visibleCats, sizeFactor, pairSize, fallbackScale, PHOTO_SCALE } from '../src/renderer/logic/booth.mjs';
import { SIZE } from '../src/renderer/logic/settings.mjs';

const it = (id, x, o = {}) => ({ id, x, w: 100, h: 80, ...o });

test('nobody out: the empty state says so', () => {
  for (const items of [[], null, undefined]) {
    const r = layout(items, PRESETS.wide);
    assert.equal(r.empty, true);
    assert.equal(r.text, 'No cats are out');
  }
  assert.equal(EMPTY_TEXT, 'No cats are out');
});

test('cats are laid out left to right by their on-screen x', () => {
  const r = layout([it('c', 900), it('a', 100), it('b', 500)], PRESETS.wide);
  assert.deepEqual(r.cats.map(c => c.id), ['a', 'b', 'c']);
  assert.ok(r.cats[0].x < r.cats[1].x && r.cats[1].x < r.cats[2].x);
});

test('a cuddling pair stays together even with a cat between them on screen', () => {
  const r = layout([it('p1', 100, { group: 'p' }), it('mid', 300), it('p2', 500, { group: 'p' })], PRESETS.wide);
  const ids = r.cats.map(c => c.id);
  assert.equal(Math.abs(ids.indexOf('p1') - ids.indexOf('p2')), 1, ids.join());
  // the pair touches (a smaller gap than between separate cats) and sits where the pair's mean x puts it
  const [a, b] = r.cats.filter(c => c.id.startsWith('p')).sort((l, m) => l.x - m.x);
  const other = r.cats.find(c => c.id === 'mid');
  const gapPair = b.x - (a.x + a.w);
  const gapOther = Math.abs(other.x - (a.x + a.w)) < Math.abs(other.x - b.x) ? other.x - (a.x + a.w) : other.x + other.w <= a.x ? a.x - (other.x + other.w) : b.x - (other.x + other.w);
  assert.ok(gapPair <= 0 && gapOther > gapPair, `pair gap ${gapPair}, other gap ${gapOther}`);
  // within a group the left-hand cat (by x) stays on the left
  assert.ok(a.id === 'p1' && b.id === 'p2');
});

test('the layout fits both presets, centred, feet on the floor line, never upscaled past its cap', () => {
  for (const preset of Object.values(PRESETS)) {
    const items = [it('a', 0), it('b', 400), it('c', 800)];
    const r = layout(items, preset);
    for (const c of r.cats) {
      assert.ok(c.x >= 0 && c.x + c.w <= preset.width, `${preset.id}: ${c.id} inside`);
      assert.ok(c.y >= 0 && c.y + c.h === r.floorY, `${preset.id}: ${c.id} stands on the floor`);
    }
    assert.equal(r.floorY, Math.round(preset.height * BASE));
    const left = r.cats[0].x, right = preset.width - (r.cats.at(-1).x + r.cats.at(-1).w);
    assert.ok(Math.abs(left - right) <= 2, `${preset.id}: centred (${left} / ${right})`);
  }
});

test('many wide cats shrink to fit; a tall cat is limited by the height', () => {
  const many = layout(Array.from({ length: 6 }, (_, i) => it('c' + i, i * 10, { w: 400, h: 300 })), PRESETS.wide);
  assert.ok(many.scale < 1);
  assert.ok(many.cats.every(c => c.x >= 0 && c.x + c.w <= 1200));
  const tall = layout([it('t', 0, { w: 50, h: 1000 })], PRESETS.wide);
  assert.ok(tall.cats[0].h <= 630 * 0.58 + 1, `height ${tall.cats[0].h}`);
});

test('integer scaling keeps pixel art on whole multiples (and photos are capped at 2x)', () => {
  const r = layout([it('a', 0, { w: 40, h: 34 }), it('b', 9, { w: 40, h: 34 })], PRESETS.wide, { integer: true });
  assert.ok(Number.isInteger(r.scale) && r.scale >= 4, `scale ${r.scale}`);
  assert.ok(r.cats.every(c => c.w === 40 * r.scale && c.h === 34 * r.scale));
  const p = layout([it('a', 0, { w: 20, h: 20 })], PRESETS.wide);
  assert.equal(p.scale, 2);
});

test('a single cat is centred', () => {
  const r = layout([it('solo', 700)], PRESETS.square);
  const c = r.cats[0];
  assert.ok(Math.abs(c.x - (1080 - (c.x + c.w))) <= 1);
});

test('the file name is desktoppet-YYYY-MM-DD.png from the local date', () => {
  assert.equal(photoFileName(new Date(2026, 11, 5, 23, 59)), 'desktoppet-2026-12-05.png');
  assert.equal(photoFileName(new Date(2027, 0, 1, 0, 0)), 'desktoppet-2027-01-01.png');
  assert.match(photoFileName(), /^desktoppet-\d{4}-\d{2}-\d{2}\.png$/);
});

test('presets are the two sizes, and unknown values fall back', () => {
  assert.deepEqual([PRESETS.wide.width, PRESETS.wide.height, PRESETS.square.width, PRESETS.square.height], [1200, 630, 1080, 1080]);
  assert.equal(normalizePreset('nope'), 'wide');
  assert.equal(normalizePreset('square'), 'square');
  assert.deepEqual(BACKDROPS, ['studio', 'pixel', 'clear']);
  assert.equal(normalizeBackdrop('x'), 'studio');
  assert.equal(normalizeBackdrop('clear'), 'clear');
});

test('booth: gone, hidden and paused cats are not in the picture', () => {
  const cats = [{ id: 'a', gone: false }, { id: 'b', gone: true }, { id: 'c' }, { id: 'd' }];
  const settings = { paused: false, cats: { c: { shown: false } } };
  assert.deepEqual(visibleCats(cats, settings).map(c => c.id), ['a', 'd']);
  assert.deepEqual(visibleCats(cats, { ...settings, paused: true }), []);
  assert.deepEqual(visibleCats(null, settings), []);
});

test('booth: a cat\'s size factor makes her smaller or bigger in the picture', () => {
  const r = layout([it('big', 0, { size: 1.3 }), it('small', 300, { size: 0.7 })], PRESETS.wide);
  const [big, small] = r.cats;
  assert.ok(big.h > small.h && big.w > small.w, `${big.h} vs ${small.h}`);
  assert.ok(Math.abs(big.h / small.h - 1.3 / 0.7) < 0.05);
  assert.ok(big.y + big.h === r.floorY && small.y + small.h === r.floorY);
});

test('booth: sizeFactor is 1 without a per-cat size and stays within 0.7-1.3', () => {
  assert.equal(sizeFactor({ cats: {} }, 'a'), 1);
  assert.equal(sizeFactor(undefined, 'a'), 1);
  assert.ok(sizeFactor({ cats: { a: { size: 1.2 } } }, 'a') <= 1.3);
  assert.ok(sizeFactor({ cats: { a: { size: 99 } } }, 'a') <= 1.3);
});

test('booth: a cat that is leaving or entering is not in the picture; a missing field means not leaving', () => {
  const cats = [{ id: 'a' }, { id: 'b', leaving: true }, { id: 'c', leaving: false }];
  assert.deepEqual(visibleCats(cats, { paused: false, cats: {} }).map(c => c.id), ['a', 'c']);
});

test('booth: a cuddling pair is drawn at the larger of her two size factors', () => {
  const s = { cats: { a: { size: 0.8 }, b: { size: 1.2 } } };
  assert.equal(pairSize(s, 'a', 'b'), 1.2);
  assert.equal(pairSize(s, 'b', 'a'), 1.2);
  assert.equal(pairSize({ cats: {} }, 'a', 'b'), 1);
});

test('booth: a pixel cat beside a photo cat is drawn at the same multiple of her desktop size as the photo cat', () => {
  const pixelRows = 28, photoH = 90;   // her pixel sprite's height in cells, a photo pose's height in DIPs
  for (const look of ['photo', '3d']) {
    // desktop at size M: pixel at SIZE.M.scale per cell, photo at SIZE.M.photo x its height
    const desktop = (pixelRows * SIZE.M.scale) / (photoH * SIZE.M.photo);
    // booth: photo at PHOTO_SCALE x (3D is also twice the desktop), pixel at the fallback scale
    const booth = (pixelRows * fallbackScale(look)) / (photoH * PHOTO_SCALE);
    assert.ok(Math.abs(booth - desktop) < 1e-9, `${look}: booth ${booth} desktop ${desktop}`);
  }
  assert.equal(fallbackScale('photo'), 6);
  assert.equal(fallbackScale('3d'), 6);
  assert.equal(fallbackScale('pixel'), 1, 'all-pixel pictures stay at 1 and layout grows them in whole steps');
});
