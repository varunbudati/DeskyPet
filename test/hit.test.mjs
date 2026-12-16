import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipVisible, clipInsets, clipBoundary, spriteHit } from '../src/renderer/logic/hit.mjs';

const sprite = (over = {}) => ({ left: 100, top: 50, width: 80, height: 60, flip: false, hitTest: () => true, ...over });

test('hit: no clip is the old behaviour (inside the box and opaque)', () => {
  const s = sprite();
  assert.equal(spriteHit(s, 120, 70), true);
  assert.equal(spriteHit(s, 99, 70), false);
  assert.equal(spriteHit(s, 120, 111), false);
  assert.equal(spriteHit(sprite({ hitTest: () => false }), 120, 70), false);
  assert.equal(spriteHit({ ...s, left: undefined }, 120, 70), false);
  assert.equal(spriteHit(s, 100, 50), true, 'top-left pixel');
  assert.equal(spriteHit(s, 180, 70), false, 'right edge is outside');
});

test('hit: honours clip (visible side only): a left clip hides the left half', () => {
  const s = sprite({ clip: { x: 140, side: 'left' } });       // window edge at x 140: everything left of it is hidden
  assert.equal(spriteHit(s, 120, 70), false, 'hidden left half catches nothing');
  assert.equal(spriteHit(s, 139, 70), false);
  assert.equal(spriteHit(s, 140, 70), true, 'the visible half still does');
  assert.equal(spriteHit(s, 170, 70), true);
  const r = sprite({ clip: { x: 140, side: 'right' } });
  assert.equal(spriteHit(r, 170, 70), false, 'a right clip hides the right half');
  assert.equal(spriteHit(r, 120, 70), true);
});

test('hit: the clip is global x, the overlay origin is subtracted', () => {
  const s = sprite({ left: 100, clip: { x: 1940, side: 'left' } });   // origin 1800: the edge is at local 140
  assert.equal(spriteHit(s, 120, 70, 1800), false);
  assert.equal(spriteHit(s, 150, 70, 1800), true);
  assert.equal(clipBoundary({ x: 1940 }, 1800, 100), 40);
});

test('hit: flipped sprite arithmetic: the clip is on the screen side, the picture is asked in its own mirrored coordinates', () => {
  const asked = [];
  const s = sprite({ flip: true, clip: { x: 140, side: 'left' }, hitTest: (lx, ly) => { asked.push([lx, ly]); return true; } });
  assert.equal(spriteHit(s, 120, 70), false, 'screen-left half hidden even when mirrored');
  assert.deepEqual(asked, []);
  assert.equal(spriteHit(s, 150, 70), true);
  assert.deepEqual(asked, [[80 - 50, 20]], 'lx mirrored: width - (150 - 100)');
  // insets for CSS: hidden screen-left 40 px, element coords swap when mirrored
  assert.deepEqual(clipInsets(80, 40, 'left', false), { left: 40, right: 0 });
  assert.deepEqual(clipInsets(80, 40, 'left', true), { left: 0, right: 40 });
  assert.deepEqual(clipInsets(80, 40, 'right', false), { left: 0, right: 40 });
  assert.deepEqual(clipInsets(80, 40, 'right', true), { left: 40, right: 0 });
  assert.deepEqual(clipInsets(80, -30, 'left', false), { left: 0, right: 0 }, 'boundary before the sprite hides nothing');
  assert.deepEqual(clipInsets(80, 500, 'left', false), { left: 80, right: 0 }, 'boundary after it hides all');
});

test('hit: clipVisible on the boundary and with no side', () => {
  assert.equal(clipVisible(40, 40, 'left'), true);
  assert.equal(clipVisible(39.9, 40, 'left'), false);
  assert.equal(clipVisible(40, 40, 'right'), true);
  assert.equal(clipVisible(40.1, 40, 'right'), false);
  assert.equal(clipVisible(0, 40, undefined), true);
});
