import test from 'node:test';
import assert from 'node:assert/strict';
import {
  winterActive, stepTrack, snowSurfaceY, printAlpha, addPrints, expirePrints, surfacesEqual, fadeChanged, diffSurfaces, driftHeight,
  printGap, floorSegments, PRINT_LIFE, PRINT_HOLD, MAX_PRINTS_PER_CAT, DUST_HEIGHT,
} from '../src/renderer/logic/snow.mjs';
import { normalizeSettings, DEFAULTS, SIZE } from '../src/renderer/logic/settings.mjs';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { computeWorld } from '../src/renderer/logic/surfaces.mjs';

const d = (y, m, day) => new Date(y, m - 1, day);

test('snow: season Dec 1, Dec 31, Jan 31, Feb 28/29 (leap years), Mar 1 out, Off out', () => {
  assert.equal(winterActive(d(2026, 11, 30)), false);
  assert.equal(winterActive(d(2026, 12, 1)), true);
  assert.equal(winterActive(d(2026, 12, 31)), true);
  assert.equal(winterActive(d(2027, 1, 1)), true);
  assert.equal(winterActive(d(2027, 1, 31)), true);
  assert.equal(winterActive(d(2027, 2, 28)), true);
  assert.equal(winterActive(d(2027, 3, 1)), false);
  assert.equal(winterActive(d(2026, 7, 4)), false);
  assert.equal(winterActive(d(2028, 2, 29)), true);     // a leap day is still winter
  assert.equal(winterActive(d(2028, 3, 1)), false);
  assert.equal(winterActive(d(2026, 12, 24), 'off'), false);
  assert.equal(winterActive(d(2026, 12, 24), 'auto'), true);
});

test('settings: shadows default true, snow bad value -> auto', () => {
  assert.equal(DEFAULTS.shadows, true);
  assert.equal(DEFAULTS.snow, 'auto');
  assert.equal(normalizeSettings({}).shadows, true);
  assert.equal(normalizeSettings({ shadows: false }).shadows, false);
  for (const bad of ['no', 0, null, 1]) assert.equal(normalizeSettings({ shadows: bad }).shadows, true);
  assert.equal(normalizeSettings({ snow: 'off' }).snow, 'off');
  assert.equal(normalizeSettings({ snow: 'auto' }).snow, 'auto');
  for (const bad of ['always', 'ON', true, 1, null, undefined, 'snowfall']) assert.equal(normalizeSettings({ snow: bad }).snow, 'auto');
  assert.equal('seasons' in normalizeSettings({ seasons: 'off' }), false);
});

test('snow: print spacing, alternation, fade steps, expiry at 26 s, cap', () => {
  assert.equal(printGap(3), 21);                // 7 x scale
  assert.equal(printGap(4), 28);
  assert.equal(printGap(1.4), Math.round(7 * 1.4));
  const tr = { x: null, side: 1 };
  assert.deepEqual(stepTrack(tr, 100, 20), []);                 // the first sighting only marks the start
  assert.deepEqual(stepTrack(tr, 115, 20), []);
  const a = stepTrack(tr, 165, 20);
  assert.deepEqual(a.map(p => p.x), [120, 140, 160]);
  assert.deepEqual(a.map(p => p.side), [-1, 1, -1]);            // alternate feet
  const b = stepTrack(tr, 100, 20);                              // turns round
  assert.deepEqual(b.map(p => p.x), [140, 120, 100]);
  assert.equal(stepTrack(tr, 100, 20).length, 0);
  const jump = { x: 100, side: 1 };                              // a teleport restarts the track, no line of prints
  assert.deepEqual(stepTrack(jump, 3000, 20), []);
  assert.equal(jump.x, 3000);
  // five seconds dark, then fading in few steps, gone at 26 s
  assert.equal(PRINT_LIFE, 26); assert.equal(PRINT_HOLD, 5);
  assert.equal(printAlpha(0), 1);
  assert.equal(printAlpha(5), 1);
  assert.ok(printAlpha(15) < 1 && printAlpha(15) > 0);
  assert.ok(printAlpha(20) < printAlpha(10));
  assert.equal(printAlpha(PRINT_LIFE), 0);
  assert.equal(printAlpha(120), 0);
  const levels = new Set(); for (let t = 0; t < PRINT_LIFE; t += 0.05) levels.add(printAlpha(t));
  assert.equal(levels.size, 8, 'eight fade steps');
  // expiry and a cap per cat
  const list = [];
  assert.equal(addPrints(list, [{ id: 'a', x: 1, y: 2, side: 1 }, { id: 'a', x: 2, y: 2, side: -1 }], 100), true);
  assert.equal(addPrints(list, [], 101), false);
  addPrints(list, [{ id: 'a', x: 3, y: 2, side: 1 }], 120);
  assert.equal(expirePrints(list, 110), false);
  assert.equal(expirePrints(list, 126.5), true);                // the two born at 100 are over 26 s old
  assert.deepEqual(list.map(p => p.x), [3]);
  assert.equal(expirePrints(list, 200), true);
  assert.equal(list.length, 0);
  const many = [];
  addPrints(many, Array.from({ length: MAX_PRINTS_PER_CAT + 40 }, (_, i) => ({ id: 'a', x: i, y: 0, side: 1 })), 0);
  addPrints(many, [{ id: 'b', x: 999, y: 0, side: 1 }], 0);
  assert.equal(many.filter(p => p.id === 'a').length, MAX_PRINTS_PER_CAT, 'capped per cat');
  assert.equal(many.find(p => p.id === 'a').x, 40, 'the oldest go first');
  assert.equal(many.filter(p => p.id === 'b').length, 1, 'another cat is not crowded out');
});

test('snow: surfaces (floors per display, ledges)', () => {
  const snow = { floors: [{ x0: 0, x1: 500, y: 800 }], ledges: [{ x0: 100, x1: 300, y: 400 }] };
  assert.equal(snowSurfaceY(snow, 250, 800), 800);
  assert.equal(snowSurfaceY(snow, 250, 402), 400);
  assert.equal(snowSurfaceY(snow, 250, 600), null);            // mid-air
  assert.equal(snowSurfaceY(snow, 450, 400), null);            // beside the ledge
  assert.equal(snowSurfaceY(null, 1, 1), null);
  const a = { floors: [{ x0: 0, x1: 9, y: 5 }], ledges: [{ x0: 1, x1: 2, y: 3 }] };
  const b = { floors: [{ x0: 0, x1: 9, y: 5 }], ledges: [{ x0: 1, x1: 2, y: 4 }] };
  assert.equal(surfacesEqual(a, b), false);
  assert.equal(surfacesEqual(a, structuredClone(a)), true);   // a clone from IPC has new objects but the same numbers
  assert.equal(surfacesEqual(null, null), true);
  assert.equal(surfacesEqual(null, a), false);
  assert.equal(surfacesEqual(a, { floors: a.floors, ledges: [] }), false);
});

test('snow: the prints canvas needs a redraw only when a fade step changes or one expires', () => {
  const list = [];
  addPrints(list, [{ id: 'a', x: 1, y: 0, side: 1 }, { id: 'a', x: 2, y: 0, side: -1 }], 100);
  list.forEach(p => { p.a = 1; });                       // as drawn when added
  assert.equal(fadeChanged(list, 101), false);           // fresh: still dark
  assert.equal(fadeChanged(list, 104.9), false);
  assert.equal(fadeChanged(list, 112), true);            // first fade step
  assert.equal(fadeChanged(list, 112.2), false);         // same step, nothing to redraw
  let changes = 0;
  for (let t = 112; t < 126; t += 0.33) if (fadeChanged(list, t)) changes++;
  assert.ok(changes <= 8, 'at most one redraw per fade step, got ' + changes);
  assert.equal(fadeChanged(list, 127), true);            // expired
});

test('snow: a dragged window redraws only its own ledge, a moved floor redraws all', () => {
  const floors = [{ id: 1, x0: 0, x1: 1000, y: 800 }];
  const L = (id, x0, y) => ({ id, x0, x1: x0 + 300, y });
  const prev = { floors, ledges: [L(11, 100, 400), L(12, 600, 500)] };
  assert.deepEqual(diffSurfaces(prev, structuredClone(prev), 14), { full: false, rects: [] });
  const dragged = { floors, ledges: [L(11, 130, 420), L(12, 600, 500)] };
  const r = diffSurfaces(prev, dragged, 14);
  assert.equal(r.full, false);
  assert.ok(r.rects.length >= 1);
  const covers = (rect, x, y) => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
  assert.ok(r.rects.some(k => covers(k, 120, 400)) && r.rects.some(k => covers(k, 400, 420)), 'old and new place are cleared');
  assert.ok(r.rects.every(k => k.x1 < 600), 'the other window is untouched');
  assert.equal(diffSurfaces(prev, { floors: [{ ...floors[0], y: 700 }], ledges: prev.ledges }, 14).full, true);
  assert.equal(diffSurfaces(null, prev, 14).full, true);
  assert.equal(diffSurfaces(prev, { floors, ledges: [] }, 14).full, false);
});

test('snow: drift height scales with size and is >= 12 DIP at M', () => {
  assert.ok(driftHeight(SIZE.M.scale) >= 12, `M ${driftHeight(SIZE.M.scale)}`);
  assert.ok(driftHeight(SIZE.S.scale) < driftHeight(SIZE.M.scale) && driftHeight(SIZE.M.scale) < driftHeight(SIZE.L.scale));
  assert.ok(driftHeight(SIZE.S.scale) >= 8);
  assert.ok(DUST_HEIGHT <= 4, 'window dusting stays thin');
  assert.ok(DUST_HEIGHT < driftHeight(SIZE.S.scale) / 2);
});

const world = { windows: [{ id: 11, left: 300, top: 300, right: 700, bottom: 600 }], displays: [{ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, work: { x: 0, y: 0, width: 800, height: 560 } }] };
const brainOn = (day, settings = {}, w = world) => {
  let t = 1000;
  const b = createBrain({ now: () => t, today: () => day, cats: [{ id: 'molly', name: 'Molly', pixel: {}, photos: null }] });
  b.setSettings({ cats: { molly: {} }, ...settings });
  b.setWorld(w);
  return { b, step: s => { t += s; return b.tick(); } };
};

test('snow: brain frame carries snow only in season', () => {
  const w = brainOn(d(2026, 12, 24), { snow: 'auto' }).step(0.05);
  assert.deepEqual(w.snow.floors.map(f => f.y), [560]);
  assert.equal(w.snow.ledges.length, 1);
  assert.equal(brainOn(d(2026, 7, 1), { snow: 'auto' }).step(0.05).snow, null);
  assert.equal(brainOn(d(2026, 12, 24), { snow: 'off' }).step(0.05).snow, null);
  assert.equal(brainOn(d(2026, 12, 24)).step(0.05).snow !== null, true, 'Auto is the default');
});

test('snow: the season is asked once a minute, so midnight into March turns it off', () => {
  let day = d(2027, 2, 28);
  let t = 1000;
  const b = createBrain({ now: () => t, today: () => day, cats: [{ id: 'molly', name: 'Molly', pixel: {}, photos: null }] });
  b.setSettings({});
  b.setWorld(world);
  assert.ok(b.tick().snow);
  day = d(2027, 3, 1); t += 10;
  assert.ok(b.tick().snow, 'not re-asked within the minute');
  t += 61;
  assert.equal(b.tick().snow, null);
});

test('snow: drift follows the work area bottom per display (taskbar bottom, top, side, auto-hide)', () => {
  const disp = work => ({ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 700 }, work });
  const floorOf = work => brainOn(d(2026, 12, 24), {}, { windows: [], displays: [disp(work)] }).step(0.05).snow.floors[0];
  assert.equal(floorOf({ x: 0, y: 0, width: 1000, height: 652 }).y, 652);     // taskbar at the bottom
  assert.equal(floorOf({ x: 0, y: 48, width: 1000, height: 652 }).y, 700);    // taskbar at the top
  assert.deepEqual([floorOf({ x: 48, y: 0, width: 952, height: 700 }).x0, floorOf({ x: 48, y: 0, width: 952, height: 700 }).y], [48, 700]);   // on the left
  assert.equal(floorOf({ x: 0, y: 0, width: 1000, height: 700 }).y, 700);    // auto-hide: the screen bottom
  const two = brainOn(d(2026, 12, 24), {}, { windows: [], displays: [disp({ x: 0, y: 0, width: 1000, height: 652 }), { id: 2, bounds: { x: 1000, y: 0, width: 800, height: 600 }, work: { x: 1000, y: 0, width: 800, height: 600 } }] }).step(0.05).snow;
  assert.deepEqual(two.floors.map(f => f.y).sort(), [600, 652]);
});

test('snow: no snow with no cat out (paused, hidden, away)', () => {
  const r = brainOn(d(2026, 12, 24));
  assert.ok(r.step(0.05).snow);
  r.b.setAway(true, { instant: true });
  assert.equal(r.step(0.05).snow, null);
  r.b.setAway(false);
  r.b.setSettings({ cats: { molly: { shown: false } } });
  assert.equal(r.step(0.05).snow ?? null, null, 'still no snow (and nothing resent: it was already null)');
});

test('snow: the frame carries the surfaces only when they change (a revision), null once when it ends, and again every few seconds', () => {
  let day = d(2026, 12, 24);
  let t = 1000;
  const b = createBrain({ now: () => t, today: () => day, cats: [{ id: 'molly', name: 'Molly', pixel: {}, photos: null }] });
  b.setSettings({ cats: { molly: {} } });
  b.setWorld(world);
  const step = s => { t += s; return b.tick(); };
  const f1 = step(0.05);
  assert.ok(f1.snow && f1.snowRev >= 1, 'the first frame carries them');
  const f2 = step(0.05);
  assert.equal(f2.snow, undefined, 'unchanged: omitted');
  assert.equal(f2.snowRev, f1.snowRev);
  b.setWorld(structuredClone(world));                         // a new world object with the same numbers is no change
  assert.equal(step(0.05).snow, undefined);
  const moved = structuredClone(world); moved.windows[0].top = 320; moved.windows[0].bottom = 620;
  b.setWorld(moved);
  const f3 = step(0.05);
  assert.ok(f3.snow && f3.snowRev === f1.snowRev + 1, 'a moved window is a change');
  assert.equal(step(0.05).snow, undefined);
  t += 6;
  const f4 = b.tick();
  assert.ok(f4.snow && f4.snowRev === f3.snowRev, 'resent after 5 s with the same revision (an overlay that opened late catches up)');
  day = d(2027, 3, 1); t += 61;
  const f5 = b.tick();
  assert.equal(f5.snow, null, 'the end of the season is sent as null');
  assert.equal(f5.snowRev, f3.snowRev + 1);
  assert.equal(step(0.05).snow, undefined, '...once');
});

test('snow: null is sent once when every cat has gone away, and the surfaces again when one returns', () => {
  const r = brainOn(d(2026, 12, 24));
  const a = r.step(0.05);
  assert.ok(a.snow);
  r.b.setAway(true, { instant: true });
  const b = r.step(0.05);
  assert.equal(b.snow, null);
  assert.equal(r.step(0.05).snow, undefined);
  r.b.setAway(false);
  let back = null;
  for (let i = 0; i < 200 && !back; i++) { const f = r.step(0.05); if (f.snow) back = f; }
  assert.ok(back && back.snowRev > b.snowRev);
});

test('snow: stepTrack can fill a reused array', () => {
  const out = [{ junk: 1 }];
  const tr = { x: 0, side: 1 };
  const got = stepTrack(tr, 45, 20, out);
  assert.equal(got, out);
  assert.deepEqual(got.map(p => p.x), [20, 40]);
  assert.deepEqual(stepTrack({ x: 0, side: 1 }, 5, 20, out), []);
});

/* ---- the drift under windows that reach the floor ---- */

const D1 = [{ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 700 }, work: { x: 0, y: 0, width: 1000, height: 652 } }];
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });

test('snow: a maximized window covers the floor under it, a window high above does not, a gap between windows stays open', () => {
  const max = computeWorld([win(1, 0, 0, 1000, 660)], D1);
  assert.deepEqual(max.covers, [{ floor: 1, x0: 0, x1: 1000 }]);
  assert.deepEqual(floorSegments(max.floors[0], max.covers), [{ x0: 0, x1: 1000, full: false }], 'no full drift under it');
  assert.deepEqual(computeWorld([win(1, 100, 100, 900, 400)], D1).covers, [], 'a window well above the floor');
  const two = computeWorld([win(1, 0, 0, 400, 652), win(2, 600, 0, 1000, 700)], D1);
  const seg = floorSegments(two.floors[0], two.covers);
  assert.deepEqual(seg, [{ x0: 0, x1: 400, full: false }, { x0: 400, x1: 600, full: true }, { x0: 600, x1: 1000, full: false }], 'the gap between them has the full drift');
  // overlapping windows merge into one covered stretch
  const lap = computeWorld([win(1, 0, 0, 500, 652), win(2, 300, 0, 700, 652)], D1);
  assert.deepEqual(floorSegments(lap.floors[0], lap.covers), [{ x0: 0, x1: 700, full: false }, { x0: 700, x1: 1000, full: true }]);
  assert.deepEqual(floorSegments(D1.map(d => ({ id: d.id, x0: 0, x1: 1000, y: 652 }))[0], undefined), [{ x0: 0, x1: 1000, full: true }], 'no covers: all open');
});

test('snow: covers are part of the surfaces: a window moving to the floor changes them and redraws only its strip', () => {
  const a = computeWorld([win(1, 0, 0, 400, 652)], D1), b = computeWorld([win(1, 0, 0, 400, 652)], D1), c = computeWorld([win(1, 0, 0, 500, 652)], D1);
  assert.equal(surfacesEqual(a, b), true);
  assert.equal(surfacesEqual(a, c), false);
  assert.equal(surfacesEqual(a, computeWorld([], D1)), false);
  const d = diffSurfaces(a, c, 18);
  assert.equal(d.full, false);
  assert.ok(d.rects.length >= 1 && d.rects.every(r => r.x1 <= 502 && r.x0 >= -2), 'only the changed strip');
  assert.ok(d.rects.every(r => r.y1 >= 652 && r.y0 <= 652 - 18));
});

test('snow: a window moving to cover the floor reaches the overlay as a new revision with covers; unrelated moves do not', () => {
  const w0 = { windows: [win(11, 100, 100, 500, 300)], displays: D1 };
  const r = brainOn(d(2026, 12, 24), {}, w0);
  const f1 = r.step(0.05);
  assert.deepEqual(f1.snow.covers, []);
  const moved = { windows: [win(11, 120, 110, 520, 310)], displays: D1 };
  r.b.setWorld(moved);
  const f2 = r.step(0.05);
  assert.ok(f2.snow && f2.snowRev === f1.snowRev + 1 && f2.snow.covers.length === 0, 'a ledge move is a revision as before');
  r.b.setWorld({ windows: [win(11, 0, 0, 1000, 652)], displays: D1 });
  const f3 = r.step(0.05);
  assert.ok(f3.snow && f3.snowRev === f2.snowRev + 1, 'maximized: a new revision');
  assert.deepEqual(f3.snow.covers, [{ floor: 1, x0: 0, x1: 1000 }]);
  assert.equal(r.step(0.05).snow, undefined, 'then quiet: nothing per frame');
});
