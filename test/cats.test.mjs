import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
const { appFile, overlayCat, listCat } = createRequire(import.meta.url)('../src/main/cats.js');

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
