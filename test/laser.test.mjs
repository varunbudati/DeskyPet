import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createLaser } from '../src/renderer/logic/parts/laser.mjs';
import { create as createTreat } from '../src/renderer/logic/parts/treat.mjs';
import { create as createFriends } from '../src/renderer/logic/parts/friends.mjs';
import { create as createBird } from '../src/renderer/logic/parts/bird.mjs';
import { create as createPersonality } from '../src/renderer/logic/parts/personality.mjs';
import * as L from '../src/renderer/logic/laser.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { spriteHit } from '../src/renderer/logic/hit.mjs';
import { resolvePose } from '../src/renderer/logic/metrics.mjs';
import { SIZE, catScale } from '../src/renderer/logic/settings.mjs';
import { create as createDot } from '../src/renderer/extras/laser.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1920, y: 0, width: 2560, height: 1400 } };
const FLOOR = 1040;
const DOT_Y = FLOOR - 10;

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

// The laser part alone (balanced cats: no personality part unless asked for), on one or two displays.
function rig({ windows = [], displays = [A], seed = 7, parts = [createLaser], cats = starters, settings = {}, cursor = true } = {}) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats, partFactories: parts });
  brain.setSettings({ activity: 'playful', cursorPlay: false, cats: { pumpkin: { shown: false } }, ...settings });
  brain.setWorld({ windows, displays });
  const run = (s, each) => { for (let t = 0; t < s - 1e-9; t += 0.05) { clock += 0.05; const f = brain.tick(); each?.(f); } };
  // run with the pointer nudged to and fro around (x, y) every second, so the cats never get bored
  const runLive = (s, x, y, each) => { for (let t = 0; t < s - 1e-9; t += 0.05) { if (Math.round(t * 20) % 20 === 0) brain.setCursor(x + ((Math.round(t) % 2) ? 14 : 0), y); clock += 0.05; const f = brain.tick(); each?.(f); } };
  const cat = id => brain.cats.get(id);
  const put = (id, x, display = 1) => {
    const c = cat(id), f = brain.world.floors.find(f => f.id === display);
    Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state: 'sit', t0: clock, dur: 999, data: {}, eng: null });
    return c;
  };
  const putOn = (id, x, winId) => {
    const c = cat(id), w = brain.world.wins.get(winId);
    Object.assign(c, { x, y: w.top, surface: { type: 'ledge', id: winId, offset: x - w.left }, state: 'sit', t0: clock, dur: 999, data: {}, eng: null });
    return c;
  };
  const laser = () => brain.part('laser');
  const dot = (x, y = DOT_Y) => brain.setCursor(x, y);
  if (cursor) dot(900);
  return { brain, run, runLive, cat, put, putOn, laser, dot, now: () => clock };
}
const chasing = c => c.eng?.kind === 'laser';
const startAt = (r, x, y = DOT_Y) => { r.dot(x, y); assert.equal(r.laser().start(), true); };

/* ---------- the prototype's tests, rebuilt on the engagement core ---------- */

test('laser: a nearby cat crouches, then runs to the dot and bats at it, standing clear of it; one 700 px away does not come', () => {
  const r = rig();
  r.put('molly', 400); r.put('ciggy', 1700);
  startAt(r, 900);
  assert.deepEqual(r.brain.tick().laser, { x: 900, y: DOT_Y, display: 1 });
  r.run(0.4);
  assert.equal(r.cat('molly').state, 'loaf', 'the noticing crouch');
  assert.ok(chasing(r.cat('molly')));
  assert.ok(!chasing(r.cat('ciggy')), '800 px away: out of range');
  const stop = L.bodyBox('pixel', r.cat('molly').def, 'M', 1).half + L.GAP;
  const seen = new Set(); let minD = Infinity;
  r.run(7, () => { seen.add(r.cat('molly').state); minD = Math.min(minD, Math.abs(r.cat('molly').x - 900)); });
  assert.ok(seen.has('walk'), [...seen].join());
  assert.ok(seen.has('bat'), [...seen].join());
  assert.ok(minD >= stop - 1 && minD < stop + 30, `stopped ${minD} from the dot (clear space ${stop})`);
});

test('laser: a pounce is a short leap with a lift, and the cat is never out of the engagement while she does it', () => {
  const r = rig();
  r.put('molly', 560); r.put('ciggy', 1850);
  startAt(r, 900);
  r.run(0.8);
  let lift = 0, kinds = new Set();
  r.run(6, f => { lift = Math.max(lift, f.cats.find(c => c.id === 'molly').lift || 0); kinds.add(r.cat('molly').eng?.kind); });
  assert.ok(lift > 3, `she lifted ${lift}`);
  assert.deepEqual([...kinds], ['laser']);
});

test('laser: cats lose interest after the dot stands still for 8 s, and come back when it moves', () => {
  const r = rig();
  r.put('molly', 500); r.put('ciggy', 600);
  startAt(r, 520);
  r.run(2);
  assert.ok(chasing(r.cat('molly')));
  r.run(5.5);
  assert.ok(chasing(r.cat('molly')), 'still interested at 7.5 s');
  r.run(1);
  assert.ok(!chasing(r.cat('molly')) && !chasing(r.cat('ciggy')), 'bored after 8 s');
  assert.ok(r.brain.tick().laser, 'the dot is still there while the session lasts');
  assert.equal(r.laser().on, true);
  r.run(3);
  assert.ok(!chasing(r.cat('molly')), 'bored cats are not re-alerted by a still dot');
  r.dot(1000);
  r.run(0.5);
  assert.ok(chasing(r.cat('molly')), 'moving the dot wakes interest');
});

test('laser: turning it off ends it; a session ends by itself after two minutes', () => {
  const r = rig();
  r.put('molly', 500);
  startAt(r, 700);
  r.run(1);
  assert.ok(chasing(r.cat('molly')));
  assert.equal(r.laser().stop(), true);
  assert.ok(!r.brain.tick().laser);
  assert.equal(r.brain.activities.laser, false);
  assert.ok(!chasing(r.cat('molly')));
  assert.ok(Number.isFinite(r.cat('molly').dur), 'released into a finite rest');
  r.dot(900);
  r.run(3);
  assert.ok(!chasing(r.cat('molly')), 'off: the dot moving wakes nobody');

  assert.equal(r.laser().start(), true);
  let y = 0, peak = 0;
  const t0 = r.now();
  r.run(125, f => { r.dot(600 + (y++ % 2) * 40); if (f.laser) peak = Math.max(peak, r.now() - t0); });
  assert.ok(!r.brain.tick().laser);
  assert.equal(r.brain.activities.laser, false);
  assert.ok(peak >= 119 && peak <= 123, `lasted ${peak} s`);
});

test('laser: a dot on a window top draws a cat up onto it, and a dot back on the floor brings her down', () => {
  const r = rig({ windows: [{ id: 'w', left: 600, top: 700, right: 1300, bottom: 1000 }] });
  r.put('molly', 300); r.put('ciggy', 1850);
  startAt(r, 1000, 700);
  const seen = new Set();
  r.runLive(22, 1000, 700, () => seen.add(r.cat('molly').surface.type));
  assert.ok(seen.has('ledge'), [...seen].join());
  assert.equal(r.cat('molly').surface.type, 'ledge');
  r.dot(1500, DOT_Y);
  seen.clear();
  r.runLive(14, 1500, DOT_Y, () => seen.add(r.cat('molly').surface.type));
  assert.equal(r.cat('molly').surface.type, 'floor', 'she came down for a dot on the floor');
  assert.ok(Math.abs(r.cat('molly').x - 1500) < 260);
});

test('laser: no dot without a pointer, and none once switched off or while settled', () => {
  const r = rig({ cursor: false });
  assert.equal(r.laser().start(), false);
  assert.ok(!r.brain.tick().laser);
});

/* ---------- the brief's tests ---------- */

test('laser: steered, held, gone and sleeping cats never chase', () => {
  const r = rig({ seed: 11 });
  r.put('molly', 500); r.put('ciggy', 700);
  r.brain.input({ type: 'grab', id: 'molly' });
  assert.equal(r.cat('molly').state, 'held');
  startAt(r, 900);
  r.run(4);
  assert.ok(!chasing(r.cat('molly')), 'held');
  assert.ok(chasing(r.cat('ciggy')));
  r.brain.input({ type: 'release' });
  r.laser().stop();

  const g = rig({ seed: 12 });
  g.put('molly', 500); g.put('ciggy', 700);
  g.cat('molly').gone = true;
  startAt(g, 900);
  g.run(3);
  assert.ok(!chasing(g.cat('molly')), 'gone');

  const s = rig({ seed: 13 });
  s.put('molly', 500); s.put('ciggy', 700);
  const clock = s.now();
  Object.assign(s.cat('molly'), { state: 'sleep', dur: 9999, t0: clock, eng: { kind: 'bed', t0: clock, partner: null, max: Infinity } });
  Object.assign(s.cat('ciggy'), { state: 'sleep', dur: 9999, t0: clock, eng: { kind: 'idlesleep', t0: clock, partner: null, max: Infinity } });
  startAt(s, 900);
  s.run(4);
  assert.equal(s.cat('molly').eng.kind, 'bed'); assert.equal(s.cat('ciggy').eng.kind, 'idlesleep');
  assert.equal(s.cat('molly').state, 'sleep'); assert.equal(s.cat('ciggy').state, 'sleep');

  const w = rig({ seed: 14 });
  w.put('molly', 500); w.put('ciggy', 700);
  Object.assign(w.cat('molly'), { state: 'sleep', dur: 9999, data: {} });
  w.cat('ciggy').state = 'cuddle';
  startAt(w, 900);
  w.run(3);
  assert.ok(!chasing(w.cat('molly')) && !chasing(w.cat('ciggy')), 'asleep or cuddling cats ignore it');
});

test('laser: starting steering ends the session and starting the laser stops no steering (refused while steering)', () => {
  const r = rig();
  r.put('molly', 500); r.put('ciggy', 700);
  startAt(r, 900);
  r.run(1);
  assert.ok(chasing(r.cat('molly')));
  r.brain.steer('molly');
  r.run(0.1);
  assert.equal(r.laser().on, false, 'steering began: the session is over');
  assert.equal(r.brain.activities.laser, false);
  assert.ok(!r.brain.tick().laser);
  assert.ok(!chasing(r.cat('molly')) && !chasing(r.cat('ciggy')));
  assert.equal(r.laser().start(), false, 'refused while steering');
  assert.equal(r.brain.activities.laserAvailable, false, 'the tray item is disabled');
  assert.equal(r.brain.steering, 'molly', 'the laser stopped no steering');
  r.brain.steer(null);
  assert.equal(r.laser().available(), true);
  assert.equal(r.laser().start(), true);
});

test('laser: reduce motion shows the dot, nobody chases', () => {
  const r = rig();
  r.put('molly', 500); r.put('ciggy', 700);
  r.brain.setReduceMotion(true);
  startAt(r, 900);
  const x0 = r.cat('molly').x;
  r.run(5);
  assert.ok(r.brain.tick().laser, 'the dot is drawn');
  assert.ok(!chasing(r.cat('molly')) && !chasing(r.cat('ciggy')));
  assert.equal(r.cat('molly').x, x0);
  // switched on mid-chase: the chase ends, the dot stays
  const q = rig();
  q.put('molly', 500); q.put('ciggy', 1850);
  startAt(q, 900);
  q.run(1);
  assert.ok(chasing(q.cat('molly')));
  q.brain.setReduceMotion(true);
  q.run(0.2);
  assert.ok(!chasing(q.cat('molly')));
  assert.ok(q.brain.tick().laser);
  assert.equal(q.brain.activities.laser, true);
});

test('laser: pause, away, hide, calm end the session and clear the checkbox', () => {
  const cases = {
    pause: r => r.brain.setSettings({ paused: true }),
    away: r => r.brain.setAway(true),
    hide: r => r.brain.setAway(true, { instant: true }),
    calm: r => r.brain.toggleQuiet(),
  };
  for (const [name, act] of Object.entries(cases)) {
    const r = rig({ seed: 20 });
    r.put('molly', 500); r.put('ciggy', 700);
    startAt(r, 900);
    r.run(1);
    assert.equal(r.brain.activities.laser, true, name);
    act(r);
    const f = r.brain.tick();
    assert.equal(r.brain.activities.laser, false, `${name}: the checkbox clears`);
    assert.ok(!f.laser, `${name}: no dot in the next frame`);
    assert.equal(r.laser().on, false, name);
    for (const c of r.brain.cats.values()) assert.ok(!chasing(c), `${name}: ${c.id} is released`);
    assert.equal(r.laser().start(), false, `${name}: refused while it holds`);
    assert.equal(r.brain.activities.laserAvailable, false, `${name}: the tray item is disabled`);
  }
  // pause and calm lift: it can start again
  const p = rig();
  p.brain.setSettings({ paused: true }); assert.equal(p.laser().start(), false);
  p.brain.setSettings({ paused: false }); assert.equal(p.laser().start(), true);
  const q = rig();
  q.brain.toggleQuiet(); assert.equal(q.laser().start(), false);
  q.brain.toggleQuiet(); assert.equal(q.laser().start(), true);
});

test('laser: no cursor (tracker unknown) refuses to start', () => {
  const r = rig({ cursor: false });
  assert.equal(r.laser().available(), false);
  assert.equal(r.brain.activities.laserAvailable, false);
  assert.equal(r.laser().start(), false);
  assert.equal(r.brain.activities.laser, false);
  r.dot(500);
  assert.equal(r.brain.activities.laserAvailable, true, 'the first pointer sample enables it');
  assert.equal(r.laser().start(), true);
});

test('laser: cats on another display ignore it, the dot belongs to the pointer\'s display', () => {
  const r = rig({ displays: [A, B] });
  r.put('molly', 500, 1); r.put('ciggy', 2800, 2);
  startAt(r, 900);
  assert.equal(r.brain.tick().laser.display, 1);
  r.run(4);
  assert.ok(chasing(r.cat('molly')));
  assert.ok(!chasing(r.cat('ciggy')), 'her screen has no dot');
  assert.equal(r.cat('ciggy').x, 2800);
  r.dot(2500, 1400 - 10);
  r.run(0.1);
  assert.equal(r.brain.tick().laser.display, 2, 'the dot moved to the other screen');
  r.run(3);
  assert.ok(chasing(r.cat('ciggy')));
  assert.ok(!chasing(r.cat('molly')), 'now molly\'s screen has none');
});

test('laser: impossible leap is not attempted (dot high above a ledge out of reach)', () => {
  const seen = (windows, dotAt, start) => {
    const r = rig({ windows });
    r.put('molly', start); r.put('ciggy', 1850);
    startAt(r, ...dotAt);
    const states = new Set(), surfaces = new Set();
    r.runLive(18, dotAt[0], dotAt[1], () => { states.add(r.cat('molly').state); surfaces.add(r.cat('molly').surface.type); });
    return { states, surfaces, r };
  };
  // a window top 540 px up whose sides do not reach the floor: no hop, no climb, a leap beyond the cap
  let o = seen([{ id: 'hi', left: 600, top: 500, right: 1300, bottom: 700 }], [1000, 500], 400);
  assert.ok(!o.states.has('jump') && !o.states.has('climb'), [...o.states].join());
  assert.deepEqual([...o.surfaces], ['floor']);
  assert.ok(chasing(o.r.cat('molly')), 'she watches from the floor');
  // the dot 300 px above a window top: it is not "on" it, so she does not go up (and does not leap at the air)
  o = seen([{ id: 'w', left: 600, top: 700, right: 1300, bottom: 1000 }], [1000, 400], 400);
  assert.ok(!o.states.has('jump') && !o.states.has('climb'), [...o.states].join());
  assert.deepEqual([...o.surfaces], ['floor']);
  // a dot in a window's title bar (30 px under its top) is not on the top either
  o = seen([{ id: 'w', left: 600, top: 300, right: 1300, bottom: 1000 }], [900, 330], 400);
  assert.ok(!o.states.has('jump') && !o.states.has('climb'), [...o.states].join());
  assert.deepEqual([...o.surfaces], ['floor']);
  // crossPlan: the limits in numbers
  const cat = { x: 300, y: 1040 };
  assert.equal(L.crossPlan({ cat, tgY: 800, landX: 500, climb: null }).method, 'hop');
  assert.equal(L.crossPlan({ cat, tgY: 700, landX: 500, climb: null }).method, 'leap');
  assert.equal(L.crossPlan({ cat, tgY: 700, landX: 500, climb: { via: {} } }).method, 'climb');
  assert.equal(L.crossPlan({ cat, tgY: 500, landX: 500, climb: null }), null);
  assert.equal(L.crossPlan({ cat, tgY: 700, landX: 1200, climb: null }), null);
});

test('laser: a window top the dot sits on is reached by a climb or a hop the planner allows', () => {
  const r = rig({ windows: [{ id: 'w', left: 600, top: 760, right: 1300, bottom: 1000 }] });   // 280 up: within a hop
  r.put('molly', 560); r.put('ciggy', 1850);
  startAt(r, 1000, 760);
  const states = new Set();
  r.runLive(10, 1000, 760, () => states.add(r.cat('molly').state));
  assert.equal(r.cat('molly').surface.type, 'ledge');
  assert.ok(states.has('jump'));
});

test('laser: play pair is broken, partner finite', () => {
  const r = rig({ parts: [createFriends, createLaser], settings: { bonds: { 'ciggy+molly': 90 } } });
  r.put('molly', 700); r.put('ciggy', 800);
  r.run(0.1);
  const play = r.brain.part('play');
  assert.equal(play.playTogether('molly', 'ciggy'), true);
  r.run(0.5);
  assert.equal(r.cat('molly').eng?.kind, 'play');
  startAt(r, 1200);
  r.run(0.3);
  for (const c of r.brain.cats.values()) {
    assert.notEqual(c.eng?.kind, 'play', `${c.id} is out of the fight`);
    assert.ok(Number.isFinite(c.dur), `${c.id} has a finite state`);
  }
  assert.ok(chasing(r.cat('molly')) || chasing(r.cat('ciggy')));
  assert.deepEqual(invariants(r.brain.cats, {}), []);
  // the partner of a cat that goes to the dot is released finite even when she is not in range
  const q = rig({ parts: [createFriends, createLaser], settings: { bonds: { 'ciggy+molly': 90 } } });
  q.put('molly', 1000); q.put('ciggy', 1100);
  q.run(0.1);
  q.brain.part('play').playTogether('molly', 'ciggy');
  q.run(0.5);
  assert.equal(q.cat('ciggy').eng?.kind, 'play');
  q.cat('ciggy').eng.max = Infinity;
  startAt(q, 1600);
  q.run(4);
  assert.deepEqual(invariants(q.brain.cats, {}), []);
});

test('laser: bird leaves and no bird spawns while on', () => {
  const r = rig({ parts: [createBird, createLaser], seed: 5, cursor: false });   // no pointer yet: a pointer near the perch would send the bird off by itself
  r.put('ciggy', 300); r.put('molly', 450);
  r.cat('ciggy').eng = null;
  const bird = () => r.brain.part('birdwatch');
  assert.equal(bird().call({ nearCat: 'ciggy' }), true);
  r.run(3.5);
  assert.equal(bird().bird.phase, 'perch');
  startAt(r, 1100);
  r.run(0.7);
  assert.ok(chasing(r.cat('molly')) || chasing(r.cat('ciggy')));
  assert.equal(bird().bird?.phase ?? 'out', 'out', 'the bird is sent off');
  assert.equal(bird().bird?.why ?? 'laser', 'laser');
  assert.equal(bird().call(), false, 'no bird spawns while a cat is on the dot');
  r.laser().stop();
  r.run(2);
  assert.equal(bird().call({ nearCat: 'ciggy' }), true, 'after the session a bird may come again');
});

test('laser: dot is never in the hit path', () => {
  const strip = f => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  const extra = strip('../src/renderer/extras/laser.mjs');
  assert.ok(/pointerEvents: 'none'/.test(extra), 'the dot element ignores the pointer');
  assert.ok(!/hitTest|\.hit\b|addEventListener|onclick|pointerdown|mousedown/.test(extra), 'no hit or event handling of its own');
  const overlay = strip('../src/renderer/overlay.mjs');
  assert.ok(!/laser/i.test(overlay), 'the overlay knows nothing of the dot: its hit path is cat sprites and the toy');
  const catAt = /function catAt[\s\S]*?\r?\n}\r?\n/.exec(overlay)[0];
  assert.ok(!/laser|dot/i.test(catAt));
  // and a pointer exactly on the dot hits no sprite but a cat's: with no cat there, nothing is hit
  const r = rig();
  r.put('molly', 200); r.put('ciggy', 300);
  startAt(r, 1500);
  const f = r.brain.tick();
  assert.equal(f.cats.some(c => spriteHit({ left: c.x - 96, top: c.y - 135, width: 192, height: 144, cssHeight: 144, flip: false, hitTest: () => true }, 1500, DOT_Y)), false);
});

/* ---------- more: where cats stand, personalities, rate, the frame ---------- */

// A click at the pointer must never land on a cat. Each cat's picture is placed as the overlay places it (pixel: 64 x 48 logical px with the
// feet at (32, 45); photo: as wide as 2.5 x its height, centred), and the overlay's own hit arithmetic (spriteHit) is asked with a solid picture
// (the worst case: every pixel opaque) at the pointer.
function pictureHits(brain, f, x, y, look, size) {
  for (const c of f.cats) {
    const lift = c.lift || 0, def = brain.cats.get(c.id).def;
    let sprite;
    if (look === 'photo' && def.photos) {
      const h = resolvePose(def.photos, c.pose, c.pick).h * SIZE[size].photo;
      sprite = { left: Math.round(c.x - 1.25 * h), top: Math.round(c.y - h - lift), width: 2.5 * h, height: h, cssHeight: h };
    } else {
      const sc = catScale(size);
      sprite = { left: Math.round(c.x - 32 * sc), top: Math.round(c.y - 45 * sc - lift), width: 64 * sc, height: 34 * sc, cssHeight: 48 * sc };
    }
    if (spriteHit({ flip: false, hitTest: () => true, ...sprite }, x, y, 0)) return c.id;
  }
  return null;
}

test('laser: a click at the pointer never lands on a cat (real hit arithmetic, every look and size, cats parked beside the dot)', () => {
  for (const look of ['pixel', 'photo']) for (const size of ['S', 'M', 'L']) {
    const r = rig({ settings: { look, size }, seed: 31 });
    r.put('molly', 420); r.put('ciggy', 560);
    startAt(r, 900);
    let worst = Infinity;
    for (const x of [900, 1300, 700, 1100]) {
      r.dot(x);
      r.run(1.6);                         // the cats settle (a flick onto a cat is given a moment to be walked away from)
      r.run(4, f => { const hit = pictureHits(r.brain, f, x, DOT_Y, look, size); assert.equal(hit, null, `${look} ${size}: ${hit} under the pointer at ${x}: ${[...r.brain.cats.values()].map(c => c.id + ':' + c.state + '@' + Math.round(c.x)).join(' ')} t=${(r.now() - 100).toFixed(2)}`); for (const c of r.brain.cats.values()) worst = Math.min(worst, Math.abs(c.x - x)); });
    }
    assert.ok(worst > 60, `${look} ${size}: the nearest a cat came was ${worst}`);
    assert.ok([...r.brain.cats.values()].some(chasing), `${look} ${size}: somebody was chasing`);
  }
});

test('laser: a cat between the pointer and a screen edge stands on the other side or leaves; never under the pointer', () => {
  const stopOf = r => L.bodyBox('pixel', r.cat('molly').def, 'M', 1).half + L.GAP;
  const check = (name, r, x, y, ids, secs = 6, far = true) => {
    startAt(r, x, y);
    r.runLive(1.5, x, y);
    r.runLive(secs, x, y, f => {
      const hit = pictureHits(r.brain, f, r.laser().dot.x, r.laser().dot.y, 'pixel', 'M');
      if (r.now() - 100 > 3) assert.equal(hit, null, `${name}: ${hit} under the pointer`);
    });
    if (far) for (const id of ids) assert.ok(Math.abs(r.cat(id).x - r.laser().dot.x) >= stopOf(r) - 2, `${name}: ${id} at ${r.cat(id).x}`);
  };
  const left = rig({ seed: 51 });  left.put('molly', 5); left.put('ciggy', 1850);
  check('left edge', left, 10, DOT_Y, ['molly']);
  const right = rig({ seed: 52 }); right.put('molly', 1915); right.put('ciggy', 200);
  check('right edge', right, 1900, DOT_Y, ['molly']);
  // a window top with room for her on neither side of the pointer
  const win = { id: 'w', left: 600, top: 700, right: 800, bottom: 1000 };   // 200 px (the narrowest window there is): less than 2 x 112
  const led = rig({ windows: [win], seed: 53 }); led.put('ciggy', 1850); led.putOn('molly', 650, 'w');
  check('short ledge', led, 700, 700, ['molly'], 8, false);   // too short to stand clear on: not a target, she is on the floor under a high dot
  // the probe from the review: no standX place on either side is null, and she is told to go
  const box = L.bodyBox('pixel', starters[0], 'M', 1);
  assert.ok(L.standX({ dotX: 10, dotY: DOT_Y, x: 5, span: { x0: 0, x1: 1920 }, hw: 54, surfaceY: FLOOR, box, gap: 60 }) > 100, 'the other side');
  assert.equal(L.standX({ dotX: 80, dotY: DOT_Y, x: 60, span: { x0: 0, x1: 160 }, hw: 54, surfaceY: FLOOR, box, gap: 60 }), null);
});

test('laser: a pointer moved onto a resting chaser clears her within 2 ticks (no sprite under the pointer by the next frame)', () => {
  for (const look of ['pixel', 'photo']) {
    const r = rig({ settings: { look }, seed: 61 });
    r.put('molly', 500); r.put('ciggy', 1850);
    startAt(r, 900);
    r.runLive(8, 900, DOT_Y);
    const m = r.cat('molly');
    assert.ok(chasing(m) && Math.abs(m.x - 900) > 90);
    const onto = m.x + 6;
    r.dot(onto);                 // flicked onto her
    r.run(0.05); r.run(0.05);    // two ticks
    const mf = r.brain.tick().cats.find(c => c.id === 'molly');
    assert.ok(mf.lift > 0, `she is already skittering clear (lifted): ${m.state} x=${m.x} on=${onto} lift=${mf.lift} eng=${m.eng?.kind}`);
    r.runLive(0.3, onto, DOT_Y);
    assert.equal(pictureHits(r.brain, r.brain.tick(), onto, DOT_Y, look, 'M'), null, `${look}: clear within 0.3 s`);
    assert.ok(Math.abs(m.x - onto) >= L.bodyBox(look, m.def, 'M', 1).half + L.GAP - 8);
  }
});

test('laser: a short surface with the pointer in the middle: she never ends a step under it (hops down; leaves a narrow screen)', () => {
  // a 230 px window top (room for her on neither side of a pointer in its middle)
  const win = { id: 'w', left: 600, top: 700, right: 830, bottom: 1000 };
  const r = rig({ windows: [win], seed: 71 });
  r.put('ciggy', 1850); r.putOn('molly', 700, 'w');
  startAt(r, 715, 700);
  let underAfter = 0;
  r.runLive(6, 715, 700, f => { if (r.now() - 100 > 1.5 && pictureHits(r.brain, f, 715, 700, 'pixel', 'M')) underAfter++; });
  assert.equal(underAfter, 0, 'never under the pointer after the first step');
  assert.equal(r.cat('molly').surface.type, 'floor', 'she hopped down beside the window');
  assert.ok(Number.isFinite(r.cat('molly').dur));
  // a screen narrower than 2 x her stop distance, with another screen beside it: she walks over to it
  const N = { id: 1, bounds: { x: 0, y: 0, width: 260, height: 1080 }, work: { x: 0, y: 0, width: 260, height: 1040 } };
  const q = rig({ displays: [N, { ...B, id: 2 }], seed: 72 });
  q.put('molly', 130, 1); q.put('ciggy', 3000, 2);
  startAt(q, 130, 1030);
  let under = 0;
  q.runLive(10, 130, 1030, f => { if (q.now() - 100 > 4 && pictureHits(q.brain, f, 130, 1030, 'pixel', 'M')) under++; });
  assert.equal(under, 0);
  assert.equal(q.cat('molly').surface.type === 'floor' && q.cat('molly').surface.id, 2, 'she went over to the other screen');
});

test('laser: a pointer moved onto an idle cat while the laser is on clears her as fast as a chaser', () => {
  for (const look of ['pixel', 'photo']) {
    const r = rig({ settings: { look }, seed: 81 });
    r.put('molly', 500); r.put('ciggy', 1850);
    r.dot(900);
    assert.equal(r.laser().start(), true);
    const onto = 506;
    r.dot(onto);                     // before she has noticed anything: she is sitting, no engagement
    r.run(0.05); r.run(0.05);
    const mf = r.brain.tick().cats.find(c => c.id === 'molly');
    assert.ok(mf.lift > 0, `${look}: skittering at once (${r.cat('molly').state} lift=${mf.lift})`);
    r.runLive(0.3, onto, DOT_Y);
    assert.equal(pictureHits(r.brain, r.brain.tick(), onto, DOT_Y, look, 'M'), null, `${look}: clear within 0.3 s`);
  }
});

test('laser: a pointer moved onto a cat sends her back at once, and two cats do not take the same place', () => {
  const r = rig({ seed: 41 });
  r.put('molly', 600); r.put('ciggy', 640);
  startAt(r, 1500);
  r.run(8);
  const stop = L.bodyBox('pixel', r.cat('molly').def, 'M', 1).half + L.GAP;
  const m = r.cat('molly').x, c = r.cat('ciggy').x;
  assert.ok(Math.abs(m - c) > 20, `the cats are ${Math.abs(m - c)} apart`);
  assert.ok(Math.min(1500 - m, 1500 - c) >= stop - 1);
  r.dot(r.cat('molly').x + 4);             // the user moves the pointer onto her
  r.run(2.5);
  const d = Math.abs(r.cat('molly').x - r.laser().dot.x);
  assert.ok(d >= stop - 1, `she backed off to ${d}`);
});

test('laser: a high dot with no window: they gather under it and gaze', () => {
  const r = rig();
  r.put('molly', 300); r.put('ciggy', 400);
  startAt(r, 1000, 300);
  r.runLive(14, 1000, 300);
  for (const id of ['molly', 'ciggy']) {
    assert.ok(Math.abs(r.cat(id).x - 1000) < 150, `${id} at ${r.cat(id).x}`);
    assert.equal(r.cat(id).surface.type, 'floor');
  }
  assert.ok(Math.abs(r.cat('molly').x - r.cat('ciggy').x) > 20);
  const states = new Set();
  r.run(3, () => states.add(r.cat('molly').state));
  assert.ok(!states.has('bat'), 'out of reach: they gaze, they do not bat');
});

test('laser: a shy cat watches instead of chasing; a lazy one notices less; balanced always', () => {
  const withPersonality = p => starters.map(c => ({ ...c, traits: { ...c.traits, personality: p } }));
  const shy = rig({ parts: [createPersonality, createLaser], cats: withPersonality('shy'), seed: 3 });
  shy.put('molly', 500); shy.put('ciggy', 1850);
  startAt(shy, 900);
  const x0 = shy.cat('molly').x;
  shy.run(5);
  assert.ok(chasing(shy.cat('molly')), 'she is on it (crouch, then watch)');
  assert.ok(Math.abs(shy.cat('molly').x - x0) < 5, `she did not come (${shy.cat('molly').x - x0})`);
  assert.ok(['stand', 'loaf'].includes(shy.cat('molly').state));
  let noticed = 0, trials = 40;
  for (let s = 0; s < trials; s++) {
    const lazy = rig({ parts: [createPersonality, createLaser], cats: withPersonality('lazy'), seed: 100 + s });
    lazy.put('molly', 500); lazy.put('ciggy', 1850);
    startAt(lazy, 900);
    lazy.run(0.4);
    if (chasing(lazy.cat('molly'))) noticed++;
  }
  assert.ok(noticed > 3 && noticed < trials - 3, `lazy cats noticed ${noticed}/${trials} in the first checks`);
  const bal = rig({ parts: [createPersonality, createLaser], cats: withPersonality('balanced'), seed: 9 });
  bal.put('molly', 500); bal.put('ciggy', 1850);
  startAt(bal, 900);
  bal.run(0.4);
  assert.ok(chasing(bal.cat('molly')));
});

test('laser: the frame carries the dot for the cursor\'s display only, absent when off; the brain keeps its moving rate only while the dot moves', () => {
  const r = rig({ displays: [A, B] });
  r.put('molly', 500, 1); r.put('ciggy', 2800, 2);
  assert.equal('laser' in r.brain.tick() && !!r.brain.tick().laser, false, 'absent before it is on');
  startAt(r, 2400, 1000);
  const f = r.brain.tick();
  assert.deepEqual(f.laser, { x: 2400, y: 1000, display: 2 });
  assert.equal(f.rate, 50, 'moving rate right after it starts');
  r.run(1.2);
  assert.equal(r.brain.tick().rate, 50);
  r.run(1);   // 2.2 s since the dot last moved: once the cats are quiet, the rate falls
  const isQuiet = () => [...r.brain.cats.values()].every(c => ['sit', 'loaf', 'stand', 'sleep'].includes(c.state));
  let waited = 0;
  while (!isQuiet() && waited < 30) { r.run(0.5); waited += 0.5; }   // she gets there, then sits
  assert.ok(isQuiet(), 'the cats settle once the dot stays still (not vacuous: the rate is checked below)');
  r.run(0.3);
  assert.equal(r.brain.tick().rate, 250, `rate ${r.brain.tick().rate} after ${waited + 2.2} s with the dot still and every cat quiet`);
  r.brain.setGovernor({ movingMs: 120, restMs: 400 });
  r.dot(2300, 1000);
  assert.equal(r.brain.tick().rate, 120, 'the governor\'s moving limit caps it');
});

test('laser: the rate returns to the rest rate within 2 s after the session ends', () => {
  const r = rig();
  r.put('molly', 700); r.put('ciggy', 1850);
  startAt(r, 900);
  for (let i = 0; i < 40; i++) { r.dot(900 + (i % 2) * 30); r.run(0.05); }
  r.laser().stop();
  r.run(0.2);
  assert.equal(r.brain.tick().rate, 50, 'the tail: one more quick frame so the dot is cleared');
  r.run(1.7);
  assert.equal(r.brain.tick().rate, 250);
});

test('laser: the tray flags: laser is the session, laserAvailable follows away, calm, steering and the pointer', () => {
  const r = rig({ cursor: false });
  assert.deepEqual({ ...r.brain.activities }, { placing: false, pinned: false, quiet: false, laser: false, laserAvailable: false, laserWhy: 'pointer' });
  r.dot(500);
  assert.equal(r.brain.activities.laserAvailable, true);
  assert.equal(r.brain.activities.laserWhy, null);
  assert.equal(r.laser().toggle(), true);
  assert.equal(r.brain.activities.laser, true);
  assert.equal(r.brain.activities.laserAvailable, true);
  assert.equal(r.laser().toggle(), false);
  assert.equal(r.brain.activities.laser, false);
  r.brain.setSettings({ paused: true }); assert.equal(r.brain.activities.laserWhy, 'paused');
  r.brain.setSettings({ paused: false }); r.brain.toggleQuiet(); assert.equal(r.brain.activities.laserWhy, 'calm');
  r.brain.toggleQuiet(); r.brain.steer('molly'); assert.equal(r.brain.activities.laserWhy, 'steering');
  r.brain.steer(null); r.brain.setAway(true, { instant: true }); assert.equal(r.brain.activities.laserWhy, 'away');
});

test('laser: the invariants hold through a messy session (grab, steer, pause, window drag, display block)', () => {
  const win = { id: 'w', left: 600, top: 700, right: 1300, bottom: 1000 };
  for (let seed = 1; seed <= 12; seed++) {
    const r = rig({ windows: [win], displays: [A, B], seed });
    r.put('molly', 300); r.put('ciggy', 1500);
    const ctx = {};
    const rng = seeded(seed * 7);
    startAt(r, 1000, 700);
    for (let i = 0; i < 400; i++) {
      r.run(0.1);
      const roll = rng();
      if (roll < 0.04) r.dot(300 + rng() * 1500, rng() < 0.5 ? 700 : DOT_Y);
      else if (roll < 0.05) r.brain.input({ type: i % 2 ? 'grab' : 'release', id: 'molly' });
      else if (roll < 0.055) r.brain.steer(i % 2 ? 'ciggy' : null);
      else if (roll < 0.06) r.brain.setWorld({ windows: [{ ...win, left: win.left + rng() * 300, right: win.right + rng() * 300 }], displays: [A, B] });
      else if (roll < 0.065) r.laser().toggle();
      else if (roll < 0.07) r.brain.setWorld({ windows: [win], displays: [A, { ...B, covered: rng() < 0.5 }] });
      assert.deepEqual(invariants(r.brain.cats, { steered: r.brain.steering, held: r.brain.held }), [], `seed ${seed} step ${i}`);
      for (const c of r.brain.cats.values()) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), `seed ${seed}: ${c.id} not finite`);
    }
  }
});

/* ---------- the dot, drawn (extras/laser.mjs) ---------- */

test('laser dot: follows the pointer feed at the overlay\'s rate, falls back to the frame, hides when off, never takes a click', () => {
  const made = [];
  globalThis.document = { createElement: () => { const el = { style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }; made.push(el); return el; } };
  globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
  try {
    let feed = null;
    const stage = { append() {} };
    const setStyle = (el, k, v) => { el.style[k] = v; };
    const x = createDot({ stage, api: { onCursor: cb => { feed = cb; } }, setStyle });
    const dot = made[0];
    assert.equal(dot.style.pointerEvents, 'none');
    assert.equal(dot.attrs['aria-hidden'], 'true');
    const origin = { x: 1920, y: 0 };
    x.draw({ laser: { x: 2020, y: 100, display: 2 } }, { origin });
    assert.equal(dot.style.display, '');
    assert.equal(dot.style.transform, 'translate(91px,91px)', 'the frame\'s place, with the dot centred on it');
    feed({ x: 500, y: 300 });
    assert.equal(dot.style.transform, 'translate(491px,291px)', 'the pointer feed moves it at once, before any new frame');
    feed({ x: 510, y: 305 });
    assert.equal(dot.style.transform, 'translate(501px,296px)');
    feed({ x: -1, y: -1 });
    assert.equal(dot.style.transform, 'translate(91px,91px)', 'the pointer is on another screen: the frame\'s place');
    feed({ x: 700, y: 700 });
    x.draw({ laser: { x: 2020, y: 100, display: 2 } }, { origin });
    assert.equal(dot.style.transform, 'translate(691px,691px)', 'a late frame does not drag it back');
    x.draw({}, { origin });
    assert.equal(dot.style.display, 'none');
    feed({ x: 720, y: 720 });
    assert.equal(dot.style.display, 'none', 'the feed alone shows nothing while the frame says off');
    x.draw({ laser: { x: 9000, y: 9000, display: 3 } }, { origin });
    feed({ x: -1, y: -1 });
    assert.equal(dot.style.display, 'none', 'far outside the screen: not drawn');
    x.dispose();
    assert.equal(dot.removed, true);
  } finally { delete globalThis.document; delete globalThis.innerWidth; delete globalThis.innerHeight; }
});

test('laser: a treat that is out refuses a programmatic start and the biscuit stays (t1-06)', () => {
  const r = rig({ parts: [createLaser, createTreat] });
  r.put('molly', 500); r.put('ciggy', 700); r.dot(900);
  assert.deepEqual(r.brain.part('treat').give(), { ok: true });
  assert.equal(r.laser().unavailable(), 'treat');
  assert.equal(r.laser().start(), false);
  r.run(1);
  assert.equal(r.brain.part('treat').out, true, 'the treat is still out');
  assert.equal(r.brain.activities.laserWhy, 'treat');
  assert.equal(r.brain.activities.laserAvailable, false);
  assert.equal(r.laser().on, false);
});

test('laser: steering and quiet time end the session in the same call, before any tick (L20)', () => {
  for (const [name, act] of [['steer', b => b.steer('molly')], ['quiet', b => b.toggleQuiet()]]) {
    const r = rig();
    r.put('molly', 500); r.put('ciggy', 700); startAt(r, 900); r.run(1);
    assert.ok(chasing(r.cat('molly')) || chasing(r.cat('ciggy')), name + ': somebody is chasing');
    act(r.brain);
    assert.equal(r.laser().on, false, name + ': session over with no tick');
    assert.ok(![...r.brain.cats.values()].some(chasing), name + ': nobody still chasing');
  }
});

// M size: she stands 112 px from the pointer and is 108 px wide. A 320 px window top ending at screen A's right edge, the pointer at 1800:
// room for one cat on its left (ciggy takes it), none for a second, none on the right.
const shortTop = (displays, seed) => {
  const win = { id: 'w', left: 1600, top: 700, right: 1920, bottom: 1000 };
  const r = rig({ windows: [win], displays, seed });
  r.putOn('ciggy', 1688, 'w'); r.put('molly', 50);
  startAt(r, 1800, 700);
  r.runLive(2, 1800, 700);                     // ciggy takes the place; molly is out of range
  assert.ok(chasing(r.cat('ciggy')));
  r.putOn('molly', 1830, 'w');                 // a second cat joins her on the short top
  return r;
};

test('laser: a cat with no room beside the pointer on a short window top never hops down onto a covered screen (L127)', () => {
  const r = shortTop([A, { ...B, covered: true }], 91);
  const places = new Set();
  r.runLive(6, 1800, 700, () => { const m = r.cat('molly'); places.add(m.surface.type === 'floor' ? 'floor ' + m.surface.id : m.surface.type); assert.ok(m.x < 1920, 'she stays on screen 1: ' + m.x); });
  assert.ok(!places.has('floor 2'), 'never on the covered screen: ' + [...places].join());
});

test('laser: the nospace walk-clear does not pick the place another chasing cat holds (L127)', () => {
  const r = shortTop([A, B], 91);
  const hw = 18 * catScale('M', 1);
  r.runLive(5, 1800, 700, () => {
    const m = r.cat('molly'), c = r.cat('ciggy');
    if (m.surface.type === 'ledge' && c.surface.type === 'ledge') assert.ok(Math.abs(m.x - c.x) >= hw * 2 * 0.9, `molly ${m.x} on ciggy ${c.x}`);
  });
});

test('laser: the skitter dash never carries a cat across the dot (L127)', () => {
  const r = rig({ seed: 93 });
  r.put('molly', 700); r.put('ciggy', 1850);
  startAt(r, 1200);
  r.runLive(3, 1200, DOT_Y);
  const m = r.cat('molly'), dx = m.x - 3;
  r.dot(dx);                          // the dot comes down on her, a little to her left
  const side = Math.sign(m.x - dx);
  for (let i = 0; i < 12; i++) { r.run(0.05); assert.equal(Math.sign(r.cat('molly').x - r.laser().dot.x) || side, side, `frame ${i}: she is across the dot at ${r.cat('molly').x}`); }
});

test('laser: a dash with no free place beside the dot walks her clear on her own side, and nothing teleports her (engine-1)', () => {
  // five cats on one floor: four chasers sit at the midpoints between the standX places (so all 8 are taken), the fifth has the dot land on her
  const clone = (c, id) => ({ ...c, id, name: id });
  const cats = [starters[0], starters[1], clone(starters[0], 'c3'), clone(starters[1], 'c4'), clone(starters[0], 'c5')];
  const r = rig({ seed: 95, cats, settings: { cats: { pumpkin: { shown: false }, c3: {}, c4: {}, c5: {} } } });
  const ids = cats.map(c => c.id), hw = 18 * catScale('M', 1);
  const box = L.bodyBox('pixel', starters[0], 'M', 1), stop = box.half + L.GAP, gap = hw * 1.2, DOT = 965;
  const mids = [DOT - (stop + gap / 2), DOT + (stop + gap / 2), DOT - (stop + 2.5 * gap), DOT + (stop + 2.5 * gap)];
  ids.slice(0, 4).forEach((id, i) => r.put(id, mids[i]));
  r.put(ids[4], 1800);
  startAt(r, DOT);
  r.run(0.1);
  for (const id of ids.slice(0, 4)) assert.ok(chasing(r.cat(id)), id + ' is chasing');
  const f = r.cat(ids[4]);
  Object.assign(f, { x: DOT + 5, state: 'sit', t0: r.now(), dur: 999, data: {}, eng: null });
  r.dot(DOT + 2);                       // the pointer comes down on her
  r.run(0.3);
  assert.equal(f.state, 'walk', 'she is walking away at once, not standing under the dot: ' + f.state);
  assert.ok(f.x >= r.laser().dot.x, 'on her own side of the dot: ' + f.x);
  let prev = f.x, worst = 0;
  r.runLive(6, DOT + 2, DOT_Y, () => { worst = Math.max(worst, Math.abs(f.x - prev)); prev = f.x; });
  assert.ok(worst <= 2 * hw, `no tick moved her more than 2*hw (${2 * hw}): ${worst}`);
});

