import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWorld } from '../src/renderer/logic/surfaces.mjs';
import { attachTo, followAttachment } from '../src/renderer/logic/attach.mjs';

const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
const D = [A];
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });

test('attachTo records the offset from the window\'s left edge', () => {
  const world = computeWorld([win(5, 300, 400, 900, 800)], D);
  assert.deepEqual(attachTo(world, { type: 'ledge', id: 5, y: 400 }, 450), { type: 'ledge', id: 5, offset: 150 });
  assert.deepEqual(attachTo(world, { type: 'floor', id: 1, y: 1080 }, 450), { type: 'floor', id: 1 });
});

test('a cat on a window moves with it', () => {
  const world = computeWorld([win(5, 400, 300, 1000, 700)], D);
  const cat = { x: 450, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 150 } };
  assert.deepEqual(followAttachment(cat, world), { x: 550, y: 300 });
});

test('she falls when the window is gone', () => {
  const world = computeWorld([], D);
  const cat = { x: 450, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 150 } };
  assert.deepEqual(followAttachment(cat, world), { fall: true });
});

test('she falls when another window now covers her spot', () => {
  const world = computeWorld([win(9, 400, 100, 600, 900), win(5, 300, 400, 900, 800)], D);
  const cat = { x: 450, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 150 } };
  assert.deepEqual(followAttachment(cat, world), { fall: true });
});

test('she falls when the window is maximized', () => {
  const world = computeWorld([win(5, 48, 0, 1920, 1080)], D);
  const cat = { x: 450, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 150 } };
  assert.deepEqual(followAttachment(cat, world), { fall: true });
});

test('she falls when the window moves off the display', () => {
  const world = computeWorld([win(5, 2100, 400, 2700, 800)], D);
  const cat = { x: 450, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 150 } };
  assert.deepEqual(followAttachment(cat, world), { fall: true });
});

test('a cat on the floor stays on the floor, inside the walls', () => {
  const world = computeWorld([], D);
  assert.deepEqual(followAttachment({ x: 10, y: 900, halfWidth: 40, surface: { type: 'floor', id: 1 } }, world), { x: 88, y: 1080 });
  assert.deepEqual(followAttachment({ x: 700, y: 1080, halfWidth: 40, surface: { type: 'floor', id: 1 } }, world), { x: 700, y: 1080 });
});

// ---- walkStep: walking must never leave a cat floating ----
import { walkStep } from '../src/renderer/logic/attach.mjs';

test('walking on a window that was dragged follows the window', () => {
  // Window 5 was at 600..1200; the user dragged it to 200..800 and let go.
  const world = computeWorld([win(5, 200, 400, 800, 800)], D);
  const cat = { x: 700, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 100 } };
  const r = walkStep(cat, world, 500, 10);     // target offset 500 (was x=1100)
  assert.equal(r.fall, undefined);
  assert.equal(r.y, 400);
  assert.equal(r.x, 310);                       // from 200+100, one 10 px step right
  assert.equal(r.offset, 110);
});

test('a walk target past the end of the ledge stops at the edge', () => {
  const world = computeWorld([win(5, 200, 400, 800, 800)], D);
  let cat = { x: 700, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 500 } };
  let r;
  for (let i = 0; i < 50; i++) {
    r = walkStep(cat, world, 900, 10);
    assert.equal(r.fall, undefined);
    cat = { ...cat, x: r.x, surface: { ...cat.surface, offset: r.offset } };
    if (r.arrived) break;
  }
  assert.equal(r.arrived, true);
  assert.equal(r.x, 760);
});

test('a walk does not cross a gap where another window covers the ledge', () => {
  const world = computeWorld([win(9, 400, 100, 600, 900), win(5, 200, 400, 800, 800)], D);
  let cat = { x: 300, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 100 } };
  let r;
  for (let i = 0; i < 100; i++) {
    r = walkStep(cat, world, 500, 10);
    cat = { ...cat, x: r.x, surface: { ...cat.surface, offset: r.offset } };
    if (r.arrived) break;
  }
  assert.equal(r.x, 360);
});

test('a cat whose spot gets covered mid-walk falls', () => {
  const world = computeWorld([win(9, 250, 100, 450, 900), win(5, 200, 400, 800, 800)], D);
  const cat = { x: 300, y: 400, halfWidth: 40, surface: { type: 'ledge', id: 5, offset: 100 } };
  assert.deepEqual(walkStep(cat, world, 500, 10), { fall: true });
});

test('walking on the floor stays between the walls', () => {
  const world = computeWorld([], D);
  const cat = { x: 100, y: 1080, halfWidth: 40, surface: { type: 'floor', id: 1 } };
  const r = walkStep(cat, world, 0, 1000);
  assert.deepEqual(r, { x: 88, y: 1080, arrived: true });
});

test('a cat on the second screen floor stays on that floor', () => {
  const world = computeWorld([], [A, B]);
  assert.deepEqual(followAttachment({ x: 1950, y: 1440, halfWidth: 40, surface: { type: 'floor', id: 2 } }, world), { x: 2008, y: 1440 });
});

test('a cat whose screen is gone falls', () => {
  const world = computeWorld([], [A]);
  assert.deepEqual(followAttachment({ x: 3000, y: 1440, halfWidth: 40, surface: { type: 'floor', id: 2 } }, world), { fall: true });
  assert.deepEqual(walkStep({ x: 3000, y: 1440, halfWidth: 40, surface: { type: 'floor', id: 2 } }, world, 3100, 10), { fall: true });
});

test('walking on the second screen stays between its walls', () => {
  const world = computeWorld([], [A, B]);
  const r = walkStep({ x: 2100, y: 1440, halfWidth: 40, surface: { type: 'floor', id: 2 } }, world, 100, 1000);
  assert.deepEqual(r, { x: 2008, y: 1440, arrived: true });
});
