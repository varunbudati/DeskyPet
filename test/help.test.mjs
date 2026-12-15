import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { buildDiagnostics } from '../src/main/diagnostics.mjs';
import * as backup from '../src/main/backup.mjs';
import { normalizeSettings, DEFAULTS } from '../src/renderer/logic/settings.mjs';

const { createBackup, validateBackup, restoreBackup, safeRel, defaultSettings, writeBackup, settingsAfterRestore, recoverRestore } = backup;
const require = createRequire(import.meta.url);
const { createLog, tee, userName, redact } = require('../src/main/applog.js');
const help = () => require('../src/main/help.js');   // loaded lazily so one missing module fails only its own tests
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-help-'));

const HOME = 'C:\\Users\\jane', USER = 'jane';
const env = (over = {}) => ({
  version: '1.5.0', platform: 'win32', osVersion: 'Windows 11', arch: 'x64', sessionType: 'Windows', trackerKind: 'win32', gpu: 'Example GPU',
  displays: [{ width: 2560, height: 1440, scale: 1.25 }], settings: DEFAULTS, catCount: 2, shownCount: 2, reducedMotionOS: false,
  log: ['2026-01-01T00:00:00Z ERROR could not read C:\\Users\\jane\\AppData\\Roaming\\DesktopPet\\cats\\whiskers\\cat.json for jane'],
  home: HOME, username: USER, catWords: ['Whiskers'], ...over,
});

/* ---------------- diagnostics ---------------- */

test('diagnostics redact the home folder, the user name and cat names', () => {
  const text = buildDiagnostics(env({ log: [...env().log, 'cat Whiskers failed in /home/jane/x', 'C:/Users/jane/y'], home: HOME }));
  assert.ok(!/jane/i.test(text), text);
  assert.ok(!/whiskers/i.test(text), text);
  assert.ok(text.includes('~\\AppData'));
  assert.ok(text.includes('App version: 1.5.0') && text.includes('Cats: 2 (2 shown)') && text.includes('2560x1440 at 1.25x'));
});

test('diagnostics never take window titles or cat names even when given extra fields', () => {
  const text = buildDiagnostics({ ...env(), windowTitles: ['Secret Doc - Word'], cats: [{ name: 'Whiskers' }], displays: [{ width: 1920, height: 1080, scale: 1, name: 'Serial-12345', serial: 'ABC' }] });
  for (const bad of ['Secret Doc', 'Whiskers', 'Serial-12345', 'ABC']) assert.ok(!text.includes(bad), bad);
});

test('diagnostics keep only the last 20 log lines', () => {
  const log = Array.from({ length: 50 }, (_, i) => `line ${i}`);
  const text = buildDiagnostics(env({ log }));
  assert.ok(text.includes('line 49') && text.includes('line 30') && !text.includes('line 29 ') && !/line 29$/m.test(text));
  assert.ok(text.includes('(20)'));
});

test('a short user name only redacts whole words', () => {
  const text = buildDiagnostics(env({ username: 'ann', home: 'C:\\Users\\ann', log: ['cannot open C:\\Users\\ann\\x as ann'] }));
  assert.ok(text.includes('cannot open ~\\x as <user>'), text);
});

test('diagnostics: wording has no "no names, paths" claim; header says read before sending; no window titles/display names', () => {
  const text = buildDiagnostics(env());
  assert.ok(!/no names/i.test(text), text);
  assert.ok(text.includes('Read it before you send it.'), text);
  assert.ok(text.includes("Home folder, your user name and your cats' names are replaced."), text);
  assert.ok(!/window title/i.test(text), text);
  const dirty = buildDiagnostics(env({ displays: [{ width: 1, height: 1, scale: 1, name: 'DELL U2720Q', label: 'Living room TV' }], windowTitles: ['Inbox - Mail'] }));
  for (const bad of ['DELL', 'Living room', 'Inbox']) assert.ok(!dirty.includes(bad), bad);
});

/* ---------------- log ---------------- */

test('the log rotates at the cap and keeps two files', () => {
  const dir = tmp();
  let t = 0;   // spaced out in time so the flood limit does not apply
  const log = createLog({ dir, maxBytes: 1000, home: HOME, username: USER, now: () => new Date(Date.UTC(2026, 0, 1) + (t += 11000)) });
  for (let i = 0; i < 100; i++) log.write('WARN', `message number ${i} with some padding to make it longer ${'x'.repeat(40)}`);
  const size = f => fs.statSync(f).size;
  assert.ok(size(log.file) <= 1000);
  assert.ok(fs.existsSync(log.file + '.1') && size(log.file + '.1') <= 1000);
  assert.equal(fs.readdirSync(dir).length, 2);
  const recent = log.recent(5);
  assert.equal(recent.length, 5);
  assert.ok(recent.at(-1).includes('message number 99'));
});

test('the log redacts the home folder and flattens newlines', () => {
  const dir = tmp();
  const log = createLog({ dir, home: HOME, username: USER });
  log.write('ERROR', new Error('boom at C:\\Users\\jane\\file.js\nsecond line'));
  const [line] = log.recent(1);
  assert.ok(!line.includes('jane') && line.includes('~'));
  assert.equal(line.split('\n').length, 1);
});

test('tee makes warn and error also write to the log', () => {
  const dir = tmp();
  const log = createLog({ dir, home: '', username: '' });
  const con = { warn() {}, error() {} };
  tee(log, con);
  con.warn('careful'); con.error('bad');
  assert.deepEqual(log.recent(5).map(l => l.split(' ').slice(1, 3).join(' ')), ['WARN careful', 'ERROR bad']);
});

test('log: flood limit; rotation bounded; write errors never throw; recent() bounded; userInfo failure does not throw; %20 and file:/// home redacted at write time and at read time', () => {
  // flood: 50 lines per 10 s, then one summary line when the next window opens
  let now = Date.UTC(2026, 0, 1);
  const dir = tmp();
  const log = createLog({ dir, home: '', username: '', now: () => new Date(now) });
  for (let i = 0; i < 80; i++) log.write('WARN', `spam ${i}`);
  assert.equal(log.recent(1000).length, 50);
  now += 11000;
  log.write('WARN', 'after');
  const lines = log.recent(1000);
  assert.equal(lines.length, 52);
  assert.match(lines.at(-2), /\(30 more lines dropped\)/);
  assert.match(lines.at(-1), /after$/);

  // rotation bounded: never more than two files, each within the cap
  const dir2 = tmp(); let t = 0;
  const small = createLog({ dir: dir2, maxBytes: 600, home: '', username: '', now: () => new Date(Date.UTC(2026, 0, 1) + (t += 20000)) });
  for (let i = 0; i < 300; i++) small.write('ERROR', 'y'.repeat(300));
  assert.ok(fs.readdirSync(dir2).length <= 2);
  for (const f of fs.readdirSync(dir2)) assert.ok(fs.statSync(path.join(dir2, f)).size <= 600);

  // write errors never throw: the log folder cannot be created (a FILE is in the way), odd arguments, a clock that throws
  const blocker = path.join(tmp(), 'blocker'); fs.writeFileSync(blocker, 'x');
  const broken = createLog({ dir: path.join(blocker, 'logs'), home: '', username: '' });
  assert.doesNotThrow(() => broken.write('ERROR', 'nope'));
  assert.deepEqual(broken.recent(5), []);
  const circular = {}; circular.self = circular;
  assert.doesNotThrow(() => log.write('ERROR', circular, 10n, Symbol('s'), { toJSON() { throw new Error('x'); } }));
  assert.doesNotThrow(() => createLog({ dir: tmp(), now: () => { throw new Error('clock'); }, home: '', username: '' }).write('WARN', 'x'));

  // recent() bounded: a huge log file is read only at its tail, lines capped
  const dir3 = tmp();
  const big = createLog({ dir: dir3, home: '', username: '' });
  fs.writeFileSync(big.file, ('z'.repeat(2000) + '\n').repeat(3000));   // 6 MB
  const got = big.recent(100000);
  assert.ok(got.join('\n').length <= 512 * 1024, String(got.join('\n').length));
  assert.ok(got.every(l => l.length <= 600));

  // userInfo failure (an account with no passwd entry) does not throw
  const m = mock.method(os, 'userInfo', () => { throw new Error('ENOENT'); });
  try {
    assert.equal(typeof userName(), 'string');
    const l = createLog({ dir: tmp() });   // asks os for the user name itself
    assert.doesNotThrow(() => l.write('WARN', 'still works'));
    assert.match(l.recent(1)[0], /still works/);
  } finally { m.mock.restore(); }

  // %20 and file:/// home paths, at write time (the file on disk) and at read time (recent)
  const dir4 = tmp();
  const home = 'C:\\Users\\Jane Doe';
  const l4 = createLog({ dir: dir4, home, username: 'Jane Doe', words: ['Whiskers'] });
  l4.write('ERROR', 'open file:///C:/Users/Jane%20Doe/AppData/Roaming/DesktopPet/cats/whiskers/IMG_0231 Birthday.jpg');
  l4.write('ERROR', `open ${home}\\AppData and C:/Users/Jane%20Doe/x`);
  const onDisk = fs.readFileSync(l4.file, 'utf8');
  assert.ok(!/jane|doe|whiskers|IMG_0231|Birthday/i.test(onDisk), onDisk);
  assert.ok(onDisk.includes('~/AppData'));
  fs.appendFileSync(l4.file, `${new Date().toISOString()} WARN old line for Rex at ${home}\\x and file:///C:/Users/Jane%20Doe/y\n`);   // written by an older build
  l4.setWords(['Rex']);
  const shown = l4.recent(10).join('\n');
  assert.ok(!/jane|doe|rex/i.test(shown), shown);
});

/* ---------------- backup ---------------- */

const OK_CAT = name => JSON.stringify({ name, pixel: {} });
const PNG = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
function putFiles(root, files) {
  for (const [rel, data] of Object.entries(files)) {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
  }
}
function catsFolder() {
  const root = tmp();
  putFiles(root, { 'tiger/cat.json': OK_CAT('Tiger'), 'tiger/stand.png': PNG, 'tiger/notes.exe': 'skipped' });
  return root;
}
const bundleOf = (files, settings = {}) => ({
  format: 'desktoppet-backup', formatVersion: 1, appVersion: '1', settings,
  files: Object.entries(files).map(([p, d]) => ({ path: p, data: Buffer.from(d).toString('base64') })),
});
// every file under dir as { rel: sha }, to prove a folder is byte-identical
function snap(dir) {
  const out = {};
  const walk = (d, rel = '') => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { out[r + '/'] = 1; walk(path.join(d, e.name), r); } else out[r] = crypto.createHash('sha1').update(fs.readFileSync(path.join(d, e.name))).digest('hex');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}
const stagingLeft = userData => fs.readdirSync(userData).filter(n => /^restore-[0-9a-f]+$/.test(n));

// A userData folder with a cats folder in it.
function area(existing = {}) {
  const userData = tmp(), userRoot = path.join(userData, 'cats');
  fs.mkdirSync(userRoot);
  putFiles(userRoot, existing);
  return { userData, userRoot };
}
const restore = (a, files, fsApi) => restoreBackup(validateBackup(bundleOf(files)), { ...a, fsApi });
// restoreBackup on files that validate may still fail; for files that do not validate, hand it a hand-made "valid" object
const forced = files => ({ ok: true, files: Object.entries(files).map(([p, d]) => ({ path: p, buf: Buffer.from(d) })), cats: [...new Set(Object.keys(files).map(p => p.split('/')[0]))] });

test('backup then restore round-trips settings and cat files', () => {
  const root = catsFolder();
  const settings = normalizeSettings({ look: '3d', size: 'L', activity: 'normal', cats: { tiger: { shown: false, collar: '#ff0000' } } });
  const { bundle: made, skipped } = createBackup({ settings, userRoot: root, appVersion: '1.5.0' });
  const bundle = JSON.parse(JSON.stringify(made));
  assert.equal(bundle.files.length, 2);   // the .exe is not backed up
  assert.equal(skipped, 1);
  const v = validateBackup(bundle);
  assert.ok(v.ok, v.errors?.join());
  assert.deepEqual(v.settings, settings);
  assert.deepEqual(v.cats, ['tiger']);
  const a = area();
  const r = restoreBackup(v, a);
  assert.deepEqual(r, { ok: true, cats: ['tiger'] });
  assert.deepEqual(fs.readFileSync(path.join(a.userRoot, 'tiger', 'stand.png')), PNG);
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.userRoot, 'tiger', 'cat.json'), 'utf8')).name, 'Tiger');
  assert.deepEqual(stagingLeft(a.userData), []);
});

test('restore rejects bad files and writes nothing', () => {
  const good = JSON.parse(JSON.stringify(createBackup({ settings: DEFAULTS, userRoot: catsFolder(), appVersion: '1' }).bundle));
  const withFile = f => ({ ...good, files: [...good.files, f] });
  const cases = {
    'not an object': 'hello', null: null, array: [],
    'wrong format': { ...good, format: 'other' },
    'wrong version': { ...good, formatVersion: 99 },
    'no settings': { ...good, settings: null },
    'files not a list': { ...good, files: {} },
    'path traversal': withFile({ path: 'tiger/../../evil.json', data: 'e30=' }),
    'absolute path': withFile({ path: '/etc/passwd.json', data: 'e30=' }),
    'backslash path': withFile({ path: 'tiger\\x.json', data: 'e30=' }),
    'bad extension': withFile({ path: 'tiger/run.exe', data: 'AA==' }),
    'reserved cat': withFile({ path: 'molly/cat.json', data: 'e30=' }),
    'bad base64': withFile({ path: 'tiger/a.png', data: '!!!' }),
    'duplicate': withFile({ path: 'tiger/cat.json', data: 'e30=' }),
    'no cat.json': { ...good, files: [{ path: 'rex/a.png', data: 'AA==' }] },
    'broken cat.json': { ...good, files: [{ path: 'rex/cat.json', data: Buffer.from('{oops').toString('base64') }] },
  };
  for (const [name, bundle] of Object.entries(cases)) assert.equal(validateBackup(bundle).ok, false, name);
  assert.ok(!safeRel('tiger/../x.json') && safeRel('tiger/walk/1.png'));
});

test('a backup with odd settings values is cleaned by the normal settings rules', () => {
  const v = validateBackup({ format: 'desktoppet-backup', formatVersion: 1, settings: { look: 'neon', size: 'L', paused: 'yes' }, files: [] });
  assert.ok(v.ok);
  assert.equal(v.settings.look, 'pixel'); assert.equal(v.settings.size, 'L'); assert.equal(v.settings.paused, false);
});

test('reset gives the defaults', () => {
  assert.deepEqual(defaultSettings(), DEFAULTS);
  assert.deepEqual(defaultSettings(), normalizeSettings({ look: '3d', cats: { a: { shown: false } } }) && DEFAULTS);
});

test('restore: cat.json = {} (parses, fails normalizeCat) is rejected and nothing is written', () => {
  const v = validateBackup(bundleOf({ 'rex/cat.json': '{}' }));
  assert.equal(v.ok, false);
  assert.match(v.errors[0], /rex/);
  // and even if a caller skipped validation, the staged load refuses it and the folders stay as they were
  const a = area({ 'tiger/cat.json': OK_CAT('Tiger') });
  const before = snap(a.userData);
  const r = restoreBackup(forced({ 'tiger/cat.json': '{}' }), a);
  assert.equal(r.ok, false);
  assert.deepEqual(snap(a.userData), before);
});

test('restore: one good cat + one unloadable cat -> whole backup rejected, cats folder byte-identical', () => {
  const a = area({ 'tiger/cat.json': OK_CAT('Tiger'), 'tiger/stand.png': PNG });
  const before = snap(a.userData);
  const sitless = JSON.stringify({ name: 'Rex', photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } } });   // parses, normalizes, but its photo is not in the backup
  const files = { 'good/cat.json': OK_CAT('Good'), 'rex/cat.json': sitless };
  const v = validateBackup(bundleOf(files));
  assert.ok(v.ok, v.errors?.join());
  const r = restoreBackup(v, a);
  assert.equal(r.ok, false);
  assert.match(r.reason, /rex/);
  assert.deepEqual(snap(a.userData), before);   // nothing staged is left, nothing placed
});

test('restore: device names (con, nul, aux, prn, com1, lpt1, nul.json, CON.png, com1.txt), trailing dot/space rejected', () => {
  const rels = ['con/cat.json', 'nul/cat.json', 'aux/cat.json', 'prn/cat.json', 'com1/cat.json', 'lpt1/cat.json', 'COM9/cat.json',
    'tiger/nul.json', 'tiger/CON.png', 'tiger/com1.txt', 'tiger/Lpt3.md', 'tiger/walk/aux.png',
    'tiger/dir./a.png', 'tiger/dir /a.png', 'tiger.', 'tiger /cat.json'];
  for (const rel of rels) assert.equal(safeRel(rel), false, rel);
  for (const rel of ['tiger/console.png', 'tiger/nulls.json', 'tiger/com10.png', 'tiger/a b.png']) assert.equal(safeRel(rel), true, rel);
  for (const rel of ['nul/cat.json', 'tiger/nul.json', 'tiger/dir./a.png']) {
    const v = validateBackup(bundleOf({ 'tiger/cat.json': OK_CAT('T'), [rel]: '{}' }));
    assert.equal(v.ok, false, rel);
  }
});

// A copy of fs whose renameSync throws on the n-th call.
const failingRename = n => { let calls = 0; return { ...fs, renameSync: (...a) => { if (++calls === n) throw Object.assign(new Error('EPERM: injected'), { code: 'EPERM' }); return fs.renameSync(...a); } }; };

test('restore: failure injected on the 2nd rename -> first cat rolled back, staging gone, settings not applied, status error', async () => {
  // No such cat yet: rename 1 places "alpha", rename 2 (bravo) fails -> alpha must be removed again.
  const a = area({ 'keep/cat.json': OK_CAT('Keep') });
  const before = snap(a.userData);
  const files = { 'alpha/cat.json': OK_CAT('Alpha'), 'bravo/cat.json': OK_CAT('Bravo') };
  const r = restore(a, files, failingRename(2));
  assert.equal(r.ok, false);
  assert.deepEqual(snap(a.userData), before);
  assert.deepEqual(stagingLeft(a.userData), []);

  // Both exist: 1 moves alpha aside, 2 places the new alpha, 3 files the old copy, 4 moves bravo aside, 5 places bravo (fails).
  const b = area({ 'alpha/cat.json': OK_CAT('Old alpha'), 'alpha/old.png': PNG, 'bravo/cat.json': OK_CAT('Old bravo') });
  const beforeB = snap(b.userRoot);
  const r2 = restore(b, files, failingRename(5));
  assert.equal(r2.ok, false);
  assert.deepEqual(snap(b.userRoot), beforeB);
  assert.deepEqual(stagingLeft(b.userData), []);

  // Through the handler: status error and the settings are never applied.
  const h = harness({ existing: { 'alpha/cat.json': OK_CAT('Old alpha') }, fsApi: failingRename(2) });
  h.dialogs.open = [writeTemp(bundleOf(files, { look: '3d' }))];
  const res = await h.call('help:import');
  assert.equal(res.status, 'error');
  assert.equal(h.replaced.length, 0);
  assert.equal(h.reloaded, 0);
  assert.deepEqual(stagingLeft(h.userData), []);
});

test('restore: a directory where a file should go / locked file (fsApi throws) -> same all-or-nothing outcome', () => {
  const existing = { 'tiger/cat.json': OK_CAT('Tiger'), 'tiger/stand.png': PNG };
  // a path used as a file and as a folder: x.png, then x.png/y.png
  const a = area(existing); const before = snap(a.userData);
  const r = restoreBackup(forced({ 'tiger/cat.json': OK_CAT('New'), 'tiger/x.png': 'file', 'tiger/x.png/y.png': 'inside' }), a);
  assert.equal(r.ok, false);
  assert.deepEqual(snap(a.userData), before);
  // a locked file: the 2nd write throws EBUSY
  const b = area(existing); const beforeB = snap(b.userData);
  let writes = 0;
  const locked = { ...fs, writeFileSync: (...x) => { if (++writes === 2) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return fs.writeFileSync(...x); } };
  const r2 = restore(b, { 'tiger/cat.json': OK_CAT('New'), 'tiger/a.png': PNG, 'tiger/b.png': PNG }, locked);
  assert.equal(r2.ok, false);
  assert.deepEqual(snap(b.userData), beforeB);
  // a staging folder that cannot be deleted does not turn into a throw
  const stuck = { ...fs, rmSync: () => { throw new Error('EPERM'); } };
  assert.doesNotThrow(() => restoreBackup(forced({ 'tiger/cat.json': '{}' }), { ...area(), fsApi: stuck }));
});

test('restore: replaced cat folder keeps no stale files; old copy is in restore-undo; a second restore replaces the undo copy', () => {
  const a = area({ 'tiger/cat.json': OK_CAT('Old'), 'tiger/old.png': PNG, 'other/cat.json': OK_CAT('Other') });
  assert.equal(restore(a, { 'tiger/cat.json': OK_CAT('New'), 'tiger/new.png': PNG }).ok, true);
  assert.deepEqual(fs.readdirSync(path.join(a.userRoot, 'tiger')).sort(), ['cat.json', 'new.png']);   // no stale old.png
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.userRoot, 'other', 'cat.json'), 'utf8')).name, 'Other');   // untouched
  const undo = path.join(a.userData, 'restore-undo', 'tiger');
  assert.deepEqual(fs.readdirSync(undo).sort(), ['cat.json', 'old.png']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(undo, 'cat.json'), 'utf8')).name, 'Old');
  assert.equal(restore(a, { 'tiger/cat.json': OK_CAT('Newer') }).ok, true);
  assert.deepEqual(fs.readdirSync(undo).sort(), ['cat.json', 'new.png']);   // the undo copy is now the previous version, once
  assert.equal(JSON.parse(fs.readFileSync(path.join(undo, 'cat.json'), 'utf8')).name, 'New');
  assert.deepEqual(stagingLeft(a.userData), []);
});

test('restore: foreign startWithWindows/paused/display ignored; settings entries for unknown cats dropped; id "constructor" and "__proto__" safe', async () => {
  const raw = JSON.parse(`{"look":"3d","startWithWindows":true,"paused":true,"display":3,
    "cats":{"tiger":{"shown":false},"ghost":{"shown":false},"constructor":{"collar":"#ff0000"},"__proto__":{"collar":"#00ff00","shown":false}}}`);
  assert.ok(Object.hasOwn(raw.cats, '__proto__'));
  const files = { 'tiger/cat.json': OK_CAT('Tiger'), 'constructor/cat.json': OK_CAT('Ctor') };
  const h = harness({ settings: { startWithWindows: false, paused: false, display: 2, size: 'S' } });
  h.dialogs.open = [writeTemp({ ...bundleOf(files), settings: raw })];
  const res = await h.call('help:import');
  assert.equal(res.status, 'restored');
  assert.equal(h.replaced.length, 1);
  const s = h.replaced[0];
  assert.equal(s.look, '3d');                                   // the backup's own look is applied
  assert.equal(s.startWithWindows, false); assert.equal(s.paused, false); assert.equal(s.display, 2);   // this PC's are kept
  assert.deepEqual(Object.keys(s.cats).sort(), ['constructor', 'tiger']);   // ghost dropped
  assert.equal(s.cats.tiger.shown, false);
  assert.equal(Object.getPrototypeOf(s.cats), Object.prototype);
  assert.equal(({}).collar, undefined); assert.equal(({}).shown, undefined);
  assert.ok(fs.existsSync(path.join(h.userRoot, 'constructor', 'cat.json')));
  assert.equal(validateBackup(bundleOf({ '__proto__/cat.json': OK_CAT('P') })).ok, false);
  // the pure helper too: a known starter cat keeps its entry
  const merged = settingsAfterRestore(normalizeSettings({ cats: { molly: { shown: false }, nobody: { shown: false } } }), normalizeSettings({ display: 1 }), ['molly']);
  assert.deepEqual(Object.keys(merged.cats), ['molly']); assert.equal(merged.display, 1);
});

test('restore: caps (file count, total, per-file) and stat-before-read for an oversize file', async () => {
  const many = { format: 'desktoppet-backup', formatVersion: 1, settings: {}, files: Array.from({ length: 3001 }, (_, i) => ({ path: `a/f${i}.txt`, data: '' })) };
  assert.equal(validateBackup(many).ok, false);
  assert.equal(backup.MAX_FILES, 3000); assert.equal(backup.MAX_BYTES, 100 * 1024 * 1024); assert.equal(backup.MAX_FILE_BYTES, 20 * 1024 * 1024);
  const two = bundleOf({ 'a/cat.json': OK_CAT('A'), 'a/b.txt': 'x'.repeat(100) });
  assert.equal(validateBackup(two, { maxFiles: 1 }).ok, false);                 // count
  assert.equal(validateBackup(two, { maxBytes: 50 }).ok, false);                // total
  assert.equal(validateBackup(two, { maxFileBytes: 60 }).ok, false);            // one file
  assert.equal(validateBackup(two, { maxFileBytes: 60, maxBytes: 1e6 }).errors[0], 'the backup is too big');
  assert.equal(validateBackup(two).ok, true);

  // export: the size of a file is asked with stat BEFORE it is read
  const root = catsFolder();
  const reads = [];
  const spy = { ...fs, statSync: p => (String(p).endsWith('stand.png') ? { size: 21 * 1024 * 1024 } : fs.statSync(p)),
    readFileSync: (p, ...r) => { reads.push(String(p)); return fs.readFileSync(p, ...r); } };
  assert.throws(() => createBackup({ settings: DEFAULTS, userRoot: root, appVersion: '1', fsApi: spy }), /too big/);
  assert.ok(!reads.some(p => p.endsWith('stand.png')), reads.join());
  assert.throws(() => createBackup({ settings: DEFAULTS, userRoot: root, appVersion: '1', caps: { maxFiles: 1 } }), /too big/);

  // import: the backup file's size is checked with stat before it is read
  const h = harness({});
  const file = path.join(tmp(), 'huge.json'); fs.writeFileSync(file, '{}');
  const readSeen = [];
  h.fsApi.statSync = p => (p === file ? { size: backup.MAX_BACKUP_FILE_BYTES + 1 } : fs.statSync(p));
  h.fsApi.readFileSync = (p, ...r) => { readSeen.push(p); return fs.readFileSync(p, ...r); };
  h.dialogs.open = [file];
  const res = await h.call('help:import');
  assert.equal(res.status, 'error');
  assert.ok(!readSeen.includes(file));
});

test('backup: written to .tmp then renamed; export reports skipped files', () => {
  const root = catsFolder();
  putFiles(root, { 'tiger/a/b/c/d.png': PNG, 'Bad Name/cat.json': '{}', 'stray.txt': 'x' });   // too deep, not a slug folder, not in a cat
  const out = tmp(), file = path.join(out, 'b.json');
  const calls = [];
  const spy = { ...fs, writeFileSync: (p, ...r) => { calls.push(['write', path.basename(p)]); return fs.writeFileSync(p, ...r); }, renameSync: (a, b) => { calls.push(['rename', path.basename(a), path.basename(b)]); return fs.renameSync(a, b); } };
  const r = writeBackup({ file, settings: DEFAULTS, userRoot: root, appVersion: '1', fsApi: spy });
  assert.deepEqual(calls, [['write', 'b.json.tmp'], ['rename', 'b.json.tmp', 'b.json']]);
  assert.deepEqual(fs.readdirSync(out), ['b.json']);
  assert.deepEqual({ cats: r.cats, files: r.files, skipped: r.skipped, leftOut: r.leftOut }, { cats: 1, files: 2, skipped: 4, leftOut: [] });
  // an unreadable folder is counted, not silently ignored
  putFiles(root, { 'tiger/locked/x.png': PNG });
  const deny = { ...fs, readdirSync: (p, ...a) => { if (String(p).endsWith('locked')) throw new Error('EPERM'); return fs.readdirSync(p, ...a); } };
  assert.equal(createBackup({ settings: DEFAULTS, userRoot: root, appVersion: '1', fsApi: deny }).skipped, 5);
  assert.equal(validateBackup(JSON.parse(fs.readFileSync(file, 'utf8'))).ok, true);
  // a failed write leaves the previous backup alone and no .tmp behind
  const bad = { ...fs, writeFileSync: p => { fs.writeFileSync(p, 'half'); throw new Error('ENOSPC'); } };
  assert.throws(() => writeBackup({ file, settings: DEFAULTS, userRoot: root, appVersion: '1', fsApi: bad }), /ENOSPC/);
  assert.deepEqual(fs.readdirSync(out), ['b.json']);
  assert.equal(validateBackup(JSON.parse(fs.readFileSync(file, 'utf8'))).ok, true);
});

/* ---------------- handlers ---------------- */

function writeTemp(bundle) { const f = path.join(tmp(), 'in.json'); fs.writeFileSync(f, JSON.stringify(bundle)); return f; }

// The handlers with a fake ipcMain, dialog, clipboard and settings. `calls` records every touch.
function harness({ existing = {}, settings = {}, fsApi } = {}) {
  const { userData, userRoot } = area(existing);
  const appSender = { id: 'app' }, overlaySender = { id: 'overlay' };
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const dialogs = { open: [], save: null, confirm: 0, messages: [] };
  const calls = [];
  const dialog = {
    showOpenDialog: async () => { calls.push('open'); return dialogs.open.length ? { canceled: false, filePaths: dialogs.open } : { canceled: true, filePaths: [] }; },
    showSaveDialog: async () => { calls.push('save'); return dialogs.save ? { canceled: false, filePath: dialogs.save } : { canceled: true }; },
    showMessageBox: async (_w, o) => { calls.push('message'); dialogs.messages.push(o); return { response: dialogs.confirm }; },
  };
  const clip = [];
  const clipboard = { writeText: t => { calls.push('clipboard'); clip.push(t); } };
  let current = normalizeSettings(settings);
  const replaced = [];
  const h = { userData, userRoot, dialogs, calls, clip, replaced, reloaded: 0, appSender, overlaySender, handlers };
  h.fsApi = fsApi ? { ...fsApi } : { ...fs };
  const away = { snapshot() { calls.push('away.snapshot'); return { reasons: [] }; }, comeBack() { calls.push('away.comeBack'); }, showAnyway() { calls.push('away.showAnyway'); } };
  const log = createLog({ dir: path.join(userData, 'logs'), home: '', username: '' });
  const reg = help().registerHelp({
    ipcMain, fromApp: e => e.sender === appSender, dialog, clipboard, fsApi: h.fsApi, away, appLog: log,
    getSettings: () => current, userRoot, userData, appVersion: '9.9.9',
    change: async () => { calls.push('change'); },
    replaceSettings: async next => { calls.push('replaceSettings'); replaced.push(next); current = next; },
    reloadCats: async () => { h.reloaded++; if (h.reloadHook) await h.reloadHook(); },
    getCatIds: () => ['molly', 'ciggy', ...fs.readdirSync(userRoot)],
    facts: () => ({ version: '9.9.9', platform: 'win32', osVersion: 'Windows 11', arch: 'x64', sessionType: 'Windows', trackerKind: 'win32', displays: [{ width: 1920, height: 1080, scale: 1 }], settings: current, catCount: 1, shownCount: 1, reducedMotionOS: false, catWords: ['Tiger'] }),
  });
  h.away = away; h.log = log; h.channels = reg.channels; h.ready = reg.ready;
  h.call = async (ch, ...args) => { await reg.ready; return handlers.get(ch)({ sender: appSender }, ...args); };
  h.callFrom = async (sender, ch, ...args) => { await reg.ready; return handlers.get(ch)({ sender }, ...args); };
  h.current = () => current;
  return h;
}

test('help handlers: every help:* and away:* handler returns not-allowed for a foreign sender (overlay window) and does not touch dialog, clipboard, fs or change', async () => {
  const fsTouched = [];
  const watched = new Proxy(fs, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { fsTouched.push(String(k)); return t[k](...a); } : t[k]) });
  const h = harness({ fsApi: watched, existing: { 'tiger/cat.json': OK_CAT('Tiger') } });
  const before = snap(h.userData);
  await h.ready;
  const expected = ['help:diagnostics', 'help:copy', 'help:export', 'help:import', 'help:reset', 'away:get', 'away:comeBack', 'away:showAnyway'];
  assert.deepEqual([...h.handlers.keys()].sort(), [...expected].sort());
  fsTouched.length = 0; h.calls.length = 0;
  for (const ch of expected) {
    assert.deepEqual(await h.callFrom(h.overlaySender, ch, 'x'.repeat(10)), { status: 'error', reason: 'not allowed' }, ch);
    assert.deepEqual(await h.callFrom({ id: 'stranger' }, ch), { status: 'error', reason: 'not allowed' }, ch);
    assert.deepEqual(await h.callFrom(undefined, ch), { status: 'error', reason: 'not allowed' }, ch);
  }
  assert.deepEqual(h.calls, []);          // no dialog, clipboard, change, away
  assert.deepEqual(fsTouched, []);
  assert.deepEqual(h.replaced, []); assert.equal(h.reloaded, 0);
  assert.deepEqual(snap(h.userData), before);
});

test('help handlers: reset from an overlay does nothing', async () => {
  const h = harness({ settings: { look: '3d', size: 'L' } });
  const res = await h.callFrom(h.overlaySender, 'help:reset');
  assert.equal(res.reason, 'not allowed');
  assert.equal(h.replaced.length, 0);
  assert.equal(h.current().look, '3d');
  const ok = await h.call('help:reset');   // from the app window it does reset, to the defaults
  assert.equal(h.replaced.length, 1);
  assert.deepEqual(h.replaced[0], defaultSettings());
  assert.equal(ok.look, 'pixel');
  // this PC's startup entry and screen choice survive a reset; paused goes back to false
  const k = harness({ settings: { look: '3d', startWithWindows: true, display: 2, paused: true } });
  await k.call('help:reset');
  assert.deepEqual({ ...k.replaced[0] }, { ...defaultSettings(), startWithWindows: true, display: 2 });
  assert.equal(k.replaced[0].paused, false);
  assert.match(help().RESET_DETAIL, /Start with Windows/); assert.match(help().RESET_DETAIL, /screen/);
});

test('help handlers: import: cancel path and confirm text names the replace behaviour, undo copy and the ignored settings', async () => {
  const files = { 'tiger/cat.json': OK_CAT('New'), 'tiger/new.png': PNG };
  const h = harness({ existing: { 'tiger/cat.json': OK_CAT('Old'), 'tiger/old.png': PNG } });
  const before = snap(h.userData);
  assert.deepEqual(await h.call('help:import'), { status: 'cancelled' });          // file dialog cancelled
  h.dialogs.open = [writeTemp(bundleOf(files))];
  h.dialogs.confirm = 1;                                                           // "Cancel" in the confirmation
  assert.deepEqual(await h.call('help:import'), { status: 'cancelled' });
  assert.deepEqual(snap(h.userData), before);
  assert.equal(h.replaced.length, 0);
  const text = h.dialogs.messages.map(m => `${m.message}\n${m.detail}`).join('\n');
  assert.match(text, /same folder name are replaced/);
  assert.match(text, /restore-undo/);
  assert.match(text, /Start with Windows/); assert.match(text, /pause/); assert.match(text, /screen/);
  assert.match(text, /Restore 1 cat /);
  h.dialogs.confirm = 0;                                                           // now accept
  const res = await h.call('help:import');
  assert.deepEqual(res, { status: 'restored', cats: 1 });
  assert.equal(h.replaced.length, 1); assert.equal(h.reloaded, 1);
  assert.deepEqual(fs.readdirSync(path.join(h.userRoot, 'tiger')).sort(), ['cat.json', 'new.png']);
  assert.ok(fs.existsSync(path.join(h.userData, 'restore-undo', 'tiger', 'old.png')));
  // a file that is not a backup is an error, not a crash
  h.dialogs.open = [writeTemp({ hello: 1 })];
  assert.equal((await h.call('help:import')).status, 'error');
});

test('help handlers: diagnostics, copy, export and away from the app window', async () => {
  const h = harness({ existing: { 'tiger/cat.json': OK_CAT('Tiger'), 'tiger/a.png': PNG, 'tiger/x.exe': 'x' } });
  h.log.write('ERROR', `failed in ${os.homedir()} for Tiger`);
  const text = await h.call('help:diagnostics', 'My GPU');
  assert.match(text, /Graphics: My GPU/);
  assert.match(text, /Read it before you send it\./);
  assert.ok(!/Tiger/.test(text), text);
  assert.match(await h.call('help:diagnostics', 'g'.repeat(201)), /Graphics: unknown/);   // over 200 characters: ignored
  assert.match(await h.call('help:diagnostics', { evil: 1 }), /Graphics: unknown/);
  assert.equal(await h.call('help:copy', 'hello Tiger'), true);
  assert.equal(h.clip[0], 'hello <cat>');
  assert.equal((await h.call('help:export')).status, 'cancelled');
  const file = path.join(tmp(), 'out.json');
  h.dialogs.save = file;
  assert.deepEqual(await h.call('help:export'), { status: 'saved', cats: 1, files: 2, skipped: 1, leftOut: [] });
  assert.ok(validateBackup(JSON.parse(fs.readFileSync(file, 'utf8'))).ok);
  assert.deepEqual(await h.call('away:get'), { reasons: [] });
  await h.call('away:comeBack'); await h.call('away:showAnyway');
  assert.ok(h.calls.includes('away.comeBack') && h.calls.includes('away.showAnyway'));
});

/* ---------------- fix round 1 ---------------- */

test('backup: export leaves out cats that would not restore, and says which', async () => {
  const root = catsFolder();
  const sitless = JSON.stringify({ name: 'Rex', photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } } });
  putFiles(root, { 'rex/cat.json': sitless, 'stray/a.png': PNG });   // a pose photo deleted by hand; a folder with no cat.json
  fs.mkdirSync(path.join(root, 'empty'));                           // nothing to back up: not reported
  const out = path.join(tmp(), 'b.json');
  const r = writeBackup({ file: out, settings: DEFAULTS, userRoot: root, appVersion: '1' });
  assert.deepEqual({ cats: r.cats, files: r.files, leftOut: [...r.leftOut].sort() }, { cats: 1, files: 2, leftOut: ['rex', 'stray'] });
  const v = validateBackup(JSON.parse(fs.readFileSync(out, 'utf8')));
  assert.ok(v.ok, v.errors?.join());
  assert.equal(restoreBackup(v, area()).ok, true);   // what was exported can be restored
  const h = harness({ existing: { 'tiger/cat.json': OK_CAT('Tiger'), 'rex/cat.json': sitless } });
  h.dialogs.save = path.join(tmp(), 'h.json');
  assert.deepEqual(await h.call('help:export'), { status: 'saved', cats: 1, files: 1, skipped: 0, leftOut: ['rex'] });
});

test('log: user name %20 / encoded forms, NFC and NFD, short names by whole word', () => {
  assert.ok(!/jane|doe/i.test(redact('open file:///D:/bk/Jane%20Doe/x', { username: 'Jane Doe' })));
  const u = 'Zo\u00eb M\u00fcller';
  for (const form of [encodeURIComponent(u), encodeURI(u), u.normalize('NFD'), encodeURIComponent(u.normalize('NFD'))]) {
    assert.ok(!/m.{0,2}ller/i.test(redact(`x ${form} y`, { username: u })), form);
  }
  assert.equal(redact('pet Zo\u00eb sat', { words: ['Zoe\u0308'] }), 'pet <cat> sat');
  assert.equal(redact('pet Zoe\u0308 sat', { words: ['Zo\u00eb'] }), 'pet <cat> sat');
  assert.equal(redact('ab went to cab and ab.', { username: 'ab' }), '<user> went to cab and <user>.');
  assert.equal(redact('Jo and Joan', { words: ['Jo'] }), '<cat> and Joan');
});

test('restore: an earlier undo copy survives a restore whose first move fails; restoring is refused while one runs', async () => {
  const a = area({ 'tiger/cat.json': OK_CAT('Current') });
  fs.mkdirSync(path.join(a.userData, 'restore-undo', 'tiger'), { recursive: true });
  fs.writeFileSync(path.join(a.userData, 'restore-undo', 'tiger', 'cat.json'), OK_CAT('Previous'));
  const r = restore(a, { 'tiger/cat.json': OK_CAT('New') }, failingRename(1));
  assert.equal(r.ok, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.userData, 'restore-undo', 'tiger', 'cat.json'), 'utf8')).name, 'Previous');   // not deleted before the move succeeded
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.userRoot, 'tiger', 'cat.json'), 'utf8')).name, 'Current');

  const h = harness({ existing: { 'tiger/cat.json': OK_CAT('Old') } });
  let release; h.reloadHook = () => new Promise(res => { release = res; });
  h.dialogs.open = [writeTemp(bundleOf({ 'tiger/cat.json': OK_CAT('New') }))];
  const first = h.call('help:import');
  while (!release) await new Promise(r => setTimeout(r, 5));   // the first import is waiting inside reloadCats()
  const second = await h.call('help:import');
  assert.equal(second.status, 'error');
  assert.match(second.reason, /already/);
  release();
  assert.equal((await first).status, 'restored');
  h.reloadHook = null;
  assert.equal((await h.call('help:import')).status, 'restored');   // the flag is released again
});

test('restore: a failed rollback says where the cats are; recoverRestore puts them back (only after an interrupted restore)', () => {
  const a = area({ 'tiger/cat.json': OK_CAT('Old'), 'tiger/old.png': PNG });
  const before = snap(a.userRoot);
  // rename 1 moves tiger aside, 2 (placing the new one) fails, 3 (the rollback) fails too
  let n = 0;
  const flaky = { ...fs, renameSync: (...x) => { n++; if (n === 2 || n === 3) throw new Error('EPERM: injected'); return fs.renameSync(...x); } };
  const r = restore(a, { 'tiger/cat.json': OK_CAT('New') }, flaky);
  assert.equal(r.ok, false);
  assert.ok(!/as they were/.test(r.reason), r.reason);
  assert.match(r.reason, /restore-undo/);
  assert.equal(fs.existsSync(path.join(a.userRoot, 'tiger')), false);   // the cat is only in restore-undo now
  assert.deepEqual(stagingLeft(a.userData), []);
  assert.deepEqual(recoverRestore(a.userData, a.userRoot), ['tiger']);   // what the app does at the next start
  assert.deepEqual(snap(a.userRoot), before);
  assert.deepEqual(recoverRestore(a.userData, a.userRoot), []);

  // no interrupted restore: a cat the user deleted later is NOT brought back from the undo folder
  const b = area({ 'tiger/cat.json': OK_CAT('Old') });
  assert.equal(restore(b, { 'tiger/cat.json': OK_CAT('New') }).ok, true);
  fs.rmSync(path.join(b.userRoot, 'tiger'), { recursive: true });
  assert.deepEqual(recoverRestore(b.userData, b.userRoot), []);
  assert.equal(fs.existsSync(path.join(b.userRoot, 'tiger')), false);
});

/* ---------------- fix round 2 ---------------- */

test('recoverRestore: only the ids in the marker come back; an old undo copy of a deleted cat stays deleted', () => {
  const a = area({ 'alpha/cat.json': OK_CAT('Alpha') });
  const undo = path.join(a.userData, 'restore-undo');
  putFiles(undo, { 'ghost/cat.json': OK_CAT('Deleted long ago'), 'bravo/cat.json': OK_CAT('Bravo old') });   // ghost: undo copy of a cat the user later deleted
  fs.writeFileSync(path.join(undo, '.swapping'), 'bravo');                                                    // a crashed import of bravo
  assert.deepEqual(recoverRestore(a.userData, a.userRoot), ['bravo']);
  assert.equal(fs.existsSync(path.join(a.userRoot, 'ghost')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.userRoot, 'bravo', 'cat.json'), 'utf8')).name, 'Bravo old');
  assert.ok(fs.existsSync(path.join(undo, 'ghost')));          // left alone
  assert.equal(fs.existsSync(path.join(undo, '.swapping')), false);
  assert.deepEqual(recoverRestore(a.userData, a.userRoot), []);
});

test('restore: a backup keeps each cat\'s size for the cats that exist now and drops it for the rest', () => {
  const v = validateBackup(bundleOf({ 'tiger/cat.json': OK_CAT('Tiger') }));
  const withSizes = { ...bundleOf({ 'tiger/cat.json': OK_CAT('Tiger') }), settings: { cats: { tiger: { size: 0.7 }, molly: { size: 1.3 }, ghost: { size: 1.3 }, ciggy: { size: 1 } } } };
  const bundle = validateBackup(withSizes);
  assert.equal(bundle.ok, true);
  assert.equal(bundle.settings.cats.tiger.size, 0.7, 'the backup file itself carries sizes through normalizeSettings');
  const after = settingsAfterRestore(bundle.settings, normalizeSettings({ display: 1 }), ['molly', 'ciggy', 'tiger']);
  assert.equal(after.cats.tiger.size, 0.7); assert.equal(after.cats.molly.size, 1.3);
  assert.equal('ghost' in after.cats, false, 'no entry, so no size, for a cat that is not there');
  assert.equal('size' in after.cats.ciggy, false, '1 is never stored');
  assert.equal(v.ok, true);
  // backup then restore round-trips a size
  const made = createBackup({ settings: { cats: { molly: { size: 1.15 } } }, userRoot: tmp(), appVersion: '1' });
  assert.equal(made.bundle.settings.cats.molly.size, 1.15);
});
