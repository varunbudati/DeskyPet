import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusLine, canShow, catPatch, collarPatch } from '../src/renderer/app/status.mjs';

const cats = ids => ids.map(id => ({ id }));
const base = { paused: false, cats: {} };

test('status: brain states read as words, others say which screen', () => {
  const view = state => statusLine({ settings: base, cats: cats(['a']), status: { a: { state, screen: 1 } }, screens: 1 }, 'a');
  assert.equal(view('sleep'), 'napping');
  assert.equal(view('loaf'), 'napping');
  assert.equal(view('cuddle'), 'cuddling');
  assert.equal(view('walk'), 'wandering');
  for (const s of ['climb', 'jump', 'fall']) assert.equal(view(s), 'climbing');
  assert.equal(view('held'), 'being held');
  assert.equal(view('pet'), 'purring');
  for (const s of ['sit', 'stand', 'sniff', 'stretch', 'bat', 'bellyroll']) assert.equal(view(s), 'on screen 1');
});

test('status: the screen is added only when there is more than one display', () => {
  const one = { settings: base, cats: cats(['a']), status: { a: { state: 'sleep', screen: 2 } }, screens: 1 };
  assert.equal(statusLine(one, 'a'), 'napping');
  assert.equal(statusLine({ ...one, screens: 2 }, 'a'), 'napping · screen 2');
  assert.equal(statusLine({ ...one, screens: 2, status: { a: { state: 'sit', screen: 2 } } }, 'a'), 'on screen 2');
});

test('status: hidden, paused, waiting for a report, and past the six-cat limit', () => {
  const settings = { paused: false, cats: { b: { shown: false } } };
  const list = cats(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  const st = { a: { state: 'walk', screen: 1 } };
  const v = (id, s = settings) => statusLine({ settings: s, cats: list, status: st, screens: 1 }, id);
  assert.equal(v('a'), 'wandering');
  assert.equal(v('b'), 'hidden');
  assert.equal(v('c'), '…');                  // shown, no report from main yet
  assert.equal(v('g'), '…');                  // b is hidden, so g is the sixth shown cat
  assert.equal(v('g', { paused: false, cats: {} }), 'waiting (6 max)');  // seven shown: the brain takes the first six
  assert.equal(v('a', { ...settings, paused: true }), 'paused');
  assert.equal(v('b', { ...settings, paused: true }), 'hidden');
});

test('canShow: a seventh cat cannot be turned on; turning one off is always allowed', () => {
  const six = cats(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  const settings = { cats: { g: { shown: false } } };
  assert.equal(canShow(settings, six, 'g'), false);
  assert.equal(canShow(settings, six, 'a'), true);
  assert.equal(canShow({ cats: { f: { shown: false }, g: { shown: false } } }, six, 'g'), true);
  assert.equal(canShow({ cats: {} }, cats(['a', 'b']), 'a'), true);
});

test('catPatch keeps the rest of the cat entry (main replaces whole entries)', () => {
  const s = { cats: { molly: { shown: true, collar: '#123456' } } };
  assert.deepEqual(catPatch(s, 'molly', { shown: false }), { cats: { molly: { shown: false, collar: '#123456' } } });
  assert.deepEqual(catPatch(s, 'pumpkin', { shown: true }), { cats: { pumpkin: { shown: true } } });
});

test('collarPatch sets a collar override, or drops it and keeps the rest of the entry', () => {
  const s = { cats: { molly: { shown: false, collar: '#123456' } } };
  assert.deepEqual(collarPatch(s, 'molly', '#abcdef'), { cats: { molly: { shown: false, collar: '#abcdef' } } });
  assert.deepEqual(collarPatch(s, 'molly', null), { cats: { molly: { shown: false } } });
  assert.deepEqual(collarPatch({ cats: {} }, 'ciggy', null), { cats: { ciggy: {} } });
});
