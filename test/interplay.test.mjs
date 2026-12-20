// X interplay (1.9.0): every behaviour part together, on the real parts, on the engagement core.
//   1. the doc table at the top of engage.mjs agrees with PRIORITY / CLASS / MAX (the table there is the source of truth)
//   2. the pairwise matrix: one row per pair (the plan's 2.6 list), the outcome asserted. Each row runs its ticks through `run`,
//      which checks the 12 invariants (engage.mjs `invariants` + the frame rules) after EVERY tick, so a row also proves "no cat ends
//      up in an Infinity state, no partner is asymmetric, no clip outlives its ambush, no NaN".
//   3. the carried-in rows (real personalities, toy walks, night, calm and the bed, the 3D chatter face)
//   4. the fuzz: seeds x 120 s of virtual time with every event of the plan, the invariants after each tick, a printed failing seed, and
//      after the stream ends a quiet minute in which every cat is deciding again (finite, not engaged).
// Cats are `balanced` unless a row says otherwise (the starters are curious and clingy; their rows use the real traits).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import * as E from '../src/renderer/logic/engage.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1920, y: 0, width: 2560, height: 1400 } };
const FLOOR = 1040;
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });
const TALL = win(1, 800, 300, 1300, FLOOR);    // reaches the floor: a side edge to lie in wait at
const SHELF = win(2, 200, 500, 700, 800);      // floats: a window top to sit on
const HOURLY = '2026-12-15';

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

// molly, ciggy, then clones with other ids (a cat is a definition plus an id here). `pers`: id -> personality; absent = balanced; null = the real traits.
const IDS = ['molly', 'ciggy', 'tom', 'kit', 'pip', 'bo'];
function catDefs(n = 2, pers = {}) {
  return IDS.slice(0, n).map((id, i) => {
    const d = starters[i % 2];
    const traits = pers === null ? d.traits : { ...d.traits, personality: pers[id] ?? 'balanced' };
    return { ...d, id, name: id, traits };
  });
}

// The whole registry (every part), on one or two displays. `run` asserts the invariants after every tick.
function rig({ displays = [A], windows = [], settings = {}, seed = 7, n = 2, pers = {}, cursor = null, snowing = () => 0, today = () => new Date(2026, 5, 15, 12) } = {}) {   // snowing: what api.snowing() says (default none) and today: the calendar (default a June day, no Santa hat), so a run does not depend on the real date
  let clock = 100, wall = 100;
  const brain = createBrain({ now: () => clock, wall: () => wall, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats: catDefs(n, pers), snowing, today });
  brain.setSettings({ activity: 'normal', ...settings });
  let ws = windows, ds = displays;
  const push = () => brain.setWorld({ windows: ws, displays: ds });
  push();
  const cat = id => brain.cats.get(id);
  const bad = [];
  const check = f => {
    const calm = !!brain.activities.quiet;
    for (const v of E.invariants(brain.cats, { calm, steered: brain.steering })) bad.push(v);
    for (const fc of f.cats) {
      const c = cat(fc.id);
      if (fc.clip && c.eng?.kind !== 'ambush') bad.push(`${fc.id}: clip without an ambush (${c.eng?.kind})`);
      if (!Number.isFinite(fc.x) || !Number.isFinite(fc.y)) bad.push(`${fc.id}: frame x/y not finite`);
    }
    r.extra?.(f, bad);
    if (bad.length) assert.fail(`t=${(clock - 100).toFixed(2)}: ${bad.join('; ')}`);
  };
  const run = (s, each) => { for (let t = 0; t < s - 1e-9; t += 0.05) { clock += 0.05; wall += 0.05; const f = brain.tick(); check(f); each?.(f); } };
  const until = (pred, max = 30) => { for (let t = 0; t < max; t += 0.05) { if (pred()) return true; run(0.05); } return pred(); };
  const kinds = (ids, s) => { const seen = new Set(); run(s, () => { for (const id of ids) seen.add(`${id}:${cat(id).eng?.kind ?? '-'}`); }); return seen; };
  const r = {
    extra: null, brain, run, jump(sec) { clock += sec; wall += sec; },   // the clocks leap with no tick in between: a lock, a sleep, a pause (the loop does not run)
    until, kinds, cat, now: () => clock, wall: () => wall,
    world: (w = ws, d = ds) => { ws = w; ds = d; push(); },
    get windows() { return ws; }, get displays() { return ds; },
    part: k => brain.part(k),
    put(id, x, display = 1, dur = 9999) {
      const c = cat(id), f = brain.world.floors.find(g => g.id === display);
      Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state: 'sit', t0: clock, dur, data: {}, eng: null });
      return c;
    },
    putOn(id, x, winId) {
      const c = cat(id), w = brain.world.wins.get(winId);
      Object.assign(c, { x, y: w.top, surface: { type: 'ledge', id: winId, offset: x - w.left }, state: 'sit', t0: clock, dur: 9999, data: {}, eng: null });
      return c;
    },
    sleep(id) { const c = cat(id); Object.assign(c, { state: 'sleep', t0: clock, dur: 9999, data: {} }); return c; },
    pointer(x = 900, y = FLOOR - 10) { brain.setCursor(x, y); },
    // presence input: hour (decimal) and idle seconds, as the 1 Hz sampler sends it
    presence(hour, idleSeconds, date = HOURLY) { brain.input({ type: 'presence', hour, date, idleSeconds }); },
    set: o => brain.setSettings(o),
    inv: () => E.invariants(brain.cats, { calm: !!brain.activities.quiet, steered: brain.steering }),
  };
  if (cursor !== false) r.pointer(...(cursor || [900, FLOOR - 10]));
  return r;
}

const kind = c => c.eng?.kind ?? null;
const finite = c => Number.isFinite(c.dur) || c.eng?.kind === 'bed' || c.eng?.kind === 'idlesleep';
const frameOf = (f, id) => f.cats.find(c => c.id === id);

// A cat curled up in the bed (the real flow: she decides to nap, walks in, circles, curls).
function intoBed(r, id, x = 700, bedAt = [900, FLOOR - 4]) {
  const bed = r.part('bed');
  if (!bed.state.on) assert.ok(bed.placeAt(...bedAt), 'the bed is placed');
  r.put(id, x);
  let went = false;
  for (let i = 0; i < 60 && !went; i++) went = bed.napped(r.cat(id), { type: 'sleep' });
  assert.ok(went, 'she sets off for the bed');
  assert.ok(r.until(() => kind(r.cat(id)) === 'bed', 30), `${id} curled up in the bed (${r.cat(id).state}/${kind(r.cat(id))})`);
  return r.cat(id);
}
// The pair has left the PC: both curl up (idlesleep).
function curlUp(r, ids = ['molly', 'ciggy']) {
  for (const id of ids) if (!r.cat(id).eng) Object.assign(r.cat(id), { state: 'sit', t0: r.now(), dur: 9999, data: {} });
  r.presence(12, 700);
  r.run(0.1);
  assert.ok(ids.every(id => kind(r.cat(id)) === 'idlesleep'), ids.map(id => `${id}:${kind(r.cat(id))}`).join());
}
// A bird perched on the screen.
function birdIn(r, nearCat = true) {
  const b = r.part('birdwatch');
  assert.ok(b.call({ nearCat }), 'the bird is called');
  assert.ok(r.until(() => b.bird?.phase === 'perch', 15), 'the bird has landed');
  return b;
}
const dragged = (r, id, dx, steps = 4, dt = 0.1) => {   // a window dragged fast (the ride tracker needs two fast samples)
  const w0 = r.windows.find(w => w.id === id);
  for (let i = 1; i <= steps; i++) { r.run(dt); r.world(r.windows.map(w => w.id === id ? { ...w0, left: w0.left + dx * i, right: w0.right + dx * i } : w)); }
};

/* ================================================================== 1. the doc table */

test('interplay: the table at the top of engage.mjs is the table the code has (PRIORITY, CLASS, MAX)', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/renderer/logic/engage.mjs', import.meta.url)), 'utf8');
  const rows = [...src.matchAll(/^\/\/ \| (\d) \| ([a-z-]+)\s+\| (durable|transient)\s*\| (\d+|inf)\s*\|/gm)];
  assert.deepEqual(rows.map(m => m[2]).sort(), [...E.KINDS].sort(), 'the doc table lists every kind, once');
  for (const [, level, name, cls, max] of rows) {
    assert.equal(E.PRIORITY[name], Number(level), `${name} level`);
    assert.equal(E.CLASS[name], cls, `${name} class`);
    assert.equal(E.MAX[name], max === 'inf' ? Infinity : Number(max), `${name} max`);
  }
  // the exit table: every reason the doc names exists as a reason somewhere in the code
  for (const reason of ['steer', 'held', 'pet', 'toy', 'calm', 'away', 'paused', 'blocked', 'world', 'timeout', 'partner', 'removed', 'gone']) {
    assert.ok(src.includes(`'${reason}'`), reason);
  }
  assert.ok(E.PRIORITY.play < E.PRIORITY.greet && E.PRIORITY.greet < E.PRIORITY.toy, 'levels run 1..4 in the doc order');
});

/* ================================================================== 2. the pairwise matrix */

const ROWS = [];
const row = (name, fn) => ROWS.push([name, fn]);

// ---- play + ...
row('play+toy: a toss takes the batter out of the play; her partner is released finite; the play ends', r => {
  r.put('molly', 600); r.put('ciggy', 760);
  assert.ok(r.part('play').playTogether('molly', 'ciggy'));
  r.run(0.3);
  assert.equal(kind(r.cat('molly')), 'play');
  r.pointer(640);
  r.brain.tossToy();
  const seen = r.kinds(['molly', 'ciggy'], 3);
  assert.ok(seen.has('molly:toy') || seen.has('ciggy:toy'), [...seen].join());
  for (const id of ['molly', 'ciggy']) assert.notEqual(kind(r.cat(id)), 'play', 'the play is over for both');
  assert.ok(finite(r.cat('molly')) && finite(r.cat('ciggy')));
});
row('play+laser: the chaser leaves the play, her partner is released finite; steered/held cats never join', r => {
  r.put('molly', 600); r.put('ciggy', 760);
  assert.ok(r.part('play').playTogether('molly', 'ciggy'));
  r.run(0.3);
  r.pointer(900); assert.ok(r.part('laser').start());
  r.run(1.5);
  assert.notEqual(kind(r.cat('molly')), 'play'); assert.notEqual(kind(r.cat('ciggy')), 'play');
  assert.ok(finite(r.cat('molly')) && finite(r.cat('ciggy')));
  assert.ok([r.cat('molly'), r.cat('ciggy')].some(c => kind(c) === 'laser'), 'somebody chases the dot');
});
row('play+bird: a bird ignores cats in play (nobody in play starts watching), and the play runs on', r => {
  r.put('molly', 200); r.put('ciggy', 340);
  const b = r.part('birdwatch');
  assert.ok(b.call());
  assert.ok(r.part('play').playTogether('molly', 'ciggy'));
  const seen = r.kinds(['molly', 'ciggy'], 2.5);
  assert.ok(![...seen].some(s => s.endsWith(':birdwatch')), [...seen].join());
  assert.ok(seen.has('molly:play'), 'the play went on while the bird was in');
});
row('play+steer: steering ends the play at once; her partner is released finite; the steered cat is never a partner after', r => {
  r.put('molly', 600); r.put('ciggy', 760);
  assert.ok(r.part('play').playTogether('molly', 'ciggy'));
  r.run(0.3);
  r.brain.steer('molly');
  r.run(0.1);
  assert.equal(kind(r.cat('molly')), null); assert.notEqual(kind(r.cat('ciggy')), 'play');
  assert.ok(Number.isFinite(r.cat('ciggy').dur));
  const seen = r.kinds(['molly', 'ciggy'], 40);
  assert.ok(![...seen].some(s => s.endsWith(':play')), 'a steered cat is never picked');
  r.brain.steer(null);
});
row('play+hold: a grab ends the play; her partner is released finite and decides within 5 s; a held cat is never picked', r => {
  r.put('molly', 600); r.put('ciggy', 760);
  assert.ok(r.part('play').playTogether('molly', 'ciggy'));
  r.run(0.3);
  r.brain.input({ type: 'grab', id: 'molly' });
  r.run(0.1);
  assert.equal(r.cat('molly').state, 'held'); assert.notEqual(kind(r.cat('ciggy')), 'play');
  assert.ok(Number.isFinite(r.cat('ciggy').dur) && r.cat('ciggy').dur <= 4.5, `released finite (${r.cat('ciggy').dur})`);
  const seen = r.kinds(['molly', 'ciggy'], 30);
  assert.ok(![...seen].some(s => s.endsWith(':play')), 'a held cat is never picked');
  r.brain.input({ type: 'release' });
});
row('play+pet: a pet ends the play, the partner is released finite', r => {
  r.put('molly', 600); r.put('ciggy', 760);
  assert.ok(r.part('play').playTogether('molly', 'ciggy'));
  r.run(0.3);
  r.brain.input({ type: 'pet', id: 'molly' });
  r.run(0.1);
  assert.notEqual(kind(r.cat('molly')), 'play'); assert.notEqual(kind(r.cat('ciggy')), 'play');
  assert.ok(Number.isFinite(r.cat('ciggy').dur));
});

// ---- ambush + ...
const lieInWait = r => {
  r.world([TALL]);
  r.put('molly', 400); r.put('ciggy', 1700);
  assert.ok(r.part('ambush').ambushAt('molly', { id: 1, side: 'left' }, { instant: true }), 'she lies in wait');
  r.run(0.2);
  assert.equal(kind(r.cat('molly')), 'ambush');
};
row('ambush+laser: the laser takes her out of the ambush (priority 3 over 2) and no clip survives it', r => {
  lieInWait(r);
  let clipped = false;
  r.run(0.1, f => { clipped ||= !!frameOf(f, 'molly').clip; });
  assert.ok(clipped, 'she was clipped while in wait');
  r.pointer(600); assert.ok(r.part('laser').start());
  r.run(1.5, f => { if (kind(r.cat('molly')) !== 'ambush') assert.ok(!frameOf(f, 'molly').clip); });
  assert.notEqual(kind(r.cat('molly')), 'ambush');
});
row('ambush+toy: a toss takes the batter out of the ambush, the clip is gone in the same frame', r => {
  lieInWait(r);
  r.pointer(560); r.brain.tossToy();
  let clipAfterToy = false;
  r.run(2, f => { if (kind(r.cat('molly')) !== 'ambush' && frameOf(f, 'molly').clip) clipAfterToy = true; });
  assert.ok(!clipAfterToy);
  assert.notEqual(kind(r.cat('molly')), 'ambush');
});
row('ambush+quiet: quiet time ends the ambush at once (calm), no clip in the next frame', r => {
  lieInWait(r);
  r.brain.toggleQuiet();
  const f = r.brain.tick();
  assert.equal(kind(r.cat('molly')), null); assert.ok(!frameOf(f, 'molly').clip);
  r.brain.toggleQuiet();
});
row('ambush+cover-window: a window dragged over her edge ends it (valid false = world), she stands, clip cleared; so do close, drag and a covered screen', r => {
  for (const [name, change] of [
    ['covered', () => r.world([win(9, 700, 250, 1000, FLOOR), TALL])],
    ['dragged', () => r.world([win(1, 830, 300, 1330, FLOOR)])],
    ['closed', () => r.world([])],
    ['screen covered', () => r.world([TALL], [{ ...A, covered: true }])],
  ]) {
    r.world([TALL], [A]);
    r.brain.steer(null);
    lieInWait(r);
    change();
    const f = r.brain.tick();
    assert.notEqual(kind(r.cat('molly')), 'ambush', name);
    assert.ok(!frameOf(f, 'molly')?.clip, `${name}: no clip`);
    r.world([TALL], [A]);
  }
});
row('ambush+reduce-motion / cursorPlay off: the ambush ends, none starts', r => {
  lieInWait(r);
  r.brain.setReduceMotion(true);
  r.run(0.1);
  assert.notEqual(kind(r.cat('molly')), 'ambush');
  r.brain.setReduceMotion(false);
  lieInWait(r);
  r.set({ cursorPlay: false });
  r.run(0.1);
  assert.notEqual(kind(r.cat('molly')), 'ambush');
  assert.ok(!r.part('ambush').ambushAt('molly', { id: 1, side: 'left' }, { instant: true }), 'cursorPlay off: none starts');
});

// ---- bird + ...
row('bird+laser: a laser session sends the bird off even with no chaser, and none spawns while a session is on', r => {
  r.world([SHELF], [A, B]);
  r.put('molly', 300); r.put('ciggy', 600);
  const b = birdIn(r, true);
  r.pointer(3000, 1300);   // the dot is on the other display: nobody here chases it
  assert.ok(r.part('laser').start());
  r.run(0.2);
  assert.ok(![...r.brain.cats.values()].some(c => kind(c) === 'laser'), 'no chaser at all');
  assert.ok(b.bird === null || b.bird.phase === 'out', `the bird leaves (${b.bird?.phase})`);
  r.run(4);
  assert.equal(b.bird, null);
  assert.equal(b.call(), false, 'none spawns during a session');
  r.part('laser').stop();
  r.run(0.1);
  assert.equal(b.call(), true, 'after the session it may');
});
row('bird+calm: quiet or focus removes the bird with no flight; none spawns while calm', r => {
  r.put('molly', 300); r.put('ciggy', 700);
  const b = birdIn(r, true);
  r.brain.toggleQuiet();
  assert.ok(!('bird' in r.brain.tick()) || r.brain.tick().bird == null);
  assert.equal(b.bird, null);
  assert.equal(b.call(), false);
  r.brain.toggleQuiet();
  r.run(0.1);
  birdIn(r, true);
  r.brain.startFocus(25);
  assert.equal(b.bird, null);
  assert.equal(b.call(), false);
  r.brain.endFocus();
});
row('birdwatch+steer: steering ends her watch; a steered cat never starts one', r => {
  r.put('molly', 300); r.put('ciggy', 1500);
  const b = birdIn(r, 'molly');
  assert.ok(r.until(() => kind(r.cat('molly')) === 'birdwatch', 12), 'she watches first');
  r.brain.steer('molly');
  r.run(0.1);
  assert.notEqual(kind(r.cat('molly')), 'birdwatch');
  const seen = r.kinds(['molly'], 6);
  assert.ok(![...seen].some(s => s.endsWith(':birdwatch')));
  r.brain.steer(null);
  assert.ok(b);
});

// ---- laser + ...
row('laser+steer: steering ends the session (exclusive) and the tray flags say so; the laser is refused while steering and never resumes', r => {
  r.put('molly', 700); r.put('ciggy', 1500);
  const l = r.part('laser');
  r.pointer(900); assert.ok(l.start());
  assert.equal(r.brain.activities.laser, true);
  r.brain.steer('molly');
  r.run(0.2);
  assert.equal(l.on, false); assert.equal(r.brain.activities.laser, false);
  assert.equal(r.brain.activities.laserAvailable, false); assert.equal(r.brain.activities.laserWhy, 'steering');
  assert.equal(l.start(), false);
  r.brain.steer(null);
  r.run(1);
  assert.equal(l.on, false, 'stopping steering never resumes it');
  assert.equal(r.brain.activities.laserAvailable, true);
  assert.ok(l.start());
});
row('laser+reduce-motion: the dot shows, nobody chases (and a chase in progress ends)', r => {
  r.put('molly', 700); r.put('ciggy', 1500);
  const l = r.part('laser');
  r.pointer(900); assert.ok(l.start());
  r.run(1.5);
  assert.ok(r.brain.cats.get('molly').eng?.kind === 'laser');
  r.brain.setReduceMotion(true);
  const f = r.brain.tick();
  r.run(1);
  assert.ok(f.laser, 'the dot is still drawn'); assert.ok(r.brain.tick().laser);
  assert.ok(![...r.brain.cats.values()].some(c => kind(c) === 'laser'));
  r.brain.setReduceMotion(false);
});
row('laser+greet: no greeting during a session, with or without a chaser (the session flag); the control greets', r => {
  const back = r2 => {   // you left, you come back with the pointer far from both cats; the next pointer move would be greeted
    r2.put('molly', 100); r2.put('ciggy', 250);
    curlUp(r2);
    r2.pointer(1500, FLOOR - 10); r2.run(0.1); r2.pointer(1510, FLOOR - 10);
    r2.presence(12, 0);
    r2.run(0.1);
  };
  const control = rig({ cursor: false });
  back(control);
  control.pointer(1530, FLOOR - 10);
  control.run(0.2);
  assert.ok([...control.brain.cats.values()].some(c => kind(c) === 'greet'), 'control: somebody greets');
  back(r);
  assert.ok(r.part('laser').start());
  r.pointer(1530, FLOOR - 10);   // the dot is 1250 px from the nearest cat: the session has no chaser
  r.run(0.5);
  assert.ok(![...r.brain.cats.values()].some(c => ['greet', 'laser'].includes(kind(c))), [...r.brain.cats.values()].map(kind).join());
  assert.equal(r.part('laser').on, true);
});
row('greet+shy: a shy cat is not greeted (real personality path); the other cat is', r => {
  const s = rig({ pers: { molly: 'shy' }, cursor: false });
  s.put('molly', 880); s.put('ciggy', 1500);
  curlUp(s);
  s.pointer(900, FLOOR - 10); s.run(0.1); s.pointer(905, FLOOR - 10);
  s.presence(12, 0); s.run(0.1);
  s.pointer(950, FLOOR - 10);
  s.run(0.2);
  assert.notEqual(kind(s.cat('molly')), 'greet', 'the shy cat nearest the cursor is passed over');
  assert.equal(kind(s.cat('ciggy')), 'greet');
});
row('greet+cursorPlay off: no greeting; the explicit laser still works', r => {
  r.set({ cursorPlay: false });
  r.put('molly', 700); r.put('ciggy', 1500);
  curlUp(r);
  r.pointer(300, FLOOR - 10); r.run(0.1); r.pointer(310, FLOOR - 10);
  r.presence(12, 0); r.run(0.1);
  r.pointer(900, FLOOR - 10); r.run(0.3);
  assert.ok(![...r.brain.cats.values()].some(c => kind(c) === 'greet'));
  assert.ok(r.part('laser').start(), 'the laser does not depend on cursorPlay');
  r.pointer(920, FLOOR - 10);
  r.run(1.5);
  assert.ok([...r.brain.cats.values()].some(c => kind(c) === 'laser'));
});

// ---- bed + ...
row('bed+friends nap: a bed sleeper is nobody\'s nap-beside; only the second place is ever taken (never a third cat)', r => {
  const f = rig({ n: 3, settings: { activity: 'playful', bonds: { 'ciggy+molly': 90, 'molly+tom': 90, 'ciggy+tom': 90 } } });
  intoBed(f, 'molly');
  f.put('ciggy', 640); f.put('tom', 1700);
  const seen = new Set();
  let most = 0;
  f.run(60, () => {
    most = Math.max(most, f.part('bed').state.occupants.length);
    for (const c of f.brain.cats.values()) if (kind(c) === 'nap-beside' && c.data.partner && kind(f.cat(c.data.partner)) === 'bed') seen.add(c.id);
  });
  assert.ok(most <= 2, `at most two places (${most})`);
  assert.equal(seen.size, 0, 'nobody naps beside a bed sleeper');
});
row('bed+focus: a cat in the bed stays asleep through a focus session (windows open); after it she wakes normally', r => {
  r.world([SHELF]);
  const c = intoBed(r, 'molly');
  r.put('ciggy', 1500);
  const x = c.x;
  r.brain.startFocus(25);
  r.run(40);
  assert.equal(kind(c), 'bed'); assert.equal(c.state, 'sleep'); assert.ok(Math.abs(c.x - x) < 1, 'did not move');
  assert.ok(r.brain.focus.state === 'focus');
  r.brain.endFocus();
  r.run(0.2);
  assert.ok(Number.isFinite(c.dur) || kind(c) === 'bed');
  assert.ok(r.until(() => kind(c) !== 'bed', 60), 'she wakes normally');
});
row('bed+idlesleep (windows open): a quiet or focus session leaves a bed or idlesleep sleeper where she is', r => {
  r.world([SHELF, TALL]);
  const c = intoBed(r, 'molly');
  r.put('ciggy', 1500);
  r.brain.toggleQuiet();
  r.run(30);
  assert.equal(kind(c), 'bed'); assert.equal(c.state, 'sleep');
  r.brain.toggleQuiet();
  const d = rig({ windows: [SHELF, TALL] });
  d.put('molly', 1500); d.put('ciggy', 1600);
  curlUp(d);
  const x = d.cat('molly').x;
  d.brain.startFocus(25);
  d.run(30);
  assert.equal(kind(d.cat('molly')), 'idlesleep'); assert.ok(Math.abs(d.cat('molly').x - x) < 1);
  assert.equal(d.cat('molly').state === 'sleep' || d.cat('molly').state === 'cuddle', true);
});
row('bed+perch+quiet: the pinned perch beats the bed for calm sleepers (nobody is taken to the bed); placing a perch lifts a bed sleeper onto it too', r => {
  r.world([SHELF]);
  assert.ok(r.part('bed').placeAt(1100, FLOOR - 4), 'the bed is on the floor');
  r.put('molly', 1000); r.put('ciggy', 1500);
  r.brain.beginPin(); r.pointer(450, 500); assert.ok(r.brain.input({ type: 'pin', x: 450, y: 500 }), 'perch placed');
  r.run(0.2);
  r.brain.toggleQuiet();
  r.run(25);
  for (const id of ['molly', 'ciggy']) {
    const c = r.cat(id);
    assert.ok(c.surface.type === 'ledge' && c.surface.id === 2, `${id} is on the perch window (${JSON.stringify(c.surface)})`);
    assert.equal(c.state, 'sleep'); assert.equal(kind(c), null);
  }
  assert.deepEqual(r.part('bed').state.occupants, [], 'nobody in the bed');
  // a cat already asleep in the bed when the perch is placed is a calm sleeper like any other: the perch wins
  const s = rig({ windows: [SHELF] });
  const c = intoBed(s, 'molly', 1000, [1100, FLOOR - 4]);
  s.put('ciggy', 1500);
  s.brain.beginPin(); s.pointer(450, 500); assert.ok(s.brain.input({ type: 'pin', x: 450, y: 500 }));
  s.brain.toggleQuiet();
  s.run(20);
  assert.ok(c.surface.type === 'ledge' && kind(c) === null && c.state === 'sleep', `${JSON.stringify(c.surface)} ${kind(c)}`);
});
row('bed+bird: a cat asleep in the bed ignores a bird, and the bird is not frightened by her', r => {
  const c = intoBed(r, 'molly', 600, [700, FLOOR - 4]);
  r.put('ciggy', 1700);
  const b = r.part('birdwatch');
  assert.ok(b.call({ nearCat: 'molly' }));
  const seen = r.kinds(['molly'], 8);
  assert.ok(![...seen].some(s => s.endsWith(':birdwatch')), [...seen].join());
  assert.equal(kind(c), 'bed');
});
row('bed+laser: a cat asleep in the bed never chases the dot', r => {
  const c = intoBed(r, 'molly', 600, [700, FLOOR - 4]);
  r.put('ciggy', 1700);
  r.pointer(800); assert.ok(r.part('laser').start());
  const seen = r.kinds(['molly'], 4);
  assert.ok(![...seen].some(s => s.endsWith(':laser')), [...seen].join());
  assert.equal(kind(c), 'bed');
});

// ---- idlesleep + ...
row('idlesleep+greet order: back by pointer, she wakes (stretch) first and only then is greeted; the greeter is never an idlesleep cat', r => {
  r.put('molly', 700); r.put('ciggy', 1500);
  curlUp(r);
  r.pointer(300, FLOOR - 10); r.run(0.1); r.pointer(310, FLOOR - 10);
  r.presence(12, 0);
  r.run(0.05);
  assert.ok(![...r.brain.cats.values()].some(c => kind(c) === 'idlesleep'), 'both woke');
  assert.ok([...r.brain.cats.values()].some(c => c.state === 'stretch'), 'with a stretch');
  r.pointer(900, FLOOR - 10);
  r.run(0.1);
  const g = [...r.brain.cats.values()].filter(c => kind(c) === 'greet');
  assert.equal(g.length, 1, 'one greeter');
});
row('idlesleep+night weights: at night the cats still curl up when you leave, and wake as usual', r => {
  r.put('molly', 700); r.put('ciggy', 1500);
  r.presence(2, 0); r.run(0.2);
  curlUp(r);
  r.run(20);
  assert.ok([...r.brain.cats.values()].every(c => kind(c) === 'idlesleep' && (c.state === 'sleep' || c.state === 'cuddle')));
  r.presence(2, 0); r.run(0.2);
  assert.ok([...r.brain.cats.values()].every(c => kind(c) !== 'idlesleep'));
  assert.ok([...r.brain.cats.values()].every(finite));
});

// ---- startle + ...
const onShelf = (r, id = 'molly') => { r.world([SHELF]); return r.putOn(id, 450, 2); };
const startled = (r, id) => { let s = false; r.run(0.2, () => { s ||= kind(r.cat(id)) === 'startle'; }); return s; };
row('startle: a free cat on a dragged window startles (the control); a cat in play, steered, in the bed or in calm does not', r => {
  // control
  onShelf(r); r.put('ciggy', 1500);
  dragged(r, 2, 50, 3);
  let got = false; r.run(0.2, () => { got ||= kind(r.cat('molly')) === 'startle'; });
  assert.ok(got, 'control startles');
  // play (both on the shelf)
  const p = rig(); p.world([SHELF]); p.putOn('molly', 400, 2); p.putOn('ciggy', 520, 2);
  assert.ok(p.part('play').playTogether('molly', 'ciggy'));
  dragged(p, 2, 50, 3);
  assert.ok(!['molly', 'ciggy'].some(id => kind(p.cat(id)) === 'startle'), 'play: no startle');
  // steered
  const s = rig(); onShelf(s); s.put('ciggy', 1500); s.brain.steer('molly');
  dragged(s, 2, 50, 3);
  assert.notEqual(kind(s.cat('molly')), 'startle'); s.brain.steer(null);
  // bed on the window top
  const b = rig(); b.world([SHELF]);
  b.part('bed').placeAt(450, 500);
  b.putOn('molly', 450, 2);
  for (let i = 0; i < 60 && !b.part('bed').napped(b.cat('molly'), { type: 'sleep' }); i++);
  assert.ok(b.until(() => kind(b.cat('molly')) === 'bed', 30));
  dragged(b, 2, 50, 3);
  assert.notEqual(kind(b.cat('molly')), 'startle');
  // calm
  const q = rig(); onShelf(q); q.put('ciggy', 1500); q.brain.toggleQuiet();
  dragged(q, 2, 50, 3);
  assert.notEqual(kind(q.cat('molly')), 'startle');
});

// ---- diary + ...
row('diary: a steered, paused, away or blocked cat counts nothing; a free sleeper does', r => {
  const total = (id) => { const day = Object.values(r.part('diary').snapshot())[0] || {}; return JSON.stringify(day[id] || {}); };
  r.put('molly', 400); r.put('ciggy', 1500);
  r.sleep('molly'); r.sleep('ciggy');
  r.run(20);
  assert.notEqual(total('ciggy'), '{}', 'the control cat sleeps and it counts');
  const mark = total('molly');
  // steered (the sleeping cat is steered: she stays asleep, counted for nobody)
  r.brain.steer('molly'); r.sleep('molly'); const s0 = total('molly'); r.run(20); assert.equal(total('molly'), s0, 'steered'); r.brain.steer(null);
  r.set({ paused: true }); const p0 = total('molly'); r.run(20); assert.equal(total('molly'), p0, 'paused'); r.set({ paused: false });
  r.world([], [{ ...A, covered: true }]); const b0 = total('molly'); r.run(20); assert.equal(total('molly'), b0, 'blocked'); r.world([], [A]);
  r.brain.setAway(true, { instant: true }); const a0 = total('molly'); r.run(20); assert.equal(total('molly'), a0, 'away'); r.brain.setAway(false);
  assert.ok(mark);
});

// ---- treat + ... (1.10.0: the biscuit is a level-3 part like the laser)
row('treat+laser: a laser start is refused while the biscuit is out, and the treat is refused while the laser is on', r => {
  r.put('molly', 700); r.put('ciggy', 1250);
  const t = r.part('treat'), l = r.part('laser');
  assert.deepEqual(t.give(), { ok: true });
  r.run(1.5);
  assert.ok(kind(r.cat('molly')) === 'treat' || kind(r.cat('ciggy')) === 'treat', 'they come');
  r.pointer(900); assert.equal(l.start(), false, 'a programmatic start is refused');
  assert.equal(l.unavailable(), 'treat');
  r.run(0.2);
  assert.equal(r.brain.activities.treat, true, 'the biscuit stays');
  for (let i = 0; i < 1200 && r.brain.activities.treat; i++) r.run(0.05);   // eaten or gone
  assert.equal(r.brain.activities.treat, false);
  r.run(3);
  assert.ok(l.start(), 'once it is gone the laser can start');
  assert.deepEqual(t.give(), { ok: false, why: 'laser' });
  l.stop(); r.run(3);
  assert.deepEqual(t.give(), { ok: true });
  r.run(0.5);
  assert.equal(l.unavailable(), 'treat', 'the laser is refused by the part itself while a treat is out');
});
row('treat+steer: the steered cat is not invited or waited for; the other cat eats it; steering a coming cat releases her finite', r => {
  r.put('molly', 700); r.put('ciggy', 1250);
  const t = r.part('treat'), got = [];
  t.listen(e => got.push(e.type));
  assert.deepEqual(t.give(), { ok: true });
  r.run(0.6);
  assert.equal(kind(r.cat('molly')), 'treat');
  const from = r.cat('molly').x;
  r.brain.steer('molly');
  assert.equal(r.cat('molly').state, 'stand', 'steering stands her at once (she was walking to the treat)');
  assert.equal(kind(r.cat('molly')), null, 'right away, not a tick later');
  r.run(0.1);
  assert.equal(kind(r.cat('molly')), null);
  assert.ok(Number.isFinite(r.cat('molly').dur), `steering her left no Infinity state: ${r.cat('molly').state} ${r.cat('molly').dur}`);
  assert.equal(r.brain.steering, 'molly', 'and she is the steered cat');
  let treatAgain = false;
  assert.ok(r.until(() => { treatAgain ||= kind(r.cat('molly')) === 'treat'; return got.length > 0; }, 40), 'it is eaten without her');
  assert.deepEqual(got, ['eaten']);
  assert.equal(treatAgain, false, 'she was never invited again while steered');
  assert.equal(r.cat('molly').x, from, 'and she did not walk on to the treat');
  assert.notEqual(kind(r.cat('molly')), 'treat');
  r.brain.steer(null);
});
row('treat+bed: a cat curled in the bed is not invited; the other cat eats it; the sleeper stays in the bed', r => {
  const c = intoBed(r, 'molly', 600, [700, FLOOR - 4]);
  r.put('ciggy', 1500);
  const t = r.part('treat'), got = [];
  t.listen(e => got.push(e.type));
  assert.deepEqual(t.give(), { ok: true });
  assert.ok(r.until(() => got.length > 0, 40), 'eaten by the other cat');
  assert.equal(kind(c), 'bed'); assert.equal(c.state, 'sleep');
});
row('treat+focus: a focus session removes it and refuses another; after it the treat is available again', r => {
  r.put('molly', 700); r.put('ciggy', 1250);
  const t = r.part('treat'), got = [];
  t.listen(e => got.push(e.type));
  assert.deepEqual(t.give(), { ok: true });
  r.run(1);
  r.brain.startFocus(25);
  r.run(0.2);
  assert.deepEqual(got, ['gone']);
  assert.equal(r.brain.activities.treat, false);
  assert.deepEqual(t.give(), { ok: false, why: 'calm' });
  r.brain.endFocus(); r.run(8);
  assert.deepEqual(t.give(), { ok: true });
});
row('treat+away: hiding the cats removes it and refuses another; they come back and it can be given again', r => {
  r.put('molly', 700); r.put('ciggy', 1250);
  const t = r.part('treat');
  assert.deepEqual(t.give(), { ok: true });
  r.run(1);
  r.brain.setAway(true);
  r.run(0.2);
  assert.equal(r.brain.activities.treat, false);
  assert.deepEqual(t.give(), { ok: false, why: 'away' });
  r.run(20);
  r.brain.setAway(false);
  assert.ok(r.until(() => ![...r.brain.cats.values()].some(c => c.gone || c.enter || c.exit), 60), 'they are back');
  r.run(2);
  assert.deepEqual(t.give(), { ok: true });
});

// ---- rows the fuzz found (each one failed before its fix: see the report)
row('ambush over a nap-beside cat: the sleeper she napped beside is released, nothing is left pointing at her (fuzz seed 162)', r => {
  r.world([TALL]);
  r.put('molly', 400); r.put('ciggy', 520);
  assert.ok(r.part('play').napTogether('ciggy', 'molly'));
  assert.ok(r.until(() => kind(r.cat('molly')) === 'cuddle' || kind(r.cat('molly')) === 'nap-beside', 40), 'the nap begins');
  assert.ok(r.part('ambush').ambushAt('molly', { id: 1, side: 'left' }, { instant: true }), 'she goes to lie in wait');
  assert.deepEqual(r.inv(), [], 'right away: no cat points at a partner who has moved on');   // (inside a tick the sweep would heal it a tick later; the invariant is "after every tick")
  r.run(0.1);   // `run` checks the partner links every tick
  assert.equal(kind(r.cat('molly')), 'ambush');
  assert.ok(!['cuddle', 'nap-beside'].includes(kind(r.cat('ciggy'))), 'her friend is released');
  assert.ok(Number.isFinite(r.cat('ciggy').dur));
});
row('a cuddle whose state is overridden (or knocked airborne) ends for BOTH in the same sweep: the partner is not left pointing at her (fuzz, forceState)', r => {
  const ids = BUILD['nap-beside'](r);
  Object.assign(r.cat(ids[0]), { state: 'sit', t0: r.now(), dur: 3, data: {} });
  r.run(0.05);   // `run` checks the partner links after the tick
  assert.deepEqual(r.inv(), []);
  assert.ok(ids.every(id => Number.isFinite(r.cat(id).dur)));
});
row('play over a bed sleeper (an explicit play-fight): the bed place is given up first, nobody keeps a stale engagement', r => {
  intoBed(r, 'molly', 600, [700, FLOOR - 4]);
  r.put('ciggy', 760);
  r.cat('molly').state = 'loaf';   // a bed sleeper is a loaf or a sleep
  assert.ok(r.part('play').playTogether('molly', 'ciggy'), 'the play starts');
  assert.equal(r.part('bed').state.occupants.includes('molly'), false, 'right away: her bed place is given up, not kept behind a play engagement');
  assert.deepEqual(r.inv(), []);
  r.run(0.3);
  assert.equal(kind(r.cat('molly')), 'play');
});
row('toy+pause / away: nobody bats the toy while paused or away; the control does', r => {
  r.put('molly', 400, 1, 20); r.put('ciggy', 1500, 1, 20);
  r.pointer(420); r.brain.tossToy();
  r.set({ paused: true });
  const seen = r.kinds(['molly', 'ciggy'], 3);
  assert.ok(![...seen].some(x => x.endsWith(':toy')), `paused: ${[...seen].join()}`);
  r.set({ paused: false });
  assert.ok([...r.kinds(['molly', 'ciggy'], 5)].some(x => x.endsWith(':toy')), 'the control bats');
  const a = rig({ cursor: false }); a.put('molly', 400, 1, 20); a.put('ciggy', 1500, 1, 20);
  a.pointer(420); a.brain.tossToy();
  a.brain.setAway(true);
  assert.ok(![...a.kinds(['molly', 'ciggy'], 3)].some(x => x.endsWith(':toy')), 'away: nobody bats');
});
row('laser+away with a held cat on screen: the laser cannot start while the cats are being sent away (fuzz seed 8)', r => {
  r.put('molly', 700); r.put('ciggy', 1500);
  r.brain.input({ type: 'grab', id: 'ciggy' });
  r.brain.setAway(true);
  r.run(0.5);
  const l = r.part('laser');
  assert.equal(l.start(), false); assert.equal(l.on, false); assert.equal(r.brain.activities.laserWhy, 'away'); assert.equal(r.brain.activities.laserAvailable, false);
  r.brain.setAway(false);
  r.brain.input({ type: 'release' });
  r.run(8);
  assert.equal(l.start(), true, 'back: it starts again');
});
row('idlesleep behind a covered screen, then away and pause: she is woken to a finite state even though she is out of sight (fuzz seed 398)', r => {
  r.put('molly', 700); r.put('ciggy', 1500);
  curlUp(r);
  r.world([], [{ ...A, covered: true }]);
  r.brain.setAway(true);
  r.run(0.5);
  r.set({ paused: true });
  r.run(0.2);
  for (const c of r.brain.cats.values()) assert.ok(Number.isFinite(c.dur) && kind(c) !== 'idlesleep', `${c.id}: ${c.state} dur ${c.dur} ${kind(c)}`);
  r.set({ paused: false }); r.brain.setAway(false); r.world([], [A]);
  r.run(20);
});

/* ================================================================== 3. the exit table (plan 2.3): every engagement x every way out */

// Each builder puts the cats into the engagement and returns the engaged cats' ids (the first is the one the events act on).
const BUILD = {
  play(r) { r.put('molly', 600); r.put('ciggy', 760); assert.ok(r.part('play').playTogether('molly', 'ciggy')); r.run(0.3); return ['molly', 'ciggy']; },
  'play on a window'(r) { r.world([SHELF]); r.putOn('molly', 400, 2); r.putOn('ciggy', 520, 2); assert.ok(r.part('play').playTogether('molly', 'ciggy')); r.run(0.3); return ['molly', 'ciggy']; },
  'nap-beside'(r) {
    r.put('molly', 600); r.put('ciggy', 800);
    assert.ok(r.part('play').napTogether('molly', 'ciggy'));
    assert.ok(r.until(() => kind(r.cat('ciggy')) === 'cuddle' || kind(r.cat('ciggy')) === 'nap-beside', 40), 'the visit arrives');
    r.run(0.2);
    return ['ciggy', 'molly'];
  },
  ambush(r) { lieInWait(r); return ['molly']; },
  startle(r) { r.world([SHELF]); r.putOn('molly', 450, 2); r.put('ciggy', 1500); dragged(r, 2, 50, 2); assert.ok(r.until(() => kind(r.cat('molly')) === 'startle', 1), 'startled'); return ['molly']; },
  birdwatch(r) {
    r.put('molly', 300); r.put('ciggy', 1700);
    birdIn(r, 'molly');
    assert.ok(r.until(() => kind(r.cat('molly')) === 'birdwatch', 12), 'she watches');
    return ['molly'];
  },
  laser(r) {
    r.put('molly', 700); r.put('ciggy', 1500);
    r.pointer(900); assert.ok(r.part('laser').start());
    assert.ok(r.until(() => kind(r.cat('molly')) === 'laser', 5), 'she chases');
    return ['molly'];
  },
  greet(r) {
    r.put('molly', 100); r.put('ciggy', 1700);
    curlUp(r);
    r.pointer(1500, FLOOR - 10); r.run(0.1); r.pointer(1510, FLOOR - 10);
    r.presence(12, 0); r.run(0.1);
    r.pointer(900, FLOOR - 10); r.run(0.1);
    const g = [...r.brain.cats.values()].find(c => kind(c) === 'greet');
    assert.ok(g, 'a greeting'); return [g.id];
  },
  bed(r) { intoBed(r, 'molly', 600, [700, FLOOR - 4]); r.put('ciggy', 1700); return ['molly']; },
  idlesleep(r) { r.put('molly', 700); r.put('ciggy', 1500); curlUp(r); return ['molly', 'ciggy']; },
  treat(r) {
    r.put('molly', 700); r.put('ciggy', 1250);
    assert.deepEqual(r.part('treat').give(), { ok: true });
    assert.ok(r.until(() => kind(r.cat('molly')) === 'treat', 5), 'she comes');
    return ['molly'];
  },
};
// The events. `id` is the first engaged cat.
const EVENT = {
  'partner removed': (r, id, ids) => r.set({ cats: { [ids[1] || 'ciggy']: { shown: false } } }),
  'window closed': r => r.world([]),
  'screen covered (blocked)': r => r.world(r.windows, r.displays.map(d => ({ ...d, covered: true }))),
  'screen unplugged': r => r.world([], []),
  pause: r => r.set({ paused: true }),
  away: r => r.brain.setAway(true, { instant: true }),
  steer: (r, id) => r.brain.steer(id),
  hold: (r, id) => r.brain.input({ type: 'grab', id }),
  pet: (r, id) => r.brain.input({ type: 'pet', id }),
  'quiet starts': r => r.brain.toggleQuiet(),
};
const END = 'ends', STAY = 'stays', NA = 'n/a';
// The 2.3 table, cell by cell. 'ends': the engagement is gone (and nobody is left in an Infinity state: `run` checks that every tick).
const EXPECT = {
  play:              { 'partner removed': END, 'window closed': NA, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  'play on a window': { 'partner removed': END, 'window closed': END, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  'nap-beside':      { 'partner removed': END, 'window closed': NA, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  ambush:            { 'partner removed': NA, 'window closed': END, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  startle:           { 'partner removed': NA, 'window closed': END, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  birdwatch:         { 'partner removed': NA, 'window closed': NA, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  laser:             { 'partner removed': NA, 'window closed': NA, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  treat:             { 'partner removed': NA, 'window closed': NA, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  greet:             { 'partner removed': NA, 'window closed': NA, 'screen covered (blocked)': END, 'screen unplugged': END, pause: END, away: END, steer: END, hold: END, pet: END, 'quiet starts': END },
  bed:               { 'partner removed': NA, 'window closed': NA, 'screen covered (blocked)': STAY, 'screen unplugged': STAY, pause: STAY, away: END, steer: END, hold: END, pet: END, 'quiet starts': STAY },   // away: the occupants leave with the cats (the bed itself is just not drawn)
  idlesleep:         { 'partner removed': NA, 'window closed': NA, 'screen covered (blocked)': STAY, 'screen unplugged': STAY, pause: END, away: STAY, steer: END, hold: END, pet: END, 'quiet starts': STAY },
};
for (const [what, cells] of Object.entries(EXPECT)) {
  for (const [ev, want] of Object.entries(cells)) {
    if (want === NA) continue;
    test(`interplay exit: ${what} x ${ev} -> ${want}`, () => {
      const r = rig();
      const ids = BUILD[what](r);
      const id = ids[0], k0 = kind(r.cat(id));
      assert.ok(k0 && k0 !== null, `${what} built (${k0})`);
      EVENT[ev](r, id, ids);
      r.run(0.15);
      if (want === END) {
        assert.ok(kind(r.cat(id)) !== k0 || !r.brain.cats.has(id), `${what} must end on "${ev}" (still ${kind(r.cat(id))})`);
        for (const o of ids.slice(1)) if (r.brain.cats.has(o) && kind(r.cat(o)) === k0 && k0 !== 'idlesleep') assert.fail(`${o} is left in ${k0}`);
        // everyone is out of every Infinity state, except the user's own hold / steering, calm sleepers and bed / idlesleep sleepers
        r.brain.input({ type: 'release' }); r.brain.steer(null);
      } else {
        assert.equal(kind(r.cat(id)), k0, `${what} stays through "${ev}"`);
      }
      r.run(2);
    });
  }
}

/* ---- the bed on a window (plan 2.3: absent < 1.5 s keeps it, then it drops to the floor and the occupants stand up softly) ---- */

test('interplay exit: bed on a window x window closed -> the bed waits under 1.5 s (a returning window keeps it), then drops to the floor; the sleeper stands up (she falls with the window)', () => {
  const r = rig({ windows: [SHELF] });
  r.part('bed').placeAt(450, 500);
  r.putOn('molly', 450, 2); r.put('ciggy', 1700);
  for (let i = 0; i < 60 && !r.part('bed').napped(r.cat('molly'), { type: 'sleep' }); i++);
  assert.ok(r.until(() => kind(r.cat('molly')) === 'bed', 30));
  r.world([]);
  r.run(0.8);
  assert.equal(r.part('bed').state.win?.id, 2, 'under 1.5 s: the bed waits on its window');
  assert.notEqual(kind(r.cat('molly')), 'bed', 'the sleeper fell with the window');
  r.world([SHELF]);
  r.run(0.3);
  assert.equal(r.part('bed').state.win?.id, 2, 'the window came back: the bed is still on it');
  r.world([]);
  r.run(2.5);
  assert.equal(r.part('bed').state.win, null, 'the bed is on the floor now');
  assert.deepEqual(r.part('bed').state.occupants, []);
  assert.ok([...r.brain.cats.values()].every(c => Number.isFinite(c.dur) || kind(c) === 'bed'));
});

/* ================================================================== 5. carried in from the task reviews */

// ---- (2) real personalities: no wrapped modsOf anywhere on these paths
const playStarts = (pers, seed, secs = 200) => {
  const r = rig({ pers, seed, settings: { activity: 'playful', bonds: { 'ciggy+molly': 60 } } });
  r.put('molly', 700, 1, 0.5); r.put('ciggy', 900, 1, 0.5);
  let was = null, n = 0;
  r.run(secs, () => { const k = kind(r.cat('molly')); if (k === 'play' && was !== 'play') n++; was = k; });
  return n;
};
test('interplay: a real personality reaches friends\' play frequency (zoomies play more, lazy less), through the mods seam', () => {
  let lazy = 0, zoomies = 0;
  for (let seed = 1; seed <= 30; seed++) { lazy += playStarts({ molly: 'lazy', ciggy: 'lazy' }, seed); zoomies += playStarts({ molly: 'zoomies', ciggy: 'zoomies' }, seed); }
  assert.ok(zoomies >= 1.6 * Math.max(1, lazy), `zoomies ${zoomies} play-fights vs lazy ${lazy}`);
  assert.ok(zoomies >= 5, `zoomies ${zoomies}`);
});
test('interplay: a shy cat is not greeted (the nearest cat is shy, the real path) and a balanced one is', () => {
  const go = pers => {
    const r = rig({ pers, n: 1, cursor: false });
    r.put('molly', 880);
    curlUp(r, ['molly']);
    r.pointer(1500, FLOOR - 10); r.run(0.1); r.pointer(1510, FLOOR - 10);
    r.presence(12, 0); r.run(0.1);
    r.pointer(950, FLOOR - 10); r.run(0.3);
    return kind(r.cat('molly'));
  };
  assert.equal(go({ molly: 'shy' }), null);
  assert.equal(go({ molly: 'balanced' }), 'greet');
});
test('interplay: a shy cat watches a bird but never creeps toward it; a balanced cat creeps', () => {
  const visit = (pers, seed) => {
    const r = rig({ pers, seed });
    r.put('molly', 300); r.put('ciggy', 1700);
    const b = r.part('birdwatch');
    b.call({ nearCat: 'molly' });
    let watched = false, crept = false;
    r.run(24, () => { const c = r.cat('molly'); if (kind(c) === 'birdwatch') { watched = true; if (c.state === 'walk') crept = true; } });
    return { watched, crept };
  };
  let creptBalanced = false;
  for (let seed = 1; seed <= 8; seed++) {
    const shy = visit({ molly: 'shy' }, seed);
    assert.equal(shy.crept, false, `seed ${seed}: shy never creeps`);
    creptBalanced ||= visit({ molly: 'balanced' }, seed).crept;
  }
  assert.ok(creptBalanced, 'the control: a balanced cat creeps in at least one of the visits');
  let watchedShy = false;
  for (let seed = 1; seed <= 8; seed++) watchedShy ||= visit({ molly: 'shy' }, seed).watched;
  assert.ok(watchedShy, 'a shy cat does watch');
});

// ---- (3) a cat walking to the tossed toy
// The rule: a cat WALKING to the toy (eng null, state walk, next 'toy') is nobody's: greet and the laser skip her, and the toy is
// not lost for good: after the greeting / the session she bats it. (A pointer that lands on her still clears her: a click must never
// land on a cat; and on arrival she has a 0.3 s stand in which she may be taken. The toy stays, so she bats it afterwards.)
function toyWalk(r, id = 'molly') {
  r.put(id, 400);
  r.brain.tossToy();
  r.cat(id).x = 80;   // far from the toy (it lies about 480): she has to walk
  assert.ok(r.until(() => r.cat(id).state === 'walk' && r.cat(id).data.next?.then === 'toy', 3), 'she sets off for the toy');
}
const batsWithin = (r, id, s) => { let bat = false; r.run(s, () => { bat ||= kind(r.cat(id)) === 'toy'; }); return bat; };
test('interplay: greet + a toy walk: the cat on her way to the toy is not greeted, and she still bats it after', () => {
  const r = rig({ n: 1, cursor: false });
  r.put('molly', 80); curlUp(r, ['molly']);
  r.pointer(1500, FLOOR - 10); r.run(0.1); r.pointer(1510, FLOOR - 10);
  r.presence(12, 0); r.run(0.1);   // armed: the next pointer move would be greeted
  toyWalk(r);
  r.pointer(1000, FLOOR - 10);
  assert.notEqual(kind(r.cat('molly')), 'greet');
  assert.ok(batsWithin(r, 'molly', 30), 'she bats the toy');
});
test('interplay: laser + a toy walk: a walker to the toy is not taken by a session that starts then; after it she bats the toy', () => {
  const r = rig({ n: 1 });
  toyWalk(r);
  r.pointer(600, FLOOR - 10);
  assert.ok(r.part('laser').start());
  let taken = false;
  for (let t = 0; t < 3 && r.cat('molly').state === 'walk' && r.cat('molly').data.next?.then === 'toy'; t += 0.05) { r.run(0.05); if (kind(r.cat('molly')) === 'laser') taken = true; }
  assert.equal(taken, false, 'not taken while walking to the toy');
  r.part('laser').stop();
  assert.ok(batsWithin(r, 'molly', 30), 'she bats the toy once the session is over');
});

// ---- (4) night with the starters' real personalities (curious Molly, clingy Ciggy)
const sleepShare = (hour, seed, activity) => {
  const r = rig({ pers: null, seed, windows: [win(11, 300, 400, 900, 800)], settings: { activity } });
  let n = 0, a = 0;
  r.run(90, () => {
    if (Math.round((r.now() - 100) * 20) % 20 === 0) r.presence(hour, 0);
    if (Math.round((r.now() - 100) * 20) % 4 === 0) for (const id of ['molly', 'ciggy']) { n++; if (r.cat(id).state === 'sleep' || r.cat(id).state === 'cuddle') a++; }
  });
  return a / n;
};
test('interplay: night with the real starters (curious Molly, clingy Ciggy): they sleep at least half of a night minute (Normal) or 45 % (Playful, whose cats are livelier by design), far more than by day', () => {
  for (const activity of ['normal', 'playful']) {
    let day = 0, night = 0; const N = 8;
    for (let seed = 1; seed <= N; seed++) { day += sleepShare(12, seed * 7, activity); night += sleepShare(23, seed * 7, activity); }
    day /= N; night /= N;
    assert.ok(night >= (activity === 'normal' ? 0.5 : 0.45), `${activity}: night ${(100 * night).toFixed(0)} % (day ${(100 * day).toFixed(0)} %)`);
    assert.ok(night >= day + 0.2, `${activity}: night ${(100 * night).toFixed(0)} % must clearly beat day ${(100 * day).toFixed(0)} %`);
  }
});
test('interplay: at night a clingy cat does not follow and a zoomies cat does not run (the night weights decide); by day they do', () => {
  const walks = (hour, pers, seed) => {
    const r = rig({ pers, seed, settings: { activity: 'playful' } });
    r.put('molly', 200, 1, 0.5); r.put('ciggy', 1500, 1, 0.5);
    let runs = 0, walkTicks = 0;
    r.run(60, () => { if (r.now() % 1 < 0.05) r.presence(hour, 0); for (const c of r.brain.cats.values()) if (c.state === 'walk') { walkTicks++; if (c.data.run) runs++; } });
    return { runs, walkTicks };
  };
  let night = 0, day = 0;
  for (let seed = 1; seed <= 6; seed++) { night += walks(2, { molly: 'zoomies', ciggy: 'zoomies' }, seed).runs; day += walks(12, { molly: 'zoomies', ciggy: 'zoomies' }, seed).runs; }
  assert.equal(night, 0, 'no zoomies run at night');
  assert.ok(day > 20, `a zoomies cat runs by day (${day})`);
});

// ---- (6) the 3D face: every face the parts can send has a morph target (chatter shows wide eyes), so it never flickers to neutral
test('interplay: 3D look: every face a part can send maps to a morph target; chatter is wide eyes', async () => {
  const { FACE_KEY } = await import('../src/renderer/looks/model.mjs');
  const sent = new Set(['blink', 'happy', 'wide']);   // the brain's own faces
  const dir = fileURLToPath(new URL('../src/renderer/logic/', import.meta.url));
  const { readdirSync } = await import('node:fs');
  for (const f of [...readdirSync(dir + 'parts').map(x => dir + 'parts/' + x), dir + 'brain.mjs']) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bout\.face\s*=\s*([^;\n]+)/g)) for (const q of m[1].replace(/===\s*'[a-z]+'/g, '').matchAll(/'([a-z]+)'/g)) sent.add(q[1]);
  }
  sent.delete('open');   // the neutral face: no target wanted
  for (const face of sent) assert.ok(FACE_KEY[face], `face "${face}" has a 3D morph target`);
  assert.equal(FACE_KEY.chatter, FACE_KEY.wide);
  assert.ok(sent.has('chatter'), 'the scan did find the bird\'s face');
});

/* ================================================================== 5b. the fuzz */
// 300 seeds x 120 s of virtual time (INTERPLAY_FULL=1; the default suite runs the first 100, about 5 s; INTERPLAY_SEEDS=n, INTERPLAY_FROM=first seed,
// INTERPLAY_RATE=0.2 for an event storm: 5x as many events).
// Every event of the plan, at random, on 4 cats of random personalities across two displays with three windows; after EVERY tick the
// invariants hold (see E.invariants and the frame rules in rig()); after the stream ends the world is put back, a quiet minute runs and
// every cat is deciding again (finite, not stuck, nothing durable left over). A failing seed is printed with the last events.
const PERSONALITIES = ['balanced', 'lazy', 'zoomies', 'shy', 'clingy', 'curious'];
const WINDOWS = [TALL, SHELF, win(3, 1000, 600, 1600, 900)];
const FUZZ_SECONDS = 120, QUIET_SECONDS = 60;
const RATE = Number(process.env.INTERPLAY_RATE) || 1;   // event spacing factor: 0.2 = a storm

// A seed is hashed before it feeds the generator, so any prefix of seeds (the default run) is as representative as the whole.
const hashSeed = n => { let h = (n ^ 0x9e3779b9) >>> 0; h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0; };

export function fuzzRun(seed, { seconds = FUZZ_SECONDS, log = [], stats = { kinds: {}, events: {}, sub: {} }, probe = {}, snowing, santa = false } = {}) {   // santa: run on Dec 24 (the Santa hat's days) with a `santaNow` event, so Santa's sleigh is part of the run; the default is a June day, whose random stream the other fuzz thresholds were set on
  const rnd = seeded(hashSeed(seed));
  const pick = list => list[Math.floor(rnd() * list.length)];
  const pers = {};
  for (const id of IDS.slice(0, 4)) pers[id] = pick(PERSONALITIES);
  const bonds = {}; for (const [a, b] of [['ciggy', 'molly'], ['molly', 'tom'], ['kit', 'tom'], ['ciggy', 'kit']]) if (rnd() < 0.7) bonds[`${a}+${b}`] = 20 + Math.floor(rnd() * 70);
  const r = rig({ displays: [A, B], windows: WINDOWS, n: 4, seed: hashSeed(seed + 1), pers, settings: { activity: pick(['calm', 'normal', 'playful']), bonds }, snowing, today: santa ? () => new Date(2026, 11, 24, 12) : undefined });
  const brain = r.brain; probe.r = r;
  const ids = IDS.slice(0, 4);
  const hour = pick([2, 12, 23, 9]);
  const st = { ride: null, idleUntil: 0, away: false, paused: false, idle: false, shown: {}, wins: [...WINDOWS], covered: new Set(), unplugged: false, reduced: false, settings: {} };
  const x2 = () => (rnd() < 0.5 ? 40 + rnd() * 1840 : 1960 + rnd() * 2480);
  const live = () => ids.filter(id => brain.cats.has(id));
  const world = () => r.world(st.wins, (st.unplugged ? [A] : [A, B]).map(d => (st.covered.has(d.id) ? { ...d, covered: true } : d)));
  const say = (ev, ...a) => { log.push(`${(r.now() - 100).toFixed(1)}s ${ev} ${a.join(' ')}`); if (log.length > 14) log.shift(); };
  const EVENTS = {
    grab() { if (!live().length) return; const id = pick(live()); brain.input({ type: 'grab', id }); say('grab', id); },
    release() { if (brain.held) { const f = pick([A, B]); brain.input({ type: 'release', x: rnd() * f.bounds.width + f.bounds.x, y: 200 + rnd() * 600 }); say('release'); } },
    pet() { if (!live().length) return; const id = pick(live()); brain.input({ type: 'pet', id }); say('pet', id); },
    steer() { if (!live().length) return; const id = pick(live()); brain.steer(id); say('steer', id); },
    stopSteer() { brain.steer(null); say('stopSteer'); },
    steerKeys() { if (brain.steering) { brain.steerInput({ down: [pick(['left', 'right'])], pressed: rnd() < 0.3 ? [pick(['up', 'down', 'space', 's', 'z'])] : [] }); say('steerKey'); } },
    away() { st.away = !st.away; brain.setAway(st.away, { instant: rnd() < 0.4 }); say('away', st.away); },
    pause() { st.paused = !st.paused; r.set({ paused: st.paused }); say('pause', st.paused); },
    toss() { brain.tossToy(); say('toss'); },
    laserOn() { const l = r.part('laser'); say('laserOn', l.start()); },
    laserOff() { r.part('laser').stop(); say('laserOff'); },
    treat() { const g = r.part('treat').give(); say('treat', g.ok ? 'out' : g.why); },
    laserToggle() { r.part('laser').toggle(); say('laserToggle'); },
    bird() { say('bird', r.part('birdwatch').call({ nearCat: rnd() < 0.5 })); },
    bedPlace() { const f = pick([[400 + rnd() * 1200, FLOOR - 4], [450, 500], [1300, 600], [2400, 1396]]); say('bedPlace', r.part('bed').placeAt(f[0], f[1])); },
    bedRemove() { r.set({ bed: { on: false, x: null } }); say('bedRemove'); },
    bedNap() { if (!live().length) return; const id = pick(live()), b = r.part('bed'); if (b.state.on && !brain.cats.get(id).eng) b.napped(brain.cats.get(id), { type: 'sleep' }); say('bedNap', id); },
    winDrag() { if (!st.wins.length) return; const i = Math.floor(rnd() * st.wins.length), w = st.wins[i]; const dx = (rnd() - 0.5) * 240; st.wins = st.wins.map((q, k) => (k === i ? { ...q, left: q.left + dx, right: q.right + dx, top: q.top + (rnd() - 0.5) * 60, bottom: q.bottom } : q)); world(); say('winDrag', w.id); },
    winClose() { if (st.wins.length) { const w = pick(st.wins); st.wins = st.wins.filter(q => q !== w); world(); say('winClose', w.id); } },
    winOpen() { for (const w of WINDOWS) if (!st.wins.some(q => q.id === w.id)) { st.wins = [...st.wins, w]; world(); say('winOpen', w.id); return; } },
    winCover() { const l = 100 + rnd() * 1400; st.wins = [win(40 + Math.floor(rnd() * 3), l, 200 + rnd() * 500, l + 300 + rnd() * 400, FLOOR), ...st.wins.filter(q => q.id < 40)]; world(); say('winCover'); },
    block() { const d = pick([1, 2]); if (st.covered.has(d)) st.covered.delete(d); else st.covered.add(d); world(); say('block', d, st.covered.has(d)); },
    unplug() { st.unplugged = !st.unplugged; world(); say('unplug', st.unplugged); },
    reduce() { st.reduced = !st.reduced; brain.setReduceMotion(st.reduced); say('reduce', st.reduced); },
    flip() { const k = pick(['cursorPlay', 'friendship', 'birds', 'surprises', 'dayPresence', 'diary', 'windowPlay']); st.settings[k] = !(st.settings[k] ?? true); r.set({ [k]: st.settings[k] }); say('flip', k, st.settings[k]); },
    activity() { r.set({ activity: pick(['calm', 'normal', 'playful']) }); say('activity'); },
    remove() { const id = pick(ids); st.shown[id] = { shown: false }; r.set({ cats: { ...st.shown } }); say('remove', id); },
    add() { const id = pick(ids); delete st.shown[id]; r.set({ cats: { ...st.shown } }); say('add', id); },
    setCats() { const keep = ids.filter(() => rnd() < 0.75); brain.setCats(catDefs(4, pers).filter(d => keep.includes(d.id) || rnd() < 0.5)); say('setCats'); },
    focusOn() { brain.startFocus(1 + Math.floor(rnd() * 3)); say('focusOn'); },
    focusOff() { brain.endFocus(); say('focusOff'); },
    quiet() { brain.toggleQuiet(); say('quiet'); },
    idle() { st.idle = true; st.idleUntil = r.now() + 8 + rnd() * 25; say('idle', 'for', Math.round(st.idleUntil - r.now())); },
    back() { st.idle = false; st.idleUntil = 0; say('back'); },
    pointerBack() { const x = x2(); st.idle = false; st.idleUntil = 0; brain.setCursor(x, FLOOR - 10); brain.setCursor(x + 9, FLOOR - 10); r.presence(hour, 0); say('pointerBack'); },
    winRide() { if (!st.wins.length) return; const under = [...brain.cats.values()].filter(c => c.surface.type === 'ledge' && st.wins.some(q => q.id === c.surface.id)); st.ride = { id: under.length && rnd() < 0.8 ? pick(under).surface.id : pick(st.wins).id, n: 5, dx: (rnd() < 0.5 ? -1 : 1) * (35 + rnd() * 50) }; say('winRide', st.ride.id); },
    nap() { const [a, b] = [pick(live()), pick(live())]; if (a && b && a !== b) say('nap', a, b, r.part('play').napTogether(a, b)); },
    playNow() { const [a, b] = [pick(live()), pick(live())]; if (a && b && a !== b) say('play', a, b, r.part('play').playTogether(a, b)); },
    pin() { brain.beginPin(); brain.setCursor(450 + rnd() * 100, 500); brain.input({ type: 'pin', x: 450 + rnd() * 100, y: 500 }); say('pin'); },
    unpin() { brain.removePin(); say('unpin'); },
    // --- pressure: what the app really does to a cat in the middle of something
    jump() { const sec = pick([30, 600]); r.jump(sec); say('clock jump', sec); },   // a lock / sleep / pause: a large dt with no tick, then the loop resumes
    forceState() { const c = pick([...brain.cats.values()].filter(q => q.eng?.partner != null)); if (!c) return; if (rnd() < 0.5) Object.assign(c, { state: 'sit', t0: r.now(), dur: 3, data: {} }); else Object.assign(c, { state: 'fall', surface: { type: 'air' }, t0: r.now(), dur: 0, data: { vy: 0 } }); say('forceState', c.id, c.state); },   // something else sets her state / she is knocked airborne: the partner must not be left behind
    winShrink() { if (!st.wins.length) return; const i = Math.floor(rnd() * st.wins.length); st.wins = st.wins.map((q, k) => (k === i ? { ...q, right: q.left + (q.right - q.left) * (0.25 + rnd() * 0.5) } : q)); world(); say('winShrink', st.wins[i].id); },
    pounceBait() { for (const c of brain.cats.values()) { const l = c.eng?.kind === 'ambush' && r.part('ambush').lying(c.id); if (!l) continue; const x = c.x + c.facing * 110; brain.setCursor(x - 30, FLOOR - 10); brain.setCursor(x, FLOOR - 10); say('pounceBait', c.id); return; } },
    bedSetup() { r.part('bed').placeAt(300 + rnd() * 1300, FLOOR - 4); for (const id of live()) { const c = brain.cats.get(id); if (!c.eng && rnd() < 0.8) r.part('bed').napped(c, { type: 'sleep' }); } say('bedSetup'); },
    birdNear() { const id = pick(live()); say('birdNear', id, r.part('birdwatch').call({ nearCat: id })); },
    // S1 surprises: a forced star (any time) or plough (only in snow season: the date is today's, so it may refuse), the gates still apply
    surpriseNow() { r.part('snowwatch').seed({ f: 1, w: Object.fromEntries(st.wins.map(w => [w.id, 1])) }); say('surprise', r.part('surprise').call(pick(['plough', 'star']), { force: true, mini: rnd() < 0.5 })); },
    santaNow() { say('santa', r.part('sleighride').call({ cat: pick(live()) })); },   // 2.0.0 Santa: a flight now for one cat (the gates still apply; false when she cannot ride)
    ambushNow() { for (const id of live()) { const c = brain.cats.get(id), sp = r.part('ambush').spotsFor(id)[0]; if (sp && c.surface.type === 'floor' && !c.eng) { say('ambushNow', id, r.part('ambush').ambushAt(id, { id: sp.id, side: sp.side }, { instant: rnd() < 0.5 })); return; } } },
  };
  // More than the 12: what the user and the screens always win (plan 2.2 levels 5-7), checked after every tick
  const displayOfCat = c => (c.surface.type === 'floor' ? c.surface.id : c.surface.type === 'ledge' ? brain.world?.ledges.find(l => l.id === c.surface.id && c.x >= l.x0 && c.x <= l.x1)?.display ?? null : null);
  r.extra = (f, bad) => {
    const calm = !!brain.activities.quiet, steered = brain.steering;
    for (const c of brain.cats.values()) {
      const e = c.eng;
      if (c.id === steered && e) bad.push(`${c.id}: steered but engaged in ${e.kind}`);
      if (c.state === 'held' && e) bad.push(`${c.id}: held but engaged in ${e.kind}`);
      if (e && steered != null && e.partner === steered) bad.push(`${c.id}: partnered with the steered cat`);
      if (!e) continue;
      if (Number.isFinite(e.max) && r.now() - e.t0 > e.max + 0.15) bad.push(`${c.id}: ${e.kind} is ${(r.now() - e.t0).toFixed(1)} s old, past its ${e.max} s ceiling`);
      const transient = E.CLASS[e.kind] === 'transient';
      if (transient && calm) bad.push(`${c.id}: ${e.kind} in calm mode`);
      if (transient && (st.paused || st.away)) bad.push(`${c.id}: ${e.kind} while ${st.paused ? 'paused' : 'away'}`);
      const d = brain.world ? displayOfCat(c) : null;
      if (transient && d != null && brain.world.blocked.has(d)) bad.push(`${c.id}: ${e.kind} behind a covered screen`);
    }
    if (st.paused || st.away) {
      if (f.bird) bad.push('a bird in the frame while paused or away');
      if (f.laser) bad.push('a laser dot in the frame while paused or away');
      for (const fc of f.cats) if (fc.clip || fc.tilt) bad.push(`${fc.id}: clip/tilt in the frame while paused or away`);
    }
    if (f.santa && !r.part('sleighride').santa) bad.push('a sleigh in the frame without a flight');
    if (f.santa && (st.paused || st.away || calm || brain.world?.blocked.has(f.santa.display))) bad.push('a sleigh in the frame while paused, away, calm or on a covered screen');
    if ((f.plough || f.star) && !r.part('surprise').event) bad.push('a surprise in the frame without an event');
    if ((f.plough || f.star) && (st.paused || st.away || calm || brain.world?.blocked.has((f.plough || f.star).display))) bad.push('a surprise in the frame while paused, away, calm or on a covered screen');
    const tp = r.part('treat');
    if (!!f.treat !== tp.out) bad.push('frame.treat disagrees with the part');
    if (f.treat && (st.paused || st.away)) bad.push('a treat in the frame while paused or away');
    if (f.treat && r.part('laser').on) bad.push('a treat and a laser session together');
    if (f.treat && (calm || (brain.world?.blocked.has(f.treat.display)))) bad.push('a treat in calm mode or on a covered screen');
    if (f.treat && !Number.isFinite(f.treat.y)) bad.push('treat y not finite');
    if (!!f.laser !== r.part('laser').on) bad.push('frame.laser disagrees with the session');
    if (f.laser && !r.part('laser').on) bad.push('laser dot without a session');
    if (!!f.bird !== !!r.part('birdwatch').bird) bad.push('frame.bird disagrees with the visit');
    for (const fc of f.cats) if (fc.clip && !brain.cats.get(fc.id)?.eng) bad.push(`${fc.id}: clip with no engagement`);
  };
  const NAMES = Object.keys(EVENTS).filter(k => santa || k !== 'santaNow');
  // a few events matter more (the user's hand, the laser, the bird): sample them more often
  const WEIGHTED = [...NAMES, 'grab', 'release', 'steer', 'stopSteer', 'laserOn', 'treat', 'treat', 'treat', 'bird', 'quiet', 'away', 'pause', 'idle', 'winRide', 'winRide', 'focusOn', 'nap', 'nap', 'bedNap', 'bedNap', 'playNow', 'pointerBack', 'pointerBack', 'bedSetup', 'ambushNow', 'pounceBait', 'forceState', 'winShrink', 'jump', 'surpriseNow', 'surpriseNow', ...(santa ? ['santaNow', 'santaNow', 'santaNow', 'santaNow'] : [])];
  // What is going on right now decides what happens to it next (half of the time): the rich states get hit by the rest of the plan's events
  const BED_PRESSURE = ['birdNear', 'birdNear', 'steer', 'away', 'away', 'away', 'focusOn', 'pause', 'laserOn', 'quiet', 'winCover', 'jump', 'grab', 'pet', 'bedRemove', 'winDrag'];
  const pressure = () => {
    if (st.idle && rnd() < 0.6) return 'pointerBack';   // you come back: the greeting
    const cs = [...brain.cats.values()];
    if (!st.ride && cs.some(c => c.surface.type === 'ledge' && !c.eng) && rnd() < 0.25) return 'winRide';   // a window under a cat is dragged: the startle
    if (cs.some(c => c.eng?.kind === 'bed')) return pick(BED_PRESSURE);
    if (cs.some(c => c.eng?.kind === 'ambush')) return pick(['pounceBait', 'pounceBait', 'pounceBait', 'laserOn', 'pause', 'away', 'quiet', 'winDrag', 'winCover', 'grab', 'steer']);
    if (cs.some(c => c.eng?.kind === 'birdwatch')) return pick(['steer', 'away', 'pause', 'laserOn', 'grab', 'quiet', 'jump', 'reduce']);
    if (cs.some(c => c.eng?.kind === 'play' || c.eng?.kind === 'cuddle' || c.eng?.kind === 'nap-beside')) return pick(['grab', 'steer', 'pet', 'forceState', 'forceState', 'winShrink', 'toss', 'jump', 'away', 'block']);
    if (cs.some(c => c.eng?.kind === 'treat')) return pick(['steer', 'away', 'pause', 'laserOn', 'grab', 'pet', 'quiet', 'focusOn', 'block', 'unplug', 'reduce', 'winDrag', 'jump', 'treat']);
    if (cs.some(c => c.eng?.kind === 'surprise')) return pick(['steer', 'away', 'pause', 'quiet', 'grab', 'jump', 'block', 'unplug', 'reduce', 'winDrag', 'winCover', 'flip', 'remove']);
    if (cs.some(c => c.eng?.kind === 'laser')) return pick(['steer', 'away', 'pause', 'grab', 'quiet', 'focusOn', 'jump', 'winDrag']);
    return null;
  };
  // Half of the seeds open with the rich states set up (a bed with sleepers, a bird beside a cat, a lurker, a play-fight), so every run has something to disturb
  const opening = rnd() < 0.6 ? pick([['bedSetup', 'birdNear'], ['bedSetup'], ['ambushNow', 'ambushNow', 'birdNear'], ['playNow', 'nap'], ['birdNear', 'bedSetup', 'ambushNow']]) : [];
  let nextEvent = 0.5, nextCursor = 0, nextPresence = 0, openAt = 0.3;
  const steps = Math.round(seconds / 0.05);
  for (let i = 0; i < steps; i++) {
    const t = i * 0.05;
    if (t >= nextCursor) { nextCursor = t + 0.25 + rnd() * 0.6; brain.setCursor(x2(), rnd() < 0.6 ? FLOOR - 10 : 300 + rnd() * 700); }
    if (st.ride && i % 2 === 0) { const w0 = st.wins.find(q => q.id === st.ride.id); if (w0) { st.wins = st.wins.map(q => (q.id === w0.id ? { ...q, left: q.left + st.ride.dx, right: q.right + st.ride.dx } : q)); world(); } if (--st.ride.n <= 0) st.ride = null; }
    if (st.idle && r.now() > st.idleUntil) st.idle = false;
    if (t >= nextPresence) { nextPresence = t + 1; r.presence(hour, st.idle ? 700 : 0); const sv = r.part('bed').takeSave(); if (sv) r.set({ bed: sv }); }   // main saves the bed's x and sends the settings back
    if (opening.length && t >= openAt) { openAt = t + 1.5; const name = opening.shift(); stats.events[name] = (stats.events[name] || 0) + 1; EVENTS[name](); }
    if (t >= nextEvent) { nextEvent = t + RATE * (0.8 + rnd() * 3.2); for (let k = rnd() < 0.2 ? 2 : 1; k > 0; k--) { const name = (rnd() < 0.5 && pressure()) || pick(WEIGHTED); stats.events[name] = (stats.events[name] || 0) + 1; EVENTS[name](); } }
    r.run(0.05, () => {
      const sub = stats.sub, add = k => { sub[k] = (sub[k] || 0) + 1; };
      let bed = false, pounce = false, creep = false, chase = false, lchase = false, idle = false;
      for (const c of brain.cats.values()) {
        const e = c.eng;
        if (!e) continue;
        stats.kinds[e.kind] = (stats.kinds[e.kind] || 0) + 1;
        if (e.kind === 'bed') bed = true;
        else if (e.kind === 'ambush' && r.part('ambush').lying(c.id)?.pounce) pounce = true;
        else if (e.kind === 'birdwatch' && c.state === 'walk') creep = true;
        else if (e.kind === 'play' && r.part('play').episode(c.id)?.phase === 'chase') chase = true;
        else if (e.kind === 'laser' && (c.state === 'walk' || c.state === 'bat')) lchase = true;
        else if (e.kind === 'idlesleep') idle = true;
      }
      if (bed) { add('bed'); if (st.away) add('bed+away'); if (r.part('birdwatch').bird) add('bed+bird'); if (brain.steering != null) add('bed+steer'); if (brain.focus.state === 'focus') add('bed+focus'); if (st.paused) add('bed+pause'); if (r.part('laser').on) add('bed+laser'); }
      if (pounce) add('mid-pounce'); if (creep) add('bird creep'); if (chase) add('play mid-chase'); if (lchase) add('laser chase'); if (idle) add('idlesleep');
    });
  }
  // the stream ends: main's save of a just-placed bed comes back (a removal inside that 0.6 s is the part's known limit), then everything is put back, then a quiet minute
  for (let k = 0; k < 30; k++) { r.run(0.05); const sv = r.part('bed').takeSave(true); if (sv) r.set({ bed: sv }); }
  brain.input({ type: 'release', x: 600, y: 900 }); brain.steer(null);
  if (st.away) brain.setAway(false); st.away = false;
  st.paused = false; st.idle = false;
  r.set({ paused: false, cursorPlay: true, friendship: true, birds: true, surprises: true, dayPresence: true, diary: true, activity: 'normal', cats: {}, bed: { on: false, x: null } });
  brain.setReduceMotion(false);
  r.part('laser').stop(); brain.endFocus();
  if (brain.activities.quiet) brain.toggleQuiet();
  brain.removePin();
  st.wins = [...WINDOWS]; st.covered.clear(); st.unplugged = false; world();
  brain.setCats(catDefs(4, pers));
  r.presence(hour, 0);
  r.run(QUIET_SECONDS);
  const end = r.now();
  for (const c of brain.cats.values()) {
    const why = [];
    if (!Number.isFinite(c.dur)) why.push(`dur ${c.dur}`);
    if (c.eng && E.CLASS[c.eng.kind] === 'durable') why.push(`durable ${c.eng.kind} left over`);
    if (c.eng && end - 0 > 0 && c.eng.t0 + c.eng.max + 1 < end) why.push(`${c.eng.kind} older than its ceiling`);
    if (end - c.t0 > (c.state === 'walk' ? 200 : c.dur + 10) && !c.gone) why.push(`stuck in ${c.state} for ${(end - c.t0).toFixed(0)} s (dur ${c.dur})`);   // a state older than its own length: nobody decided for her
    if (c.gone || c.exit || c.enter) why.push('still away');
    if (why.length) assert.fail(`${c.id}: ${why.join(', ')} (state ${c.state}/${kind(c)})`);
  }
  assert.equal(brain.cats.size, 4, 'all four cats are back');
  // The brain rests when every cat does: quiet time stops what is engaged, each cat is put to sleep where she is, and the frame rate
  // must come back to the rest rate (a part that leaves an animation or a state behind keeps the brain at 50 ms for good).
  brain.toggleQuiet();
  r.run(0.2);
  for (const c of brain.cats.values()) if (!c.eng) Object.assign(c, { state: 'sleep', dur: 600, t0: r.now(), data: {} });
  let rate = null;
  r.run(3, f => { rate = f.rate; });
  assert.equal(rate, 250, 'after the quiet run every cat rests and the brain is back at the rest rate: ' + [...brain.cats.values()].map(c => `${c.id}:${c.state}/${c.eng?.kind}`).join(' '));
  return r;
}

const FIRST_SEED = Number(process.env.INTERPLAY_FROM) || 1;   // replay: INTERPLAY_FROM=398 INTERPLAY_SEEDS=1 INTERPLAY_RATE=0.2
// Minimum ticks (0.05 s) the DEFAULT 100 seeds must spend in each rich sub-state (measured: bed 5918, bed+away 11, bed+bird 1172, bed+steer 1102, bed+focus 1220,
// bed+pause 804, bed+laser 393, mid-pounce 108, bird creep 478, play mid-chase 319, laser chase 380, idlesleep 1383; the minima are about a third of those). bed+away is small by nature:
// a bed sleeper leaves with the cats the tick after away starts. Before this round the default run had bed 130, bed+away 0, bed+bird 0, bed+steer 0, mid-pounce 9, creep 52.
const SUB_MIN = { bed: 2000, 'bed+away': 5, 'bed+bird': 400, 'bed+steer': 350, 'bed+focus': 400, 'bed+pause': 250, 'bed+laser': 120, 'mid-pounce': 35, 'bird creep': 150, 'play mid-chase': 100, 'laser chase': 120, idlesleep: 450 };
const seeds = n => Array.from({ length: n }, (_, i) => FIRST_SEED + i);
const FULL = process.env.INTERPLAY_FULL === '1';
const FUZZ_SEEDS = Number(process.env.INTERPLAY_SEEDS) || (FULL ? 300 : 100);
test(`interplay fuzz: ${FUZZ_SEEDS} seeds x ${FUZZ_SECONDS} s virtual, every event of the plan, the invariants after every tick, a quiet minute at the end`, () => {
  const t0 = performance.now(), stats = { kinds: {}, events: {}, sub: {} };
  for (const seed of seeds(FUZZ_SEEDS)) {
    const log = [];
    try { fuzzRun(seed, { log, stats }); } catch (e) { throw new Error(`FUZZ FAILED seed ${seed} (rate ${RATE}): ${e.message}\n  last events:\n    ${log.join('\n    ')}`, { cause: e }); }
  }
  console.log(`# interplay fuzz: ${FUZZ_SEEDS} seeds x ${FUZZ_SECONDS} s + ${QUIET_SECONDS} s quiet in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  console.log(`# fuzz engagement-ticks by kind: ${JSON.stringify(stats.kinds)}`);
  console.log(`# fuzz events fired: ${JSON.stringify(stats.events)}`);
  console.log(`# fuzz sub-state ticks: ${JSON.stringify(stats.sub)}`);
  // per-sub-state minimums (ticks of 0.05 s, over the DEFAULT 100 seeds; the full run only has more)
  if (FUZZ_SEEDS >= 100 && RATE === 1) for (const [k, min] of Object.entries(SUB_MIN)) assert.ok((stats.sub[k] || 0) >= min, `the fuzz reached "${k}" only ${stats.sub[k] || 0} ticks (minimum ${min}): it is not testing it`);
  for (const k of E.KINDS) if (!['snowwatch', 'sleighride'].includes(k)) assert.ok(stats.kinds[k] > 0, `the fuzz never reached the engagement "${k}": it is not testing it`);   // snowwatch needs snow, sleighride needs Dec 20-26 and the Surprises gate: their own tests
  for (const ev of Object.keys(stats.events)) assert.ok(stats.events[ev] > 0);
});
test('interplay fuzz: 20 seeds with light snow all the time (the snowpile part: watchers, lift, shed windows; the invariants after every tick)', () => {
  const stats = { kinds: {}, events: {}, sub: {} };
  for (const seed of seeds(20)) {
    const log = [];
    try { fuzzRun(seed, { log, stats, snowing: () => 1 }); } catch (e) { throw new Error(`FUZZ FAILED seed ${seed} with snow: ${e.message}\n  last events:\n    ${log.join('\n    ')}`, { cause: e }); }
  }
  assert.ok(stats.kinds.snowwatch > 0, 'the fuzz never reached snowwatch');
});
test('interplay fuzz: 30 seeds on Dec 24 with Santa flights (the sleigh part: riders, gates, grabs, covered screens; the invariants after every tick)', () => {
  const stats = { kinds: {}, events: {}, sub: {} };
  for (const seed of seeds(30)) {
    const log = [];
    try { fuzzRun(seed, { log, stats, santa: true }); } catch (e) { throw new Error(`FUZZ FAILED seed ${seed} with Santa: ${e.message}\n  last events:\n    ${log.join('\n    ')}`, { cause: e }); }
  }
  assert.ok(stats.kinds.sleighride > 0, 'the fuzz never reached sleighride');
});

/* ================================================================== 4. one test per matrix row */

export { rig };   // for replaying a failing seed by hand
for (const [name, fn] of ROWS) test(`interplay: ${name}`, () => fn(rig()));
