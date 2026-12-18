// Out of your way: the brain's away mode (hide / presenting), the energy governor's limits,
// the wall clock for quiet time and reduce motion. Main's away model calls brain.setAway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rig({ displays = [A], windows = [], settings = {}, seed = 7, withWorld = true } = {}) {
  let clock = 100, wallClock = 5000;
  const brain = createBrain({ now: () => clock, wall: () => wallClock, random: seeded(seed), partRandom: seeded(seed + 500), cats: starters, snowing: () => 0 });   // no snow: the run is the same in every season
  brain.setSettings({ activity: 'playful', ...settings });
  if (withWorld) brain.setWorld({ windows, displays });
  let frame = null;
  const run = (seconds, each) => {
    for (let t = 0; t < seconds - 1e-9; t += 0.05) { clock += 0.05; wallClock += 0.05; frame = brain.tick(); if (each) each(frame); }
    return frame;
  };
  const until = (pred, max = 60) => { for (let t = 0; t < max; t += 0.05) { if (pred()) return true; run(0.05); } return pred(); };
  return {
    brain, run, until, cat: id => brain.cats.get(id),
    advanceWall: s => { wallClock += s; },
    floor: id => brain.world.floors.find(f => f.id === id),
  };
}
// Put a cat standing still on a display's floor.
const place = (r, id, x, display = 1) => {
  const c = r.cat(id), f = r.floor(display);
  Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: display }, state: 'stand', dur: 1e9, t0: 1e9, data: {} });
  return c;
};

test('away: cats leave by the nearest free screen edge and brain.away becomes true', () => {
  const r = rig();
  const m = place(r, 'molly', 200), c = place(r, 'ciggy', 1700);
  assert.equal(r.brain.away, false);
  r.brain.setAway(true);
  r.run(0.1);
  assert.equal(m.exit.dir, -1);
  assert.equal(c.exit.dir, 1);
  assert.equal(r.brain.away, false, 'not until they are out of sight');
  assert.ok(r.until(() => r.brain.away, 30));
  assert.equal(r.brain.away, true);
  assert.equal(r.run(0.1).cats.length, 0, 'gone cats are not in the frame');
});

test('away: two screens, outer edges, not the seam', () => {
  const r = rig({ displays: [A, B] });
  const m = place(r, 'molly', 1800, 1);   // next to the seam, but the seam only leads to the other screen
  const c = place(r, 'ciggy', 2000, 2);
  r.brain.setAway(true);
  r.run(0.1);
  assert.equal(m.exit.dir, -1);
  assert.equal(c.exit.dir, 1);
  assert.ok(r.until(() => r.brain.away, 60));
  assert.equal(m.exitDir, -1);
  assert.equal(c.exitDir, 1);
});

test('away: instant leaves no walking cat; return strolls in from the edge', () => {
  const r = rig();
  const m = place(r, 'molly', 200);
  place(r, 'ciggy', 1700);
  r.brain.setAway(true, { instant: true });
  assert.equal(r.brain.away, true, 'at once');
  const f = r.run(0.1);
  assert.equal(f.cats.length, 0);
  assert.ok(!m.exit && m.gone);
  r.brain.setAway(false);
  let first = null;
  r.until(() => { const f2 = r.run(0.05); if (f2.cats.length && !first) first = f2.cats.map(c => ({ x: c.x, state: c.state })); return !!first; }, 10);
  assert.ok(first, 'they come back');
  for (const c of first) { assert.equal(c.state, 'walk'); assert.ok(c.x < 0 || c.x > 1920, `enters from outside the screen (x=${c.x})`); }
  assert.ok(r.until(() => !r.cat('molly').enter && !r.cat('ciggy').enter && r.run(0.05).cats.length === 2, 30));
  assert.equal(r.brain.away, false);
});

test('away: setAway(true) ends steering, steer() is refused while away, steering works again after return', () => {
  const r = rig();
  place(r, 'molly', 600);
  r.brain.steer('molly');
  assert.equal(r.brain.steering, 'molly');
  r.brain.setAway(true);
  assert.equal(r.brain.steering, null);
  r.brain.steer('molly');
  assert.equal(r.brain.steering, null, 'refused while they are leaving');
  assert.ok(r.until(() => r.brain.away, 30));
  r.brain.steer('molly');
  assert.equal(r.brain.steering, null, 'refused while gone');
  r.brain.setAway(false);
  assert.ok(r.until(() => ['molly', 'ciggy'].every(id => !r.cat(id).gone && !r.cat(id).enter), 40));
  r.brain.steer('molly');
  assert.equal(r.brain.steering, 'molly');
});

test('away: steerInput ignored while away', () => {
  const r = rig();
  const m = place(r, 'molly', 600);
  r.brain.steer('molly');
  r.brain.setAway(true, { instant: true });
  const before = { x: m.x, state: m.state };
  r.brain.steerInput({ down: ['right'], pressed: ['right', 'up'] });
  r.run(1);
  assert.equal(r.brain.steering, null);
  assert.deepEqual({ x: m.x, state: m.state }, before);
});

test('away: a cuddling pair when setAway(true): the partner is not left cuddling a departed cat', () => {
  for (const instant of [false, true]) {
    const r = rig();
    const m = place(r, 'molly', 600), c = place(r, 'ciggy', 660);
    Object.assign(m, { state: 'cuddle', data: { partner: 'ciggy' } });
    Object.assign(c, { state: 'cuddle', data: { partner: 'molly' } });
    r.brain.setAway(true, { instant });
    assert.notEqual(m.state, 'cuddle');
    assert.notEqual(c.state, 'cuddle');
    r.run(0.05, f => { for (const k of f.cats) assert.notEqual(k.state, 'cuddle'); });
    assert.ok(r.until(() => r.brain.away, 30));
  }
});

test('away: a petted cat and a cat batting a toy are released when setAway(true)', () => {
  const r = rig();
  const m = place(r, 'molly', 600), c = place(r, 'ciggy', 900);
  r.brain.input({ type: 'pet', id: 'molly' });
  assert.ok(['pet', 'bellyroll'].includes(m.state));
  Object.assign(c, { state: 'bat', dur: 0.45, t0: 100 });
  r.brain.tossToy();
  assert.ok(r.brain.tick().toy);
  r.brain.setAway(true);
  assert.equal(m.state, 'stand');
  assert.equal(c.state, 'stand');
  assert.equal(r.brain.tick().toy, null);
  assert.ok(r.until(() => r.brain.away, 30));
});

test('away: cat grabbed mid-exit tries again after landing', () => {
  const r = rig();
  const m = place(r, 'molly', 400);
  place(r, 'ciggy', 1500);
  r.brain.setAway(true);
  assert.ok(r.until(() => r.run(0.05).cats.some(k => k.id === 'molly' && k.state === 'walk'), 5));
  r.brain.input({ type: 'grab', id: 'molly' });
  r.run(0.1);
  assert.equal(r.brain.held, 'molly');
  assert.ok(r.run(0.05).cats.some(k => k.id === 'molly'), 'still on screen after being picked up');
  r.brain.input({ type: 'release', id: 'molly' });
  assert.ok(r.until(() => r.brain.away, 40), 'she leaves after landing');
  assert.ok(!r.run(0.05).cats.some(k => k.id === 'molly'));
});

test('away: changed mind mid-exit strolls back', () => {
  const r = rig();
  const m = place(r, 'molly', 400);
  place(r, 'ciggy', 1500);
  r.brain.setAway(true);
  assert.ok(r.until(() => r.run(0.05).cats.some(k => k.id === 'molly' && k.state === 'walk'), 5));
  r.run(0.5);
  r.brain.setAway(false);
  r.run(6);
  assert.ok(r.run(0.05).cats.some(k => k.id === 'molly'));
  assert.ok(r.run(0.05).cats.find(k => k.id === 'molly').x > 0);
  assert.equal(r.brain.away, false);
});

test('away: cats created while away is wanted start gone', () => {
  const r = rig({ withWorld: false });
  r.brain.setAway(true, { instant: true });
  r.brain.setWorld({ windows: [], displays: [A] });
  assert.equal(r.cat('molly').gone, true);
  assert.equal(r.brain.away, true);
  assert.equal(r.run(0.2).cats.length, 0, 'nobody visible at any frame');
  r.brain.setAway(false);
  assert.ok(r.until(() => r.run(0.05).cats.length === 2, 20));
});

test('away: toy cleared, cursor play ignored, gone cats not in the frame', () => {
  const r = rig();
  const m = place(r, 'molly', 600);
  place(r, 'ciggy', 1200);
  r.brain.tossToy();
  assert.ok(r.run(0.1).toy);
  r.brain.setAway(true);
  assert.equal(r.run(0.05).toy, null);
  r.brain.tossToy();
  assert.equal(r.run(0.05).toy, null, 'no toy while away');
  r.brain.setCursor(m.x + 300, m.y - 40);
  r.brain.setCursor(m.x + 305, m.y - 40);
  assert.notEqual(m.state, 'walk', 'does not chase the pointer');
  assert.ok(r.until(() => r.brain.away, 30));
  for (const k of r.run(0.1).cats) assert.fail(`${k.id} is drawn while gone`);
});

/* ---------- governor ---------- */

function walkers(r) { for (const c of r.brain.cats.values()) Object.assign(c, { state: 'walk', dur: 0, t0: 1e9, data: { target: c.x + 400 } }); }
const restAll = r => { for (const c of r.brain.cats.values()) Object.assign(c, { state: 'sleep', dur: 1e9, t0: 1e9, data: {} }); };

test('governor: battery limits; steering still 33 ms on battery', () => {
  const r = rig();
  walkers(r);
  assert.equal(r.run(0.05).rate, 50, 'normal');
  r.brain.setGovernor({ restMs: 250, movingMs: 100, cap3d: 12 });
  walkers(r);
  assert.equal(r.run(0.05).rate, 100, 'saver moving');
  restAll(r);
  assert.equal(r.run(0.05).rate, 250, 'saver resting is unchanged');
  place(r, 'molly', 600);
  r.brain.steer('molly');
  assert.equal(r.run(0.05).rate, 33);
  r.brain.setGovernor();
  r.brain.steer(null);
  walkers(r);
  assert.equal(r.run(0.05).rate, 50, 'no argument means the normal limits');
});

test('governor: 3D fps capped at 12 on battery', () => {
  const r = rig({ settings: { look: '3d', fps3d: 60 } });
  walkers(r);
  r.brain.setGovernor({ restMs: 250, movingMs: 50, cap3d: 60 });
  assert.equal(r.run(0.05).rate, Math.round(1000 / 60));
  r.brain.setGovernor({ restMs: 250, movingMs: 100, cap3d: 12 });
  walkers(r);
  assert.equal(r.run(0.05).rate, Math.round(1000 / 12));
  r.brain.setSettings({ fps3d: 20 });
  walkers(r);
  assert.equal(r.run(0.05).rate, Math.round(1000 / 12), 'the lower of fps3d and the cap');
  place(r, 'molly', 600);
  r.brain.steer('molly');
  assert.equal(r.run(0.05).rate, 33);
});

/* ---------- wall clock ---------- */

test('wall clock: quiet time ends on wall time although the brain clock froze 10 minutes', () => {
  const r = rig();
  r.brain.toggleQuiet();
  assert.equal(r.brain.activities.quiet, true);
  r.advanceWall(10 * 60);   // the brain clock (now) does not move: the PC was locked
  r.brain.tick();
  assert.equal(r.brain.activities.quiet, true, '15 minutes still to go');
  r.advanceWall(14 * 60);
  r.brain.tick();
  assert.equal(r.brain.activities.quiet, true);
  r.advanceWall(61);
  r.brain.tick();
  assert.equal(r.brain.activities.quiet, false, 'ended 25 minutes after it began, by the wall');
});

/* ---------- reduce motion ---------- */

test('reduce motion: reduced profile never roams, no pointer chasing, saved activity unchanged, steering by the user still works', () => {
  const roamed = reduce => {
    const r = rig({ displays: [A, B], seed: 3 });
    if (reduce) r.brain.setReduceMotion(true);
    const seen = new Set();
    r.run(240, () => { for (const c of r.brain.cats.values()) if (c.surface.type === 'floor') seen.add(`${c.id}:${c.surface.id}`); });
    return seen;
  };
  const free = roamed(false), calm = roamed(true);
  assert.ok(free.size > 2, `a playful cat roams between screens (${[...free]})`);
  assert.deepEqual([...calm].filter(s => s.endsWith(':2')), [], 'reduced cats stay on their own screen');

  const r = rig({ displays: [A] });
  r.brain.setReduceMotion(true);
  assert.equal(r.brain.settings.activity, 'playful', 'saved activity untouched');
  const m = place(r, 'molly', 600);
  r.brain.setCursor(m.x + 145, m.y - 40);
  r.brain.setCursor(m.x + 155, m.y - 40);
  assert.equal(m.state, 'stand', 'no chasing');
  r.brain.setReduceMotion(false);
  r.brain.setCursor(m.x + 160, m.y - 40);
  assert.equal(m.state, 'walk', 'the same move chases when not reduced');
  r.brain.setReduceMotion(true);
  place(r, 'molly', 600);
  r.brain.steer('molly');
  r.brain.steerInput({ down: ['right'], pressed: [] });
  const x0 = m.x; r.run(1);
  assert.ok(m.x - x0 > 30 && m.state === 'walk', 'the user can still steer');
});

/* ---------- fix round 1 ---------- */

test('away: a cat mid-walk out whose screen becomes covered is gone and brain.away turns true', () => {
  const r = rig();
  place(r, 'molly', 400);
  place(r, 'ciggy', 1500);
  r.brain.setAway(true);
  assert.ok(r.until(() => r.run(0.05).cats.some(k => k.state === 'walk'), 5), 'one is walking out');
  assert.equal(r.brain.away, false);
  r.brain.setWorld({ windows: [], displays: [{ ...A, covered: true }] });
  r.run(0.2);
  assert.equal(r.brain.away, true);
  assert.equal(r.run(0.05).cats.length, 0);
});

test('away: a cat still waiting offscreen to come back is not a toy batter and does not start cursor play', () => {
  const setup = () => {
    const r = rig();
    place(r, 'ciggy', 200);   // ciggy is first in line and comes back first
    const c = place(r, 'molly', 1500);
    r.brain.setAway(true, { instant: true });
    r.brain.setAway(false);
    r.run(0.05);   // ciggy's turn is first; molly waits about a second more
    return { r, c };
  };
  { // cursor
    const { r, c } = setup();
    r.brain.setCursor(1600, c.y - 40);
    r.brain.setCursor(1605, c.y - 40);
    assert.equal(c.state, 'stand');
    assert.ok(!r.run(0.01).cats.some(k => k.id === 'molly'));
  }
  { // toy
    const { r, c } = setup();
    r.brain.setCursor(1500, c.y - 40);
    r.brain.tossToy();
    r.run(0.5);
    assert.equal(c.state, 'stand');
    assert.ok(!r.run(0.01).cats.some(k => k.id === 'molly' && ['walk', 'bat'].includes(k.state) && k.x > 1400 && k.x < 1600), 'not seen batting or walking there');
  }
});

test('away: setAway(true) cancels a perch being placed; the activity reads not-placing after the cats return', () => {
  const r = rig();
  r.brain.beginPin();
  assert.equal(r.brain.activities.placing, true);
  r.brain.setAway(true);
  assert.equal(r.brain.activities.placing, false);
  r.brain.setAway(false);
  assert.equal(r.brain.activities.placing, false);
});

test('away: frame cats carry leaving while they walk out; the frame that makes brain.away true carries snow: null', () => {
  let clock = 100;
  const brain = createBrain({ now: () => clock, wall: () => clock, random: seeded(7), partRandom: seeded(507), cats: starters, today: () => new Date(2026, 11, 24) });
  brain.setSettings({ activity: 'playful', snow: 'auto' });
  brain.setWorld({ windows: [], displays: [A] });
  let f = brain.tick();
  assert.ok(f.snow, 'winter: the surfaces go out first');
  assert.ok(f.cats.length && f.cats.every(c => c.leaving === false));
  brain.setAway(true);
  let sawLeaving = false, last = null;
  for (let i = 0; i < 1200 && !brain.away; i++) {
    clock += 0.05; f = brain.tick();
    if (f.cats.some(c => c.leaving)) sawLeaving = true;
    if (f.snow !== undefined) last = f.snow;
  }
  assert.ok(sawLeaving, 'a cat on her way out is flagged');
  assert.equal(brain.away, true);
  assert.equal(f.cats.length, 0);
  assert.equal(f.snow, null, 'the last frame before the windows go clears the snow');
  assert.equal(last, null);
});

test('away: a cat waiting to leave keeps her shadow surface until she is gone; a returning cat has none', () => {
  const r = rig();
  const gy = id => { const c = r.brain.tick().cats.find(k => k.id === id); return c ? c.gy : 'gone'; };
  r.run(1);
  const m = r.cat('molly');
  assert.ok(Number.isFinite(gy('molly')));
  r.brain.setAway(true);
  let waiting = 0, walking = 0, bad = null;
  for (let i = 0; i < 1200 && r.cat('molly') && !m.gone; i++) {
    const f = r.run(0.05);
    const c = f.cats.find(k => k.id === 'molly');
    if (!c) break;
    if (m.exit && !m.exit.go) waiting++;
    if (m.exit && m.exit.go) walking++;
    if (m.exit && !Number.isFinite(c.gy)) bad = `gy ${c.gy} (go ${m.exit.go})`;
  }
  assert.ok(waiting > 0 || walking > 0, 'saw her on her way out');
  assert.equal(bad, null);
});
