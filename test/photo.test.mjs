import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { resolvePose, frameFile, photoUrl } from '../src/renderer/logic/metrics.mjs';
import { loadCats } from '../src/main/catstore.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]);
const cat = id => starters.cats.find(c => c.id === id);

test('every starter loads with no problems', () => {
  assert.deepEqual(starters.problems, []);
  assert.deepEqual(starters.cats.map(c => c.id).sort(), ['ciggy', 'molly']);
});

test('every pose file, frame and state target exists, and no state was dropped', () => {
  assert.ok(starters.cats.length > 0, 'the starters list is empty, so nothing below would be checked');
  for (const c of starters.cats) {
    const { poses, states } = c.photos;
    for (const [name, p] of Object.entries(poses)) {
      for (const f of [p.file, ...(p.frames || [])]) assert.ok(existsSync(join(c.dir, f)), `${c.id} ${name}: missing ${f}`);
    }
    for (const [state, pose] of Object.entries(states)) assert.ok(poses[pose], `${c.id} state ${state}: no pose ${pose}`);
    assert.equal(Object.keys(states).length, 13, `${c.id} state count`);
  }
});

test('each state maps to the photo named in cat.json', () => {
  assert.equal(resolvePose(cat('ciggy').photos, 'sleep').name, 'bellyup');
  assert.equal(resolvePose(cat('molly').photos, 'sit').name, 'situp');
  assert.equal(resolvePose(cat('molly').photos, 'sleep').name, 'curl');
  assert.equal(resolvePose(cat('molly').photos, 'stand').name, 'situp');
  assert.equal(resolvePose(cat('molly').photos, 'held').name, 'situp');
  const reach = resolvePose(cat('molly').photos, 'climb');
  assert.equal(reach.name, 'reach');
  assert.ok(reach.frames.length >= 40 && reach.fps >= 6, 'the climb is a filmed loop');
  assert.equal(resolvePose(cat('ciggy').photos, 'pet').name, 'lying');
  assert.equal(resolvePose(cat('ciggy').photos, 'jump').name, 'loaf');
  assert.equal(resolvePose(cat('ciggy').photos, 'fall').name, 'loaf');
});

test('loaf is a loop for both starters', () => {
  const loaf = resolvePose(cat('molly').photos, 'loaf');
  assert.equal(loaf.name, 'sunbathe');
  assert.equal(loaf.frames.length, 46);
  assert.equal(resolvePose(cat('ciggy').photos, 'loaf').name, 'rug');
});

test('the ciggy+molly pair exists', () => {
  assert.equal(starters.pairs['ciggy+molly'].h, 118);
  assert.ok(existsSync(new URL('../assets/cats/pairs/molly+ciggy-cuddle.png', import.meta.url)));
});

test('a state with no photo falls back to the sit photo', () => {
  assert.equal(resolvePose(cat('molly').photos, 'groom').name, 'situp');
  assert.equal(resolvePose(cat('ciggy').photos, 'dance').name, 'sit');
});

test('the resolved pose carries file, height and facing', () => {
  assert.deepEqual(resolvePose(cat('molly').photos, 'sleep'), { name: 'curl', file: 'photos/curl.png', h: 72, facing: 1 });
});

const walking = { file: 'molly/walk/00.png', h: 96, facing: 1, fps: 10, frames: ['molly/walk/00.png', 'molly/walk/01.png', 'molly/walk/02.png'] };

test('a still pose always shows its one photo', () => {
  assert.equal(frameFile({ file: 'molly/curl.png', h: 72, facing: 1 }, 5.7, 1.2), 'molly/curl.png');
});

test('an animated pose steps through its frames at its frame rate, from when the state began', () => {
  assert.equal(frameFile(walking, 10.0, 10.0), 'molly/walk/00.png');
  assert.equal(frameFile(walking, 10.15, 10.0), 'molly/walk/01.png');
  assert.equal(frameFile(walking, 10.25, 10.0), 'molly/walk/02.png');
});

test('an animated pose loops', () => {
  assert.equal(frameFile(walking, 10.31, 10.0), 'molly/walk/00.png');
  assert.equal(frameFile(walking, 13.05, 10.0), 'molly/walk/00.png');
});

test('an animated pose without a frame rate uses 12 fps, and never indexes out of range', () => {
  const p = { ...walking, fps: undefined };
  assert.equal(frameFile(p, 0.09, 0), 'molly/walk/01.png');
  assert.equal(frameFile(p, -5, 0), 'molly/walk/00.png');
});

test('photo-look metrics for a cat without photos equal the pixel metrics', async () => {
  const { metrics } = await import('../src/renderer/logic/metrics.mjs');
  const bare = { id: 'pumpkin', photos: null };
  for (const pose of ['stand', 'sit', 'climb', 'held']) {
    for (const size of ['S', 'M', 'L']) {
      assert.deepEqual(metrics('photo', bare, pose, size), metrics('pixel', bare, pose, size), `${pose} ${size}`);
    }
  }
  assert.notDeepEqual(metrics('photo', cat('molly'), 'sit', 'M'), metrics('pixel', cat('molly'), 'sit', 'M'));
});

test('resolvePose falls back to the sit pose, then the first pose', () => {
  const photos = { poses: { a: { file: 'a.png', h: 10 }, b: { file: 'b.png', h: 20 } }, states: { sit: 'b', sleep: 'ghost' } };
  assert.equal(resolvePose(photos, 'sleep').name, 'b');
  assert.equal(resolvePose(photos, 'dance').name, 'b');
  assert.equal(resolvePose({ poses: photos.poses, states: {} }, 'sit').name, 'a');
});

test('photoUrl resolves against the cat folder and adds her revision, so a redone picture is a new URL', () => {
  const cat = { baseUrl: 'app://pet/usercats/pumpkin/', rev: 'k3x9' };
  assert.equal(photoUrl(cat, 'photos/sit.png'), 'app://pet/usercats/pumpkin/photos/sit.png?r=k3x9');
  assert.notEqual(photoUrl({ ...cat, rev: 'k3xa' }, 'photos/sit.png'), photoUrl(cat, 'photos/sit.png'));
  assert.equal(photoUrl({ baseUrl: 'http://localhost:8765/assets/cats/molly/' }, 'photos/walk.png'), 'http://localhost:8765/assets/cats/molly/photos/walk.png');
  // A pair picture: its URL is its own base.
  const pair = 'app://pet/assets/cats/pairs/molly+ciggy-cuddle.png';
  assert.equal(photoUrl({ baseUrl: pair, rev: '7' }, pair), pair + '?r=7');
});
