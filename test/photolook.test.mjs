import { test } from 'node:test';
import assert from 'node:assert/strict';

// Fake DOM: elements that count style writes and run load listeners on demand.
function fakeEl() {
  const writes = [];
  const listeners = {};
  const style = new Proxy({}, { set(o, k, v) { o[k] = v; writes.push(k); return true; } });
  return {
    style, writes, children: [], naturalWidth: 0, naturalHeight: 0,
    appendChild(c) { this.children.push(c); },
    addEventListener(n, f) { listeners[n] = f; },
    fire(n) { listeners[n]?.(); },
  };
}
globalThis.document = { createElement: () => fakeEl() };
const made = [];
globalThis.Image = class { constructor() { made.push(this); } };
const photo = await import('../src/renderer/looks/photo.mjs');

const cat = {
  id: 'x', baseUrl: 'app://pet/assets/cats/x/', rev: '1',
  photos: { poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 } }, states: { sit: 'sit' } },
};
const args = { cat, pose: 'sit', t: 0, since: 0 };

test('drawing an unchanged frame writes no styles', () => {
  const s = photo.createSprite(cat);
  photo.draw(s, args);
  const before = [s.el.writes.length, s.img.writes.length];
  assert.ok(before[0] > 0 && before[1] > 0);
  photo.draw(s, args);
  photo.draw(s, args);
  assert.deepEqual([s.el.writes.length, s.img.writes.length], before);
});

test('a changed size or effect is written again', () => {
  const s = photo.createSprite(cat);
  photo.draw(s, args);
  const n = s.el.writes.length;
  photo.draw(s, { ...args, photoFactor: 2 });
  assert.equal(s.el.writes.length, n + 2);   // width and height
  assert.equal(s.el.style.height, '200px');
});

test('a picture that loads with a new shape triggers a redraw at that shape', () => {
  const s = photo.createSprite(cat);
  let renders = 0;
  s.onLoad = () => { renders++; photo.draw(s, args); };
  photo.draw(s, args);
  assert.equal(s.w, 100);   // shape unknown yet: ratio 1
  s.img.naturalWidth = 200; s.img.naturalHeight = 100;
  s.img.fire('load');
  assert.equal(renders, 1);
  assert.equal(s.w, 200);
  assert.equal(s.el.style.width, '200px');
  s.img.fire('load');       // same shape again: no more renders
  assert.equal(renders, 1);
});

test('a square picture needs no redraw on load', () => {
  const s = photo.createSprite(cat);
  let renders = 0;
  s.onLoad = () => renders++;
  photo.draw(s, args);
  s.img.naturalWidth = 80; s.img.naturalHeight = 80;
  s.img.fire('load');
  assert.equal(renders, 0);
});

test('draw shows the picked photo of a state list', () => {
  const multi = {
    id: 'm', baseUrl: 'app://pet/assets/cats/m/', rev: '1',
    photos: { poses: { a: { file: 'a.png', h: 100, facing: 0 }, b: { file: 'b.png', h: 100, facing: 0 } }, states: { sit: ['a', 'b'] } },
  };
  const s = photo.createSprite(multi);
  photo.draw(s, { cat: multi, pose: 'sit', t: 0, since: 0 });
  assert.equal(s.file, 'a.png');
  photo.draw(s, { cat: multi, pose: 'sit', pick: 1, t: 0, since: 0 });
  assert.equal(s.file, 'b.png');
});

test('preload makes one Image per still file and skips frames', () => {
  const c = {
    id: 'p', baseUrl: 'app://pet/assets/cats/p/', rev: '2',
    photos: { poses: { a: { file: 'a.png', h: 100, facing: 0 }, b: { file: 'b.png', h: 100, facing: 0 }, w: { frames: ['w1.png', 'w2.png'], h: 100, facing: 0 } }, states: { sit: ['a', 'b'], walk: ['w'] } },
  };
  made.length = 0;
  photo.preload(c);
  assert.equal(made.length, 2);
  assert.deepEqual(made.map(i => i.src).sort(), ['app://pet/assets/cats/p/a.png?r=2', 'app://pet/assets/cats/p/b.png?r=2']);
  photo.clearCaches();
});
