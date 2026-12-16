import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createDiaryPart } from '../src/renderer/logic/parts/diary.mjs';
import { createDiary, normalizeDiary, dayKey, keyBefore, daysBetween } from '../src/renderer/logic/diary.mjs';
import { todayLines, emptyLine, duration, weekStrip } from '../src/renderer/logic/diarytext.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const WIN = { id: 'w1', left: 300, right: 1200, top: 400, bottom: 900 };

function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Molly and Ciggy on one display; a wall clock (Date) the test can move; the diary part alone.
function rig({ settings = {}, windows = [], seed = 5, world = true } = {}) {
  let clock = 1000;
  const date = { d: new Date(2026, 11, 14, 12) };
  const brain = createBrain({ now: () => clock, random: seeded(seed), partRandom: seeded(seed + 9), cats: starters, partFactories: [api => createDiaryPart(api, { clock: () => date.d })], modSources: [] });
  brain.setSettings({ activity: 'normal', ...settings });
  if (world) brain.setWorld({ windows, displays: [A] });
  const part = brain.part('diary');
  const cat = id => brain.cats.get(id);
  const run = (s, each) => { for (let k = 0; k < s - 1e-9; k += 0.25) { clock += 0.25; const f = brain.tick(); if (each) each(f); } };
  const asleep = id => { const c = cat(id); c.state = 'sleep'; c.t0 = clock; c.dur = Infinity; c.data = {}; return c; };
  const day = id => part.snapshot()[dayKey(date.d)]?.[id] ?? {};
  return { brain, part, cat, run, asleep, day, date, now: () => clock, adv: s => { clock += s; } };
}

/* ---------- the numbers ---------- */

test('diary: each kind of event is counted for the right cat and day; a new day starts at local midnight', () => {
  let t = new Date(2026, 11, 14, 23);
  const di = createDiary({ now: () => t });
  di.add('molly', 'windows'); di.add('molly', 'windows'); di.add('molly', 'pets'); di.add('ciggy', 'plays');
  di.addSleep('molly', 20, 'floor'); di.addSleep('molly', 10, 'window');
  di.addWalk('molly', 0.4); di.addWalk('molly', 0.7);
  di.addCuddle('molly', 'ciggy'); di.addCuddle('molly', 'ciggy');
  const d = di.snapshot()['2026-12-14'];
  assert.equal(d.molly.windows, 2); assert.equal(d.molly.pets, 1); assert.equal(d.ciggy.plays, 1);
  assert.equal(d.molly.sleep, 30); assert.deepEqual(d.molly.sleepAt, { floor: 20, window: 10 });
  assert.equal(d.molly.walk, 1.1); assert.deepEqual(d.molly.cuddles, { ciggy: 2 });
  t = new Date(2026, 11, 15, 0, 0, 1); di.add('molly', 'pets');
  assert.equal(di.snapshot()['2026-12-15'].molly.pets, 1);
  assert.equal(di.snapshot()['2026-12-14'].molly.pets, 1);
});

test('diary: only the last 7 days are kept across normal midnights; sleep is capped per day; off clears', () => {
  let t = new Date(2026, 11, 1, 9);
  const di = createDiary({ now: () => t });
  for (let i = 0; i < 10; i++) { t = new Date(2026, 11, 1 + i, 9); di.add('molly', 'pets'); }
  const keys = Object.keys(di.snapshot()).sort();
  assert.equal(keys.length, 7); assert.equal(keys[0], '2026-12-04');
  di.addSleep('molly', 5000, 'floor');
  assert.equal(di.snapshot()['2026-12-10'].molly.sleep, 960, 'a cat does not nap more than 16 h a day');
  di.setEnabled(false); di.add('molly', 'pets');
  assert.deepEqual(di.snapshot(), {});
  di.setEnabled(true); di.add('molly', 'pets');
  assert.equal(di.snapshot()['2026-12-10'].molly.pets, 1);
  assert.equal(keyBefore('2026-03-01', 1), '2026-02-28'); assert.equal(daysBetween('2026-12-14', '2026-12-16'), 2);
});

test('diary: bad clock does not prune', () => {
  const data = { '2026-12-10': { molly: { pets: 3 } }, '2026-12-12': { molly: { pets: 1 } }, '2026-12-14': { molly: { pets: 2 } } };
  let t = new Date(2026, 11, 14, 9);
  const di = createDiary({ now: () => t, data });
  // the clock goes back a year: the count lands in its own key and nothing is pruned
  t = new Date(2025, 11, 14, 9); di.add('molly', 'pets'); di.addSleep('molly', 10, 'floor');
  assert.deepEqual(Object.keys(di.snapshot()).sort(), ['2025-12-14', '2026-12-10', '2026-12-12', '2026-12-14']);
  assert.equal(di.snapshot()['2026-12-14'].molly.pets, 2, 'the saved days are untouched');
  // a leap of 30 days forward in one run counts into the new day but prunes nothing until the next launch
  t = new Date(2027, 0, 13, 9); di.add('molly', 'pets');
  assert.deepEqual(Object.keys(di.snapshot()).sort(), ['2025-12-14', '2026-12-10', '2026-12-12', '2026-12-14', '2027-01-13']);
  // the next launch (a new diary on the saved file) prunes by that day
  const again = createDiary({ now: () => t, data: di.snapshot() });
  assert.deepEqual(Object.keys(again.snapshot()), ['2027-01-13']);
  // a launch with the clock behind the newest saved day prunes nothing
  const behind = createDiary({ now: () => new Date(2026, 11, 1), data });
  assert.equal(Object.keys(behind.snapshot()).length, 3);
});

test('diary: no screens or titles in the stored JSON', () => {
  const raw = { days: { '2026-12-14': { molly: { pets: 1, sleep: 5, screens: [1, 2], title: 'Secret doc', displayId: 9, at: '12:30', cuddles: { ciggy: 1, 'Not A Slug': 2 } }, 'Bad Id': { pets: 1 } } } };
  const out = normalizeDiary(raw);
  const text = JSON.stringify(out);
  assert.deepEqual(out, { '2026-12-14': { molly: { pets: 1, sleep: 5, cuddles: { ciggy: 1 } } } });
  assert.ok(!/screens|title|display|Secret|12:30/.test(text));
  const part = rig();
  part.part.load({ '2026-12-14': { molly: { screens: [1], pets: 2 } } });
  assert.ok(!JSON.stringify(part.part.snapshot()).includes('screens'));
});

test('diary: wording says "bottom of the screen"', () => {
  const src = readFileSync(new URL('../src/renderer/logic/diarytext.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('bottom of the screen'));
  assert.ok(!/taskbar/i.test(src), 'no "taskbar" in the wording');
  assert.ok(!/at a stretch|in one go|\b30 min\b/i.test(src), 'no claim about a long stretch');
  const lines = todayLines({ sleep: 130, sleepAt: { floor: 110, window: 20 }, windows: 6, pets: 4, cuddles: { ciggy: 2 }, plays: 3, walk: 5 }, id => id[0].toUpperCase() + id.slice(1));
  assert.equal(lines[0], 'Napped 2 h 10 min, mostly at the bottom of the screen');
  assert.deepEqual(lines.slice(1), ['Climbed onto 6 windows', 'Petted 4 times', 'Cuddled with Ciggy twice']);
  assert.ok(!lines.some(l => /!|\d:\d\d|screens? visited/i.test(l)));
  assert.equal(todayLines({ plays: 2, walk: 1 }, x => x, 9).join('|'), 'Played twice|Wandered about a screen width');
  assert.equal(todayLines({ sleep: 0.4 }).length, 0);
  assert.match(emptyLine('Molly', false), /Nothing in Molly's diary yet/);
  assert.equal(duration(120), '2 h'); assert.equal(duration(45), '45 min'); assert.equal(duration(0.2), '');
});

test('diary: the 7-bar strip has a text equivalent', () => {
  const days = { '2026-12-14': { molly: { sleep: 130 } }, '2026-12-13': { molly: { sleep: 65 } } };
  const strip = weekStrip(days, 'molly', '2026-12-14');
  assert.equal(strip.length, 7); assert.equal(strip[6].label, 'Today: 2 h 10 min asleep'); assert.equal(strip[6].blocks, 8);
  assert.equal(strip[5].label, 'Sunday: 1 h 5 min asleep'); assert.equal(strip[0].blocks, 0);
  assert.equal(strip[0].label, 'Tuesday: no naps seen', 'a bar with no height still says what it is');
  assert.ok(strip.every(d => d.label.includes(':')), 'every bar has a label');
});

/* ---------- the part, watching the cats ---------- */

test('diary: the part is found as brain.part("diary") and stays quiet with no world input', () => {
  const r = rig({ world: false });
  assert.ok(r.part && typeof r.part.snapshot === 'function' && r.part.enabled === true);
  r.run(2);
  assert.deepEqual(r.part.snapshot(), {});
  assert.equal(r.part.dirty, false);
});

test('diary: a nap counts the time between ticks, not now() minus its start', () => {
  const r = rig();
  r.run(0.5);
  r.asleep('molly');
  r.run(60);
  const min = r.day('molly').sleep;
  assert.ok(min > 0.95 && min < 1.02, `a minute asleep is about 1 min, got ${min}`);
  assert.equal(r.day('molly').sleepAt.floor, min);
  // a long gap between two ticks (the PC was frozen) adds only a couple of seconds
  r.adv(3600); r.brain.tick();
  assert.ok(r.day('molly').sleep < min + 0.05, 'a frozen hour is not a nap');
});

test('diary: a far-future key does not block counting today, and prunes nothing', () => {
  const data = { '2030-01-01': { molly: { pets: 1 } }, '2026-12-10': { molly: { pets: 3 } } };
  const t = new Date(2026, 11, 14, 9);
  const di = createDiary({ now: () => t, data });
  di.add('molly', 'pets');
  const s = di.snapshot();
  assert.equal(s['2026-12-14'].molly.pets, 1, 'counted into today');
  assert.ok(s['2030-01-01'] && s['2026-12-10'], 'nothing erased');
});

test('diary: a stray future key does not stop old days being pruned', () => {
  const run = withFuture => {
    let t = new Date(2026, 11, 1, 9);
    const data = {};
    for (let i = 0; i < 13; i++) data[dayKey(new Date(2026, 10, 18 + i))] = { molly: { pets: 1 } };
    if (withFuture) data['2030-01-01'] = { molly: { pets: 1 } };
    const di = createDiary({ now: () => t, data });
    for (let i = 0; i < 4; i++) { t = new Date(2026, 11, 2 + i, 9); di.add('molly', 'pets'); }
    return Object.keys(di.snapshot()).filter(k => k < '2029').sort();
  };
  const plain = run(false);
  assert.deepEqual(run(true), plain, 'real days are kept exactly as without the stray key');
  assert.ok(plain.length <= 7 && plain[0] >= '2026-11-29', plain.join());
});

test('diary: a gap with no ticks (paused, hidden, presenting) adds no nap time', () => {
  const r = rig();
  r.run(0.5); r.asleep('molly'); r.run(5);
  const before = r.day('molly').sleep;
  r.adv(2); r.brain.tick();
  r.adv(600); r.brain.tick();
  assert.equal(r.day('molly').sleep, before, 'time without ticks is discarded');
  r.run(5);
  assert.ok(r.day('molly').sleep > before, 'counting resumes');
});

test('diary: paused, hidden and covered cats add no nap time', () => {
  const r = rig();
  r.run(0.5); r.asleep('molly'); r.asleep('ciggy');
  r.run(10);
  const base = r.day('molly').sleep;
  assert.ok(base > 0.15);
  // paused
  r.brain.setSettings({ paused: true }); r.run(20);
  assert.equal(r.day('molly').sleep, base, 'paused adds nothing');
  r.brain.setSettings({ paused: false });
  // away (the cats are hidden by the app)
  r.asleep('molly'); r.run(0.5); const b2 = r.day('molly').sleep;
  r.brain.setAway(true); r.run(20);
  assert.equal(r.day('molly').sleep, b2, 'away adds nothing');
  r.brain.setAway(false);
  // a display covered by a full-screen app
  r.asleep('molly'); r.run(0.5); const b3 = r.day('molly').sleep;
  r.brain.setWorld({ windows: [], displays: [{ ...A, covered: true }] }); r.run(20);
  assert.equal(r.day('molly').sleep, b3, 'a covered display adds nothing');
  // a cat hidden in settings is gone from the brain
  r.brain.setWorld({ windows: [], displays: [A] });
  r.brain.setSettings({ cats: { ciggy: { shown: false } } }); r.run(20);
  assert.ok(!r.brain.cats.has('ciggy'));
});

test('diary: steered cat counts nothing', () => {
  const r = rig();
  r.run(0.5);
  const c = r.asleep('molly');
  r.run(1);
  r.brain.steer('molly');
  const base = r.day('molly');
  r.run(5);
  c.state = 'sleep'; c.dur = Infinity;
  r.run(10);
  assert.equal(r.day('molly').sleep, base.sleep, 'steered, no sleep counted');
  // her partner's pet or play next to her does not count for her either
  r.brain.input({ type: 'pet', id: 'molly' });
  r.run(1);
  assert.equal(r.day('molly').pets ?? 0, 0);
  r.brain.input({ type: 'pet', id: 'ciggy' });
  r.run(0.5);
  assert.equal(r.day('ciggy').pets, 1, 'the cat nobody steers is counted');
});

test('diary: a pet, a cuddle, a toy bat and a window landing are each counted once', () => {
  const r = rig();
  r.run(0.5);
  for (const id of ['molly', 'ciggy']) { const c = r.cat(id); c.state = 'stand'; c.dur = 99; c.t0 = r.now(); }
  r.brain.input({ type: 'pet', id: 'molly' });
  r.run(0.5);
  assert.equal(r.day('molly').pets, 1);
  // a cuddle for both, with the partner's id
  const m = r.cat('molly'), c = r.cat('ciggy');
  m.state = 'cuddle'; m.data = { partner: 'ciggy' }; c.state = 'cuddle'; c.data = { partner: 'molly' };
  r.run(0.5);
  assert.deepEqual(r.day('molly').cuddles, { ciggy: 1 }); assert.deepEqual(r.day('ciggy').cuddles, { molly: 1 });
  r.run(3);
  assert.deepEqual(r.day('molly').cuddles, { ciggy: 1 }, 'one cuddle is one count however long it lasts');
  // landing on the window counts; being carried onto it does not
  r.brain.setWorld({ windows: [WIN], displays: [A] });
  const w = r.cat('ciggy'); w.state = 'stand'; w.dur = 99; w.t0 = r.now();
  w.surface = { type: 'ledge', id: 'w1', y: WIN.top, offset: 100 }; w.x = WIN.left + 100; w.y = WIN.top;
  r.run(0.5);
  assert.equal(r.day('ciggy').windows, 1);
  const k = r.cat('molly'); k.state = 'held'; r.run(0.25);
  k.state = 'stand'; k.dur = 99; k.surface = { type: 'ledge', id: 'w1', y: WIN.top, offset: 200 }; k.x = WIN.left + 200; k.y = WIN.top;
  r.run(0.5);
  assert.equal(r.day('molly').windows ?? 0, 0, 'carried onto a window by the user');
});

test('diary: plays counted at most once per minute per cat', () => {
  const r = rig();
  r.run(0.5);
  const m = r.cat('molly');
  for (let i = 0; i < 12; i++) { m.state = 'stand'; m.dur = 99; r.run(0.25); m.state = 'bat'; m.dur = 99; r.run(0.25); }
  assert.equal(r.day('molly').plays, 1, 'twelve bats in six seconds are one play');
  r.run(61);
  m.state = 'stand'; r.run(0.25); m.state = 'bat'; r.run(0.25);
  assert.equal(r.day('molly').plays, 2);
  // wiggling the cursor: the walk to watch it
  const c = r.cat('ciggy');
  for (let i = 0; i < 10; i++) { c.state = 'stand'; r.run(0.25); c.state = 'walk'; c.data = { target: 500, next: { then: 'watch' } }; r.run(0.25); }
  assert.equal(r.day('ciggy').plays, 1);
});

test('diary: a walk counts screen widths on her own floor', () => {
  const r = rig();
  r.run(0.5);
  const m = r.cat('molly'); m.state = 'walk'; m.dur = Infinity; m.data = { target: 99999, next: null };
  m.x = 100;
  r.brain.tick();
  let x = 100;
  for (let i = 0; i < 40; i++) { x += 96; m.x = x; m.state = 'walk'; r.run(0.25); }
  const w = r.day('molly').walk;
  assert.ok(w > 1.9 && w < 2.1, `3840 px on a 1920 px floor is 2 widths, got ${w}`);
});

test('diary: turning the switch off clears the part and counts nothing; on starts fresh', () => {
  const r = rig();
  r.run(0.5); r.asleep('molly'); r.run(10);
  assert.ok(r.day('molly').sleep > 0);
  r.brain.setSettings({ diary: false });
  assert.equal(r.part.enabled, false); assert.deepEqual(r.part.snapshot(), {});
  r.asleep('molly'); r.run(10);
  assert.deepEqual(r.part.snapshot(), {});
  r.brain.setSettings({ diary: true });
  assert.equal(r.part.enabled, true); assert.deepEqual(r.part.snapshot(), {});
  r.asleep('molly'); r.run(10);
  assert.ok(r.day('molly').sleep > 0);
});

test('diary: before-quit finishes naps', () => {
  const r = rig();
  r.run(0.5); r.asleep('molly');
  r.run(10);
  const before = r.day('molly').sleep;
  r.adv(0.9);                  // the last tick was 0.9 s ago
  r.brain.finish();
  const after = r.day('molly').sleep;
  assert.ok(Math.abs((after - before) * 60 - 0.9) < 0.7, `the last 0.9 s are added (to 0.01 min), got ${(after - before) * 60} s`);
  r.brain.finish();            // twice in a row adds nothing more
  assert.equal(r.day('molly').sleep, after);
  // a paused cat gets nothing at quit either
  r.brain.setSettings({ paused: true }); r.adv(2); r.brain.finish();
  assert.equal(r.day('molly').sleep, after);
});

test('diary: counts only, nothing about times or places in the part output', () => {
  const r = rig({ windows: [WIN] });
  r.run(0.5); r.asleep('molly'); r.run(5);
  r.brain.input({ type: 'pet', id: 'ciggy' }); r.run(1);
  const text = JSON.stringify(r.part.snapshot());
  assert.ok(!/screens|title|display|\d\d:\d\d/.test(text), text);
});
