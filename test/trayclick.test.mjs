// What a click on the tray icon does (1.11.1): on Windows a left click or a double click opens the app window and a right click shows
// the menu (Electron does that itself); on macOS and Linux a click only wakes the pets, because those trays show the menu themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { wireTrayClicks } = require('../src/main/trayclick.js');

function fakeTray() {
  const handlers = {}, calls = [];
  return {
    handlers, calls,
    on(ev, fn) { handlers[ev] = fn; },
    popUpContextMenu() { calls.push('popUpContextMenu'); },
    setContextMenu() { calls.push('setContextMenu'); },
    setToolTip() { calls.push('setToolTip'); },
  };
}
const rig = platform => {
  const tray = fakeTray(), log = [];
  wireTrayClicks(tray, { platform, openApp: () => log.push('open'), wake: () => log.push('wake') });
  return { tray, log };
};

test('win32: a left click opens the app window once and shows no menu', () => {
  const { tray, log } = rig('win32');
  tray.handlers.click();
  assert.deepEqual(log, ['open']);
  assert.deepEqual(tray.calls, []);
});
test('win32: a double click opens the app window once and shows no menu', () => {
  const { tray, log } = rig('win32');
  tray.handlers['double-click']();
  assert.deepEqual(log, ['open']);
  assert.deepEqual(tray.calls, []);
});
test('darwin and linux: a click only wakes; nothing handles a double click', () => {
  for (const p of ['darwin', 'linux']) {
    const { tray, log } = rig(p);
    tray.handlers.click();
    assert.deepEqual(log, ['wake'], p);
    assert.equal(tray.handlers['double-click'], undefined, p);
    assert.deepEqual(tray.calls, [], p);
  }
});
test('a right click only wakes (Windows never emits it: Electron shows the menu itself)', () => {
  for (const p of ['win32', 'darwin', 'linux']) {
    const { tray, log } = rig(p);
    tray.handlers['right-click']();
    assert.deepEqual(log, ['wake'], p);
    assert.deepEqual(tray.calls, [], p);
  }
});
