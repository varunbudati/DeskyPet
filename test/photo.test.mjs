import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { SIZE } from '../src/renderer/logic/settings.mjs';
import { resolvePose, poseList, metrics, frameFile, photoUrl } from '../src/renderer/logic/metrics.mjs';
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
    for (const [state, list] of Object.entries(states)) for (const name of list) assert.ok(poses[name], `${c.id} state ${state}: no pose ${name}`);
    assert.equal(Object.keys(states).length, 13, `${c.id} state count`);
  }
});

test('each state starts on the photo named in cat.json', () => {
  const first = { molly: { walk: 'walk', stretch: 'stretch', bat: 'paw', stand: 'stand-left-alert', sit: 'situp', pet: 'lying', loaf: 'sunbathe', sleep: 'curl', jump: 'stretch', fall: 'bellyup', climb: 'reach', held: 'situp', bellyroll: 'roll' },
    ciggy: { walk: 'walk', stretch: 'carpet-stretch', bat: 'walk', bellyroll: 'roll', stand: 'sit', sit: 'sit', pet: 'lying', loaf: 'rug', sleep: 'bellyup', jump: 'lying-stretch', fall: 'carpet-bellyup-flat', climb: 'sit', held: 'sit' } };
  for (const id of Object.keys(first)) {
    for (const [state, name] of Object.entries(first[id])) assert.equal(resolvePose(cat(id).photos, state, 0).name, name, `${id} ${state}`);
  }
  const reach = resolvePose(cat('molly').photos, 'climb');
  assert.equal(reach.name, 'reach');
  assert.ok(reach.frames.length >= 40 && reach.fps >= 6, 'the climb is a filmed loop');
});

test('the states that used to borrow another pose now have their own photos', () => {
  const list = (id, state) => cat(id).photos.states[state];
  assert.deepEqual(list('molly', 'stand'), ['stand-left-alert', 'stand-ottoman', 'pufftail-stand', 'walk-away', 'kitten-arch-stand', 'kitten-post-stand', 'kitten-post-tiny', 'kitten-stand-left', 'cowboy-front']);
  assert.deepEqual(list('ciggy', 'stretch'), ['carpet-stretch', 'lying-stretch', 'rug-stretch']);
  assert.deepEqual(list('ciggy', 'jump'), ['lying-stretch', 'carpet-stretch']);
  assert.deepEqual(list('ciggy', 'fall'), ['carpet-bellyup-flat', 'carpet-long-stretch']);
  assert.ok(!list('molly', 'stand').includes('situp'));
});

test('loaf is a loop for both starters', () => {
  const loaf = resolvePose(cat('molly').photos, 'loaf');
  assert.equal(loaf.name, 'sunbathe');
  assert.equal(loaf.frames.length, 46);
  assert.equal(resolvePose(cat('ciggy').photos, 'loaf').name, 'rug');
});

test('the ciggy+molly pair exists', () => {
  assert.equal(starters.pairs['ciggy+molly'].cuddles[0].h, 90);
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

test('resolvePose: pick chooses from the list, wraps, and falls back like a single pose', () => {
  const photos = { poses: { a: { file: 'a.png', h: 10 }, b: { file: 'b.png', h: 20 }, c: { file: 'c.png', h: 30 } }, states: { sit: ['a', 'b'], walk: 'c' } };
  assert.equal(resolvePose(photos, 'sit', 1).name, 'b');
  assert.equal(resolvePose(photos, 'sit', 5).name, 'b');   // 5 % 2
  assert.equal(resolvePose(photos, 'sit', -1).name, 'b');
  assert.equal(resolvePose(photos, 'sit', NaN).name, 'a');
  assert.equal(resolvePose(photos, 'walk', 7).name, 'c');  // string state
  assert.equal(resolvePose(photos, 'sleep', 1).name, 'b'); // borrows the sit list
  assert.deepEqual(poseList(photos, 'sleep'), ['a', 'b']);
  assert.equal(metrics('photo', { photos }, 'sit', 'M', 1).height, 20 * SIZE.M.photo);
});
