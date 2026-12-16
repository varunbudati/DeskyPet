import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { idleSeconds, createPresenceSampler, SAMPLE_MS } from '../src/main/presence.mjs';
const { createLoops } = createRequire(import.meta.url)('../src/main/loops.js');

test('presence: idleSeconds is 0 when the call throws and the pointer is unknown', () => {
  const boom = () => { throw new Error('no idle time here'); };
  assert.equal(idleSeconds({ systemIdle: boom, pointerKnown: false, lastMoveAt: 0, now: 3_600_000 }), 0, 'inert, not counting up from the start');
  assert.equal(idleSeconds({ systemIdle: boom, pointerKnown: false }), 0);
  assert.equal(idleSeconds({}), 0);
  assert.equal(idleSeconds(), 0);
  assert.equal(idleSeconds({ systemIdle: undefined, pointerKnown: false, lastMoveAt: 0, now: 99_000 }), 0);
  // the pointer is known: its own stillness stands in
  assert.equal(idleSeconds({ systemIdle: boom, pointerKnown: true, lastMoveAt: 10_000, now: 70_000 }), 60);
  assert.equal(idleSeconds({ systemIdle: boom, pointerKnown: true, lastMoveAt: 80_000, now: 70_000 }), 0, 'a clock that went back is 0');
  assert.equal(idleSeconds({ systemIdle: boom, pointerKnown: true, lastMoveAt: NaN, now: 70_000 }), 0);
  // a good system value wins, as a number or as a function
  assert.equal(idleSeconds({ systemIdle: 42, pointerKnown: false }), 42);
  assert.equal(idleSeconds({ systemIdle: () => 7.5, pointerKnown: true, lastMoveAt: 0, now: 99_000 }), 7.5);
});

test('presence: idleSeconds ignores NaN, negative, Infinity', () => {
  for (const bad of [NaN, -1, -0.001, Infinity, -Infinity, '12', null, {}, [], true]) {
    if (bad !== null) assert.equal(idleSeconds({ systemIdle: bad, pointerKnown: true, lastMoveAt: 0, now: 900_000 }), 0, `value ${String(bad)}`);
    assert.equal(idleSeconds({ systemIdle: () => bad, pointerKnown: true, lastMoveAt: 0, now: 900_000 }), 0, `returned ${String(bad)}`);
  }
  assert.equal(idleSeconds({ systemIdle: 0 }), 0);
  assert.ok(Number.isFinite(idleSeconds({ systemIdle: Number.MAX_VALUE })));
});

function fakeTimers() {
  const live = new Map(); let n = 0;
  return { live, setInterval: (fn, ms) => { const id = ++n; live.set(id, { fn, ms }); return id; }, clearInterval: id => live.delete(id) };
}

test('presence: sampler runs at 1 Hz and only when on', async () => {
  const timers = fakeTimers(), loops = createLoops(timers);
  const sent = []; let settings = { dayPresence: true, paused: false }, idle = 12, ptr = { x: 1, y: 1 };
  let now = 1_000_000;
  const brain = { input: ev => sent.push(ev) };
  const saved = [];
  const s = createPresenceSampler({ brain, loops, settings: () => settings, systemIdle: () => idle, pointer: () => ptr,
    clock: () => new Date(2026, 11, 15, 7, 30), nowMs: () => now, saveMorning: d => saved.push(d) });
  assert.equal(SAMPLE_MS, 1000);
  assert.equal(loops.has('presence'), false, 'nothing until sync()');
  s.sync();
  assert.equal(loops.has('presence'), true);
  loops.startAll();
  assert.equal(timers.live.size, 1);
  assert.equal([...timers.live.values()][0].ms, 1000, 'once a second, in its own loop');
  [...timers.live.values()][0].fn();
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0], saveMorning: typeof sent[0].saveMorning }, { type: 'presence', hour: 7.5, date: '2026-12-15', idleSeconds: 12, saveMorning: 'function' });
  sent[0].saveMorning('2026-12-15'); assert.deepEqual(saved, [], 'deferred'); await Promise.resolve(); assert.deepEqual(saved, ['2026-12-15']);
  // paused: no samples
  settings = { dayPresence: true, paused: true };
  [...timers.live.values()][0].fn();
  assert.equal(sent.length, 1);
  settings = { dayPresence: true, paused: false };
  // off: the loop is removed; on again: added again, running at once while the loops run
  settings = { dayPresence: false, paused: false }; s.sync();
  assert.equal(loops.has('presence'), false); assert.equal(timers.live.size, 0);
  assert.equal(s.sample(), false, 'a stray call while off sends nothing');
  assert.equal(sent.length, 1);
  settings = { dayPresence: true, paused: false }; s.sync(); s.sync();
  assert.equal(timers.live.size, 1, 'sync twice does not duplicate');
  // the loops registry stops it with the others (battery, lock, sleep) and starts it again
  loops.stopAll(); assert.equal(timers.live.size, 0);
  loops.startAll(); assert.equal(timers.live.size, 1);
  // a failing system call with an unknown pointer sends 0, never a growing number
  idle = () => { throw new Error('x'); };
  const s2 = createPresenceSampler({ brain, loops: createLoops(fakeTimers()), settings: () => ({ dayPresence: true }), systemIdle: () => { throw new Error('x'); }, pointer: () => null, nowMs: () => (now += 3_600_000) });
  s2.sample(); s2.sample();
  assert.deepEqual(sent.slice(-2).map(e => e.idleSeconds), [0, 0]);
});

test('presence: saveMorning never runs inside brain.tick (deferred), once per day', async () => {
  const { fileURLToPath } = await import('node:url');
  const { createBrain } = await import('../src/renderer/logic/brain.mjs');
  const { loadCats } = await import('../src/main/catstore.mjs');
  const { create } = await import('../src/renderer/logic/parts/presence.mjs');
  const cats = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
  let clock = 100, inTick = false;
  const brain = createBrain({ now: () => clock, cats, partFactories: [create] });
  brain.setSettings({ activity: 'normal' });
  brain.setWorld({ windows: [], displays: [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } }] });
  const saved = [];
  let hour = 7, date = new Date(2026, 11, 15, 7, 0);
  const s = createPresenceSampler({ brain, loops: createLoops(fakeTimers()), settings: () => ({ dayPresence: true }), systemIdle: () => 0, clock: () => date,
    saveMorning: d => saved.push([d, inTick]) });
  const tick = () => { inTick = true; clock += 0.05; brain.tick(); inTick = false; };
  s.sample();
  for (let i = 0; i < 5; i++) tick();
  assert.deepEqual(saved, [], 'not yet: queued, not run inside the tick');
  await Promise.resolve();
  assert.deepEqual(saved, [['2026-12-15', false]]);
  for (let i = 0; i < 3; i++) { s.sample(); tick(); }
  await Promise.resolve();
  assert.equal(saved.length, 1, 'once per day');
});

test('presence: the sampler tells the brain about a long gap (a screen lock stopped the loop), not about a short one or one while paused', async () => {
  const timers = fakeTimers(), loops = createLoops(timers);
  const sent = []; let settings = { dayPresence: true, paused: false }, now = 1_000_000;
  const s = createPresenceSampler({ brain: { input: ev => sent.push(ev) }, loops, settings: () => settings, systemIdle: () => 0, pointer: () => ({ x: 1, y: 1 }), nowMs: () => now });
  s.sync();
  now += 1000; s.sample();
  assert.equal(sent.at(-1).gapSeconds, undefined, 'a normal second');
  now += 5000; s.sample();
  assert.equal(sent.at(-1).gapSeconds, undefined, 'a stall of a few seconds');
  now += 3_600_000; s.sample();
  assert.equal(sent.at(-1).gapSeconds, 3600, 'locked for an hour');
  now += 1000; s.sample();
  assert.equal(sent.at(-1).gapSeconds, undefined, 'once');
  settings = { dayPresence: true, paused: true };
  now += 3_600_000; s.sample();
  settings = { dayPresence: true, paused: false };
  now += 1000; s.sample();
  assert.equal(sent.at(-1).gapSeconds, undefined, 'a pause is not a lock');
});
