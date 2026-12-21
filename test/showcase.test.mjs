import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opaqueSpan, screenSpan, spanGap, startSpots, NOT_CHECKED, tooClose } from '../tools/showcase-director.mjs';

test('opaqueSpan finds the first and last column with a visible pixel', () => {
  const w = 10, h = 2, buf = new Uint8ClampedArray(w * h * 4);
  for (const x of [3, 4, 5, 6]) for (let y = 0; y < h; y++) buf[(y * w + x) * 4 + 3] = 255;
  assert.deepEqual(opaqueSpan(buf, w, h), { x0: 3, x1: 6 });
  assert.equal(opaqueSpan(new Uint8ClampedArray(w * h * 4), w, h), null);
});
test('opaqueSpan ignores pixels at or under the alpha threshold', () => {
  const buf = new Uint8ClampedArray(4 * 1 * 4);
  buf[0 * 4 + 3] = 40; buf[2 * 4 + 3] = 41;
  assert.deepEqual(opaqueSpan(buf, 4, 1), { x0: 2, x1: 2 });
});
test('spanGap is the clear space between two spans, negative when they overlap', () => {
  assert.equal(spanGap({ x0: 0, x1: 10 }, { x0: 14, x1: 20 }), 3);
  assert.equal(spanGap({ x0: 0, x1: 10 }, { x0: 8, x1: 20 }), -3);
  assert.equal(spanGap({ x0: 14, x1: 20 }, { x0: 0, x1: 10 }), 3);
});
test('startSpots: the looks scene starts the cats well apart, the hero is unchanged', () => {
  const s = startSpots('looks');
  assert.ok(Math.abs(s.ciggy - s.molly) >= 200);
  for (const v of [s.molly, s.ciggy]) assert.ok(v >= 60 && v <= 460);
  assert.deepEqual(startSpots('hero'), { molly: 330, ciggy: 445 });
});
test('screenSpan: a left-facing (flipped) sprite has its opaque columns mirrored inside its box', () => {
  const span = { x0: 0, x1: 9 };                        // opaque at the left of a 100-column picture
  assert.deepEqual(screenSpan(span, 100, 500, 100, false), { x0: 500, x1: 509 });
  assert.deepEqual(screenSpan(span, 100, 500, 100, true), { x0: 590, x1: 599 });   // pixel look: sprite.flip; photo look: sprite.flip too
  assert.deepEqual(screenSpan({ x0: 90, x1: 99 }, 100, 500, 100, true), { x0: 500, x1: 509 });
  assert.deepEqual(screenSpan(span, 50, 0, 100, true), { x0: 80, x1: 99 });        // a canvas drawn at 2x
  assert.equal(screenSpan(null, 100, 0, 100, true), null);
});

test('tooClose: finds the first measured gap under the minimum; null and "not checked" marks never count', () => {
  assert.equal(tooClose([null, NOT_CHECKED, 12, 5, 3], 8), 5);
  assert.equal(tooClose([NOT_CHECKED, NOT_CHECKED, null], 8), undefined);
  assert.equal(tooClose(undefined, 8), undefined);
  assert.equal(typeof NOT_CHECKED, 'string');
});
