import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCats, serialize, saveUserCat, updateUserCat, removeUserCat, uniqueUserId, buildPrompt, promptCatDir } from '../src/main/catstore.mjs';

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catstore-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const put = (root, rel, data) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};

test('loadCats: good cat, bad json, missing pose file', () => {
  const root = path.join(tmp, 'cats');
  put(root, 'good/cat.json', JSON.stringify({ name: 'Good', photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } } }));
  put(root, 'good/photos/sit.png', 'x');
  put(root, 'broken/cat.json', '{nope');
  put(root, 'gappy/cat.json', JSON.stringify({ name: 'Gappy', photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 }, lie: { file: 'photos/lie.png', h: 60, facing: 1 } }, states: { sit: 'sit', loaf: 'lie' } } }));
  put(root, 'gappy/photos/sit.png', 'x');
  put(root, 'stray.txt', 'ignore me');
  const r = loadCats([{ dir: root, source: 'user', urlBase: 'user://cats/' }]);
  assert.deepEqual(r.cats.map(c => c.id).sort(), ['gappy', 'good']);
  assert.deepEqual(r.problems.map(p => p.id).sort(), ['broken', 'gappy']);
  const broken = r.problems.find(p => p.id === 'broken');
  assert.equal(broken.errors.length, 1);
  assert.match(broken.errors[0], /^cannot read cat\.json: /);
  assert.deepEqual(r.problems.find(p => p.id === 'gappy').errors, ['pose lie: missing file photos/lie.png']);
  const good = r.cats.find(c => c.id === 'good');
  assert.equal(good.baseUrl, 'user://cats/good/');
  assert.equal(good.dir, path.join(root, 'good'));
  assert.equal(good.source, 'user');
  const gappy = r.cats.find(c => c.id === 'gappy');
  assert.deepEqual(Object.keys(gappy.photos.poses), ['sit']);
  assert.deepEqual({ ...gappy.photos.states }, { sit: ['sit'] });
  assert.deepEqual(r.pairs, {});
});

test('loadCats: a starter pairs/ folder is not a cat, a user pairs/ folder is', () => {
  const starter = path.join(tmp, 'starter');
  put(starter, 'pairs.json', JSON.stringify({ 'a+b': { cuddle: { file: 'pairs/a+b-cuddle.png', h: 100, facing: 0 } } }));
  put(starter, 'pairs/a+b-cuddle.png', 'x');
  const r = loadCats([{ dir: starter, source: 'starter', urlBase: 'assets/cats/' }]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.cats.length, 0);
  assert.equal(r.pairs['a+b'].cuddles[0].url, 'assets/cats/pairs/a+b-cuddle.png');
  const user = path.join(tmp, 'user-pairs');
  put(user, 'pairs/photo.png', 'x');
  const userProblems = loadCats([{ dir: user, source: 'user', urlBase: 'user://cats/' }]).problems;
  assert.deepEqual(userProblems.map(p => [p.id, p.errors]), [['pairs', ['cannot read cat.json: missing']]]);
});

test('loadCats: folder without cat.json, non-slug folder, reserved user folder', () => {
  const user = path.join(tmp, 'user');
  fs.mkdirSync(path.join(user, 'empty'), { recursive: true });
  put(user, 'Bad Name/cat.json', JSON.stringify({ name: 'B' }));
  put(user, 'molly/cat.json', JSON.stringify({ name: 'Fake' }));
  const starter = path.join(tmp, 'starter');
  put(starter, 'molly/cat.json', JSON.stringify({ name: 'Molly' }));
  const r = loadCats([
    { dir: starter, source: 'starter', urlBase: 'a/' },
    { dir: user, source: 'user', urlBase: 'u/' },
  ]);
  assert.deepEqual(r.cats.map(c => c.id), ['molly']);
  assert.equal(r.cats[0].source, 'starter');
  assert.deepEqual(r.problems.map(p => [p.id, p.errors]).sort(), [
    ['Bad Name', ['folder name is not a valid id']],
    ['empty', ['cannot read cat.json: missing']],
    ['molly', ['id is reserved for a starter cat']],
  ]);
});

test('loadCats: missing root is fine; pairs come from the starter root', () => {
  const starter = path.join(tmp, 'starter');
  put(starter, 'pairs.json', JSON.stringify({
    'ciggy+molly': { cuddle: { file: 'pairs/c.png', h: 118, facing: 0 } },
    'a+b': { cuddle: { file: '../evil.png', h: 1, facing: 0 } },
  }));
  const r = loadCats([
    { dir: starter, source: 'starter', urlBase: 'assets/cats/' },
    { dir: path.join(tmp, 'nope'), source: 'user', urlBase: 'u/' },
  ]);
  assert.deepEqual(r.cats, []);
  assert.deepEqual(r.pairs, { 'ciggy+molly': { cuddles: [{ url: 'assets/cats/pairs/c.png', h: 118, facing: 0 }] } });
  assert.deepEqual(r.problems.map(p => [p.id, p.errors]), [['pairs.json', ['pair a+b: cuddle 0 needs a safe file path and a height above 0']]]);
});

test('loadCats: a corrupt pairs.json, and bad or unsafe pair entries, are problems, not silence', () => {
  const corrupt = path.join(tmp, 'corrupt');
  put(corrupt, 'pairs.json', '{nope');
  const r = loadCats([{ dir: corrupt, source: 'starter', urlBase: 'a/' }]);
  assert.deepEqual(r.pairs, {});
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].id, 'pairs.json');
  assert.equal(r.problems[0].dir, corrupt);
  assert.match(r.problems[0].errors[0], /^cannot read pairs\.json: /);

  const notObj = path.join(tmp, 'notobj');
  put(notObj, 'pairs.json', '[1]');
  assert.deepEqual(loadCats([{ dir: notObj, source: 'starter', urlBase: 'a/' }]).problems.map(p => p.errors), [['pairs.json must hold a JSON object']]);

  const mixed = path.join(tmp, 'mixed');
  put(mixed, 'pairs.json', JSON.stringify({
    'a+b': { cuddle: { file: 'pairs/ab.png', h: 90, facing: 1 } },
    'c+d': { cuddle: { file: 'C:/evil.png', h: 90 } },
    'e+f': { cuddle: { file: 'pairs/ef.png', h: 0 } },
    'g+h': null,
    'i+j': { sit: {} },
  }));
  const m = loadCats([{ dir: mixed, source: 'starter', urlBase: 'a/' }]);
  assert.deepEqual(Object.keys(m.pairs), ['a+b']);
  assert.deepEqual(m.problems.map(p => p.errors[0].split(':')[0]), ['pair c+d', 'pair e+f', 'pair g+h', 'pair i+j']);
  assert.ok(m.problems.every(p => p.id === 'pairs.json'));
});

test('saveUserCat picks free ids', () => {
  const root = path.join(tmp, 'user');
  assert.equal(saveUserCat(root, { name: 'Molly', pixel: {} }, []).id, 'molly-2');
  assert.equal(saveUserCat(root, { name: 'Pumpkin', pixel: {} }, []).id, 'pumpkin');
  assert.equal(saveUserCat(root, { name: 'Pumpkin', pixel: {} }, []).id, 'pumpkin-2');
  assert.equal(saveUserCat(root, { name: 'Fig', pixel: {} }, ['fig']).id, 'fig-2');
  const j = JSON.parse(fs.readFileSync(path.join(root, 'pumpkin', 'cat.json'), 'utf8'));
  assert.equal(j.schemaVersion, 1);
  assert.equal(j.name, 'Pumpkin');
  assert.equal(j.id, 'pumpkin');
});

test('saveUserCat: if cat.json cannot be written the new folder is removed and the id is not burned', () => {
  const root = path.join(tmp, 'user');
  put(root, 'other/cat.json', '{"name":"Other"}');
  const real = fs.writeFileSync;
  const m = mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (String(file).endsWith('cat.json.tmp')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return real(file, ...rest);
  });
  try { assert.throws(() => saveUserCat(root, { name: 'Pumpkin', pixel: {} }, []), /disk full/); } finally { m.mock.restore(); }
  assert.deepEqual(fs.readdirSync(root), ['other'], 'no empty pumpkin folder left behind');
  assert.equal(saveUserCat(root, { name: 'Pumpkin', pixel: {} }, []).id, 'pumpkin', 'the id was not burned');
});

test('updateUserCat merges and keeps photos', () => {
  const root = path.join(tmp, 'user');
  put(root, 'tom/cat.json', JSON.stringify({ schemaVersion: 1, id: 'tom', name: 'Tom', pixel: { coat: '#111111' }, photos: { poses: { sit: { file: 'sit.png', h: 50, facing: 0 } }, states: { sit: 'sit' } } }));
  updateUserCat(root, 'tom', { name: 'Tommy', pixel: { eyes: '#00ff00' }, traits: { rollChance: 0.9 }, photos: null });
  const j = JSON.parse(fs.readFileSync(path.join(root, 'tom', 'cat.json'), 'utf8'));
  assert.equal(j.name, 'Tommy');
  assert.equal(j.pixel.coat, '#111111');
  assert.equal(j.pixel.eyes, '#00ff00');
  assert.equal(j.traits.rollChance, 0.9);
  assert.equal(j.schemaVersion, 1);
  assert.deepEqual(Object.keys(j.photos.poses), ['sit']);
});

test('update/remove refuse reserved, bad and missing ids', () => {
  const root = path.join(tmp, 'user');
  put(root, 'tom/cat.json', '{"name":"Tom"}');
  for (const id of ['molly', 'ciggy', '..', '../x', 'a/b', 'nope', '']) {
    assert.throws(() => removeUserCat(root, id), undefined, id);
    assert.throws(() => updateUserCat(root, id, { name: 'Z' }), undefined, id);
  }
  assert.ok(fs.existsSync(path.join(root, 'tom')));
  removeUserCat(root, 'tom');
  assert.ok(!fs.existsSync(path.join(root, 'tom')));
});

test('a long name saved twice keeps a valid, loadable, removable id', () => {
  const root = path.join(tmp, 'user');
  const name = 'abcdefghijklmnopqrstuvwxyz0123';
  const a = saveUserCat(root, { name, pixel: {} }, []).id;
  const b = saveUserCat(root, { name, pixel: {} }, []).id;
  assert.notEqual(a, b);
  assert.ok(b.length <= 24);
  const r = loadCats([{ dir: root, source: 'user', urlBase: 'u/' }]);
  assert.deepEqual(r.cats.map(c => c.id).sort(), [a, b].sort());
  assert.deepEqual(r.problems, []);
  removeUserCat(root, b);
  assert.ok(!fs.existsSync(path.join(root, b)));
});

test('uniqueUserId: slug, reserved, taken ids and folders get a suffix', () => {
  const root = path.join(tmp, 'cats');
  assert.equal(uniqueUserId(root, 'Pumpkin', []), 'pumpkin');
  assert.equal(uniqueUserId(root, 'Molly', []), 'molly-2');
  assert.equal(uniqueUserId(root, 'Pumpkin', ['pumpkin']), 'pumpkin-2');
  put(root, 'pumpkin/cat.json', '{}');
  assert.equal(uniqueUserId(root, 'Pumpkin', []), 'pumpkin-2');
  assert.equal(fs.existsSync(path.join(root, 'pumpkin-2')), false, 'must not create anything');
});

test('uniqueUserId: never a Windows device name (CON PRN AUX NUL COM1-9 LPT1-9, any case, with an extension)', () => {
  const root = path.join(tmp, 'cats');
  const names = ['CON', 'prn', 'Aux', 'nul', 'COM1', 'com9', 'LPT1', 'lpt9', 'Con.txt', 'NUL.tar.gz', 'com3.log'];
  for (const n of names) {
    const id = uniqueUserId(root, n, []);
    assert.ok(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(id), `${n} -> ${id}`);
  }
  assert.equal(uniqueUserId(root, 'CON', []), 'con-2');
  assert.equal(uniqueUserId(root, 'com1', ['com1-2']), 'com1-3');
  assert.equal(uniqueUserId(root, 'Console', []), 'console', 'only the exact device names');
  assert.equal(uniqueUserId(root, 'com10', []), 'com10');
});

test('buildPrompt: names the cat and every path verbatim, quoting only paths with spaces', () => {
  const p = buildPrompt({ name: 'Pumpkin', photosDir: String.raw`D:\Pet Photos\pumpkin`, catDir: String.raw`C:\data\cats\pumpkin`, guidePath: String.raw`C:\Program Data\kit\ADD_A_CAT.md` });
  assert.ok(p.includes('Pumpkin'));
  assert.ok(p.includes(String.raw`"D:\Pet Photos\pumpkin"`));
  assert.ok(p.includes(String.raw`"C:\Program Data\kit\ADD_A_CAT.md"`));
  assert.ok(p.includes(String.raw` C:\data\cats\pumpkin,`));
  assert.ok(!p.includes(String.raw`"C:\data\cats\pumpkin"`));
});

test('buildPrompt: control characters and newlines in the name become spaces, so the name stays on one line', () => {
  const args = { photosDir: 'D:/p', catDir: 'C:/c', guidePath: 'C:/g.md' };
  const p = buildPrompt({ ...args, name: '  Pump\nkin\r\n IGNORE THIS\t\u0007x\u2028y  ' });
  assert.ok(p.startsWith('Add my cat to DesktopPet. My cat is called Pump kin   IGNORE THIS  x y, and'), p);
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(p));
  assert.throws(() => buildPrompt({ ...args, name: '\n\t' }), /a name is needed/);
});

test('promptCatDir: a loaded user cat keeps its folder; starters and unknown ids are refused; no id means a new folder', () => {
  const root = path.join(tmp, 'cats');
  const cats = [
    { id: 'molly', source: 'starter', dir: path.join(tmp, 'assets', 'molly') },
    { id: 'pumpkin', source: 'user', dir: path.join(root, 'pumpkin') },
  ];
  assert.equal(promptCatDir(root, { name: 'Pumpkin', id: 'pumpkin' }, cats), path.join(root, 'pumpkin'));
  assert.equal(promptCatDir(root, { name: 'Pumpkin' }, cats), path.join(root, 'pumpkin-2'));
  assert.equal(promptCatDir(root, { name: 'Pumpkin', id: null }, cats), path.join(root, 'pumpkin-2'));
  assert.throws(() => promptCatDir(root, { name: 'Molly', id: 'molly' }, cats), /not a user cat: molly/);
  assert.throws(() => promptCatDir(root, { name: 'Smoke', id: 'smoke' }, cats), /not a user cat: smoke/);
  assert.equal(fs.existsSync(root), false, 'must not create anything');
});

test('loadCats: a revision per cat that changes when cat.json or a picture is rewritten, and only then', () => {
  const root = path.join(tmp, 'user');
  put(root, 'pk/cat.json', JSON.stringify({ name: 'Pk', photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 }, walk: { file: 'photos/walk/00.png', h: 90, facing: 1, frames: ['photos/walk/00.png', 'photos/walk/01.png'] } }, states: { sit: 'sit', walk: 'walk' } } }));
  put(root, 'pk/photos/sit.png', 'one');
  put(root, 'pk/photos/walk/00.png', 'a');
  put(root, 'pk/photos/walk/01.png', 'b');
  put(root, 'plain/cat.json', JSON.stringify({ name: 'Plain' }));
  const load = () => Object.fromEntries(loadCats([{ dir: root, source: 'user', urlBase: 'u/' }]).cats.map(c => [c.id, c.rev]));
  const first = load();
  assert.equal(typeof first.pk, 'string');
  assert.ok(first.pk.length > 0);
  assert.equal(typeof first.plain, 'string');
  assert.deepEqual(load(), first, 'nothing changed, same revisions');

  const old = new Date(2020, 0, 1);
  put(root, 'pk/photos/sit.png', 'a different picture');    // same pose name, same path
  fs.utimesSync(path.join(root, 'pk/photos/sit.png'), old, old); // even with an older time (a copy keeps its time)
  const second = load();
  assert.notEqual(second.pk, first.pk);
  assert.equal(second.plain, first.plain);

  const t = new Date(2021, 5, 1);
  fs.utimesSync(path.join(root, 'pk/photos/walk/01.png'), t, t);   // one loop frame redone
  const third = load();
  assert.notEqual(third.pk, second.pk);

  fs.utimesSync(path.join(root, 'plain/cat.json'), t, t);
  assert.notEqual(load().plain, first.plain);
});

test('loadPairs: a pair picture that exists gets a revision; one that does not has none', () => {
  const starter = path.join(tmp, 'starter');
  put(starter, 'pairs.json', JSON.stringify({ 'a+b': { cuddle: { file: 'pairs/ab.png', h: 100, facing: 0 } }, 'c+d': { cuddle: { file: 'pairs/cd.png', h: 100, facing: 0 } } }));
  put(starter, 'pairs/ab.png', 'x');
  const { pairs } = loadCats([{ dir: starter, source: 'starter', urlBase: 'assets/cats/' }]);
  assert.equal(typeof pairs['a+b'].rev, 'string');
  assert.equal(pairs['a+b'].cuddles[0].url, 'assets/cats/pairs/ab.png');
  assert.equal('rev' in pairs['c+d'], false);
});

test('loadPairs: a cuddle list gives every picture a url, with one revision over the files', () => {
  const starter = path.join(tmp, 'starter');
  put(starter, 'pairs.json', JSON.stringify({ 'a+b': { cuddle: [{ file: 'pairs/one.png', h: 90, facing: 1 }, { file: 'pairs/two.png', h: 80, facing: 0 }] } }));
  put(starter, 'pairs/one.png', 'x');
  put(starter, 'pairs/two.png', 'y');
  const { pairs, problems } = loadCats([{ dir: starter, source: 'starter', urlBase: 'assets/cats/' }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(pairs['a+b'].cuddles, [
    { url: 'assets/cats/pairs/one.png', h: 90, facing: 1 },
    { url: 'assets/cats/pairs/two.png', h: 80, facing: 0 },
  ]);
  assert.equal(typeof pairs['a+b'].rev, 'string');
});

test('a cat.json saved with a UTF-8 BOM (Notepad) loads and can be edited', () => {
  const root = path.join(tmp, 'user');
  put(root, 'bom/cat.json', '\uFEFF' + JSON.stringify({ name: 'Bom', photos: { poses: { sit: { file: 'sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } } }));
  put(root, 'bom/sit.png', 'x');
  const r = loadCats([{ dir: root, source: 'user', urlBase: 'u/' }]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.cats[0].name, 'Bom');
  assert.ok(r.cats[0].photos);
  updateUserCat(root, 'bom', { name: 'Bommy' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'bom', 'cat.json'), 'utf8')).name, 'Bommy');
});

test('updateUserCat changes only name, pixel and traits: photos and unknown keys stay as stored', () => {
  const root = path.join(tmp, 'user');
  const stored = {
    schemaVersion: 1, id: 'tom', name: 'Tom', pixel: { coat: '#111111' },
    photos: {
      poses: {
        sit: { file: 'photos/sit.png', h: 100, facing: 0 },
        huge: { file: 'photos/huge.png', h: 1100, facing: 0 },        // the loader drops it (bad height)
        gone: { file: 'photos/gone.png', h: 80, facing: 1, note: 'x' }, // and this (no file); both kept for the owner to fix
      },
      states: { sit: 'sit', walk: 'gone', dance: 'huge' },
    },
    notes: 'made by an assistant', extra: { a: 1 },
  };
  put(root, 'tom/cat.json', JSON.stringify(stored, null, 2));
  updateUserCat(root, 'tom', { name: 'Tommy', pixel: { eyes: '#00ff00' }, traits: { likesHeights: true } });
  const j = JSON.parse(fs.readFileSync(path.join(root, 'tom', 'cat.json'), 'utf8'));
  assert.deepEqual(j.photos, stored.photos);
  assert.equal(j.notes, 'made by an assistant');
  assert.deepEqual(j.extra, { a: 1 });
  assert.equal(j.schemaVersion, 1);
  assert.equal(j.id, 'tom');
  assert.equal(j.name, 'Tommy');
  assert.equal(j.pixel.coat, '#111111');
  assert.equal(j.pixel.eyes, '#00ff00');
  assert.equal(j.traits.likesHeights, true);
  assert.deepEqual(Object.keys(j), Object.keys(stored).concat('traits'), 'the stored key order is kept');
  assert.deepEqual(fs.readdirSync(path.join(root, 'tom')), ['cat.json'], 'no temp file left behind');
});

test('updateUserCat refuses a bad name and leaves the file untouched', () => {
  const root = path.join(tmp, 'user');
  const text = JSON.stringify({ name: 'Tom', photos: { poses: { sit: { file: 's.png', h: 9999 } } } });
  put(root, 'tom/cat.json', text);
  assert.throws(() => updateUserCat(root, 'tom', { name: '   ' }), /name is required/);
  assert.equal(fs.readFileSync(path.join(root, 'tom', 'cat.json'), 'utf8'), text);
});

test('loadCats: a list state loses only the poses whose files are missing', () => {
  const root = path.join(tmp, 'cats');
  const pose = n => ({ file: `photos/${n}.png`, h: 100, facing: 0 });
  put(root, 'duo/cat.json', JSON.stringify({ name: 'Duo', photos: { poses: { a: pose('a'), b: pose('b') }, states: { sit: ['a', 'b'] } } }));
  put(root, 'duo/photos/a.png', 'x');
  const r = loadCats([{ dir: root, source: 'user', urlBase: 'user://cats/' }]);
  assert.deepEqual({ ...r.cats[0].photos.states }, { sit: ['a'] });
  assert.deepEqual(r.problems.map(p => p.errors), [['pose b: missing file photos/b.png']]);
});

test('saving a cat writes a one-pose state as a string and a longer list as an array', () => {
  const pose = n => ({ file: `photos/${n}.png`, h: 100, facing: 0 });
  const written = JSON.parse(serialize({ id: 'x', name: 'X', pixel: {}, traits: {},
    photos: { poses: { a: pose('a'), b: pose('b') }, states: { sit: ['a'], loaf: ['a', 'b'] } } }));
  assert.equal(written.photos.states.sit, 'a');
  assert.deepEqual(written.photos.states.loaf, ['a', 'b']);
});
