import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { ensureKit, appFile, overlayCat, listCat } = createRequire(import.meta.url)('../src/main/cats.js');

const ROOT = path.resolve('/apps/DesktopPet');
const USER = path.resolve('/data/DesktopPet/cats');
const file = url => appFile(url, ROOT, USER);

test('appFile: app files come from the app folder, whatever their type', () => {
  assert.equal(file('app://pet/src/renderer/overlay.html'), path.join(ROOT, 'src', 'renderer', 'overlay.html'));
  assert.equal(file('app://pet/src/renderer/overlay.mjs'), path.join(ROOT, 'src', 'renderer', 'overlay.mjs'));
  assert.equal(file('app://pet/assets/cats/molly/photos/sit.png'), path.join(ROOT, 'assets', 'cats', 'molly', 'photos', 'sit.png'));
});

test('appFile: the query (a picture\'s revision) is ignored', () => {
  assert.equal(file('app://pet/usercats/pumpkin/photos/sit.png?r=k3x9'), path.join(USER, 'pumpkin', 'photos', 'sit.png'));
  assert.equal(file('app://pet/assets/cats/molly/photos/walk.png?r=1'), path.join(ROOT, 'assets', 'cats', 'molly', 'photos', 'walk.png'));
  assert.equal(file('app://pet/usercats/my%20cat/photos/sit%201.png?r=2'), path.join(USER, 'my cat', 'photos', 'sit 1.png'));
});

test('appFile: user cat folders serve pictures only', () => {
  for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif', 'PNG', 'JpG']) {
    assert.equal(file(`app://pet/usercats/pk/photos/sit.${ext}`), path.join(USER, 'pk', 'photos', `sit.${ext}`), ext);
  }
  for (const rel of ['pk/cat.json', 'pk/evil.mjs', 'pk/evil.js', 'pk/page.html', 'pk/notes.txt', 'pk/photos', 'pk/', 'pk/sit.png.mjs', 'pk/sit']) {
    assert.equal(file(`app://pet/usercats/${rel}`), null, rel);
  }
});

test('appFile: nothing outside the two folders, and a bad URL is a 404', () => {
  // Plain dot segments are resolved by the URL parser: this names the app's own /secret.png.
  assert.equal(file('app://pet/usercats/../../secret.png'), path.join(ROOT, 'secret.png'));
  assert.equal(file('app://pet/usercats/..%2F..%2Fsecret.png'), null);
  assert.equal(file('app://pet/..%2F..%2Fwindows%2Fwin.ini'), null);
  assert.equal(file('app://pet/'), null);
  assert.equal(file('app://pet/usercats/%E0%A4%A.png'), null);
});

test('overlayCat and listCat carry the revision; overlays get no folder path', () => {
  const cat = { id: 'pk', name: 'Pk', pixel: {}, photos: null, baseUrl: 'app://pet/usercats/pk/', rev: 'abc', traits: {}, source: 'user', dir: 'C:/cats/pk' };
  assert.equal(overlayCat(cat).rev, 'abc');
  assert.equal('dir' in overlayCat(cat), false);
  assert.equal(listCat(cat).rev, 'abc');
  assert.equal(listCat(cat).dir, 'C:/cats/pk');
});

test('ensureKit, packaged: the shipped kit plus catdef.mjs from the app itself, never a stale shipped copy', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'));
  try {
    const put = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const app = path.join(tmp, 'app.asar'), shipped = path.join(tmp, 'resources', 'kit'), kit = path.join(tmp, 'kit');
    put(path.join(app, 'src', 'renderer', 'logic', 'catdef.mjs'), 'export const MAX_SHOWN = 6;');
    put(path.join(shipped, 'make_cutout.py'), 'py');
    put(path.join(shipped, 'ADD_A_CAT.md'), 'guide');
    put(path.join(shipped, 'catdef.mjs'), 'an old copy');
    assert.deepEqual(ensureKit(kit, app, shipped).errors, []);
    assert.deepEqual(fs.readdirSync(kit).filter(n => !n.startsWith('.')).sort(), ['ADD_A_CAT.md', 'catdef.mjs', 'make_cutout.py']);
    assert.equal(fs.readFileSync(path.join(kit, 'catdef.mjs'), 'utf8'), 'export const MAX_SHOWN = 6;');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('ensureKit: copies a kit file only when the source changed, so edits survive; reports files it cannot copy', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'));
  try {
    const app = path.join(tmp, 'app');
    const kit = path.join(tmp, 'kit');
    const put = (rel, text) => { const p = path.join(app, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
    put('tools/make_cutout.py', 'v1');
    put('tools/requirements.txt', 'rembg');
    put('docs/ADD_A_CAT.md', 'guide v1');
    const first = ensureKit(kit, app, null);
    assert.deepEqual(first, { dir: kit, errors: [] });
    assert.equal(fs.readFileSync(path.join(kit, 'make_cutout.py'), 'utf8'), 'v1');
    assert.equal(fs.readFileSync(path.join(kit, 'ADD_A_CAT.md'), 'utf8'), 'guide v1');

    fs.writeFileSync(path.join(kit, 'ADD_A_CAT.md'), 'my own notes, much longer than the original text');
    fs.writeFileSync(path.join(kit, 'make_cutout.py'), 'edited');
    assert.deepEqual(ensureKit(kit, app, null).errors, []);
    assert.equal(fs.readFileSync(path.join(kit, 'ADD_A_CAT.md'), 'utf8'), 'my own notes, much longer than the original text', 'an edit is kept while the source is unchanged');
    assert.equal(fs.readFileSync(path.join(kit, 'make_cutout.py'), 'utf8'), 'edited');

    put('tools/make_cutout.py', 'v2 is different');            // the source changed (size)
    const t = new Date(2031, 0, 1);
    fs.utimesSync(put('docs/ADD_A_CAT.md', 'guide v1'), t, t);  // same size, newer time
    ensureKit(kit, app, null);
    assert.equal(fs.readFileSync(path.join(kit, 'make_cutout.py'), 'utf8'), 'v2 is different');
    assert.equal(fs.readFileSync(path.join(kit, 'ADD_A_CAT.md'), 'utf8'), 'guide v1');

    fs.rmSync(path.join(kit, 'requirements.txt'));               // a deleted kit file comes back
    ensureKit(kit, app, null);
    assert.equal(fs.readFileSync(path.join(kit, 'requirements.txt'), 'utf8'), 'rembg');

    // a copy that fails is reported (the destination is a folder here), the rest still copied
    put('tools/zzz.py', 'z');
    fs.mkdirSync(path.join(kit, 'zzz.py'));
    const bad = ensureKit(kit, app, null);
    assert.equal(bad.errors.length, 1);
    assert.match(bad.errors[0], /^zzz[.]py: /);
    assert.equal(fs.readFileSync(path.join(kit, 'make_cutout.py'), 'utf8'), 'v2 is different');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('ensureKit: build_cat_model.py (a maintainer tool for the 3D model) is never put in a user\'s kit', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'));
  try {
    const put = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const app = path.join(tmp, 'app'), kit = path.join(tmp, 'kit'), shipped = path.join(tmp, 'resources', 'kit');
    put(path.join(app, 'tools', 'make_cutout.py'), 'a');
    put(path.join(app, 'tools', 'build_cat_model.py'), 'b');
    put(path.join(app, 'tools', 'requirements.txt'), 'r');
    put(path.join(app, 'tools', 'validate_cat.mjs'), 'v');
    put(path.join(app, 'src', 'renderer', 'logic', 'catdef.mjs'), 'c');
    put(path.join(app, 'docs', 'ADD_A_CAT.md'), 'g');
    ensureKit(kit, app, null);
    const names = fs.readdirSync(kit).filter(n => !n.startsWith('.')).sort();
    assert.deepEqual(names, ['ADD_A_CAT.md', 'catdef.mjs', 'make_cutout.py', 'requirements.txt', 'validate_cat.mjs']);
    // and a packaged kit that somehow holds it does not pass it on
    put(path.join(shipped, 'build_cat_model.py'), 'b'); put(path.join(shipped, 'make_cutout.py'), 'a');
    const kit2 = path.join(tmp, 'kit2');
    ensureKit(kit2, path.join(tmp, 'app.asar'), shipped);
    assert.ok(!fs.existsSync(path.join(kit2, 'build_cat_model.py')));
    assert.ok(fs.existsSync(path.join(kit2, 'make_cutout.py')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
