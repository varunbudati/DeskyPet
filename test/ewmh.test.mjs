import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { STICKY, ATOM_NAMES, visibleFrame, appWindow, focusWindow } = require('../src/main/track/ewmh.js');

// Fake atom ids, one per name.
const atoms = Object.fromEntries(ATOM_NAMES.map((n, i) => [n, 100 + i]));
const NORMAL = atoms._NET_WM_WINDOW_TYPE_NORMAL, DIALOG = atoms._NET_WM_WINDOW_TYPE_DIALOG;
const ok = { mapped: true, titled: true, rect: { left: 10, top: 10, right: 500, bottom: 400 }, state: [], type: [NORMAL], desktop: [0], pid: [42] };
const rules = { ownPid: 1, desktop: 0, atoms };

test('visibleFrame adds the window manager\'s decorations', () => {
  // Client at (100, 130), 400x300, with a 1 px border and a 29 px title bar.
  assert.deepEqual(visibleFrame(100, 130, 400, 300, [1, 1, 29, 1], []), { left: 99, top: 101, right: 501, bottom: 431 });
});

test('visibleFrame drops a client-side-decorated window\'s invisible shadow', () => {
  // A GTK window drawing its own title bar, with a 24 px shadow left/right/bottom and 18 px on top.
  assert.deepEqual(visibleFrame(76, 82, 848, 642, [0, 0, 0, 0], [24, 24, 18, 24]), { left: 100, top: 100, right: 900, bottom: 700 });
});

test('visibleFrame with neither property is the client rectangle', () => {
  assert.deepEqual(visibleFrame(5, 6, 7, 8, null, []), { left: 5, top: 6, right: 12, bottom: 14 });
});

test('a mapped, titled, normal window on this workspace counts', () => {
  assert.equal(appWindow(ok, rules), true);
  assert.equal(appWindow({ ...ok, type: [DIALOG] }, rules), true);
  assert.equal(appWindow({ ...ok, type: [] }, rules), true, 'no type set means a normal window');
  assert.equal(appWindow({ ...ok, desktop: [STICKY] }, { ...rules, desktop: 3 }), true, 'shown on every workspace');
  assert.equal(appWindow({ ...ok, desktop: [] }, rules), true, 'no workspace given');
});

test('minimized, unmapped, untitled, other-workspace, our own and empty windows do not count', () => {
  assert.equal(appWindow({ ...ok, state: [atoms._NET_WM_STATE_HIDDEN] }, rules), false);
  assert.equal(appWindow({ ...ok, mapped: false }, rules), false);
  assert.equal(appWindow({ ...ok, titled: false }, rules), false);
  assert.equal(appWindow({ ...ok, desktop: [2] }, rules), false);
  assert.equal(appWindow({ ...ok, pid: [1] }, rules), false);
  assert.equal(appWindow({ ...ok, rect: null }, rules), false, 'a window that closed mid-poll');
  assert.equal(appWindow({ ...ok, rect: { left: 10, top: 10, right: 10, bottom: 400 } }, rules), false);
});

test('panels, docks, menus and the desktop do not count', () => {
  assert.equal(appWindow({ ...ok, type: [atoms._NET_WM_WINDOW_TYPE_DESKTOP] }, rules), false, 'the desktop');
  assert.equal(appWindow({ ...ok, type: [999] }, rules), false, 'a dock or other type');
  assert.equal(appWindow({ ...ok, type: [999, NORMAL] }, rules), true, 'a vendor type with normal as its fallback');
});

test('the focused window counts unless it is ours or the desktop', () => {
  assert.equal(focusWindow(ok, rules), true);
  assert.equal(focusWindow({ ...ok, pid: [1] }, rules), false);
  assert.equal(focusWindow({ ...ok, type: [atoms._NET_WM_WINDOW_TYPE_DESKTOP] }, rules), false);
  assert.equal(focusWindow({ ...ok, rect: null }, rules), false);
});

test('property values may come as typed arrays', () => {
  assert.equal(appWindow({ ...ok, state: Uint32Array.of(atoms._NET_WM_STATE_HIDDEN) }, rules), false);
  assert.equal(appWindow({ ...ok, type: Uint32Array.of(NORMAL) }, rules), true);
});
