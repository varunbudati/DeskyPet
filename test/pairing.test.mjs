import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPairs } from '../src/renderer/logic/pairing.mjs';

const cat = (id, o = {}) => ({ id, x: 100, y: 500, state: 'stand', partner: null, onCushion: false, ...o });
const cushion = { x: 100, y: 500, width: 80 };

test('partners in cuddle with each other pair up', () => {
  const out = [];
  const list = [cat('a', { state: 'cuddle', partner: 'b' }), cat('b', { state: 'cuddle', partner: 'a', x: 130 })];
  assert.equal(findPairs(list, null, false, out), 1);
  assert.equal(out[0].key, 'a+b');
  assert.equal(out[0].a.id, 'a');
});

test('cuddles that name other partners do not pair', () => {
  const list = [cat('a', { state: 'cuddle', partner: 'c' }), cat('b', { state: 'cuddle', partner: 'a' })];
  assert.equal(findPairs(list, null, false, []), 0);
});

test('two cats side by side on the placed cushion pair; not while placing, apart, or without a cushion', () => {
  const list = [cat('a', { onCushion: true }), cat('b', { onCushion: true, x: 130 })];
  assert.equal(findPairs(list, cushion, false, []), 1);
  assert.equal(findPairs(list, cushion, true, []), 0);
  assert.equal(findPairs(list, null, false, []), 0);
  assert.equal(findPairs([list[0], { ...list[1], x: 300 }], cushion, false, []), 0);
  assert.equal(findPairs([list[0], { ...list[1], y: 520 }], cushion, false, []), 0);
});

test('the accept filter can refuse a pair, and a cat is in at most one pair', () => {
  const list = [cat('a', { onCushion: true }), cat('b', { onCushion: true, x: 110 }), cat('c', { onCushion: true, x: 120 })];
  const out = [];
  assert.equal(findPairs(list, cushion, false, out), 1);
  assert.equal(out[0].key, 'a+b');
  assert.equal(findPairs(list, cushion, false, out, (a, b) => b.id === 'c'), 1);
  assert.equal(out[0].key, 'a+c');
  assert.equal(findPairs(list, cushion, false, [], () => false), 0);
});
