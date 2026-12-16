// Cat files (.deskycat): one JSON file per cat. Reading is pure and strict; importing stages, loads, then renames.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { FORMAT, VERSION, ALLOW_STARTER_EXPORT, LIMITS, buildPack, readPack, importPack, stripMetadata, cleanImports, registerPacks } from '../src/main/catpack.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { png, jpeg, webp, catObject, pack } from './helpers/packkit.mjs';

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

function setup({ fromApp = () => true, dialog = {}, shown = () => true, ids } = {}) {
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const out = registerPacks({
    ipcMain, fromApp, dialog, parentWindow: () => undefined, userRoot: root, userData, appVersion: '1.10.0',
    getCatIds: () => ids ?? fs.readdirSync(root), reloadCats: async () => {}, isShown: shown,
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
  assert.equal(fs.existsSync(answer.filePath + '.tmp'), false);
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
  const prog = (mid) => Buffer.concat([SOI, JFIF, DQT, jseg(0xc2, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0])), DHT, SOS, SCAN, mid, DHT, sos2, scan2, sos3, scan3, EOI]);
  const want = prog(Buffer.alloc(0));
  const dirty = prog(Buffer.concat([jseg(0xe1, Buffer.from('Exif\0\0GPS')), jseg(0xfe, Buffer.from('hidden'))]));
  assert.deepEqual(stripMetadata('a.jpg', want), want);
  assert.deepEqual(stripMetadata('a.jpg', Buffer.concat([dirty, SOI, jseg(0xe1, Buffer.from('GPS second')), EOI])), want);
});

test('stripJpeg: a picture with no end is refused, and so is one with no scan', () => {
  assert.throws(() => stripMetadata('a.jpg', clean.subarray(0, clean.length - 2)), /cut short|damaged/);
  assert.throws(() => stripMetadata('a.jpg', Buffer.concat([SOI, JFIF, DQT, EOI])), /damaged/);
});

test('picture size caps: at most 4096 a side and 16 million pixels', () => {
  const sized = (w, h) => pack({ files: { 'photos/sit.png': png({ width: w, height: h }), 'photos/lie.jpg': jpeg() } });
  good(sized(3000, 3000));
  refused(sized(4097, 10), /too many pixels/);
  refused(sized(4096, 4096), /too many pixels/);
  refused(sized(16384, 16), /too many pixels/);
});
