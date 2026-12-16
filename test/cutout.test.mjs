import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMask, stamp, stampLine, refineMask, trimMask, contentBox, cutOut, dropSpecks } from '../src/renderer/logic/cutout.mjs';

// A synthetic photo: an orange disc (the "cat") on a stripy blue-grey background, with a little noise.
function photo(w, h, { cx = 60, cy = 60, r = 30, cat = [220, 130, 40], bgA = [70, 90, 140], bgB = [110, 120, 150] } = {}) {
  const data = new Uint8ClampedArray(w * h * 4), truth = new Uint8Array(w * h);
  let seed = 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, inside = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r;
    const base = inside ? cat : ((x >> 3) + (y >> 3)) % 2 ? bgA : bgB;
    for (let c = 0; c < 3; c++) data[4 * i + c] = base[c] + rnd() * 10;
    data[4 * i + 3] = 255;
    truth[i] = inside ? 255 : 0;
  }
  return { img: { width: w, height: h, data }, truth };
}
const iou = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { const x = a[k] >= 128, y = b[k] >= 128; if (x && y) i++; if (x || y) u++; } return u ? i / u : 1; };
const disc = (w, h, cx, cy, r) => { const m = newMask(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) m[y * w + x] = 255; return m; };

test('stamp: paints a soft disc, erase takes it away again', () => {
  const m = newMask(40, 40);
  stamp(m, 40, 40, 20, 20, 8, { softness: 0.5 });
  assert.equal(m[20 * 40 + 20], 255);
  assert.ok(m[20 * 40 + 27] > 0 && m[20 * 40 + 27] < 255, 'the rim is soft');
  assert.equal(m[20 * 40 + 30], 0);
  stamp(m, 40, 40, 20, 20, 12, { erase: true, softness: 0 });
  assert.ok(m.every(v => v === 0));
});

test('stampLine: no gaps along a long stroke, and it stays inside the picture', () => {
  const m = newMask(100, 30);
  stampLine(m, 100, 30, -10, 15, 120, 15, 3);
  for (let x = 0; x < 100; x++) assert.equal(m[15 * 100 + x], 255, `gap at ${x}`);
});

test('refineMask: a loose, shifted brush snaps to the real edge', () => {
  const { img, truth } = photo(120, 120);
  // too big and off-centre, as a hurried stroke would be
  const rough = disc(120, 120, 64, 57, 36);
  const before = iou(rough, truth);
  const out = refineMask(img, rough, { reach: 48 });
  const after = iou(out, truth);
  assert.ok(before < 0.85, `setup: rough mask should be poor, got ${before}`);
  assert.ok(after > 0.96, `IoU after snapping ${after} (before ${before})`);
});

test('refineMask: a too-small stroke grows out to the edge', () => {
  const { img, truth } = photo(120, 120);
  const small = disc(120, 120, 60, 60, 22);
  const after = iou(refineMask(img, small, { reach: 48 }), truth);
  assert.ok(after > 0.95, `IoU ${after}`);
});

test('refineMask: no colour difference means the painted shape is kept, not scrambled', () => {
  const { img } = photo(100, 100, { cat: [100, 100, 100], bgA: [100, 100, 100], bgB: [101, 100, 100] });
  const painted = disc(100, 100, 50, 50, 30);
  const out = refineMask(img, painted, { reach: 40 });
  assert.ok(iou(out, painted) > 0.95, `kept the painted shape: ${iou(out, painted)}`);
});

test('refineMask: an empty mask stays empty, and the input is not changed', () => {
  const { img } = photo(40, 40);
  const empty = newMask(40, 40);
  assert.ok(refineMask(img, empty).every(v => v === 0));
  const m = disc(40, 40, 20, 20, 8), copy = Uint8Array.from(m);
  refineMask(img, m);
  assert.deepEqual(m, copy);
});

test('dropSpecks: dust goes, a separate big piece (a tail) and the body stay, a small hole fills', () => {
  const w = 80, h = 40, m = newMask(w, h);
  for (let y = 5; y < 35; y++) for (let x = 5; x < 45; x++) m[y * w + x] = 255;     // body 1200
  for (let y = 15; y < 25; y++) for (let x = 60; x < 70; x++) m[y * w + x] = 255;   // tail 100 (8%)
  m[2 * w + 75] = 255; m[2 * w + 76] = 255;                                         // dust
  m[20 * w + 20] = 0;                                                               // a pinhole
  const out = dropSpecks(m, w, h);
  assert.equal(out[2 * w + 75], 0);
  assert.equal(out[20 * w + 65], 255);
  assert.equal(out[20 * w + 20], 255);
});

test('trimMask pulls the edge in by the given pixels', () => {
  const m = disc(60, 60, 30, 30, 20);
  const area = a => a.reduce((s, v) => s + (v >= 128 ? 1 : 0), 0);
  assert.equal(area(trimMask(m, 60, 60, 0)), area(m));
  assert.ok(area(trimMask(m, 60, 60, 2)) < area(m) * 0.85);
  assert.ok(area(trimMask(m, 60, 60, 99)) < area(trimMask(m, 60, 60, 4)) + 1, 'capped at 4 px');
});

test('contentBox / cutOut: crop to the content with padding, keep the photo colours, alpha from the mask', () => {
  const w = 50, h = 40, m = newMask(w, h);
  for (let y = 10; y < 20; y++) for (let x = 20; x < 35; x++) m[y * w + x] = 255;
  assert.deepEqual(contentBox(m, w, h, { pad: 0 }), { x: 20, y: 10, w: 15, h: 10 });
  assert.deepEqual(contentBox(m, w, h, { pad: 3 }), { x: 17, y: 7, w: 21, h: 16 });
  assert.deepEqual(contentBox(m, w, h, { pad: 99 }), { x: 0, y: 0, w, h }, 'padding stays inside the picture');
  assert.equal(contentBox(newMask(w, h), w, h), null);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[4 * i] = i % 256; data[4 * i + 1] = 9; data[4 * i + 2] = 8; data[4 * i + 3] = 255; }
  const c = cutOut({ width: w, height: h, data }, m, { pad: 0 });
  assert.equal(c.width, 15); assert.equal(c.height, 10);
  assert.equal(c.data[3], 255);
  assert.equal(c.data[0], (10 * w + 20) % 256);
  const half = Uint8Array.from(m); half[10 * w + 20] = 128;
  assert.equal(cutOut({ width: w, height: h, data }, half, { pad: 0 }).data[3], 128);
  assert.equal(cutOut({ width: w, height: h, data }, newMask(w, h)), null);
});

test('refineMask: a thin scribble in the middle of the cat grows out to its edge', () => {
  const { img, truth } = photo(160, 160, { cx: 80, cy: 80, r: 50 });
  const scribble = newMask(160, 160);
  stampLine(scribble, 160, 160, 60, 80, 100, 80, 6);
  stampLine(scribble, 160, 160, 80, 60, 80, 100, 6);
  const out = refineMask(img, scribble, { reach: 80 });
  const after = iou(out, truth);
  assert.ok(iou(scribble, truth) < 0.2, 'setup: the scribble alone covers little');
  assert.ok(after > 0.93, `IoU ${after}`);
});

test('refineMask: erased background is not taken for cat, even when it looks like the cat', () => {
  // a second orange blob next to the orange disc: without a hint it is joined to the cat, with the hint it is not
  const { img, truth } = photo(180, 120, { cx: 50, cy: 60, r: 30 });
  for (let y = 0; y < 120; y++) for (let x = 0; x < 180; x++) if (Math.hypot(x - 100, y - 60) <= 14) { img.data[4 * (y * 180 + x)] = 220; img.data[4 * (y * 180 + x) + 1] = 130; img.data[4 * (y * 180 + x) + 2] = 40; }
  const paint = newMask(180, 120), lock = newMask(180, 120);
  stampLine(paint, 180, 120, 40, 60, 60, 60, 8);
  stampLine(paint, 180, 120, 50, 45, 50, 75, 8);
  stamp(paint, 180, 120, 100, 60, 10, { erase: true, lock });
  const out = refineMask(img, paint, { reach: 70, lock });
  assert.equal(out[60 * 180 + 100], 0, 'the locked blob stays out');
  assert.ok(iou(out, truth) > 0.9, `IoU ${iou(out, truth)}`);
});

test('stamp: erase marks the lock, paint clears it', () => {
  const m = newMask(20, 20), lock = newMask(20, 20);
  stamp(m, 20, 20, 10, 10, 4, { erase: true, lock });
  assert.equal(lock[10 * 20 + 10], 1);
  stamp(m, 20, 20, 10, 10, 4, { lock });
  assert.equal(lock[10 * 20 + 10], 0);
});
