import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { pickDisplay, toLocalDip, isFullscreen, displayLabel, frameCarriesSnow } = require('../src/main/displays.js');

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

import { OFF_MARGIN } from '../src/renderer/logic/santa.mjs';
const { frameTouches, SANTA_MARGIN } = require('../src/main/displays.js');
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

const { physToDip, dipToPhys, pixelBounds } = require('../src/main/displays.js');
// X11-style: a 200% laptop at pixel origin (0,0) and a 100% monitor to its right at pixel x 2880.
const laptop = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2, nativeOrigin: { x: 0, y: 0 } };
const monitor = { id: 2, bounds: { x: 1440, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, nativeOrigin: { x: 2880, y: 0 } };

test('pixelBounds uses the pixel origin when the system gives one, else scales the DIP origin', () => {
  assert.deepEqual(pixelBounds(monitor), { x: 2880, y: 0, width: 1920, height: 1080 });
  assert.deepEqual(pixelBounds({ bounds: { x: 100, y: 50, width: 800, height: 600 }, scaleFactor: 1.5 }), { x: 150, y: 75, width: 1200, height: 900 });
});

test('physToDip scales by the display a window is on', () => {
  assert.deepEqual(physToDip({ x: 200, y: 400, width: 1000, height: 600 }, [laptop, monitor]), { x: 100, y: 200, width: 500, height: 300 });
  assert.deepEqual(physToDip({ x: 3000, y: 100, width: 800, height: 600 }, [laptop, monitor]), { x: 1560, y: 100, width: 800, height: 600 });
});

test('physToDip picks the display under a window\'s centre, or the nearest one', () => {
  // Mostly on the monitor, poking left onto the laptop.
  assert.deepEqual(physToDip({ x: 2800, y: 0, width: 400, height: 300 }, [laptop, monitor]), { x: 1360, y: 0, width: 400, height: 300 });
  // Off every screen, below the laptop.
  assert.deepEqual(physToDip({ x: 0, y: 2000, width: 200, height: 200 }, [laptop, monitor]), { x: 0, y: 1000, width: 100, height: 100 });
});

test('dipToPhys undoes physToDip, and a display maps to its own pixel rectangle', () => {
  for (const r of [{ x: 100, y: 200, width: 500, height: 300 }, { x: 1560, y: 100, width: 800, height: 600 }]) {
    assert.deepEqual(physToDip(dipToPhys(r, [laptop, monitor]), [laptop, monitor]), r);
  }
  assert.deepEqual(dipToPhys(laptop.bounds, [laptop, monitor]), { x: 0, y: 0, width: 2880, height: 1800 });
  assert.deepEqual(dipToPhys(monitor.bounds, [laptop, monitor]), { x: 2880, y: 0, width: 1920, height: 1080 });
});

test('with no displays the conversions leave the rect as it is', () => {
  const r = { x: 1, y: 2, width: 3, height: 4 };
  assert.deepEqual(physToDip(r, []), r);
  assert.deepEqual(dipToPhys(r, []), r);
});

test('a window centred exactly on the seam belongs to the display on the right', () => {
  // Centre at pixel x 2880, where the monitor starts: converted at the monitor's 100%.
  assert.deepEqual(physToDip({ x: 2680, y: 0, width: 400, height: 300 }, [laptop, monitor]), { x: 1240, y: 0, width: 400, height: 300 });
});

test('a monitor left of the primary (negative coordinates) at 125%', () => {
  const left = { id: 3, bounds: { x: -1536, y: 0, width: 1536, height: 864 }, scaleFactor: 1.25, nativeOrigin: { x: -1920, y: 0 } };
  const main = { id: 4, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, nativeOrigin: { x: 0, y: 0 } };
  assert.deepEqual(physToDip({ x: -1920, y: 0, width: 1000, height: 500 }, [left, main]), { x: -1536, y: 0, width: 800, height: 400 });
  assert.deepEqual(dipToPhys(left.bounds, [left, main]), { x: -1920, y: 0, width: 1920, height: 1080 });
});

test('a 1.3x cat at size L fits inside the frame margin (half width and photo height)', async () => {
  const { fileURLToPath } = await import('node:url');
  const { loadCats } = await import('../src/main/catstore.mjs');
  const { metrics } = await import('../src/renderer/logic/metrics.mjs');
  const { catScale } = await import('../src/renderer/logic/settings.mjs');
  const cats = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
  const scale = catScale('L', 1.3);
  const halfSprite = 32 * scale;   // the 64 px wide pixel sprite, drawn whole around her position
  let tallest = 48 * scale;        // and its 48 px high frame
  for (const c of cats) for (const pose of Object.keys(c.photos.poses)) tallest = Math.max(tallest, metrics('photo', c, pose, 'L', 0, 1.3).height);
  const near = (x, y) => frameTouches(frameWith({ cats: [{ id: 'x', x, y }] }), screenA);
  // beside the screen: her body reaches the screen edge from half a sprite away
  assert.equal(near(screenA.width + halfSprite - 1, 500), true);
  // below the screen: her body reaches up the screen by her height
  assert.equal(near(500, screenA.height + tallest - 1), true);
});

test('displays: frameTouches includes bird, laser dot and bed', () => {
  const bird = (x, y) => frameWith({ bird: { x, y, pose: 'stand', flip: false, gy: y, display: 2 } });
  assert.equal(frameTouches(bird(3000, 600), screenB), true, 'a bird on screen B');
  assert.equal(frameTouches(bird(3000, 600), screenA), false, 'and not drawn on screen A, far from the seam');
  assert.equal(frameTouches(bird(1900, 600), screenA) && frameTouches(bird(1900, 600), screenB), true, 'near the seam both draw it, like a cat');
  const dot = (x, y) => frameWith({ laser: { x, y, display: 2 } });
  assert.equal(frameTouches(dot(2500, 400), screenB), true, 'the dot on screen B (no cat anywhere)');
  assert.equal(frameTouches(dot(2500, 400), screenA), false);
  const treat = (x, y) => frameWith({ treat: { x, y, display: 2, bite: 0 } });
  assert.equal(frameTouches(treat(2500, 1000), screenB), true, 'the treat on screen B (no cat anywhere)');
  assert.equal(frameTouches(treat(2500, 1000), screenA), false);
  assert.equal(frameTouches(frameWith({ treat: null }), screenA), false, 'no treat: nothing');
  // the bed alone keeps a cat-less display's overlay alive and drawn
  const bed = frameWith({ bed: { x: 3000, y: 1400, surface: { type: 'floor' }, pos: { x: 3000, y: 1400, width: 140, onWindow: false }, reachable: true }, cats: [{ id: 'molly', x: 300, y: 1060 }] });
  assert.equal(frameTouches(bed, screenB), true);
  assert.equal(frameTouches(bed, screenA), true, 'the cat is on A');
  assert.equal(frameTouches({ ...bed, cats: [] }, screenA), false, 'and with no cat A has nothing');
  // a focus ring sits above its sleepers on its display
  const ring = frameWith({ focus: { frac: 0.5, minutes: 10, paused: false, rings: [{ x: 3000, y: 1200, display: 2 }] } });
  assert.equal(frameTouches(ring, screenB), true);
  assert.equal(frameTouches(ring, screenA), false);
  // absent keys and an empty ring list change nothing
  assert.equal(frameTouches(frameWith({ focus: { frac: 1, rings: [] } }), screenA), false);
});

test('frameCarriesSnow: a frame with snow (an object or null), a pile or a puff goes to every screen; an empty one does not', () => {
  assert.equal(frameCarriesSnow({ cats: [], snow: { floors: [] } }), true);
  assert.equal(frameCarriesSnow({ cats: [], snow: null }), true);
  assert.equal(frameCarriesSnow({ cats: [], pile: { f: 3, w: {} }, pileRev: 2 }), true);
  assert.equal(frameCarriesSnow({ cats: [], puffs: [{ n: 1, x0: 0, x1: 5, y: 9, step: 4 }] }), true);
  assert.equal(frameCarriesSnow({ cats: [] }), false);
  assert.equal(frameCarriesSnow({ snow: undefined, pile: undefined }), false);
  assert.equal(frameCarriesSnow({ puffs: [] }), false);
});

test('2.0.0 surprises: the plough and the shooting star count where they are, so a screen with no cat still draws them', () => {
  const plough = frameWith({ plough: { x: 500, y: 1040 } });
  assert.equal(frameTouches(plough, screenA), true);
  assert.equal(frameTouches(plough, screenB), false, 'outside the 320 px margin');
  const star = frameWith({ star: { x: 2500, y: 100 } });
  assert.equal(frameTouches(star, screenB), true);
  assert.equal(frameTouches(star, screenA), false);
});

test('2.0.1 Santa: the frame gate SANTA_MARGIN covers the renderer OFF_MARGIN', () => {
  assert.ok(Number.isFinite(SANTA_MARGIN) && SANTA_MARGIN >= OFF_MARGIN, `${SANTA_MARGIN} vs ${OFF_MARGIN}`);
  assert.equal(frameTouches(frameWith({ santa: { x: -OFF_MARGIN, y: 150 } }), screenA), true);
});
test('2.0.0 Santa: the sleigh counts where it is, so a screen whose rider was taken away still gets its last frames and clears it', () => {
  const sleigh = frameWith({ santa: { x: 500, y: 150 } });
  assert.equal(frameTouches(sleigh, screenA), true);
  assert.equal(frameTouches(sleigh, screenB), false, 'outside the 320 px margin');
  assert.equal(frameTouches(frameWith({ santa: { x: 2500, y: 150 } }), screenB), true);
  // the sleigh is drawn up to ~470 DIP ahead of and ~245 DIP behind its seat: it must be framed from where it starts (500 off the edge) to where it ends, both ends and both sides
  for (const x of [-OFF_MARGIN, 1920 + OFF_MARGIN]) assert.equal(frameTouches(frameWith({ santa: { x, y: 150 } }), screenA), true, `seat at ${x}`);
  for (const x of [1920 + 2560 + OFF_MARGIN, 1920 - OFF_MARGIN]) assert.equal(frameTouches(frameWith({ santa: { x, y: 150 } }), screenB), true, `seat at ${x}`);
  assert.equal(frameTouches(frameWith({ santa: { x: -600, y: 150 } }), screenA), false);
});
