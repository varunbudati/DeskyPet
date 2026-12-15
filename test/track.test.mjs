import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { trackerKind, loadTracker, isWayland, wantsXWayland } = require('../src/main/track/index.js');
const { noTracker } = require('../src/main/track/none.js');

test('Windows and macOS get their own trackers; a system without one the fallback', () => {
  assert.equal(trackerKind('win32'), 'win32');
  assert.equal(trackerKind('darwin'), 'mac');
  assert.equal(trackerKind('linux'), 'none');
  assert.equal(trackerKind('freebsd'), 'none');
});

test('Linux on X11 gets the X11 tracker; Wayland, or no display at all, the fallback', () => {
  assert.equal(trackerKind('linux', { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }), 'x11');
  assert.equal(trackerKind('linux', { DISPLAY: ':0' }), 'x11');
  assert.equal(trackerKind('linux', { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' }), 'none');
  assert.equal(trackerKind('linux', { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' }), 'none', 'no session type: WAYLAND_DISPLAY decides');
  assert.equal(trackerKind('linux', {}), 'none');
});

test('a Wayland session runs through XWayland when there is one, and its pointer is not trusted', () => {
  const wayland = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' };
  assert.equal(isWayland(wayland), true);
  assert.equal(isWayland({ DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'x11' }), false, 'an X11 session with a nested Wayland display');
  assert.equal(wantsXWayland('linux', wayland), true);
  assert.equal(wantsXWayland('linux', { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' }), false, 'no XWayland to run through');
  assert.equal(wantsXWayland('linux', { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }), false);
  assert.equal(wantsXWayland('win32', wayland), false);
  const t = loadTracker('linux', wayland);
  assert.equal(t.kind, 'none');
  assert.equal(t.cursorKnown, false);
});

test('the fallback sees no windows and cannot tell the mouse button', () => {
  const t = noTracker();
  assert.equal(t.kind, 'none');
  assert.equal(t.cursorKnown, true);
  assert.deepEqual(t.listWindows(), []);
  assert.equal(t.foreground(), null);
  assert.equal(t.primaryButtonDown(), null, 'null, so main never drops a held cat on its own');
  assert.equal(t.keysDown(), null, 'null: no key state, so steering uses the auto-repeat rule');
  assert.equal(noTracker({ cursorKnown: false }).cursorKnown, false);
});

test('a system without a tracker of its own loads the fallback', () => {
  const t = loadTracker('freebsd', {});
  assert.equal(t.kind, 'none');
  assert.equal(t.cursorKnown, true, 'Electron still sees the pointer there');
});

// Read-only Win32 calls against this desktop: the shapes main relies on.
test('the Win32 tracker lists this desktop\'s windows', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const t = loadTracker('win32', {});
  assert.equal(t.kind, 'win32');
  assert.equal(t.cursorKnown, true);
  const list = t.listWindows(0);   // no window belongs to pid 0, so none is skipped as ours
  assert.ok(Array.isArray(list));
  for (const w of list) {
    assert.ok(Number.isFinite(w.id));
    const r = w.rectPhys;
    assert.ok(r.right > r.left && r.bottom > r.top, `window ${w.id} has an empty frame`);
  }
  const fg = t.foreground(0);
  assert.ok(fg === null || (Number.isFinite(fg.id) && Number.isFinite(fg.rectPhys.left)));
  assert.equal(typeof t.primaryButtonDown(), 'boolean');
  const keys = t.keysDown();
  assert.ok(keys instanceof Set, 'a Set of the steering key names held now');
  for (const k of keys) assert.ok(['left', 'right', 'up', 'down', 'shift', 'space', 's', 'l', 'z', 'esc'].includes(k), k);
});

test('win32 tracker still exports listWindows/foreground when notificationState is null', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const t = loadTracker('win32', {});
  assert.equal(typeof t.listWindows, 'function');
  assert.equal(typeof t.foreground, 'function');
  assert.ok(!('notificationState' in t) || typeof t.notificationState === 'function');
});

test('win32 notificationState() returns a number or null', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const t = loadTracker('win32', {});
  if (t.notificationState === undefined) return;   // binding unavailable: the key is simply absent
  const v = t.notificationState();
  assert.ok(v === null || Number.isInteger(v), String(v));
});

test('win32 tracker built with a failing notification loader omits notificationState entirely', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const win32 = require('../src/main/track/win32.js');
  const t = win32.build(() => null);
  assert.equal('notificationState' in t, false);
  assert.equal(Object.keys(t).includes('notificationState'), false);
  assert.equal(typeof t.listWindows, 'function');
  assert.equal(typeof t.foreground, 'function');
  const fn = () => 5;
  assert.equal(win32.build(() => fn).notificationState, fn);
});
