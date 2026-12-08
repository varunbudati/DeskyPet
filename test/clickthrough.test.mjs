import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL, HOVER_TIMEOUT, clickThrough } from '../src/renderer/logic/clickthrough.mjs';

const run = (events, state = INITIAL) => {
  const sets = [];
  for (const e of events) { const r = clickThrough(state, e); state = r.state; if (r.set !== undefined) sets.push(r.set); }
  return { state, sets };
};

test('starts click-through', () => {
  assert.equal(INITIAL.ignoring, true);
  assert.equal(HOVER_TIMEOUT, 1500);
});

test('hovering a cat turns click-through off, leaving it turns it back on', () => {
  const { sets } = run([{ type: 'hover-cat', at: 0 }, { type: 'hover-cat', at: 50 }, { type: 'hover-none', at: 100 }]);
  assert.deepEqual(sets, [false, true]);
});

test('drag-end away from a cat restores click-through', () => {
  const { sets, state } = run([{ type: 'hover-cat', at: 0 }, { type: 'drag-start' }, { type: 'drag-end', overCat: false }]);
  assert.deepEqual(sets, [false, true]);
  assert.equal(state.dragging, false);
});

test('drag-end over the cat keeps clicks on the cat', () => {
  const { sets } = run([{ type: 'hover-cat', at: 0 }, { type: 'drag-start' }, { type: 'drag-end', overCat: true }]);
  assert.deepEqual(sets, [false]);
});

test('during a drag, moving off the cat keeps click-through off', () => {
  const { sets } = run([{ type: 'hover-cat', at: 0 }, { type: 'drag-start' }, { type: 'hover-none', at: 10 }, { type: 'tick', at: 5000 }]);
  assert.deepEqual(sets, [false]);
});

test('leaving the overlay always restores click-through, even mid-drag', () => {
  const a = run([{ type: 'leave' }]);
  assert.deepEqual(a.sets, [true]);
  const b = run([{ type: 'hover-cat', at: 0 }, { type: 'drag-start' }, { type: 'leave' }]);
  assert.deepEqual(b.sets, [false, true]);
  assert.equal(b.state.dragging, false);
});

test('a tick 1.5 s after the last hover restores click-through', () => {
  const { sets } = run([{ type: 'hover-cat', at: 1000 }, { type: 'tick', at: 2400 }, { type: 'tick', at: 2500 }]);
  assert.deepEqual(sets, [false, true]);
});
