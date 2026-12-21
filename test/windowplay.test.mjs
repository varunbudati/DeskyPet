// Window play: lying in wait beside a window's side edge (clipped by it), the startle when a window she rides is dragged fast,
// and batting a toy off a window top. Peek is not part of 1.9.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { computeWorld } from '../src/renderer/logic/surfaces.mjs';
import { spriteHit } from '../src/renderer/logic/hit.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { create as createWindowPlay } from '../src/renderer/logic/parts/windowplay.mjs';
import * as W from '../src/renderer/logic/windowplay.mjs';
import { bodyBox } from '../src/renderer/logic/laser.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });
const FLOOR = { type: 'floor', id: 1, y: 1080 };
const seeded = seed => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const HW = 40;
const onFloor = x => ({ x, y: 1080, surface: FLOOR, halfWidth: HW });

/* ---- the pure parts ---- */

test('windowplay: spots only beside a side edge that reaches the floor, with open floor on that side', () => {
  const tall = win(1, 800, 300, 1300, 1080), short = win(2, 200, 300, 500, 700);   // the second floats above the floor
  const world = computeWorld([tall, short], [A]);
  assert.deepEqual(W.ambushSpots({ x: 1000, surface: { type: 'ledge', id: 1 }, halfWidth: HW }, world), [], 'not from a window top');
  const spots = W.ambushSpots(onFloor(1000), world);
  assert.deepEqual(spots.map(s => `${s.id}:${s.side}`).sort(), ['1:left', '1:right']);
  for (const a of spots) {
    assert.equal(a.edgeX, a.side === 'left' ? 800 : 1300);
    assert.equal(a.facing, a.side === 'left' ? -1 : 1, 'she faces the open floor');
    assert.ok(Math.abs(a.tx - a.edgeX) < HW / 2 && (a.side === 'left' ? a.tx > a.edgeX : a.tx < a.edgeX), 'tucked just inside the edge');
  }
  const flush = computeWorld([win(3, 48, 300, 700, 1080)], [A]);   // its left edge is the screen edge: no open floor there
  assert.ok(!W.ambushSpots(onFloor(400), flush).some(s => s.side === 'left'));
  assert.deepEqual(W.ambushSpots(onFloor(1000), world, () => true), [], 'a covered screen');
});

test('windowplay: a spot stays valid only while the edge is where it was, uncovered and reaching the floor', () => {
  const tall = win(1, 800, 300, 1300, 1080);
  const spot = W.ambushSpots(onFloor(1000), computeWorld([tall], [A])).find(s => s.side === 'left');
  assert.ok(W.spotValid(spot, 1, computeWorld([tall], [A])));
  assert.ok(W.spotValid(spot, 1, computeWorld([win(1, 802, 300, 1302, 1080)], [A])), 'a 2 px drift is nothing');
  assert.ok(!W.spotValid(spot, 1, computeWorld([win(1, 810, 300, 1310, 1080)], [A])), 'moved');
  assert.ok(!W.spotValid(spot, 1, computeWorld([], [A])), 'closed');
  assert.ok(!W.spotValid(spot, 1, computeWorld([win(2, 600, 250, 1000, 1080), tall], [A])), 'covered by a higher window');
  assert.ok(!W.spotValid(spot, 1, computeWorld([win(2, 600, 700, 1000, 1080), tall], [A])), 'covered lower down: it no longer reaches the floor');
  assert.ok(!W.spotValid(spot, 1, computeWorld([win(1, 800, 300, 1300, 900)], [A])), 'no longer reaches the floor');
  assert.ok(!W.spotValid(spot, 1, computeWorld([tall], [A]), () => true), 'a fullscreen app on her screen');
  assert.ok(!W.spotValid(spot, 9, computeWorld([tall], [A])), 'her floor is gone');
});

test('windowplay: the ride tracker needs two fast samples, one per drag, and ignores resizing', () => {
  const r = W.createRideTracker(), w = win(1, 300, 400, 900, 1080);
  let t = 10;
  const at = (dx = 0, dy = 0, dw = 0) => { t += 0.1; return r.sample([{ ...w, left: w.left + dx, right: w.right + dx + dw, top: w.top + dy }], t); };
  r.sample([w], t);
  assert.deepEqual(at(60), [], 'one fast sample is a snap, not a drag');
  assert.deepEqual(at(120), [1], 'the second one starts the reaction');
  assert.deepEqual(at(180), [], 'once per drag');
  for (let i = 0; i < 6; i++) at(180);   // at rest for 0.6 s
  assert.deepEqual(at(240), []);
  assert.deepEqual(at(300), [1], 'a new drag after a rest');
  // resizing by the top-left edge: the left and top move fast, the right and bottom stay
  const r2 = W.createRideTracker();
  r2.sample([w], 0);
  let u = 0;
  const hits = [];
  for (let i = 1; i <= 10; i++) { u += 0.1; hits.push(...r2.sample([{ ...w, left: w.left + i * 60, top: w.top + i * 20 }], u)); }
  assert.deepEqual(hits, []);
});

/* ---- the brain ---- */

function rig({ windows = [], settings = {}, hide = ['ciggy'], seed = 11, displays = [A], parts = [createWindowPlay], partRandom = null } = {}) {
  const clock = { t: 100 };
  const brain = createBrain({ now: () => clock.t, random: seeded(seed), partRandom: partRandom || seeded(seed + 500), cats: starters, partFactories: parts, modSources: [] });
  brain.setSettings({ activity: 'playful', ...settings, cats: Object.fromEntries(hide.map(id => [id, { shown: false }])) });
  let wins = windows;
  const world = () => brain.setWorld({ windows: wins, displays });
  world();
  const run = (seconds, each) => { for (let t = 0; t < seconds - 1e-9; t += 0.05) { clock.t += 0.05; const f = brain.tick(); each?.(f); } };
  const put = (id, patch) => {
    const c = brain.cats.get(id);
    Object.assign(c, { state: 'sit', pick: 0, dur: 600, t0: clock.t, data: {}, eng: null }, patch);
    return c;
  };
  const seat = (id, w, x) => put(id, { x, y: w.top, surface: { type: 'ledge', id: w.id, offset: x - w.left } });
  const floorCat = (id, x, patch = {}) => put(id, { x, y: 1080, surface: { type: 'floor', id: 1 }, ...patch });
  const rest = seconds => { for (let t = 0; t < seconds - 1e-9; t += 0.1) { clock.t += 0.1; world(); brain.tick(); } };
  const move = (w, dx, dy = 0) => { w.left += dx; w.right += dx; w.top += dy; w.bottom += dy; world(); };
  const set = list => { wins = list; world(); };
  const entry = (f, id = 'molly') => f.cats.find(c => c.id === id);
  const part = () => brain.part('ambush');
  const lie = (id, which, patchCat = {}) => { floorCat(id, which.x ?? 1000, patchCat); return part().ambushAt(id, which, { instant: true }); };
  return { brain, clock, run, rest, put, seat, floorCat, move, set, entry, part, lie, cat: id => brain.cats.get(id), frame: () => brain.tick() };
}
const TALL = () => win(1, 800, 300, 1300, 1080);

/* ---- lying in wait ---- */

test('windowplay: lying in wait is clipped at the window edge, and pounces on a cursor passing close on the open side', () => {
  const w = TALL();
  const r = rig({ windows: [w] });
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  const m = r.cat('molly');
  r.run(0.1);
  let f = r.entry(r.frame());
  assert.deepEqual(f.clip, { x: 800, side: 'right' }, 'the HIDDEN side: the window is to the right of its left edge');
  assert.equal(f.pose, 'loaf');
  assert.equal(m.eng.kind, 'ambush');
  r.brain.setCursor(700, 1050); r.brain.setCursor(690, 1050);
  assert.equal(m.eng.kind, 'ambush', 'she has only just settled');
  r.run(1.5);
  r.brain.setCursor(900, 1050); r.brain.setCursor(910, 1050);
  assert.equal(m.eng.kind, 'ambush', 'cursor over the window side');
  r.brain.setCursor(300, 1050); r.brain.setCursor(310, 1050);
  assert.equal(m.eng.kind, 'ambush', 'cursor far away');
  r.brain.setCursor(700, 500); r.brain.setCursor(690, 500);
  assert.equal(m.eng.kind, 'ambush', 'cursor high above');
  r.brain.setCursor(640, 1040); r.brain.setCursor(630, 1040);
  assert.equal(r.part().lying('molly').pounce, true, 'cursor close on the open side');
  r.run(0.15);
  f = r.entry(r.frame());
  assert.ok(f.clip && f.face === 'wide' && f.lift > 0, 'still clipped, wide-eyed and in the air as she leaps out');
  assert.ok(m.x < 800, 'moving out into the open');
  r.run(1);
  f = r.entry(r.frame());
  assert.equal(f.clip, undefined);
  assert.equal(m.eng, null);
  assert.equal(m.surface.type, 'floor');
  assert.ok(Number.isFinite(m.dur), 'released with a finite state');
});

test('windowplay: hidden half of an ambushing cat does not hit (both facings)', () => {
  for (const side of ['left', 'right']) {
    const w = TALL();
    const r = rig({ windows: [w] });
    assert.ok(r.lie('molly', { id: 1, side }));
    r.run(0.1);
    const f = r.entry(r.frame()), edge = side === 'left' ? 800 : 1300;
    assert.equal(f.facing, side === 'left' ? -1 : 1, 'she faces the open floor');
    assert.deepEqual(f.clip, { x: edge, side: side === 'left' ? 'right' : 'left' });
    for (const flip of [false, true]) {
      const sprite = { left: Math.round(f.x - 60), top: f.y - 80, width: 120, height: 80, flip, hitTest: () => true, clip: f.clip };
      const open = side === 'left' ? edge - 10 : edge + 10, hidden = side === 'left' ? edge + 10 : edge - 10;
      assert.equal(spriteHit(sprite, open, f.y - 20, 0), true, `the open half takes a click (${side}, flip ${flip})`);
      assert.equal(spriteHit(sprite, hidden, f.y - 20, 0), false, `the hidden half takes none: not a pet, a grab or a window resize (${side}, flip ${flip})`);
      assert.equal(spriteHit({ ...sprite, clip: null }, hidden, f.y - 20, 0), true, 'and without the clip it would have');
    }
  }
});

test('windowplay: two cats never take the same edge or end', () => {
  const r = rig({ windows: [TALL()], hide: [] });
  r.floorCat('molly', 1000); r.floorCat('ciggy', 1100);
  assert.deepEqual(r.part().spotsFor('ciggy').map(s => s.side).sort(), ['left', 'right']);
  assert.ok(r.part().ambushAt('molly', { id: 1, side: 'left' }));        // walking there: her edge is claimed already
  assert.deepEqual(r.part().spotsFor('ciggy').map(s => s.side), ['right'], 'the other cat is offered the other edge only');
  assert.equal(r.part().ambushAt('ciggy', { id: 1, side: 'left' }), false);
  assert.ok(r.part().ambushAt('ciggy', { id: 1, side: 'right' }));
  r.run(40);
  const keys = new Set();
  // and by themselves: never two on one edge, over many minutes and seeds
  for (let seed = 1; seed <= 6; seed++) {
    const q = rig({ windows: [TALL()], hide: [], seed });
    let seen = 0;
    q.run(400, () => {
      const on = ['molly', 'ciggy'].map(id => q.part().lying(id)).filter(Boolean).map(s => `${s.id}:${s.side}`);
      if (on.length) seen++;
      assert.equal(new Set(on).size, on.length, `seed ${seed}: two cats on one edge`);
    });
    keys.add(seen);
  }
  assert.ok([...keys].some(n => n > 0), 'they do lie in wait by themselves');
});

test('windowplay: a second cat near the same cursor move does not pounce too (per-pair cooldown)', () => {
  const r = rig({ windows: [win(1, 600, 300, 900, 1080), win(2, 1100, 300, 1400, 1080)], hide: [] });
  assert.ok(r.lie('molly', { id: 1, side: 'right', x: 1000 }));
  assert.ok(r.lie('ciggy', { id: 2, side: 'left', x: 1000 }));
  r.run(1.6);
  r.brain.setCursor(1000, 1050); r.brain.setCursor(1001, 1050);
  const pouncing = ['molly', 'ciggy'].filter(id => r.part().lying(id)?.pounce);
  assert.equal(pouncing.length, 1, `one leap per sweep of the cursor (${pouncing})`);
});

test('windowplay: covering window ends ambush and clears clip the same frame', () => {
  const w = TALL();
  const r = rig({ windows: [w] });
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.run(0.5);
  assert.ok(r.entry(r.frame()).clip);
  r.set([win(2, 600, 250, 1000, 1080), w]);   // raised over the edge
  const f = r.entry(r.frame());
  assert.equal(f.clip, undefined, 'the very next frame is not cut');
  assert.equal(r.cat('molly').eng, null);
  assert.ok(Number.isFinite(r.cat('molly').dur));
});

test('windowplay: minimised and closed window while ambushing', () => {
  for (const after of [[], [win(1, -32000, -32000, -31200, -31000)]]) {   // closed; minimised (Windows parks it off-screen)
    const r = rig({ windows: [TALL()] });
    assert.ok(r.lie('molly', { id: 1, side: 'right' }));
    r.run(0.5);
    r.set(after);
    const f = r.entry(r.frame());
    assert.equal(f.clip, undefined);
    assert.equal(r.cat('molly').eng, null);
    r.run(10);
    assert.ok(Number.isFinite(r.cat('molly').dur) && Number.isFinite(r.cat('molly').x));
  }
});

test('windowplay: a moved window ends it; so do reduce motion, cursor play off and quiet', () => {
  for (const [name, act] of [
    ['moved', (r, w) => r.move(w, 60)],
    ['cursorPlay off', r => r.brain.setSettings({ cursorPlay: false })],
    ['reduce motion', r => r.brain.setReduceMotion(true)],
    ['quiet', r => r.brain.toggleQuiet()],
  ]) {
    const w = TALL(), r = rig({ windows: [w] });
    assert.ok(r.lie('molly', { id: 1, side: 'left' }), name);
    r.run(1.5);
    act(r, w);
    r.run(0.2);
    assert.equal(r.cat('molly').eng?.kind === 'ambush', false, name);
    assert.equal(r.entry(r.frame()).clip, undefined, name);
  }
});

test('windowplay: display unplugged while ambushing recovers', () => {
  const B = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, work: { x: 1968, y: 0, width: 1872, height: 1080 } };
  const r = rig({ windows: [TALL()], displays: [A, B] });
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.run(0.5);
  r.brain.setWorld({ windows: [TALL()], displays: [] });   // no screens at all
  let f = r.brain.tick();
  assert.equal(r.cat('molly').eng, null);
  assert.ok(!f.cats.some(c => c.clip));
  r.brain.setWorld({ windows: [], displays: [B] });        // only the second one comes back
  r.run(8);
  assert.ok(Number.isFinite(r.cat('molly').x) && Number.isFinite(r.cat('molly').dur));
  assert.deepEqual(invariants(r.brain.cats, { calm: false }), []);
});

test('windowplay: pounce needs the cursor on her display and cursorPlay on', () => {
  const left = { id: 1, bounds: { x: 0, y: 0, width: 1000, height: 1080 }, work: { x: 0, y: 0, width: 1000, height: 1080 } };
  const right = { id: 2, bounds: { x: 1000, y: 0, width: 1000, height: 1080 }, work: { x: 1000, y: 0, width: 1000, height: 1080 } };
  const w = win(1, 500, 300, 800, 1080);
  const fresh = (settings = {}) => { const r = rig({ windows: [w], displays: [left, right], settings }); assert.ok(r.lie('molly', { id: 1, side: 'right', x: 700 })); r.run(1.6); return r; };
  let r = fresh();
  r.brain.setCursor(1060, 1050); r.brain.setCursor(1061, 1050);   // 270 px out, but on the other screen
  assert.equal(r.part().lying('molly').pounce, false, 'the cursor is on the neighbouring display');
  r.brain.setCursor(1000, 1050); r.brain.setCursor(1001, 1050);
  assert.equal(r.part().lying('molly').pounce, false, 'and still, on the neighbouring display');
  r.brain.setCursor(900, 1050); r.brain.setCursor(901, 1050);
  assert.equal(r.part().lying('molly').pounce, true, 'on her own display it works');
  r = fresh();
  r.brain.setSettings({ cursorPlay: false });
  r.brain.setCursor(900, 1050); r.brain.setCursor(901, 1050);
  r.run(0.1);
  assert.equal(r.cat('molly').eng, null, 'with cursor play off she is not lying in wait for nothing, and does not leap');
  assert.equal(r.part().lying('molly'), null);
  assert.ok(r.cat('molly').x > 700, 'she stayed where she was');
  // and she does not choose it by herself: no ambush ever starts with cursor play off, or with reduce motion on
  for (const off of [{ cursorPlay: false }, { reduce: true }]) {
    const q = rig({ windows: [TALL()], settings: off.reduce ? {} : off });
    if (off.reduce) q.brain.setReduceMotion(true);
    let n = 0;
    q.run(500, () => { if (q.part().lying('molly')) n++; });
    assert.equal(n, 0, JSON.stringify(off));
  }
});

test('windowplay: she settles by herself: walks to an edge, lies down, and is released finite', () => {
  let ambushed = null;
  for (let seed = 1; seed <= 12 && !ambushed; seed++) {
    const r = rig({ windows: [TALL()], seed });
    r.floorCat('molly', 1000, { dur: 0.1 });
    r.run(400, f => { const e = r.entry(f); if (e.clip && !ambushed) ambushed = { seed, clip: e.clip, x: e.x, facing: e.facing }; });
    if (ambushed) assert.ok(r.cat('molly').eng?.kind !== 'ambush' || r.cat('molly').eng.t0 > 0);
  }
  assert.ok(ambushed, 'sooner or later');
  assert.ok(ambushed.clip.x === 800 || ambushed.clip.x === 1300);
  assert.equal(ambushed.facing, ambushed.clip.x === 800 ? -1 : 1);
});

/* ---- riding a dragged window ---- */

test('windowplay: a fast window move startles the cat on it once per drag, then she settles', () => {
  const w = win(1, 300, 400, 900, 1080);
  const r = rig({ windows: [w] });
  const m = r.seat('molly', w, 600);
  r.run(0.5);
  for (let i = 0; i < 10; i++) { r.move(w, 4); r.run(0.1); }          // slow drift: no reaction
  assert.equal(m.state, 'sit');
  const seen = [];
  for (let i = 0; i < 10; i++) { r.move(w, 60); r.run(0.1, f => seen.push(r.entry(f))); }
  const startled = seen.filter(c => c.lift > 0 || c.tilt);
  assert.ok(startled.length > 3, 'she reacts');
  assert.ok(startled.every(c => c.face === 'wide' && c.pose === 'stand'));
  assert.ok(startled.some(c => c.lift > 5), 'a little hop');
  assert.ok(startled.some(c => Math.abs(c.tilt) > 1), 'and a shake');
  assert.ok(startled.every(c => !c.clip), 'a clipped cat is never tilted (clip and tilt share one transform)');
  assert.equal(m.surface.id, 1, 'still riding the window');
  assert.equal(Math.round(m.x - w.left), 300, 'at the same place on it');
  const starts = seen.filter((c, i) => (c.lift > 0 || c.tilt) && !(i && (seen[i - 1].lift > 0 || seen[i - 1].tilt))).length;
  assert.equal(starts, 1, 'once in the drag, though the drag goes on after she settles');
  r.run(0.6);
  assert.equal(m.eng, null);
  assert.ok(['sit', 'stand'].includes(m.state));
  r.rest(1);
  for (let i = 0; i < 3; i++) { r.move(w, -60); r.run(0.1); }
  assert.equal(m.eng?.kind, 'startle', 'a new fast drag after a rest startles her again');
});

test('windowplay: a cat on another window, or on the floor, is not startled', () => {
  const a = win(1, 300, 400, 800, 1080), b = win(2, 1400, 500, 1800, 1080);
  const r = rig({ windows: [a, b], hide: [] });
  r.seat('molly', b, 1600);
  r.floorCat('ciggy', 200);
  r.run(0.5);
  for (let i = 0; i < 5; i++) { r.move(a, 100); r.run(0.1); }
  assert.equal(r.cat('molly').eng, null);
  assert.equal(r.cat('ciggy').eng, null);
});

test('windowplay: startle never during quiet/focus, on a steered, playing, bed or idlesleep cat', () => {
  const drag = r => { const w = r.w; for (let i = 0; i < 5; i++) { r.move(w, 80); r.run(0.1); } };
  const base = (extra = {}) => { const w = win(1, 300, 400, 900, 1080); const r = rig({ windows: [w], ...extra }); r.w = w; r.seat('molly', w, 600); r.run(0.3); return r; };
  let r = base(); r.brain.toggleQuiet(); r.seat('molly', r.w, 600);
  drag(r);
  assert.ok(r.cat('molly').eng?.kind !== 'startle', 'quiet or focus');
  r = base(); r.brain.steer('molly'); drag(r);
  assert.ok(r.cat('molly').eng?.kind !== 'startle', 'steered');
  assert.ok(!r.entry(r.frame()).lift, 'no hop for a steered cat');
  for (const kind of ['play', 'bed', 'idlesleep', 'greet', 'birdwatch']) {
    r = base();
    r.cat('molly').eng = { kind, t0: r.clock.t, partner: null, max: Infinity };
    drag(r);
    assert.notEqual(r.cat('molly').eng?.kind, 'startle', kind);
  }
  r = base(); r.brain.setSettings({ paused: true }); drag(r);
  assert.notEqual(r.cat('molly').eng?.kind, 'startle', 'paused');
  r = base(); r.brain.input({ type: 'grab', id: 'molly' }); drag(r);
  assert.notEqual(r.cat('molly').eng?.kind, 'startle', 'held');
  const w = win(1, 300, 400, 900, 1080);
  const cov = rig({ windows: [w], displays: [{ ...A, covered: true }] }); cov.seat('molly', w, 600); cov.w = w;
  drag(cov);
  assert.notEqual(cov.cat('molly').eng?.kind, 'startle', 'a screen given over to a full-screen app');
});

test('windowplay: resizing by the top-left edge does not startle', () => {
  const w = win(1, 300, 400, 900, 1080);
  const r = rig({ windows: [w] });
  r.seat('molly', w, 600);
  r.run(0.3);
  for (let i = 0; i < 8; i++) { w.left += 60; w.top += 20; r.set([w]); r.run(0.1); }   // right and bottom stay: the size changes
  assert.equal(r.cat('molly').eng, null);
});

/* ---- the toy on a window ---- */

test('windowplay: a toy tossed to a cat on a window top lies on it, and she bats it off the edge', () => {
  const w = win(1, 300, 400, 1100, 1080);
  const r = rig({ windows: [w] });
  r.seat('molly', w, 700);
  r.brain.tossToy();
  let f = r.frame();
  assert.equal(f.toy.y, 400 - 7, 'on the window top');
  assert.ok(f.toy.x > 300 && f.toy.x < 1100);
  let batted = false, offLedge = false;
  r.run(8, g => {
    if (g.cats.some(c => c.state === 'bat')) batted = true;
    if (batted && g.toy && g.toy.y > 400 + 20) offLedge = true;
  });
  assert.ok(batted, 'she bats it');
  assert.ok(offLedge, 'it falls off the window');
  r.run(6);
  assert.ok(r.frame().toy.y > 1000, 'and ends on the floor');
});

test('windowplay: toy on a window falls when the window moves or closes', () => {
  for (const [name, change] of [
    ['moves', (r, w) => r.move(w, 40)],
    ['closes', r => r.set([])],
    ['is covered', (r, w) => r.set([win(2, 250, 300, 1200, 600), w])],
  ]) {
    const w = win(1, 300, 400, 1100, 1080);
    const r = rig({ windows: [w] });
    r.seat('molly', w, 700);
    r.brain.tossToy();
    const f = r.frame();
    assert.ok(r.part().toyOnWindow, `${name}: it lies on the window`);
    assert.equal(f.toy.y, 393);
    r.put('molly', { x: 200, y: 1080, surface: { type: 'floor', id: 1 }, state: 'sit', dur: 600 });   // nobody to bat it
    change(r, w);
    let g = r.frame();
    assert.equal(r.part().toyOnWindow, null, `${name}: the toy is no longer on the window`);
    r.run(2);
    g = r.frame();
    assert.ok(g.toy && g.toy.y > 1000, `${name}: it fell to the floor (y ${g.toy?.y})`);
  }
});

test('windowplay: a toy not on a cat\'s window top is left alone, and a cat on the floor gets the old behaviour', () => {
  const a = win(1, 300, 400, 1100, 1080), b = win(2, 1300, 500, 1800, 1080);
  const r = rig({ windows: [a, b] });
  r.seat('molly', a, 700);
  r.brain.tossToy();
  r.run(0.1);
  assert.ok(r.part().toyOnWindow);
  r.put('molly', { x: 1500, y: 500, surface: { type: 'ledge', id: 2, offset: 200 } });   // she is on window b instead
  let batted = false;
  r.run(8, g => { if (g.cats.some(c => c.state === 'bat')) batted = true; });
  assert.equal(batted, false);
  assert.equal(r.frame().toy.y, 400 - 7, 'still on the window top');
  const r2 = rig({ windows: [a] });
  r2.floorCat('molly', 1500);
  r2.brain.tossToy();
  assert.ok(r2.frame().toy.y > 900, 'on the floor beside her, as before');
  assert.equal(r2.part().toyOnWindow, null);
});

test('windowplay: grabbing the toy takes it off the window', () => {
  const w = win(1, 300, 400, 1100, 1080);
  const r = rig({ windows: [w] });
  r.seat('molly', w, 700);
  r.brain.tossToy();
  r.run(0.1);
  assert.ok(r.part().toyOnWindow);
  r.brain.input({ type: 'grab', id: ':toy' });
  r.brain.setCursor(500, 900);
  assert.equal(r.frame().toy.y, 900);
  assert.equal(r.part().toyOnWindow, null);
});

test('windowplay: a quiet start or away takes the toy off the window as it does the floor one', () => {
  for (const act of [r => r.brain.toggleQuiet(), r => r.brain.setAway(true)]) {
    const w = win(1, 300, 400, 1100, 1080);
    const r = rig({ windows: [w] });
    r.seat('molly', w, 700);
    r.brain.tossToy();
    r.run(0.1);
    assert.ok(r.part().toyOnWindow);
    act(r);
    r.run(0.2);
    assert.equal(r.part().toyOnWindow, null);
    assert.equal(r.frame().toy ?? null, null);
  }
});

/* ---- invariants ---- */

test('windowplay: fuzz: windows, cursor, steering, quiet, away and screens at random keep the invariants and never a clip with a tilt', () => {
  const B = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, work: { x: 1968, y: 0, width: 1872, height: 1080 } };
  for (let seed = 1; seed <= 24; seed++) {
    const rnd = seeded(seed * 7 + 1);
    const wins = [win(1, 800, 300, 1300, 1080), win(2, 1500, 500, 1800, 1080), win(3, 200, 400, 600, 900)];
    const r = rig({ windows: wins, hide: [], seed });
    let displays = [A];
    const set = () => r.brain.setWorld({ windows: wins.slice(), displays });
    let steps = 0;
    r.run(0, null);
    for (let s = 0; s < 1800; s++) {
      r.clock.t += 0.05;
      const roll = rnd();
      if (roll < 0.03 && wins.length) { const w = wins[Math.floor(rnd() * wins.length)], dx = (rnd() - 0.5) * 160; w.left += dx; w.right += dx; set(); }
      else if (roll < 0.04) { wins.reverse(); set(); }
      else if (roll < 0.045 && wins.length) { const dropped = wins.splice(Math.floor(rnd() * wins.length), 1); set(); if (rnd() < 0.7) { wins.push(...dropped); set(); } }
      else if (roll < 0.06) r.brain.setCursor(500 + rnd() * 1200, 900 + rnd() * 180);
      else if (roll < 0.063) r.brain.tossToy();
      else if (roll < 0.065) r.brain.steer(rnd() < 0.5 ? 'molly' : null);
      else if (roll < 0.067) r.brain.toggleQuiet();
      else if (roll < 0.069) r.brain.setAway(rnd() < 0.5);
      else if (roll < 0.071) { displays = displays.length === 2 ? [A] : rnd() < 0.2 ? [] : [A, B]; set(); }
      else if (roll < 0.073) r.brain.setSettings({ paused: rnd() < 0.5 });
      const f = r.brain.tick();
      steps++;
      for (const c of f.cats) {
        assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), `seed ${seed}: NaN position`);
        const eng = r.cat(c.id)?.eng;
        if (c.clip) assert.equal(eng?.kind, 'ambush', `seed ${seed}: a clip with no ambush`);
        assert.ok(!(c.clip && c.tilt), `seed ${seed}: clip and tilt on one cat`);
      }
      assert.deepEqual(invariants(r.brain.cats, { calm: !!r.brain.activities.quiet, steered: r.brain.steering }), [], `seed ${seed}`);
    }
    assert.ok(steps > 0);
  }
});

test('windowplay: lying in wait rests at 250 ms until the window moves or the cursor comes near (L105)', () => {
  const w = TALL(), r = rig({ windows: [w] });
  r.floorCat('molly', 1000); r.run(2);
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.brain.setCursor(100, 1050); r.rest(3);                        // far away, the window still
  assert.equal(r.frame().rate, 250, 'a quiet ambush rests');
  r.move(w, 1);                                                    // under 3 px: still valid, but it moved
  assert.equal(r.frame().rate, 50, 'a moving window is followed at 50 ms');
  r.rest(2);
  assert.equal(r.frame().rate, 250, 'and rests again 1.5 s after it stops');
  r.brain.setCursor(600, 1050);                                    // 200 px out on her open side, within W.WATCH
  assert.equal(r.frame().rate, 50, 'the cursor near her wakes the tick');
  r.brain.setCursor(100, 1050); r.run(2);
  assert.equal(r.frame().rate, 250);
});

test('windowplay: the brain drops back to the resting rate within 2 s after the ambush ends', () => {
  const r = rig({ windows: [TALL()] });
  r.floorCat('molly', 1000);
  r.run(2);
  assert.equal(r.frame().rate, 250, 'resting rate before');
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.brain.input({ type: 'pet', id: 'molly' }); r.run(0.1);
  r.cat('molly').state = 'sit'; r.cat('molly').dur = 600; r.cat('molly').t0 = r.clock.t; r.cat('molly').data = {};
  r.run(2);
  assert.equal(r.part().lying('molly'), null);
  assert.equal(r.frame().rate, 250, 'back to the resting rate');
});

test('windowplay: the rate stays at 50 ms through the pounce itself', () => {
  const r = rig({ windows: [TALL()] });
  r.floorCat('molly', 1000); r.run(1);
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.brain.setCursor(100, 1050); r.rest(3);
  r.brain.setCursor(640, 1050);                                    // close, out on her open side: she pounces
  r.run(0.05);
  assert.ok(r.part().lying('molly')?.pounce, 'she is mid-pounce');
  assert.equal(r.frame().rate, 50);
});

test('windowplay: W.cursorNear says whether the pointer is close enough to start a pounce soon', () => {
  assert.equal(W.cursorNear({ x: 600, y: 1050 }, { x: 800, y: 1080 }, 40), true);
  assert.equal(W.cursorNear({ x: 100, y: 1050 }, { x: 800, y: 1080 }, 40), false, '700 px away');
  assert.equal(W.cursorNear({ x: 600, y: 300 }, { x: 800, y: 1080 }, 40), false, 'far above her');
  assert.equal(W.WATCH, 600);
});

test('windowplay: every exit in the middle of a pounce clears the clip at once and leaves her standing somewhere with a finite state', () => {
  const B = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, work: { x: 1968, y: 0, width: 1872, height: 1080 } };
  const exits = {
    'window closed': r => r.set([]),
    'window moved': r => r.move(r.w, 60),
    steer: r => r.brain.steer('molly'),
    grab: r => r.brain.input({ type: 'grab', id: 'molly' }),
    pet: r => r.brain.input({ type: 'pet', id: 'molly' }),
    away: r => r.brain.setAway(true),
    pause: r => r.brain.setSettings({ paused: true }),
    'display unplugged': r => r.brain.setWorld({ windows: [r.w], displays: [] }),
    'display blocked': r => r.brain.setWorld({ windows: [r.w], displays: [{ ...A, covered: true }, B] }),
  };
  for (const [name, exit] of Object.entries(exits)) {
    const r = rig({ windows: [TALL()], displays: [A, B] });
    r.w = r.brain.world.wins.get(1);
    assert.ok(r.lie('molly', { id: 1, side: 'left' }), name);
    r.run(1.6);
    r.brain.setCursor(640, 1040); r.brain.setCursor(630, 1040);
    assert.equal(r.part().lying('molly')?.pounce, true, `${name}: mid-leap`);
    r.run(0.15);
    assert.ok(r.entry(r.frame()).clip, `${name}: still clipped before the exit`);
    exit(r);
    const f = r.brain.tick();
    const e = r.entry(f);
    assert.ok(!e || e.clip === undefined, `${name}: no clip in the same frame`);
    const c = r.cat('molly');
    assert.equal(c.eng, null, `${name}: engagement cleared`);
    assert.equal(r.part().lying('molly'), null, `${name}: part state cleared`);
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), `${name}: finite position`);
    if (!['grab', 'steer', 'pet', 'away'].includes(name)) assert.ok(Number.isFinite(c.dur), `${name}: finite state`);
    // a moment later she is on a surface or on her way down, never stuck mid-air
    r.brain.setSettings({ paused: false }); r.brain.setAway(false);
    if (name === 'grab') r.brain.input({ type: 'release' });
    if (name === 'steer') r.brain.steer(null);
    r.brain.setWorld({ windows: name === 'window closed' ? [] : [TALL()], displays: [A, B] });
    r.run(12);
    assert.notEqual(c.surface.type, 'air', `${name}: back on a surface`);
    assert.ok(Number.isFinite(c.x) && c.x > -200 && c.x < 4200 && Number.isFinite(c.dur), `${name}: on screen, finite`);
    assert.deepEqual(invariants(r.brain.cats, { calm: false }), [], name);
  }
});

test('windowplay: an ambush pounce lands short of the pointer by her half-width + 16 px, so the next click cannot hit her', () => {
  for (const px of [560, 640, 700]) {
    const r = rig({ windows: [TALL()] });
    assert.ok(r.lie('molly', { id: 1, side: 'left' }));
    const m = r.cat('molly');
    r.run(1.6);
    const gap0 = m.x - px;
    r.brain.setCursor(px + 10, 1050); r.brain.setCursor(px, 1050);
    assert.equal(r.part().lying('molly').pounce, true, `pointer at ${px}`);
    r.run(1.5);
    assert.equal(m.eng, null);
    const half = bodyBox(r.brain.settings.look, m.def, r.brain.settings.size, 1).half;
    assert.ok(Math.abs(px - m.x) >= Math.min(half + 16, gap0) - 1, `pointer ${px}, she stands at ${m.x.toFixed(0)} (needs >= ${half + 16})`);
  }
});

test('windowplay: reduce motion: a dragged window does not startle the cat on it (no hop, no shake)', () => {
  const w = win(1, 300, 400, 900, 1080);
  const r = rig({ windows: [w] });
  r.brain.setReduceMotion(true);
  const m = r.seat('molly', w, 600);
  r.run(0.5);
  const seen = [];
  for (let i = 0; i < 10; i++) { r.move(w, 60); r.run(0.1, f => seen.push(r.entry(f))); }
  assert.ok(seen.every(c => !c.lift && !c.tilt), 'no hop or shake');
  assert.notEqual(m.eng?.kind, 'startle');
});

/* ---- Task 3 (2.0.0): the Window play switch, the narrower toy seam, M4, M5 ---- */

test('windowplay: the switch (a): with Window play off nobody lies in wait, even when the chance is certain', () => {
  const always = () => () => 0;   // every draw is 0: the ambush chance is 1, the first spot is taken
  const on = rig({ windows: [TALL()], partRandom: always });
  on.floorCat('molly', 1000, { dur: 0.1 });
  let lay = false;
  on.run(60, f => { if (on.entry(f).clip) lay = true; });
  assert.ok(lay, 'control: with the switch on, a cat does lie in wait with these draws');
  const r = rig({ windows: [TALL()], partRandom: always, settings: { windowPlay: false } });
  r.floorCat('molly', 1000, { dur: 0.1 });
  let clip = false, ever = false;
  r.run(60, f => { if (r.entry(f).clip) clip = true; if (r.part().lying('molly')) ever = true; });
  assert.equal(clip, false);
  assert.equal(ever, false);
});

test('windowplay: the switch (b): a cat lying in wait is released within one tick when it is turned off', () => {
  const r = rig({ windows: [TALL()] });
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.run(1);
  assert.ok(r.part().lying('molly'));
  r.brain.setSettings({ windowPlay: false });
  r.run(0.1);
  assert.equal(r.part().lying('molly'), null);
  assert.equal(r.cat('molly').eng, null);
  assert.equal(r.entry(r.frame()).clip, undefined);
});

test('windowplay: the switch (c): off, a window dragged fast startles nobody', () => {
  const w = win(1, 300, 400, 900, 1080);
  const r = rig({ windows: [w], settings: { windowPlay: false } });
  const m = r.seat('molly', w, 600);
  r.run(0.5);
  const seen = [];
  for (let i = 0; i < 10; i++) { r.move(w, 60); r.run(0.1, f => seen.push(r.entry(f))); }
  assert.ok(seen.every(c => !c.lift && !c.tilt));
  assert.notEqual(m.eng?.kind, 'startle');
});

test('windowplay: the switch (d): off, a toy tossed to a cat on a window top does not land on it', () => {
  const w = win(1, 300, 400, 1100, 1080);
  const r = rig({ windows: [w], settings: { windowPlay: false } });
  r.seat('molly', w, 700);
  r.brain.tossToy();
  r.run(0.1);
  assert.equal(r.part().toyOnWindow, null);
  r.run(3);
  const f = r.frame();
  assert.ok(f.toy && f.toy.y > 1000, `the core toy fell (y ${f.toy?.y})`);
});

test('windowplay: the switch (e): a toy lying on a window top is handed back to fall when it is turned off', () => {
  const w = win(1, 300, 400, 1100, 1080);
  const r = rig({ windows: [w] });
  r.seat('molly', w, 700);
  r.brain.tossToy();
  r.run(0.1);
  assert.ok(r.part().toyOnWindow);
  r.put('molly', { x: 200, y: 1080, surface: { type: 'floor', id: 1 }, state: 'sit', dur: 600 });   // nobody to bat it
  r.brain.setSettings({ windowPlay: false });
  r.run(0.2);
  assert.equal(r.part().toyOnWindow, null);
  r.run(2);
  assert.ok(r.frame().toy.y > 1000, 'it fell to the floor');
});

test('windowplay: the switch (f): turned on again, the toy works as before', () => {
  const w = win(1, 300, 400, 1100, 1080);
  const r = rig({ windows: [w], settings: { windowPlay: false } });
  r.brain.setSettings({ windowPlay: true });
  r.seat('molly', w, 700);
  r.brain.tossToy();
  r.run(0.1);
  assert.ok(r.part().toyOnWindow);
});

test('windowplay: (g) the part cannot reach the live toy: api.toy is put, take and tossed only', () => {
  let seen = null;
  const spy = api => { seen = api; return { kinds: [] }; };
  rig({ parts: [createWindowPlay, spy] });
  assert.deepEqual(Object.keys(seen.toy), ['put', 'take', 'tossed']);
  const t0 = seen.toy.tossed();
  assert.equal(t0, null, 'no toss yet');
});

test('windowplay: (g) tossed() reports a toss once, only while the toy is at rest; take() removes it; put() ignores junk', () => {
  let seen = null;
  const spy = api => { seen = api; return { kinds: [] }; };
  const r = rig({ parts: [spy] });
  r.floorCat('molly', 1000);
  r.brain.tossToy();
  const a = seen.toy.tossed();
  assert.ok(a && Number.isFinite(a.x) && Number.isFinite(a.floor));
  assert.equal(seen.toy.tossed(), null, 'once');
  r.brain.tossToy();
  seen.toy.take();
  assert.equal(r.frame().toy, null);
  assert.equal(seen.toy.tossed(), null, 'a taken toy is not reported');
  seen.toy.put({ x: 500, y: 900, vx: 0, vy: 0, floor: 1, nextPlay: 0 });
  assert.equal(r.frame().toy.x, 500);
  seen.toy.take();
  seen.toy.put({ x: NaN, y: 900, vx: 0, vy: 0, floor: 1, nextPlay: 0 });
  assert.equal(r.frame().toy, null, 'a non-finite toy is ignored');
  r.brain.tossToy();
  r.run(0.05);
  const live = r.frame().toy;
  assert.ok(live);
  r.run(0.2);
  assert.ok(r.frame().toy, 'still falling');
  assert.equal(seen.toy.tossed(), null, 'a toy that has moved is not reported');
});

test('windowplay: (h) M4: a lie entry whose cat lost her ambush by another path is pruned, so the edge is free for another cat', () => {
  const r = rig({ windows: [TALL()], hide: [] });
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.floorCat('ciggy', 1000, { dur: 600 });
  const edges = id => r.part().spotsFor(id).filter(s => s.id === 1 && s.side === 'left').length;
  assert.equal(edges('ciggy'), 0, 'the edge is taken');
  r.cat('molly').eng = null;   // a path that skips onBreak
  r.put('molly', { x: 200, y: 1080, surface: { type: 'floor', id: 1 }, state: 'sit', dur: 600 });
  r.floorCat('ciggy', 1000, { dur: 600 });
  r.run(0.1);
  assert.equal(r.part().lying('molly'), null);
  assert.equal(edges('ciggy'), 1, 'the edge is free again');
});

test('windowplay: (i) M5: the pounce keeps the ordinary spacing from a cat standing in her way', () => {
  let seen = null;
  const spy = api => { seen = api; return { kinds: [] }; };
  const r = rig({ windows: [TALL()], hide: [], parts: [createWindowPlay, spy] });
  assert.ok(r.lie('molly', { id: 1, side: 'left' }));
  r.floorCat('ciggy', 620, { dur: 600 });
  r.run(1.6);
  r.floorCat('ciggy', 620, { dur: 600 });
  const m = r.cat('molly'), c = r.cat('ciggy');
  r.brain.setCursor(570, 1050); r.brain.setCursor(560, 1050);
  const half = bodyBox(r.brain.settings.look, m.def, r.brain.settings.size, 1).half;
  let closest = Infinity, landed = null;
  for (let i = 0; i < 40 && landed === null; i++) {   // step to the moment she lands (the engagement ends), watching how near the pointer she gets
    r.run(0.05);
    closest = Math.min(closest, Math.abs(m.x - 560));
    if (m.eng === null) landed = m.x;
  }
  r.run(1.5);
  assert.ok(closest >= half + 16 - 1, `she came within ${closest.toFixed(0)} px of the pointer (needs >= ${half + 16})`);
  assert.ok(landed !== null, 'she pounced and landed');
  const hw = Math.max(seen.halfWidth(m), seen.halfWidth(c));
  assert.ok(Math.abs(landed - c.x) >= 1.6 * hw - 1, `landed ${landed.toFixed(0)}, ciggy ${c.x.toFixed(0)}, half ${hw.toFixed(0)}`);
});
