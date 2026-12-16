import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

test('an unsafe path is reported once, with no extra "missing file" for the same entry', () => {
  const cat = { name: 'U', pixel: {}, photos: { poses: { sit: { file: '../x.png', h: 100 }, walk: { file: 'photos/walk/00.png', h: 90, frames: ['photos/walk/00.png', 'C:/evil.png'] } }, states: {} } };
  const r = validateCatDir(make('once', cat, ['photos/walk/00.png']));
  assert.equal(r.errors.filter(e => e.includes('../x.png') || e.includes('x.png')).length, 0, r.errors.join(' | '));
  assert.equal(r.errors.filter(e => e.startsWith('cat.json: pose sit')).length, 1);
  assert.equal(r.errors.filter(e => e.includes('pose walk')).length, 1, r.errors.join(' | '));
  assert.ok(!r.errors.some(e => e.includes('does not exist')), r.errors.join(' | '));
});

test('a link (junction or symlink) whose real path leaves the cat folder is an error', t => {
  const outside = path.join(tmp, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'sit.png'), 'x');
  const dir = make('linked', good);
  try { fs.symlinkSync(outside, path.join(dir, 'photos'), 'junction'); } catch (e) { t.skip(`cannot create a link here: ${e.code}`); return; }
  const r = validateCatDir(dir);
  assert.deepEqual(r.errors, ['pose sit: file "photos/sit.png" is a link to a file outside the cat folder']);
  // a link that stays inside the cat folder is fine
  const dir2 = make('inner', good, ['real/sit.png']);
  fs.symlinkSync(path.join(dir2, 'real'), path.join(dir2, 'photos'), 'junction');
  assert.deepEqual(validateCatDir(dir2).errors, []);
});

test('the command line: exit code from process.exitCode, and a differently written script path still runs main', () => {
  const script = fileURLToPath(new URL('../tools/validate_cat.mjs', import.meta.url));
  // the folders upper-cased (the same file on Windows; the file name itself is left alone)
  const odd = process.platform === 'win32' ? path.join(path.dirname(script).toUpperCase(), path.basename(script)) : script;
  const okDir = make('cli-ok', good, ['photos/sit.png']);
  const ok = spawnSync(process.execPath, [odd, okDir], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^OK cli-ok: 1 poses, 1 states/m);
  const bad = spawnSync(process.execPath, [odd, make('cli-bad', good)], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^FAILED cli-bad: 1 problem$/m);
  assert.equal(spawnSync(process.execPath, [odd], { encoding: 'utf8' }).status, 2);
});

const listCat = (sitList, extraPoses = {}) => ({ name: 'Lister', photos: { poses: { a: sit, b: sit, ...extraPoses }, states: { sit: sitList } } });

test('a state may list several poses', () => {
  const r = validateCatDir(make('lister', listCat(['a', 'b']), ['photos/sit.png']));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.summary, { poses: 2, states: 1 });
});

test('an unknown name in a list is one error naming it', () => {
  const r = validateCatDir(make('lister', listCat(['a', 'ghost']), ['photos/sit.png']));
  assert.equal(r.errors.length, 1);
  assert.ok(r.errors[0].includes('state sit') && r.errors[0].includes('"ghost"'));
});

test('a list of more than 16 poses is a warning', () => {
  const poses = {};
  const names = [];
  for (let i = 0; i < 17; i++) { poses[`p${i}`] = sit; names.push(`p${i}`); }
  const r = validateCatDir(make('lister', listCat(names, poses), ['photos/sit.png']));
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.includes('state sit: lists 17 poses; only the first 16 are used'));
});

test('a state that is neither a string nor a list is an error', () => {
  const r = validateCatDir(make('lister', listCat(5), ['photos/sit.png']));
  assert.ok(r.errors.some(e => e.includes('state sit')));
  const r2 = validateCatDir(make('lister2', listCat(['a', 7]), ['photos/sit.png']));
  assert.ok(r2.errors.some(e => e.includes('state sit')));
});

test('an empty list for a state is a warning (the loader drops it)', () => {
  const r = validateCatDir(make('emptylist', { ...good, photos: { poses: { sit }, states: { sit: 'sit', walk: [] } } }, ['photos/sit.png']));
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some(w => /walk/.test(w) && /empty/.test(w)), r.warnings.join('|'));
});

test('validatecat: unknown personality warns', () => {
  const ok = validateCatDir(make('p-ok', { ...good, traits: { personality: 'clingy' } }, ['photos/sit.png']));
  assert.deepEqual(ok.warnings, []);
  const none = validateCatDir(make('p-none', { ...good, traits: { likesHeights: true } }, ['photos/sit.png']));
  assert.deepEqual(none.warnings, []);
  for (const bad of ['sleepy', 'LAZY', 5, null]) {
    const r = validateCatDir(make(`p-${String(bad).toLowerCase()}`, { ...good, traits: { personality: bad } }, ['photos/sit.png']));
    assert.deepEqual(r.errors, []);
    assert.equal(r.warnings.length, 1, String(bad));
    assert.match(r.warnings[0], /personality/);
    assert.match(r.warnings[0], /balanced, lazy, zoomies, shy, clingy, curious/);
  }
});
