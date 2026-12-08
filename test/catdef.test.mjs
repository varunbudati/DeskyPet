import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PATTERNS, WHITES, FURS, MAX_SHOWN, RESERVED_IDS, DEFAULT_PIXEL, DEFAULT_TRAITS,
  slugify, normalizeCat, pairKey, isSafeRelPath,
} from '../src/renderer/logic/catdef.mjs';

const full = {
  schemaVersion: 1, id: 'pumpkin', name: 'Pumpkin',
  pixel: { pattern: 'calico', stripes: false, coat: '#D9893A', stripe: '#9a4f1c', light: '#f7e2c0', patches: '#222222',
    white: 'socks', eyes: '#9fbf4a', collar: '#2f7de1', tag: '#d3d7df', nose: '#d0928a', earIn: '#d9a597', fur: 'short' },
  traits: { likesHeights: true, inspectsEdges: true, rollChance: 0.5, rollSeconds: 3 },
  photos: {
    poses: {
      sit: { file: 'photos/sit.png', h: 120, facing: 0 },
      lie: { file: 'photos/lie/00.png', h: 70, facing: -1, fps: 6, frames: ['photos/lie/00.png', 'photos/lie/01.png'] },
    },
    states: { sit: 'sit', loaf: 'lie' },
  },
};

test('constants', () => {
  assert.deepEqual(PATTERNS, ['solid', 'tabby', 'calico', 'tortie', 'tuxedo', 'pointed']);
  assert.deepEqual(WHITES, ['none', 'chest', 'socks', 'chestSocks']);
  assert.deepEqual(FURS, ['short', 'fluffy']);
  assert.equal(MAX_SHOWN, 6);
  assert.deepEqual(RESERVED_IDS, ['molly', 'ciggy']);
});

test('a full valid cat round-trips', () => {
  const r = normalizeCat(full, { id: 'pumpkin', source: 'user' });
  assert.equal(r.ok, true);
  assert.deepEqual({ ...r.cat, photos: null }, {
    id: 'pumpkin', name: 'Pumpkin', source: 'user',
    pixel: { ...full.pixel, coat: '#d9893a' },
    traits: full.traits,
    photos: null,
  });
  // the poses and states objects have no prototype, so they are compared as plain copies
  assert.deepEqual({ ...r.cat.photos.poses }, full.photos.poses);
  assert.deepEqual({ ...r.cat.photos.states }, full.photos.states);
});

test('bad colours and values fall back to defaults', () => {
  const r = normalizeCat({ name: 'X', pixel: { coat: 'red', stripe: '#12', eyes: 5, pattern: 'zebra', white: 'x', fur: 'bald', stripes: 'yes', patches: 'blue', collar: 'nope' },
    traits: { likesHeights: 'y', rollChance: 2, rollSeconds: 99 } }, { id: 'x', source: 'user' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.cat.pixel, DEFAULT_PIXEL);
  assert.deepEqual(r.cat.traits, DEFAULT_TRAITS);
  assert.equal(r.cat.photos, null);
});

test('patches and collar accept null', () => {
  const r = normalizeCat({ name: 'X', pixel: { patches: null, collar: null } }, { id: 'x', source: 'user' });
  assert.equal(r.cat.pixel.patches, null);
  assert.equal(r.cat.pixel.collar, null);
});

test('a missing name is not ok', () => {
  assert.equal(normalizeCat({ name: '' }, { id: 'x', source: 'user' }).ok, false);
  assert.equal(normalizeCat(null, { id: 'x', source: 'user' }).ok, false);
});

test('id comes from the folder, not the json', () => {
  const r = normalizeCat({ name: 'A', id: 'other' }, { id: 'folder', source: 'user' });
  assert.equal(r.cat.id, 'folder');
});

test('unsafe pose files are dropped with an error', () => {
  for (const bad of ['../../x.png', '/etc/x.png', 'C:/x.png', 'a/../b.png', '\\x.png', 'a\\..\\b.png']) {
    const r = normalizeCat({ name: 'A', photos: { poses: { p: { file: bad, h: 50, facing: 0 }, q: { file: 'q.png', h: 50, facing: 0 } }, states: { sit: 'p', loaf: 'q' } } }, { id: 'a', source: 'user' });
    assert.equal(r.ok, true, bad);
    assert.deepEqual(Object.keys(r.cat.photos.poses), ['q'], bad);
    assert.deepEqual({ ...r.cat.photos.states }, { loaf: 'q' }, bad);
    assert.ok(r.errors.length >= 1, bad);
  }
});

test('frames entries are checked the same way', () => {
  const r = normalizeCat({ name: 'A', photos: { poses: { p: { file: 'p/0.png', h: 50, facing: 0, fps: 6, frames: ['p/0.png', '../x.png'] } }, states: {} } }, { id: 'a', source: 'user' });
  assert.equal(r.ok, true);
  assert.equal(r.cat.photos, null);
  assert.ok(r.errors.length >= 1);
});

test('a cat with no surviving poses gets photos null; empty photos too', () => {
  assert.equal(normalizeCat({ name: 'A', photos: {} }, { id: 'a', source: 'user' }).cat.photos, null);
  assert.equal(normalizeCat({ name: 'A', photos: { poses: {}, states: {} } }, { id: 'a', source: 'user' }).cat.photos, null);
});

test('unknown keys are dropped', () => {
  const r = normalizeCat({ ...full, extra: 1, pixel: { ...full.pixel, wings: true }, traits: { ...full.traits, fly: true } }, { id: 'pumpkin', source: 'user' });
  assert.ok(!('extra' in r.cat) && !('schemaVersion' in r.cat));
  assert.ok(!('wings' in r.cat.pixel));
  assert.ok(!('fly' in r.cat.traits));
});

test('slugify', () => {
  assert.equal(slugify('Señor Whiskers!!'), 'se-or-whiskers');
  assert.equal(slugify(''), 'cat');
  assert.equal(slugify('!!!'), 'cat');
  assert.equal(slugify('Mr. Mittens 2'), 'mr-mittens-2');
  assert.ok(slugify('a'.repeat(50)).length <= 24);
  assert.equal(slugify(undefined), 'cat');
});

test('pairKey sorts ids', () => {
  assert.equal(pairKey('molly', 'ciggy'), 'ciggy+molly');
  assert.equal(pairKey('ciggy', 'molly'), 'ciggy+molly');
});

test('isSafeRelPath: any colon is refused (URLs, drive letters, alternate data streams)', () => {
  for (const bad of ['http://x/y.png', 'file:///C:/x.png', 'file:x.png', 'app://pet/src/main/main.js', 'photos/sit.png:evil', 'c:x.png', 'data:image/png;base64,AA']) {
    assert.equal(isSafeRelPath(bad), false, bad);
  }
  for (const ok of ['photos/sit.png', 'photos\\walk\\00.png', 'a-b_c.png', 'photos/my cat.png']) assert.equal(isSafeRelPath(ok), true, ok);
});

test('pose height: 16 to 600 px; outside that the pose is dropped with an error', () => {
  const pose = h => ({ name: 'A', photos: { poses: { p: { file: 'p.png', h, facing: 0 } }, states: { sit: 'p' } } });
  for (const h of [16, 110, 600]) {
    const r = normalizeCat(pose(h), { id: 'a', source: 'user' });
    assert.equal(r.cat.photos.poses.p.h, h, String(h));
    assert.deepEqual(r.errors, []);
  }
  for (const h of [15, 601, 1100, 0, -5]) {
    const r = normalizeCat(pose(h), { id: 'a', source: 'user' });
    assert.equal(r.cat.photos, null, String(h));
    assert.ok(r.errors.some(e => /pose p: bad height/.test(e) && /16 to 600/.test(e)), r.errors.join());
  }
});

test('pose and state names that clash with Object.prototype are rejected with an error', () => {
  const sitPose = { file: 'photos/sit.png', h: 100, facing: 0 };
  // JSON.parse gives own "__proto__" keys (an object literal would set the prototype instead).
  const raw = JSON.parse('{"name":"P","photos":{"poses":{"sit":{"file":"photos/sit.png","h":100,"facing":0},'
    + '"__proto__":{"file":"photos/a.png","h":100},"constructor":{"file":"photos/b.png","h":100},"prototype":{"file":"photos/c.png","h":100}},'
    + '"states":{"sit":"sit","__proto__":"sit","constructor":"sit","prototype":"sit","walk":"constructor"}}}');
  const r = normalizeCat(raw, { id: 'p', source: 'user' });
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.cat.photos.poses), ['sit']);
  assert.deepEqual(Object.keys(r.cat.photos.states), ['sit']);
  for (const n of ['__proto__', 'constructor', 'prototype']) {
    assert.ok(r.errors.includes(`pose ${n}: reserved name`), `pose ${n}`);
    assert.ok(r.errors.includes(`state ${n}: reserved name`), `state ${n}`);
  }
  assert.equal(Object.getPrototypeOf(r.cat.photos.poses), null, 'poses are prototype-free');
  assert.equal(Object.getPrototypeOf(r.cat.photos.states), null, 'states are prototype-free');
  assert.deepEqual({ ...r.cat.photos.poses }, { sit: sitPose });
});
