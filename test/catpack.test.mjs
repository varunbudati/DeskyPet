// Cat files (.deskycat): one JSON file per cat. Reading is pure and strict; importing stages, loads, then renames.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { FORMAT, VERSION, ALLOW_STARTER_EXPORT, LIMITS, buildPack, readPack, importPack, stripMetadata, cleanImports, registerPacks, PackError } from '../src/main/catpack.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { png, pngWithChunks, jpeg, webp, exifPayload, catObject, pack } from './helpers/packkit.mjs';

let tmp, userData, root;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catpack-')); userData = tmp; root = path.join(tmp, 'cats'); fs.mkdirSync(root); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const put = (rel, data) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
const refused = (bytes, re) => {
  const r = readPack(bytes);
  assert.equal(r.ok, false, 'expected the file to be refused');
  assert.match(r.why, re);
};
const good = (bytes = pack()) => { const r = readPack(bytes); assert.equal(r.ok, true, r.why); return r; };
const opts = (over = {}) => ({ userRoot: root, userData, existingIds: [], ...over });
const noStaging = () => assert.deepEqual(fs.readdirSync(tmp).filter(n => n.startsWith('import-')), []);

function makeUserCat(id = 'pumpkin', { meta = true } = {}) {
  put(`${id}/cat.json`, JSON.stringify({ name: 'Pumpkin', id: 'C:\\Users\\me\\secret', home: '/home/me', pixel: { pattern: 'tabby', coat: '#d9893a' },
    photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 }, lie: { file: 'photos\\lie.jpg', h: 60, facing: 1 } }, states: { sit: 'sit', loaf: 'lie' } } }));
  put(`${id}/photos/sit.png`, png({ withMeta: meta }));
  put(`${id}/photos/lie.jpg`, jpeg({ withMeta: meta }));
  put(`${id}/notes-private.txt`, 'my address');
  put(`${id}/photos/unused.png`, png());
}

/* ---------- constants ---------- */

test('the format, the limits and the starter switch are as agreed', () => {
  assert.equal(FORMAT, 'desktoppet-cat');
  assert.equal(VERSION, 1);
  assert.equal(ALLOW_STARTER_EXPORT, false);
  assert.deepEqual({ ...LIMITS }, { fileBytes: 25 * 2 ** 20, files: 200, pictureBytes: 12 * 2 ** 20, catJsonBytes: 256 * 2 ** 10, totalBytes: 60 * 2 ** 20, depth: 3 });
});

/* ---------- round trip ---------- */

test('round trip: build, read, import gives the same cat, clean', () => {
  makeUserCat();
  const bytes = buildPack({ userRoot: root, id: 'pumpkin', appVersion: '1.10.0' });
  assert.ok(Buffer.isBuffer(bytes));
  const top = JSON.parse(bytes.toString());
  assert.deepEqual(Object.keys(top).sort(), ['app', 'cat', 'files', 'format', 'version']);
  assert.equal(top.format, 'desktoppet-cat'); assert.equal(top.version, 1); assert.equal(top.app, '1.10.0');
  assert.deepEqual(Object.keys(top.files).sort(), ['photos/lie.jpg', 'photos/sit.png']);   // not the notes, not the unused photo
  const v = good(bytes);
  const other = path.join(tmp, 'other', 'cats');
  const r = importPack(v, { userRoot: other, userData: path.join(tmp, 'other'), existingIds: [] });
  assert.equal(r.id, 'pumpkin');
  const a = loadCats([{ dir: root, source: 'user', urlBase: 'u://' }]).cats[0];
  const b = loadCats([{ dir: other, source: 'user', urlBase: 'u://' }]);
  assert.deepEqual(b.problems, []);
  for (const k of ['name', 'pixel', 'traits']) assert.equal(JSON.stringify(b.cats[0][k]), JSON.stringify(a[k]), k);
  // Her source cat.json has a Windows-style path (photos\\lie.jpg). Whether loadCats keeps that pose depends on the OS (Linux and macOS
  // look for a file literally named that and drop it), so `a` is not compared for photos. The pack must write it with a slash everywhere.
  assert.equal(JSON.stringify(b.cats[0].photos), JSON.stringify({
    poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 }, lie: { file: 'photos/lie.jpg', h: 60, facing: 1 } },
    states: { sit: ['sit'], loaf: ['lie'] },
  }));
  assert.ok(fs.existsSync(path.join(other, 'pumpkin', 'photos', 'sit.png')));
  assert.equal(fs.existsSync(path.join(other, 'pumpkin', 'notes-private.txt')), false);
  assert.equal(fs.existsSync(path.join(other, 'pumpkin', 'photos', 'unused.png')), false);
});

test('a built pack keeps no paths or unknown keys', () => {
  makeUserCat();
  const top = JSON.parse(buildPack({ userRoot: root, id: 'pumpkin', appVersion: '1.10.0' }).toString());
  assert.doesNotMatch(JSON.stringify(top.cat), /secret|home|Users/);
  assert.deepEqual(Object.keys(top.cat).sort(), ['name', 'photos', 'pixel', 'schemaVersion', 'traits']);
  assert.equal(top.cat.photos.poses.lie.file, 'photos/lie.jpg');   // a backslash path is written with a slash
});

test('a pixel-only cat is a fine pack', () => {
  put('smoke/cat.json', JSON.stringify({ name: 'Smoke', pixel: { pattern: 'solid', coat: '#888888' } }));
  const v = good(buildPack({ userRoot: root, id: 'smoke', appVersion: '1.10.0' }));
  assert.equal(v.cat.photos, null);
  assert.equal(v.files.size, 0);
});

test('build refuses a starter id, a bad id, a missing picture, a symlink and a huge picture', () => {
  assert.throws(() => buildPack({ userRoot: root, id: 'molly', appVersion: '1' }), /starter/i);
  assert.throws(() => buildPack({ userRoot: root, id: 'ciggy', appVersion: '1' }), /starter/i);
  assert.throws(() => buildPack({ userRoot: root, id: '../x', appVersion: '1' }), /no such cat/i);
  makeUserCat();
  fs.rmSync(path.join(root, 'pumpkin/photos/lie.jpg'));
  assert.throws(() => buildPack({ userRoot: root, id: 'pumpkin', appVersion: '1' }), /missing/);
  put('pumpkin/photos/lie.jpg', Buffer.alloc(LIMITS.pictureBytes + 1));
  assert.throws(() => buildPack({ userRoot: root, id: 'pumpkin', appVersion: '1' }), /too big|too large/i);
});

test('building with the starter switch off is refused even when the folder exists', () => {
  put('molly/cat.json', '{"name":"Molly"}');
  assert.throws(() => buildPack({ userRoot: root, id: 'molly', appVersion: '1' }), /starter/i);
});

/* ---------- metadata ---------- */

test('exported photos carry no metadata (PNG eXIf/tEXt, JPEG EXIF/XMP, WebP EXIF)', () => {
  makeUserCat();
  const top = JSON.parse(buildPack({ userRoot: root, id: 'pumpkin', appVersion: '1' }).toString());
  const p = Buffer.from(top.files['photos/sit.png'], 'base64').toString('latin1');
  const j = Buffer.from(top.files['photos/lie.jpg'], 'base64').toString('latin1');
  assert.doesNotMatch(p, /Secret Person|GPS|tEXt|eXIf|iTXt|tIME/);
  assert.doesNotMatch(j, /Exif|GPS|secret comment|xap/);
  const w = stripMetadata('a.webp', webp({ withMeta: true }));
  assert.doesNotMatch(w.toString('latin1'), /EXIF|XMP /);
});

test('stripMetadata: png, jpeg and webp lose their metadata but keep their pixels', () => {
  assert.deepEqual(stripMetadata('a.png', png({ withMeta: true })), png());
  assert.deepEqual(stripMetadata('a.jpg', jpeg({ withMeta: true })), jpeg());
  const w = stripMetadata('a.webp', webp({ withMeta: true }));
  assert.equal(w.readUInt32LE(4), w.length - 8);
  assert.equal(w[20] & 0x0c, 0);
});

test('an imported cat is stripped too, whatever the file carried', () => {
  const v = good(pack({ files: { 'photos/sit.png': png({ withMeta: true }), 'photos/lie.jpg': jpeg({ withMeta: true }) } }));
  assert.doesNotMatch(v.files.get('photos/sit.png').toString('latin1'), /GPS|tEXt|eXIf/);
  assert.doesNotMatch(v.files.get('photos/lie.jpg').toString('latin1'), /Exif|GPS|secret/);
});

/* ---------- every refusal (pure, nothing touches the disk) ---------- */

test('a pack over 25 MB is refused before it is parsed', () => {
  const orig = JSON.parse;
  let parsed = 0;
  JSON.parse = (...a) => { parsed++; return orig(...a); };
  try { refused(Buffer.alloc(LIMITS.fileBytes + 1, 0x20), /25 MB/); } finally { JSON.parse = orig; }
  assert.equal(parsed, 0);
});

test('not JSON, not an object, empty and non-bytes are refused', () => {
  refused(Buffer.from('this is not a cat file at all'), /isn't a DesktopPet cat file/);
  refused(Buffer.from('[1,2]'), /isn't a DesktopPet cat file/);
  refused(Buffer.from('null'), /isn't a DesktopPet cat file/);
  refused(Buffer.alloc(0), /isn't a DesktopPet cat file/);
  assert.equal(readPack('a string').ok, false);
  assert.equal(readPack(undefined).ok, false);
});

test('wrong format or version is refused', () => {
  refused(pack({ top: { format: 'desktoppet-backup' } }), /isn't a DesktopPet cat file/);
  refused(pack({ top: { format: undefined } }), /isn't a DesktopPet cat file/);
  refused(pack({ top: { version: 2 } }), /newer|version/i);
  refused(pack({ top: { version: '1' } }), /version/i);
  refused(pack({ top: { version: 0 } }), /version/i);
});

test('a byte-order mark and an ArrayBuffer are fine', () => {
  good(Buffer.concat([Buffer.from('\uFEFF'), pack()]));
  const b = pack();
  good(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  good(new Uint8Array(b));
});

test('paths: .., absolute, drive letters, backslashes, reserved and hidden names, doubles', () => {
  const at = name => pack({ cat: catObject({ photos: { poses: { sit: { file: name, h: 100, facing: 0 } }, states: { sit: 'sit' } } }), files: { [name]: png() } });
  refused(at('../evil.png'), /climbs out|not allowed|cat\.json/);
  refused(at('photos/../../evil.png'), /climbs out|not allowed|unusual|cat\.json/);
  refused(at('/etc/evil.png'), /absolute|not allowed|cat\.json/);
  refused(at('C:/evil.png'), /forbidden|not allowed|cat\.json/);
  refused(at('photos\\evil.png'), /forbidden|not allowed|cat\.json/);
  refused(at('photos/NUL.png'), /reserved/);
  refused(at('photos/.hidden.png'), /unusual/);
  refused(at('a/b/c/d.png'), /too deep/);
  // a key in files that is a bad path is refused even when no pose names it
  refused(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg(), '../x.png': png() } }), /climbs out/);
  refused(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg(), 'PHOTOS/SIT.PNG': png() } }), /twice/);
});

test('files that are not a png, jpg or webp are refused', () => {
  for (const n of ['run.exe', 'photos/x.svg', 'photos/x.gif', 'script.js', 'photos/x.png.exe', 'readme', 'cat.json']) {
    refused(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg(), [n]: png() } }), /png, jpg or webp|not allowed|not a picture/);
  }
});

test('a picture that is not what its name says is refused', () => {
  refused(pack({ files: { 'photos/sit.png': Buffer.from('MZ not a png'), 'photos/lie.jpg': jpeg() } }), /not a PNG/);
  refused(pack({ files: { 'photos/sit.png': jpeg(), 'photos/lie.jpg': jpeg() } }), /not a PNG/);
  refused(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': png() } }), /not a JPEG/);
  refused(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg() }, cat: catObject({ photos: { poses: { a: { file: 'photos/a.webp', h: 50, facing: 0 } }, states: { sit: 'a' } } }) }), /not in the file|not a WebP/);
});

test('a picture cut short, or with a huge canvas, is refused', () => {
  refused(pack({ files: { 'photos/sit.png': png().subarray(0, 40), 'photos/lie.jpg': jpeg() } }), /cut short|damaged/);
  refused(pack({ files: { 'photos/sit.png': png({ width: 60000, height: 60000 }), 'photos/lie.jpg': jpeg() } }), /too many pixels|too large/);
});

test('data that is not base64, and a lying or oversized picture, are refused', () => {
  refused(pack({ files: { 'photos/sit.png': '!!!not base64!!!', 'photos/lie.jpg': jpeg() } }), /damaged|not valid/);
  refused(pack({ files: { 'photos/sit.png': 42, 'photos/lie.jpg': jpeg() } }), /damaged|not valid/);
  const big = 'A'.repeat(Math.ceil((LIMITS.pictureBytes + 8) * 4 / 3));
  refused(pack({ files: { 'photos/sit.png': big, 'photos/lie.jpg': jpeg() } }), /too large|too big/);
});

test('too many files', () => {
  const many = Object.fromEntries(Array.from({ length: LIMITS.files + 1 }, (_, i) => [`photos/p${i}.png`, png()]));
  refused(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg(), ...many } }), /more than 200/);
});

test('cat.json: too big, not an object, no name, a bad pose, a pose that names nothing in the file', () => {
  refused(pack({ cat: { name: 'Big', junk: 'x'.repeat(LIMITS.catJsonBytes) } }), /cat.*too big|too large/i);
  refused(pack({ cat: [1] }), /cat/i);
  refused(pack({ top: { cat: undefined } }), /no cat/i);
  refused(pack({ cat: { pixel: {} } }), /name/i);
  refused(pack({ cat: catObject({ photos: { poses: { sit: { file: 'photos/sit.png', h: 5000, facing: 0 } }, states: { sit: 'sit' } } }) }), /pose|cat/i);
  refused(pack({ cat: catObject({ photos: { poses: { sit: { file: 'photos/gone.png', h: 100, facing: 0 } }, states: { sit: 'sit' } } }) }), /not in the file/);
  refused(pack({ cat: catObject({ photos: { poses: { sit: { file: 'photos/sit.exe', h: 100, facing: 0 } }, states: { sit: 'sit' } } }) }), /not allowed|png, jpg or webp/);
  refused(pack({ top: { files: 'nope' } }), /isn't a DesktopPet cat file|picture list/);
});

test('unknown keys and unused files are dropped', () => {
  const v = good(pack({ top: { evil: 'x' }, cat: { ...catObject(), id: '../../x', home: 'C:\\Users\\me', extra: { a: 1 } }, files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg(), 'photos/extra.png': png() } }));
  assert.deepEqual([...v.files.keys()].sort(), ['photos/lie.jpg', 'photos/sit.png']);
  assert.deepEqual(Object.keys(v.cat).sort(), ['id', 'name', 'photos', 'pixel', 'source', 'traits']);
});

/* ---------- importing ---------- */

test('a clash or a starter name gets -2', () => {
  put('pumpkin/cat.json', '{"name":"Mine"}');
  const a = importPack(good(), opts());
  assert.equal(a.id, 'pumpkin-2');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'pumpkin/cat.json'))).name, 'Mine');
  const b = importPack(good(), opts({ existingIds: ['pumpkin-3'] }));   // loaded under that id, no folder yet
  assert.equal(b.id, 'pumpkin-4');
  const molly = good(pack({ cat: { name: 'Molly' }, files: {} }));
  assert.equal(importPack(molly, opts()).id, 'molly-2');
  assert.equal(importPack(molly, opts()).id, 'molly-3');
  const con = good(pack({ cat: { name: 'CON' }, files: {} }));
  assert.equal(importPack(con, opts()).id, 'con-2');
  // an id inside the file is ignored (it could be "../../x")
  const sly = good(pack({ cat: { name: 'Sly', id: '../../x' }, files: {} }));
  assert.equal(importPack(sly, opts()).id, 'sly');
  assert.equal(fs.existsSync(path.join(tmp, 'x')), false);
  noStaging();
});

test('the imported cat loads through the app loader with no problems', () => {
  const r = importPack(good(), opts());
  const l = loadCats([{ dir: root, source: 'user', urlBase: 'u://' }]);
  assert.deepEqual(l.problems, []);
  assert.deepEqual(l.cats.map(c => c.id), [r.id]);
  assert.equal(Object.keys(l.cats[0].photos.poses).length, 2);
  assert.deepEqual(fs.readdirSync(root), [r.id]);
  noStaging();
});

test('six out: added but not out (the module reports out from main, not from its own count)', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const shown = new Set();
  let reloaded = 0;
  registerPacks({
    ipcMain, fromApp: () => true, dialog: {}, parentWindow: () => undefined, userRoot: root, userData, appVersion: '1.10.0',
    getCatIds: () => fs.readdirSync(root), reloadCats: async () => { reloaded++; },
    isShown: id => shown.has(id),
  });
  const imp = handlers.get('packs:import');
  const data = new Uint8Array(pack());
  let r = await imp({}, data);
  assert.deepEqual(r, { status: 'added', id: 'pumpkin', out: false });   // main's hideNewCatsPastMax hid her
  shown.add('pumpkin-2');
  r = await imp({}, data.buffer.slice(0));
  assert.deepEqual(r, { status: 'added', id: 'pumpkin-2', out: true });
  assert.equal(reloaded, 2);
});

test('staging is removed after any failure', () => {
  // a load that finds a problem
  assert.throws(() => importPack(good(), opts({ load: () => ({ cats: [], problems: [{ id: 'x', errors: ['boom'] }], pairs: {} }) })));
  noStaging();
  assert.deepEqual(fs.readdirSync(root), []);
  // a write that fails half-way
  let n = 0;
  const flaky = { ...fs, writeFileSync: (...a) => { if (++n === 2) throw new Error('disk full'); return fs.writeFileSync(...a); } };
  assert.throws(() => importPack(good(), opts({ fsApi: flaky })), /Couldn't add/);
  noStaging();
  assert.deepEqual(fs.readdirSync(root), []);
  // a rename that fails
  const stuck = { ...fs, renameSync: () => { throw new Error('locked'); } };
  assert.throws(() => importPack(good(), opts({ fsApi: stuck })));
  noStaging();
  assert.deepEqual(fs.readdirSync(root), []);
});

test('nothing is written into the cats folder until the staged cat has loaded', () => {
  const seen = [];
  importPack(good(), opts({ load: roots => { seen.push(fs.readdirSync(root)); return loadCats(roots); } }));
  assert.deepEqual(seen, [[]]);
});

test('a pack never overwrites a folder', () => {
  put('pumpkin/cat.json', '{"name":"Mine"}');
  put('pumpkin/photos/keep.png', png());
  // even if the id picker is wrong (a race), the existing folder is left alone
  assert.throws(() => importPack(good(), opts({ pickId: () => 'pumpkin' })), /already|exists|could not/i);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'pumpkin/cat.json'))).name, 'Mine');
  assert.ok(fs.existsSync(path.join(root, 'pumpkin/photos/keep.png')));
  assert.equal(fs.existsSync(path.join(root, 'pumpkin/photos/sit.png')), false);
  // an empty folder is not replaced either
  fs.mkdirSync(path.join(root, 'empty'));
  assert.throws(() => importPack(good(pack({ cat: { name: 'Empty' }, files: {} })), opts({ pickId: () => 'empty' })));
  assert.deepEqual(fs.readdirSync(path.join(root, 'empty')), []);
  noStaging();
});

test('cleanImports removes leftover staging folders and nothing else', () => {
  for (const n of ['import-0123456789ab', 'import-ffffffffffff']) { fs.mkdirSync(path.join(tmp, n)); fs.writeFileSync(path.join(tmp, n, 'x'), '1'); }
  fs.mkdirSync(path.join(tmp, 'import-notstaging'));
  fs.mkdirSync(path.join(tmp, 'restore-undo'));
  fs.mkdirSync(path.join(tmp, 'restore-0123456789ab'));
  put('pumpkin/cat.json', '{"name":"Pumpkin"}');
  cleanImports(tmp, fs);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['cats', 'import-notstaging', 'restore-0123456789ab', 'restore-undo']);
  assert.ok(fs.existsSync(path.join(root, 'pumpkin/cat.json')));
  cleanImports(path.join(tmp, 'nope'), fs);   // a missing folder is fine
});

/* ---------- the IPC handlers ---------- */

function setup({ fromApp = () => true, dialog = {}, shown = () => true, ids, fsApi = fs } = {}) {
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const out = registerPacks({
    ipcMain, fromApp, dialog, parentWindow: () => undefined, userRoot: root, userData, appVersion: '1.10.0',
    getCatIds: () => ids ?? fs.readdirSync(root), reloadCats: async () => {}, isShown: shown, fsApi,
  });
  return { handlers, out };
}

test('registerPacks: both channels answer the app window only', async () => {
  const { handlers, out } = setup({ fromApp: () => false });
  assert.deepEqual([...handlers.keys()].sort(), ['packs:export', 'packs:import']);
  assert.deepEqual(out.channels.sort(), ['packs:export', 'packs:import']);
  assert.equal((await handlers.get('packs:import')({}, new Uint8Array(pack()))).status, 'refused');
  assert.equal((await handlers.get('packs:export')({}, 'pumpkin')).status, 'error');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('import: a refused file says why and adds nothing; anything that is not bytes is refused', async () => {
  const { handlers } = setup();
  const imp = handlers.get('packs:import');
  const r = await imp({}, Buffer.from('nonsense'));
  assert.equal(r.status, 'refused'); assert.match(r.why, /isn't a DesktopPet cat file/);
  for (const bad of ['C:\\Users\\me\\cat.deskycat', { path: 'x' }, null, 42, undefined]) {
    assert.equal((await imp({}, bad)).status, 'refused', String(bad));
  }
  assert.equal((await imp({}, new Uint8Array(LIMITS.fileBytes + 1))).status, 'refused');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('export: a save dialog named after the cat, the file is the pack; cancel and errors', async () => {
  makeUserCat();
  const asked = [];
  let answer = { canceled: false, filePath: path.join(tmp, 'out.deskycat') };
  const { handlers } = setup({ dialog: { showSaveDialog: async (...a) => { asked.push(a); return answer; } } });
  const exp = handlers.get('packs:export');
  const r = await exp({}, 'pumpkin');
  assert.equal(r.status, 'saved');
  assert.equal(asked[0][asked[0].length - 1].defaultPath, 'Pumpkin.deskycat');
  good(fs.readFileSync(answer.filePath));
  assert.deepEqual(fs.readdirSync(tmp).filter(n => n.endsWith('.tmp')), []);
  answer = { canceled: true };
  assert.deepEqual(await exp({}, 'pumpkin'), { status: 'cancelled' });
  assert.equal((await exp({}, 'molly')).status, 'error');
  assert.equal((await exp({}, '../../etc')).status, 'error');
  assert.equal((await exp({}, 42)).status, 'error');
  answer = { canceled: false, filePath: path.join(tmp, 'no', 'such', 'dir', 'x.deskycat') };
  const bad = await exp({}, 'pumpkin');
  assert.equal(bad.status, 'error'); assert.ok(bad.why);
});

test('export: a name with odd characters makes a safe file name', async () => {
  put('odd/cat.json', JSON.stringify({ name: 'A/B:C*"D?' }));
  const asked = [];
  const { handlers } = setup({ dialog: { showSaveDialog: async (...a) => { asked.push(a); return { canceled: true }; } } });
  await handlers.get('packs:export')({}, 'odd');
  assert.match(asked[0][asked[0].length - 1].defaultPath, /^[^\\/:*?"<>|]+\.deskycat$/);
});

/* ---------- the shipped fixtures ---------- */

test('the fixtures agree with the real reader (the app preview plays these answers back)', () => {
  const dir = path.join(import.meta.dirname, 'fixtures', 'packs');
  const results = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  const files = fs.readdirSync(dir).filter(n => n.endsWith('.deskycat'));
  assert.ok(files.length >= 4);
  for (const f of files) {
    const bytes = fs.readFileSync(path.join(dir, f));
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const want = results[sha];
    assert.ok(want, `${f} is in results.json`);
    const r = readPack(bytes);
    assert.equal(r.ok, want.ok, f);
    if (!r.ok) assert.equal(r.why, want.why, f); else assert.equal(r.cat.name, want.name, f);
  }
});

/* ---- JPEG: the image ends at its first EOI, and only colour-relevant segments stay ---- */

const jseg = (m, data) => Buffer.concat([Buffer.from([0xff, m, (data.length + 2) >> 8, (data.length + 2) & 255]), Buffer.from(data)]);
const SOI = Buffer.from([0xff, 0xd8]), EOI = Buffer.from([0xff, 0xd9]);
const JFIF = jseg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
const DQT = jseg(0xdb, Buffer.alloc(65, 3)), DHT = jseg(0xc4, Buffer.alloc(20, 1)), SOF = jseg(0xc0, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0]));
const SOS = jseg(0xda, Buffer.from([1, 1, 0, 0, 63, 0]));
const SOS_DC = jseg(0xda, Buffer.from([1, 1, 0, 0, 0, 0x01]));   // the first scan of a progressive picture: a DC scan
// scan data with stuffed 0xFF00 bytes and RSTn markers inside it (they are not the end of the scan)
const SCAN = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0x00, 0xff, 0xd7, 0x78]);
const baseline = (...extra) => Buffer.concat([SOI, JFIF, ...extra, DQT, SOF, DHT, SOS, SCAN, EOI]);
const clean = baseline();
const hasText = (b, t) => b.includes(Buffer.from(t, 'latin1'));

test('stripJpeg: bytes after the end of the image are dropped (trailer, appended second JPEG with GPS)', () => {
  const trailer = Buffer.concat([clean, Buffer.from('MOTIONPHOTO-VIDEO-BYTES')]);
  assert.deepEqual(stripMetadata('a.jpg', trailer), clean);
  const second = Buffer.concat([SOI, jseg(0xe1, Buffer.from('Exif\0\0GPS 51.5N 0.1W')), DQT, SOF, DHT, SOS, SCAN, EOI]);
  const out = stripMetadata('a.jpg', Buffer.concat([clean, second, Buffer.from('tail')]));
  assert.deepEqual(out, clean);
  assert.ok(!hasText(out, 'GPS') && !hasText(out, 'tail'));
});

test('stripJpeg: an MPF APP2 and other APP2 segments go; an ICC_PROFILE APP2 stays', () => {
  const mpf = jseg(0xe2, Buffer.from('MPF\0 pretend second-image index GPS'));
  const icc = jseg(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0'), Buffer.from([1, 1]), Buffer.alloc(30, 9)]));
  assert.deepEqual(stripMetadata('a.jpg', baseline(mpf)), clean);
  const kept = stripMetadata('a.jpg', baseline(mpf, icc));
  assert.deepEqual(kept, baseline(icc));
  assert.ok(hasText(kept, 'ICC_PROFILE\0') && !hasText(kept, 'MPF'));
});

test('stripJpeg: a baseline scan with 0xFF00 stuffing and RSTn markers keeps its scan data byte for byte', () => {
  const noisy = baseline(jseg(0xe1, Buffer.from('Exif\0\0GPS')), jseg(0xfe, Buffer.from('comment')));
  const out = stripMetadata('a.jpg', Buffer.concat([noisy, Buffer.from('trailing')]));
  assert.deepEqual(out, clean);
  assert.ok(out.includes(Buffer.concat([SOS, SCAN, EOI])));
});

test('stripJpeg: a progressive JPEG (several scans, tables between them) keeps every scan, drops metadata between them, and ends at its EOI', () => {
  const sos2 = jseg(0xda, Buffer.from([1, 1, 0, 1, 5, 0x10])), sos3 = jseg(0xda, Buffer.from([1, 1, 0, 6, 63, 0x21]));
  const scan2 = Buffer.from([0xaa, 0xff, 0x00, 0xbb]), scan3 = Buffer.from([0xcc, 0xff, 0xd3, 0xdd]);
  const prog = (mid) => Buffer.concat([SOI, JFIF, DQT, jseg(0xc2, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])), DHT, SOS_DC, SCAN, mid, DHT, sos2, scan2, sos3, scan3, EOI]);
  const want = prog(Buffer.alloc(0));
  const dirty = prog(Buffer.concat([jseg(0xe1, Buffer.from('Exif\0\0GPS')), jseg(0xfe, Buffer.from('hidden'))]));
  assert.deepEqual(stripMetadata('a.jpg', want), want);
  assert.deepEqual(stripMetadata('a.jpg', Buffer.concat([dirty, SOI, jseg(0xe1, Buffer.from('GPS second')), EOI])), want);
});

test('PNG colour-profile, pixel-size and significant-bit chunks are dropped, and the docs say so', () => {
  const withChunks = pngWithChunks(['iCCP', 'pHYs', 'sBIT']);
  const before = withChunks.toString('latin1');
  assert.match(before, /iCCP/); assert.match(before, /pHYs/); assert.match(before, /sBIT/);   // the fixture really has them
  const out = stripMetadata('a.png', withChunks).toString('latin1');
  assert.doesNotMatch(out, /iCCP|pHYs|sBIT/);
  assert.match(out, /sRGB/); assert.match(out, /IDAT/);   // the colour chunks that are kept are still there
  for (const f of ['docs/ARCHITECTURE.md', 'docs/PRIVACY.md']) assert.match(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /iCCP/, f);
});

test('stripJpeg: a baseline scan must have Ah = Al = 0 and Ss/Se = 0/63; a progressive scan follows the progressive rules', () => {
  const sosOf = (...b) => jseg(0xda, Buffer.from(b));
  const base = sos => Buffer.concat([SOI, JFIF, DQT, SOF, DHT, sos, SCAN, EOI]);
  assert.deepEqual(stripMetadata('a.jpg', base(sosOf(1, 1, 0, 0, 63, 0))), base(sosOf(1, 1, 0, 0, 63, 0)));
  for (const bad of [[1, 1, 0, 0, 63, 0x01], [1, 1, 0, 0, 63, 0x10], [1, 1, 0, 0, 62, 0], [1, 1, 0, 1, 63, 0]]) assert.throws(() => stripMetadata('a.jpg', base(sosOf(...bad))), /damaged/, bad.join());
  const FRAME = jseg(0xc2, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0]));
  const P = (...scans) => Buffer.concat([SOI, JFIF, DQT, FRAME, DHT, SOS_DC, SCAN, ...scans, EOI]);
  const tail = (...b) => Buffer.concat([DHT, sosOf(...b), Buffer.from([0xaa, 0xbb])]);
  const good = P(tail(1, 1, 0, 1, 5, 0x10), tail(1, 1, 0, 6, 63, 0x21));
  assert.deepEqual(stripMetadata('a.jpg', good), good);
  // a bad later scan header ends the picture after the scans already read (and gets an EOI), it is not walked
  for (const bad of [[1, 1, 0, 5, 1, 0], [1, 1, 0, 0, 5, 0], [2, 1, 0, 2, 0, 1, 5, 0], [1, 1, 0, 1, 5, 0x30], [1, 1, 0, 1, 5, 0xee]]) {
    const out = stripMetadata('a.jpg', P(tail(...bad)));
    assert.deepEqual(out, Buffer.concat([SOI, JFIF, DQT, FRAME, DHT, SOS_DC, SCAN, DHT, EOI]), bad.join());   // the table segment before the bad scan is kept
  }
});
test('stripJpeg: with no frame header yet the scan header only needs Ah and Al of at most 13', () => {
  assert.doesNotThrow(() => stripMetadata('a.jpg', jpeg()));                      // the shared fixture has none
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, jseg(0xda, Buffer.from([1, 1, 0, 0, 63, 0xe0])), SCAN, EOI])), /damaged/);
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, jseg(0xda, Buffer.from([1, 1, 0, 9, 3, 0])), SCAN, EOI])), /damaged/, 'Ss past Se');
});

test('stripJpeg: a picture with no scan is refused (one with no end now just ends after its last data, see below)', () => {
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, JFIF, DQT, EOI])), /damaged/);
});

test('picture size caps: at most 4096 a side and 16 million pixels', () => {
  const sized = (w, h) => pack({ files: { 'photos/sit.png': png({ width: w, height: h }), 'photos/lie.jpg': jpeg() } });
  good(sized(3000, 3000));
  refused(sized(4097, 10), /too many pixels/);
  refused(sized(4096, 4096), /too many pixels/);
  refused(sized(16384, 16), /too many pixels/);
});

/* ---- JPEG: only the rotation of the EXIF stays, as a segment we build; a cut-short picture ends after its last data ---- */

const ROT = v => Buffer.from([0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, v, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
const count = (b, part) => { let n = 0, i = 0; while ((i = b.indexOf(part, i)) >= 0) { n++; i += 1; } return n; };
const scanOf = b => b.subarray(b.indexOf(Buffer.from([0xff, 0xda])));

test('a JPEG keeps only its rotation', () => {
  const src = jpeg({ orientation: 6, gps: true });
  assert.ok(hasText(src, 'SecretCam') && hasText(src, 'LAT'));
  const out = stripMetadata('a.jpg', src);
  assert.equal(count(out, ROT(6)), 1);
  assert.equal(out.length, jpeg().length + 36);
  assert.ok(!hasText(out, 'SecretCam') && !hasText(out, 'LAT'));
  assert.deepEqual(scanOf(out), scanOf(jpeg()));
});

test('a big-endian EXIF keeps its rotation', () => {
  const out = stripMetadata('a.jpg', jpeg({ orientation: 8, endian: 'MM', gps: true }));
  assert.equal(count(out, ROT(8)), 1);
  assert.ok(!hasText(out, 'SecretCam') && !hasText(out, 'LAT'));
  assert.equal(count(stripMetadata('a.jpg', jpeg({ orientation: 2, endian: 'II' })), ROT(2)), 1);
});

test('an upright JPEG gets no EXIF', () => {
  assert.deepEqual(stripMetadata('a.jpg', jpeg({ orientation: 1, gps: true })), jpeg());
  assert.deepEqual(stripMetadata('a.jpg', jpeg({ orientation: null, gps: true })), jpeg());
});

test('a broken EXIF is dropped, never refused', () => {
  const noExif = b => assert.deepEqual(stripMetadata('a.jpg', b), clean);
  const withExif = payload => baseline(jseg(0xe1, payload));
  noExif(withExif(exifPayload({ orientation: 6, ifdOffset: 5000 })));            // IFD0 past the segment end
  noExif(withExif(exifPayload({ orientation: 6, ifdOffset: 0xffffffff })));
  noExif(withExif(exifPayload({ orientation: 6, type: 4 })));                    // wrong type
  noExif(withExif(exifPayload({ orientation: 6, count: 2 })));                   // wrong count
  noExif(withExif(exifPayload({ orientation: 9 })));                             // value out of range
  noExif(withExif(exifPayload({ orientation: 0 })));
  noExif(withExif(Buffer.from('Exif\0\0')));                                    // nothing after the marker
  noExif(withExif(Buffer.from('Exif\0\0II*\0')));                               // header cut off
  noExif(withExif(Buffer.from('Exif\0\0XX*\0\x08\0\0\0\x01\0')));              // not II or MM
  const full = exifPayload({ orientation: 6, gps: true });
  for (let n = 6; n < full.length; n += 3) {                                      // cut anywhere: never throws, never leaks
    const out = stripMetadata('a.jpg', withExif(full.subarray(0, n)));
    assert.ok(!hasText(out, 'SecretCam') && !hasText(out, 'LAT'));
  }
  const many = Buffer.from(exifPayload({ orientation: null, gps: true }));        // an entry count far past the data
  many.writeUInt16LE(60000, 6 + 8);
  noExif(withExif(many));
});

test('only the first EXIF counts', () => {
  const out = stripMetadata('a.jpg', baseline(jseg(0xe1, exifPayload({ orientation: 3 })), jseg(0xe1, exifPayload({ orientation: 6, gps: true }))));
  assert.equal(count(out, Buffer.from([0xff, 0xe1])), 1);
  assert.equal(count(out, ROT(3)), 1);
  assert.equal(count(out, ROT(6)), 0);
  assert.ok(!hasText(out, 'LAT') && !hasText(out, 'SecretCam'));
  // a broken first EXIF is still the first: the second does not stand in for it
  assert.deepEqual(stripMetadata('a.jpg', baseline(jseg(0xe1, exifPayload({ orientation: 9 })), jseg(0xe1, exifPayload({ orientation: 6 })))), clean);
});

test('a cut-short JPEG ends after its last whole data', () => {
  const whole = jpeg();
  const scanAt = whole.indexOf(Buffer.from([0xff, 0xda])) + 10;           // the first byte of scan data
  for (const n of [scanAt, scanAt + 1, scanAt + 2]) {
    const out = stripMetadata('a.jpg', jpeg({ cut: n }));
    assert.deepEqual(out, Buffer.concat([whole.subarray(0, n), EOI]));
    assert.deepEqual(out.subarray(-2), EOI);
  }
  // a cut right after a lone FF: the FF is not kept
  const ff = Buffer.concat([whole.subarray(0, scanAt + 1), Buffer.from([0xff])]);
  assert.deepEqual(stripMetadata('a.jpg', ff), Buffer.concat([whole.subarray(0, scanAt + 1), EOI]));
  // a marker with no length, and a segment cut in two, after a whole scan
  const progressive = Buffer.concat([clean.subarray(0, clean.length - 2), Buffer.from([0xff, 0xc4, 0x00])]);
  assert.deepEqual(stripMetadata('a.jpg', progressive), clean);
  const partSeg = Buffer.concat([clean.subarray(0, clean.length - 2), DHT.subarray(0, 10)]);
  assert.deepEqual(stripMetadata('a.jpg', partSeg), clean);
  assert.deepEqual(stripMetadata('a.jpg', clean.subarray(0, clean.length - 2)), clean);
  const r = readPack(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg({ cut: jpeg({ orientation: 6 }).indexOf(Buffer.from([0xff, 0xda])) + 11, orientation: 6 }) } }));
  assert.equal(r.ok, true, r.why);
});

test('a JPEG cut before its first scan is still refused', () => {
  const app0 = jpeg().indexOf(Buffer.from([0xff, 0xe0]));
  assert.throws(() => stripMetadata('a.jpg', jpeg({ cut: app0 + 6 })), /cut short/);
  assert.throws(() => stripMetadata('a.jpg', jpeg({ cut: jpeg().indexOf(Buffer.from([0xff, 0xda])) - 1 })), /cut short|damaged/);
  assert.throws(() => stripMetadata('a.jpg', jpeg({ cut: 20 })), /cut short|damaged/);
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, JFIF, DQT, SOF, DHT.subarray(0, 8)])), /cut short/);
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, JFIF, DQT, EOI])), /damaged/);
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, JFIF, jseg(0xdb, Buffer.alloc(65, 3)).subarray(0, 3)])), /cut short|damaged/);
  const r = readPack(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg({ cut: app0 + 6 }) } }));
  assert.equal(r.ok, false);
  assert.match(r.why, /cut short/);
});

test('a cut JPEG followed by another JPEG keeps only the first', () => {
  const first = jpeg({ cut: jpeg().indexOf(Buffer.from([0xff, 0xda])) + 11 });
  const second = jpeg({ orientation: 6, gps: true });
  const out = stripMetadata('a.jpg', Buffer.concat([first, second]));
  assert.deepEqual(out, Buffer.concat([first, EOI]));
  assert.ok(!hasText(out, 'SecretCam') && !hasText(out, 'LAT'));
  assert.equal(count(out, Buffer.from([0xff, 0xe1])), 0);
  // the same with a fill byte in front of the new SOI
  assert.deepEqual(stripMetadata('a.jpg', Buffer.concat([first, Buffer.from([0xff]), second])), Buffer.concat([first, EOI]));
});

test('round trip keeps the rotation', () => {
  put('turned/cat.json', JSON.stringify({ name: 'Turned', photos: { poses: { sit: { file: 'photos/sit.jpg', h: 100, facing: 0 } }, states: { sit: 'sit' } } }));
  put('turned/photos/sit.jpg', jpeg({ orientation: 6, gps: true }));
  const bytes = buildPack({ userRoot: root, id: 'turned', appVersion: '1.10.1' });
  const v = good(bytes);
  const file = [...v.files].find(([rel]) => rel.endsWith('.jpg'));
  assert.equal(count(file[1], ROT(6)), 1);
  assert.ok(!hasText(file[1], 'SecretCam') && !hasText(file[1], 'LAT'));
  const { id } = importPack(v, opts());
  const onDisk = fs.readFileSync(path.join(root, id, ...file[0].split('/')));
  assert.equal(count(onDisk, ROT(6)), 1);
  assert.equal(onDisk.length, jpeg().length + 36);
  // a pack made by hand with a phone photo in it is cleaned on the way in too
  const v2 = good(pack({ files: { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg({ orientation: 6, endian: 'MM', gps: true }) } }));
  const lie = [...v2.files].find(([rel]) => rel.endsWith('.jpg'))[1];
  assert.equal(count(lie, ROT(6)), 1);
  assert.ok(!hasText(lie, 'SecretCam') && !hasText(lie, 'LAT'));
});

test('export never writes over another file', async () => {
  makeUserCat();
  const target = path.join(tmp, 'out.deskycat');
  const decoy = target + '.tmp';
  fs.writeFileSync(decoy, 'someone else');
  const calls = [];
  const fsApi = { ...fs, writeFileSync: (p, d, o) => { calls.push([p, o]); return fs.writeFileSync(p, d, o); } };
  const { handlers } = setup({ fsApi, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: target }) } });
  const r = await handlers.get('packs:export')({}, 'pumpkin');
  assert.equal(r.status, 'saved');
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /\.deskycat\.[0-9a-f]{8}\.tmp$/);
  assert.deepEqual(calls[0][1], { flag: 'wx' });
  assert.equal(fs.readFileSync(decoy, 'utf8'), 'someone else');
  good(fs.readFileSync(target));
  assert.deepEqual(fs.readdirSync(tmp).filter(n => n.endsWith('.tmp')), ['out.deskycat.tmp']);
});

/* ---- JPEG: a scan header is checked before it is used ---- */

// A whole JPEG whose EXIF holds a Make, GPS bytes and an IFD1 thumbnail (a JPEG inside the EXIF).
const SECRET_JPEG = (() => {
  const thumb = Buffer.concat([SOI, jseg(0xdb, Buffer.alloc(65, 3)), EOI]);
  return Buffer.concat([SOI, jseg(0xe1, Buffer.concat([exifPayload({ orientation: 6, gps: true }), thumb])), DQT, SOF, DHT, SOS, SCAN, EOI]);
})();
const leaks = b => hasText(b, 'SecretCam') || hasText(b, 'LAT');

test('a cut inside a scan header does not carry the next picture\'s EXIF', () => {
  assert.ok(leaks(SECRET_JPEG));
  const a = baseline(), sos = a.indexOf(SOS);
  for (let n = sos + 2; n < sos + SOS.length; n++) {
    let out = null;
    try { out = stripMetadata('a.jpg', Buffer.concat([a.subarray(0, n), SECRET_JPEG])); } catch (e) { assert.ok(e instanceof PackError, `offset ${n}: ${e}`); }
    if (out) assert.ok(!leaks(out), `offset ${n} carried the next picture's metadata`);
  }
});

test('a progressive JPEG cut inside its second scan header does not carry the next picture\'s EXIF', () => {
  const sos2 = jseg(0xda, Buffer.from([1, 1, 0, 1, 5, 0x10])), scan2 = Buffer.from([0xaa, 0xff, 0x00, 0xbb]);
  const prog = Buffer.concat([SOI, JFIF, DQT, jseg(0xc2, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])), DHT, SOS_DC, SCAN, DHT, sos2, scan2, EOI]);
  const at = prog.indexOf(sos2);
  for (let n = at + 2; n < at + sos2.length; n++) {
    let out = null;
    try { out = stripMetadata('a.jpg', Buffer.concat([prog.subarray(0, n), SECRET_JPEG])); } catch (e) { assert.ok(e instanceof PackError, `offset ${n}: ${e}`); }
    if (out) {
      assert.ok(!leaks(out), `offset ${n} carried the next picture's metadata`);
      assert.deepEqual(out.subarray(-2), EOI);
    }
  }
});

test('export does not delete a file it did not create (EEXIST)', async () => {
  makeUserCat();
  const target = path.join(tmp, 'out.deskycat');
  const removed = [];
  const fsApi = {
    ...fs,
    writeFileSync: () => { throw Object.assign(new Error('file already exists'), { code: 'EEXIST' }); },
    rmSync: (p, o) => { removed.push(p); return fs.rmSync(p, o); },
  };
  const { handlers } = setup({ fsApi, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: target }) } });
  const r = await handlers.get('packs:export')({}, 'pumpkin');
  assert.equal(r.status, 'error');
  assert.deepEqual(removed, []);
});
