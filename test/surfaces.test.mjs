import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWorld, surfaceUnder, clampToFloor, floorById } from '../src/renderer/logic/surfaces.mjs';

// A 1920x1080 primary display with the taskbar on the left, 48 px wide.
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
// A larger 2560x1440 screen to the right, tops aligned, its taskbar also on the left.
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
const D = [A];
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });

test('each display has a floor at the bottom of its work area, walled by its sides', () => {
  assert.deepEqual(computeWorld([], D).floors, [{ id: 1, y: 1080, x0: 48, x1: 1920 }]);
  assert.deepEqual(computeWorld([], [A, B]).floors, [{ id: 1, y: 1080, x0: 48, x1: 1920 }, { id: 2, y: 1440, x0: 1968, x1: 4480 }]);
});

test('a lone window gives one ledge across its whole top edge', () => {
  const w = computeWorld([win(1, 300, 300, 900, 800)], D);
  assert.deepEqual(w.ledges, [{ id: 1, y: 300, x0: 300, x1: 900, display: 1 }]);
});

test('a higher window covering the middle of an edge splits the ledge', () => {
  const w = computeWorld([win(2, 500, 200, 700, 600), win(1, 300, 300, 900, 800)], D);
  const mine = w.ledges.filter(l => l.id === 1).map(({ x0, x1 }) => [x0, x1]);
  assert.deepEqual(mine, [[300, 500], [700, 900]]);
});

test('a window that starts below the line just above an edge does not cover it', () => {
  const w = computeWorld([win(2, 500, 300, 700, 600), win(1, 300, 300, 900, 800)], D);
  assert.deepEqual(w.ledges.filter(l => l.id === 1).map(l => [l.x0, l.x1]), [[300, 900]]);
});

test('maximized windows (top within 40 px of the work-area top) give no ledge', () => {
  assert.deepEqual(computeWorld([win(1, 48, 0, 1920, 1080)], D).ledges, []);
  assert.deepEqual(computeWorld([win(1, 300, 39, 900, 800)], D).ledges, []);
});

test('with a top taskbar, a maximized window still gives no ledge', () => {
  const T = [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 48, width: 1920, height: 1032 } }];
  assert.deepEqual(computeWorld([win(1, 0, 48, 1920, 1080)], T).ledges, []);
});

test('windows narrower than 200 px give no ledge', () => {
  assert.deepEqual(computeWorld([win(1, 300, 300, 450, 800)], D).ledges, []);
});

test('a window hanging off the right edge has its ledge clipped to the display', () => {
  const w = computeWorld([win(1, 1700, 300, 2300, 800)], D);
  assert.deepEqual(w.ledges, [{ id: 1, y: 300, x0: 1700, x1: 1920, display: 1 }]);
});

test('a window spanning two displays gives a ledge piece on each, never over the taskbar between', () => {
  const w = computeWorld([win(1, 1700, 300, 2300, 800)], [A, B]);
  assert.deepEqual(w.ledges.map(l => [l.x0, l.x1, l.display]), [[1700, 1920, 1], [1968, 2300, 2]]);
});

test('a window on the second display gives a ledge there', () => {
  const w = computeWorld([win(1, 2500, 1200, 3200, 1400)], [A, B]);
  assert.deepEqual(w.ledges, [{ id: 1, y: 1200, x0: 2500, x1: 3200, display: 2 }]);
});

test('a window behind the left taskbar is clipped to the wall', () => {
  const w = computeWorld([win(1, -100, 300, 400, 800)], D);
  assert.deepEqual(w.ledges, [{ id: 1, y: 300, x0: 48, x1: 400, display: 1 }]);
});

test('slivers narrower than 40 px are dropped', () => {
  const w = computeWorld([win(2, 330, 100, 900, 600), win(1, 300, 300, 1000, 800)], D);
  assert.deepEqual(w.ledges.filter(l => l.id === 1).map(l => [l.x0, l.x1]), [[900, 1000]]);
});

test('a window whose top is below the floor gives no ledge', () => {
  assert.deepEqual(computeWorld([win(1, 300, 1100, 900, 1300)], D).ledges, []);
});

test('sides run from the top down to the first covering window', () => {
  const w = computeWorld([win(2, 100, 600, 310, 900), win(1, 300, 300, 900, 800)], D);
  const left = w.sides.find(s => s.id === 1 && s.side === 'left');
  const right = w.sides.find(s => s.id === 1 && s.side === 'right');
  assert.deepEqual(left, { id: 1, side: 'left', x: 300, y0: 300, y1: 600 });
  assert.deepEqual(right, { id: 1, side: 'right', x: 900, y0: 300, y1: 800 });
});

test('a side whose top corner is covered is not climbable', () => {
  const w = computeWorld([win(2, 100, 250, 320, 400), win(1, 300, 300, 900, 800)], D);
  assert.equal(w.sides.some(s => s.id === 1 && s.side === 'left'), false);
});

test('a side outside the work area is not climbable', () => {
  const w = computeWorld([win(1, 48, 300, 600, 800)], D);
  assert.equal(w.sides.some(s => s.id === 1 && s.side === 'left'), false);
  assert.equal(w.sides.some(s => s.id === 1 && s.side === 'right'), true);
});

test('wins maps every window id to its rectangle', () => {
  const w = computeWorld([win(7, 300, 300, 900, 800)], D);
  assert.deepEqual(w.wins.get(7), win(7, 300, 300, 900, 800));
});

test('surfaceUnder finds the nearest ledge at or below a point', () => {
  const w = computeWorld([win(1, 300, 300, 900, 800), win(2, 200, 600, 1000, 900)], D);
  assert.deepEqual(surfaceUnder(w, 400, 100), { type: 'ledge', id: 1, y: 300 });
  assert.deepEqual(surfaceUnder(w, 400, 300), { type: 'ledge', id: 1, y: 300 });
  assert.deepEqual(surfaceUnder(w, 950, 100), { type: 'ledge', id: 2, y: 600 });
});

test('surfaceUnder falls back to the floor under the point', () => {
  const w = computeWorld([win(1, 300, 300, 900, 800)], D);
  assert.deepEqual(surfaceUnder(w, 1200, 100), { type: 'floor', id: 1, y: 1080 });
  assert.deepEqual(surfaceUnder(w, 400, 500), { type: 'floor', id: 1, y: 1080 });
  assert.deepEqual(surfaceUnder(w, 400, 5000), { type: 'floor', id: 1, y: 1080 });
});

test('surfaceUnder picks the floor of whichever display the point is over', () => {
  const w = computeWorld([], [A, B]);
  assert.deepEqual(surfaceUnder(w, 1000, 500), { type: 'floor', id: 1, y: 1080 });
  assert.deepEqual(surfaceUnder(w, 3000, 500), { type: 'floor', id: 2, y: 1440 });
  // Below display A's bottom but over display B's area horizontally? No: x=1000 is A.
  assert.deepEqual(surfaceUnder(w, 3000, 1300), { type: 'floor', id: 2, y: 1440 });
});

test('surfaceUnder over the taskbar gap between screens picks the nearest floor', () => {
  const w = computeWorld([], [A, B]);
  assert.deepEqual(surfaceUnder(w, 1930, 500), { type: 'floor', id: 1, y: 1080 });
  assert.deepEqual(surfaceUnder(w, 1960, 500), { type: 'floor', id: 2, y: 1440 });
});

test('floorById finds a floor, clampToFloor keeps a cat on it', () => {
  const w = computeWorld([], [A, B]);
  const f = floorById(w, 2);
  assert.deepEqual(f, { id: 2, y: 1440, x0: 1968, x1: 4480 });
  assert.equal(floorById(w, 99), undefined);
  assert.equal(clampToFloor(floorById(w, 1), 10, 30), 78);
  assert.equal(clampToFloor(f, 5000, 30), 4450);
  assert.equal(clampToFloor(f, 3000, 30), 3000);
});
