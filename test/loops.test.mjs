import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createLoops } = createRequire(import.meta.url)('../src/main/loops.js');

function fakeTimers() {
  const live = new Set(); let n = 0;
  return { live, setInterval: (fn, ms) => { const id = ++n; live.add(id); return id; }, clearInterval: id => live.delete(id) };
}

test('loops: stopAll clears every registered timer including the brain timer and the status timer', () => {
  const f = fakeTimers(), loops = createLoops(f);
  let brainTimer = null, brainRuns = 0;
  loops.add('pump', () => {}, 125);
  loops.add('status', () => {}, 1000);
  // the brain loop re-arms its own timeout: it supplies start/stop
  loops.addCustom('brain', { start: () => { brainRuns++; brainTimer = 7; }, stop: () => { brainTimer = null; } });
  loops.startAll();
  assert.equal(f.live.size, 2); assert.equal(brainTimer, 7); assert.equal(loops.running, true);
  loops.stopAll();
  assert.equal(f.live.size, 0); assert.equal(brainTimer, null); assert.equal(loops.running, false);
  loops.startAll();
  assert.equal(brainRuns, 2); assert.equal(f.live.size, 2);
});

test('loops: startAll twice does not duplicate', () => {
  const f = fakeTimers(), loops = createLoops(f);
  let starts = 0;
  loops.add('a', () => {}, 10); loops.add('b', () => {}, 20);
  loops.addCustom('c', { start: () => starts++, stop() {} });
  loops.startAll(); loops.startAll();
  assert.equal(f.live.size, 2); assert.equal(starts, 1);
});

test('loops: a loop added while frozen starts only on startAll; one added while running starts at once; remove clears it', () => {
  const f = fakeTimers(), loops = createLoops(f);
  loops.add('pump', () => {}, 125);
  loops.startAll(); loops.stopAll();           // frozen
  loops.add('status', () => {}, 1000);
  assert.equal(f.live.size, 0);
  loops.startAll();
  assert.equal(f.live.size, 2);
  loops.add('dnd', () => {}, 2000);
  assert.equal(f.live.size, 3);
  loops.remove('status');
  assert.equal(f.live.size, 2); assert.equal(loops.has('status'), false);
  loops.stopAll(); loops.startAll();
  assert.equal(f.live.size, 2);               // the removed one does not come back
});

test('loops: re-adding a name replaces the old timer; a throwing callback does not break the others', () => {
  const f = fakeTimers(), loops = createLoops(f);
  loops.startAll();
  loops.add('x', () => {}, 10); loops.add('x', () => {}, 20);
  assert.equal(f.live.size, 1);
  let ran = 0, errs = [];
  const l2 = createLoops({ ...f, setInterval: (fn) => { fn(); return 1; }, onError: e => errs.push(e) });
  l2.add('bad', () => { throw new Error('boom'); }, 1); l2.add('ok', () => ran++, 1);
  l2.startAll();
  assert.equal(ran, 1); assert.equal(errs.length, 1);
});
