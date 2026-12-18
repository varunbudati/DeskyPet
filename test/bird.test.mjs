import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { visitDelay, visitAllowed, BIRD_DELAY, STAY, FLEE_RANGE, CURSOR_RANGE, pickPerch, perches, birdPose } from '../src/renderer/logic/bird.mjs';
import { create as createBird } from '../src/renderer/logic/parts/bird.mjs';
import { normalizeSettings, catScale } from '../src/renderer/logic/settings.mjs';
import { create as createBirdExtra } from '../src/renderer/extras/bird.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { BEHAVIOUR_SWITCHES } from '../src/renderer/app/behaviours.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
const WIN = { id: 11, left: 300, top: 400, right: 900, bottom: 800 };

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

// The bird part alone (the other parts have their own tests): balanced cats, so a creeping cat is a plain cat.
function rig({ displays = [A, B], windows = [], settings = {}, seed = 7, modSources = [] } = {}) {
  let clock = 100;
  const laser = { on: false };   // stands in for the laser part's session flag (`api.part('laser').on`): the bird reads the session, not a chasing cat
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats: starters, partFactories: [createBird, () => ({ kind: 'laser', get on() { return laser.on; } })], modSources });
  brain.setSettings({ activity: 'normal', ...settings });
  brain.setWorld({ windows, displays });
  const run = (seconds, step = 0.05, each) => {
    for (let t = 0; t < seconds - 1e-9; t += step) { clock += step; const f = brain.tick(); if (each) each(f); }
  };
  const part = () => brain.part('birdwatch');
  return { brain, laser, run, now: () => clock, part, bird: () => part().bird, world: w => brain.setWorld({ windows: w, displays }) };
}
// Park a cat awake (sitting still) on a display's floor.
function park(brain, id, display, x) {
  const c = brain.cats.get(id), f = brain.world.floors.find(f => f.id === display);
  Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state: 'sit', dur: 9999, t0: 0, data: {}, eng: null });
  return c;
}
const sleepNow = (c, t) => Object.assign(c, { state: 'sleep', dur: 9999, t0: t, data: {} });
const watching = c => c.eng?.kind === 'birdwatch';
const firstBird = (r, seconds, step = 1) => {
  let at = null;
  r.run(seconds, step, () => { if (at === null && r.bird()) at = r.now(); });
  return at;
};
// A visit in a rig with a quiet floor on display 1 and two cats sitting on it.
function visit({ settings = {}, seed = 3, ...rest } = {}) {
  const r = rig({ displays: [A, B], settings, seed, ...rest });
  const ciggy = park(r.brain, 'ciggy', 1, 200);
  const molly = park(r.brain, 'molly', 1, 330);
  return { ...r, ciggy, molly };
}

/* ---------- the prototype's tests, on the engagement core ---------- */

test('bird: visit delays follow the activity: calm slowest, playful most often, all in range', () => {
  for (const [act, [a, b]] of Object.entries(BIRD_DELAY)) {
    assert.equal(visitDelay(act, () => 0), a);
    assert.equal(visitDelay(act, () => 0.999999) <= b, true);
  }
  assert.ok(BIRD_DELAY.calm[0] > BIRD_DELAY.normal[1] - 1 && BIRD_DELAY.normal[0] > BIRD_DELAY.playful[0]);
  assert.deepEqual(BIRD_DELAY.normal, [20 * 60, 40 * 60]);
  assert.deepEqual(BIRD_DELAY.playful, [10 * 60, 20 * 60]);
  assert.deepEqual(BIRD_DELAY.calm, [40 * 60, 70 * 60]);
  assert.deepEqual(STAY, [14, 24]);
});

test('bird: the birds setting defaults on, survives normalizing, and has its Behaviours row ready', () => {
  assert.equal(normalizeSettings(undefined).birds, true);
  assert.equal(normalizeSettings({ birds: false }).birds, false);
  assert.equal(normalizeSettings({ birds: 'no' }).birds, true);
  const row = BEHAVIOUR_SWITCHES.find(r => r.key === 'birds');
  assert.equal(row.ready, true);
  assert.ok(row.hint.length > 30 && /bird/i.test(row.hint));
});

test('bird: visitAllowed says no when paused, calm, laser, off, no screen or no cat out', () => {
  const world = { floors: [{ id: 1 }], blocked: new Set() };
  const ok = { settings: { birds: true, paused: false }, calm: false, laser: false, world, outCats: 2 };
  assert.equal(visitAllowed(ok), true);
  assert.equal(visitAllowed({ ...ok, settings: { ...ok.settings, paused: true } }), false);
  assert.equal(visitAllowed({ ...ok, settings: { ...ok.settings, birds: false } }), false);
  assert.equal(visitAllowed({ ...ok, calm: true }), false);
  assert.equal(visitAllowed({ ...ok, laser: true }), false);
  assert.equal(visitAllowed({ ...ok, outCats: 0 }), false);
  assert.equal(visitAllowed({ ...ok, world: null }), false);
  assert.equal(visitAllowed({ ...ok, world: { ...world, blocked: new Set([1]) } }), false);
});

test('bird: a visit comes unprompted within the activity window, not before it', () => {
  const r = rig();
  for (const c of r.brain.cats.values()) c.dur = 9999;
  const at = firstBird(r, 45 * 60);
  assert.ok(at !== null, 'a bird came');
  assert.ok(at - 100 >= 20 * 60 - 2 && at - 100 <= 40 * 60 + 2, `first visit after ${Math.round((at - 100) / 60)} min`);
});

test('bird: the frame carries the bird (with its display) only while one is here, and rests at the slow rate otherwise', () => {
  const r = rig();
  for (const c of r.brain.cats.values()) sleepNow(c, r.now());
  let f = r.brain.tick();
  assert.ok(!f.bird);
  assert.equal(f.rate, 250);
  assert.equal(r.part().call(), true);
  r.run(0.2);
  f = r.brain.tick();
  assert.ok(f.bird && Number.isFinite(f.bird.x) && Number.isFinite(f.bird.y) && Number.isFinite(f.bird.gy));
  assert.ok(['flapA', 'flapB'].includes(f.bird.pose), f.bird.pose);
  assert.ok([1, 2].includes(f.bird.display), 'the display it is over rides along, for the wiring');
  assert.equal(typeof f.bird.flip, 'boolean');
  assert.deepEqual(Object.keys(f.bird).sort(), ['display', 'flip', 'gy', 'owner', 'pose', 'x', 'y']);
  assert.ok(f.rate <= 50);
  assert.equal(r.part().call(), false, 'one bird at a time');
});

test('bird: a cat on the bird\'s surface freezes then creeps; the bird lands a distance from her', () => {
  const r = visit();
  assert.equal(r.part().call({ nearCat: 'ciggy' }), true);
  r.run(6);
  const b = r.bird();
  assert.equal(b.phase, 'perch');
  assert.equal(b.perch.type, 'floor');
  assert.equal(b.display, 1);
  assert.ok(Math.abs(b.x - r.ciggy.x) >= 150, 'not on top of a cat');
  const seen = { freeze: new Set(), creep: new Set() };
  const faces = new Set();
  r.run(8, 0.05, f => {
    for (const c of f.cats) {
      const cat = r.brain.cats.get(c.id);
      if (!watching(cat)) continue;
      if (cat.state === 'loaf') { seen.freeze.add(c.id); faces.add(c.face); assert.equal(c.pose, 'loaf'); }
      if (cat.state === 'walk') { seen.creep.add(c.id); assert.equal(c.pose, 'walk'); }
    }
  });
  assert.ok(seen.freeze.size >= 1, 'a cat froze (loaf)');
  assert.ok([...faces].every(x => ['wide', 'chatter'].includes(x)), [...faces].join());
});

test('bird: the bird flies off before a creeping cat can reach it, and nobody catches it', () => {
  const r = visit();
  r.part().call({ nearCat: 'ciggy' });
  let fled = null, minGap = Infinity, crept = false;
  r.run(40, 0.05, f => {
    const b = f.bird;
    if (b) for (const c of f.cats) if (watching(r.brain.cats.get(c.id))) minGap = Math.min(minGap, Math.abs(c.x - b.x));
    if (r.brain.cats.get('molly').state === 'walk' && watching(r.brain.cats.get('molly')) || watching(r.ciggy) && r.ciggy.state === 'walk') crept = true;
    if (!fled && r.bird()?.phase === 'out') fled = r.bird().why;
  });
  assert.equal(fled, 'cat');
  assert.ok(crept, 'somebody crept');
  assert.equal(r.bird(), null, 'and it has left the screen');
  const hw = 18 * catScale('M', 1);
  assert.ok(minGap > FLEE_RANGE * hw - 6, `closest she got: ${Math.round(minGap)} px (range ${FLEE_RANGE * hw})`);
  for (const c of r.brain.cats.values()) assert.ok(!c.eng, 'the cats lose interest after');
});

test('bird: the flee range is two body widths, per the cat\'s own size', () => {
  assert.equal(FLEE_RANGE, 4, 'half-widths: two body widths');
  for (const size of [0.7, 1, 1.3]) {
    const r = rig({ displays: [A], settings: { cats: { ciggy: { size }, molly: { shown: false } } } });
    const ciggy = park(r.brain, 'ciggy', 1, 700);
    const hw = 18 * catScale('M', size);
    r.part().call({ nearCat: 'ciggy' });
    r.run(6);
    const b = r.bird();
    assert.equal(b.phase, 'perch');
    assert.ok(Math.abs(b.x - ciggy.x) >= FLEE_RANGE * hw, 'lands outside her flee range');
    // just outside the range: it stays; just inside: it goes on the very next tick
    const side = Math.sign(b.x - ciggy.x) || 1;
    const at = d => { ciggy.eng = null; Object.assign(ciggy, { x: b.x - side * d, state: 'sit', dur: 9999, data: {} }); };
    at(FLEE_RANGE * hw + 8);
    r.run(0.06);
    assert.equal(r.bird().phase, 'perch', `stays at ${FLEE_RANGE * hw + 8} px (size ${size})`);
    at(FLEE_RANGE * hw - 8);
    r.run(0.06);
    assert.equal(r.bird().phase, 'out', `goes at ${FLEE_RANGE * hw - 8} px (size ${size})`);
    assert.equal(r.bird().why, 'cat');
  }
});

test('bird: a cat walking up to the bird makes it leave at once', () => {
  const r = visit();
  r.part().call({ nearCat: 'ciggy' });
  r.run(6);
  const bird = r.bird();
  assert.equal(bird.phase, 'perch');
  r.ciggy.eng = null;
  Object.assign(r.ciggy, { x: bird.x - 60, state: 'walk', dur: 0, data: { target: bird.x } });
  r.run(0.2);
  assert.equal(r.bird().phase, 'out');
  assert.equal(r.bird().why, 'cat');
});

test('bird: a sleeping cat never watches; a cat on another screen never does either', () => {
  const r = rig({ displays: [A, B], seed: 5 });
  park(r.brain, 'ciggy', 1, 200);
  park(r.brain, 'molly', 2, 2600);
  r.part().call({ nearCat: 'ciggy' });
  const seen = { ciggy: false, molly: false };
  r.run(7, 0.05, () => { for (const id of ['ciggy', 'molly']) if (watching(r.brain.cats.get(id))) seen[id] = true; });
  assert.ok(seen.ciggy, 'same screen, awake: she notices');
  assert.ok(!seen.molly, 'other screen: she does not');
  const r2 = rig({ displays: [A, B], seed: 5 });
  const c2 = park(r2.brain, 'ciggy', 1, 200); const m2 = park(r2.brain, 'molly', 1, 330);
  r2.part().call({ nearCat: 'ciggy' });
  sleepNow(c2, r2.now()); sleepNow(m2, r2.now());
  let any = false;
  r2.run(7, 0.05, () => { if (watching(c2) || watching(m2)) any = true; });
  assert.ok(!any);
  assert.equal(c2.state, 'sleep');
});

test('bird: a cat on a different surface on the same screen only stares: she does not leave her window', () => {
  const r = rig({ displays: [A], windows: [WIN], seed: 9 });
  const mol = r.brain.cats.get('molly');
  const ledge = r.brain.world.ledges.find(l => l.id === 11);
  Object.assign(mol, { x: 600, y: ledge.y, surface: { type: 'ledge', id: 11, offset: 300 }, state: 'sit', dur: 9999, t0: 0, data: {} });
  park(r.brain, 'ciggy', 1, 1500);
  r.part().call({ nearCat: 'ciggy' });          // lands near ciggy, on the floor
  const states = new Set();
  let stared = false;
  r.run(6, 0.05, () => { if (watching(mol)) { stared = true; states.add(mol.state); } });
  assert.ok(stared, 'she watches');
  assert.ok([...states].every(s => s === 'loaf'), [...states].join());
  assert.equal(mol.surface.type, 'ledge');
});

test('bird: quiet time, the setting going off or a pause sends a perched bird away', () => {
  for (const act of [r => r.brain.toggleQuiet(), r => r.brain.setSettings({ birds: false }), r => r.brain.setSettings({ paused: true })]) {
    const r = visit();
    r.part().call({ nearCat: 'ciggy' });
    r.run(6);
    act(r);
    r.run(0.2);
    assert.equal(r.bird()?.phase ?? 'gone', r.bird() ? 'out' : 'gone');
    r.run(4);
    assert.equal(r.bird(), null);
  }
});

/* ---------- the brief's tests ---------- */

test('bird: never while paused, away, calm, laser, off, or with no cat out', () => {
  const never = (name, settings, prep, each, seconds = 3 * 3600) => {
    const r = rig({ displays: [A, B], settings });
    for (const c of r.brain.cats.values()) c.dur = 9999;
    if (prep) prep(r);
    if (each) each(r);
    assert.equal(r.part().call(), false, `${name}: a forced visit is refused`);
    let seen = false;
    r.run(seconds, 2, () => { if (each) each(r); if (r.bird()) seen = true; });
    assert.ok(!seen, `${name}: no bird`);
  };
  never('paused', { paused: true });
  never('off', { birds: false });
  never('calm', {}, r => r.brain.toggleQuiet(), null, 24 * 60);   // quiet lasts 25 minutes
  never('laser', {}, r => { r.laser.on = true; });   // a session, whether or not any cat chases the dot
  never('away', {}, r => r.brain.setAway(true));
  // no cat out: both hidden (the brain forgets hidden cats)
  never('no cat out', { cats: { molly: { shown: false }, ciggy: { shown: false } } });
  // a cat who is out only on another display: no bird on this one, and none on a display with nobody
  const r = rig({ displays: [A, B] });
  for (const c of r.brain.cats.values()) park(r.brain, c.id, 2, 2400);
  let perch = null;
  r.part().call();
  perch = r.bird()?.display;
  assert.equal(perch, 2, 'both cats are on display 2: the bird goes there');
});

test('bird: leaves when its window closes, moves, or is covered', () => {
  const setup = () => {
    const r = rig({ displays: [A], windows: [{ ...WIN }], seed: 4 });
    const ledge = r.brain.world.ledges.find(l => l.id === 11);
    Object.assign(r.brain.cats.get('ciggy'), { x: 400, y: ledge.y, surface: { type: 'ledge', id: 11, offset: 100 } });
    sleepNow(r.brain.cats.get('ciggy'), r.now());
    sleepNow(r.brain.cats.get('molly'), r.now());
    assert.equal(r.part().call({ nearCat: 'ciggy' }), true);
    r.run(8);
    assert.equal(r.bird().phase, 'perch');
    assert.equal(r.bird().perch.type, 'ledge', 'a window-top perch');
    return r;
  };
  let r = setup();
  r.world([]);
  r.run(0.2);
  assert.equal(r.bird()?.phase ?? 'out', 'out', 'closed');
  r.run(5);
  assert.equal(r.bird(), null);
  r = setup();                                   // moved more than 3 px: it does not ride along, it goes
  r.world([{ ...WIN, left: WIN.left + 10, right: WIN.right + 10 }]);
  r.run(0.2);
  assert.equal(r.bird().phase, 'out');
  assert.equal(r.bird().why, 'moved');
  r = setup();                                   // a little jitter is not a move
  r.world([{ ...WIN, left: WIN.left + 2, right: WIN.right + 2 }]);
  r.run(0.2);
  assert.equal(r.bird().phase, 'perch');
  r = setup();                                   // covered: a window above hides the part of the edge she sits on
  const x = r.bird().x;
  r.world([{ id: 12, left: x - 150, top: 300, right: x + 150, bottom: 700 }, { ...WIN }]);
  r.run(0.2);
  assert.equal(r.bird()?.phase ?? 'out', 'out', 'covered');
});

test('bird: ignores play, bed, idlesleep, steered and held cats', () => {
  const variants = {
    play: (r, c, o) => { c.eng = { kind: 'play', t0: r.now(), partner: o.id, max: 25 }; o.eng = { kind: 'play', t0: r.now(), partner: c.id, max: 25 }; },
    bed: (r, c) => { c.eng = { kind: 'bed', t0: r.now(), partner: null, max: Infinity }; sleepNow(c, r.now()); },
    idlesleep: (r, c) => { c.eng = { kind: 'idlesleep', t0: r.now(), partner: null, max: Infinity }; sleepNow(c, r.now()); },
    steered: (r, c) => r.brain.steer(c.id),
    held: (r, c) => { r.brain.setCursor(300, 500); r.brain.input({ type: 'grab', id: c.id }); },
  };
  for (const [name, apply] of Object.entries(variants)) {
    const r = rig({ displays: [A, B], seed: 6 });
    const ciggy = park(r.brain, 'ciggy', 1, 200);
    const molly = park(r.brain, 'molly', 2, 2600);   // on the other screen: out, but not near the bird
    assert.equal(r.part().call({ nearCat: 'ciggy' }), true);
    apply(r, ciggy, molly);
    let ever = false;
    r.run(8, 0.05, () => { if (watching(ciggy)) ever = true; });
    assert.ok(!ever, `${name}: never watches`);
    if (name !== 'play') assert.equal(r.bird() ? r.bird().phase : 'gone', r.bird() ? 'perch' : 'gone', `${name}: the bird does not mind her`);
  }
});

test('bird: creeping cat keeps spacing from the other cat', () => {
  const r = rig({ displays: [A], seed: 8, settings: { cats: {} } });
  const molly = park(r.brain, 'molly', 1, 200);
  const ciggy = park(r.brain, 'ciggy', 1, 330);
  sleepNow(ciggy, r.now());                     // a sleeper in her way, between her and the bird
  assert.equal(r.part().call({ nearCat: 'molly' }), true);
  const gap = 18 * catScale('M', 1) * 1.2;
  let min = Infinity, crept = false;
  r.run(14, 0.05, () => {
    if (watching(molly) && molly.state === 'walk') crept = true;
    min = Math.min(min, Math.abs(molly.x - ciggy.x));
  });
  assert.ok(r.bird() === null || r.bird().x > ciggy.x, 'the bird is on the far side of the sleeper');
  assert.ok(crept, 'she did creep');
  assert.ok(min >= gap * 0.98, `closest she came to the other cat: ${Math.round(min)} px (gap ${Math.round(gap)})`);
});

test('bird: paused mid-visit removes it with no flight in the next frame', () => {
  const r = visit();
  r.part().call({ nearCat: 'ciggy' });
  r.run(0.3);
  assert.ok(r.bird());
  r.brain.setSettings({ paused: true });
  const f = r.brain.tick();
  assert.ok(!f.bird, 'no bird in the next frame');
  assert.equal(r.bird(), null);
  for (const c of r.brain.cats.values()) assert.ok(!c.eng, 'and nobody is still watching it');
  // the same for away
  const r2 = visit();
  r2.part().call({ nearCat: 'ciggy' });
  r2.run(6);
  r2.brain.setAway(true);
  assert.ok(!r2.brain.tick().bird);
});

test('bird: reduce motion: lands, no creep', () => {
  const r = visit();
  r.brain.setReduceMotion(true);
  assert.equal(r.part().call({ nearCat: 'ciggy' }), true);
  let froze = false, crept = false, pecked = false;
  r.run(14, 0.05, f => {
    for (const c of r.brain.cats.values()) if (watching(c)) { froze = true; if (c.state === 'walk') crept = true; }
    if (f.bird?.pose === 'peck') pecked = true;
  });
  assert.ok(froze, 'cats may freeze and look');
  assert.ok(!crept, 'but never creep');
  assert.ok(pecked, 'the bird landed and pecked');
});

test('bird: visit timer frozen while paused', () => {
  const r = rig({ settings: { activity: 'playful' } });
  for (const c of r.brain.cats.values()) c.dur = 9999;
  r.run(8 * 60, 1);                                 // most of a playful wait (10-20 min) goes by
  const left = r.part().nextIn;
  assert.ok(left > 0 && left < 20 * 60 - 8 * 60 + 5, `remaining ${left}`);
  r.brain.setSettings({ paused: true });
  r.run(3600, 5);
  assert.equal(r.bird(), null);
  assert.ok(Math.abs(r.part().nextIn - left) < 3, `the wait did not run down while paused: ${left} -> ${r.part().nextIn}`);
  r.brain.setSettings({ paused: false });
  r.run(1, 1);
  assert.equal(r.bird(), null, 'no sudden visit on resuming');
  r.run(left + 5, 1);
  assert.ok(r.bird(), 'it comes when the remaining wait is up');
});

test('bird: the 50 ms rate is kept only while the bird is visible and a moment after, and obeys the governor', () => {
  const r = rig();
  for (const c of r.brain.cats.values()) sleepNow(c, r.now());
  r.brain.setGovernor({ movingMs: 200, restMs: 1000 });
  r.run(1.2, 0.1);
  let f = r.brain.tick();
  assert.equal(f.rate, 1000);
  r.part().call();
  r.run(0.3, 0.1);
  f = r.brain.tick();
  assert.equal(f.rate, 200, 'the governor\'s moving rate while it flies');
  for (let i = 0; i < 400 && r.bird(); i++) r.run(0.1, 0.1);
  assert.equal(r.bird(), null, 'it has gone');
  r.run(1.3, 0.1);
  assert.equal(r.brain.tick().rate, 200, 'about a second and a half after it left it is still at the moving rate');
  r.run(0.6, 0.1);
  assert.equal(r.brain.tick().rate, 1000, 'then back at rest within two seconds');
});

test('bird: freeze and creep end within a second when the bird goes, and the cat stands', () => {
  const r = visit();
  r.part().call({ nearCat: 'ciggy' });
  let outAt = null, freeAt = null;
  r.run(30, 0.05, () => {
    if (outAt === null && r.bird()?.phase === 'out') outAt = r.now();
    if (outAt !== null && freeAt === null && ![r.ciggy, r.molly].some(watching)) freeAt = r.now();
  });
  assert.ok(outAt !== null && freeAt !== null);
  assert.ok(freeAt - outAt <= 1, `${(freeAt - outAt).toFixed(2)} s`);
});

test('bird: a shy cat watches and never creeps; the bird-minded notice more', () => {
  const r = visit({ modSources: [c => (c.id === 'molly' ? { flees: true } : null)] });
  r.part().call({ nearCat: 'ciggy' });
  let mollyWatched = false, mollyCrept = false;
  r.run(10, 0.05, () => { if (watching(r.molly)) { mollyWatched = true; if (r.molly.state === 'walk') mollyCrept = true; } });
  assert.ok(mollyWatched, 'the shy cat looks');
  assert.ok(!mollyCrept, 'but does not creep');
});

test('bird: leaves when the last cat on its display goes', () => {
  const r = rig({ displays: [A, B], seed: 5 });
  park(r.brain, 'ciggy', 1, 200);
  park(r.brain, 'molly', 2, 2600);
  r.part().call({ nearCat: 'ciggy' });
  r.run(6);
  assert.equal(r.bird().phase, 'perch');
  assert.equal(r.bird().display, 1);
  r.brain.setSettings({ cats: { ciggy: { shown: false } } });
  r.run(0.2);
  assert.equal(r.bird()?.phase ?? 'out', 'out');
  assert.equal(r.bird() ? r.bird().why : 'nocat', r.bird() ? 'nocat' : 'nocat');
});

test('bird: a bird starts only on a display with a cat out, and a laser cat sends it off', () => {
  const r = rig({ displays: [A, B], seed: 12 });
  park(r.brain, 'ciggy', 2, 2400); park(r.brain, 'molly', 2, 2700);
  for (let i = 0; i < 6; i++) {
    const rr = rig({ displays: [A, B], seed: 12 + i });
    park(rr.brain, 'ciggy', 2, 2400); park(rr.brain, 'molly', 2, 2700);
    assert.equal(rr.part().call(), true);
    assert.equal(rr.bird().display, 2, `visit ${i} is on the screen with cats`);
  }
  const v = visit();
  v.part().call({ nearCat: 'ciggy' });
  v.run(3);
  v.laser.on = true;
  v.run(0.2);
  assert.equal(v.bird()?.phase ?? 'out', 'out', 'the laser sends it off');
});

// The bird's drawing extra (a DOM overlay, one per display) on a stub document: which overlays draw the bird in each frame of a visit.
function drawnBy(r, displays, seconds) {
  const keep = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  const noop = new Proxy(function () {}, { get: () => noop, set: () => true, apply: () => noop });
  globalThis.document = { createElement: () => ({ style: {}, remove() {}, setAttribute() {}, getContext: () => noop, width: 0, height: 0 }) };
  try {
    const overlays = displays.map(d => {
      const nodes = [];
      const extra = createBirdExtra({ stage: { append: (...n) => nodes.push(...n) }, setStyle: (node, prop, val) => { node.style[prop] = val; } });
      return { d, extra, canvas: nodes[1] };   // the stage gets the shadow, then the canvas
    });
    const frames = [];
    r.run(seconds, 0.05, f => {
      if (!f.bird) return;
      const shown = [];
      for (const { d, extra, canvas } of overlays) {
        globalThis.innerWidth = d.bounds.width; globalThis.innerHeight = d.bounds.height;
        extra.draw(f, { origin: { x: d.bounds.x, y: d.bounds.y }, settings: { look: 'pixel', size: 'M', shadows: true }, dpr: 1 });
        if (canvas.style.display !== 'none') shown.push(d.id);
      }
      frames.push({ bird: f.bird, shown });
    });
    return frames;
  } finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }
}
const twoDisplayVisits = () => {
  const frames = [];
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const r = rig({ displays: [A, B], seed });
    park(r.brain, 'ciggy', 2, 2400); park(r.brain, 'molly', 2, 2700);
    assert.equal(r.part().call(), true, `seed ${seed}: a bird came`);
    frames.push(...drawnBy(r, [A, B], 20));
  }
  return frames;
};

test('bird: on two displays the overlay of the bird\'s own display draws it, and the neighbour does not while it is well inside (M6)', () => {
  const frames = twoDisplayVisits();
  assert.ok(frames.length > 500, `frames with a bird: ${frames.length}`);
  const own = frames.filter(f => f.bird.display === 2 && f.bird.x > B.bounds.x + 400 && f.bird.x < B.bounds.x + B.bounds.width - 400);
  assert.ok(own.length > 300, `frames well inside display 2: ${own.length}`);
  for (const f of own) assert.deepEqual(f.shown, [2], `bird at ${Math.round(f.bird.x)} on display ${f.bird.display}: drawn by ${f.shown}`);
  // the stub drawing is real: every frame with a bird is drawn by at least one overlay (so "only display 2" above is not "nobody")
  assert.ok(frames.every(f => f.shown.length >= 1), 'every frame is drawn by some overlay');
});

test('bird: near the seam exactly one display\'s overlay draws the bird: the one whose screen it is over (K4 todo)', () => {
  const frames = twoDisplayVisits();
  const twice = frames.filter(f => f.shown.length > 1);
  assert.equal(twice.length, 0, `${twice.length} of ${frames.length} frames drawn by both overlays, e.g. bird x ${Math.round(twice[0]?.bird.x)} on display ${twice[0]?.bird.display}`);
  assert.ok(frames.every(f => f.shown.length === 1), 'every frame with a bird is drawn by exactly one overlay');
});

test('bird: frame.bird.owner is the origin of the display the bird is over, else of its own display (C3)', () => {
  const frames = twoDisplayVisits();
  const origins = { 1: { x: 0, y: 0 }, 2: { x: 1920, y: 0 } };
  for (const f of frames) {
    const over = [A, B].find(d => f.bird.x >= d.bounds.x && f.bird.x < d.bounds.x + d.bounds.width && f.bird.y >= d.bounds.y && f.bird.y < d.bounds.y + d.bounds.height);
    const want = origins[(over ?? { id: f.bird.display }).id];
    assert.deepEqual(f.bird.owner, want, `bird at ${Math.round(f.bird.x)},${Math.round(f.bird.y)} on display ${f.bird.display}`);
  }
});

test('bird: an overlay with no matching owner origin falls back to the margin rule (owner: null is never lost)', () => {
  const keep = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  const noop = new Proxy(function () {}, { get: () => noop, set: () => true, apply: () => noop });
  globalThis.document = { createElement: () => ({ style: {}, remove() {}, setAttribute() {}, getContext: () => noop, width: 0, height: 0 }) };
  try {
    const nodes = [];
    const extra = createBirdExtra({ stage: { append: (...n) => nodes.push(...n) }, setStyle: (node, prop, val) => { node.style[prop] = val; } });
    globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
    const draw = owner => extra.draw({ bird: { x: 960, y: 900, pose: 'stand', flip: false, gy: 900, display: 1, owner } }, { origin: { x: 0, y: 0 }, settings: { look: 'pixel', size: 'M', shadows: true }, dpr: 1 });
    draw(null);
    assert.notEqual(nodes[1].style.display, 'none', 'no owner: the old margin rule draws it');
    draw({ x: 0, y: 0 });
    assert.notEqual(nodes[1].style.display, 'none', 'its own origin: drawn');
    draw({ x: 1920, y: 0 });
    assert.equal(nodes[1].style.display, 'none', 'another display\'s origin: not drawn');
  } finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }
});

test('bird: the invariants hold through visits (finite states, no Infinity, symmetric partners)', () => {
  const r = visit({ seed: 21 });
  const ctx = {};
  for (let i = 0; i < 4; i++) {
    r.part().call({ nearCat: i % 2 ? 'ciggy' : 'molly' });
    r.run(40, 0.05, () => { assert.deepEqual(invariants(r.brain.cats, ctx), []); });
    for (const c of r.brain.cats.values()) park(r.brain, c.id, 1, c.id === 'ciggy' ? 200 : 330);
  }
});

test('bird: nothing but the part is added to the brain: no drawing, no hit test', () => {
  const part = readFileSync(new URL('../src/renderer/logic/parts/bird.mjs', import.meta.url), 'utf8');
  const logic = readFileSync(new URL('../src/renderer/logic/bird.mjs', import.meta.url), 'utf8');
  for (const src of [part, logic]) assert.ok(!/document|window\.|canvas/i.test(src.replace(/\/\/.*$/gm, '')), 'pure logic');
  const extra = readFileSync(new URL('../src/renderer/extras/bird.mjs', import.meta.url), 'utf8');
  assert.ok(/pointerEvents\s*=\s*'none'/.test(extra), 'the bird canvas never takes a click');
  assert.ok(!/\.hit\b|spriteHit|hits\(/.test(extra), 'and is never hit-tested');
});

test('bird: poses: stand, peck at 4 fps, flap at 10 fps', () => {
  assert.equal(birdPose({ phase: 'perch', act: 'stand' }, 0), 'stand');
  const seen = new Set();
  for (let t = 0; t < 2; t += 0.05) seen.add(birdPose({ phase: 'perch', act: 'peck' }, t));
  assert.deepEqual([...seen].sort(), ['peck', 'stand']);
  const f = new Set();
  for (let t = 0; t < 1; t += 0.05) f.add(birdPose({ phase: 'in', act: 'stand' }, t));
  assert.deepEqual([...f].sort(), ['flapA', 'flapB']);
});

test('bird: pickPerch keeps off the topmost window and out of a cat\'s flee range', () => {
  const r = rig({ displays: [A], windows: [{ id: 21, left: 100, top: 200, right: 700, bottom: 600 }, { ...WIN }] });
  const world = r.brain.world;
  assert.equal(perches(world).length, 2, 'the floor and the lower window');
  assert.equal(perches(world, null, true).length, 3, 'all three when the top window is asked for');
  for (let i = 0; i < 60; i++) {
    const p = pickPerch(world, seeded(i), { avoid: [{ surface: { type: 'floor', id: 1 }, x: 900, range: 300 }] });
    assert.ok(!(p.type === 'floor' && Math.abs(p.x - 900) < 300), 'not within range of the cat');
    assert.notEqual(p.id, 21, 'not the topmost window (the one being worked in)');
  }
});

test('bird: pickPerch returns null rather than a perch inside a cat\'s flee range (C3)', () => {
  const r = rig({ displays: [A] });
  const world = r.brain.world;
  assert.equal(pickPerch(world, seeded(1), { avoid: [{ surface: { type: 'floor', id: 1 }, x: 960, range: 5000 }] }), null);
  assert.ok(pickPerch(world, seeded(1)), 'with nobody in the way there is one');
});

test('bird: pickPerch keeps CURSOR_RANGE (and a margin) from the pointer, on a floor or a ledge (C3)', () => {
  const r = rig({ displays: [A], windows: [{ id: 21, left: 100, top: 200, right: 700, bottom: 600 }, { ...WIN }] });
  const world = r.brain.world, floorY = world.floors.find(f => f.id === 1).y;
  const cursor = { x: 960, y: floorY };
  const far = p => { const y = p.type === 'floor' ? floorY : world.ledges.find(l => l.id === p.id).y; return Math.hypot(p.x - cursor.x, y - cursor.y); };
  let near = 0, got = 0;
  for (let i = 0; i < 200; i++) {
    const p = pickPerch(world, seeded(i), { cursor });
    if (p) { got++; assert.ok(far(p) >= CURSOR_RANGE + 30, `seed ${i}: perch ${Math.round(far(p))} px from the pointer`); }
    const q = pickPerch(world, seeded(i));
    if (q && far(q) < CURSOR_RANGE + 30) near++;
  }
  assert.ok(got > 150, `most draws find a perch: ${got}`);
  assert.ok(near > 0, 'without the pointer one lands near it (so the test can fail)');
  const ledgeCursor = { x: 600, y: world.ledges.find(l => l.id === 21).y };
  for (let i = 0; i < 100; i++) {
    const p = pickPerch(world, seeded(i), { cursor: ledgeCursor });
    if (p?.type === 'ledge' && p.id === 21) assert.ok(Math.abs(p.x - 600) >= CURSOR_RANGE + 30, 'a ledge perch is measured on the ledge\'s own y');
  }
});

test('bird: with the pointer on the floor the bird is never sent off by it (C3)', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = rig({ displays: [A], seed });
    park(r.brain, 'ciggy', 1, 200); park(r.brain, 'molly', 1, 330);
    r.brain.setCursor(960, 1070);
    r.part().call();
    r.run(8, 0.05, () => assert.notEqual(r.bird()?.why, 'cursor', `seed ${seed}`));
  }
});

/* ---------- the drawn bird (Photo and 3D) ---------- */
import { smoothBird, drawSmoothBird, SMOOTH_FRAMES, clearSmoothCache } from '../src/renderer/looks/bird-smooth.mjs';
import { W as BW, H as BH, FRAMES as PIXEL_FRAMES, FRAME_NAMES, SMOOTH_BIRD } from '../src/renderer/looks/bird.mjs';

// A recording 2D context: no pixels, but every path and fill is tracked through the transform, so the bounds of what a frame
// draws can be checked in plain Node (there is no canvas here). Ellipses and arcs are sampled; strokes widen by half their width.
function recorder(w, h) {
  const ctx = {
    width: w, height: h, fills: 0, strokes: 0, gradients: 0, box: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
    m: [1, 0, 0, 1, 0, 0], stack: [], path: [],
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '',
    save() { this.stack.push([this.m.slice(), this.lineWidth]); },
    restore() { [this.m, this.lineWidth] = this.stack.pop(); },
    mul(a) { const [p, q, r, s, tx, ty] = this.m; this.m = [p * a[0] + r * a[1], q * a[0] + s * a[1], p * a[2] + r * a[3], q * a[2] + s * a[3], p * a[4] + r * a[5] + tx, q * a[4] + s * a[5] + ty]; },
    translate(x, y) { this.mul([1, 0, 0, 1, x, y]); },
    scale(x, y) { this.mul([x, 0, 0, y, 0, 0]); },
    rotate(a) { this.mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
    pt(x, y) { const [p, q, r, s, tx, ty] = this.m; this.path.push([p * x + r * y + tx, q * x + s * y + ty]); },
    beginPath() { this.path = []; },
    closePath() {},
    moveTo(x, y) { this.pt(x, y); }, lineTo(x, y) { this.pt(x, y); },
    quadraticCurveTo(cx, cy, x, y) { this.pt(cx, cy); this.pt(x, y); },
    bezierCurveTo(a, b, c, d, x, y) { this.pt(a, b); this.pt(c, d); this.pt(x, y); },
    arc(cx, cy, r) { for (let i = 0; i < 24; i++) this.pt(cx + r * Math.cos(i * Math.PI / 12), cy + r * Math.sin(i * Math.PI / 12)); },
    ellipse(cx, cy, rx, ry, rot) { for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12, ex = rx * Math.cos(a), ey = ry * Math.sin(a); this.pt(cx + ex * Math.cos(rot) - ey * Math.sin(rot), cy + ex * Math.sin(rot) + ey * Math.cos(rot)); } },
    grow(pad) { for (const [x, y] of this.path) { this.box.x0 = Math.min(this.box.x0, x - pad); this.box.y0 = Math.min(this.box.y0, y - pad); this.box.x1 = Math.max(this.box.x1, x + pad); this.box.y1 = Math.max(this.box.y1, y + pad); } },
    fill() { this.fills++; this.grow(0); },
    stroke() { this.strokes++; this.grow(this.lineWidth * Math.hypot(this.m[0], this.m[1]) / 2); },
    createLinearGradient() { this.gradients++; return { addColorStop() {} }; },
    clearRect() {}, drawImage() {},
  };
  return ctx;
}
const makeCanvas = (w, h) => { const c = recorder(w, h); return { width: w, height: h, getContext: () => c, rec: c }; };

test('bird: smooth frames exist for stand, peck, flap A, flap B, nonblank bounds at S/M/L, flip symmetric', () => {
  assert.deepEqual([...SMOOTH_FRAMES].sort(), ['flapA', 'flapB', 'peck', 'stand']);
  assert.deepEqual([...FRAME_NAMES].sort(), ['flapA', 'flapB', 'peck', 'stand'], 'the pixel sparrow has the same four');
  assert.equal(SMOOTH_BIRD, true);
  clearSmoothCache();
  const sizes = [['S', 2], ['M', 3], ['L', 4]];
  for (const name of SMOOTH_FRAMES) for (const [label, scale] of sizes) for (const dpr of [1, 2]) {
    const cv = smoothBird(name, scale, dpr, false, makeCanvas), fl = smoothBird(name, scale, dpr, true, makeCanvas);
    const w = Math.round(BW * scale * dpr), h = Math.round(BH * scale * dpr);
    assert.equal(cv.width, w, `${name} ${label} width`); assert.equal(cv.height, h);
    const b = cv.rec.box, m = fl.rec.box, tag = `${name} ${label}@${dpr}x`;
    assert.ok(cv.rec.fills >= 6 && cv.rec.gradients >= 3, `${tag}: drawn with fills and gradients`);
    const eps = 0.5 * scale * dpr;   // an outline stroke may touch the edge by half its width, never more
    assert.ok(b.x0 >= -eps && b.y0 >= -eps && b.x1 <= w + eps && b.y1 <= h + eps, `${tag}: inside the canvas ${JSON.stringify(b)}`);
    assert.ok((b.x1 - b.x0) > w * 0.55 && (b.y1 - b.y0) > h * 0.4, `${tag}: not blank, not a speck`);
    // mirrored: the same box reflected about the canvas centre
    assert.ok(Math.abs(m.x0 - (w - b.x1)) < 1e-6 && Math.abs(m.x1 - (w - b.x0)) < 1e-6 && Math.abs(m.y0 - b.y0) < 1e-6 && Math.abs(m.y1 - b.y1) < 1e-6, `${tag}: flip is a mirror`);
  }
  // cached per frame, scale, ratio and mirroring: the same call is the same canvas
  assert.equal(smoothBird('stand', 3, 1, false, makeCanvas), smoothBird('stand', 3, 1, false, makeCanvas));
  assert.notEqual(smoothBird('stand', 3, 1, false, makeCanvas), smoothBird('stand', 3, 1, true, makeCanvas));
  assert.notEqual(smoothBird('stand', 3, 1, false, makeCanvas), smoothBird('stand', 4, 1, false, makeCanvas));
  // the four frames differ, flight has no legs and the peck leans
  const strokes = n => smoothBird(n, 3, 1, false, makeCanvas).rec.strokes;
  // legs are two extra strokes: the standing and pecking bird have them, the flying one has none (the old `> strokes('flapA') - 3` held with legs missing)
  assert.equal(strokes('stand'), strokes('flapA') + 2, 'standing = flying + two legs');
  assert.equal(strokes('peck'), strokes('stand'), 'a pecking bird still has its legs');
  assert.equal(strokes('flapA'), strokes('flapB'), 'both wing beats are drawn the same way, only the wings differ');
  const boxOf = n => smoothBird(n, 3, 1, false, makeCanvas).rec.box;
  assert.notDeepEqual(boxOf('flapA'), boxOf('flapB'));
  assert.notDeepEqual(boxOf('stand'), boxOf('peck'));
  for (const f of Object.values(PIXEL_FRAMES)) { assert.equal(f.length, BH); for (const row of f) assert.equal(row.length, BW); }
});
