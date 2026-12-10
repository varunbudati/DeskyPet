import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { toRect, appWindow } = createRequire(import.meta.url)('../src/main/track/quartz.js');

const ok = { layer: 0, alpha: 1, pid: 42, bounds: { x: 100, y: 50, width: 800, height: 600 } };

test('Quartz bounds become the shared rect, in points as they are', () => {
  assert.deepEqual(toRect(ok.bounds), { left: 100, top: 50, right: 900, bottom: 650 });
  assert.deepEqual(toRect({ x: -1440.4, y: 0.6, width: 10.2, height: 20 }), { left: -1440, top: 1, right: -1430, bottom: 21 });
});

test('a visible layer-0 window of another app counts', () => {
  assert.equal(appWindow(ok, { ownPid: 1 }), true);
  assert.equal(appWindow({ ...ok, alpha: 0.5 }, { ownPid: 1 }), true);
});

test('menu bar, Dock and floating layers, invisible, empty and our own windows do not', () => {
  for (const layer of [3, 8, 20, 24, 25, 101, -2147483624]) assert.equal(appWindow({ ...ok, layer }, { ownPid: 1 }), false, `layer ${layer}`);
  assert.equal(appWindow({ ...ok, alpha: 0 }, { ownPid: 1 }), false);
  assert.equal(appWindow({ ...ok, alpha: undefined }, { ownPid: 1 }), false);
  assert.equal(appWindow({ ...ok, pid: 1 }, { ownPid: 1 }), false);
  assert.equal(appWindow({ ...ok, bounds: null }, { ownPid: 1 }), false);
  assert.equal(appWindow({ ...ok, bounds: { x: 0, y: 0, width: 0, height: 10 } }, { ownPid: 1 }), false);
  assert.equal(appWindow(null, { ownPid: 1 }), false);
});
