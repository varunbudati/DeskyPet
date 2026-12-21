import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { createFocus, clampMinutes, BREAK_MINUTES, FOCUS_PRESETS } from '../src/renderer/logic/focus.mjs';
import { create as createFocusPart } from '../src/renderer/logic/parts/focus.mjs';
import { create as createFriends } from '../src/renderer/logic/parts/friends.mjs';
import { create as createWindowplay } from '../src/renderer/logic/parts/windowplay.mjs';
import { create as createPresence } from '../src/renderer/logic/parts/presence.mjs';
import { create as createBird } from '../src/renderer/logic/parts/bird.mjs';
import { notifyBreak } from '../src/main/focusnote.mjs';
import { focusMenuItems, focusMenuEntry, focusTooltip } from '../src/main/focusmenu.mjs';
import { visibleRings, ringGradient } from '../src/renderer/extras/ring.mjs';
import { metrics } from '../src/renderer/logic/metrics.mjs';
import { normalizeSettings } from '../src/renderer/logic/settings.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { FOCUS_FIELD } from '../src/renderer/app/behaviours.mjs';
import { EXTRA_NAMES } from '../src/renderer/extras/index.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const third = { ...starters[0], id: 'pumpkin', name: 'Pumpkin' };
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

/* ---------- the pure timer ---------- */

const trig = (opts) => { let t = 0; const f = createFocus({ wall: () => t, ...opts }); return { f, at: s => { t = s; return f.tick(); } }; };

test('focus: idle until started; ends with one cue, then a 5 minute break, then idle', () => {
  const { f, at } = trig();
  assert.equal(f.phase, 'idle');
  f.start(25);
  assert.equal(f.phase, 'focus');
  assert.deepEqual(at(1499), []);
  assert.equal(f.minutesLeft, 1);
  assert.deepEqual(at(1500), ['focusEnd']);
  assert.equal(f.phase, 'break');
  assert.deepEqual(at(1501), [], 'the cue happens once');
  assert.deepEqual(at(1500 + 299), []);
  assert.deepEqual(at(1500 + 300), ['breakEnd']);
  assert.equal(f.phase, 'idle');
  assert.deepEqual(at(9999), []);
  assert.equal(BREAK_MINUTES, 5);
  assert.deepEqual([...FOCUS_PRESETS], [25, 50]);
});

test('focus: wall-clock timer freezes only while paused', () => {
  const { f, at } = trig();
  f.start(25);
  at(600);
  assert.equal(f.minutesLeft, 15);
  f.setPaused(true);
  assert.equal(f.paused, true);
  assert.deepEqual(at(5000), [], 'no end while paused');
  assert.equal(f.remaining, 900);
  f.setPaused(false);
  assert.deepEqual(at(5000 + 899), []);
  assert.deepEqual(at(5000 + 900), ['focusEnd']);
  // paused during the break freezes it too; a pause before any session does nothing
  const r = trig();
  r.f.setPaused(true); r.f.setPaused(false);
  r.f.start(1);
  r.at(60);
  r.f.setPaused(true);
  r.at(10000);
  r.f.setPaused(false);
  assert.equal(r.f.phase, 'break');
  assert.deepEqual(r.at(10000 + 299), []);
  assert.deepEqual(r.at(10000 + 300), ['breakEnd']);
});

test('focus: ending early gives no cue and no break; a session can be asked for without a break', () => {
  const { f, at } = trig();
  f.start(50);
  at(100);
  assert.equal(f.stop(), 'focus');
  assert.equal(f.phase, 'idle');
  assert.deepEqual(at(99999), []);
  assert.equal(f.stop(), null);
  f.start(25, { breakMinutes: 0 });
  assert.deepEqual(at(100000 + 1500), ['focusEnd']);
  assert.equal(f.phase, 'idle');
});

test('focus: custom length clamps 1..180 and bad values -> 40; a minute can be compressed for the sim', () => {
  assert.equal(clampMinutes(0), 1);
  assert.equal(clampMinutes(-5), 1);
  assert.equal(clampMinutes(9999), 180);
  assert.equal(clampMinutes(37.4), 37);
  assert.equal(clampMinutes('55'), 55);
  for (const bad of ['', '  ', 'abc', NaN, Infinity, null, undefined, {}, [], true]) assert.equal(clampMinutes(bad), 40, String(bad));
  // the saved setting goes the same way (and the Behaviours field offers the same range)
  assert.equal(normalizeSettings({ focusMinutes: 'x' }).focusMinutes, 40);
  assert.deepEqual([FOCUS_FIELD.min, FOCUS_FIELD.max, FOCUS_FIELD.default], [1, 180, 40]);
  const { f, at } = trig({ secondsPerMinute: 2 });
  f.start(25);
  assert.equal(f.total, 50);
  assert.deepEqual(at(50), ['focusEnd']);
  assert.deepEqual(at(50 + 10), ['breakEnd']);
});

/* ---------- the part in the brain ---------- */

// The focus part alone (plus any others a test names). clock = the brain's clock; wallT = the wall clock. `run` moves both; `lock` moves the wall only.
function rig({ displays = [A], windows = [], settings = {}, seed = 7, parts = [], cats = starters, cursor = [900, 700], partRandom = seeded(seed + 2) } = {}) {
  let clock = 100, wallT = 5000, api = null;
  const events = [];
  const grab = a => { api = a; return null; };
  const brain = createBrain({ now: () => clock, wall: () => wallT, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom,
    cats, partFactories: [grab, ...parts, createFocusPart] });
  brain.setSettings({ activity: 'normal', ...settings });
  brain.setWorld({ windows, displays });
  if (cursor) brain.setCursor(cursor[0], cursor[1]);
  brain.onFocus(e => events.push(e));
  let frame = null;
  const run = (seconds, step = 0.1, each) => { for (let t = 0; t < seconds - 1e-9; t += step) { clock += step; wallT += step; frame = brain.tick(); if (each) each(frame); } return frame; };
  const lock = seconds => { wallT += seconds; };   // the PC was locked: the wall clock moves, the brain's clock does not
  const cat = id => brain.cats.get(id);
  const states = () => [...brain.cats.values()].map(c => c.state);
  return { brain, run, lock, events, cat, states, api: () => api, frame: () => frame, now: () => clock, wall: () => wallT };
}
const sleepers = r => [...r.brain.cats.values()].filter(c => c.state === 'sleep');

test('focus: the cats walk to the left edge of their screen and sleep side by side, no roaming, play or toy; a ring shows', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.brain.tossToy();
  assert.equal(r.brain.tick().toy, null, 'no toy during focus');
  r.run(90);
  const cats = [...r.brain.cats.values()];
  assert.ok(cats.every(c => c.state === 'sleep'), r.states().join());
  const floor = r.brain.world.floors[0];
  assert.ok(cats.every(c => c.x < floor.x0 + 400), `all near the left edge: ${cats.map(c => Math.round(c.x))}`);
  const xs = cats.map(c => Math.round(c.x));
  assert.equal(new Set(xs).size, cats.length, 'side by side, not on top of each other');
  r.run(300);
  assert.deepEqual(cats.map(c => Math.round(c.x)), xs, 'they do not roam');
  r.brain.setCursor(xs[0] + 60, cats[0].y - 20); r.brain.setCursor(xs[0] + 90, cats[0].y - 20);
  r.run(2);
  assert.ok(cats.every(c => c.state === 'sleep'), 'no cursor play');
  const f = r.frame().focus;
  assert.ok(f && f.frac > 0.5 && f.frac < 1 && f.minutes >= 18 && f.minutes <= 25, 'a ring shows the time left');
  assert.equal(f.rings.length, 1);
  assert.deepEqual(invariants(cats, { calm: true, steered: null, held: null }), []);
});

test('focus: at the end they stretch, the cat nearest the cursor walks to the middle and sits facing it, once, with one event', () => {
  const r = rig({ cursor: [1500, 700] });
  r.brain.startFocus(25);
  r.run(90);
  r.lock(1500 - 90);
  r.run(0.1);
  assert.deepEqual(r.events.map(e => e.type), ['focusEnd']);
  assert.equal(r.events[0].cue, true);
  assert.ok(r.states().every(s => s === 'stretch'), r.states().join());
  assert.equal(r.frame().focus ?? null, null, 'the ring is gone');
  r.run(40);
  const cued = [...r.brain.cats.values()].filter(c => c.state === 'sit' && c.data.cue);
  assert.equal(cued.length, 1, 'exactly one cat sits for the cue');
  const c = cued[0], f = r.brain.world.floors[0];
  assert.ok(Math.abs(c.x - (f.x0 + f.x1) / 2) < 120, `near the middle, was ${c.x}`);
  assert.equal(c.facing, 1, 'looking toward the cursor (it is to her right)');
  r.run(120);
  assert.deepEqual(r.events.map(e => e.type), ['focusEnd'], 'the cue is not repeated');
  assert.equal(r.brain.focus.state, 'break');
});

test('focus: cue happens once, cat nearest the cursor, none out = no cue', () => {
  // the cat nearest the cursor: put the cursor over the right cat, both ways round
  for (const [near, far] of [['molly', 'ciggy'], ['ciggy', 'molly']]) {
    const r = rig({ cursor: null });
    r.brain.startFocus(25);
    r.run(90);
    r.brain.setCursor(r.cat(near).x + 5, r.cat(near).y - 10);
    r.lock(1500);
    r.run(0.1);
    assert.equal(r.cat(near).data.cue, true, `${near} is the cue cat`);
    assert.notEqual(r.cat(far).data.cue, true);
  }
  // none out: every cat away when it ends = an event with no cue, and nobody sits for it afterwards
  const g = rig();
  g.brain.startFocus(25);
  g.run(90);
  g.brain.setAway(true, { instant: true });
  g.lock(1600);
  g.brain.pollFocus();   // the app is idle while they are away: main polls the timer on its own
  assert.deepEqual(g.events.map(e => [e.type, e.cue]), [['focusEnd', false]]);
  g.brain.setAway(false);
  g.run(60);
  assert.ok([...g.brain.cats.values()].every(c => !c.data.cue), 'no cue when they come back');
  // a cat that is steered is not the cue cat
  const s = rig({ cursor: null });
  s.brain.startFocus(25);
  s.run(90);
  s.brain.setCursor(s.cat('molly').x, s.cat('molly').y);
  s.brain.steer('molly');
  s.lock(1500);
  s.run(0.1);
  assert.notEqual(s.cat('molly').data.cue, true);
  assert.equal(s.cat('ciggy').data.cue, true);
});

test('focus: hidden at the end fires the notification and skips the cue', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(90);
  r.brain.setAway(true);   // "hide for a while": the session carries on
  r.run(30);
  assert.equal(r.brain.focus.state, 'focus', 'hiding does not end it');
  assert.ok(r.brain.focus.minutesLeft <= 24);
  r.lock(1500);
  r.brain.pollFocus();   // brainStep is not running while they are away, the wiring calls this
  assert.deepEqual(r.events.map(e => [e.type, e.cue]), [['focusEnd', false]], 'one event, no cue');
  assert.equal(r.brain.focus.state, 'break', 'the break still runs');
  assert.equal(r.brain.activities.quiet, false, 'the calm is over');
  // the notification (a stub) is what the event is for: shown unless a presentation is on
  const shown = [];
  class N { constructor(o) { this.o = o; } show() { shown.push(this.o); } }
  assert.equal(notifyBreak({ Notification: N, isQuiet: () => true }), false, 'not during a presentation or full-screen');
  assert.equal(shown.length, 0);
  assert.equal(notifyBreak({ Notification: N, isQuiet: () => false }), true);
  assert.equal(shown.length, 1);
});

test('focus: lock/sleep does not stretch the session (the brain clock stops, the wall does not)', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(60);
  r.lock(40 * 60);   // a 40 minute lunch behind a lock screen: now() did not move
  r.brain.pollFocus();
  assert.equal(r.events[0]?.type, 'focusEnd');
  assert.equal(r.brain.focus.state, 'break');
  // and the other way: the wall clock decides how much is left
  const q = rig();
  q.brain.startFocus(25);
  q.lock(10 * 60);
  q.run(0.1);
  assert.equal(q.brain.focus.minutesLeft, 15);
});

test('focus: pause freezes the time left, hide and lock do not; resuming continues', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(10);
  r.brain.setSettings({ paused: true });
  r.lock(5000);
  r.brain.pollFocus();
  assert.equal(r.brain.focus.state, 'focus');
  assert.equal(r.brain.focus.paused, true);
  assert.ok(r.brain.focus.remaining > 1480 && r.brain.focus.remaining <= 1490);
  r.brain.setSettings({ paused: false });
  assert.deepEqual(r.events, []);
  r.lock(1500);
  r.run(0.1);
  assert.deepEqual(r.events.map(e => e.type), ['focusEnd']);
  // starting while paused: the timer is frozen from the first second
  const p = rig({ settings: { paused: true } });
  p.brain.startFocus(25);
  p.lock(3000);
  p.brain.pollFocus();
  assert.equal(p.brain.focus.state, 'focus');
});

test('focus: break is Playful for 5 min then restores the saved activity', () => {
  const r = rig({ settings: { activity: 'calm' } });
  r.brain.startFocus(25);
  r.run(60);
  r.lock(1500);
  r.run(0.1);
  assert.equal(r.brain.focus.state, 'break');
  assert.equal(r.brain.settings.activity, 'calm', 'the saved activity is never touched');
  assert.equal(r.brain.focus.activity, 'playful');
  // Playful vs Calm with the same seed: the break cats do more than calm ones would
  const busy = (rg) => { let n = 0; rg.run(240, 0.1, f => { for (const c of f.cats) if (['walk', 'jump', 'climb'].includes(c.state)) n++; }); return n; };
  const calm = rig({ settings: { activity: 'calm' }, seed: 11 });
  const brk = rig({ settings: { activity: 'calm' }, seed: 11 });
  brk.brain.startFocus(1); brk.run(30); brk.lock(60); brk.run(0.1);
  calm.run(30.1);
  assert.equal(brk.brain.focus.state, 'break');
  assert.ok(busy(brk) > busy(calm), 'playful moves more than calm');
  // it ends by itself, back to the saved activity, one event each
  r.lock(300);
  r.run(0.1);
  assert.equal(r.brain.focus.state, 'idle');
  assert.equal(r.brain.focus.activity, null);
  assert.deepEqual(r.events.map(e => e.type), ['focusEnd', 'breakEnd']);
});

test('focus: ending early is a plain stretch: no cue, no event, no break', () => {
  const r = rig();
  r.brain.startFocus(50);
  r.run(60);
  r.brain.endFocus();
  assert.ok(r.states().every(s => s === 'stretch'));
  r.run(60);
  assert.deepEqual(r.events, []);
  assert.equal(r.brain.focus.state, 'idle');
  assert.ok([...r.brain.cats.values()].every(c => !c.data.cue));
  assert.equal(r.brain.activities.quiet, false);
  r.brain.endFocus();   // nothing running: nothing happens
});

test('focus: replaced entry: old "Settle down" label absent, quiet brain test unchanged', () => {
  const idle = { state: 'idle', minutesLeft: 0, presets: [25, 50], custom: 40 };
  const entry = focusMenuEntry(idle, {});
  assert.equal(entry.label, 'Focus for...');
  const labels = [entry.label, ...entry.submenu.map(i => i.label)];
  assert.ok(!labels.some(l => /settle down/i.test(l || '')), labels.join());
  // the brain keeps its quiet engine: toggleQuiet is still the 25 minute calm with no break and no cue
  const r = rig();
  r.brain.toggleQuiet();
  assert.equal(r.brain.activities.quiet, true);
  assert.equal(r.brain.focus.state, 'idle', 'quiet is not a focus session');
  r.run(60);
  r.lock(25 * 60);
  r.run(0.1);
  assert.equal(r.brain.activities.quiet, false);
  assert.deepEqual(r.events, [], 'no cue, no notification');
  assert.ok(r.states().every(s => s === 'stretch'));
  // toggling quiet during a focus session ends the session (plain stretch)
  const f = rig();
  f.brain.startFocus(25);
  f.run(60);
  f.brain.toggleQuiet();
  assert.equal(f.brain.focus.state, 'idle');
  assert.equal(f.brain.activities.quiet, false);
  assert.deepEqual(f.events, []);
  // quiet time started during the break ends the break
  const b = rig();
  b.brain.startFocus(1); b.run(5); b.lock(60); b.run(0.1);
  assert.equal(b.brain.focus.state, 'break');
  b.brain.toggleQuiet();
  assert.equal(b.brain.focus.state, 'idle');
  assert.equal(b.brain.focus.activity, null);
  assert.equal(b.brain.activities.quiet, true);
  b.lock(300); b.run(0.1);
  assert.deepEqual(b.events.map(e => e.type), ['focusEnd'], 'no breakEnd for a break that quiet time cut short');
  const old = readFileSync(new URL('./brain.test.mjs', import.meta.url), 'utf8');
  assert.ok(old.includes('the quiet timer suppresses play, expires at 25 minutes and wakes with a stretch'));
});

test('focus: starting focus ends laser, bird, play, ambush, greet and leaves bed sleepers', () => {
  const r = rig({ cats: [...starters, third], parts: [createFriends, createWindowplay, createPresence, createBird] });
  const [m, c, p] = ['molly', 'ciggy', 'pumpkin'].map(id => r.cat(id));
  const fl = r.brain.world.floors[0];
  const park = (cat, x) => Object.assign(cat, { x, y: fl.y, surface: { type: 'floor', id: fl.id }, state: 'sit', dur: 9999, t0: 0, data: {}, eng: null });
  park(m, 300); park(c, 340); park(p, 900);
  const api = r.api();
  const eng = (cat, kind, partner = null) => { cat.eng = null; api.engage.start(cat, kind, { partner }); };
  eng(m, 'play', c.id); eng(c, 'play', m.id);
  r.brain.startFocus(25);
  assert.equal(m.eng, null); assert.equal(c.eng, null, 'play ends for both');
  r.brain.endFocus();
  for (const kind of ['ambush', 'greet', 'laser', 'birdwatch']) {
    park(m, 300); eng(m, kind);
    assert.equal(m.eng?.kind, kind);
    r.brain.startFocus(25);
    assert.equal(m.eng, null, kind);
    r.brain.endFocus();
  }
  // a bird on a perch leaves when focus starts
  const bird = r.brain.part('birdwatch');
  assert.ok(bird);
  park(m, 300); park(c, 340); park(p, 900);
  bird.call({ nearCat: 'molly' });
  r.run(3);
  assert.ok(bird.bird, 'a bird came');
  r.brain.startFocus(25);
  assert.equal(bird.bird, null, 'the bird is gone');
  assert.equal(r.brain.tick().bird ?? null, null);
  r.brain.endFocus();
  // a bed sleeper (and an idlesleep one) stays where she sleeps
  park(m, 300); park(c, 340); park(p, 900);
  api.set(p, 'sleep', Infinity); p.eng = null; api.engage.start(p, 'bed');
  const px = p.x;
  r.brain.startFocus(25);
  r.run(90);
  assert.equal(p.eng?.kind, 'bed');
  assert.equal(p.state, 'sleep');
  assert.equal(p.x, px, 'she is not moved to the edge');
  assert.equal(m.state, 'sleep', 'the free cat sleeps at the edge');
  assert.ok(m.x < fl.x0 + 300);
  // and she is not woken at the end (the bed part, not the focus, owns her sleep)
  r.lock(1600); r.run(0.1);
  assert.equal(p.state, 'sleep'); assert.equal(p.eng?.kind, 'bed');
  assert.equal(m.state, 'stretch');
  // an idlesleep sleeper (the presence part's) is left the same way (a rig without the presence part, which would wake her: nobody has left the PC here)
  const q = rig({ cats: [...starters, third] });
  const [qm, qc] = ['molly', 'ciggy'].map(id => q.cat(id)), fq = q.brain.world.floors[0];
  Object.assign(qc, { x: 340, y: fq.y, surface: { type: 'floor', id: fq.id }, state: 'sit', dur: 9999, t0: 0, data: {}, eng: null });
  q.api().set(qc, 'sleep', Infinity); q.api().engage.start(qc, 'idlesleep');
  q.brain.startFocus(25);
  q.run(90);
  assert.equal(qc.eng?.kind, 'idlesleep'); assert.equal(qc.state, 'sleep'); assert.equal(qc.x, 340);
  q.lock(1600); q.run(0.1);
  assert.equal(qc.state, 'sleep'); assert.equal(qm.state === 'stretch' || qm.state === 'sit', true);
});

test('focus: ring only while sleepers are shown; one ring per screen above that screen\'s cats; also on windows', () => {
  const r = rig({ displays: [A, B], windows: [{ id: 11, left: 300, top: 400, right: 900, bottom: 800 }] });
  r.brain.startFocus(25);
  assert.equal(r.brain.tick().focus ?? null, null, 'nobody asleep yet: no ring');
  r.run(100);
  assert.ok(r.frame().focus, 'a ring once someone sleeps');
  assert.equal(sleepers(r).length, 2);
  // cats on two screens: two rings, each over its own cats (not the mean of both)
  const fb = r.brain.world.floors.find(f => f.id === 2), fa = r.brain.world.floors.find(f => f.id === 1);
  const [m, c] = [r.cat('molly'), r.cat('ciggy')];
  Object.assign(m, { x: fa.x0 + 100, y: fa.y, surface: { type: 'floor', id: 1 }, state: 'sleep', dur: Infinity, t0: r.now(), data: { settled: true } });
  Object.assign(c, { x: fb.x0 + 100, y: fb.y, surface: { type: 'floor', id: 2 }, state: 'sleep', dur: Infinity, t0: r.now(), data: { settled: true } });
  let ring = r.run(0.1).focus;
  assert.equal(ring.rings.length, 2);
  const byDisplay = Object.fromEntries(ring.rings.map(g => [g.display, g]));
  assert.ok(Math.abs(byDisplay[1].x - m.x) < 1 && Math.abs(byDisplay[2].x - c.x) < 1, 'each over its own cat');
  assert.ok(byDisplay[1].y < m.y && byDisplay[2].y < c.y, 'above them');
  // cats asleep on a window top get a ring too
  const w = r.brain.world.wins.get(11);
  Object.assign(m, { x: 600, y: w.top, surface: { type: 'ledge', id: 11, y: w.top, offset: 300 } });
  ring = r.run(0.1).focus;
  assert.ok(ring.rings.some(g => Math.abs(g.x - 600) < 1 && g.y < w.top), 'a ring over a cat sleeping on a window');
  // never while they are away
  r.brain.setAway(true, { instant: true });
  assert.equal(r.run(0.1).focus ?? null, null, 'no ring while away');
  // not in the break
  const q = rig();
  q.brain.startFocus(25); q.run(90);
  assert.ok(q.frame().focus);
  q.lock(1600); q.run(0.1);
  assert.equal(q.frame().focus ?? null, null);
  // and not for plain quiet time (it has no ring)
  const z = rig();
  z.brain.toggleQuiet(); z.run(30);
  assert.equal(z.frame().focus ?? null, null);
});

test('focus: the ring helpers draw only what is on this screen and empty as time runs out', () => {
  const rings = [{ x: 100, y: 300, display: 1 }, { x: 3000, y: 300, display: 2 }];
  assert.deepEqual(visibleRings(rings, { x: 0, y: 0 }, 1920, 1080).map(g => g.display), [1]);
  assert.deepEqual(visibleRings(rings, { x: 1920, y: 0 }, 2560, 1440).map(g => g.display), [2]);
  assert.deepEqual(visibleRings(null, { x: 0, y: 0 }, 100, 100), []);
  assert.deepEqual(visibleRings([{ x: NaN, y: 1 }], { x: 0, y: 0 }, 100, 100), []);
  assert.match(ringGradient(1), /360deg/);
  assert.match(ringGradient(0.25), /90deg/);
  assert.match(ringGradient(0), /\b0deg/);
  assert.match(ringGradient(7), /360deg/, 'clamped');
  for (const n of ['bird', 'bed', 'ring', 'laser', 'treat']) assert.ok(EXTRA_NAMES.includes(n), n);   // the exact list is pinned once, in extras.test.mjs
});

test('focus: the tray contract: actions.focus = { state, minutesLeft, presets, custom }', () => {
  const r = rig({ settings: { focusMinutes: 33 } });
  assert.deepEqual(r.brain.activities.focus, { state: 'idle', minutesLeft: 0, presets: [25, 50], custom: 33 });
  r.brain.startFocus(25);
  r.run(61);
  const a = r.brain.activities.focus;
  assert.deepEqual([a.state, a.minutesLeft, a.presets, a.custom], ['focus', 24, [25, 50], 33]);
  assert.equal(focusTooltip(a), 'Focus: 24 min left');
  r.brain.setSettings({ paused: true });
  r.lock(900); r.brain.pollFocus();
  assert.equal(r.brain.activities.focus.minutesLeft, 24, 'frozen while paused');
  r.brain.setSettings({ paused: false });
  r.lock(24 * 60 + 5); r.run(0.1);
  assert.equal(r.brain.activities.focus.state, 'break');
  assert.equal(focusTooltip(r.brain.activities.focus), null);
});

test('focus: the submenu: 25 / 50 / N minutes, End only while focusing, the custom length not repeated', () => {
  const calls = [];
  const acts = { startFocus: m => calls.push(['start', m]), endFocus: () => calls.push(['end']) };
  const idle = focusMenuItems({ state: 'idle', presets: [25, 50], custom: 40 }, acts);
  assert.deepEqual(idle.map(i => i.label), ['25 minutes', '50 minutes', '40 minutes']);
  idle[2].click(); idle[0].click();
  assert.deepEqual(calls, [['start', 40], ['start', 25]]);
  const run = focusMenuItems({ state: 'focus', minutesLeft: 12, presets: [25, 50], custom: 1 }, acts);
  assert.deepEqual(run.map(i => i.label || i.type), ['25 minutes', '50 minutes', '1 minute', 'separator', 'End focus session']);
  run.at(-1).click();
  assert.deepEqual(calls.at(-1), ['end']);
  assert.deepEqual(focusMenuItems({ state: 'break', presets: [25, 50], custom: 25 }, acts).map(i => i.label), ['25 minutes', '50 minutes'], 'no End in the break, no duplicate custom');
  assert.deepEqual(focusMenuItems({}, acts).map(i => i.label), ['25 minutes', '50 minutes']);
  assert.equal(focusMenuEntry({ state: 'idle' }, acts, { enabled: false }).enabled, false);
  assert.equal(focusTooltip({ state: 'focus', minutesLeft: 12 }), 'Focus: 12 min left');
  assert.equal(focusTooltip({ state: 'idle', minutesLeft: 0 }), null);
});

test('focusnote: silent: true, no sound, no action buttons', () => {
  const made = [];
  class N { static isSupported() { return true; } constructor(o) { made.push(o); } show() { made.at(-1).__shown = true; } }
  assert.equal(notifyBreak({ Notification: N }), true);
  assert.equal(made.length, 1);
  const o = made[0];
  assert.equal(o.silent, true);
  assert.equal(o.title, 'Break time');
  assert.ok(!('sound' in o) && !('actions' in o) && !('hasReply' in o), JSON.stringify(o));
  assert.ok(o.__shown);
  // unsupported, missing, throwing and "quiet" all return false and never throw
  class Off { static isSupported() { return false; } }
  assert.equal(notifyBreak({ Notification: Off }), false);
  assert.equal(notifyBreak({}), false);
  const warned = [];
  class Boom { constructor() { throw new Error('no'); } }
  assert.equal(notifyBreak({ Notification: Boom, warn: (...a) => warned.push(a) }), false);
  assert.equal(warned.length, 1);
  assert.equal(notifyBreak({ Notification: N, isQuiet: () => true }), false);
  assert.equal(made.length, 1, 'not shown while quiet');
  assert.equal(notifyBreak({ Notification: N, breakMinutes: 1 }), true);
  assert.match(made.at(-1).body, /1 minute\b/);
  const src = readFileSync(new URL('../src/main/focusnote.mjs', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/sound|actions|require|import/.test(src), 'no sound, no actions, no imports');
});

test('focus: a restart ends a session (nothing persists)', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(10);
  const again = rig();
  assert.equal(again.brain.focus.state, 'idle');
  assert.equal(again.brain.activities.quiet, false);
  const src = readFileSync(new URL('../src/renderer/logic/parts/focus.mjs', import.meta.url), 'utf8');
  assert.ok(!/localStorage|writeFile|saveSettings/.test(src));
});

test('focus: start twice, start with a held cat, a session shorter than the settling walk, nobody out', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(5);
  r.brain.startFocus(50);
  assert.equal(r.brain.focus.state, 'focus');
  assert.equal(r.brain.focus.minutesLeft, 50);
  assert.equal(r.events.length, 0);
  // a cat that is held when it starts: she is not touched, and finds the edge after she lands
  const h = rig();
  const m = h.cat('molly');
  h.brain.input({ type: 'grab', id: 'molly' });
  h.brain.startFocus(25);
  assert.equal(m.state, 'held');
  h.brain.input({ type: 'release' });
  h.run(120);
  assert.equal(m.state, 'sleep');
  assert.ok(m.x < h.brain.world.floors[0].x0 + 300);
  // a one minute session: the cats are still on their way when it ends, and nothing breaks
  const s = rig();
  s.brain.startFocus(1);
  s.run(10);
  s.lock(60);
  s.run(0.1);
  assert.equal(s.brain.focus.state, 'break');
  s.run(60);
  assert.deepEqual(invariants([...s.brain.cats.values()], { calm: false, steered: null, held: null }), []);
  // nobody out at all (every cat hidden in settings): start and end are harmless, the event still comes
  const n = rig({ settings: { cats: { molly: { shown: false }, ciggy: { shown: false } } } });
  n.brain.startFocus(25);
  n.run(1);
  n.lock(1600);
  n.run(0.1);
  assert.deepEqual(n.events.map(e => [e.type, e.cue]), [['focusEnd', false]]);
});

test('focus: a steered cat is allowed her own moves and nothing ends; stopping steering sends her to the edge', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(90);
  r.brain.steer('molly');
  assert.equal(r.brain.steering, 'molly');
  assert.equal(r.brain.focus.state, 'focus', 'steering ends nothing');
  assert.equal(r.cat('ciggy').state, 'sleep');
  r.brain.steerInput({ down: ['right'] });
  r.run(3);
  assert.equal(r.cat('molly').state, 'walk', 'her own move');
  r.brain.steerInput({ down: [] });
  r.brain.steer(null);
  r.run(120);
  assert.equal(r.cat('molly').state, 'sleep');
  assert.ok(r.cat('molly').x < r.brain.world.floors[0].x0 + 300);
});

test('focus: invariants hold through a session of events (fuzz, 40 seeds)', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rig({ seed, cats: [...starters, third], displays: seed % 2 ? [A, B] : [A], windows: seed % 3 ? [{ id: 11, left: 300, top: 400, right: 900, bottom: 800 }] : [] });
    const pick = seeded(seed * 17);
    const ops = [() => r.brain.startFocus(pick() < 0.5 ? 1 : 25), () => r.brain.endFocus(), () => r.brain.toggleQuiet(), () => r.brain.setAway(pick() < 0.5, { instant: pick() < 0.5 }),
      () => r.brain.setSettings({ paused: pick() < 0.3 }), () => r.lock(pick() * 90), () => r.brain.pollFocus(), () => r.brain.steer(pick() < 0.5 ? 'molly' : null),
      () => r.brain.input({ type: 'grab', id: 'ciggy' }), () => r.brain.input({ type: 'release' }), () => r.brain.tossToy()];
    for (let i = 0; i < 200; i++) {
      if (pick() < 0.15) ops[Math.floor(pick() * ops.length)]();
      r.run(1, 0.25);
      const bad = invariants([...r.brain.cats.values()], { calm: r.brain.activities.quiet, steered: r.brain.steering, held: r.brain.held });
      assert.deepEqual(bad, [], `seed ${seed} step ${i}`);
      for (const c of r.brain.cats.values()) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), `seed ${seed} NaN`);
    }
  }
});

test('focus: the Behaviours field is switched on; the tray offers Focus for... and no Settle down', () => {
  assert.equal(FOCUS_FIELD.ready, true);
  const src = readFileSync(new URL('../src/main/tray.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('Settle down for'), 'the old tray entry is gone');
  assert.ok(src.includes('focusMenuEntry'), 'tray.js builds the Focus for... entry');
});

/* ---------- 1.9.0-L113: the six minors ---------- */

test('ring: over the middle sleeper, at its own height', () => {
  const t = rig({ cats: [...starters, third], windows: [{ id: 11, left: 1300, top: 400, right: 1800, bottom: 800 }] });
  t.brain.startFocus(25);
  const f = t.brain.world.floors[0], w = t.brain.world.wins.get(11);
  const [a, b, d] = ['molly', 'ciggy', 'pumpkin'].map(id => t.cat(id));
  const sleep = (cat, x, y, surface) => Object.assign(cat, { x, y, surface, state: 'sleep', dur: Infinity, t0: t.now(), data: { settled: true } });
  sleep(a, 100, f.y, { type: 'floor', id: f.id });
  sleep(b, 140, f.y, { type: 'floor', id: f.id });
  sleep(d, 1500, w.top, { type: 'ledge', id: 11, y: w.top, offset: 200 });
  const ring = t.run(0.1).focus;
  assert.equal(ring.rings.length, 1);
  assert.equal(ring.rings[0].x, 140, 'the lower median of 100, 140, 1500');
  const top = b.y - metrics(t.brain.settings.look, b.def, 'sleep', t.brain.settings.size, b.pick, t.api().sizeOf(b)).height;
  assert.ok(Math.abs(ring.rings[0].y - (top - 20)) < 0.5, `at that cat's own top: ${ring.rings[0].y} vs ${top - 20}`);
});

test('focus: restart while asleep keeps everyone asleep', () => {
  const r = rig();
  r.brain.startFocus(25);
  r.run(100);
  assert.equal(sleepers(r).length, 2);
  r.brain.startFocus(50);
  assert.deepEqual(r.states(), ['sleep', 'sleep'], 'nobody is stood up by the restart itself');
  for (let i = 0; i < 30; i++) { r.run(0.1); assert.deepEqual(r.states(), ['sleep', 'sleep'], `tick ${i}`); }
  assert.equal(r.brain.focus.total, 50 * 60);
});

test('focus: the cue cat sits for the cue even when a bonded friend could roll a cuddle', () => {
  const bonds = { 'ciggy+molly': 90 };
  const r = rig({ parts: [createFriends], settings: { bonds }, partRandom: () => 0 });
  r.brain.startFocus(25);
  r.run(100);
  assert.equal(sleepers(r).length, 2);
  r.lock(1600);
  r.run(0.1);
  const cueCats = () => [...r.brain.cats.values()].filter(c => c.data?.cue === true);
  assert.equal(cueCats().length, 1);
  const id = cueCats()[0].id;
  const friend = [...r.brain.cats.values()].find(c => c.id !== id);
  r.api().set(friend, 'sit', 9999);   // a calm friend beside her (put there through the brain, not by hand): the cuddle roll's target
  assert.ok(!friend.eng, 'the friend is free to be cuddled');
  let first = null;
  r.run(40, 0.1, () => {
    const cat = r.cat(id);
    if (!first && (cat.state === 'cuddle' || cat.eng || (cat.state === 'sit' && cat.data?.cue))) first = cat.state === 'sit' ? 'cue' : 'cuddle';
  });
  assert.equal(first, 'cue', 'the cue sit comes before any cuddle');
});

test('focus: a standing cat at the first spot is not given again', () => {
  const r = rig();
  r.brain.startFocus(25);
  const f = r.brain.world.floors[0];
  const [m, c] = [r.cat('molly'), r.cat('ciggy')];   // molly decides first in the tick
  const hw = r.api().halfWidth(m);
  const on = (cat, x) => Object.assign(cat, { x, y: f.y, surface: { type: 'floor', id: f.id }, state: 'stand', dur: 0, t0: 0, data: {}, eng: null });
  on(c, f.x0 + hw); on(m, f.x0 + 900);
  r.run(0.1);
  const tx = m.state === 'walk' ? m.data.target : m.x;
  assert.ok(Math.abs(tx - c.x) >= 2.1 * hw * 0.8, `targets differ: ${tx} vs ${c.x}`);
});

test('focus: choosing Calm during the break neither ends the break nor survives it as Playful', () => {
  const r = rig({ settings: { activity: 'playful' } });
  r.brain.startFocus(1); r.run(30); r.lock(60); r.run(0.1);
  assert.equal(r.brain.focus.state, 'break');
  r.brain.setSettings({ activity: 'calm' });
  r.run(5);
  assert.equal(r.brain.focus.state, 'break', 'the break goes on');
  assert.equal(r.brain.focus.activity, 'playful', 'still Playful for the break');
  r.lock(300); r.run(0.1);
  assert.equal(r.brain.focus.state, 'idle');
  assert.equal(r.brain.focus.activity, null);
  assert.equal(r.brain.settings.activity, 'calm');
});

test('focus: reduced motion in a break: no Playful walks toward the pointer', () => {
  // the same break, with and without reduced motion, over several seeds so no one seed decides it
  const walks = (reduce, seed) => {
    const rg = rig({ settings: { activity: 'normal' }, cursor: [900, 700], seed });
    if (reduce) rg.brain.setReduceMotion(true);
    rg.brain.startFocus(1); rg.run(30); rg.lock(60); rg.run(0.1);
    assert.equal(rg.brain.focus.state, 'break');
    let n = 0; const was = new Map();
    rg.run(120, 0.1, fr => { for (const c of fr.cats) { if (c.state === 'walk' && was.get(c.id) !== 'walk') n++; was.set(c.id, c.state); } });
    return n;
  };
  const seeds = [7, 8, 9, 10, 11, 12];
  const reduced = seeds.map(s => walks(true, s)), plain = seeds.map(s => walks(false, s));
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  assert.ok(sum(plain) > 0, `the plain break walks (so the comparison can fail): ${plain}`);
  assert.ok(sum(reduced) < sum(plain), `reduced ${reduced} vs plain ${plain}`);
});
