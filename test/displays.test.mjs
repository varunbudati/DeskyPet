import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { pickDisplay, toLocalDip, isFullscreen, displayLabel } = require('../src/main/displays.js');

const primary = { id: 1, label: 'Generic Monitor', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, size: { width: 1920, height: 1080 }, scaleFactor: 2 };
const side = { id: 2, label: 'Side Monitor', bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, size: { width: 2560, height: 1440 }, scaleFactor: 1 };

test('pickDisplay returns the saved display when it is connected', () => {
  assert.equal(pickDisplay([primary, side], 2, 1), side);
});

test('pickDisplay falls back to the primary when the saved display is gone', () => {
  assert.equal(pickDisplay([primary, side], 99, 1), primary);
  assert.equal(pickDisplay([primary, side], null, 1), primary);
});

test('pickDisplay falls back to the first display if the primary id is unknown', () => {
  assert.equal(pickDisplay([side, primary], 99, 42), side);
});

test('toLocalDip converts physical pixels at 200% scaling to display-local DIPs', () => {
  const halve = r => ({ x: r.x / 2, y: r.y / 2, width: r.width / 2, height: r.height / 2 });
  assert.deepEqual(toLocalDip({ left: 200, top: 400, right: 1200, bottom: 1400 }, primary, halve),
    { left: 100, top: 200, right: 600, bottom: 700 });
});

test('toLocalDip offsets windows on a secondary display to its own origin', () => {
  const same = r => ({ ...r });
  assert.deepEqual(toLocalDip({ left: 2020, top: 50, right: 2520, bottom: 450 }, side, same),
    { left: 100, top: 50, right: 600, bottom: 450 });
});

test('isFullscreen is true only when the window covers the whole display', () => {
  const disp = { x: 0, y: 0, width: 3840, height: 2160 };
  assert.equal(isFullscreen({ left: 0, top: 0, right: 3840, bottom: 2160 }, disp), true);
  assert.equal(isFullscreen({ left: -8, top: -8, right: 3848, bottom: 2168 }, disp), true);
  assert.equal(isFullscreen({ left: 0, top: 0, right: 3840, bottom: 2100 }, disp), false);
  assert.equal(isFullscreen({ left: 96, top: 0, right: 3840, bottom: 2160 }, disp), false);
  assert.equal(isFullscreen(null, disp), false);
});

test('displayLabel names the screen with its real resolution', () => {
  assert.equal(displayLabel(primary, 1), 'Generic Monitor · 3840×2160 (main)');
  assert.equal(displayLabel(side, 1), 'Side Monitor · 2560×1440');
});

const { displayIsCovered, loginItemOptions } = require('../src/main/displays.js');

test('a fullscreen window on the cats\' display hides them even when another monitor has focus', () => {
  const disp = { x: 0, y: 0, width: 1920, height: 1080 };
  const video = { left: 0, top: 0, right: 1920, bottom: 1080 };
  const onOther = { left: 2000, top: 100, right: 3000, bottom: 900 };
  // z-order: the window on the other monitor is on top, the fullscreen video is the topmost on ours.
  assert.equal(displayIsCovered([onOther, video], null, disp), true);
  assert.equal(displayIsCovered([onOther, video], onOther, disp), true);
});

test('a maximized window (taskbar still visible) does not hide the cats', () => {
  const disp = { x: 0, y: 0, width: 1920, height: 1080 };
  const maxed = { left: 48, top: 0, right: 1920, bottom: 1080 };
  assert.equal(displayIsCovered([maxed], maxed, disp), false);
});

test('a fullscreen window behind a normal one on the same display does not hide the cats', () => {
  const disp = { x: 0, y: 0, width: 1920, height: 1080 };
  const small = { left: 100, top: 100, right: 900, bottom: 700 };
  const video = { left: 0, top: 0, right: 1920, bottom: 1080 };
  assert.equal(displayIsCovered([small, video], small, disp), false);
});

test('the foreground window covering the display still counts', () => {
  const disp = { x: 0, y: 0, width: 1920, height: 1080 };
  assert.equal(displayIsCovered([], { left: 0, top: 0, right: 1920, bottom: 1080 }, disp), true);
});

test('start-with-Windows points at the portable exe, not its temp extraction', () => {
  const o = loginItemOptions({ enabled: true, isPackaged: true, execPath: 'C:/Temp/x/DesktopPet.exe', appPath: 'C:/Temp/x/resources/app.asar', portableFile: 'D:/Apps/DesktopPet-0.1.0-portable.exe' });
  assert.deepEqual(o, { openAtLogin: true, path: 'D:/Apps/DesktopPet-0.1.0-portable.exe', args: [] });
});

test('start-with-Windows from an installed build uses the exe itself', () => {
  const o = loginItemOptions({ enabled: true, isPackaged: true, execPath: 'C:/Users/v/AppData/Local/Programs/DesktopPet/DesktopPet.exe', appPath: 'x', portableFile: undefined });
  assert.deepEqual(o, { openAtLogin: true, path: 'C:/Users/v/AppData/Local/Programs/DesktopPet/DesktopPet.exe', args: [] });
});

test('start-with-Windows in development launches electron with the app folder', () => {
  const o = loginItemOptions({ enabled: false, isPackaged: false, execPath: 'C:/repo/node_modules/electron/dist/electron.exe', appPath: 'C:/repo', portableFile: undefined });
  assert.deepEqual(o, { openAtLogin: false, path: 'C:/repo/node_modules/electron/dist/electron.exe', args: ['C:/repo'] });
});

const { frameTouches } = require('../src/main/displays.js');
const screenA = { x: 0, y: 0, width: 1920, height: 1080 };
const screenB = { x: 1920, y: 0, width: 2560, height: 1440 };
const frameWith = (over = {}) => ({ cats: [], toy: null, cushion: null, floaties: [], ...over });

test('a frame with a cat on a screen touches that screen only', () => {
  const f = frameWith({ cats: [{ id: 'molly', x: 3000, y: 1440 }] });
  assert.equal(frameTouches(f, screenB), true);
  assert.equal(frameTouches(f, screenA), false);
});

test('a cat near the seam touches both screens, so she is drawn whole on each', () => {
  const f = frameWith({ cats: [{ id: 'ciggy', x: 1900, y: 1080 }] });
  assert.equal(frameTouches(f, screenA), true);
  assert.equal(frameTouches(f, screenB), true);
});

test('the toy, the cushion and hearts or z\'s count as something on a screen', () => {
  assert.equal(frameTouches(frameWith({ toy: { x: 500, y: 1070 } }), screenA), true);
  assert.equal(frameTouches(frameWith({ toy: { x: 500, y: 1070 } }), screenB), false);
  assert.equal(frameTouches(frameWith({ cushion: { x: 3000, y: 600, width: 100 } }), screenB), true);
  assert.equal(frameTouches(frameWith({ floaties: [{ key: 1, x: 700, y: 900 }] }), screenA), true);
});

test('an empty frame touches no screen', () => {
  assert.equal(frameTouches(frameWith(), screenA), false);
  assert.equal(frameTouches(frameWith(), screenB), false);
});
