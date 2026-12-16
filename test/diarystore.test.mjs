import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDiary, saveDiary, wipeDiary, registerDiary, createDiaryKeeper, MAX_BYTES } from '../src/main/diarystore.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-diary-'));
const DAYS = { '2026-12-14': { molly: { pets: 2, sleep: 30, windows: 1 } } };
const file = d => path.join(d, 'diary.json');

test('diarystore: save then load round-trips; the write is atomic (no .tmp left)', () => {
  const dir = tmp();
  saveDiary(dir, DAYS);
  assert.deepEqual(loadDiary(dir), DAYS);
  assert.deepEqual(fs.readdirSync(dir), ['diary.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file(dir), 'utf8')), { v: 1, days: DAYS });
  assert.deepEqual(loadDiary(tmp()), {}, 'a missing file is an empty diary');
  fs.rmSync(dir, { recursive: true });
});

test('diary: huge or key-flooded file is refused and backed up', () => {
  // over 1 MB: refused unread, kept as .bak
  let dir = tmp();
  fs.writeFileSync(file(dir), JSON.stringify({ v: 1, days: DAYS }) + ' '.repeat(MAX_BYTES));
  assert.deepEqual(loadDiary(dir), {});
  assert.ok(!fs.existsSync(file(dir)) && fs.existsSync(path.join(dir, 'diary.json.bak')));
  // zero length and corrupt: kept as .bak, empty
  for (const text of ['', '{ not json', '[1,2', 'null']) {
    dir = tmp(); fs.writeFileSync(file(dir), text);
    assert.deepEqual(loadDiary(dir), {}, JSON.stringify(text));
    if (text !== 'null') assert.ok(fs.existsSync(path.join(dir, 'diary.json.bak')), `${JSON.stringify(text)} kept as .bak`);
  }
  // under 1 MB but flooded with keys and cats: only 14 dates and 12 cats a date are read, the newest first
  dir = tmp();
  const days = {};
  for (let i = 0; i < 3000; i++) days[`2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`] = { molly: { pets: 1 } };
  for (let i = 0; i < 40; i++) days[`2027-01-${String(1 + i % 28).padStart(2, '0')}`] = Object.fromEntries(Array.from({ length: 200 }, (_, k) => [`cat${k}`, { pets: k + 1 }]));
  fs.writeFileSync(file(dir), JSON.stringify({ v: 1, days }));
  const size = fs.statSync(file(dir)).size;
  assert.ok(size < MAX_BYTES, `test file is ${size} bytes`);
  const out = loadDiary(dir);
  assert.ok(Object.keys(out).length <= 14);
  for (const day of Object.values(out)) assert.ok(Object.keys(day).length <= 12);
  assert.ok(Object.keys(out).every(k => k >= '2026-12-01' || k.startsWith('2027')), 'the newest dates win');
});

test('diary: off wipes both files and retries after a failed unlink', () => {
  const dir = tmp();
  saveDiary(dir, DAYS);
  fs.writeFileSync(path.join(dir, 'diary.json.bak'), 'old');
  assert.equal(wipeDiary(dir), true);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(wipeDiary(dir), true, 'nothing there is fine');

  // a failing unlink (the file is busy): wipe says so; the keeper tries again on the minute timer
  saveDiary(dir, DAYS);
  fs.writeFileSync(path.join(dir, 'diary.json.bak'), 'old');
  let fail = true;
  const flaky = { ...fs, unlinkSync: p => { if (fail && p.endsWith('diary.json')) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; } return fs.unlinkSync(p); } };
  assert.equal(wipeDiary(dir, { fs: flaky }), false);
  assert.ok(fs.existsSync(file(dir)) && !fs.existsSync(path.join(dir, 'diary.json.bak')), 'the other file went');
  const logs = [];
  let on = false;
  const store = { load: loadDiary, save: saveDiary, wipe: d => wipeDiary(d, { fs: flaky }), exists: d => fs.existsSync(file(d)) };
  const keeper = createDiaryKeeper({ dir, source: () => null, enabled: () => on, store, log: m => logs.push(m) });
  keeper.changed();
  assert.ok(fs.existsSync(file(dir)) && logs.length === 1, 'the failure is logged');
  keeper.minute();
  assert.ok(fs.existsSync(file(dir)) && logs.length === 2, 'tried again on the minute, failed again');
  fail = false;
  keeper.minute();
  assert.ok(!fs.existsSync(file(dir)), 'the next minute deletes it');
  const calls = [];
  const counting = createDiaryKeeper({ dir, source: () => null, enabled: () => false, store: { ...store, wipe: d => { calls.push(d); return true; }, exists: () => false } });
  counting.minute();
  assert.equal(calls.length, 0, 'no file, no unlink attempt');
});

test('diary: write failure is logged, memory kept', () => {
  const dir = tmp();
  const part = { dirty: true, enabled: true, snapshot: () => DAYS, markSaved() { this.dirty = false; }, today: () => '2026-12-14' };
  const logs = [];
  let failing = true;
  const store = { load: loadDiary, save: (d, days) => { if (failing) throw new Error('disk full'); saveDiary(d, days); }, wipe: wipeDiary, exists: () => false };
  const keeper = createDiaryKeeper({ dir, source: () => part, enabled: () => true, store, log: m => logs.push(m) });
  keeper.minute();
  assert.equal(part.dirty, true, 'still dirty: it will be tried again');
  assert.equal(logs.length, 1); assert.match(logs[0], /disk full/);
  assert.deepEqual(keeper.get().days, DAYS, 'the page still gets the numbers from memory');
  failing = false;
  keeper.minute();
  assert.equal(part.dirty, false);
  assert.deepEqual(loadDiary(dir), DAYS);
  // a failed rename leaves no tmp file behind and the old file intact
  const old = loadDiary(dir);
  const badRename = { ...fs, renameSync: () => { throw new Error('locked'); } };
  assert.throws(() => saveDiary(dir, { '2026-12-15': { molly: { pets: 9 } } }, { fs: badRename }), /locked/);
  assert.deepEqual(fs.readdirSync(dir), ['diary.json']);
  assert.deepEqual(loadDiary(dir), old);
  // nothing to say (a fresh start) writes no file
  const empty = { dirty: true, enabled: true, snapshot: () => ({}), markSaved() { this.dirty = false; }, today: () => '' };
  const dir2 = tmp();
  createDiaryKeeper({ dir: dir2, source: () => empty, enabled: () => true }).minute();
  assert.equal(empty.dirty, false); assert.deepEqual(fs.readdirSync(dir2), []);
});

test('diary: keeper start loads into the part when on, wipes when off; flush saves or wipes', () => {
  const dir = tmp();
  saveDiary(dir, DAYS);
  let loaded = null;
  const part = { dirty: false, enabled: true, snapshot: () => DAYS, markSaved() { this.dirty = false; }, today: () => 'x', load: d => { loaded = d; } };
  let on = true;
  const keeper = createDiaryKeeper({ dir, source: () => part, enabled: () => on });
  keeper.start();
  assert.deepEqual(loaded, DAYS);
  part.dirty = true; fs.rmSync(file(dir));
  keeper.flush();
  assert.deepEqual(loadDiary(dir), DAYS, 'flush at quit saves a dirty diary');
  on = false;
  keeper.flush();
  assert.deepEqual(fs.readdirSync(dir), [], 'flush while off leaves nothing');
  assert.deepEqual(keeper.get(), { enabled: false, today: 'x', days: {} });
});

test('diary: the channel answers the app window only', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  registerDiary({ ipcMain, fromApp: e => e.app === true, get: () => ({ enabled: true, today: '2026-12-14', days: DAYS }) });
  assert.deepEqual([...handlers.keys()], ['diary:get']);
  const fn = handlers.get('diary:get');
  assert.equal(fn({ app: false }), null, 'an overlay gets nothing');
  const got = fn({ app: true });
  assert.deepEqual(got, { enabled: true, today: '2026-12-14', days: DAYS });
  assert.notEqual(got.days, DAYS, 'a copy');
  const off = createDiaryKeeper({ dir: tmp(), source: () => ({ enabled: false, today: () => 'd', snapshot: () => DAYS }), enabled: () => true });
  const h2 = new Map();
  registerDiary({ ipcMain: { handle: (c, f) => h2.set(c, f) }, fromApp: () => true, get: () => off.get() });
  assert.deepEqual(h2.get('diary:get')({}), { enabled: false, today: 'd', days: {} });
  registerDiary({ ipcMain: { handle: (c, f) => h2.set(c, f) }, fromApp: () => true, get: () => { throw new Error('x'); } });
  assert.deepEqual(h2.get('diary:get')({}), { enabled: false, today: '', days: {} });
});
