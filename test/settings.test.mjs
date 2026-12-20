import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, BONDS_MAX, FPS3D, SIZE, REDUCE_MOTION, normalizeSettings, isShown, hideNewPastMax, motionReduced } from '../src/renderer/logic/settings.mjs';
import { GRAPHICS, GRAPHICS_DEFAULT } from '../src/renderer/logic/graphics.mjs';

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
  assert.deepEqual(normalizeSettings(old), { ...old, fps3d: 30, seasonal: true, reduceMotion: 'auto', hideInPresentations: true, shadows: true, snow: 'auto', fallingSnow: 'all',
    friendship: true, bonds: {}, dayPresence: true, lastMorning: '', diary: true, bed: { on: false, x: null }, birds: true, surprises: true, windowPlay: true, focusMinutes: 40, bondsAt: 0, graphics: GRAPHICS_DEFAULT });   // 1.9.0 and later keys at their defaults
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

test('settings: new 1.9.0 keys default, normalise bad values (bonds with unknown ids, huge maps, NaN focusMinutes -> 40, lastMorning not a date -> empty)', () => {
  const d = normalizeSettings(undefined);
  assert.deepEqual([d.friendship, d.dayPresence, d.diary, d.birds, d.surprises, d.focusMinutes, d.lastMorning, d.bed, d.bonds], [true, true, true, true, true, 40, '', { on: false, x: null }, {}]);
  for (const bad of [NaN, Infinity, 'x', null, {}]) assert.equal(normalizeSettings({ focusMinutes: bad }).focusMinutes, 40, String(bad));
  assert.equal(normalizeSettings({ focusMinutes: 0 }).focusMinutes, 1);
  assert.equal(normalizeSettings({ focusMinutes: 9999 }).focusMinutes, 180);
  assert.equal(normalizeSettings({ focusMinutes: 25.4 }).focusMinutes, 25);
  for (const bad of ['', 'yesterday', '2026-13-40', '2026-02-30', 20261215, '2026-1-5', '2026-12-15T00:00']) assert.equal(normalizeSettings({ lastMorning: bad }).lastMorning, '', String(bad));
  assert.equal(normalizeSettings({ lastMorning: '2026-12-15' }).lastMorning, '2026-12-15');
  for (const bad of ['yes', 1, null]) { const s = normalizeSettings({ friendship: bad, dayPresence: bad, diary: bad, birds: bad, surprises: bad }); assert.deepEqual([s.friendship, s.dayPresence, s.diary, s.birds, s.surprises], [true, true, true, true, true]); }
  assert.equal(d.windowPlay, true);
  assert.equal(normalizeSettings({ windowPlay: false }).windowPlay, false);
  for (const bad of ['no', 0, null, {}]) assert.equal(normalizeSettings({ windowPlay: bad }).windowPlay, true, String(bad));
  assert.deepEqual(normalizeSettings({ bed: { on: 'x', x: NaN } }).bed, { on: false, x: null });
  assert.deepEqual(normalizeSettings({ bed: { on: true, x: 420 } }).bed, { on: true, x: 420 });
  assert.deepEqual(normalizeSettings({ bed: 'yes' }).bed, { on: false, x: null });
  // bonds: sorted pair keys of slug ids, 0..100, zeros dropped, junk dropped
  const b = normalizeSettings({ bonds: { 'ciggy+molly': 42.5, 'molly+ciggy': 10, 'a+a': 5, 'Bad Id+molly': 5, 'x+y+z': 5, 'p+q': NaN, 'q+r': 'a', 'r+s': 250, 's+t': -3, 't+u': 0, 'u+v': Infinity } }).bonds;
  assert.deepEqual(b, { 'ciggy+molly': 42.5, 'r+s': 100 });
  assert.deepEqual(normalizeSettings({ bonds: [1, 2] }).bonds, {});
  const huge = {};
  for (let i = 0; i < 500; i++) huge[`cat${String(i).padStart(3, '0')}+zed`] = 1 + (i % 100) * 0.5;
  const kept = normalizeSettings({ bonds: huge }).bonds;
  assert.equal(Object.keys(kept).length, BONDS_MAX);
  assert.ok(Math.min(...Object.values(kept)) >= 44, 'the strongest are kept');
  const s = normalizeSettings({ bonds: { 'a+b': 5 } });
  assert.equal(normalizeSettings(s).bonds['a+b'], 5, 'idempotent');
  assert.notEqual(normalizeSettings(undefined).bed, DEFAULTS.bed, 'no shared objects with DEFAULTS');
});

test('settings: a 1.8.0 backup restores with the new keys at their defaults, a 1.9.0 backup restores them', async () => {
  const { settingsAfterRestore } = await import('../src/main/backup.mjs');
  const v180 = normalizeSettings({ look: 'photo', size: 'L', snow: 'off', cats: { molly: { size: 1.15 } } });   // what a 1.8.0 file holds
  const old = { ...v180 };
  for (const k of ['friendship', 'bonds', 'dayPresence', 'lastMorning', 'diary', 'bed', 'birds', 'surprises', 'windowPlay', 'focusMinutes', 'bondsAt']) delete old[k];
  const restored = settingsAfterRestore(normalizeSettings(old), normalizeSettings({}), ['molly']);
  assert.deepEqual([restored.friendship, restored.dayPresence, restored.diary, restored.birds, restored.surprises, restored.focusMinutes, restored.bed, restored.bonds, restored.lastMorning],
    [true, true, true, true, true, 40, { on: false, x: null }, {}, '']);
  assert.equal(restored.windowPlay, true, 'a backup without the key restores Window play on');
  assert.equal(restored.surprises, true, 'a backup without the key restores Surprises on');
  assert.equal(restored.look, 'photo');
  const v190 = normalizeSettings({ friendship: false, bonds: { 'ciggy+molly': 61 }, dayPresence: false, lastMorning: '2026-12-14', diary: false, bed: { on: true, x: 900 }, birds: false, surprises: false, windowPlay: false, focusMinutes: 55, bondsAt: 1800000000000 });
  const back = settingsAfterRestore(normalizeSettings(JSON.parse(JSON.stringify(v190))), normalizeSettings({}), ['molly', 'ciggy']);
  for (const k of ['friendship', 'bonds', 'dayPresence', 'lastMorning', 'diary', 'bed', 'birds', 'surprises', 'windowPlay', 'focusMinutes', 'bondsAt']) assert.deepEqual(back[k], v190[k], k);
});

test('settings: bondsAt defaults to 0 and only a sane epoch-ms number survives (1.11.0)', () => {
  assert.equal(normalizeSettings({}).bondsAt, 0);
  assert.equal(normalizeSettings({ bondsAt: 1800000000000.7 }).bondsAt, 1800000000000);
  for (const bad of [-1, NaN, Infinity, '1800000000000', null, {}, 9e15]) assert.equal(normalizeSettings({ bondsAt: bad }).bondsAt, 0, String(bad));
});

test('settings: bonds naming an unknown cat are pruned once the cat list is known, kept when it is not', async () => {
  const { pruneBonds } = await import('../src/renderer/logic/settings.mjs');
  const bonds = normalizeSettings({ bonds: { 'ciggy+molly': 50, 'ciggy+gone-cat': 30, 'gone-cat+molly': 20 } }).bonds;
  assert.equal(Object.keys(bonds).length, 3, 'normalisation alone cannot know the cats');
  assert.deepEqual(pruneBonds(bonds, ['molly', 'ciggy']), { 'ciggy+molly': 50 });
  assert.deepEqual(pruneBonds(bonds, new Set(['molly', 'ciggy', 'gone-cat'])), bonds);
  assert.deepEqual(pruneBonds(bonds, []), {}, 'a known, empty list prunes all');
  assert.deepEqual(pruneBonds(bonds, null), bonds, 'no list, no prune');
  assert.deepEqual(pruneBonds(bonds, undefined), bonds);
  assert.notEqual(pruneBonds(bonds, null), bonds, 'a copy');
  assert.deepEqual(pruneBonds(undefined, ['a']), {});
});

test('settings: pruneBonds runs on a loaded cat list and leaves settings untouched when nothing changes; an empty/failed list never prunes', async () => {
  const { bondsPrunePatch } = await import('../src/renderer/logic/settings.mjs');
  const s = normalizeSettings({ bonds: { 'ciggy+molly': 50, 'ciggy+gone': 30 } });
  assert.deepEqual(bondsPrunePatch(s, [{ id: 'molly' }, { id: 'ciggy' }], []), { bonds: { 'ciggy+molly': 50 } });
  assert.equal(bondsPrunePatch(normalizeSettings({ bonds: { 'ciggy+molly': 50 } }), [{ id: 'molly' }, { id: 'ciggy' }], []), null, 'nothing to drop: no write');
  assert.equal(bondsPrunePatch(normalizeSettings({}), [{ id: 'molly' }], []), null, 'no bonds');
  for (const bad of [[], null, undefined, 'x', {}]) assert.equal(bondsPrunePatch(s, bad, []), null, 'never prunes with ' + JSON.stringify(bad));
});

test('settings: a cat that failed to load keeps its bonds; only a cat with no folder is pruned', async () => {
  const { bondsPrunePatch } = await import('../src/renderer/logic/settings.mjs');
  const s = normalizeSettings({ bonds: { 'ciggy+molly': 50, 'ciggy+half-saved': 30, 'gone+molly': 20 } });
  const cats = [{ id: 'molly' }, { id: 'ciggy' }];
  const problems = [{ id: 'half-saved', dir: 'x', errors: ['cannot read cat.json: EBUSY'] }];
  assert.deepEqual(bondsPrunePatch(s, cats, problems), { bonds: { 'ciggy+molly': 50, 'ciggy+half-saved': 30 } }, 'only the cat with no folder goes');
  assert.equal(bondsPrunePatch(s, cats, undefined), null, 'no record of failed cats: prefer not pruning');
  assert.equal(bondsPrunePatch(s, cats, 'x'), null);
});

test('fallingSnow: default all, three values, bad values -> all, old files get the default', () => {
  assert.equal(DEFAULTS.fallingSnow, 'all');
  for (const v of ['off', 'showers', 'all']) assert.equal(normalizeSettings({ fallingSnow: v }).fallingSnow, v);
  for (const bad of ['snow', 'ALL', true, 1, null, undefined, {}]) assert.equal(normalizeSettings({ fallingSnow: bad }).fallingSnow, 'all');
  assert.equal(normalizeSettings({ look: 'photo', snow: 'off' }).fallingSnow, 'all');   // a 1.10.1 file
});

test('surprises: default on, bad values become on, false stays off, old files and the 1.9.0 round trip carry it', () => {
  assert.equal(DEFAULTS.surprises, true);
  assert.equal(normalizeSettings({}).surprises, true);
  for (const bad of ['no', 0, null, undefined, {}]) assert.equal(normalizeSettings({ surprises: bad }).surprises, true);
  assert.equal(normalizeSettings({ surprises: false }).surprises, false);
  assert.equal(normalizeSettings({ surprises: true }).surprises, true);
});

test('graphics: default is GRAPHICS_DEFAULT, three values, bad values and old files get the default', () => {
  assert.equal(DEFAULTS.graphics, GRAPHICS_DEFAULT);
  for (const v of GRAPHICS) assert.equal(normalizeSettings({ graphics: v }).graphics, v);
  for (const bad of ['Smooth', 'ultra', true, 1, null, undefined, {}, []]) assert.equal(normalizeSettings({ graphics: bad }).graphics, GRAPHICS_DEFAULT);
  assert.equal(normalizeSettings({ look: 'photo', snow: 'off' }).graphics, GRAPHICS_DEFAULT);   // a 1.11.x file
});
