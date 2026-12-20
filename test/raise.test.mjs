// Bringing the app window to the front (1.11.1): restore, show, moveTop, focus; on Windows a window that is still not focused gets the
// always-on-top nudge, which must end with setAlwaysOnTop(false).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { raiseWindow, raiseUnlessMovedOn } = require('../src/main/raise.js');

function fakeWin({ minimized = false, focusedAfter = true } = {}) {
  const calls = [];
  return {
    calls,
    isMinimized: () => minimized,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    moveTop: () => calls.push('moveTop'),
    focus: () => calls.push('focus'),
    isFocused: () => calls.filter(c => c === 'focus').length > 0 && focusedAfter,
    setAlwaysOnTop: v => calls.push(`top:${v}`),
  };
}

test('a minimized window is restored before it is shown', () => {
  const w = fakeWin({ minimized: true });
  raiseWindow(w, 'win32');
  assert.deepEqual(w.calls, ['restore', 'show', 'moveTop', 'focus']);
});
test('a window that is focused after focus() gets no always-on-top nudge', () => {
  const w = fakeWin();
  raiseWindow(w, 'win32');
  assert.deepEqual(w.calls, ['show', 'moveTop', 'focus']);
});
test('win32, not focused: always-on-top on, focus, always-on-top off, in that order', () => {
  const w = fakeWin({ focusedAfter: false });
  raiseWindow(w, 'win32');
  assert.deepEqual(w.calls, ['show', 'moveTop', 'focus', 'top:true', 'focus', 'top:false']);
  assert.equal(w.calls.filter(c => c.startsWith('top:')).pop(), 'top:false');
});
test('win32: the nudge still ends with always-on-top off if focus throws', () => {
  const w = fakeWin({ focusedAfter: false });
  let n = 0; const real = w.focus;
  w.focus = () => { real(); if (++n === 2) throw new Error('boom'); };
  assert.throws(() => raiseWindow(w, 'win32'), /boom/);
  assert.equal(w.calls.filter(c => c.startsWith('top:')).pop(), 'top:false');
});
test('other platforms never touch always-on-top', () => {
  for (const p of ['darwin', 'linux']) {
    const w = fakeWin({ focusedAfter: false });
    raiseWindow(w, p);
    assert.deepEqual(w.calls, ['show', 'moveTop', 'focus'], p);
  }
});

test('the late raise at ready-to-show is skipped once the user has moved on (blur), done otherwise', () => {
  const a = fakeWin(); assert.equal(raiseUnlessMovedOn(a, 'win32', true), false); assert.deepEqual(a.calls, []);
  const b = fakeWin(); assert.equal(raiseUnlessMovedOn(b, 'win32', false), true); assert.deepEqual(b.calls, ['show', 'moveTop', 'focus']);
});
