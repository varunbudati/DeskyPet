import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipFor, yawFor, faceFor, frameStep, stepFps, planClip, turnToward, patchNoise, patchSeed, PATCH } from '../src/renderer/looks/model.mjs';

const POSES = ['walk', 'stand', 'sit', 'loaf', 'sleep', 'stretch', 'jump', 'fall', 'climb', 'held', 'pet', 'bellyroll', 'bat', 'cuddle', 'sniff'];

test('clipFor: sniff plays stand, every other pose is itself', () => {
  assert.equal(clipFor('sniff'), 'stand');
  for (const p of POSES.filter(p => p !== 'sniff')) assert.equal(clipFor(p), p);
});

test('yawFor: walking is a profile turned a little towards the viewer, mirrored by facing', () => {
  const r = yawFor('walk', 1), l = yawFor('walk', -1);
  assert.ok(Math.abs(r + l) < 1e-9);
  assert.ok(r > 0 && r < Math.PI / 2);
  assert.ok(Math.abs(r - 75 * Math.PI / 180) < 1e-9);
});

test('yawFor: resting is three-quarters towards the facing side', () => {
  for (const p of ['sit', 'loaf', 'sleep', 'stand', 'pet']) {
    const y = yawFor(p, 1);
    assert.ok(y > 0.3 && y < 1.2, p);
    assert.ok(Math.abs(y + yawFor(p, -1)) < 1e-9, p);
  }
});

test('yawFor: climbing faces the wall on opposite sides', () => {
  assert.ok(yawFor('climb', 1) > 1);
  assert.ok(yawFor('climb', -1) < -1);
});

test('yawFor: cuddling faces the partner', () => {
  assert.ok(yawFor('cuddle', 1, -10) < 0);
  assert.ok(yawFor('cuddle', -1, 10) > 0);
  assert.equal(Math.sign(yawFor('cuddle', 1, 0)), 1);
});

test('frameStep: resting poses step at 4 fps, moving ones at the given fps (20 by default)', () => {
  assert.equal(frameStep('sleep', 1.01), frameStep('sleep', 1.2));
  assert.notEqual(frameStep('sleep', 1.01), frameStep('sleep', 1.3));
  assert.notEqual(frameStep('walk', 1.01), frameStep('walk', 1.07));
  assert.equal(frameStep('walk', 1.01), frameStep('walk', 1.04));
});

test('frameStep: the moving rate follows fps; resting poses stay at 4 fps whatever it is; a fade runs at the moving rate', () => {
  const a = 1.01, b = a + 1 / 60;
  assert.notEqual(frameStep('walk', a, false, 60), frameStep('walk', b, false, 60));
  assert.equal(frameStep('walk', a, false, 12), frameStep('walk', b, false, 12));
  assert.notEqual(frameStep('walk', a, false, 12), frameStep('walk', a + 0.1, false, 12));
  for (const fps of [12, 20, 30, 60]) {
    assert.equal(frameStep('sleep', 1.01, false, fps), frameStep('sleep', 1.2, false, fps));
    assert.notEqual(frameStep('sleep', 1.01, false, fps), frameStep('sleep', 1.3, false, fps));
    assert.equal(stepFps('sleep', false, fps), 4);
    assert.equal(stepFps('sleep', true, fps), fps);
    assert.equal(stepFps('walk', false, fps), fps);
  }
  assert.notEqual(frameStep('sit', 1.01, true, 30), frameStep('sit', 1.06, true, 30));
});

test('faceFor: sleeping and cuddling cats shut their eyes, the rest show the brain\'s face', () => {
  assert.equal(faceFor('sleep', 'open'), 'sleep');
  assert.equal(faceFor('cuddle', 'happy'), 'sleep');
  for (const p of ['sit', 'walk', 'loaf', 'held', 'stand']) assert.equal(faceFor(p, 'blink'), 'blink');
  assert.equal(faceFor('sit', 'open'), 'open');
});

test('turnToward: moves at a fixed rate by the short way and stops on the target', () => {
  const D = Math.PI / 180;
  assert.ok(Math.abs(turnToward(0, 90 * D, 0.05, 720) - 36 * D) < 1e-9);
  assert.equal(turnToward(0, 90 * D, 1, 720), 90 * D);
  assert.equal(turnToward(30 * D, 30 * D, 0.1, 720), 30 * D);
  assert.ok(Math.abs(turnToward(0, -90 * D, 0.05, 720) + 36 * D) < 1e-9);
  // across +-180 the short way is used: from 170 to -170 is 20 degrees up, not 340 down
  assert.ok(Math.abs(turnToward(170 * D, -170 * D, 0.01, 720) - 177.2 * D) < 1e-9);
  assert.ok(Math.abs(turnToward(-170 * D, 170 * D, 0.01, 720) - -177.2 * D) < 1e-9);
  assert.ok(Math.abs(turnToward(170 * D, -170 * D, 1, 720) - -170 * D) < 1e-9);
  assert.equal(turnToward(0, 1, 0, 720), 0);
  assert.equal(turnToward(0, 1, -1, 720), 0);
});

test('planClip: a switch fades from the old clip\'s time at the switch, never backwards', () => {
  const s = { clip: 'walk', clipSince: 2, prev: null, fadeStart: -9, fadeEnd: -9 };
  let p = planClip(s, 'walk', 5, 5, 2);
  assert.equal(p.prev, null);
  assert.equal(p.cur.weight, 1);
  // she sits at real time 5.10; the resting sample time is quantised back to 5.0
  p = planClip(s, 'sit', 5.10, 5.10, 5.1);
  assert.equal(p.prev.clip, 'walk');
  assert.ok(Math.abs(p.prev.time - 3.10) < 1e-9, 'walk time at the switch');
  assert.ok(Math.abs(p.prev.weight - 1) < 1e-9 && p.cur.weight < 1e-9);
  let last = p.prev.time;
  for (const [t, ts] of [[5.15, 5.0], [5.2, 5.2], [5.3, 5.25]]) {
    p = planClip(s, 'sit', t, ts, 5.1);
    assert.ok(p.prev.time >= last - 1e-12, 'no backward jump at ' + t);
    assert.ok(p.cur.weight >= 0 && p.cur.weight <= 1 && Math.abs(p.cur.weight + p.prev.weight - 1) < 1e-9);
    last = p.prev.time;
  }
  p = planClip(s, 'sit', 5.4, 5.25, 5.1);   // past the fade: the resting sample time is behind it, the fade still ends
  assert.equal(p.prev, null);
  assert.equal(p.cur.weight, 1);
  assert.equal(s.prev, null);
});

// How much of the cat the calico/tortie patch noise covers, over a grid spanning the model's
// rest-pose box (x -30..20, y 0..30, z -11..11), for the seeds a coat key can give (1..7).
function coverage(kind, seed) {
  const [a, b] = PATCH[kind].edge;
  const sm = x => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  let sum = 0, n = 0;
  for (let x = -30; x < 20; x++) for (let y = 0; y < 30; y++) for (let z = -11; z < 11; z++) { sum += sm(patchNoise(kind, x, y, z, seed)); n++; }
  return sum / n;
}

test('calico patches cover roughly a fifth of the coat, tortie about half', () => {
  const cal = [1, 2, 3, 4, 5, 6, 7].map(s => coverage('calico', s));
  for (const c of cal) assert.ok(c > 0.12 && c < 0.35, 'calico seed coverage ' + c);
  const mean = cal.reduce((a, b) => a + b, 0) / cal.length;
  assert.ok(mean > 0.15 && mean < 0.30, 'calico mean coverage ' + mean);
  const tor = [1, 2, 3, 4].map(s => coverage('tortie', s));
  for (const c of tor) assert.ok(c > 0.35 && c < 0.65, 'tortie coverage ' + c);
  const seed = patchSeed('{"a":1}');
  assert.ok(seed >= 1 && seed <= 7);
});

test('patchSeed: a cat\'s seed comes from her id, so it is the same whatever else about her changes', () => {
  assert.equal(patchSeed('molly'), patchSeed('molly'));
  const ids = ['molly', 'ciggy', 'a', 'b', 'luna'];
  assert.equal(new Set(ids.map(patchSeed)).size, ids.length);
  for (const id of ids) { const v = patchSeed(id); assert.ok(v >= 1 && v <= 7); }
});
