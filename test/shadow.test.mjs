import test from 'node:test';
import assert from 'node:assert/strict';
import { shadowGeometry, BASE_OPACITY, NO_SHADOW_STATES, pixelStep } from '../src/renderer/logic/shadow.mjs';
import { catScale } from '../src/renderer/logic/settings.mjs';

const geo = (look, state, y, gy, w = 256, h = 150, strength) => {
  const out = { w: 0, h: 0, opacity: 0, cell: 0 };
  return shadowGeometry(out, look, state, y, gy, w, h, strength) ? { ...out } : null;
};

test('shadow: size and opacity vs height, none when held/climbing/no surface, pixel steps, cuddle pair shares one wider shadow', () => {
  for (const look of ['pixel', 'photo', '3d']) {
    const g = geo(look, 'stand', 500, 500);
    assert.ok(g, look);
    assert.equal(g.opacity, BASE_OPACITY[look]);
    assert.ok(g.w > 60 && g.w < 256, `${look} width ${g.w}`);
    assert.ok(g.h < g.w * 0.3 && g.h >= 2);
  }
  // higher above the surface: narrower and fainter, then gone
  let last = geo('photo', 'jump', 500, 500);
  for (const lift of [20, 60, 120]) {
    const g = geo('photo', 'jump', 500 - lift, 500);
    assert.ok(g.w < last.w && g.opacity < last.opacity, `lift ${lift}`);
    last = g;
  }
  assert.equal(geo('photo', 'fall', 500 - 400, 500), null);
  // held and climbing cats have none, nor a cat with no surface
  for (const state of NO_SHADOW_STATES) assert.equal(geo('pixel', state, 10, 10), null);
  assert.equal(geo('photo', 'stand', 10, null), null);
  assert.equal(geo('photo', 'stand', 10, undefined), null);
  assert.equal(geo('photo', 'stand', 10, 10, 0, 100), null);
  // a cat a little below her surface (rounding, a moving window) still stands on it
  assert.deepEqual(geo('3d', 'walk', 503, 500), geo('3d', 'walk', 500, 500));
  // the pixel look: whole-step widths and only three strengths
  const seen = new Set();
  for (let lift = 0; lift < 170; lift += 3) {
    const g = geo('pixel', 'jump', 500 - lift, 500, 256, 150);
    if (!g) continue;
    assert.equal(g.w % g.cell, 0, `width ${g.w} is a whole number of dither cells`);
    seen.add(g.opacity);
  }
  assert.ok(seen.size <= 3, [...seen].join());
  // a cuddling pair: one shadow, a bit wider than a single cat's (the overlay passes 1.1 x the combined sprite)
  assert.ok(geo('photo', 'cuddle', 0, 0, 400 * 1.1, 150).w > geo('photo', 'cuddle', 0, 0, 400, 150).w);
});

test('shadow: NaN/null guard', () => {
  for (const bad of [NaN, Infinity, -Infinity, 'x']) {
    assert.equal(geo('photo', 'jump', 500, bad), null, `gy ${bad}`);
    assert.equal(geo('photo', 'jump', bad, 500), null, `y ${bad}`);
    assert.equal(geo('photo', 'stand', 10, 10, bad, 100), null, `bodyW ${bad}`);
    assert.equal(geo('photo', 'stand', 10, 10, 100, bad), null, `bodyH ${bad}`);
  }
  assert.equal(geo('photo', 'stand', 10, 10, 100, 100, NaN), null);
  const g = geo('pixel', 'jump', 480, 500);
  assert.ok(Number.isFinite(g.w) && Number.isFinite(g.h) && Number.isFinite(g.opacity));
});

test('shadow: width follows catScale for 0.7 and 1.3', () => {
  for (const look of ['pixel', 'photo', '3d']) {
    const at = f => geo(look, 'stand', 0, 0, 64 * catScale('M', f), 40 * catScale('M', f)).w;
    assert.ok(at(0.7) < at(1) && at(1) < at(1.3), `${look}: ${at(0.7)} < ${at(1)} < ${at(1.3)}`);
    assert.ok(Math.abs(at(1.3) / at(1) - 1.3) < 0.2, `${look} ratio ${at(1.3) / at(1)}`);
  }
});

test('shadow: the pixel step is computed once, in shadow.mjs, and the dither cell follows it', () => {
  for (const scale of [1.4, 2, 3, 4, 5.2]) {
    const bodyW = 64 * scale, step = pixelStep(bodyW);
    assert.ok(Number.isInteger(step) && step >= 2);
    const g = geo('pixel', 'stand', 0, 0, bodyW, 40 * scale);
    assert.equal(g.cell, step * 2);
    assert.equal(g.w % (step * 2), 0);
  }
  assert.equal(geo('photo', 'stand', 0, 0).cell, 0);
});

test('shadow: a photo look strength below 1 fades it, a cat can carry her own', () => {
  assert.ok(geo('photo', 'stand', 0, 0, 256, 150, 0.5).opacity < geo('photo', 'stand', 0, 0, 256, 150).opacity);
  assert.equal(geo('photo', 'stand', 0, 0, 256, 150, 0), null);
});

test('shadow: reuses the output object, nothing allocated per call', () => {
  const out = { w: 0, h: 0, opacity: 0, cell: 0 };
  shadowGeometry(out, 'photo', 'stand', 0, 0, 200, 100);
  assert.deepEqual(Object.keys(out), ['w', 'h', 'opacity', 'cell']);
});
