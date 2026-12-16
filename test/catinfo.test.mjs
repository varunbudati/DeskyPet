import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCoat, coatName, collarName, coatRow, withCoatRow, withCustomCoat, withPattern, forcedWhite,
  catSummary, pixelNote, poseTiles, reloadNews, errorText,
} from '../src/renderer/app/catinfo.mjs';
import { COATS, COLLARS } from '../src/renderer/logic/describe.mjs';
import { DEFAULT_PIXEL } from '../src/renderer/logic/catdef.mjs';

const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

test('deriveCoat: stripes about 45% darker, light fur about 55% lighter, all lower-case hex', () => {
  const d = deriveCoat('#C08040');
  assert.equal(d.coat, '#c08040');
  assert.deepEqual(hexRgb(d.stripe), [106, 70, 35]);            // 0.55 of 192, 128, 64
  assert.deepEqual(hexRgb(d.light), [227, 198, 169]);           // 55% of the way to white
  for (const v of Object.values(d)) assert.match(v, /^#[0-9a-f]{6}$/);
  assert.equal(deriveCoat('#000000').stripe, '#000000');
  assert.equal(deriveCoat('#ffffff').light, '#ffffff');
});

test('coat and collar names: the nearest table entry', () => {
  for (const [key, row] of Object.entries(COATS)) assert.equal(coatName(row.coat), key);
  assert.equal(coatName('#9c7c50'), 'brown');      // Molly
  assert.equal(coatName('#d9893a'), 'orange');
  for (const [key, c] of Object.entries(COLLARS)) assert.equal(collarName(c), key);
  assert.equal(collarName('#7c3fa9'), 'purple');
  assert.equal(collarName(null), null);
});

test('coat swatches: a row applies its coat, stripe, light and patches; a custom colour derives the rest', () => {
  assert.equal(coatRow({ ...DEFAULT_PIXEL, coat: COATS.grey.coat }), 'grey');
  assert.equal(coatRow({ ...DEFAULT_PIXEL, coat: '#123456' }), null);
  const d = withCoatRow(DEFAULT_PIXEL, 'orange');
  assert.deepEqual([d.coat, d.stripe, d.light, d.patches], [COATS.orange.coat, COATS.orange.stripe, COATS.orange.light, COATS.orange.patches]);
  assert.equal(d.eyes, DEFAULT_PIXEL.eyes);
  const c = withCustomCoat(d, '#C08040');
  assert.deepEqual({ coat: c.coat, stripe: c.stripe, light: c.light }, deriveCoat('#c08040'));
  assert.equal(c.patches, d.patches);
});

test('pattern switch: tabby turns stripes on, every other pattern off; calico and tortie get patches', () => {
  const base = { ...DEFAULT_PIXEL, stripes: false, patches: null, coat: COATS.orange.coat };
  assert.equal(withPattern(base, 'tabby').stripes, true);
  for (const p of ['solid', 'calico', 'tortie', 'tuxedo', 'pointed']) assert.equal(withPattern({ ...base, stripes: true }, p).stripes, false, p);
  assert.equal(withPattern(base, 'calico').patches, COATS.orange.patches);
  assert.equal(withPattern({ ...base, patches: '#abcdef' }, 'tortie').patches, '#abcdef');
  assert.equal(withPattern(base, 'tabby').patches, null);
  assert.equal(withPattern(base, 'tuxedo').white, base.white, 'the white choice is kept for later');
});

test('choosing calico with no white gives a white chest and socks; a chosen white is kept', () => {
  const base = { ...DEFAULT_PIXEL, white: 'none' };
  assert.equal(withPattern(base, 'calico').white, 'chestSocks');
  assert.equal(withPattern({ ...base, white: 'chest' }, 'calico').white, 'chest');
  assert.equal(withPattern(base, 'tabby').white, 'none');
});

test('forcedWhite: only the patterns the renderer draws with fixed white', () => {
  assert.equal(forcedWhite('tuxedo'), 'chestSocks');
  assert.equal(forcedWhite('tortie'), 'none');
  assert.equal(forcedWhite('pointed'), 'none');
  for (const p of ['solid', 'tabby', 'calico']) assert.equal(forcedWhite(p), null, p);
});

test('pixelNote: true for the look that is on, with and without photos', () => {
  const nophotos = 'Used in the Pixel and 3D looks, and in the Photo look until the cat has photos.';
  assert.equal(pixelNote(false, 'pixel'), nophotos);
  assert.equal(pixelNote(false, 'photo'), nophotos);
  assert.equal(pixelNote(false, '3d'), nophotos);
  assert.equal(pixelNote(true, 'pixel'), 'Used in the Pixel and 3D looks. The Pixel look is on now.');
  assert.equal(pixelNote(true, '3d'), 'Used in the Pixel and 3D looks. The 3D look is on now.');
  assert.equal(pixelNote(true, 'photo'), 'Used in the Pixel and 3D looks. The Photo look is on now, so the desktop shows the photos.');
});

test('catSummary: pattern, collar colour, then traits', () => {
  const molly = { pixel: { ...DEFAULT_PIXEL, pattern: 'tabby', coat: '#9c7c50' }, traits: { likesHeights: true, inspectsEdges: false } };
  assert.equal(catSummary(molly, '#7c3fa9'), 'brown tabby · purple collar · likes high perches');
  const ciggy = { pixel: { ...DEFAULT_PIXEL, pattern: 'calico' }, traits: { likesHeights: false, inspectsEdges: true } };
  assert.equal(catSummary(ciggy, '#cc2a30'), 'calico · red collar · inspects edges');
  assert.equal(catSummary({ pixel: { ...DEFAULT_PIXEL, pattern: 'solid', coat: COATS.grey.coat } }, null), 'solid grey · no collar');
  assert.equal(catSummary({ pixel: { ...DEFAULT_PIXEL, pattern: 'tuxedo' } }, '#2f7de1'), 'tuxedo · blue collar');
});

test('poseTiles: one tile per photo state; loops flagged; unmapped states say what they borrow', () => {
  const photos = {
    poses: { up: { file: 'p/up.png', h: 100 }, nap: { file: 'p/nap0.png', h: 60, frames: ['p/nap0.png', 'p/nap1.png'], fps: 6 } },
    states: { sit: 'up', sleep: 'nap' },
  };
  const tiles = poseTiles(photos);
  assert.deepEqual(tiles.map(t => t.state), ['sit', 'sleep', 'loaf', 'walk', 'stretch', 'bat', 'pet', 'fall', 'climb', 'held', 'bellyroll']);
  const by = Object.fromEntries(tiles.map(t => [t.state, t]));
  assert.deepEqual(by.sit, { state: 'sit', label: 'sit', file: 'p/up.png', loop: false, borrows: null, count: 1 });
  assert.deepEqual(by.sleep, { state: 'sleep', label: 'sleep', file: 'p/nap0.png', loop: true, borrows: null, count: 1 });
  assert.equal(by.climb.borrows, 'sit');
  assert.equal(by.climb.file, 'p/up.png');
  assert.equal(by.bat.label, 'bat toy');
  assert.equal(by.pet.label, 'petted');
  assert.equal(by.bellyroll.label, 'roll');
  // No sit state: everything unmapped falls back to the first pose, named as such.
  const t2 = poseTiles({ poses: { a: { file: 'a.png', h: 1 }, b: { file: 'b.png', h: 1 } }, states: { walk: 'b' } });
  assert.equal(t2.find(t => t.state === 'sit').borrows, 'a');
  assert.equal(t2.find(t => t.state === 'walk').borrows, null);
});

test('poseTiles: a behaviour with several photos shows the first and counts them', () => {
  const photos = {
    poses: { up: { file: 'p/up.png', h: 100 }, nap: { file: 'p/nap.png', h: 60 } },
    states: { sit: ['up', 'nap'] },
  };
  const by = Object.fromEntries(poseTiles(photos).map(t => [t.state, t]));
  assert.equal(by.sit.count, 2);
  assert.equal(by.sit.file, 'p/up.png');
  assert.equal(by.sit.borrows, null);
  assert.equal(by.climb.count, 2);
  assert.equal(by.climb.borrows, 'sit');
});

test('reloadNews: the asked-for cat arriving, getting photos, failing to load, or nothing yet', () => {
  const pk = { id: 'pumpkin', name: 'Pumpkin', photos: null };
  const withPhotos = { ...pk, photos: { poses: { a: { file: 'a.png' }, b: { file: 'b.png' } }, states: {} } };
  const molly = { id: 'molly', name: 'Molly', photos: null };
  assert.deepEqual(reloadNews({ before: [molly], after: [molly, pk], target: 'pumpkin' }), { kind: 'new', id: 'pumpkin', text: 'Pumpkin is here.' });
  assert.deepEqual(reloadNews({ before: [pk], after: [withPhotos], target: 'pumpkin' }), { kind: 'photos', id: 'pumpkin', text: 'Pumpkin has 2 photo poses now.' });
  const problems = [{ id: 'pumpkin', errors: ['cannot read cat.json: missing'] }];
  const bad = reloadNews({ before: [molly], after: [molly], problems, target: 'pumpkin', name: 'Pumpkin' });
  assert.equal(bad.kind, 'problem');
  assert.equal(bad.text, "Pumpkin's folder didn't load: cannot read cat.json: missing.");
  assert.equal(reloadNews({ before: [], after: [], problems, target: 'pumpkin' }).text, "pumpkin's folder didn't load: cannot read cat.json: missing.");
  const partial = reloadNews({ before: [], after: [withPhotos], problems: [{ id: 'pumpkin', errors: ['pose x: missing file x.png'] }], target: 'pumpkin' });
  assert.equal(partial.kind, 'new');
  assert.match(partial.text, /^Pumpkin is here\. Some poses were skipped/);
  assert.deepEqual(reloadNews({ before: [molly], after: [molly, pk] }), { kind: 'new', id: 'pumpkin', text: 'New: Pumpkin.' });
  assert.equal(reloadNews({ before: [molly, pk], after: [molly, pk], target: 'pumpkin' }).kind, 'none');
  assert.equal(reloadNews({ before: [molly], after: [molly], target: 'pumpkin' }).kind, 'none');
});

test('errorText: drops the IPC wrapper from a rejected invoke', () => {
  assert.equal(errorText(new Error("Error invoking remote method 'cats:saveUser': Error: name is required")), 'name is required');
  assert.equal(errorText(new Error('disk full')), 'disk full');
  assert.equal(errorText('plain'), 'plain');
});

test('reloadNews: the asked-for cat with the same poses but redone pictures is updated, not "nothing new"', () => {
  const photos = { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } };
  const before = { id: 'pumpkin', name: 'Pumpkin', photos, rev: 'a1' };
  const after = { ...before, rev: 'a2' };
  assert.deepEqual(reloadNews({ before: [before], after: [after], target: 'pumpkin' }), { kind: 'updated', id: 'pumpkin', text: 'Pumpkin is updated.' });
  assert.equal(reloadNews({ before: [before], after: [{ ...before }], target: 'pumpkin' }).kind, 'none');
  const skipped = reloadNews({ before: [before], after: [after], problems: [{ id: 'pumpkin', errors: ['pose x: missing file x.png'] }], target: 'pumpkin' });
  assert.equal(skipped.text, 'Pumpkin is updated. Some poses were skipped: pose x: missing file x.png.');
});

test('catSummary: a personality other than balanced is named before the traits', () => {
  const cat = personality => ({ pixel: { ...DEFAULT_PIXEL, pattern: 'tabby', coat: '#9c7c50' }, traits: { personality, likesHeights: true, inspectsEdges: false } });
  assert.equal(catSummary(cat('curious'), '#7c3fa9'), 'brown tabby · purple collar · curious · likes high perches');
  assert.equal(catSummary(cat('balanced'), '#7c3fa9'), 'brown tabby · purple collar · likes high perches');
});
