import test from 'node:test';
import assert from 'node:assert/strict';
import { santaDay, pickRider, planFlight, sleighAt, riderAt, gallopFrame, createDayPlan } from '../src/renderer/logic/santa.mjs';
import { seasonalItem } from '../src/renderer/logic/accessories.mjs';

const B = { x: 0, y: 0, width: 1920, height: 1080 }, F = { id: 1, x0: 0, x1: 1920, y: 1040 }, HW = 54;
const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);
test('santaDay: exactly the Santa-hat days, Dec 20 to 26 both ends, every day of 2026 agreeing with seasonalItem', () => {
  for (const [m, d, want] of [[11, 19, false], [11, 20, true], [11, 26, true], [11, 27, false], [11, 31, false], [10, 24, false], [0, 22, false]]) assert.equal(santaDay(new Date(2026, m, d, 12)), want, `${m + 1}/${d}`);
  for (let i = 0; i < 365; i++) { const dt = new Date(2026, 0, 1 + i, 12); assert.equal(santaDay(dt), seasonalItem(dt)?.item === 'santa'); }
});
test('pickRider: a cat wearing the Santa hat first, else any; uniform among equals; none for none', () => {
  const a = { id: 'a', hatted: false }, b = { id: 'b', hatted: true }, c = { id: 'c', hatted: true };
  assert.equal(pickRider([a, b], () => 0).id, 'b'); assert.equal(pickRider([a, b], () => 0.99).id, 'b');
  assert.equal(pickRider([b, c], () => 0).id, 'b'); assert.equal(pickRider([b, c], () => 0.99).id, 'c');
  assert.equal(pickRider([a], () => 0.5).id, 'a'); assert.equal(pickRider([], () => 0.5), null);
});
test('planFlight: left cat -> flies right; pickup over her, drop 3 half-widths from the far edge, off screen both ends', () => {
  const p = planFlight({ bounds: B, floor: F, catX: 400, hw: HW, t0: 100 });
  assert.equal(p.dir, 1); assert.equal(p.hover, 92);                           // round(1.7 * 54)
  assert.deepEqual(p.pickup, { x: 400, y: 948 }); assert.equal(p.dropX, 1758); // 1920 - 3 * 54
  assert.equal(p.cruiseY, 151);                                                // round(0.14 * 1080)
  assert.deepEqual(p.start, { x: -500, y: 151 }); assert.deepEqual(p.end, { x: 2420, y: 151 });
  const t = p.times;
  assert.equal(t.in[0], 100); close(t.in[1] - t.in[0], Math.hypot(900, 797) / 320);
  assert.equal(t.board[0], t.in[1]); close(t.board[1] - t.board[0], 1.6);
  assert.equal(t.ride[0], t.board[1]); close(t.ride[1] - t.ride[0], 1358 / 200);
  assert.equal(t.drop[0], t.ride[1]); close(t.drop[1] - t.drop[0], 1.6);
  assert.equal(t.out[0], t.drop[1]); close(t.out[1] - t.out[0], Math.hypot(662, 797) / 320);
  assert.deepEqual(p.hopIn, [t.board[0] + 0.4, t.board[0] + 0.9]); assert.deepEqual(p.hopOut, [t.drop[0] + 0.4, t.drop[0] + 0.9]);
  assert.equal(p.until, t.out[1]);
  const total = p.until - 100; assert.ok(total > 15 && total < 22, String(total));
});
test('planFlight: a right-hand cat is the exact mirror; a cat with under 400 DIP of ride, or no floor, is refused', () => {
  const l = planFlight({ bounds: B, floor: F, catX: 400, hw: HW, t0: 0 }), r = planFlight({ bounds: B, floor: F, catX: 1520, hw: HW, t0: 0 });
  assert.equal(r.dir, -1); assert.equal(r.dropX, 162); assert.deepEqual(r.start, { x: 2420, y: 151 }); assert.deepEqual(r.end, { x: -500, y: 151 });
  for (const t of [0, 2, 3.5, 5, 8, 12, 17]) { close(sleighAt(r, t).x, 1920 - sleighAt(l, t).x, 1e-6); close(sleighAt(r, t).y, sleighAt(l, t).y, 1e-6); }
  assert.equal(planFlight({ bounds: B, floor: { ...F, x0: 700, x1: 1100 }, catX: 800, hw: HW, t0: 0 }), null);
  assert.equal(planFlight({ bounds: B, floor: null, catX: 800, hw: HW, t0: 0 }), null);
});
test('sleighAt: starts off screen, hovers over her at the pickup, crests at the cruise height mid-ride, hovers at the drop, ends off screen', () => {
  const p = planFlight({ bounds: B, floor: F, catX: 400, hw: HW, t0: 100 }), t = p.times;
  assert.deepEqual([sleighAt(p, 100).x, sleighAt(p, 100).y, sleighAt(p, 100).phase], [-500, 151, 'in']);
  assert.deepEqual([sleighAt(p, t.board[0]).x, sleighAt(p, t.board[0]).y, sleighAt(p, t.board[0]).phase], [400, 948, 'board']);
  assert.ok(Math.abs(sleighAt(p, t.board[0] + 0.4).y - 948) <= 3);                              // the hover bob is at most 3 DIP
  const mid = (t.ride[0] + t.ride[1]) / 2; close(sleighAt(p, mid).y, 151); close(sleighAt(p, mid).x, 1079); assert.equal(sleighAt(p, mid).phase, 'ride');
  assert.deepEqual([sleighAt(p, t.drop[0]).x, sleighAt(p, t.drop[0]).y, sleighAt(p, t.drop[0]).phase], [1758, 948, 'drop']);
  const e = sleighAt(p, p.until + 1); assert.deepEqual([e.x, e.y, e.done], [2420, 151, true]); assert.equal(sleighAt(p, p.until - 0.01).done, false);
  let last = -Infinity; for (let s = 100; s <= p.until; s += 0.1) { const x = sleighAt(p, s).x; assert.ok(x >= last - 1e-9, `x never goes back at ${s}`); last = x; }
});
test('riderAt: waits on the floor, hops in (lift rises to the deck with a bump above it), rides with lift = floor - sleigh y, hops out, stands', () => {
  const p = planFlight({ bounds: B, floor: F, catX: 400, hw: HW, t0: 0 }), t = p.times;
  assert.deepEqual(riderAt(p, t.board[0] + 0.1), { phase: 'wait', x: 400, lift: 0 });
  const mid = riderAt(p, (p.hopIn[0] + p.hopIn[1]) / 2); assert.equal(mid.phase, 'hopin'); assert.ok(mid.lift > 46 && mid.lift < 92 + 19 + 3, String(mid.lift));
  close(riderAt(p, p.hopIn[1]).lift, 1040 - sleighAt(p, p.hopIn[1]).y, 1e-6); assert.equal(riderAt(p, p.hopIn[1] + 0.01).phase, 'riding');
  const top = riderAt(p, (t.ride[0] + t.ride[1]) / 2); close(top.lift, 1040 - 151); close(top.x, 1079);
  assert.equal(riderAt(p, p.hopOut[0] + 0.25).phase, 'hopout');
  assert.deepEqual(riderAt(p, p.hopOut[1] + 0.01), { phase: 'down', x: 1758, lift: 0 });
  for (let s = 0; s <= p.until; s += 0.05) { const r = riderAt(p, s); assert.ok(r.lift >= -1e-9 && r.x >= 400 - 1e-9 && r.x <= 1758 + 1e-9, `${s}: ${JSON.stringify(r)}`); }
});
test('gallopFrame: two frames, six changes a second', () => { assert.deepEqual([0, 0.17, 0.34, 0.51].map(gallopFrame), [0, 1, 0, 1]); });
test('createDayPlan: one or two flights a day of allowed time; not-ready time does not count; a retry waits 60 s; a new day starts over', () => {
  const lo = createDayPlan(() => 0);                       // rng 0: one flight a day, the low end of every range (first 600 s)
  for (let i = 0; i < 19; i++) assert.equal(lo.step(30, '2026-12-24', true), false);
  assert.equal(lo.step(30, '2026-12-24', true), true, 'due after 600 s of allowed time');
  lo.started(); for (let i = 0; i < 400; i++) assert.equal(lo.step(30, '2026-12-24', true), false, 'one flight today');
  assert.equal(lo.step(30, '2026-12-25', true), false); assert.equal(lo.left(), 570, 'a new day draws again');
  const hi = createDayPlan(() => 0.9);                     // rng .9: two flights, first 600 + 0.9 * 1200 = 1680 s, second 3600 + 0.9 * 3600 = 6840 s
  hi.step(30, 'd', true); assert.equal(hi.left(), 1650);
  hi.step(1e6, 'd', false); assert.equal(hi.left(), 1650, 'not ready: nothing counts');
  hi.step(1e6, 'd', true); assert.equal(hi.left(), 1620, 'a huge dt counts only MAX_DT (30)');
  hi.retry(); assert.equal(hi.left(), 60);
  hi.started(); hi.step(30, 'd', true); assert.equal(hi.left(), 6810, 'the second flight waits 1-2 hours');
  hi.started(); assert.equal(hi.step(30, 'd', true), false, 'two flights is the most');
});

import { W, H, AX, AY, LAYERS, FRAMES } from '../src/renderer/looks/santa.mjs';
test('sleigh sheet: 2 layers x 2 gallop frames, every row W wide, H rows, only palette characters', () => {
  assert.deepEqual([W, H, AX, AY], [72, 24, 24, 17]); assert.deepEqual([...LAYERS], ['back', 'front']);
  for (const l of LAYERS) { assert.equal(FRAMES[l].length, 2); for (const f of FRAMES[l]) { assert.equal(f.length, H); for (const row of f) { assert.equal(row.length, W); assert.match(row, /^[.orgbdtnwsk]+$/); } } }
});
test('sleigh sheet: the deck is solid under her, nothing stands where she sits, the front rail only covers her paws', () => {
  const ink = (l, g, x, y) => FRAMES[l][g][y][x] !== '.';
  for (const g of [0, 1]) {
    for (let x = AX - 10; x <= AX + 10; x++) assert.ok(ink('back', g, x, AY), `deck at ${x}, frame ${g}`);
    for (let y = 0; y < AY; y++) for (let x = AX - 10; x <= AX + 10; x++) assert.ok(!ink('back', g, x, y) && !ink('front', g, x, y), `her seat is free at ${x},${y}`);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink('front', g, x, y)) assert.ok(y >= AY - 2 && y <= AY + 4, `front rail row ${y}`);
  }
  assert.notDeepEqual(FRAMES.back[0], FRAMES.back[1], 'the reindeer gallop: the two back frames differ');
  assert.deepEqual(FRAMES.front[0], FRAMES.front[1], 'the rail does not move');
});

import * as E from '../src/renderer/logic/engage.mjs';
test('engage: sleighride is level 3, transient, 60 s, never cut short by a start, released standing, refused under Reduce motion', () => {
  assert.equal(E.PRIORITY.sleighride, 3); assert.equal(E.CLASS.sleighride, 'transient'); assert.equal(E.MAX.sleighride, 60);
  assert.equal(E.INTERRUPTIBLE.sleighride, false); assert.equal(E.RELEASE.sleighride, 'stand'); assert.ok(E.REDUCED_BLOCKED.has('sleighride'));
  assert.ok(E.KINDS.includes('sleighride'));
});

/* ---------- the part: a real brain, two cats on a 1920 x 1080 screen, the real surprises part supplying the shared slot ---------- */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createSnowpile } from '../src/renderer/logic/parts/snowpile.mjs';
import { create as createSurprises } from '../src/renderer/logic/parts/surprises.mjs';
import { create as createSanta } from '../src/renderer/logic/parts/santa.mjs';
import { create as createFocus } from '../src/renderer/logic/parts/focus.mjs';
import { PART_NAMES } from '../src/renderer/logic/parts/index.mjs';
import { EXTRA_NAMES } from '../src/renderer/extras/index.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const S1 = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const S2 = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, work: { x: 1920, y: 0, width: 1920, height: 1040 } };
const WIN7 = { id: 7, left: 300, top: 500, right: 900, bottom: 900 };
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function harness({ date = new Date(2026, 11, 24, 12), settings = {}, states = {}, onLedge = [], eng = {}, twoDisplays = false, onDisplay = 1, seed = 5, xs = { molly: 300, ciggy: 500 } } = {}) {
  let clock = 100, today = date, last = null, seen = null, covered = false;
  const captured = {};
  const probe = api => {   // spies on the registrations Santa makes with the shared slot, and keeps the api
    seen = api;
    const orig = api.offer;
    api.offer = kind => { const o = orig(kind); return kind === 'surprise' && o ? { ...o, register(k, impl) { captured[k] = impl; return o.register(k, impl); } } : o; };
    return null;
  };
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), today: () => today, snowing: () => 0, cats: starters,
    partFactories: [createSnowpile, createSurprises, probe, createSanta, createFocus] });
  brain.setSettings({ activity: 'calm', cursorPlay: false, friendship: false, ...settings });
  const displays = () => (twoDisplays ? [S1, S2] : [S1]).map(d => (covered && d.id === 1 ? { ...d, covered: true } : d));
  const world = () => brain.setWorld({ windows: onLedge.length ? [WIN7] : [], displays: displays() });
  world();
  const cat = id => brain.cats.get(id);
  const stand = () => {
    for (const id of ['molly', 'ciggy']) {
      const c = cat(id), led = onLedge.includes(id), disp = id === 'molly' && twoDisplays && onDisplay === 2 ? 2 : 1;
      const f = brain.world.floors.find(k => k.id === disp), w = brain.world.wins.get(7), x = disp === 2 ? 2300 : xs[id];
      Object.assign(c, { gone: false, exit: undefined, enter: undefined, eng: null, data: {}, t0: clock, dur: 9999, state: states[id] || 'sit' });
      delete c.exit; delete c.enter;
      if (led) Object.assign(c, { x, y: w.top, surface: { type: 'ledge', id: 7, offset: x - w.left } }); else Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id } });
      if (eng[id]) c.eng = { kind: eng[id], t0: clock, partner: null, max: 45 };
    }
  };
  stand();
  const run = (s, each) => { for (let t = 0; t < s - 1e-9; t += 0.05) { clock += 0.05; last = brain.tick(); each?.(last); } };
  const h = {
    brain, run, cat, stand, captured, get api() { return seen; }, get part() { return brain.part('sleighride'); },
    get clock() { return clock - 100; }, frame: () => { run(0.05); return last; }, setDate: d => { today = d; },
    runUntil(fn, max = 60) { const t0 = clock; while (!fn() && clock - t0 < max) run(0.05); },
    gate(name, on) {
      if (name === 'surprises') brain.setSettings({ surprises: !on });
      else if (name === 'reduce') brain.setReduceMotion(on);
      else if (name === 'quiet') { if (on !== !!brain.activities.quiet) brain.toggleQuiet(); }
      else if (name === 'focus') { if (on) brain.startFocus(25); else brain.endFocus(); }
      else if (name === 'paused') brain.setSettings({ paused: on });
      else if (name === 'away') brain.setAway(on, { instant: true });
      else if (name === 'cover') { covered = on; world(); }
    },
  };
  return h;
}
const ridersOf = h => [...h.brain.cats.values()].filter(c => c.eng?.kind === 'sleighride');

test('santa part: call() starts one flight for one cat; she rides, then stands where the sleigh ends; the rest of the world is untouched', () => {
  const h = harness(); assert.equal(h.part.call(), true);
  const rider = ridersOf(h)[0]; assert.ok(rider); assert.equal(ridersOf(h).length, 1);
  assert.equal(h.part.santa.phase, 'in'); assert.equal(h.part.call(), false, 'a second flight cannot start');
  const seen = new Set(), poses = new Set(); let maxLift = 0, drift = 0;
  while (h.part.santa && h.clock < 60) {
    h.run(0.05); const s = h.part.santa; if (!s) break; seen.add(s.phase);
    const f = h.frame(); if (!f.santa) break; assert.deepEqual(Object.keys(f.santa).sort(), ['display', 'flip', 'gallop', 'owner', 'phase', 'x', 'y']);
    const fc = f.cats.find(c => c.id === rider.id); poses.add(fc.pose); maxLift = Math.max(maxLift, fc.lift || 0);
    if (f.santa.phase === 'ride') { drift = Math.max(drift, Math.abs(fc.x - f.santa.x)); assert.equal(fc.gy, null); assert.equal(fc.snowLift, undefined); assert.equal(fc.facing, 1); }
  }
  assert.deepEqual([...seen], ['in', 'board', 'ride', 'drop', 'out']); assert.ok(poses.has('jump') && poses.has('sit'));
  assert.ok(maxLift > 700, String(maxLift)); assert.ok(drift < 1, 'her x follows the sleigh');
  h.run(1); assert.equal(rider.eng, null); assert.equal(rider.surface.type, 'floor'); assert.equal(rider.y, 1040); assert.ok(rider.x >= 1758 - 1 && rider.x < 1758 + 120, String(rider.x));
  assert.equal(h.frame().santa, undefined); assert.ok(h.clock > 15 && h.clock < 30, String(h.clock));
});
test('santa part: she hops from the floor, not a window top; a sleeping, walking, engaged or already-riding cat is not asked', () => {
  const h = harness({ states: { molly: 'sleep', ciggy: 'walk' } }); assert.equal(h.part.call(), false);
  const w = harness({ onLedge: ['molly', 'ciggy'] }); assert.equal(w.part.call(), false);
  const b = harness({ eng: { molly: 'birdwatch' }, states: { ciggy: 'sleep' } }); assert.equal(b.part.call(), false);
});
test('santa part: a cat wearing the Santa hat is asked first; one whose own pick is bare is asked only when nobody wears it', () => {
  const h = harness({ settings: { cats: { molly: { accessory: 'none' } } } }); h.part.call();
  assert.equal(ridersOf(h)[0].id, 'ciggy');
  const all = harness({ settings: { cats: { molly: { accessory: 'none' }, ciggy: { accessory: 'none' } } } }); assert.equal(all.part.call(), true);
});
test('santa part: never outside Dec 20-26, nor with Surprises off, Reduce motion, quiet time, focus, a pause or away', () => {
  for (const [d, want] of [[19, false], [20, true], [26, true], [27, false]]) assert.equal(harness({ date: new Date(2026, 11, d, 12) }).part.call(), want, `Dec ${d}`);
  const h = harness();
  for (const off of ['surprises', 'reduce', 'quiet', 'focus', 'paused', 'away', 'cover']) {
    h.gate(off, true); h.run(0.1); assert.equal(h.part.call(), false, off); assert.equal(h.frame().santa, undefined, off);
    h.gate(off, false); h.run(0.1); h.stand();
  }
  assert.equal(h.part.call(), true);
});
test('santa part: when a gate closes mid-ride the sleigh vanishes at once and she falls from where she is, then stands', () => {
  for (const off of ['surprises', 'reduce', 'quiet', 'paused', 'away', 'cover']) {
    const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
    const rider = ridersOf(h)[0]; assert.ok(rider, off); h.gate(off, true); h.run(0.1);
    assert.equal(h.part.santa, null, off); assert.equal(h.frame().santa, undefined, off); assert.equal(rider.eng, null, off);
    if (off !== 'away') {
      assert.ok(['fall', 'stand', 'sit', 'loaf'].includes(rider.state), `${off}: ${rider.state}`);
      h.gate(off, false); h.run(3); assert.equal(rider.surface.type, 'floor', off); assert.equal(rider.y, 1040, off);
    }
    for (const c of h.brain.cats.values()) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), off);
  }
});
test('santa part: she is grabbed mid-ride: she is held, the sleigh flies on empty and leaves; nobody is left riding', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(1);
  const rider = ridersOf(h)[0]; h.brain.input({ type: 'grab', id: rider.id }); h.run(0.1);
  assert.equal(rider.state, 'held'); assert.equal(rider.eng, null); assert.equal(h.part.santa.rider, null);
  h.brain.input({ type: 'release' }); h.runUntil(() => !h.part.santa, 40); assert.equal(h.part.santa, null);
  h.run(4); assert.equal(ridersOf(h).length, 0); for (const c of h.brain.cats.values()) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y));
});
test('santa part: a click (pet) on the rider is ignored: she keeps riding, drawn up in the sleigh, no hearts at her floor', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(1);
  const rider = ridersOf(h)[0], lift0 = h.frame().cats.find(c => c.id === rider.id).lift; assert.ok(lift0 > 400, String(lift0));
  h.brain.input({ type: 'pet', id: rider.id }); h.run(0.2);
  assert.equal(rider.eng?.kind, 'sleighride'); assert.equal(h.part.santa.rider, rider.id); assert.notEqual(rider.state, 'pet');
  const fc = h.frame().cats.find(c => c.id === rider.id); assert.ok(fc.lift > 400, `still up in the sleigh: ${fc.lift}`);
  h.runUntil(() => !h.part.santa, 40); h.run(2); assert.equal(rider.y, 1040); assert.equal(rider.surface.type, 'floor');
  const other = ridersOf(h); assert.equal(other.length, 0);
  // petting the OTHER cat (not the rider) is untouched by the part
  const g = harness(); g.part.call(); g.runUntil(() => g.part.santa?.phase === 'ride'); g.run(1);
  const r2 = ridersOf(g)[0], o = [...g.brain.cats.values()].find(c => c !== r2);
  g.brain.input({ type: 'pet', id: o.id }); g.run(0.1); assert.equal(o.state, 'pet'); assert.equal(r2.eng?.kind, 'sleighride');
});
test('santa part: steering the rider takes her out with a fall from her drawn height (not a jump to the floor); the sleigh flies on empty', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
  const rider = ridersOf(h)[0], drawn = rider.y - h.frame().cats.find(c => c.id === rider.id).lift;
  h.brain.steer(rider.id);
  assert.equal(rider.state, 'fall'); assert.ok(rider.y < 400, `falls from where she is drawn: y ${rider.y} (was drawn at ${drawn})`);
  assert.ok(rider.y >= 0); assert.equal(rider.eng, null); assert.equal(h.part.santa.rider, null); assert.ok(h.part.santa, 'the sleigh flies on');
  h.run(0.1); assert.ok(h.frame().santa, 'still drawn'); h.runUntil(() => !h.part.santa, 40); assert.equal(h.part.santa, null);
});
test('santa part: a thrown toy reason also takes her out with a fall, not an instant drop', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
  const rider = ridersOf(h)[0]; const E2 = rider.eng; assert.equal(E2.kind, 'sleighride');
  h.part.onBreak(rider, 'toy'); assert.equal(rider.state, 'fall'); assert.ok(rider.y < 400, String(rider.y));
  assert.equal(h.part.santa.rider, null); assert.ok(h.part.santa, 'the sleigh flies on empty'); assert.equal(rider.surface.type, 'air');
});
test('santa part: when the sleigh\'s display is unplugged after the rider was grabbed out, the empty sleigh goes away at once', () => {
  const h = harness({ twoDisplays: true, onDisplay: 2, states: { ciggy: 'sleep' } }); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(1);
  const rider = ridersOf(h)[0]; h.brain.input({ type: 'grab', id: rider.id }); h.run(0.1);
  assert.equal(h.part.santa.rider, null); assert.ok(h.part.santa);
  h.brain.setWorld({ windows: [], displays: [S1] }); h.run(0.1);
  assert.equal(h.part.santa, null); assert.equal(h.frame().santa, undefined); assert.equal(h.api.offer('surprise').holder(), null);
});
test('surprise me: the 300 s gap does not hold Santa back (or a cat fact): a person asked', () => {
  let got = false;
  for (let seed = 1; seed <= 60 && !got; seed++) {
    const h = harness({ date: new Date(2026, 11, 3, 12), seed }), q = h.api.offer('surprise');
    assert.equal(q.claim('star', 100.5), true); q.release('star', 100.5); h.run(10);
    assert.ok(h.brain.surpriseChoices().includes('santa'));
    if (h.brain.surpriseNow() === 'santa') { got = true; assert.equal(q.holder(), 'santa'); assert.ok(h.part.santa); }
  }
  assert.ok(got, 'Santa starts on demand right after another surprise ended');
});
test('santa part: the second display: the sleigh is on the cat\'s own display and only that overlay draws it', () => {
  const h = harness({ twoDisplays: true, onDisplay: 2, states: { ciggy: 'sleep' } }); assert.equal(h.part.call(), true);
  const s = h.frame().santa; assert.equal(s.display, 2); assert.deepEqual(s.owner, { x: 1920, y: 0 }); assert.ok(s.x < 1920 + 1, String(s.x));
});
test('santa part: idle costs nothing: no flight means no frame key, no moving rate, no tray activity; and no timer in the new files', () => {
  const h = harness(); assert.equal(h.part.moving(0), false); assert.equal(h.frame().santa, undefined); assert.equal(h.part.activities, undefined);
  for (const f of ['logic/parts/santa.mjs', 'extras/santa.mjs', 'looks/santa.mjs', 'looks/santa-smooth.mjs', 'logic/santa.mjs']) {
    const src = readFileSync(new URL(`../src/renderer/${f}`, import.meta.url), 'utf8');   // a missing file fails the test
    assert.ok(!/setTimeout|setInterval|requestAnimationFrame|addEventListener|fetch\(|XMLHttp|WebSocket/.test(src), f);
  }
});
test('santa part: the day plan starts one flight on its own after 10-30 minutes of allowed time, once a day, on a Santa-hat day only', () => {
  const h = harness(); h.brain.setSettings({ activity: 'calm' });
  let started = 0, was = false;
  h.run(3000, () => { const on = !!h.part.santa; if (on && !was) started++; was = on; });
  assert.ok(started >= 1 && started <= 2, `flights in 50 minutes: ${started}`);
  const n = harness({ date: new Date(2026, 10, 24, 12) }); let any = false; n.run(2400, () => { if (n.part.santa) any = true; }); assert.equal(any, false, 'never in November');
});
test('santa part: api.today is the brain\'s calendar and the part is registered in order', () => {
  assert.deepEqual(PART_NAMES.slice(-3), ['surprises', 'santa', 'catfacts']);   // the cat facts register after Santa
  const h = harness(); assert.equal(h.api.today().getDate(), 24); h.setDate(new Date(2026, 5, 1)); assert.equal(h.api.today().getMonth(), 5);
});

/* ---------- Play > Surprise me ---------- */
test('surprise me: Santa registers once; it can be picked on any December day, never in November, and a refused claim returns false', () => {
  const dec3 = harness({ date: new Date(2026, 11, 3, 12) });
  const impl = dec3.captured.santa; assert.ok(impl && typeof impl.can === 'function' && typeof impl.start === 'function');
  assert.throws(() => dec3.api.offer('surprise').register('santa', impl), /already registered/);
  assert.equal(impl.can(), true); assert.ok(dec3.brain.surpriseChoices().includes('santa'));
  let got = false;
  for (let seed = 1; seed <= 60 && !got; seed++) {
    const h = harness({ date: new Date(2026, 11, 3, 12), seed }); assert.ok(h.brain.surpriseChoices().includes('santa'));
    if (h.brain.surpriseNow() === 'santa') { got = true; assert.ok(h.part.santa, 'the flight began'); assert.equal(ridersOf(h).length, 1); assert.equal(h.api.offer('surprise').holder(), 'santa'); }
  }
  assert.ok(got, 'Surprise me picks Santa on a December day outside Dec 20-26');
  const nov = harness({ date: new Date(2026, 10, 3, 12) });
  assert.equal(nov.captured.santa.can(), false); assert.equal(nov.captured.santa.start(), false);
  for (let seed = 1; seed <= 40; seed++) { const h = harness({ date: new Date(2026, 10, 3, 12), seed }); assert.ok(!h.brain.surpriseChoices().includes('santa')); assert.notEqual(h.brain.surpriseNow(), 'santa'); }
  const busy = harness({ date: new Date(2026, 11, 3, 12) });
  assert.equal(busy.api.offer('surprise').claim('star', 100), true);
  assert.equal(busy.captured.santa.start(), false, 'the slot is held: the claim is refused');
  assert.equal(busy.part.santa, null); assert.equal(ridersOf(busy).length, 0);
});
test('surprise me: an on-demand flight does not use up the day plan\'s flights; a second start while flying is refused', () => {
  const h = harness(); h.run(1); const before = h.part.nextIn;
  assert.equal(h.captured.santa.start(), true); assert.ok(h.part.santa); assert.equal(h.captured.santa.can(), false, 'not while one flies'); assert.equal(h.captured.santa.start(), false);
  assert.equal(h.part.nextIn, before, 'the day plan was not touched');
  h.runUntil(() => !h.part.santa, 40); assert.equal(h.part.santa, null); assert.equal(h.api.offer('surprise').holder(), null);
});

test('extras: santa is listed after the others; its canvases are click-through, hidden from assistive tech, layered around the cats', () => {
  assert.ok(EXTRA_NAMES.includes('santa'));
  const src = readFileSync(new URL('../src/renderer/extras/santa.mjs', import.meta.url), 'utf8');
  assert.ok(/pointerEvents = 'none'/.test(src) && /setAttribute\('aria-hidden', 'true'\)/.test(src));
  assert.ok(/zIndex = '0'/.test(src) && /zIndex = '2'/.test(src));
  assert.ok(/s\.owner/.test(src), 'only the owning display draws it');
  assert.ok(!/hit|click|mouse|pointerdown/i.test(src.replace(/pointerEvents/g, '')), 'no hit path');
});
test('docs: ARCHITECTURE.md names the sleigh part, kind and the extra', () => {
  const arch = readFileSync(new URL('../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
  for (const m of ['sleighride', 'parts/santa.mjs', 'extras/santa.mjs', 'canvas.santa-back']) assert.ok(arch.includes(m), m);
});

test('santa part: a display that shrinks under the rider does not leave her above the screen top', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
  const rider = ridersOf(h)[0];
  h.brain.setWorld({ windows: [], displays: [{ ...S1, bounds: { ...S1.bounds, height: 400 }, work: { ...S1.work, height: 360 } }] }); h.run(0.1);
  assert.equal(h.part.santa, null); assert.ok(rider.y >= 0, `y ${rider.y}`); assert.ok(Number.isFinite(rider.y));
});

import * as SANTA from '../src/renderer/logic/santa.mjs'; const SLEIGH_K = SANTA.SLEIGH_K;
import { SIZE } from '../src/renderer/logic/settings.mjs';
import { sleighCell } from '../src/renderer/extras/santa.mjs';
test('off screen at both ends: at size L, in both directions and every device ratio, the whole drawn sleigh (reindeer included) is outside the display at the first and last frame', () => {
  // The painted columns of the sheet, and the cell the extra draws them at (the same numbers as extras/santa.mjs: the size's cell times SLEIGH_K, Pixel rounded to device pixels).
  let minCol = W, maxCol = -1;
  for (const l of LAYERS) for (const f of FRAMES[l]) f.forEach(row => { for (let x = 0; x < W; x++) if (row[x] !== '.') { minCol = Math.min(minCol, x); maxCol = Math.max(maxCol, x); } });
  assert.ok(Number.isFinite(SLEIGH_K) && SLEIGH_K > 0, 'SLEIGH_K is exported');
  const L = SIZE.L;
  const cells = [];
  for (const dpr of [1, 1.25, 1.5, 2, 3]) for (const look of ['pixel', 'smooth', 'photo']) cells.push(sleighCell(look, L, dpr));
  for (const bounds of [B, { x: 1920, y: 0, width: 2560, height: 1440 }]) {
    const floor = { id: 1, x0: bounds.x, x1: bounds.x + bounds.width, y: bounds.y + bounds.height - 40 };
    for (const catX of [bounds.x + 300, bounds.x + bounds.width - 300]) {
      const p = planFlight({ bounds, floor, catX, hw: 18 * L.scale, t0: 0 }), flip = p.dir < 0;
      for (const t of [0, p.until]) {
        const x = sleighAt(p, t).x;
        for (const cell of cells) {
          const left = x - (flip ? W - AX : AX) * cell, a = flip ? W - 1 - maxCol : minCol, b = flip ? W - minCol : maxCol + 1;
          const from = left + a * cell, to = left + b * cell;
          assert.ok(to <= bounds.x || from >= bounds.x + bounds.width, `t=${t} dir=${p.dir} cell=${cell}: drawn ${from.toFixed(0)}..${to.toFixed(0)} vs display ${bounds.x}..${bounds.x + bounds.width}`);
        }
      }
    }
  }
});

test('santa part: the sleigh\'s floor changes width under the rider: the flight ends at once and she falls from where she is drawn, finite', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
  const rider = ridersOf(h)[0];
  h.brain.setWorld({ windows: [], displays: [{ ...S1, bounds: { ...S1.bounds, width: 1000 }, work: { ...S1.work, width: 1000 } }] }); h.run(0.1);
  assert.equal(h.part.santa, null); assert.equal(h.api.offer('surprise').holder(), null); assert.equal(rider.eng, null);
  assert.ok(Number.isFinite(rider.x) && Number.isFinite(rider.y) && rider.y >= 0, `${rider.x},${rider.y}`);
  assert.ok(rider.state === 'fall' || rider.y > 0, rider.state); h.run(4);
  assert.ok(Number.isFinite(rider.x) && Number.isFinite(rider.y) && rider.y >= 0); assert.notEqual(rider.state, 'fall');
});
test('santa part: a rider whose floor is gone is unseen: she is not dropped from stale height, the flight ends, nothing is non-finite', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
  const rider = ridersOf(h)[0]; rider.gone = true; h.run(0.2);
  assert.notEqual(rider.state, 'fall'); assert.ok(h.part.santa === null || h.part.santa.rider === null);
  for (const c of h.brain.cats.values()) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y));
});
test('santa part: unplugging the display with the rider aboard: the flight ends, the slot is free, she is released and finite', () => {
  const h = harness({ twoDisplays: true, onDisplay: 2, states: { ciggy: 'sleep' } }); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(1);
  const rider = ridersOf(h)[0]; assert.ok(rider); assert.equal(h.part.santa.display, 2);
  h.brain.setWorld({ windows: [], displays: [S1] }); h.run(0.2);
  assert.equal(h.part.santa, null); assert.equal(h.api.offer('surprise').holder(), null); assert.equal(rider.eng, null);
  assert.ok(['fall', 'stand', 'sit', 'loaf'].includes(rider.state), rider.state);
  for (const c of h.brain.cats.values()) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y));
  h.run(4); assert.ok(Number.isFinite(rider.y));
});
test('santa part: the floor moves mid-ride: the flight ends and she ends on the floor', () => {
  const h = harness(); h.part.call(); h.runUntil(() => h.part.santa?.phase === 'ride'); h.run(2);
  const rider = ridersOf(h)[0];
  h.brain.setWorld({ windows: [], displays: [{ ...S1, work: { ...S1.work, height: 1010 } }] }); h.run(0.1);
  assert.equal(h.part.santa, null); assert.equal(rider.eng, null); assert.ok(Number.isFinite(rider.y));
  h.run(5); assert.equal(rider.surface.type, 'floor'); assert.ok(Math.abs(rider.y - 1010) < 1.5, String(rider.y));
});

// ---- the Pixel sleigh art is cached per gallop frame (no canvas realloc, one drawImage) ----
import { pixelSleigh } from '../src/renderer/looks/santa.mjs';
import { create as createSantaExtra } from '../src/renderer/extras/santa.mjs';
function fakeCanvases() {
  const made = [];
  const make = () => {
    const c = { style: {}, remove() {}, setAttribute() {}, widthSets: 0, heightSets: 0, _w: 0, _h: 0, fills: 0, draws: 0, clears: 0 };
    Object.defineProperty(c, 'width', { get() { return this._w; }, set(v) { this._w = v; this.widthSets++; } });
    Object.defineProperty(c, 'height', { get() { return this._h; }, set(v) { this._h = v; this.heightSets++; } });
    const g = { fillRect() { c.fills++; }, drawImage(src, x, y) { c.draws++; c.lastSrc = src; }, clearRect() { c.clears++; } };
    c.getContext = () => g;
    made.push(c);
    return c;
  };
  return { made, doc: { createElement: make } };
}
test('pixelSleigh: one canvas per layer|gallop|px|flip, painted only on the first call, W*px by H*px', () => {
  const keep = globalThis.document, f = fakeCanvases(); globalThis.document = f.doc;
  try {
    const a = pixelSleigh('back', 0, 3, false);
    assert.equal(a.width, W * 3); assert.equal(a.height, H * 3);
    const paintedOnce = a.fills; assert.ok(paintedOnce > 0);
    assert.equal(pixelSleigh('back', 0, 3, false), a); assert.equal(a.fills, paintedOnce, 'second call paints nothing');
    assert.equal(pixelSleigh('back', 0, 3), a, 'flip defaults to false');
    for (const other of [pixelSleigh('back', 1, 3, false), pixelSleigh('back', 0, 3, true), pixelSleigh('back', 0, 4, false), pixelSleigh('front', 0, 3, false)]) assert.notEqual(other, a);
  } finally { globalThis.document = keep; }
});
test('extras: the Pixel branch does not reassign the visible canvas size when only the gallop changes, and draws with drawImage', () => {
  const keep = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  const f = fakeCanvases(); globalThis.document = f.doc; globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
  try {
    const stage = { append() {} };
    const ex = createSantaExtra({ stage, setStyle: (el, k, v) => { el.style[k] = v; } });
    const [back, front] = f.made;
    const opts = { origin: { x: 0, y: 0 }, settings: { look: 'pixel', size: 'M' }, dpr: 1 };
    const fr = gallop => ({ santa: { x: 900, y: 500, flip: false, gallop, owner: null } });
    ex.draw(fr(0), opts);
    const sets = [back.widthSets, back.heightSets, front.widthSets, front.heightSets];
    assert.ok(back.width > 0 && back.draws === 1 && front.draws === 1);
    ex.draw(fr(1), opts); ex.draw(fr(0), opts);
    assert.deepEqual([back.widthSets, back.heightSets, front.widthSets, front.heightSets], sets, 'no width/height reassignment');
    assert.equal(back.draws, 3); assert.equal(front.draws, 3); assert.equal(back.clears, 2);
    assert.equal(back.fills, 0, 'the visible back canvas is never painted directly'); assert.equal(front.fills, 0, 'nor the front');
    const px = back.width / W;
    assert.equal(back.lastSrc, pixelSleigh('back', 0, px, false), 'draws the cached back canvas');
    assert.equal(front.lastSrc, pixelSleigh('front', 0, px, false), 'draws the cached front canvas');
    assert.equal(back.style.imageRendering, 'pixelated');
  } finally { Object.assign(globalThis, keep); }
});

test('extras: when the sleigh is gone the art caches are freed (canvases shrunk, key reset), cheaply and only once; the next flight repaints', () => {
  const keep = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  const f = fakeCanvases(); globalThis.document = f.doc; globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
  try {
    const ex = createSantaExtra({ stage: { append() {} }, setStyle: (el, k, v) => { el.style[k] = v; } });
    const [back, front] = f.made;
    const opts = { origin: { x: 0, y: 0 }, settings: { look: 'pixel', size: 'M' }, dpr: 1 };
    const fl = { santa: { x: 900, y: 500, flip: false, gallop: 0, owner: null } };
    ex.draw(fl, opts); const px = back.width / W; assert.ok(back.width > 0);
    const cached = pixelSleigh('back', 0, px, false);
    ex.draw({}, opts);
    assert.deepEqual([back.width, back.height, front.width, front.height], [0, 0, 0, 0], 'the canvases give their memory back');
    assert.notEqual(pixelSleigh('back', 0, px, false), cached, 'the Pixel art cache was cleared');
    const sets = [back.widthSets, back.heightSets, front.widthSets, front.heightSets];
    for (let i = 0; i < 50; i++) ex.draw({}, opts);
    assert.deepEqual([back.widthSets, back.heightSets, front.widthSets, front.heightSets], sets, 'frames without a sleigh touch nothing');
    const draws = back.draws; ex.draw(fl, opts);
    assert.equal(back.draws, draws + 1, 'the next flight repaints at once'); assert.ok(back.width > 0 && front.width > 0);
  } finally { Object.assign(globalThis, keep); }
  const src = readFileSync(new URL('../src/renderer/extras/santa.mjs', import.meta.url), 'utf8');
  assert.ok(/clearSmoothSleighCache/.test(src) && /clearPixelSleighCache/.test(src), 'both caches are freed');
});
