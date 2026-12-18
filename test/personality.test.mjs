import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { computeWorld } from '../src/renderer/logic/surfaces.mjs';
import { chooseAction, wantsCuddle, combineMods, IDENTITY } from '../src/renderer/logic/behavior.mjs';
import { PERSONALITIES, PROFILES, profileOf, modsOfPersonality, PERSONALITY_INFO } from '../src/renderer/logic/personality.mjs';
import { PERSONALITIES as CATDEF_LIST } from '../src/renderer/logic/catdef.mjs';
import { create } from '../src/renderer/logic/parts/personality.mjs';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';

const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });
const world = computeWorld([win(8, 300, 720, 900, 1080)], [A, B]);
const FLOOR = { type: 'floor', id: 1, y: 1080 };
const cat = () => ({ x: 450, y: 1080, surface: FLOOR, halfWidth: 40, traits: {} });
const modsFor = name => combineMods(modsOfPersonality(name));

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
const counted = seed => { const r = seeded(seed); const f = () => { f.n++; return r(); }; f.n = 0; return f; };
const N = 3000;
function tally(name, activity = 'normal', c = cat()) {
  const mods = modsFor(name);
  const out = {}; let rest = 0, restN = 0, walkLen = 0, walkN = 0;
  for (let s = 1; s <= N; s++) {
    const a = chooseAction(c, world, seeded(s), activity, mods);
    out[a.type] = (out[a.type] || 0) + 1;
    if (a.dur) { rest += a.dur; restN++; }
    if (a.type === 'walk') { walkLen += Math.abs(a.tx - c.x); walkN++; }
  }
  for (const k in out) out[k] /= N;
  return { share: out, restLen: rest / restN, walkLen: walkLen / walkN };
}

test('personality: the list in catdef (shipped alone in the AI kit) is the list of profiles and infos', () => {
  assert.deepEqual([...CATDEF_LIST], [...PERSONALITIES]);
  assert.deepEqual(Object.keys(PROFILES), [...PERSONALITIES]);
  assert.deepEqual(Object.keys(PERSONALITY_INFO), [...PERSONALITIES]);
  for (const name of PERSONALITIES) {
    const p = profileOf(name);
    assert.ok(Object.isFrozen(p), name);
    for (const [k, w] of Object.entries(p.weights || {})) assert.ok(w > 0 && Number.isFinite(w), `${name} weight ${k}`);
    for (const k of ['speed', 'rest', 'cuddle', 'cursor', 'play', 'laser', 'bird', 'gap', 'inspect']) if (k in p) assert.ok(p[k] > 0 && Number.isFinite(p[k]), `${name} ${k}`);
  }
});

test('personality: balanced decisions identical to neutral over 400 seeds', () => {
  assert.equal(modsOfPersonality('balanced'), null);
  assert.deepEqual(combineMods(modsOfPersonality('balanced')), IDENTITY);
  const world2 = computeWorld([win(8, 300, 720, 900, 1080), win(9, 1000, 500, 1500, 1080)], [A, B]);
  const cats = [cat(), { x: 450, y: 720, surface: { type: 'ledge', id: 8, y: 720 }, halfWidth: 40, traits: { inspectsEdges: true, likesHeights: true } },
    { x: 1500, y: 1440, surface: { type: 'floor', id: 2, y: 1440 }, halfWidth: 40, traits: {} }];
  for (const activity of ['calm', 'normal', 'playful', 'reduced']) {
    for (let s = 1; s <= 400; s++) {
      const c = cats[s % cats.length], base = counted(s), want = chooseAction(c, world2, base, activity);
      const r = counted(s);
      assert.deepEqual(chooseAction(c, world2, r, activity, modsFor('balanced')), want, `${activity} ${s}`);
      assert.equal(r.n, base.n, `draws ${activity} ${s}`);
    }
  }
  assert.ok(wantsCuddle({ x: 0, surface: FLOOR }, { x: 50, surface: FLOOR }, () => 0.34, modsFor('balanced').cuddle));
});

test("personality: profileOf('constructor'|'toString'|'__proto__') is neutral", () => {
  for (const bad of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'nope', '', null, undefined, 5, {}]) {
    assert.equal(profileOf(bad), PROFILES.balanced, String(bad));
    assert.equal(modsOfPersonality(bad), null, String(bad));
  }
});

test('personality: each profile shifts the action mix in its direction over 3000 seeds', () => {
  const b = tally('balanced'), l = tally('lazy'), z = tally('zoomies'), c = tally('curious'), s = tally('shy'), cl = tally('clingy');
  // lazy: more sleep, fewer and shorter walks, longer rests
  assert.ok(l.share.sleep > b.share.sleep * 1.5, `${l.share.sleep} vs ${b.share.sleep}`);
  assert.ok(l.share.walk < b.share.walk * 0.7);
  assert.ok(l.restLen > b.restLen * 1.2);
  assert.ok(l.walkLen < b.walkLen * 0.6);
  assert.ok(modsFor('lazy').speed < 1 && modsFor('lazy').play < 1 && modsFor('lazy').laser < 1);
  // zoomies: walks, jumps and roams more, rests less
  assert.ok(z.share.walk > b.share.walk && z.share.ascend > b.share.ascend && z.share.roam > b.share.roam);
  assert.ok(z.share.sleep < b.share.sleep * 0.6);
  assert.ok(z.restLen < b.restLen * 0.8);
  assert.ok(profileOf('zoomies').burstChance > 0 && modsFor('zoomies').play > 1 && modsFor('zoomies').laser > 1);
  // shy: perches high, cuddles rarely, keeps a gap, backs away from the cursor
  assert.ok(s.share.ascend > b.share.ascend);
  const high = name => { let n = 0, t = 0; for (let k = 1; k <= N; k++) { const a = chooseAction(cat(), world, seeded(k), 'playful', modsFor(name)); if (a.type === 'ascend') { t++; if (a.plan.ledgeId === 8) n++; } } return { t, n }; };
  assert.ok(high('shy').t > 0);
  const m = modsFor('shy');
  assert.ok(m.flees === true && m.perchHigh === true && m.gap > 1 && m.cuddle < 0.5 && m.cursorWait >= 20 && m.play < 0.5);
  const cuddles = name => { let n = 0; for (let k = 1; k <= N; k++) if (wantsCuddle({ x: 0, surface: FLOOR }, { x: 50, surface: FLOOR }, seeded(k), modsFor(name).cuddle)) n++; return n / N; };
  assert.ok(cuddles('shy') < cuddles('balanced') * 0.5);
  // clingy: cuddles most, follows, wants the cursor from far away, closer than the usual gap
  assert.ok(cuddles('clingy') > cuddles('balanced') * 1.7);
  assert.ok(profileOf('clingy').followChance > 0 && modsFor('clingy').cursor > 1.5 && modsFor('clingy').gap < 1 && cl.share.roam < b.share.roam);
  // curious: roams and climbs more; on a ledge inspects the edge even without the trait, a balanced cat never does
  assert.ok(c.share.roam > b.share.roam * 1.3 && c.share.ascend > b.share.ascend);
  const onLedge = { x: 450, y: 720, surface: { type: 'ledge', id: 8, y: 720 }, halfWidth: 40, traits: {} };
  const inspects = name => { let n = 0; for (let k = 1; k <= N; k++) if (chooseAction(onLedge, world, seeded(k), 'playful', modsFor(name)).type === 'inspectEdge') n++; return n; };
  assert.equal(inspects('balanced'), 0);
  assert.ok(inspects('curious') > 100);
  assert.ok(modsFor('curious').bird > 1);
});

test('personality: mods combine by their rules (flags or, stroll min, cursorWait max) and the memo is frozen and shared', () => {
  const m = combineMods({ flees: true, stroll: 300, cursorWait: 5, play: 2 }, { stroll: 100, cursorWait: 20, play: 1.5, bird: 2 }, { flees: 'yes', stroll: NaN, cursorWait: -3 });
  assert.equal(m.flees, true); assert.equal(m.stroll, 100); assert.equal(m.cursorWait, 20); assert.equal(m.play, 3); assert.equal(m.bird, 2);
  assert.equal(IDENTITY.flees, false); assert.equal(IDENTITY.stroll, Infinity); assert.equal(IDENTITY.cursorWait, 0);
  assert.equal(IDENTITY.play ?? 1, 1);
  const lazy = modsOfPersonality('lazy'), shy = modsOfPersonality('shy');
  assert.equal(combineMods(lazy), combineMods(lazy), 'one frozen partial: the same object, no allocation per tick');
  assert.equal(combineMods(lazy, shy), combineMods(lazy, shy));
  assert.ok(Object.isFrozen(combineMods(lazy)) && Object.isFrozen(combineMods(lazy).weights));
  assert.notEqual(combineMods(lazy, { speed: 2 }), combineMods(lazy, { speed: 2 }), 'an unfrozen partial is never memoised');
  assert.equal(combineMods(lazy, shy).speed, lazy.speed);
});

/* ---------- the brain ---------- */

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const withMood = (def, id, personality) => ({ ...def, id, name: id, traits: { ...def.traits, personality } });
function rig({ moods, displays = [A], windows = [], seed = 5, settings = {}, partFactories } = {}) {
  let clock = 100;
  const defs = Object.entries(moods).map(([id, p], i) => withMood(starters[i % 2], id, p));
  const opts = { now: () => clock, random: seeded(seed), partRandom: seeded(seed + 77), pickRandom: seeded(seed + 1000), cats: defs, snowing: () => 0 };   // no snow: the whole registry would otherwise watch flakes whenever the real date is in winter
  if (partFactories) opts.partFactories = partFactories;
  const brain = createBrain(opts);
  brain.setSettings({ activity: 'normal', ...settings });
  brain.setWorld({ windows, displays });
  const run = (seconds, each) => { for (let t = 0; t < seconds - 1e-9; t += 0.05) { clock += 0.05; const f = brain.tick(); if (each) each(f); } };
  return { brain, run, cat: id => brain.cats.get(id), now: () => clock };
}

test('brain: a balanced cat is frame-for-frame identical with the personality part and without it', () => {
  const frames = factories => {
    const out = [];
    const { brain, run } = rig({ moods: { a: 'balanced', b: 'balanced', c: 'balanced' }, displays: [A, B], windows: [win(8, 300, 720, 900, 1040)], seed: 11, partFactories: factories });
    run(90, f => out.push(JSON.stringify(f.cats.map(c => [c.id, Math.round(c.x * 100), Math.round(c.y * 100), c.pose]))));
    brain.setCursor(500, 1000); run(5, f => out.push(JSON.stringify(f.cats.map(c => [c.x, c.y]))));
    return out.join('\n');
  };
  assert.equal(frames([create]), frames([]));   // only the personality part: friends and presence (merged later) change a balanced cat on purpose
});

test('brain: two clingy cats settle within 40 s and stay', () => {
  for (const seed of [1, 2, 3]) {
    const { run, cat } = rig({ moods: { a: 'clingy', b: 'clingy' }, seed, settings: { activity: 'calm' } });
    run(40);
    let near = 0, n = 0, jumpy = 0, lastX = [cat('a').x, cat('b').x];
    run(60, () => {
      n++;
      const d = Math.abs(cat('a').x - cat('b').x);
      if (cat('a').surface.type === 'floor' && cat('b').surface.type === 'floor' && d < 220) near++;
      for (const [i, id] of ['a', 'b'].entries()) { if (Math.abs(cat(id).x - lastX[i]) > 40) jumpy++; lastX[i] = cat(id).x; }
    });
    assert.ok(near / n > 0.5, `seed ${seed}: together ${Math.round(100 * near / n)} % of the time`);
    assert.equal(jumpy, 0, `seed ${seed}: no teleports or ping-pong jumps`);
    // never a follow loop: a cat starts a handful of walks in a minute, not one every few seconds
    const walks = { a: new Set(), b: new Set() };
    run(60, () => { for (const id of ['a', 'b']) if (cat(id).state === 'walk') walks[id].add(cat(id).data); });
    assert.ok(walks.a.size <= 6 && walks.b.size <= 6, `seed ${seed}: walks ${walks.a.size} and ${walks.b.size} in a minute`);
  }
});

// The pointer: a first sample only places it (nothing "moved" yet), so each reading is two samples a pixel apart.
const point = (brain, x, y) => { brain.setCursor(x + 1, y); brain.setCursor(x, y); };

test('brain: a shy cat cornered with the cursor beside her does not re-decide every 8 s', () => {
  const { brain, run, cat, now } = rig({ moods: { s: 'shy' }, settings: { activity: 'calm' } });
  const c = cat('s');
  run(1);
  const floor = brain.world.floors[0];
  c.x = floor.x0 + 200; c.state = 'stand'; c.t0 = now(); c.dur = Infinity; c.data = {};
  point(brain, c.x + 100, c.y - 30);   // she backs away to the wall (the corner) and stops there
  run(6);
  assert.ok(c.x < floor.x0 + 120, `cornered at ${c.x}`);
  c.state = 'loaf'; c.t0 = now(); c.dur = Infinity; c.data = {};
  const t0 = c.t0, x0 = c.x;
  for (let i = 0; i < 60; i++) {      // a minute of the mouse working right beside her, in her corner
    point(brain, c.x + 90 + (i % 4) * 3, c.y - 30);
    run(1);
    assert.equal(c.state, 'loaf', `second ${i}`);
    assert.equal(c.t0, t0, `second ${i}: not re-decided`);
    assert.equal(c.x, x0);
  }
});

test('brain: shy flee and notice radius agree', () => {
  const at = dx => {
    const { brain, run, cat } = rig({ moods: { s: 'shy' }, settings: { activity: 'calm' } });
    const c = cat('s');
    run(1);
    const floor = brain.world.floors[0];
    c.x = (floor.x0 + floor.x1) / 2; c.state = 'stand'; c.t0 = 100; c.dur = Infinity; c.data = {};
    const x0 = c.x;
    point(brain, c.x + dx, c.y - 30);
    run(1.5);
    return { moved: c.x - x0, state: c.state };
  };
  const radius = 220 * modsFor('shy').cursor;   // one number for noticing and for fleeing
  assert.ok(radius > 220);
  for (const dx of [100, 200, 230, radius - 8]) { const o = at(dx); assert.ok(o.moved < -20, `dx ${dx}: backed away (${o.moved})`); }
  for (const dx of [radius + 8, 400]) { const o = at(dx); assert.equal(o.moved, 0, `dx ${dx}: not noticed`); assert.equal(o.state, 'stand'); }
  assert.ok(at(-150).moved > 20, 'cursor on her left: she backs off to the right');
});

test('brain: a zoomies cat sometimes runs, a balanced cat never does', () => {
  const runs = name => {
    const { brain, run, cat } = rig({ moods: { z: name }, settings: { activity: 'playful' }, seed: 9 });
    const seen = new Set();
    run(240, () => { const c = cat('z'); if (c.state === 'walk') seen.add(c.data); });
    return { walks: seen.size, runsN: [...seen].filter(d => d.run).length };
  };
  const z = runs('zoomies'), b = runs('balanced');
  assert.ok(z.walks > 10 && z.runsN > z.walks * 0.3 && z.runsN < z.walks, JSON.stringify(z));
  assert.equal(b.runsN, 0);
});

test('brain: a shy cat keeps a wider gap from the other cat than a balanced one, a clingy cat a closer one', async () => {
  const gapFor = name => {
    let api;
    const { brain, cat, run } = rig({ moods: { a: name, b: 'balanced' }, settings: { activity: 'calm' }, partFactories: [create, a => { api = a; return null; }] });
    run(1);
    const floor = brain.world.floors[0], b = cat('b');
    b.x = (floor.x0 + floor.x1) / 2;
    return Math.abs(api.spaced(cat('a'), b.x + 1) - b.x) / api.halfWidth(b);   // where a walk right onto her ends, in half-widths
  };
  const balanced = gapFor('balanced'), shy = gapFor('shy'), clingy = gapFor('clingy');
  assert.ok(Math.abs(balanced - 1.2) < 0.2, `balanced ${balanced}`);
  assert.ok(shy > balanced * 2, `shy ${shy}`);
  assert.ok(clingy < balanced, `clingy ${clingy}`);
});

test('brain: a clingy cat closes a wide gap to the other cat, a balanced one mostly does not', () => {
  const endGap = (name, seed) => {
    const { brain, run, cat } = rig({ moods: { a: name, b: 'balanced' }, seed, settings: { activity: 'calm' } });
    run(1);
    const floor = brain.world.floors[0], a = cat('a'), b = cat('b');
    Object.assign(a, { x: floor.x0 + 120, state: 'stand', t0: 101, dur: 0.5, data: {} });
    Object.assign(b, { x: floor.x1 - 120, state: 'sleep', t0: 101, dur: Infinity, data: {} });
    run(60);
    return Math.abs(a.x - b.x);
  };
  const mean = name => { let t = 0; for (let seed = 1; seed <= 10; seed++) t += endGap(name, seed); return t / 10; };
  const clingy = mean('clingy'), balanced = mean('balanced');
  assert.ok(clingy < balanced * 0.5, `clingy ${Math.round(clingy)} px vs balanced ${Math.round(balanced)} px after a minute`);
});

test('personality: zoomies never speeds up an engaged cat', () => {
  const brainRun = engaged => {
    const { run, cat } = rig({ moods: { z: 'zoomies' }, settings: { activity: 'playful' }, seed: 9,
      partFactories: [create, () => ({ kind: 'birdwatch', valid: () => true })] });
    const seen = new Set();
    // engaged from the very first frame (set before any tick): a walk's burst is rolled when the walk is chosen, so an engagement
    // set from the frame callback would come after the first roll and the test would depend on that order
    if (engaged) cat('z').eng = { kind: 'birdwatch', t0: 0, partner: null, max: 1e9 };
    run(240, () => {
      const c = cat('z');
      if (engaged) assert.equal(c.eng?.kind, 'birdwatch', 'she stays engaged for the whole run');
      if (c.state === 'walk') seen.add(c.data);
    });
    return { walks: seen.size, runs: [...seen].filter(d => d.run || d.burst).length };
  };
  const free = brainRun(false), held = brainRun(true);
  assert.ok(free.runs > 0, 'a free zoomies cat does run');
  assert.ok(held.walks > 3 && held.runs === 0, `engaged: ${JSON.stringify(held)}`);
});

test('personality: reduce motion stops the zoomies bursts', () => {
  const runs = reduce => {
    const { brain, run, cat } = rig({ moods: { z: 'zoomies' }, settings: { activity: 'playful' }, seed: 9 });
    if (reduce) brain.setReduceMotion(true);
    const seen = new Set();
    run(240, () => { const c = cat('z'); if (c.state === 'walk') seen.add(c.data); });
    return { walks: seen.size, runs: [...seen].filter(d => d.run || d.burst).length };
  };
  assert.ok(runs(false).runs > 0, 'a free zoomies cat does run');
  const calm = runs(true);
  assert.ok(calm.walks > 3 && calm.runs === 0, `reduced: ${JSON.stringify(calm)}`);
});

test('personality: the cuddle multiplier reaches the brain\'s own cuddle roll (L65: the path the brain really uses)', () => {
  const starts = mult => {
    let n = 0;
    for (let seed = 1; seed <= 12; seed++) {
      let clock = 100;
      const brain = createBrain({ now: () => clock, random: seeded(seed), cats: starters, partFactories: [], modSources: [() => ({ cuddle: mult })] });
      brain.setSettings({ activity: 'playful' }); brain.setWorld({ windows: [], displays: [A] });
      let was = false;
      for (let s = 0; s < 120; s += 0.05) { clock += 0.05; brain.tick(); const on = [...brain.cats.values()].some(c => c.state === 'cuddle'); if (on && !was) n++; was = on; }
    }
    return n;
  };
  assert.equal(starts(0), 0, 'a multiplier of 0 never cuddles');
  assert.ok(starts(3) > starts(1), 'a higher multiplier cuddles more');
});
