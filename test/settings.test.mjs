import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, FPS3D, SIZE, REDUCE_MOTION, normalizeSettings, isShown, hideNewPastMax, motionReduced } from '../src/renderer/logic/settings.mjs';

test('missing settings load as the defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULTS);
});

test('a corrupt settings value loads as the defaults', () => {
  assert.deepEqual(normalizeSettings('garbage'), DEFAULTS);
  assert.deepEqual(normalizeSettings(null), DEFAULTS);
  assert.deepEqual(normalizeSettings([1, 2]), DEFAULTS);
});

test('valid values are kept and invalid enum values fall back', () => {
  const s = normalizeSettings({ look: 'photo', size: 'XL', activity: 'playful' });
  assert.equal(s.look, 'photo');
  assert.equal(s.size, 'M');
  assert.equal(s.activity, 'playful');
});

test('the 3d look is accepted; an unknown look falls back to pixel', () => {
  assert.equal(normalizeSettings({ look: '3d' }).look, '3d');
  assert.equal(normalizeSettings({ look: 'hologram' }).look, 'pixel');
});

test('an invalid collar colour is dropped, a valid one kept lower-cased', () => {
  const s = normalizeSettings({ cats: { molly: { collar: 'red' }, ciggy: { collar: '#00AA11' } } });
  assert.deepEqual(s.cats.molly, {});
  assert.equal(s.cats.ciggy.collar, '#00aa11');
});

test('unknown keys are dropped', () => {
  const s = normalizeSettings({ hacked: true, cats: { molly: { wings: 2, shown: false } } });
  assert.equal('hacked' in s, false);
  assert.deepEqual(s.cats.molly, { shown: false });
});

test('settings for any cat id are kept, but not invalid ids', () => {
  const s = normalizeSettings({ cats: { pumpkin: { shown: false }, 'Not A Slug': { shown: false }, '../x': {}, ['__proto__']: { shown: false } } });
  assert.deepEqual(s.cats, { pumpkin: { shown: false } });
  assert.deepEqual(normalizeSettings(JSON.parse('{"cats":{"__proto__":{"shown":false}}}')).cats, {});
});

test('an old v0.1 settings object round-trips unchanged', () => {
  const old = {
    look: 'photo', display: 2779098405, size: 'L', activity: 'calm', cursorPlay: false, startWithWindows: true, paused: false,
    cats: { molly: { shown: true, collar: '#7c3fa9' }, ciggy: { shown: false, collar: '#cc2a30' } },
  };
  assert.deepEqual(normalizeSettings(old), { ...old, fps3d: 30, seasonal: true, reduceMotion: 'auto', hideInPresentations: true, shadows: true, snow: 'auto' });
});

test('isShown defaults to true', () => {
  const s = normalizeSettings({ cats: { ciggy: { shown: false } } });
  assert.equal(isShown(s, 'ciggy'), false);
  assert.equal(isShown(s, 'molly'), true);
  assert.equal(isShown(s, 'never-heard-of-her'), true);
});

test('display must be a number or null', () => {
  assert.equal(normalizeSettings({ display: 2779098405 }).display, 2779098405);
  assert.equal(normalizeSettings({ display: 'tv' }).display, null);
});

test('the result never shares objects with DEFAULTS', () => {
  const s = normalizeSettings({});
  s.cats.molly = { shown: false };
  assert.deepEqual(DEFAULTS.cats, {});
});

test('sizes map to pixel scale and photo factor', () => {
  assert.deepEqual(SIZE.S, { scale: 2, photo: 0.67 });
  assert.deepEqual(SIZE.M, { scale: 3, photo: 1 });
  assert.deepEqual(SIZE.L, { scale: 4, photo: 1.33 });
});

const ids = (...list) => list.map(id => ({ id }));

test('hideNewPastMax: a new cat with no entry is shown while fewer than six are', () => {
  const s = normalizeSettings({});
  assert.equal(hideNewPastMax(s, ids('molly', 'ciggy', 'pk'), ['molly', 'ciggy']), null);
  const five = normalizeSettings({ cats: { f: { shown: false } } });
  assert.equal(hideNewPastMax(five, ids('a', 'b', 'c', 'd', 'e', 'f', 'g'), ['a', 'b', 'c', 'd', 'e', 'f']), null, 'g makes six');
});

test('hideNewPastMax: with six already shown, a new cat starts hidden, even one sorted before them', () => {
  const s = normalizeSettings({ cats: { c: { collar: '#ff0000' } } });
  const known = ['b', 'c', 'd', 'e', 'f', 'g'];
  assert.deepEqual(hideNewPastMax(s, ids('a', ...known), known), { cats: { a: { shown: false } } });
  assert.deepEqual(hideNewPastMax(s, ids(...known, 'h', 'i'), known), { cats: { h: { shown: false }, i: { shown: false } } });
});

test('hideNewPastMax: new cats fill the free places in list order; hidden and known cats are left alone', () => {
  const s = normalizeSettings({ cats: { x: { shown: false }, n2: { collar: '#00ff00' } } });
  const known = ['a', 'b', 'c', 'd', 'e', 'x'];   // five shown, x hidden
  assert.deepEqual(hideNewPastMax(s, ids('a', 'b', 'n1', 'c', 'd', 'e', 'x', 'n2', 'n3'), known), { cats: { n2: { collar: '#00ff00', shown: false }, n3: { shown: false } } });
});

test('hideNewPastMax: nothing known yet (app start) keeps the first six shown, as the brain does', () => {
  const s = normalizeSettings({ cats: { c: { shown: false } } });
  const all = ids('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i');
  assert.deepEqual(hideNewPastMax(s, all, []), { cats: { h: { shown: false }, i: { shown: false } } });
  assert.equal(hideNewPastMax(s, ids('a', 'b'), []), null);
});

test('fps3d: default 30, 12/20/30/60 kept, anything else becomes 30', () => {
  assert.deepEqual(FPS3D, [12, 20, 30, 60]);
  assert.equal(DEFAULTS.fps3d, 30);
  assert.equal(normalizeSettings({ look: '3d' }).fps3d, 30);
  for (const n of FPS3D) assert.equal(normalizeSettings({ fps3d: n }).fps3d, n);
  for (const bad of [25, '60', null, 0, -12, NaN]) assert.equal(normalizeSettings({ fps3d: bad }).fps3d, 30);
});

test('reduceMotion: default auto, bad values become auto, motionReduced follows the OS only on auto', () => {
  assert.equal(DEFAULTS.reduceMotion, 'auto');
  assert.deepEqual(REDUCE_MOTION, ['auto', 'on', 'off']);
  for (const v of REDUCE_MOTION) assert.equal(normalizeSettings({ reduceMotion: v }).reduceMotion, v);
  for (const bad of ['yes', true, 1, null, undefined, 'ON']) assert.equal(normalizeSettings({ reduceMotion: bad }).reduceMotion, 'auto');
  assert.equal(motionReduced({ reduceMotion: 'auto' }, true), true);
  assert.equal(motionReduced({ reduceMotion: 'auto' }, false), false);
  assert.equal(motionReduced({ reduceMotion: 'on' }, false), true);
  assert.equal(motionReduced({ reduceMotion: 'off' }, true), false);
});

test('hideInPresentations: default true, only a real boolean changes it', () => {
  assert.equal(DEFAULTS.hideInPresentations, true);
  assert.equal(normalizeSettings({}).hideInPresentations, true);
  assert.equal(normalizeSettings({ hideInPresentations: false }).hideInPresentations, false);
  for (const bad of ['no', 0, null]) assert.equal(normalizeSettings({ hideInPresentations: bad }).hideInPresentations, true);
});

test('an old hiddenUntil key (hide is never saved) is dropped', () => {
  const s = normalizeSettings({ hiddenUntil: 8.64e15, paused: true });
  assert.equal('hiddenUntil' in s, false);
  assert.equal(s.paused, true);
});

test('a per-cat size is kept inside its entry, 1 is not stored, and old files load unchanged', () => {
  const s = normalizeSettings({ cats: { molly: { shown: false, collar: '#aabbcc', size: 1.25 }, ciggy: { size: 1 } } });
  assert.deepEqual(s.cats.molly, { shown: false, collar: '#aabbcc', size: 1.25 });
  assert.deepEqual(s.cats.ciggy, {});
  assert.deepEqual(normalizeSettings({ cats: { molly: { shown: false } } }).cats.molly, { shown: false });
});

test('shadows and snow go through normalizeSettings, so backup and restore carry them', () => {
  const s = normalizeSettings({ shadows: false, snow: 'off' });
  assert.deepEqual([s.shadows, s.snow], [false, 'off']);
  assert.deepEqual(normalizeSettings(JSON.parse(JSON.stringify(s))), s);
});
