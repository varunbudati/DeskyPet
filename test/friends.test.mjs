import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createFriends } from '../src/renderer/logic/parts/friends.mjs';
import * as F from '../src/renderer/logic/friendship.mjs';
const { fondLine } = F;
import { createBondSaver } from '../src/main/bonds.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { normalizeSettings, catScale } from '../src/renderer/logic/settings.mjs';
import { BEHAVIOUR_SWITCHES } from '../src/renderer/app/behaviours.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const third = { ...starters[0], id: 'pumpkin', name: 'Pumpkin' };
const fourth = { ...starters[0], id: 'tabby', name: 'Tabby' };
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

// Molly and Ciggy only by default (Pumpkin and Tabby hidden); `show` brings the others out.
function rig({ displays = [A], windows = [], settings = {}, seed = 7, show = [], factory = createFriends, modSources, bonds } = {}) {
  let clock = 1000;
  const defs = [...starters, third, fourth];
  const cats = {};
  for (const d of defs) if (!['molly', 'ciggy', ...show].includes(d.id)) cats[d.id] = { shown: false };
  const brain = createBrain({ now: () => clock, random: seeded(seed), partRandom: seeded(seed + 500), cats: defs, partFactories: [factory], ...(modSources ? { modSources } : { modSources: [] }) });
  brain.setSettings({ activity: 'playful', cats, ...(bonds ? { bonds } : {}), ...settings });
  brain.setWorld({ windows, displays });
  const run = (seconds, each) => { for (let s = 0; s < seconds - 1e-9; s += 0.05) { clock += 0.05; const f = brain.tick(); if (each) each(f); } };
  const cat = id => brain.cats.get(id);
  const part = () => brain.part('play');
  const finite = c => Number.isFinite(c.dur);
  return { brain, run, cat, part, finite, now: () => clock, advance: s => { clock += s; } };
}

// Two cats standing close together on a floor, ready to play.
function ready(over) {
  const r = rig(over);
  r.run(0.2);
  for (const c of r.brain.cats.values()) { r.brain.cats.get(c.id).state = 'stand'; c.dur = 99; c.t0 = r.now(); }
  const m = r.cat('molly'), c = r.cat('ciggy');
  m.x = 700; c.x = 900; m.y = c.y;
  return { ...r, m, c };
}

/* ---------- bond math ---------- */

test('friends: bond grows on cuddle and play, fades 2/day, bounded 0..100', () => {
  // pure
  let e = F.grow(undefined, 3, 0);
  assert.ok(e.v > 2.9 && e.v <= 3);
  for (let i = 0; i < 200; i++) e = F.grow(e, 4, 0);
  assert.ok(e.v <= 100 && e.v > 95, 'bounded by 100');
  assert.ok(F.bondValue({ v: 50, at: 0 }, 86400) > 47.99 && F.bondValue({ v: 50, at: 0 }, 86400) < 48.01, '2 points a day');
  assert.equal(F.bondValue({ v: 1, at: 0 }, 86400 * 3), 0, 'never below 0');
  assert.equal(F.bondValue({ v: 500, at: 0 }, 0), 100);
  assert.equal(F.bondValue({ v: NaN, at: 0 }, 0), 0);
  assert.equal(F.bondValue({ v: 50, at: 100 }, 0), 50, 'a clock that went back does not grow it');
  assert.equal(F.hearts(0.5), 0); assert.equal(F.hearts(1), 1); assert.equal(F.hearts(100), 5); assert.equal(F.hearts(NaN), 0);
  // in the brain: a cuddle counts, then fades with time
  const r = rig();
  r.run(0.2);
  const m = r.cat('molly'), c = r.cat('ciggy');
  c.x = m.x + 40; c.y = m.y; c.surface = { ...m.surface };
  for (const x of [m, c]) { x.state = 'sit'; x.dur = 99; x.t0 = r.now(); }
  assert.equal(r.part().friendship('molly', 'ciggy'), 0);
  r.part().napTogether('ciggy', 'molly');
  r.run(15);
  assert.ok(r.part().friendship('molly', 'ciggy') >= 2.9, 'a nap beside counts');
  const v0 = r.part().friendship('molly', 'ciggy');
  r.advance(86400);
  r.run(0.1);
  assert.ok(Math.abs(v0 - r.part().friendship('molly', 'ciggy') - 2) < 0.1, 'about 2 a day');
  // a play-fight counts too
  const p = ready();
  p.part().playTogether('molly', 'ciggy');
  p.run(25);
  assert.ok(p.part().friendship('molly', 'ciggy') >= 3.9, 'a finished play-fight counts');
});

test('friends: normalizeBonds prunes zeros, unknown ids, cap, corrupt', () => {
  assert.deepEqual(F.normalizeBonds({ 'ciggy+molly': 40.123456, 'a+b': 0, 'molly+zed': 20, 'ciggy+ciggy': 5, 'molly+ciggy': 9 }, ['molly', 'ciggy']), { 'ciggy+molly': 40.12 });
  assert.deepEqual(F.normalizeBonds({ 'ciggy+molly': 40, 'molly+zed': 20 }), { 'ciggy+molly': 40, 'molly+zed': 20 }, 'no cat list yet: nothing is pruned');
  for (const bad of [null, undefined, 'x', 7, [], [1, 2], { 'ciggy+molly': 'high' }, { 'ciggy+molly': NaN }, { 'ciggy+molly': Infinity }, { 'ciggy+molly': null }, { '': 3 }, { 'x': 3 }])
    assert.deepEqual(F.normalizeBonds(bad, ['molly', 'ciggy']), {}, JSON.stringify(bad));
  assert.deepEqual(F.normalizeBonds({ 'ciggy+molly': 900 }), { 'ciggy+molly': 100 }, 'clamped');
  const many = {};
  for (let i = 0; i < 100; i++) many[`a${String(i).padStart(2, '0')}+b`] = 1 + i / 10;
  const out = F.normalizeBonds(many);
  assert.equal(Object.keys(out).length, 64, 'capped');
  assert.ok(out['a99+b'] && !out['a00+b'], 'the strongest are kept');
  // a pair that has faded to nothing is not written
  assert.deepEqual(F.toSaved(new Map([['a+b', { v: 1, at: 0 }], ['c+d', { v: 30, at: 0 }]]), 86400 * 2), { 'c+d': 26 });
  // the live part drops a decayed-to-0 pair from what it reports
  const r = rig({ bonds: { 'ciggy+molly': 1 } });
  assert.deepEqual(r.part().bonds(), { 'ciggy+molly': 1 });
  r.advance(86400);
  assert.deepEqual(r.part().bonds(), {}, 'faded to 0');
});

/* ---------- play-fights ---------- */

test('friends: play moves a pair through stalk, tumble, chase, settle and both decide', () => {
  const r = ready();
  assert.equal(r.part().playTogether('molly', 'ciggy'), true);
  assert.equal(r.m.eng.kind, 'play'); assert.equal(r.m.eng.partner, 'ciggy'); assert.equal(r.c.eng.partner, 'molly');
  const phases = [], states = new Set();
  let ended = null;
  r.run(30, () => {
    const e = r.part().episode('molly');
    if (e && phases.at(-1) !== e.phase) phases.push(e.phase);
    if (e) for (const x of [r.m, r.c]) { states.add(x.state); assert.ok(r.finite(x), 'a playing cat never has an Infinity state'); }
    if (!e && ended === null) ended = r.now();
    assert.deepEqual(invariants(r.brain.cats.values()), []);
  });
  assert.deepEqual(phases, ['stalk', 'pounce', 'wrestle', 'chase']);
  for (const s of ['walk', 'bat', 'bellyroll']) assert.ok(states.has(s), s);
  assert.notEqual(r.m.eng?.kind, 'play'); assert.notEqual(r.c.eng?.kind, 'play');
  assert.ok(ended !== null && ended - 1000 < 25, 'over within the ceiling');
  assert.ok(r.part().friendship('molly', 'ciggy') > 3, 'the bond grew');
  // after settling (sit or loaf, a few seconds) both go back to ordinary decisions
  const t0 = [r.m.t0, r.c.t0];
  r.run(10);
  assert.ok(r.m.t0 !== t0[0] && r.c.t0 !== t0[1], 'both decided something new');
  assert.ok(r.finite(r.m) && r.finite(r.c));
});

test('friends: toy tossed mid-wrestle releases the partner within 5 s', () => {
  // Scenario A of the review: both on a window top, the toy is tossed while the stalk is on.
  const w = { id: 55, left: 100, top: 600, right: 1500, bottom: 900 };
  const r = rig({ windows: [w] });
  r.run(0.2);
  const m = r.cat('molly'), c = r.cat('ciggy');
  for (const x of [m, c]) { x.surface = { type: 'ledge', id: 55, offset: 0 }; x.y = 600; x.state = 'stand'; x.dur = 99; x.t0 = r.now(); }
  m.surface.offset = 400; m.x = 500; c.surface.offset = 800; c.x = 900;
  assert.equal(r.part().playTogether('molly', 'ciggy'), true);
  r.run(0.5);
  assert.equal(r.part().episode('molly').phase, 'stalk');
  r.brain.setCursor(500, 300);
  r.brain.tossToy();
  let released = null;
  r.run(5, () => { if (released === null && m.eng === null && c.eng === null) released = r.now(); });
  assert.ok(released !== null, 'both released');
  assert.ok(r.finite(c), 'the partner is not left in an Infinity state');
  r.run(5);
  assert.ok(r.finite(m) && r.finite(c));
  assert.equal(r.part().episode('molly'), null);
});

test('friends: steering a playing cat releases her partner', () => {
  const r = ready();
  r.part().playTogether('molly', 'ciggy');
  r.run(1);
  r.brain.steer('molly');
  assert.equal(r.m.eng, null); assert.equal(r.c.eng, null);
  assert.ok(r.finite(r.c) && r.c.dur <= 4 && ['sit', 'loaf'].includes(r.c.state), `${r.c.state} ${r.c.dur}`);
  assert.equal(r.part().episode('ciggy'), null);
  r.run(6);
  assert.notEqual(r.c.state, 'sit', 'she decided something else');
});

test('friends: steered cat is never picked as partner or sleeper-side', () => {
  const r = ready({ bonds: { 'ciggy+molly': 100 } });
  r.brain.steer('molly');
  r.c.x = r.m.x + 120;
  assert.equal(r.part().playTogether('ciggy', 'molly'), false);
  assert.equal(r.part().playTogether('molly', 'ciggy'), false);
  assert.equal(r.part().napTogether('molly', 'ciggy'), false);
  assert.equal(r.part().napTogether('ciggy', 'molly'), false);
  let bad = 0;
  for (let i = 0; i < 10; i++) {   // steering ends after 60 s of no input: renew it
    r.brain.steer('molly');
    r.run(40, () => { if (r.m.eng || (r.c.eng && r.c.eng.partner === 'molly') || r.part().episode('molly')) bad++; });
  }
  assert.equal(bad, 0, 'a steered cat is in nothing, 400 s with the closest friendship');
});

test('friends: window drag on a ledge during play does not freeze the partner', () => {
  const w = { id: 55, left: 100, top: 600, right: 1500, bottom: 900 };
  const r = rig({ windows: [w] });
  r.run(0.2);
  const m = r.cat('molly'), c = r.cat('ciggy');
  for (const x of [m, c]) { x.surface = { type: 'ledge', id: 55, offset: 0 }; x.y = 600; x.state = 'stand'; x.dur = 99; x.t0 = r.now(); }
  m.surface.offset = 500; m.x = 600; c.surface.offset = 700; c.x = 800;
  assert.equal(r.part().playTogether('molly', 'ciggy'), true);
  // drag the window 300 px right over two seconds: the pair rides along
  for (let i = 1; i <= 40; i++) { r.brain.setWorld({ displays: [A], windows: [{ ...w, left: 100 + i * 7.5, right: 1500 + i * 7.5 }] }); r.run(0.05); }
  assert.ok(r.part().episode('molly'), 'still playing on the moved window');
  assert.ok(m.x > 800 && c.x > 800, `carried along: ${m.x} ${c.x}`);
  assert.equal(c.y, 600);
  // and then the window is dragged out from under them: they fall, and both are released
  r.brain.setWorld({ displays: [A], windows: [] });
  r.run(8);
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.ok(r.finite(m) && r.finite(c));
  assert.equal(r.part().episode('molly'), null);
  r.run(10);
  assert.ok(r.finite(m) && r.finite(c));
});

test('friends: partner removed mid-play', () => {
  const r = ready();
  r.part().playTogether('molly', 'ciggy');
  r.run(2);
  r.brain.setSettings({ cats: { ciggy: { shown: false }, pumpkin: { shown: false }, tabby: { shown: false } } });
  assert.equal(r.cat('ciggy'), undefined);
  assert.equal(r.m.eng, null);
  assert.ok(r.finite(r.m) && ['sit', 'loaf'].includes(r.m.state));
  assert.equal(r.part().episode('molly'), null);
  assert.ok(r.part().friendship('molly', 'ciggy') >= 0, 'the bond is kept');
  r.run(6);
  assert.ok(r.finite(r.m));
});

test('friends: either display blocked ends play', () => {
  for (const covered of [1, 2]) {
    const r = ready({ displays: [A, B] });
    r.part().playTogether('molly', 'ciggy');
    r.run(1);
    assert.ok(r.part().episode('molly'));
    const onFirst = r.m.surface.id === 1;
    r.brain.setWorld({ windows: [], displays: [A, B].map(d => ({ ...d, covered: d.id === covered })) });
    r.run(0.1);
    if (covered === (onFirst ? 1 : 2)) {
      assert.equal(r.m.eng, null, `her screen ${covered} is covered`); assert.equal(r.c.eng, null);
      assert.equal(r.part().episode('molly'), null);
    } else assert.ok(r.part().episode('molly'), 'the other screen being covered does not matter');
  }
});

test('friends: Infinity state ceiling 25 s', () => {
  // a part whose play never advances (its update does nothing): only the generic ceiling can free the pair
  const stuck = api => { const p = createFriends(api); return { ...p, update: () => true, tick: p.tick, decide: () => false }; };
  const r = ready({ factory: stuck });
  const p = r.brain.part('play');
  assert.equal(p.playTogether('molly', 'ciggy'), true);
  for (const x of [r.m, r.c]) { x.state = 'bellyroll'; x.dur = Infinity; }
  let freedAt = null;
  r.run(30, () => { if (freedAt === null && !r.m.eng && !r.c.eng) freedAt = r.now() - 1000; });
  assert.ok(freedAt !== null && freedAt > 24.9 && freedAt < 26, `freed at ${freedAt}`);
  assert.ok(r.finite(r.m) && r.finite(r.c), 'both finite after the ceiling');
});

test('friends: three cats never chase in a ring', () => {
  let plays = 0, maxPlaying = 0, seenPair = new Set();
  for (const seed of [1, 2, 3]) {
    const r = rig({ seed, show: ['pumpkin'], bonds: { 'ciggy+molly': 100, 'molly+pumpkin': 100, 'ciggy+pumpkin': 100 } });
    let was = 0;
    r.run(900, () => {
      const playing = [...r.brain.cats.values()].filter(c => c.eng?.kind === 'play');
      maxPlaying = Math.max(maxPlaying, playing.length);
      assert.ok(playing.length === 0 || playing.length === 2, `exactly one pair at a time, not ${playing.length}`);
      if (playing.length === 2) { assert.equal(playing[0].eng.partner, playing[1].id); assert.equal(playing[1].eng.partner, playing[0].id); if (!was) { plays++; seenPair.add(playing.map(c => c.id).sort().join()); } }
      was = playing.length;
      assert.deepEqual(invariants(r.brain.cats.values()), []);
    });
  }
  assert.ok(plays >= 6, `they do play: ${plays}`);
  assert.equal(maxPlaying, 2);
  assert.ok(seenPair.size >= 2, 'different pairs: ' + [...seenPair]);
  // nobody is made to chase a cat who is already playing: a third cat cannot be picked
  const r = ready({ show: ['pumpkin'] });
  r.part().playTogether('molly', 'ciggy');
  const p = r.cat('pumpkin'); p.x = 800; p.y = r.m.y; p.surface = { ...r.m.surface }; p.state = 'stand'; p.dur = 9; p.eng = null;
  assert.equal(r.part().playTogether('pumpkin', 'ciggy'), false);
  assert.equal(r.part().playTogether('molly', 'pumpkin'), false);
});

test('friends: two sleepers\' ticks stay at the rest rate while a third plays', () => {
  const r = rig({ show: ['pumpkin', 'tabby'], bonds: { 'ciggy+molly': 100 } });
  r.run(0.2);
  const [m, c, p, t] = ['molly', 'ciggy', 'pumpkin', 'tabby'].map(id => r.cat(id));
  for (const [x, px] of [[m, 300], [c, 460], [p, 1000], [t, 1160]]) { x.x = px; x.y = m.y; x.surface = { ...m.surface }; x.state = x === m || x === c ? 'sleep' : 'stand'; x.dur = x === m || x === c ? Infinity : 99; x.t0 = r.now(); }
  // two sleepers and a lone awake cat: nothing to play with, so the rate stays at rest
  r.cat('tabby').state = 'sleep'; r.cat('tabby').dur = Infinity;
  const rates = new Set();
  r.run(5, f => rates.add(f.rate));
  assert.deepEqual([...rates], [250], 'at rest');
  assert.equal(r.part().playTogether('pumpkin', 'molly'), false, 'a sleeper is not a playmate');
  assert.ok(!m.eng && !c.eng);
  // wake tabby: she and pumpkin play; the two sleepers stay asleep, untouched, and the tick rate drops back after the play
  t.state = 'stand'; t.dur = 99; t.x = 1150;
  assert.equal(r.part().playTogether('pumpkin', 'tabby'), true);
  let moving = 0;
  r.run(30, f => { if (f.rate === 50) moving++; assert.equal(m.state, 'sleep'); assert.equal(c.state, 'sleep'); assert.ok(!m.eng); });
  assert.ok(moving > 20, 'the play ran at the moving rate');
  // once the play is over nothing of it keeps the moving rate: with everybody resting the next frames are at the rest rate
  assert.equal(r.part().playing, false);
  for (const x of r.brain.cats.values()) { x.state = 'sit'; x.dur = 99; x.t0 = r.now(); }
  const after = new Set();
  r.run(2, f => after.add(f.rate));
  assert.deepEqual([...after], [250], 'the moving rate is released at once');
});

test('friends: off switch ends play and naps beside', () => {
  const r = ready();
  r.part().playTogether('molly', 'ciggy');
  r.run(1);
  r.brain.setSettings({ friendship: false });
  assert.equal(r.m.eng, null); assert.equal(r.c.eng, null);
  assert.ok(r.finite(r.m) && r.finite(r.c));
  assert.equal(r.part().playTogether('molly', 'ciggy'), false, 'refused while off');
  assert.equal(r.part().napTogether('ciggy', 'molly'), false);
  // a nap beside: off ends it too (and nothing grows)
  const n = ready();
  assert.equal(n.part().napTogether('ciggy', 'molly'), true);
  for (let i = 0; i < 600 && n.m.eng?.kind !== 'nap-beside'; i++) n.run(0.05);   // walks over (about 10 s), then settles
  assert.equal(n.m.eng?.kind, 'nap-beside');
  assert.equal(n.c.eng?.kind, 'nap-beside');
  const v = n.part().friendship('molly', 'ciggy');
  n.brain.setSettings({ friendship: false });
  assert.equal(n.m.eng, null); assert.equal(n.c.eng, null);
  assert.ok(n.finite(n.m) && n.finite(n.c));
  n.run(300, () => { for (const x of [n.m, n.c]) assert.ok(!['nap-beside', 'play'].includes(x.eng?.kind), 'only the core cuddle may happen'); });
  assert.ok(n.part().friendship('molly', 'ciggy') <= v, 'nothing grew while off (it only fades)');
});

/* ---------- napping beside ---------- */

test('friends: napping beside a sleeper lasts longer than a cuddle and counts', () => {
  const r = ready();
  assert.equal(r.part().napTogether('ciggy', 'molly'), true);
  assert.equal(r.c.state, 'sleep');
  let kind = null, since = null, until = null;
  r.run(40, () => {
    if (r.m.eng?.kind === 'nap-beside' && kind === null) { kind = 'nap-beside'; since = r.now(); assert.equal(r.m.state, 'cuddle'); assert.equal(r.c.eng.partner, 'molly'); }
    if (kind && !r.m.eng && until === null) until = r.now();
  });
  assert.equal(kind, 'nap-beside');
  assert.ok(until - since >= 13 && until - since <= 28, `nap length ${until - since}`);
  assert.ok(until - since < 30, 'inside the ceiling');
  assert.ok(r.part().friendship('molly', 'ciggy') > 2.9);
  assert.ok(r.finite(r.m) && r.finite(r.c));
});

test('friends: a third cat does not take the sleeper\'s side', () => {
  const r = rig({ show: ['pumpkin'] });
  r.run(0.2);
  const [m, c, p] = ['molly', 'ciggy', 'pumpkin'].map(id => r.cat(id));
  for (const x of [m, c, p]) { x.y = m.y; x.surface = { ...m.surface }; x.state = 'stand'; x.dur = 99; x.t0 = r.now(); }
  c.x = 800; m.x = 650;
  p.x = 800 - 1.6 * 18 * catScale(r.brain.settings.size, 1);   // pumpkin already stands where molly would settle
  r.part().napTogether('ciggy', 'molly');
  assert.equal(m.state, 'walk');
  const tx = m.data.target;
  assert.ok(Math.abs(tx - p.x) > 20, `she does not walk onto pumpkin: target ${tx} vs ${p.x}`);
});

/* ---------- personality, bonds saving ---------- */

test('friends: the personality play multiplier scales how often a pair play', () => {
  // The seam: api.modsOf(c).play (T2's personalities fill it; absent = 1). The stub gives it through a wrapped api, since
  // combineMods only carries keys it knows.
  const count = play => {
    let n = 0;
    const factory = api => createFriends(play == null ? api : { ...api, modsOf: c => ({ ...api.modsOf(c), play }) });
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = rig({ seed, factory, bonds: { 'ciggy+molly': 100 } });
      let was = false;
      r.run(1200, () => { const now = !!r.part().playing; if (now && !was) n++; was = now; });
    }
    return n;
  };
  const base = count(null), shy = count(0.3), zoomies = count(2), off = count(0), lazy = count(0.5), clingy = count(1.5);
  assert.ok(base >= 12, `base ${base}`);
  assert.ok(shy < lazy && lazy < base, `shy ${shy} < lazy ${lazy} < base ${base}`);
  assert.ok(clingy >= base && zoomies > base, `base ${base}, clingy ${clingy}, zoomies ${zoomies}`);
  assert.equal(off, 0, 'a multiplier of 0 never plays');
});

test('bonds saver: debounces, one write per window, writes latest settings, flushes on quit', async () => {
  const timers = [];
  let t = 0;
  const writes = [];
  const settings = { bonds: { 'a+b': 5, 'x+y': 7 } };
  const saver = createBondSaver({
    save: async b => { writes.push(b); settings.bonds = b; }, read: () => settings.bonds, delayMs: 20000, clock: () => t,
    setTimer: (fn, ms) => { const h = { fn, ms, at: t + ms, live: true }; timers.push(h); return h; }, clearTimer: h => { h.live = false; },
  });
  const fire = () => { const h = timers.filter(x => x.live).sort((a, b) => a.at - b.at)[0]; if (h) { h.live = false; t = h.at; h.fn(); } };
  saver.set({ 'a+b': 10 }); t = 5000; saver.set({ 'a+b': 11 }); t = 9000; saver.set({ 'a+b': 12, 'c+d': 3 });
  assert.equal(writes.length, 0, 'nothing written while changes keep coming');
  assert.equal(timers.filter(x => x.live).length, 1, 'one pending timer');
  settings.bonds = { 'a+b': 5, 'x+y': 9 };   // somebody else changed the settings in between
  fire();
  await saver.flush();
  assert.equal(writes.length, 1, 'one write for the window');
  assert.deepEqual(writes[0], { 'a+b': 12, 'c+d': 3, 'x+y': 9 }, 'merged over the settings as they are at write time');
  assert.equal(saver.pending, false);
  fire(); await saver.flush();
  assert.equal(writes.length, 1, 'no second write without a change');
  // a steady trickle cannot postpone the write for ever
  const t0 = t, before = writes.length, stamps = [];
  for (let i = 0; i < 20; i++) {
    t = t0 + i * 10000;
    for (let h; (h = timers.find(x => x.live && x.at <= t)); ) { h.live = false; stamps.push(h.at - t0); h.fn(); await saver.flush(); }
    saver.set({ 'a+b': 20 + i });
  }
  assert.ok(writes.length - before >= 2 && writes.length - before <= 4, `a write at least every 60 s: ${stamps}`);
  assert.ok(stamps.every((x, k) => x - (stamps[k - 1] ?? -10000) <= 70000), `gaps ${stamps}`);
  // quit: flush writes at once, once
  await saver.flush();
  assert.equal(writes.length, before + (writes.length - before));
  const n = writes.length;
  assert.equal(writes.at(-1)['a+b'], 39);
  assert.equal(saver.pending, false);
  await saver.flush();
  assert.equal(writes.length, n, 'a second flush writes nothing');
  // a failing save is reported, not thrown, and the next change tries again
  const errs = [];
  const bad = createBondSaver({ save: async () => { throw new Error('disk'); }, onError: e => errs.push(e.message), setTimer: () => ({}), clearTimer() {} });
  bad.set({ 'a+b': 1 });
  await bad.flush();
  assert.deepEqual(errs, ['disk']);
});

test('friends: bond changes reach the app (onBonds) and saved bonds come back through settings', () => {
  const r = ready();
  const got = [];
  r.part().onBonds(b => got.push(b));
  r.part().napTogether('ciggy', 'molly');
  r.run(15);
  assert.ok(got.length >= 1);
  assert.deepEqual(Object.keys(got.at(-1)), ['ciggy+molly']);
  assert.ok(got.at(-1)['ciggy+molly'] > 2.9);
  // the file caught up: same value comes back, nothing changes and nothing is re-reported
  const n = got.length;
  r.brain.setSettings({ bonds: got.at(-1) });
  assert.equal(got.length, n);
  // a restore long after my last change replaces it; a stale file within the saver's delay does not
  r.brain.setSettings({ bonds: { 'ciggy+molly': 1 } });
  assert.ok(r.part().friendship('molly', 'ciggy') > 2.9, 'my fresh value stays while the file lags');
  r.advance(200);
  r.brain.setSettings({ bonds: { 'ciggy+molly': 60 } });
  assert.ok(Math.abs(r.part().friendship('molly', 'ciggy') - 60) < 0.1, 'a restore later is taken');
  r.brain.setSettings({ bonds: {} });
  assert.equal(r.part().friendship('molly', 'ciggy'), 0, 'a pruned pair goes');
  const fin = []; r.part().onBonds(b => fin.push(b)); r.brain.finish();
  assert.equal(fin.length, 1, 'finish reports once more before quit');
});

/* ---------- the hearts line and the switch ---------- */

test('friends: the hearts line shows only once bonded and only on the cat page', () => {
  const cats = [{ id: 'molly', name: 'Molly' }, { id: 'ciggy', name: 'Ciggy' }, { id: 'pumpkin', name: 'Pumpkin' }];
  assert.equal(fondLine({ bonds: {} }, cats, cats[0]), '');
  assert.equal(fondLine({ bonds: { 'ciggy+molly': 0.5 } }, cats, cats[0]), '', 'acquainted only');
  assert.equal(fondLine({ bonds: { 'ciggy+molly': 45 } }, cats, cats[0]), '♥♥♥ Friends with Ciggy');
  assert.equal(fondLine({ bonds: { 'ciggy+molly': 45 } }, cats, cats[1]), '♥♥♥ Friends with Molly');
  assert.equal(fondLine({ bonds: { 'ciggy+molly': 45, 'molly+pumpkin': 90 } }, cats, cats[0]), '♥♥♥♥♥ Friends with Pumpkin   ♥♥♥ Friends with Ciggy');
  assert.equal(fondLine({ friendship: false, bonds: { 'ciggy+molly': 45 } }, cats, cats[0]), '', 'off: no line');
  const row = BEHAVIOUR_SWITCHES.find(x => x.key === 'friendship');
  assert.equal(row.ready, true);
  assert.ok(row.hint.length > 10);
  assert.equal(normalizeSettings({ friendship: false }).friendship, false);
});
