import test from 'node:test';
import assert from 'node:assert/strict';
import { surprisesAllowed, createScheduler, createSlot, WAIT, SURPRISE_GAP, MAX_DT, SURPRISE_KINDS } from '../src/renderer/logic/surprises.mjs';
import { PLOUGH_DEEP_STEP, MINI_SHARE, MINI_SCALE, ploughSpeed, pickRun, ploughX, ploughProgress, ploughDepth, followTarget, runStillValid } from '../src/renderer/logic/plough.mjs';
import { STAR_SECONDS, LOOK_SECONDS, starPath, starAt, starAlpha } from '../src/renderer/logic/star.mjs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { activityKey } = createRequire(import.meta.url)('../src/main/brainseams.js');
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import * as E from '../src/renderer/logic/engage.mjs';
import { create as createPresence } from '../src/renderer/logic/parts/presence.mjs';
import { create as createSnowpile } from '../src/renderer/logic/parts/snowpile.mjs';
import { create as createSurprises } from '../src/renderer/logic/parts/surprises.mjs';
import { catScale } from '../src/renderer/logic/settings.mjs';
import { PLOUGH_W, PLOUGH_H, paintPixelPlough } from '../src/renderer/looks/plough.mjs';
import { STAR_TAIL, paintPixelStar } from '../src/renderer/looks/star.mjs';
import { EXTRA_NAMES } from '../src/renderer/extras/index.mjs';

/* ---------- B. the pure rules ---------- */

const world = { floors: [{ id: 1, x0: 0, x1: 1920, y: 1040 }], blocked: new Set() };
const ok = { settings: {}, calm: false, reduced: false, awayPc: false, world, outCats: 1 };

test('surprisesAllowed: on by default; each gate alone says no', () => {
  assert.equal(surprisesAllowed(ok), true);
  for (const patch of [{ settings: { surprises: false } }, { settings: { paused: true } }, { calm: true }, { reduced: true }, { awayPc: true },
    { outCats: 0 }, { world: { ...world, blocked: new Set([1]) } }, { world: null }]) assert.equal(surprisesAllowed({ ...ok, ...patch }), false, JSON.stringify(patch));
});

test('scheduler: counts only ready kinds, only while stepped, clamps a long gap, one event at a time, gap between events, retry', () => {
  const s = createScheduler(() => 0);                         // rng 0 = the low end of every range
  assert.equal(s.left('plough'), null);                       // never ready yet
  for (let i = 0; i < 100; i++) assert.equal(s.step(30, new Set(), false), null);
  assert.equal(s.left('plough'), null, 'a kind that is not ready does not count');
  assert.equal(s.step(30, new Set(['plough']), false), null); assert.equal(s.left('plough'), 60);   // first = 90, minus 30
  assert.equal(s.step(1e6, new Set(['plough']), true), null); assert.equal(s.left('plough'), 60, 'busy: nothing counts');
  assert.equal(s.step(1e6, new Set(['plough']), false), null); assert.equal(s.left('plough'), 30, 'a huge dt counts only MAX_DT (30)');
  assert.equal(s.step(30, new Set(['plough']), false), 'plough');
  s.done('plough'); assert.equal(s.left('plough'), 1200);   // WAIT.plough.after[0]
  const R = new Set(['star']);
  for (let i = 0; i < 29; i++) assert.equal(s.step(30, R, false), null);   // 870 s of the star's first 900
  assert.equal(s.left('star'), 30);
  assert.equal(s.step(30, R, false), 'star', 'its own wait is up and the 300 s gap since the plough was used up long ago');
  s.done('plough'); assert.equal(s.step(30, new Set(['star']), false), null, 'right after an event the gap holds a ready kind back');
  s.done('star', true); assert.equal(s.left('star'), 60, 'a retry waits 60 s');
});

test('WAIT: the star comes about once an hour, the plough rarely', () => {
  assert.equal((WAIT.star.after[0] + WAIT.star.after[1]) / 2, 3600);
  assert.ok(WAIT.plough.after[0] >= 1200 && WAIT.star.first[0] >= 900 && SURPRISE_GAP === 300 && MAX_DT === 30);
  assert.deepEqual([...SURPRISE_KINDS], ['plough', 'star']); assert.ok(Object.isFrozen(SURPRISE_KINDS) && Object.isFrozen(WAIT));
});

test('createSlot: one holder at a time, a 300 s gap after a release, only the holder releases, release is idempotent', () => {
  const s = createSlot();
  assert.equal(s.claim('plough', 1000), true); assert.equal(s.holder(), 'plough');
  assert.equal(s.claim('santa', 1001), false); assert.equal(s.claim('plough', 1001), false, 'not twice');
  s.release('santa', 1002); assert.equal(s.holder(), 'plough', 'a non-holder cannot release');
  s.release('plough', 1010); s.release('plough', 1011); assert.equal(s.holder(), null);
  assert.equal(s.claim('catfact', 1309), false, 'the gap runs from the first release: 299 s');
  assert.equal(s.claim('catfact', 1310), true);
  assert.equal(createSlot().claim('x', 0), true, 'a new slot has no gap');
});

const W1 = { floors: [{ id: 1, x0: 0, x1: 1920, y: 1040 }], blocked: new Set(), ledges: [{ id: 7, display: 1, x0: 300, x1: 900, y: 500 }] };
const base = { displays: new Set([1]), floorStep: 14, winSteps: new Map(), mini: false };

test('ploughSpeed: 20 s across the span, never under 60 or over 200 px/s', () => {
  assert.equal(ploughSpeed(1840), 92); assert.equal(ploughSpeed(500), 60); assert.equal(ploughSpeed(9000), 200);
  assert.equal(PLOUGH_DEEP_STEP, 12); assert.equal(MINI_SHARE, 1 / 3); assert.equal(MINI_SCALE, 0.6);
});

test('pickRun: the floor only when the drift is deep; a window only when mini and deep; never a blocked or catless display', () => {
  const r = pickRun(W1, () => 0, base);                       // rng 0 = dir +1
  assert.deepEqual([r.kind, r.id, r.display, r.x0, r.x1, r.y, r.dir, r.speed, r.mini], ['floor', 1, 1, 40, 1880, 1040, 1, 92, false]);
  assert.equal(pickRun(W1, () => 0, { ...base, floorStep: 11 }), null, 'step 11 is not deep');
  assert.equal(pickRun(W1, () => 0.9, base).dir, -1);
  assert.equal(pickRun({ ...W1, blocked: new Set([1]) }, () => 0, base), null);
  assert.equal(pickRun(W1, () => 0, { ...base, displays: new Set([2]) }), null);
  const w = pickRun(W1, () => 0, { ...base, mini: true, winSteps: new Map([[7, 12]]) });
  assert.deepEqual([w.kind, w.id, w.x0, w.x1, w.y, w.mini], ['window', 7, 320, 880, 500, true]);
  assert.equal(pickRun(W1, () => 0, { ...base, mini: true, winSteps: new Map([[7, 11]]) }).kind, 'floor', 'a thin window falls back to the floor');
  assert.equal(pickRun(W1, () => 0, { ...base, mini: true, floorStep: 3, winSteps: new Map([[7, 11]]) }), null);
});

test('the run: x, progress and depth', () => {
  const r = pickRun(W1, () => 0, base);
  assert.equal(ploughX(r, 0), 40); assert.equal(ploughX(r, 10), 960); assert.equal(ploughX(r, 99), 1880);
  assert.equal(ploughProgress(r, 10), 0.5); assert.equal(ploughProgress(r, 99), 1);
  const l = pickRun(W1, () => 0.9, base); assert.equal(ploughX(l, 0), 1880); assert.equal(ploughX(l, 10), 960);
  assert.ok(Math.abs(ploughDepth(0.8, 0.25) - 0.6) < 1e-9); assert.equal(ploughDepth(0.8, 1), 0);
  assert.equal(followTarget(r, 500, 100), 400); assert.equal(followTarget(l, 500, 100), 600);
});

test('runStillValid: a window ledge that closes, moves 4 px or changes its stretch ends the run; the floor needs its display unblocked', () => {
  const w = pickRun(W1, () => 0, { ...base, mini: true, winSteps: new Map([[7, 12]]) });
  assert.equal(runStillValid(w, W1), true);
  assert.equal(runStillValid(w, { ...W1, ledges: [] }), false);
  assert.equal(runStillValid(w, { ...W1, ledges: [{ ...W1.ledges[0], x0: 304 }] }), false);
  assert.equal(runStillValid(w, { ...W1, ledges: [{ ...W1.ledges[0], y: 504 }] }), false);
  const f = pickRun(W1, () => 0, base);
  assert.equal(runStillValid(f, W1), true); assert.equal(runStillValid(f, { ...W1, blocked: new Set([1]) }), false);
});

test('star: a streak in the top of one screen, always inside it, with a fade in and out', () => {
  const b = { x: 1920, y: 0, width: 2560, height: 1440 };
  const p = starPath(b, () => 0);                            // rng 0 = left to right, the shallowest and shortest
  assert.ok(Math.abs(p.x0 - (1920 + 0.08 * 2560)) < 1e-6 && Math.abs(p.y0 - 0.06 * 1440) < 1e-6);
  assert.ok(Math.abs(p.x1 - p.x0 - 0.35 * 2560) < 1e-6 && Math.abs(p.y1 - p.y0 - 0.08 * 1440) < 1e-6);
  let s = 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) { const q = starPath(b, rnd); for (const [x, y] of [[q.x0, q.y0], [q.x1, q.y1]]) assert.ok(x >= b.x && x <= b.x + b.width && y >= 0 && y <= 0.3 * b.height, JSON.stringify(q)); }
  assert.deepEqual([starAt(p, 0).x, starAt(p, 0).y], [p.x0, p.y0]); assert.deepEqual([starAt(p, 1).x, starAt(p, 1).y], [p.x1, p.y1]);
  assert.ok(starAt(p, 0.5).ang > 0 && starAt(p, 0.5).ang < Math.PI / 4);
  assert.deepEqual([starAlpha(0), starAlpha(0.075), starAlpha(0.5), starAlpha(1)], [0, 0.5, 1, 0]);
  assert.equal(STAR_SECONDS, 1.8); assert.deepEqual([...LOOK_SECONDS], [3, 5]);
});

/* ---------- the rig (sections C and D): a real brain, seeded, one 1920 x 1080 screen with one window (id 7, top 500, x 300 to 900) ---------- */

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const SCREEN = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const WIN7 = { id: 7, left: 300, top: 500, right: 900, bottom: 900 };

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

// parts: the factories to build (the surprises part is added by D). `hour`: sends a presence reading (2 = night). `date`: the calendar.
function rig({ parts = [createPresence, createSnowpile, createSurprises], hour = null, settings = {}, seed = 7, date = new Date(2026, 11, 24), snow = 2, windows = [WIN7], displays = [SCREEN] } = {}) {
  let clock = 100, today = date, level = snow, seen = null;
  const probe = api => { seen = api; return null; };
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), today: () => today, snowing: () => level,
    cats: [...starters, { ...starters[0], id: 'pumpkin', name: 'Pumpkin' }], partFactories: [...parts, probe] });
  brain.setSettings({ activity: 'calm', cursorPlay: false, friendship: false, ...settings });
  let ws = windows, ds = displays;
  brain.setWorld({ windows: ws, displays: ds });
  if (hour != null) brain.input({ type: 'presence', hour, date: '2026-12-24', idleSeconds: 0 });
  const run = (s, step = Math.min(1, s), each) => { for (let t = 0; t < s - 1e-9; t += step) { clock += step; const f = brain.tick(); each?.(f); } };
  const cat = id => brain.cats.get(id);
  const put = (id, x, state = 'sit') => {
    const c = cat(id), f = brain.world.floors.find(g => g.id === 1);
    Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state, t0: clock, dur: 9999, data: {}, eng: null });
    return c;
  };
  const putOn = (id, x, winId) => {
    const c = cat(id), w = brain.world.wins.get(winId);
    Object.assign(c, { x, y: w.top, surface: { type: 'ledge', id: winId, offset: x - w.left }, state: 'sit', t0: clock, dur: 9999, data: {}, eng: null });
    return c;
  };
  return {
    brain, run, cat, put, putOn, now: () => clock,
    get api() { return seen; },
    get surprise() { return brain.part('surprise'); },
    deep: () => brain.part('snowwatch').seed({ f: 1, w: { 7: 1 } }),
    world: (w = ws, d = ds) => { ws = w; ds = d; brain.setWorld({ windows: ws, displays: ds }); },
    today: d => { today = d; },
    snowLevel: n => { level = n; },
  };
}

/* ---------- C. the engagement kind and the two seams ---------- */

test('engage: surprise is level 1, transient, 60 s, interruptible, refused under Reduce motion and calm', () => {
  assert.equal(E.PRIORITY.surprise, 1); assert.equal(E.CLASS.surprise, 'transient'); assert.equal(E.MAX.surprise, 60);
  assert.equal(E.INTERRUPTIBLE.surprise, true); assert.ok(E.REDUCED_BLOCKED.has('surprise'));
  const c = { id: 'x', surface: { type: 'floor', id: 1 }, state: 'sit', eng: null };
  const ctx = { calm: false, reduced: false, paused: false, awayWanted: false, displayOf: () => 1, blocked: () => false };
  assert.equal(E.canStart(c, 'surprise', ctx), true);
  assert.equal(E.canStart(c, 'surprise', { ...ctx, reduced: true }), false); assert.equal(E.canStart(c, 'surprise', { ...ctx, calm: true }), false);
  assert.equal(E.canStart({ ...c, eng: { kind: 'treat' } }, 'surprise', ctx), false, 'a cat at a treat is not disturbed');
});

test('seams: api.part(...) shows night and awayPc, api.offer reads and lowers the snow pile, and only lowers', () => {
  let seen = null;
  const probe = api => { seen = api; return null; };
  const r = rig({ parts: [createPresence, createSnowpile, probe] });
  assert.deepEqual([seen.part('idlesleep').night, seen.part('idlesleep').awayPc], [false, false]);
  r.brain.input({ type: 'presence', hour: 2, date: '2026-12-24', idleSeconds: 0 });
  assert.equal(seen.part('idlesleep').night, true);
  r.brain.input({ type: 'presence', hour: 2, date: '2026-12-24', idleSeconds: 99999 });
  assert.equal(seen.part('idlesleep').awayPc, true);
  r.brain.setSettings({ dayPresence: false });
  assert.deepEqual([seen.part('idlesleep').night, seen.part('idlesleep').awayPc], [false, false], 'no Day and presence: no notion of night');
  assert.ok(Object.isFrozen(seen.part('idlesleep')));
  const o = seen.offer('snowwatch');
  assert.equal(seen.offer('nothing'), null);
  r.brain.part('snowwatch').seed({ f: 0.8, w: { 7: 0.6 } });
  assert.deepEqual([o.floorDepth(), o.windowDepth(7), o.windowDepth(99)], [0.8, 0.6, 0]);
  o.lowerFloor(0.9); assert.equal(o.floorDepth(), 0.8, 'it never raises');
  o.lowerFloor(0.3); o.lowerWindow(7, 0); assert.deepEqual([o.floorDepth(), o.windowDepth(7)], [0.3, 0]);
  r.snowLevel(0); r.run(1); assert.equal(r.brain.part('snowwatch').pile.f, 5, 'the next tick shows the lowered step (0.3 * 16 = 4.8 -> 5)');
});

/* ---------- D. the part ---------- */

const HW = r => 18 * catScale(r.brain.settings.size, 1);
const ids = r => [...r.brain.cats.values()];
const noSurpriseEng = r => ids(r).every(c => c.eng?.kind !== 'surprise');
// Each gate, as a function that closes it on a rig. `sleeps`: the gate puts the cats to sleep (an unbounded rest is right for them).
const GATES = {
  switchOff: r => r.brain.setSettings({ surprises: false }),
  paused: r => r.brain.setSettings({ paused: true }),
  reduce: r => r.brain.setReduceMotion(true),
  quiet: r => r.brain.toggleQuiet(),
  away: r => r.brain.setAway(true, { instant: true }),
  pcAway: r => r.brain.input({ type: 'presence', hour: 2, date: '2026-12-24', idleSeconds: 99999 }),
  noCat: r => r.brain.setSettings({ cats: { molly: { shown: false }, ciggy: { shown: false }, pumpkin: { shown: false } } }),
  cover: r => r.world([WIN7], [{ ...SCREEN, covered: true }]),
};
const SLEEPS = new Set(['quiet', 'away', 'pcAway']);

test('plough: a forced run drives the floor, lowers the drift in step, releases the cats, and leaves nothing behind', () => {
  const r = rig({ snow: 0 }); r.deep(); r.put('molly', 120); r.put('ciggy', 1500);
  assert.equal(r.surprise.call('plough', { force: true }), true);
  const seen = []; let endF = null, was = false;
  r.run(40, 0.25, f => { if (f.plough) seen.push(f.plough); if (was && !f.plough && endF === null) endF = r.brain.part('snowwatch').pile.f; was = !!f.plough; });
  assert.ok(seen.length > 20 && seen.every(p => p.y === 1040 && p.display === 1 && !p.mini), `${seen.length} frames`);
  assert.ok(seen.every((p, i) => i === 0 || (p.x - seen[i - 1].x) * p.dir >= 0), 'it only moves one way');
  assert.ok(seen[0].mound < seen.at(-1).mound);
  assert.equal(endF, 0, 'the drift is thin again when it ends');
  assert.equal(r.surprise.event, null); assert.equal(r.surprise.frame(r.now()), null); assert.equal(r.surprise.moving(r.now() + 5), false);
  assert.ok(noSurpriseEng(r));
});

// A scheduled event: the rig waits for the plough to come by itself (the wait counts allowed, ready time only).
function naturalPlough() {
  const r = rig({ snow: 0 }); r.deep(); r.put('molly', 120); r.put('ciggy', 1500);
  let n = 0; while (!r.surprise.event && n++ < 600) { r.deep(); r.run(1, 1); }
  assert.ok(r.surprise.event, 'it came by itself');
  return r;
}

test('plough: a gate that cuts it before half-way gets the short retry, not the long wait; cut late or finished keeps the long wait', () => {
  const cutAt = (secs, finish) => {
    const r = naturalPlough();
    if (finish) { for (let i = 0; i < 80 && r.surprise.event; i++) r.run(1, 0.25); assert.equal(r.surprise.event, null); }
    else { r.run(secs, 0.25); assert.ok(r.surprise.event, 'still running'); r.brain.setAway(true, { instant: true }); r.run(0.5, 0.05); assert.equal(r.surprise.event, null); }
    return r.surprise.nextIn.plough;
  };
  const early = cutAt(2);
  assert.ok(early <= 60, `cut early: ${early}`);
  assert.ok(cutAt(0, true) >= 1200, 'finished: the full wait');
  const probe = naturalPlough(), run = probe.surprise.event.run, total = (run.x1 - run.x0) / run.speed; assert.ok(total > 4, 'total ' + total);
  assert.ok(cutAt(total * 0.7) >= 1200, 'cut after half-way: the full wait');
});

test('plough: after an early cut the 300 s gap between surprises still holds (the retry never beats it)', () => {
  const r = naturalPlough(); r.run(2, 0.25);
  r.brain.setAway(true, { instant: true }); r.run(0.5, 0.05); assert.equal(r.surprise.event, null);
  r.brain.setAway(false, { instant: true });
  let first = null; const t0 = r.now();
  for (let i = 0; i < 400 && first == null; i++) { r.deep(); r.run(1, 1); if (r.surprise.event) first = r.now() - t0; }
  assert.ok(first != null && first >= 299 && first <= 420, `second plough at +${first} s`);
});

test('plough: a Surprise me event cut early keeps the natural wait (only a scheduled one gets the short retry)', () => {
  const r = rig({ snow: 0 }); r.deep(); r.put('molly', 120); r.put('ciggy', 1500);
  r.run(5, 1);
  const before = r.surprise.nextIn.plough; assert.ok(before > 100, `natural wait ${before}`);
  assert.equal(r.surprise.call('plough', { force: true }), true); r.run(1, 0.25);
  r.brain.setAway(true, { instant: true }); r.run(0.5, 0.05); assert.equal(r.surprise.event, null);
  assert.equal(r.surprise.nextIn.plough, before, 'the wait is as it was');
});

// A natural star at night, with the chance of looking forced on (roll 1 is a test seam of call(), so here the cats look by luck of the seed).
function naturalStar(gate) {
  const r = rig({ hour: 2, snow: 0 }); r.put('molly', 400); r.put('ciggy', 800);
  let n = 0; while (!r.surprise.event && n++ < 6000) r.run(1, 1);
  assert.ok(r.surprise.event, 'a star came by itself');
  return r;
}
test('star: cut before half of its streak, or by a covered screen or the switch, gets the short retry; cut after the streak keeps the wait', () => {
  const cut = (secs, how) => {
    const r = naturalStar(); r.run(secs, 0.1);
    assert.ok(r.surprise.event, 'still running');
    if (how === 'cover') r.world([WIN7], [{ ...SCREEN, covered: true }]);
    else if (how === 'off') r.brain.setSettings({ surprises: false });
    else r.brain.setAway(true, { instant: true });
    r.run(0.5, 0.05); assert.equal(r.surprise.event, null);
    return r.surprise.nextIn.star;
  };
  assert.ok(cut(0.3, 'away') <= 60, 'early, away');
  assert.ok(cut(0.3, 'cover') <= 60, 'early, covered screen');
  assert.ok(cut(0.3, 'off') <= 60, 'early, switched off');
});
test('star: half-way is measured on the 1.8 s streak, not on the time the cats spend looking up', () => {
  let tried = 0;
  for (let seed = 1; seed < 40; seed++) {
    const r = rig({ hour: 2, snow: 0, seed }); r.put('molly', 400); r.put('ciggy', 800);
    let n = 0; while (!r.surprise.event && n++ < 6000) r.run(1, 1);
    if (!r.surprise.event || !r.surprise.roles.length) continue;   // want a star the cats look up at
    tried++;
    r.run(2.0, 0.1); assert.ok(r.surprise.event, 'the lookers keep it open past the streak');
    r.brain.setAway(true, { instant: true }); r.run(0.5, 0.05); assert.equal(r.surprise.event, null);
    assert.ok(r.surprise.nextIn.star >= 1200, `the whole streak was shown, so the full wait (seed ${seed}): ${r.surprise.nextIn.star}`);
    if (tried >= 2) break;
  }
  assert.ok(tried >= 1, 'found a star with lookers');
});
test('star: a Surprise me star cut early keeps the natural wait', () => {
  const r = rig({ hour: 2, snow: 0 }); r.put('molly', 400); r.put('ciggy', 800); r.run(5, 1);
  const before = r.surprise.nextIn.star; assert.ok(before > 100, `natural wait ${before}`);
  assert.equal(r.surprise.call('star', { force: true, roll: 0 }), true); r.run(0.3, 0.1);
  r.brain.setAway(true, { instant: true }); r.run(0.5, 0.05); assert.equal(r.surprise.event, null);
  assert.equal(r.surprise.nextIn.star, before);
});

test('plough: a deep drift is needed unless forced; a thin one refuses; one event at a time', () => {
  const r = rig({ snow: 0 }); r.brain.part('snowwatch').seed({ f: 0.5 });
  assert.equal(r.surprise.call('plough'), false); assert.equal(r.surprise.call('plough', { force: true }), true);
  assert.equal(r.surprise.call('star', { force: true }), false, 'busy');
  assert.equal(r.surprise.call('plough', { force: true }), false, 'not twice');
});

test('plough: it comes by itself 1.5 to 4 minutes after the drift is deep, then not again for 20 minutes of deep snow', () => {
  const r = rig(); r.deep();
  const starts = []; let was = false;
  r.run(4000, 1, () => { const e = r.surprise.event; if (e && !was) starts.push(r.now() - 100); was = !!e; });
  assert.ok(starts[0] >= 90 && starts[0] <= 270, `first at ${starts[0]}`);
  assert.ok(starts.length >= 2, `${starts.length} ploughs in 4000 s of heavy snow`);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 1200, `gap ${starts[i] - starts[i - 1]}`);
});

test('plough: a free cat near the start trots after it and is released at the end; a cat far off does not', () => {
  const r = rig({ snow: 0 }); r.deep(); r.put('molly', 240); r.put('ciggy', 1680); r.cat('pumpkin').gone = true;
  assert.equal(r.surprise.call('plough', { force: true, roll: 1 }), true);
  const { run } = r.surprise.event, nearId = run.dir > 0 ? 'molly' : 'ciggy', farId = nearId === 'molly' ? 'ciggy' : 'molly';
  const near = r.cat(nearId), far = r.cat(farId), farX = far.x;
  assert.equal(near.eng?.kind, 'surprise'); assert.equal(far.eng, null);
  let checked = 0, endAt = null, was = false;
  r.run(40, 0.1, f => {   // the brain clamps a cat's dt to 0.1 s: tick at that rate
    const p = f.plough;
    if (p && p.x !== undefined) {
      const prog = Math.abs(p.x - (run.dir > 0 ? run.x0 : run.x1)) / (run.x1 - run.x0);
      if (prog > 0.35 && prog < 0.9) { checked++; assert.ok(Math.abs(near.x - (p.x - run.dir * 2 * HW(r))) < 3 * HW(r), `follower at ${near.x}, plough ${p.x}`); }
    }
    if (was && !p && endAt === null) endAt = r.now();
    was = !!p;
  });
  assert.ok(checked > 10, `checked ${checked}`);
  assert.equal(far.x, farX, 'the far cat never moved'); assert.equal(far.eng, null);
  assert.equal(near.eng, null); assert.ok(Number.isFinite(near.dur));
});

test('plough: a cat standing in its path keeps her place; her snow lift steps down with the drift, never negative, never jumping', () => {
  for (const onWindow of [false, true]) {
    const r = rig({ snow: 0 }); r.deep(); r.cat('pumpkin').gone = true;
    const c = onWindow ? r.putOn('molly', 600, 7) : r.put('molly', 960);
    r.put('ciggy', onWindow ? 1500 : 1700);
    const x0 = c.x, y0 = c.y, surface = JSON.stringify(c.surface);
    assert.equal(r.surprise.call('plough', { force: true, mini: onWindow, roll: 0 }), true);
    assert.equal(r.surprise.event.run.mini, onWindow);
    const lifts = []; r.run(40, 0.25, f => { const e = f.cats.find(k => k.id === 'molly'); lifts.push(e.snowLift ?? 0); });
    assert.ok(lifts.some(v => v > 0), 'she was lifted at first');
    assert.ok(lifts.every(v => v >= 0), 'never negative');
    for (let i = 1; i < lifts.length; i++) assert.ok(lifts[i] <= lifts[i - 1] + 1e-9 && lifts[i - 1] - lifts[i] <= 0.6, `lift ${lifts[i - 1]} -> ${lifts[i]}`);
    assert.equal(lifts.at(-1), 0, 'the drift is gone');
    assert.deepEqual([c.x, c.y, JSON.stringify(c.surface), c.eng, c.state], [x0, y0, surface, null, 'sit'], 'she stood still the whole time');
  }
});

test('plough: mini on a window top uses its ledge, lowers that window, and vanishes when the window closes or moves or the season ends', () => {
  const ends = {
    closes: r => r.world([]),
    moves: r => r.world([{ ...WIN7, left: WIN7.left + 20, right: WIN7.right + 20 }]),
    season: r => r.brain.setSettings({ snow: 'off' }),
  };
  for (const [name, make] of Object.entries(ends)) {
    const r = rig({ snow: 0 }); r.deep(); r.put('molly', 1500); r.put('ciggy', 1700);
    assert.equal(r.surprise.call('plough', { force: true, mini: true, roll: 0 }), true, name);
    let p = null; r.run(3, 0.25, f => { p = f.plough || p; });
    assert.deepEqual([p.mini, p.y], [true, 500], name);
    assert.ok(Object.isFrozen(r.api.offer('snowwatch')), 'the snow pile offer seam is there');
    make(r); r.run(0.25);
    assert.equal(r.surprise.event, null, name); assert.equal(r.surprise.frame(r.now()), null, name);
  }
  const r = rig({ snow: 0 }); r.deep(); r.surprise.call('plough', { force: true, mini: true, roll: 0 });
  const before = r.api.offer('snowwatch').windowDepth(7); r.run(8, 0.25);
  assert.ok(r.api.offer('snowwatch').windowDepth(7) < before, 'the window top is thinner');
  assert.ok(r.api.offer('snowwatch').floorDepth() > 0.9, 'the floor drift is untouched by a mini plough (it only melts a little)');
});

test('star: forced at night it streaks across one screen, awake cats look up (wide eyes), sleepers do not, then everyone is released', () => {
  const r = rig({ hour: 2, snow: 0 }); r.put('molly', 400); r.put('ciggy', 800); r.cat('pumpkin').eng = { kind: 'bed', t0: r.now(), partner: null, max: Infinity };
  assert.equal(r.surprise.call('star', { force: true, roll: 1 }), true);
  const seen = [], faces = new Set(); r.run(8, 0.1, f => { if (f.star) seen.push(f.star); for (const c of f.cats) if (c.face === 'wide') faces.add(c.id); });
  assert.ok(seen.length >= 10 && seen.every(s => s.alpha >= 0 && s.alpha <= 1 && s.y <= 0.3 * 1080 && s.display === 1), `${seen.length} frames`);
  assert.deepEqual([...faces].sort(), ['ciggy', 'molly']);
  assert.equal(r.cat('pumpkin').eng.kind, 'bed', 'the sleeper is left alone');
  r.run(6); assert.ok(noSurpriseEng(r)); assert.equal(r.surprise.event, null);
});

test('star: by itself only at night (Day and presence on), about an hour apart; never by day or with Day and presence off', () => {
  const count = r => { let n = 0, last = null; r.run(3600 * 2, 2, () => { const e = r.surprise.event; if (e?.kind === 'star' && e.t0 !== last) { n++; last = e.t0; } }); return n; };
  const n = count(rig({ hour: 2, snow: 0 }));
  assert.ok(n >= 1 && n <= 3, `${n} stars in 2 h`);
  assert.equal(count(rig({ hour: 12, snow: 0 })), 0, 'never by day');
  assert.equal(count(rig({ hour: 2, snow: 0, settings: { dayPresence: false } })), 0, 'no notion of night without Day and presence');
});

test('gates: nothing starts and nothing runs under any gate, over a long run; the same run with the gates off shows an event', () => {
  const run = r => { let n = 0; r.run(1400, 1, f => { if (f.plough || f.star) n++; }); return n; };   // quiet time itself ends after 25 minutes
  const control = rig({ hour: 2 }); control.deep(); assert.ok(run(control) > 0, 'the control run shows an event in 1400 s');
  for (const [name, gate] of Object.entries(GATES)) {
    const r = rig({ hour: 2 }); r.deep(); gate(r);
    assert.equal(r.surprise.call('plough', { force: true }), false, name); assert.equal(r.surprise.call('star', { force: true }), false, name);
    assert.equal(run(r), 0, `${name}: nothing drawn in 1400 s`); assert.equal(r.surprise.event, null, name);
  }
});

test('gates: turning one on in the middle of an event ends it within one tick and releases the cats finite', () => {
  for (const [name, gate] of Object.entries(GATES)) {
    for (const kind of ['plough', 'star']) {
      const r = rig({ hour: 2, snow: 0 }); r.deep(); r.put('molly', 240); r.put('ciggy', 1680); r.put('pumpkin', 960);
      assert.equal(r.surprise.call(kind, { force: true, roll: 1 }), true, `${name}/${kind}`);
      const roled = r.surprise.roles.map(id => r.cat(id));
      assert.ok(roled.length >= 1, `${name}/${kind}: someone has a part`);
      r.run(1, 0.25);
      gate(r); r.run(0.25);
      assert.equal(r.surprise.event, null, `${name}/${kind}`); assert.equal(r.surprise.frame(r.now()), null, `${name}/${kind}`);
      assert.ok(noSurpriseEng(r), `${name}/${kind}`);
      assert.ok(roled.every(c => Number.isFinite(c.dur) || SLEEPS.has(name)), `${name}/${kind}: finite`);
    }
  }
});

test('idle: with nothing to do the part costs a countdown: no frame, no moving, no event; switched off it does not even count', () => {
  const r = rig(); r.run(60, 1);
  assert.equal(r.surprise.frame(r.now()), null); assert.equal(r.surprise.moving(r.now()), false); assert.equal(r.surprise.event, null);
  const off = rig({ settings: { surprises: false } }); off.deep(); off.run(300, 1);
  assert.deepEqual(off.surprise.nextIn, { plough: null, star: null }, 'a switched-off part never started counting');
  const on = rig(); on.deep(); on.run(30, 1);
  assert.ok(on.surprise.nextIn.plough > 0 && on.surprise.nextIn.plough < 240, 'an on part counts while deep snow lies');
});

test('offer: the slot is held while an event runs, the gate stays open for the holder, the 300 s gap runs from its end', () => {
  const r = rig({ snow: 0 }); r.deep(); r.put('molly', 240); r.put('ciggy', 1680);
  const o = r.api.offer('surprise');
  assert.ok(Object.isFrozen(o)); assert.deepEqual(Object.keys(o).sort(), ['allowed', 'claim', 'holder', 'register', 'release']);
  assert.equal(o.holder(), null); assert.equal(o.allowed(), true);
  assert.equal(r.surprise.call('plough', { force: true, roll: 1 }), true);
  assert.equal(o.holder(), 'plough'); assert.equal(o.claim('catfact', r.now()), false);
  for (const c of ids(r)) if (!c.eng) c.eng = { kind: 'treat', t0: r.now(), partner: null, max: 999 };
  assert.equal(o.allowed(), true, 'a follower or a looker never ends her own event; every cat engaged still leaves the gate open');
  let endT = null, was = true;
  r.run(40, 0.25, () => { if (was && !r.surprise.event) endT = r.now(); was = !!r.surprise.event; });
  assert.equal(o.holder(), null);
  assert.equal(o.claim('catfact', endT + 299), false); assert.equal(o.claim('catfact', endT + 301), true); o.release('catfact', endT + 302);
  r.brain.setSettings({ surprises: false }); assert.equal(o.allowed(), false);
});

/* ---------- E. art in code, the two extras, the frame routing ---------- */

const logOf = (paint, ...args) => { const log = []; const g = { fillStyle: '', fillRect: (x, y, w, h) => log.push([x, y, w, h, g.fillStyle, g.globalAlpha]) }; paint(g, ...args); return log; };

test('plough art: the pixel plough fits its box, is mirrored by flip, blinks its beacon, grows its mound', () => {
  const rects = (beacon, mound, flip) => logOf(paintPixelPlough, beacon, mound, 4, flip);
  const a = rects(true, 1, false);
  assert.ok(a.length >= 40 && a.every(([x, y, w, h]) => x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= PLOUGH_W * 4 && y + h <= PLOUGH_H * 4), `${a.length} rects`);
  const b = rects(true, 1, true);
  assert.deepEqual(a.map(([x, , w]) => PLOUGH_W * 4 - x - w).sort((p, q) => p - q), b.map(([x]) => x).sort((p, q) => p - q), 'flip mirrors every rectangle');
  assert.notDeepEqual(rects(true, 1, false), rects(false, 1, false), 'the beacon is lit in one picture and not the other');
  assert.ok(rects(true, 1, false).length > rects(true, 0.25, false).length, 'a bigger mound is more snow');
  assert.deepEqual(rects(true, 0.25, false), rects(true, 0.25, false), 'no randomness: a redraw looks the same');
});

test('star art: the pixel star is a bright head and a fading tail inside its strip', () => {
  const a = logOf(paintPixelStar, 4);
  assert.ok(a.length >= 20 && a.every(([x, y, w, h]) => x >= 0 && y >= 0 && x + w <= STAR_TAIL && y + h <= 12), `${a.length} rects`);
  const head = a.filter(([x]) => x >= STAR_TAIL - 8);
  assert.ok(head.some(r => r[4] === '#fffbe6'), 'a bright head at the right end');
  const alphas = a.map(r => r[5]).filter(v => v !== undefined);
  assert.ok(Math.min(...alphas) < 0.2 && Math.max(...alphas) <= 1);
});

// A fake DOM, as the treat extra's test: elements that keep their style and attributes, and a context that counts draw calls.
function fakeDom() {
  const made = [];
  globalThis.document = { createElement: tag => { const el = { tag, style: {}, attrs: {}, width: 0, height: 0, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; },
    getContext() { return (this.ctx ??= new Proxy({ calls: 0 }, { get: (o, k) => (k === 'calls' ? o.calls : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : (...a) => { o.calls++; return undefined; }), set: () => true })); } }; made.push(el); return el; } };
  globalThis.innerWidth = 2560; globalThis.innerHeight = 1440;
  return { made, stage: { append() {}, insertBefore() {} }, setStyle: (el, k, v) => { el.style[k] = v; }, done() { delete globalThis.document; delete globalThis.innerWidth; delete globalThis.innerHeight; } };
}
const SET = { look: 'pixel', size: 'M' };

test('plough extra: draws frame.plough on its own screen only, under the cats, takes no click, hides without a frame, mini is smaller, mirrored going left', async () => {
  const { create } = await import('../src/renderer/extras/plough.mjs');
  const d = fakeDom();
  try {
    const x = create({ stage: d.stage, api: {}, setStyle: d.setStyle });
    const el = d.made[0];
    assert.equal(el.style.pointerEvents, 'none'); assert.equal(el.attrs['aria-hidden'], 'true'); assert.equal(el.style.zIndex, '0'); assert.equal(el.className, 'plough');
    const origin = { x: 1920, y: 0 }, view = { origin, settings: SET, dpr: 1 };
    x.draw({}, view); assert.equal(el.style.display, 'none');
    const f = { x: 2400, y: 1040, dir: 1, mini: false, mound: 1, display: 2, owner: { x: 1920, y: 0 } };
    x.draw({ plough: f }, view);
    assert.equal(el.style.display, ''); assert.match(el.style.transform, /translate\(-?\d+px,\d+px\)/);
    assert.equal(el.style.imageRendering, 'pixelated');
    const full = parseFloat(el.style.width);
    x.draw({ plough: { ...f, mini: true } }, view);
    assert.ok(parseFloat(el.style.width) < full && parseFloat(el.style.width) > 0.4 * full, `mini ${el.style.width} of ${full}`);
    const ctx = el.getContext('2d'), before = ctx.calls;
    x.draw({ plough: { ...f, mini: true } }, view); assert.equal(ctx.calls, before, 'nothing is repainted while nothing changed');
    x.draw({ plough: { ...f, mini: true, dir: -1 } }, view); assert.ok(ctx.calls > before, 'going left repaints (mirrored)');
    x.draw({ plough: { ...f, owner: { x: 0, y: 0 } } }, view); assert.equal(el.style.display, 'none', 'another screen\'s plough is off this one');
    x.draw({ plough: { ...f, x: 100, owner: null } }, view); assert.equal(el.style.display, 'none', 'far outside the screen');
    x.draw({ plough: f }, { origin, settings: { look: 'photo', size: 'M' }, dpr: 1 }); assert.equal(el.style.imageRendering, 'auto');
    x.draw({ plough: null }, view); assert.equal(el.style.display, 'none');
    x.dispose(); assert.equal(el.removed, true);
  } finally { d.done(); }
});

test('star extra: draws frame.star rotated and faded, above the cats, takes no click, hides without a frame or on another screen', async () => {
  const { create } = await import('../src/renderer/extras/star.mjs');
  const d = fakeDom();
  try {
    const x = create({ stage: d.stage, api: {}, setStyle: d.setStyle });
    const el = d.made[0];
    assert.equal(el.style.pointerEvents, 'none'); assert.equal(el.attrs['aria-hidden'], 'true'); assert.equal(el.style.zIndex, '2'); assert.equal(el.className, 'star');
    const origin = { x: 1920, y: 0 }, view = { origin, settings: SET, dpr: 1 };
    x.draw({}, view); assert.equal(el.style.display, 'none');
    x.draw({ star: { x: 2600, y: 200, ang: 0.25, alpha: 0.5, display: 2, owner: { x: 1920, y: 0 } } }, view);
    assert.equal(el.style.display, ''); assert.match(el.style.transform, /rotate\(0\.25rad\)/); assert.equal(el.style.opacity, '0.50');
    const ctx = el.getContext('2d'), n = ctx.calls;
    x.draw({ star: { x: 2700, y: 220, ang: 0.3, alpha: 1, display: 2, owner: { x: 1920, y: 0 } } }, view);
    assert.equal(ctx.calls, n, 'the streak is painted once and only moved');
    x.draw({ star: { x: 2600, y: 200, ang: 0.25, alpha: 0.5, display: 2, owner: { x: 0, y: 0 } } }, view); assert.equal(el.style.display, 'none');
    x.draw({ star: null }, view); assert.equal(el.style.display, 'none');
    x.dispose(); assert.equal(el.removed, true);
  } finally { d.done(); }
});

test('the extras are installed', () => { for (const n of ['plough', 'star', 'santa']) assert.ok(EXTRA_NAMES.includes(n), n); });

/* ---------- "Surprise me": one surprise right now, through the registry later surprises add themselves to ---------- */

test('surprise me: the star any time, the plough only with deep snow, registered kinds join, every gate applies, one at a time', () => {
  const r = rig({ snow: 0 }); r.put('molly', 400); r.put('ciggy', 1400);
  assert.deepEqual(r.surprise.choices(), ['star'], 'no deep snow: only the star, by day too (on demand needs no night)');
  r.deep();
  assert.deepEqual(r.surprise.choices(), ['plough', 'star']);
  assert.deepEqual(r.brain.surpriseChoices(), ['plough', 'star'], 'the brain asks the part');
  // a later surprise registers itself through the offer
  const o = r.api.offer('surprise'); let started = 0, ok = false;
  o.register('santa', { can: () => ok, start: () => { started++; return o.claim('santa', r.now()); } });
  assert.deepEqual(r.surprise.choices(), ['plough', 'star'], 'its own can() says no');
  ok = true; assert.deepEqual(r.surprise.choices(), ['plough', 'star', 'santa']);
  assert.throws(() => o.register('plough', { can: () => true, start: () => true }), /already/, 'a kind registers once');
  // on demand: something starts, and nothing else while it runs
  const kind = r.brain.surpriseNow();
  assert.ok(['plough', 'star', 'santa'].includes(kind), String(kind)); assert.ok(r.surprise.event || kind === 'santa');
  assert.deepEqual(r.brain.surpriseChoices(), [], 'one at a time: none can start while the slot is held');
  assert.equal(r.brain.surpriseNow(), null);
  assert.equal(r.brain.surpriseNow(), null);
  // each gate empties the list and refuses the call
  for (const [name, gate] of Object.entries(GATES)) {
    const g = rig({ snow: 0 }); g.deep(); gate(g);
    assert.deepEqual(g.brain.surpriseChoices(), [], name); assert.equal(g.brain.surpriseNow(), null, name);
  }
  // the 300 s gap after an event does not hold an on-demand surprise back (the scheduler's wait is not the owner's)
  const q = rig({ snow: 0, hour: 12 }); q.put('molly', 400);
  assert.equal(q.brain.surpriseNow() !== null, true); q.run(10, 0.1); assert.equal(q.surprise.event, null);
  assert.equal(q.brain.surpriseNow() !== null, true, 'a second one at once');
  // out of snow season the plough is never offered, even with a deep pile seeded
  const s = rig({ snow: 0, date: new Date(2026, 5, 15) }); s.deep(); assert.deepEqual(s.surprise.choices(), ['star']);
});

test('surprise me: the choice is random but seeded, and a surprise that fails to start falls through to the next', () => {
  const picks = new Set();
  for (let seed = 1; seed <= 20; seed++) { const r = rig({ snow: 0, seed }); r.deep(); r.put('molly', 400); picks.add(r.brain.surpriseNow()); }
  assert.deepEqual([...picks].sort(), ['plough', 'star']);
  const r = rig({ snow: 0 }); r.put('molly', 400);
  const o = r.api.offer('surprise'); o.register('catfact', { can: () => true, start: () => false });
  for (let i = 0; i < 6; i++) { const k = r.brain.surpriseNow(); assert.equal(k, 'star', 'the failing one never counts as started'); r.run(10, 0.1); }
});

test('surprise me: the 300 s gap does not hold a registered kind back (Santa, a cat fact), only the day plans and waits respect it', () => {
  // a star just ended: the slot is in its gap. A plain claim (the day plan's) is refused, but Surprise me gets Santa.
  const g = rig({ snow: 0, hour: 12 }); g.put('molly', 400);
  const og = g.api.offer('surprise');
  og.register('santa', { can: () => true, start: () => og.claim('santa', g.now()) });
  assert.equal(og.claim('star', g.now()), true); og.release('star', g.now()); g.run(10, 0.1);
  assert.equal(og.claim('santa', g.now()), false, 'a plain claim inside the gap is refused');
  let got = false;
  for (let seed = 1; seed <= 30 && !got; seed++) {
    const q = rig({ snow: 0, hour: 12, seed }); q.put('molly', 400);
    const oq = q.api.offer('surprise'); oq.register('santa', { can: () => true, start: () => oq.claim('santa', q.now()) });
    oq.claim('star', q.now()); oq.release('star', q.now()); q.run(10, 0.1);
    if (q.brain.surpriseNow() === 'santa') { got = true; assert.equal(oq.holder(), 'santa'); }
  }
  assert.ok(got, 'Surprise me can start a registered kind inside the gap');
  // outside surpriseNow the gap holds again: a registered start() called directly is refused
  const w = rig({ snow: 0, hour: 12 }); const ow = w.api.offer('surprise'); let impl;
  ow.register('santa', impl = { can: () => true, start: () => ow.claim('santa', w.now()) });
  ow.claim('star', w.now()); ow.release('star', w.now()); w.run(10, 0.1);
  assert.equal(impl.start(), false, 'demand is only true inside surpriseNow');
});

test('tray key: the surprise state is part of brain.activities, so the Surprise me item is rebuilt when a surprise starts and ends and when the gate opens', () => {
  const r = rig({ snow: 0 }); r.put('molly', 400); r.put('ciggy', 1400); r.run(1, 0.5);
  const idle = activityKey(r.brain);
  assert.ok(r.brain.surpriseChoices().length > 0);
  assert.ok(r.brain.surpriseNow()); r.run(0.1, 0.05);
  const during = activityKey(r.brain); assert.notEqual(during, idle, 'a surprise running changes the key');
  r.run(30, 0.5); assert.equal(r.surprise.event, null);
  assert.notEqual(activityKey(r.brain), during, 'it ends: the key changes again');
  // the gate: cats away then back (Bring the cats back) changes the key and the choices come back with it
  const open = activityKey(r.brain);
  r.brain.setAway(true, { instant: true }); r.run(0.2, 0.05); const shut = activityKey(r.brain); assert.notEqual(shut, open); assert.ok(shut.includes('surprise="shut"'), shut);
  r.brain.setAway(false, { instant: true }); r.run(0.2, 0.05);
  let back = activityKey(r.brain); for (let i = 0; i < 100 && r.brain.surpriseChoices().length === 0; i++) { r.run(0.1, 0.05); back = activityKey(r.brain); }
  assert.ok(r.brain.surpriseChoices().length > 0); assert.ok(back.includes('surprise="open"'), back);
  assert.equal(r.brain.activities.surprise, 'open');
});

test('brain seam: a part declaring surprise: true is ticked at the surprise rate (Balanced: 42 ms); other moving parts keep the moving rate', () => {
  let clock = 100, on = false, plain = false;
  const stub = { kind: 'surprisestub', surprise: true, moving: () => on };
  const other = { kind: 'otherstub', moving: () => plain };
  const brain = createBrain({ now: () => clock, random: () => 0.5, pickRandom: () => 0.5, partRandom: () => 0.5, cats: starters, partFactories: [() => stub, () => other] });
  brain.setWorld({ windows: [], displays: [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } }] });
  brain.setSettings({ graphics: 'balanced' });   // 24 pictures a second: faster than the 50 ms moving rate, so 'both' shows the min()
  const rate = () => { clock += 0.05; return brain.tick().rate; };
  assert.equal(rate(), 250, 'nothing moving: the rest rate');
  on = true; assert.equal(rate(), 42, 'a surprise part moving: the surprise rate');
  brain.setGovernor({ movingMs: 100, saver: true }); assert.equal(rate(), 100, 'a battery saver is never given a faster surprise');
  brain.setGovernor({}); on = false; plain = true; assert.equal(rate(), 50, 'an ordinary moving part keeps the moving rate');
  on = true; assert.equal(rate(), 42, 'both: the smaller');
});
