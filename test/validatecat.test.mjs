import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateCatDir } from '../tools/validate_cat.mjs';

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'validatecat-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const make = (id, json, files = []) => {
  const dir = path.join(tmp, id);
  fs.mkdirSync(dir, { recursive: true });
  if (json !== undefined) fs.writeFileSync(path.join(dir, 'cat.json'), typeof json === 'string' ? json : JSON.stringify(json));
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x'); }
  return dir;
};
const sit = { file: 'photos/sit.png', h: 100, facing: 0 };
const good = { schemaVersion: 1, name: 'Testy', pixel: { pattern: 'solid' }, photos: { poses: { sit }, states: { sit: 'sit' } } };

test('a complete cat passes with a count', () => {
  const r = validateCatDir(make('testy', good, ['photos/sit.png']));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.summary, { poses: 1, states: 1 });
});

test('a cat without photos passes with warnings', () => {
  const r = validateCatDir(make('plain', { name: 'Plain', extra: 1 }));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 3);
  assert.ok(r.warnings.some(w => w.includes('"extra"')));
  assert.ok(r.warnings.some(w => w.includes('"pixel"')));
});

test('bad folder names and reserved ids are errors', () => {
  assert.ok(validateCatDir(make('Bad Name', good, ['photos/sit.png'])).errors[0].includes('not a valid cat id'));
  assert.ok(validateCatDir(make('molly', good, ['photos/sit.png'])).errors[0].includes('built-in'));
  assert.ok(validateCatDir(make('a'.repeat(25), good, ['photos/sit.png'])).errors[0].includes('at most 24'));
});

test('missing folder, missing or broken cat.json', () => {
  assert.ok(validateCatDir(path.join(tmp, 'nope')).errors[0].includes('not a folder'));
  assert.ok(validateCatDir(make('empty', undefined)).errors[0].includes('cat.json is missing'));
  assert.ok(validateCatDir(make('broken', '{nope')).errors[0].includes('not valid JSON'));
  assert.ok(validateCatDir(make('arr', '[]')).errors[0].includes('JSON object'));
});

test('a missing name is an error', () => {
  const r = validateCatDir(make('noname', { photos: good.photos }, ['photos/sit.png']));
  assert.ok(r.errors.some(e => e.includes('name is required')));
});

test('missing pose and frame files are errors', () => {
  const cat = { name: 'Gappy', photos: { poses: { sit, roll: { file: 'photos/roll/00.png', h: 70, facing: 1, fps: 8, frames: ['photos/roll/00.png', 'photos/roll/01.png'] } }, states: { sit: 'sit', bellyroll: 'roll' } } };
  const r = validateCatDir(make('gappy', cat, ['photos/sit.png', 'photos/roll/00.png']));
  assert.deepEqual(r.errors, ['pose roll: frame "photos/roll/01.png" does not exist in the cat folder']);
  const r2 = validateCatDir(make('gappy2', cat, ['photos/roll/00.png', 'photos/roll/01.png']));
  assert.deepEqual(r2.errors, ['pose sit: file "photos/sit.png" does not exist in the cat folder']);
});

test('a state naming a missing pose is an error; an unknown state is a warning', () => {
  const cat = { name: 'S', pixel: {}, photos: { poses: { sit }, states: { sit: 'sit', loaf: 'lie', zoom: 'sit' } } };
  const r = validateCatDir(make('states', cat, ['photos/sit.png']));
  assert.deepEqual(r.errors, ['state loaf: names the pose "lie", which is not in photos.poses']);
  assert.ok(r.warnings.some(w => w.includes('"zoom"')));
});

test('unsafe paths and bad heights come through from normalizeCat', () => {
  const cat = { name: 'U', pixel: {}, photos: { poses: { sit: { file: '../x.png', h: 100 }, lie: { file: 'photos/lie.png', h: 0 } }, states: {} } };
  const r = validateCatDir(make('unsafe', cat, ['photos/lie.png']));
  assert.ok(r.errors.some(e => e.includes('pose sit: unsafe file path')));
  assert.ok(r.errors.some(e => e.includes('pose lie: bad height')));
});

test('no sit state warns, no states warns', () => {
  const cat = { name: 'N', pixel: {}, photos: { poses: { walk: { ...sit, file: 'photos/walk.png' } }, states: { walk: 'walk' } } };
  assert.ok(validateCatDir(make('nosit', cat, ['photos/walk.png'])).warnings.some(w => w.includes('"sit" state')));
  const cat2 = { name: 'N', pixel: {}, photos: { poses: { sit }, states: undefined } };
  assert.ok(validateCatDir(make('nostates', cat2, ['photos/sit.png'])).warnings.some(w => w.includes('no "states"')));
});

test('a cat.json with a UTF-8 BOM is read like any other', () => {
  const r = validateCatDir(make('bommy', '\uFEFF' + JSON.stringify(good), ['photos/sit.png']));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.summary, { poses: 1, states: 1 });
});

test('a pose height past 600 px is an error', () => {
  const cat = { ...good, photos: { poses: { sit: { ...sit, h: 1100 } }, states: { sit: 'sit' } } };
  const r = validateCatDir(make('giant', cat, ['photos/sit.png']));
  assert.ok(r.errors.some(e => e.includes('pose sit: bad height 1100 (use 16 to 600)')), r.errors.join(' | '));
});
