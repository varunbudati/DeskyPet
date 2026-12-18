import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { freePoseName, checkPoseRequest, appendPose, POSE_STATES, MAX_POSES } from '../src/renderer/logic/addpose.mjs';
import { createRequire } from 'node:module';
import { addPhotoPose, pngInfo, loadCats, POSE_PNG } from '../src/main/catstore.mjs';
import { normalizeCat } from '../src/renderer/logic/catdef.mjs';

// A real (tiny) PNG: colour type 6 = RGBA, 4 = grey+alpha, 2 = RGB (no alpha), 0 = grey, 3 = palette; `depth` is the bit depth,
// idat: false leaves the pixel data out.
function makePng(w, h, colour = 6, { depth = 8, idat = true } = {}) {
  const crcTable = n => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; };
  const table = Array.from({ length: 256 }, (_, n) => crcTable(n));
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), cr = Buffer.alloc(4);
    len.writeUInt32BE(data.length); cr.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, cr]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = colour;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour] ?? 1;
  const raw = Buffer.alloc((Math.ceil(w * channels * depth / 8) + 1) * h);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    ...(colour === 3 ? [chunk('PLTE', Buffer.alloc(3))] : []), ...(idat ? [chunk('IDAT', zlib.deflateSync(raw))] : []), chunk('IEND', Buffer.alloc(0))]));
}

let tmp, root;
const writeCat = (id, obj) => { fs.mkdirSync(path.join(root, id), { recursive: true }); fs.writeFileSync(path.join(root, id, 'cat.json'), JSON.stringify(obj, null, 2)); };
const readCat = id => JSON.parse(fs.readFileSync(path.join(root, id, 'cat.json'), 'utf8'));
const req = (over = {}) => ({ name: 'sit', png: makePng(40, 50), height: 110, facing: 0, states: ['sit'], ...over });
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'addpose-')); root = path.join(tmp, 'cats'); fs.mkdirSync(root); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

test('freePoseName: the base, then base2, base3...', () => {
  assert.equal(freePoseName(null, 'sit'), 'sit');
  assert.equal(freePoseName({ sit: {} }, 'sit'), 'sit2');
  assert.equal(freePoseName({ sit: {}, sit2: {}, sit3: {} }, 'sit'), 'sit4');
  assert.equal(freePoseName({}, '../x y'), 'xy');
});

test('freePoseName skips a name that differs only in case', () => {
  assert.equal(freePoseName({ Sit: { file: 'photos/Sit.png' } }, 'sit'), 'sit2');
});

test('freePoseName skips a name whose file another pose uses', () => {
  assert.equal(freePoseName({ lying: { file: 'photos/sit.png' } }, 'sit'), 'sit2');
  assert.equal(freePoseName({ a: { file: 'photos/SIT.png' } }, 'sit'), 'sit2');
  assert.equal(freePoseName({ a: { frames: ['photos/x.png', 'photos/sit.png'] } }, 'sit'), 'sit2');
});

test('appendPose: a first photo creates photos; the state is written as a plain name', () => {
  const p = appendPose(undefined, { name: 'sit', h: 110, facing: 0, states: ['sit', 'pet'] });
  assert.deepEqual(p, { poses: { sit: { file: 'photos/sit.png', h: 110, facing: 0 } }, states: { sit: 'sit', pet: 'sit' } });
});

test('appendPose: appends to a state list (what it showed stays), a plain name becomes a list, no duplicates', () => {
  const before = { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 }, loaf: { file: 'photos/loaf.png', h: 60, facing: 1 } }, states: { sit: 'sit', loaf: ['loaf'] }, extra: 1 };
  const frozen = JSON.stringify(before);
  const after = appendPose(before, { name: 'sit2', h: 120, facing: -1, states: ['sit', 'loaf', 'sit'] });
  assert.equal(JSON.stringify(before), frozen, 'the input is not changed');
  assert.deepEqual(after.states, { sit: ['sit', 'sit2'], loaf: ['loaf', 'sit2'] });
  assert.deepEqual(after.poses.sit2, { file: 'photos/sit2.png', h: 120, facing: -1 });
  assert.equal(after.extra, 1);
  assert.deepEqual(appendPose(after, { name: 'sit2', h: 120, facing: -1, states: ['sit'] }).states.sit, ['sit', 'sit2'], 'not listed twice');
});

test('appendPose: a state with 16 photos is full', () => {
  const names = Array.from({ length: 16 }, (_, i) => `p${i}`);
  const photos = { poses: Object.fromEntries(names.map(n => [n, { file: `photos/${n}.png`, h: 100, facing: 0 }])), states: { sit: names } };
  assert.throws(() => appendPose(photos, { name: 'x', h: 100, facing: 0, states: ['sit'] }), /already has 16/);
});

test('checkPoseRequest: names, height, facing, behaviours', () => {
  assert.equal(checkPoseRequest(req(), {}).ok, true);
  for (const bad of ['', '../evil', 'a/b', 'a b', '__proto__', 'constructor', 'prototype', 'x'.repeat(33), 'a.png', 'a:b', 'CON', 'nul', 'Com1', 'lpt9', 5, null]) {
    assert.equal(checkPoseRequest(req({ name: bad }), {}).ok, false, `name ${JSON.stringify(bad)}`);
  }
  assert.match(checkPoseRequest(req(), { sit: {} }).error, /already exists/);
  assert.match(checkPoseRequest(req({ name: 'Sit' }), { sit: {} }).error, /already exists/, 'a file system that ignores case would clash');
  for (const bad of [15, 601, NaN, '100', undefined]) assert.equal(checkPoseRequest(req({ height: bad }), {}).ok, false, `height ${bad}`);
  assert.equal(checkPoseRequest(req({ height: 16 }), {}).ok, true);
  assert.equal(checkPoseRequest(req({ height: 600 }), {}).ok, true);
  for (const bad of [2, '1', undefined, 0.5]) assert.equal(checkPoseRequest(req({ facing: bad }), {}).ok, false);
  for (const bad of [[], 'sit', ['nope'], ['sit', 'nope'], undefined]) assert.equal(checkPoseRequest(req({ states: bad }), {}).ok, false);
  assert.equal(checkPoseRequest(req({ height: 110.4 }), {}).value.h, 110);
  const many = Object.fromEntries(Array.from({ length: MAX_POSES }, (_, i) => [`p${i}`, {}]));
  assert.match(checkPoseRequest(req(), many).error, /at most/);
  assert.ok(POSE_STATES.includes('sit') && POSE_STATES.includes('walk'));
});

test('pngInfo reads size and alpha from the header, and refuses anything else', () => {
  assert.deepEqual(pngInfo(makePng(30, 20, 6)), { width: 30, height: 20, alpha: true });
  assert.equal(pngInfo(makePng(30, 20, 4)).alpha, true);
  assert.equal(pngInfo(makePng(30, 20, 2)).alpha, false);
  assert.throws(() => pngInfo(new Uint8Array(100)), /not a PNG/);
  assert.throws(() => pngInfo(new TextEncoder().encode('GIF89a not a png at all, long enough to pass the length check')), /not a PNG/);
  assert.throws(() => pngInfo(makePng(5, 5).slice(0, 20)), /not a PNG/);
  const bad = makePng(30, 20); bad[20] ^= 1;   // a flipped bit in the width: the header's CRC no longer matches
  assert.throws(() => pngInfo(bad), /not a PNG/);
  assert.throws(() => pngInfo(makePng(30, 20).slice(0, -12)), /not a PNG/, 'cut off before IEND');
});

test('pngInfo: the colour type must go with the bit depth, and there must be pixel data', () => {
  for (const [colour, depth] of [[0, 1], [0, 16], [2, 8], [2, 16], [3, 1], [3, 8], [4, 8], [4, 16], [6, 8], [6, 16]]) assert.doesNotThrow(() => pngInfo(makePng(8, 8, colour, { depth })), `${colour}/${depth}`);
  for (const [colour, depth] of [[2, 4], [2, 1], [3, 16], [4, 4], [6, 1], [6, 2]]) assert.throws(() => pngInfo(makePng(8, 8, colour, { depth })), /not a PNG/, `${colour}/${depth}`);
  assert.throws(() => pngInfo(makePng(8, 8, 6, { idat: false })), /not a PNG/, 'no IDAT');
  assert.equal(pngInfo(makePng(30, 20, 6)).alpha, true, 'the existing result is unchanged');
});

const ID_CAT = () => writeCat('pumpkin', { schemaVersion: 1, name: 'Pumpkin', pixel: { coat: '#d9893a' }, mystery: { keep: 'me' },
  photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' }, spare: true } });
const photoFiles = id => { try { return fs.readdirSync(path.join(root, id, 'photos')).sort(); } catch { return null; } };

test('addPhotoPose: writes photos/<name>.png and appends to cat.json; loadCats then sees it', () => {
  ID_CAT();
  fs.mkdirSync(path.join(root, 'pumpkin', 'photos')); fs.writeFileSync(path.join(root, 'pumpkin', 'photos', 'sit.png'), makePng(10, 10));
  const r = addPhotoPose(root, 'pumpkin', req({ name: 'sit2', states: ['sit', 'loaf'], facing: 1 }));
  assert.deepEqual(r, { ok: true, pose: { name: 'sit2', file: 'photos/sit2.png', h: 110, facing: 1 } });
  assert.ok(fs.statSync(path.join(root, 'pumpkin', 'photos', 'sit2.png')).size > 30);
  const stored = readCat('pumpkin');
  assert.deepEqual(stored.photos.states, { sit: ['sit', 'sit2'], loaf: 'sit2' });
  assert.deepEqual(stored.photos.poses.sit2, { file: 'photos/sit2.png', h: 110, facing: 1 });
  const loaded = loadCats([{ dir: root, source: 'user', urlBase: 'u://' }]);
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual([...loaded.cats[0].photos.states.sit], ['sit', 'sit2']);
  assert.equal(photoFiles('pumpkin').some(f => f.endsWith('.tmp')), false);
});

test('addPhotoPose: the other cat.json keys are kept', () => {
  ID_CAT();
  addPhotoPose(root, 'pumpkin', req({ name: 'loaf', states: ['loaf'] }));
  const stored = readCat('pumpkin');
  assert.deepEqual(stored.mystery, { keep: 'me' });
  assert.equal(stored.photos.spare, true);
  assert.equal(stored.name, 'Pumpkin');
  assert.deepEqual(stored.pixel, { coat: '#d9893a' });
  assert.deepEqual(stored.photos.poses.sit, { file: 'photos/sit.png', h: 100, facing: 0 });
});

test('addPhotoPose: a cat with no photos yet gets her first', () => {
  writeCat('plain', { schemaVersion: 1, name: 'Plain', pixel: {} });
  const r = addPhotoPose(root, 'plain', req({ states: ['sit', 'walk'] }));
  assert.equal(r.ok, true);
  const stored = readCat('plain');
  assert.deepEqual(stored.photos.states, { sit: 'sit', walk: 'sit' });
  assert.equal(normalizeCat(stored, { id: 'plain', source: 'user' }).cat.photos.poses.sit.h, 110);
});

// Each refusal is its own case: a result { ok: false, why }, and nothing on disk changes.
const refusals = [
  ['a name with a path in it', { name: '../../evil' }, /name/],
  ['a name with a slash', { name: 'a/b' }, /name/],
  ['a name with a backslash', { name: 'a\\b' }, /name/],
  ['a Windows device name', { name: 'CON' }, /name/],
  ['a name that is a prototype key', { name: '__proto__' }, /name/],
  ['a name that is too long', { name: 'x'.repeat(33) }, /name/],
  ['a name that is taken (a pose)', { name: 'sit' }, /already/],
  ['a height below 16', { height: 15 }, /height/],
  ['a height above 600', { height: 601 }, /height/],
  ['a height that is not a number', { height: '100' }, /height/],
  ['a facing of 2', { facing: 2 }, /facing/],
  ['no behaviours', { states: [] }, /behaviour/],
  ['an unknown behaviour', { states: ['flying'] }, /behaviour/],
  ['no picture', { png: undefined }, /picture/],
  ['a picture sent as a string', { png: 'iVBORw0KGgo=' }, /picture/],
  ['a picture sent as a path', { png: 'C:\\Users\\x\\cat.png' }, /picture/],
  ['bytes that are not a PNG', { png: new Uint8Array(200) }, /PNG/],
  ['a PNG with no alpha channel', { png: makePng(30, 30, 2) }, /transparent/],
  ['a PNG under 8 px a side', { png: makePng(4, 30) }, /pixels a side/],
  ['a PNG over 2048 px a side', { png: makePng(POSE_PNG.maxSide + 1, 10) }, /pixels a side/],
  ['a PNG over 8 MB', { png: Object.assign(new Uint8Array(POSE_PNG.maxBytes + 1), makePng(10, 10)) }, /too big/],
  ['a PNG cut off before its end', { png: makePng(20, 20).slice(0, -12) }, /PNG/],
];
for (const [what, over, msg] of refusals) {
  test(`addPhotoPose refuses ${what}`, () => {
    writeCat('ok', { name: 'Ok', photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } } });
    const before = fs.readFileSync(path.join(root, 'ok', 'cat.json'), 'utf8');
    const r = addPhotoPose(root, 'ok', req({ name: 'fresh', ...over }));
    assert.equal(r.ok, false);
    assert.match(r.why, msg);
    assert.equal(fs.readFileSync(path.join(root, 'ok', 'cat.json'), 'utf8'), before);
    assert.equal(photoFiles('ok'), null, 'no photos folder made');
  });
}

test('addPhotoPose refuses a request that is not an object', () => {
  writeCat('ok', { name: 'Ok' });
  for (const bad of [null, undefined, 5, 'x', []]) assert.equal(addPhotoPose(root, 'ok', bad).ok, false);
  assert.equal(photoFiles('ok'), null);
});

test('addPhotoPose refuses starter cats, odd ids and missing cats', () => {
  writeCat('ok', { name: 'Ok' });
  for (const id of ['molly', 'ciggy', '../ok', 'ok/..', '', 'Ok', 'nope', null, 5]) {
    const r = addPhotoPose(root, id, req());
    assert.equal(r.ok, false, `id ${JSON.stringify(id)}`);
    assert.match(r.why, /user cat|no such/);
  }
  assert.equal(photoFiles('ok'), null);
});

test('addPhotoPose refuses a 61st pose', () => {
  const poses = Object.fromEntries(Array.from({ length: MAX_POSES }, (_, i) => [`p${i}`, { file: `photos/p${i}.png`, h: 100, facing: 0 }]));
  writeCat('ok', { name: 'Ok', photos: { poses, states: { sit: 'p0' } } });
  const r = addPhotoPose(root, 'ok', req({ name: 'one-more' }));
  assert.equal(r.ok, false);
  assert.match(r.why, /60 photo poses at most/);
  assert.equal(photoFiles('ok'), null);
});

test('addPhotoPose refuses a state that already holds 16 photos', () => {
  const names = Array.from({ length: 16 }, (_, i) => `p${i}`);
  writeCat('ok', { name: 'Ok', photos: { poses: Object.fromEntries(names.map(n => [n, { file: `photos/${n}.png`, h: 100, facing: 0 }])), states: { sit: names } } });
  const r = addPhotoPose(root, 'ok', req({ name: 'new', states: ['sit'] }));
  assert.equal(r.ok, false);
  assert.match(r.why, /already has 16/);
  assert.equal(photoFiles('ok'), null);
});

test('addPhotoPose: no overwrite of a picture that is already there', () => {
  writeCat('ok', { name: 'Ok' });
  fs.mkdirSync(path.join(root, 'ok', 'photos'));
  fs.writeFileSync(path.join(root, 'ok', 'photos', 'stray.png'), 'mine');
  const before = fs.readFileSync(path.join(root, 'ok', 'cat.json'), 'utf8');
  const r = addPhotoPose(root, 'ok', req({ name: 'stray', states: ['loaf'] }));
  assert.equal(r.ok, false);
  assert.match(r.why, /already/);
  assert.equal(fs.readFileSync(path.join(root, 'ok', 'photos', 'stray.png'), 'utf8'), 'mine');
  assert.equal(fs.readFileSync(path.join(root, 'ok', 'cat.json'), 'utf8'), before);
  // and a name that differs only in case does not replace it on a file system that ignores case
  assert.equal(addPhotoPose(root, 'ok', req({ name: 'STRAY', states: ['loaf'] })).ok, process.platform === 'win32' || process.platform === 'darwin' ? false : true);
});

test('addPhotoPose accepts a bare ArrayBuffer (as IPC may hand over)', () => {
  writeCat('ok', { name: 'Ok' });
  const png = makePng(20, 20);
  const r = addPhotoPose(root, 'ok', req({ png: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) }));
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(path.join(root, 'ok', 'photos', 'sit.png')));
});

test('addPhotoPose: the picture is removed again when cat.json cannot be written', () => {
  writeCat('ok', { name: 'Ok' });
  // make the cat.json rename fail: a directory where the temp file must go
  fs.mkdirSync(path.join(root, 'ok', 'cat.json.tmp'));
  const before = fs.readFileSync(path.join(root, 'ok', 'cat.json'), 'utf8');
  const r = addPhotoPose(root, 'ok', req({ name: 'loaf', states: ['loaf'] }));
  assert.equal(r.ok, false);
  assert.match(r.why, /could not save/);
  assert.equal(fs.existsSync(path.join(root, 'ok', 'photos', 'loaf.png')), false, 'the picture is removed again');
  assert.equal(fs.readFileSync(path.join(root, 'ok', 'cat.json'), 'utf8'), before);
});

test('addPhotoPose only writes inside the cat\'s own photos folder', () => {
  writeCat('ok', { name: 'Ok' });
  writeCat('other', { name: 'Other' });
  const extra = req({ name: 'fine', file: '../../other/cat.json', path: path.join(root, 'other', 'cat.json'), dir: root });
  assert.equal(addPhotoPose(root, 'ok', extra).ok, true);
  assert.deepEqual(photoFiles('ok'), ['fine.png']);
  assert.equal(photoFiles('other'), null);
  assert.equal(readCat('other').name, 'Other');
  assert.equal(JSON.stringify(readCat('ok')).includes('other'), false, 'caller fields never reach cat.json');
});

// ---- the IPC side: src/main/photopose.js ----
const requireCjs = createRequire(import.meta.url);
function ipcHarness(over = {}) {
  const { registerPhotoPose, CHANNELS } = requireCjs('../src/main/photopose.js');
  const appSender = { id: 'app' }, handlers = new Map(), reloads = [];
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const reg = registerPhotoPose({
    ipcMain, fromApp: e => e.sender === appSender, userRoot: root,
    reloadCats: async () => { reloads.push(1); return { cats: [], problems: [] }; },
    addPhotoPose, ...over,
  });
  return { handlers, reloads, appSender, reg, CHANNELS, call: (id, r, sender = appSender) => handlers.get('cats:addPhotoPose')({ sender }, id, r) };
}

test('cats:addPhotoPose: the app window adds a pose, the cat list is reloaded, the result comes back', async () => {
  writeCat('ok', { name: 'Ok' });
  const h = ipcHarness();
  assert.deepEqual(h.reg.channels, ['cats:addPhotoPose']);
  const r = await h.call('ok', req({ name: 'nap', states: ['sleep'] }));
  assert.deepEqual(r, { ok: true, pose: { name: 'nap', file: 'photos/nap.png', h: 110, facing: 0 } });
  assert.equal(h.reloads.length, 1);
  assert.ok(fs.existsSync(path.join(root, 'ok', 'photos', 'nap.png')));
});

test('cats:addPhotoPose: any other sender is refused and nothing is written', async () => {
  writeCat('ok', { name: 'Ok' });
  const h = ipcHarness();
  const r = await h.call('ok', req(), { id: 'overlay' });
  assert.deepEqual(r, { ok: false, why: 'not allowed' });
  assert.equal(photoFiles('ok'), null);
  assert.equal(h.reloads.length, 0);
});

test('cats:addPhotoPose: a refusal does not reload; odd arguments never throw', async () => {
  writeCat('ok', { name: 'Ok' });
  const h = ipcHarness();
  assert.equal((await h.call('ok', req({ height: 5 }))).ok, false);
  for (const [id, r] of [[5, req()], ['ok', null], [{ toString() { throw new Error('x'); } }, req()], ['ok', 'a path']]) {
    assert.equal((await h.call(id, r)).ok, false);
  }
  assert.equal(h.reloads.length, 0);
  assert.equal(photoFiles('ok'), null);
});

test('cats:addPhotoPose: a failed reload does not hide that the pose was saved', async () => {
  writeCat('ok', { name: 'Ok' });
  const h = ipcHarness({ reloadCats: async () => { throw new Error('boom'); } });
  const r = await h.call('ok', req());
  assert.equal(r.ok, true);
});

test('freePoseName reads hand-written file paths the way the file system does', () => {
  assert.equal(freePoseName({ a: { file: 'photos\\sit.png' } }, 'sit'), 'sit2');
  assert.equal(freePoseName({ a: { file: './photos/sit.png' } }, 'sit'), 'sit2');
  assert.equal(freePoseName({ a: { frames: ['.\\photos\\SIT.png'] } }, 'sit'), 'sit2');
  assert.equal(freePoseName({ a: { file: 'photos/sitting.png' } }, 'sit'), 'sit');
});
