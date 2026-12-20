import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import * as E from '../src/renderer/logic/engage.mjs';

const { PRIORITY, CLASS, MAX, KINDS, canStart, eligible, start, interrupt, finish, sweep, breakAll, invariants } = E;

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const third = { ...starters[0], id: 'pumpkin', name: 'Pumpkin' };   // the starters are two: a third cat for the tests that need one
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

/* ---------- pure: hand-made cats and context ---------- */

const mk = (id, over = {}) => ({ id, x: 100, y: 500, state: 'sit', dur: 5, t0: 0, data: {}, surface: { type: 'floor', id: 1 }, eng: null, ...over });
function mkCtx(cats, over = {}) {
  const map = new Map(cats.map(c => [c.id, c]));
  const settled = [];
  return Object.assign({
    now: 100, calm: false, reduced: false, cursorPlay: true, steered: null, held: null, awayWanted: false, paused: false,
    blocked: () => false, displayOf: c => (c.surface.type === 'air' ? null : c.surface.id), cat: id => map.get(id), cats: map, settled,
    settle(c, mode) { settled.push([c.id, mode]); c.state = mode === 'stand' ? 'stand' : 'sit'; c.dur = mode === 'stand' ? 0 : 3; },
  }, over);
}

test('engage: PRIORITY and CLASS cover every kind; equal priority never interrupts', () => {
  assert.deepEqual([...KINDS].sort(), Object.keys(CLASS).sort());
  assert.deepEqual([...KINDS].sort(), Object.keys(MAX).sort());
  assert.deepEqual([...KINDS].sort(), Object.keys(E.INTERRUPTIBLE).sort());
  // the table of the plan, verbatim
  assert.deepEqual({ ...PRIORITY }, { idlesleep: 1, bed: 1, cuddle: 1, 'nap-beside': 1, snowwatch: 1, surprise: 1, play: 2, ambush: 2, startle: 2, birdwatch: 2, greet: 3, laser: 3, treat: 3, sleighride: 3, toy: 4 });
  assert.deepEqual({ ...CLASS }, { idlesleep: 'durable', bed: 'durable', cuddle: 'transient', 'nap-beside': 'transient', play: 'transient', ambush: 'transient', startle: 'transient', birdwatch: 'transient', greet: 'transient', laser: 'transient', treat: 'transient', sleighride: 'transient', toy: 'transient', snowwatch: 'transient', surprise: 'transient' });
  assert.deepEqual({ ...MAX }, { idlesleep: Infinity, bed: Infinity, cuddle: 30, 'nap-beside': 30, play: 25, ambush: 40, startle: 2, birdwatch: 45, greet: 12, laser: 150, treat: 40, sleighride: 60, toy: 3, snowwatch: 25, surprise: 60 });
  assert.deepEqual({ ...E.LEVEL }, { calm: 5, user: 6, away: 7 });
  for (const held of KINDS) for (const want of KINDS) {
    const c = mk('a', { eng: { kind: held, t0: 100, partner: null, max: MAX[held] } });
    const o = mk('b');
    const partner = E.TWO_CAT.has(want) ? o : null;
    const ctx = mkCtx([c, o]);
    const ok = canStart(c, want, ctx, partner);
    const expect = PRIORITY[want] > PRIORITY[held] && E.INTERRUPTIBLE[held] !== false;
    assert.equal(ok, expect, `${want} over ${held}`);
    if (PRIORITY[want] === PRIORITY[held]) assert.equal(ok, false, `equal level ${want}/${held} never interrupts`);
  }
  assert.equal(canStart(mk('a'), 'not-a-kind', mkCtx([])), false);
  assert.equal(canStart(mk('a'), 'constructor', mkCtx([])), false, 'prototype names are not kinds');
});

test('engage: two-cat kinds need both cats to pass, same surface, same display, neither steered', () => {
  const a = mk('a'), b = mk('b');
  const base = () => mkCtx([a, b]);
  assert.equal(canStart(a, 'play', base(), b), true);
  assert.equal(canStart(a, 'play', base()), false, 'no partner');
  assert.equal(canStart(a, 'play', base(), a), false, 'not herself');
  assert.equal(canStart(a, 'play', mkCtx([a, b], { steered: 'b' }), b), false, 'partner steered');
  assert.equal(canStart(a, 'play', mkCtx([a, b], { steered: 'a' }), b), false, 'she is steered');
  const far = mk('c', { surface: { type: 'ledge', id: 9 } });
  assert.equal(canStart(a, 'play', mkCtx([a, far]), far), false, 'another surface');
  const other = mk('d', { surface: { type: 'floor', id: 2 } });
  assert.equal(canStart(a, 'play', mkCtx([a, other]), other), false, 'another display');
  b.eng = { kind: 'bed', t0: 0, partner: null, max: Infinity };
  assert.equal(canStart(a, 'cuddle', base(), b), false, 'partner already engaged at the same level');
  assert.equal(canStart(a, 'play', base(), b), true, 'a higher level may take a bed sleeper');
  b.eng = null;
  assert.equal(canStart(a, 'greet', base()), true, 'one-cat kinds need no partner');
});

test('engage: eligible() refuses gone, exit, enter, held, steered, airborne, blocked-display, hidden cats', () => {
  const ctx = over => mkCtx([], over);
  assert.equal(eligible(mk('a'), ctx()), true);
  assert.equal(eligible(mk('a', { gone: true }), ctx()), false, 'gone');
  assert.equal(eligible(mk('a', { exit: { go: false } }), ctx()), false, 'exit');
  assert.equal(eligible(mk('a', { enter: {} }), ctx()), false, 'enter');
  assert.equal(eligible(mk('a', { state: 'held' }), ctx()), false, 'held (state)');
  assert.equal(eligible(mk('a'), ctx({ held: 'a' })), false, 'held (id)');
  assert.equal(eligible(mk('a'), ctx({ steered: 'a' })), false, 'steered');
  for (const state of ['jump', 'fall', 'climb']) assert.equal(eligible(mk('a', { state }), ctx()), false, state);
  assert.equal(eligible(mk('a', { surface: { type: 'air' } }), ctx()), false, 'airborne');
  assert.equal(eligible(mk('a'), ctx({ blocked: id => id === 1 })), false, 'blocked display');
  assert.equal(eligible(mk('a', { hidden: true }), ctx()), false, 'hidden');
  assert.equal(eligible(mk('a'), ctx({ isShown: () => false })), false, 'hidden in settings');
  assert.equal(eligible(mk('a'), ctx({ awayWanted: true })), false, 'away');
  assert.equal(eligible(mk('a'), ctx({ paused: true })), false, 'paused');
  assert.equal(eligible(mk('a'), ctx({ steered: 'b', held: 'c' })), true, 'others being steered or held do not matter');
});

test('engage: calm blocks every start and interrupts all but bed and idlesleep', () => {
  for (const kind of KINDS) assert.equal(canStart(mk('a'), kind, mkCtx([], { calm: true }), E.TWO_CAT.has(kind) ? mk('b') : null), false, kind);
  const cats = KINDS.map(kind => mk(kind, { eng: { kind, t0: 100, partner: null, max: MAX[kind] } }));
  const ctx = mkCtx(cats, { calm: true });
  const out = sweep(cats, ctx);
  const ended = out.map(r => r.id).sort();
  assert.deepEqual(ended, KINDS.filter(k => CLASS[k] === 'transient').sort());
  for (const r of out) assert.equal(r.reason, 'calm');
  assert.ok(cats.find(c => c.id === 'bed').eng && cats.find(c => c.id === 'idlesleep').eng, 'bed and idlesleep sleepers stay');
});

test('engage: reduce motion blocks play, ambush, greet, chase and the startle', () => {
  const ctx = mkCtx([], { reduced: true });
  for (const kind of ['play', 'ambush', 'greet', 'laser', 'startle']) assert.equal(canStart(mk('a'), kind, ctx, E.TWO_CAT.has(kind) ? mk('b') : null), false, kind);
  for (const kind of ['bed', 'idlesleep', 'birdwatch', 'cuddle', 'toy']) assert.equal(canStart(mk('a'), kind, ctx, E.TWO_CAT.has(kind) ? mk('b') : null), true, kind + ' still allowed');
});

test('engage: cursorPlay off blocks ambush and greet only', () => {
  const ctx = mkCtx([], { cursorPlay: false });
  for (const kind of KINDS) {
    const want = !['ambush', 'greet'].includes(kind);
    assert.equal(canStart(mk('a'), kind, ctx, E.TWO_CAT.has(kind) ? mk('b') : null), want, kind);
  }
});

test('engage: finish never leaves an Infinity state, and sets nothing for an airborne cat', () => {
  for (const kind of KINDS) {
    const c = mk('a', { state: 'sleep', dur: Infinity });
    const ctx = mkCtx([c]);
    start(c, kind, { now: 100 });
    finish(c, ctx);
    assert.equal(c.eng, null, kind);
    assert.ok(Number.isFinite(c.dur) || kind === 'toy', `${kind}: dur ${c.dur}`);
  }
  const air = mk('a', { state: 'fall', dur: 0, surface: { type: 'air' } });
  start(air, 'play', { now: 0 });
  const ctx = mkCtx([air]);
  finish(air, ctx);
  assert.deepEqual(ctx.settled, [], 'she lands and decides as usual');
  assert.equal(air.eng, null);
});

test('engage: the invariants helper flags asymmetric partners, Infinity states and NaN', () => {
  const a = mk('a'), b = mk('b');
  assert.deepEqual(invariants([a, b]), []);
  a.eng = { kind: 'play', t0: 0, partner: 'b', max: 25 };
  assert.match(invariants([a, b]).join(), /not symmetric/);
  b.eng = { kind: 'play', t0: 0, partner: 'a', max: 25 };
  assert.deepEqual(invariants([a, b]), []);
  a.dur = Infinity;
  assert.match(invariants([a, b]).join(), /Infinity/);
  assert.deepEqual(invariants([a, b], { calm: true }), [], 'calm may hold Infinity');
  a.eng = null; b.eng = null; a.dur = Infinity;
  assert.match(invariants([a, b]).join(), /Infinity/);
  a.eng = { kind: 'bed', t0: 0, partner: null, max: Infinity };
  assert.deepEqual(invariants([a, b]), [], 'bed may');
  a.x = NaN;
  assert.match(invariants([a, b]).join(), /finite/);
});

test('engage: partner missing/asymmetric/airborne ends both (pure)', () => {
  const fresh = () => {
    const a = mk('a', { state: 'sit', dur: Infinity }), b = mk('b', { state: 'sit', dur: Infinity });
    start(a, 'play', { partner: 'b', now: 100 }); start(b, 'play', { partner: 'a', now: 100 });
    return [a, b];
  };
  for (const [name, mutate, reason] of [
    ['missing', (a, b, ctx) => ctx.cats.delete('b'), 'partner'],
    ['asymmetric', (a, b) => { b.eng.partner = 'zed'; }, 'partner'],
    ['other kind', (a, b) => { b.eng.kind = 'ambush'; }, 'partner'],
    ['partner cleared', (a, b) => { b.eng = null; }, 'partner'],
    ['partner airborne', (a, b) => { b.state = 'fall'; b.surface = { type: 'air' }; }, 'partner'],
    ['partner held', (a, b) => { b.state = 'held'; b.surface = { type: 'air' }; }, 'partner'],
    ['partner steered', (a, b, ctx) => { ctx.steered = 'b'; }, 'partner'],
    ['partner gone', (a, b) => { b.gone = true; }, 'partner'],
    ['partner exiting', (a, b) => { b.exit = { go: true }; }, 'partner'],
    ['partner blocked', (a, b, ctx) => { ctx.blocked = id => id === 7; b.surface = { type: 'floor', id: 7 }; }, 'partner'],
  ]) {
    const [a, b] = fresh();
    const ctx = mkCtx([a, b]);
    mutate(a, b, ctx);
    const out = sweep([a, b], ctx);
    assert.ok(out.length >= 1 && out.some(r => r.reason === reason), `${name}: ${JSON.stringify(out)}`);
    assert.equal(a.eng, null, `${name}: she is released`);
    if (ctx.cats.get('b')) assert.equal(b.eng, null, `${name}: so is her partner`);
    if (!['partner airborne', 'partner held', 'partner steered'].includes(name) && !b.gone && !b.exit) assert.ok(Number.isFinite(a.dur), `${name}: finite`);
  }
});

test('engage: an airborne, held or steered partner frees the other cat finite, whatever she was doing, and her own state stays with whoever owns it (pure)', () => {
  // (1.9.0 ruling: the airborne/held/steered partner's own break is reported as 'partner', not 'world'/'held'/'steer'; only 'sit' was tried)
  const cases = [
    ['airborne', (b) => { b.state = 'fall'; b.surface = { type: 'air' }; }, null],
    ['airborne by state only', (b) => { b.state = 'jump'; }, null],
    ['held', (b) => { b.state = 'held'; b.surface = { type: 'air' }; }, null],
    ['held by the context', (b, ctx) => { ctx.held = 'b'; }, null],
    ['steered', (b, ctx) => { ctx.steered = 'b'; }, null],
  ];
  for (const leader of ['sit', 'stand', 'walk', 'bat', 'bellyroll', 'loaf']) {
    for (const [name, mutate] of cases) {
      const a = mk('a', { state: leader, dur: Infinity }), b = mk('b', { state: 'sit', dur: Infinity });
      start(a, 'play', { partner: 'b', now: 100 }); start(b, 'play', { partner: 'a', now: 100 });
      const ctx = mkCtx([a, b]);
      const hooks = [];
      ctx.onBreak = (c, kind, reason) => hooks.push(`${c.id}:${kind}:${reason}`);
      mutate(b, ctx);
      const bState = [b.state, b.dur, b.surface.type];
      const out = sweep([a, b], ctx);
      const label = `${leader} leader, ${name} partner`;
      assert.deepEqual(out.map(x => `${x.id}:${x.reason}`), ['a:partner'], `${label}: she is released as 'partner' and nothing else is reported`);
      assert.deepEqual(hooks.sort(), ['a:play:partner', 'b:play:partner'], `${label}: the partner's own break is 'partner' too`);
      assert.equal(a.eng, null, label); assert.equal(b.eng, null, `${label}: nobody keeps a stale engagement`);
      assert.ok(Number.isFinite(a.dur), `${label}: she is not left in an Infinity state`);
      assert.deepEqual(ctx.settled.map(x => x[0]), ['a'], `${label}: only the free cat is settled`);
      assert.deepEqual([b.state, b.dur, b.surface.type], bState, `${label}: the airborne/held/steered cat's own state is not touched`);
    }
  }
});

test('engage: ceiling interrupts an Infinity state after max seconds (pure) and a durable kind never times out', () => {
  const a = mk('a', { state: 'sleep', dur: Infinity }), b = mk('b', { state: 'sleep', dur: Infinity });
  start(a, 'play', { partner: 'b', now: 100 }); start(b, 'play', { partner: 'a', now: 100 });
  const ctx = mkCtx([a, b], { now: 100 + MAX.play - 0.01 });
  assert.deepEqual([...sweep([a, b], ctx)], []);
  ctx.now = 100 + MAX.play + 0.01;
  const out = sweep([a, b], ctx);
  assert.equal(out[0].reason, 'timeout');
  assert.ok(a.eng === null && b.eng === null && Number.isFinite(a.dur) && Number.isFinite(b.dur));
  const bed = mk('c', { state: 'sleep', dur: Infinity });
  start(bed, 'bed', { now: 0 });
  assert.deepEqual([...sweep([bed], mkCtx([bed], { now: 1e9 }))], [], 'a bed sleeper sleeps on');
  assert.ok(bed.eng);
});

test('engage: durable engagements suspend while away, paused or blocked, and end for the user (held, steer)', () => {
  const make = () => { const c = mk('a', { state: 'sleep', dur: Infinity }); start(c, 'idlesleep', { now: 0 }); return c; };
  for (const over of [{ awayWanted: true }, { paused: true }, { blocked: () => true }]) { const c = make(); assert.deepEqual([...sweep([c], mkCtx([c], over))], [], JSON.stringify(Object.keys(over))); assert.ok(c.eng); }
  const gone = make(); gone.gone = true; assert.deepEqual([...sweep([gone], mkCtx([gone]))], []); assert.ok(gone.eng);
  const s = make(); assert.equal(sweep([s], mkCtx([s], { steered: 'a' }))[0].reason, 'steer');
  const h = make(); assert.equal(sweep([h], mkCtx([h], { held: 'a' }))[0].reason, 'held');
  const f = make(); f.state = 'fall'; f.surface = { type: 'air' }; assert.equal(sweep([f], mkCtx([f]))[0].reason, 'world', 'a sleeper falls like anyone');
});

test('engage: breakAll ends transient engagements only, and an interrupt calls the part hook once per cat', () => {
  const a = mk('a'), b = mk('b'), c = mk('c');
  start(a, 'play', { partner: 'b', now: 0 }); start(b, 'play', { partner: 'a', now: 0 }); start(c, 'bed', { now: 0 });
  const seen = [];
  const ctx = mkCtx([a, b, c], { onBreak: (cat, kind, reason) => seen.push([cat.id, kind, reason]) });
  const out = breakAll([a, b, c], 'away', ctx);
  assert.equal(out.length, 1);
  assert.deepEqual(seen, [['a', 'play', 'away'], ['b', 'play', 'partner']]);
  assert.ok(c.eng);
  assert.equal(interrupt(a, 'x', ctx), null, 'nothing to interrupt');
});

/* ---------- the brain: a part that owns the new kinds, so the rules are tested through the real tick ---------- */

function testPart() {
  const t = { api: null, session: false, log: [], invalid: new Set() };
  t.factory = api => {
    t.api = api;
    return {
      kinds: ['play', 'ambush', 'startle', 'birdwatch', 'greet', 'laser', 'idlesleep', 'bed'],
      update: () => true,      // frozen: the test sets her state
      valid: c => !t.invalid.has(c.id),
      onBreak: (c, reason) => t.log.push([c.id, c.eng?.kind, reason]),
      breakAll: reason => { t.session = false; t.log.push(['all', reason]); },
      decorate: (c, out) => { if (c.eng?.kind === 'ambush') { out.clip = { x: c.x, side: 'left' }; out.tilt = 3; out.lift = 2; } },
      frame: () => (t.session ? { bird: { x: 1 }, laser: { x: 2, y: 3 } } : null),
    };
  };
  return t;
}

function rig({ displays = [A], windows = [], settings = {}, seed = 7, hide = ['pumpkin'], parts = true } = {}) {
  let clock = 100;
  const t = testPart();
  const brain = createBrain({ now: () => clock, random: seeded(seed), cats: [...starters, third], partFactories: parts ? [t.factory] : [] });
  const cats = {};
  for (const id of hide) cats[id] = { shown: false };
  brain.setSettings({ activity: 'playful', cats, ...settings });
  brain.setWorld({ windows, displays });
  const run = (seconds, each) => { for (let s = 0; s < seconds; s += 0.05) { clock += 0.05; const f = brain.tick(); if (each) each(f); } };
  const cat = id => brain.cats.get(id);
  // a pair engaged in `kind`, frozen sitting beside each other, her state resting forever until the engagement ends
  const pair = (kind = 'play', a = 'molly', b = 'ciggy') => {
    const ca = cat(a), cb = cat(b);
    cb.x = ca.x + 40; cb.y = ca.y; cb.surface = { ...ca.surface };
    for (const c of [ca, cb]) t.api.set(c, 'sit', Infinity);
    t.api.engage.start(ca, kind, { partner: b }); t.api.engage.start(cb, kind, { partner: a });
    return [ca, cb];
  };
  return { brain, run, cat, pair, t, now: () => clock, frame: () => brain.tick() };
}

const finite = c => Number.isFinite(c.dur);

test('engage: steer() ends the cat\'s engagement and releases her partner finite', () => {
  const r = rig();
  const [m, c] = r.pair('play');
  r.brain.steer('molly');
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.ok(finite(c) && c.dur >= 2 && c.dur <= 4 && ['sit', 'loaf'].includes(c.state), `${c.state} ${c.dur}`);
  assert.equal(m.state, 'stand', 'the steered cat stands, as before');
  assert.deepEqual(r.t.log.map(x => x.join(':')), ['molly:play:steer', 'ciggy:play:partner']);
  r.run(0.3);
  assert.equal(invariants(r.brain.cats.values(), { steered: 'molly' }).length, 0);
});

test('engage: a steered cat is not eligible, so no part can pick her', () => {
  const r = rig();
  r.brain.steer('molly');
  assert.equal(r.t.api.engage.eligible(r.cat('molly')), false);
  assert.equal(r.t.api.engage.canStart(r.cat('ciggy'), 'play', r.cat('molly')), false);
  assert.equal(r.t.api.engage.eligible(r.cat('ciggy')), true);
});

test('engage: a partner knocked airborne mid-play frees the leader finite, both are released, nothing points at a cat who has moved on', () => {
  for (const leader of ['molly', 'ciggy']) {
    const other = leader === 'molly' ? 'ciggy' : 'molly';
    const r = rig();
    const [m, c] = r.pair('play', leader, other);
    const lead = r.cat(leader), prey = r.cat(other);
    r.run(0.1);
    assert.ok(lead.eng && prey.eng);
    r.t.log.length = 0;
    r.t.api.startFall(prey);   // her window went, a drag, a launch: she is in the air
    r.run(0.1);
    assert.equal(lead.eng, null, `${leader} leading: released`); assert.equal(prey.eng, null, 'and so is the one who fell');
    assert.ok(finite(lead) && ['sit', 'loaf'].includes(lead.state), `${lead.state} ${lead.dur}`);
    assert.ok(['fall', 'land', 'stand', 'sit'].includes(prey.state) && finite(prey), `the faller falls and lands on her own: ${prey.state} ${prey.dur}`);
    assert.ok(r.t.log.some(x => x[0] === leader && x[1] === 'play' && x[2] === 'partner'), JSON.stringify(r.t.log));
    r.run(8);
    assert.equal(invariants(r.brain.cats.values(), {}).length, 0);
    assert.ok(finite(lead) && finite(prey));
  }
});

test('engage: held cat released partner decides within 5 s', () => {
  const r = rig();
  const [m, c] = r.pair('play');
  r.brain.setCursor(300, 300);
  r.brain.input({ type: 'grab', id: 'molly' });
  assert.equal(m.state, 'held');
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.ok(finite(c));
  const t0 = c.t0;
  r.run(5, () => assert.ok(finite(c) || c.state === 'held', 'never Infinity'));
  assert.notEqual(c.t0, t0, 'she decided something new');
  assert.equal(invariants(r.brain.cats.values(), { held: 'molly' }).length, 0);
});

test('engage: pet breaks play, partner finite', () => {
  const r = rig();
  const [m, c] = r.pair('play');
  r.brain.input({ type: 'pet', id: 'molly' });
  assert.ok(['pet', 'bellyroll'].includes(m.state));
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.ok(finite(c) && c.dur <= 4);
  assert.deepEqual(r.t.log.map(x => x.join(':')), ['molly:play:pet', 'ciggy:play:partner']);
});

test('engage: setAway(true) and paused break every transient engagement and keep durable ones', () => {
  for (const how of ['away', 'instant', 'paused']) {
    const r = rig({ hide: [] });
    const [m, c] = r.pair('play');
    const p = r.cat('pumpkin');
    r.t.api.set(p, 'sleep', Infinity); r.t.api.engage.start(p, 'bed');
    r.run(0.1);
    r.t.session = true;
    if (how === 'away') r.brain.setAway(true);
    else if (how === 'instant') r.brain.setAway(true, { instant: true });
    else r.brain.setSettings({ paused: true });
    assert.equal(m.eng, null, how); assert.equal(c.eng, null, how);
    assert.equal(r.t.session, false, how + ': the part hook cleared its session');
    assert.ok(p.eng && p.eng.kind === 'bed', how + ': the bed sleeper stays engaged (suspended)');
    r.run(2);
    assert.ok(p.eng && p.eng.kind === 'bed', how + ': still, after the cats walked out');
    if (how === 'paused') r.brain.setSettings({ paused: false });
    else r.brain.setAway(false);
    r.run(10);
    assert.ok(p.eng && p.eng.kind === 'bed', how + ': and when they are back');
    assert.deepEqual(invariants(r.brain.cats.values(), {}).filter(x => !/pumpkin/.test(x)), [], how);
  }
});

test('engage: instant away leaves no clip, bird, laser, tilt or lift in the next frame', () => {
  const r = rig();
  r.pair('ambush');
  r.t.session = true;
  const before = r.frame();
  assert.ok(before.bird && before.laser && before.cats.find(x => x.id === 'molly').clip, 'the part draws while engaged');
  r.brain.setAway(true, { instant: true });
  const f = r.frame();
  assert.equal(f.bird, undefined); assert.equal(f.laser, undefined);
  for (const x of f.cats) for (const k of ['clip', 'tilt', 'lift']) assert.equal(k in x, false, k);
  // and the ordinary (walking-out) away: the very next frame has no clip on a cat who is leaving
  const r2 = rig();
  r2.pair('ambush'); r2.t.session = true;
  r2.brain.setAway(true);
  const g = r2.frame();
  assert.equal(g.bird, undefined);
  for (const x of g.cats) for (const k of ['clip', 'tilt', 'lift']) assert.equal(k in x, false, k);
  // no part, no extra keys at all
  const plain = rig({ parts: false }).frame();
  assert.deepEqual(Object.keys(plain).sort(), ['cats', 'cushion', 'floaties', 'held', 'pairPicks', 'placing', 'rate', 'snow', 'snowRev', 'steered', 'toy'].sort());
  for (const x of plain.cats) for (const k of ['clip', 'tilt', 'lift']) assert.equal(k in x, false, k);
});

test('engage: calm (quiet) starting ends transient engagements and leaves bed and idlesleep sleepers', () => {
  const r = rig({ hide: [] });
  const [m, c] = r.pair('play');
  const p = r.cat('pumpkin');
  r.t.api.set(p, 'sleep', Infinity); r.t.api.engage.start(p, 'idlesleep');
  r.t.session = true;
  r.brain.toggleQuiet();
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.equal(p.eng.kind, 'idlesleep');
  assert.equal(r.t.session, false);
  assert.equal(r.t.api.engage.canStart(r.cat('molly'), 'play', r.cat('ciggy')), false, 'calm blocks starts');
  assert.equal(r.t.log.filter(x => x[2] === 'calm').length, 1, 'one cat ended for calm, her partner as partner');
  assert.equal(r.t.log.filter(x => x[2] === 'partner').length, 1);
});

test('engage: blocked display ends the engagement on the first sweep (not after the game closes)', () => {
  const r = rig();
  const [m, c] = r.pair('play');
  r.run(0.1);
  assert.ok(m.eng);
  r.brain.setWorld({ windows: [], displays: [{ ...A, covered: true }] });
  r.run(0.06);   // one tick or so
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.ok(finite(m) && finite(c));
  assert.ok(r.t.log.some(x => x[2] === 'blocked'), 'the cause is the blocked display');
  // the same on a second screen: only the engagements on the covered one end
  for (const coverHers of [true, false]) {
    const r2 = rig({ displays: [A, B], hide: ['pumpkin'] });
    const [a, b] = r2.pair('play');
    const hers = a.surface.id;
    const cover = id => (coverHers ? id === hers : id !== hers);
    r2.brain.setWorld({ windows: [], displays: [A, B].map(d => ({ ...d, covered: cover(d.id) })) });
    r2.run(0.1);
    if (coverHers) assert.ok(a.eng === null && b.eng === null, 'her screen is covered');
    else assert.ok(a.eng && b.eng, 'the other screen being covered does not matter');
  }
});

test('engage: removed cat (hidden in settings) releases partner and frees the bed place', () => {
  const r = rig();
  const [m] = r.pair('play');
  r.brain.setSettings({ cats: { pumpkin: { shown: false }, ciggy: { shown: false } } });
  assert.equal(r.cat('ciggy'), undefined);
  assert.equal(m.eng, null);
  assert.ok(finite(m) && m.dur <= 4, 'molly is released finite');
  assert.deepEqual(r.t.log.map(x => x.join(':')), ['ciggy:play:removed', 'molly:play:partner']);
  r.run(6);
  assert.equal(invariants(r.brain.cats.values(), {}).length, 0);
  // a lone bed sleeper removed: the part hears it (frees her place)
  const r2 = rig({ hide: [] });
  r2.t.api.engage.start(r2.cat('pumpkin'), 'bed');
  r2.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  assert.deepEqual(r2.t.log.map(x => x.join(':')), ['pumpkin:bed:removed']);
});

test('engage: ceiling interrupts an Infinity state after max seconds', () => {
  const r = rig();
  const [m, c] = r.pair('play');
  r.run(MAX.play - 1);
  assert.ok(m.eng && m.dur === Infinity, 'still at it just before the ceiling');
  r.run(2.2);
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.ok(finite(m) && finite(c));
  assert.equal(r.t.log.at(-2)[2], 'timeout');
});

test('engage: validity predicate false ends it as world, clears the clip the same frame', () => {
  const r = rig();
  const [m] = r.pair('ambush');
  const f0 = r.frame();
  assert.ok(f0.cats.find(x => x.id === 'molly').clip);
  r.t.invalid.add('molly');   // the window moved, got covered...
  const f1 = r.frame();
  assert.equal(m.eng, null); assert.equal(r.cat('ciggy').eng, null, 'her partner is released too');
  assert.equal('clip' in f1.cats.find(x => x.id === 'molly'), false, 'the clip is gone in the very frame');
  assert.equal(r.t.log[0][2], 'world');
  assert.ok(finite(m));
});

test('engage: a window dragged from under a pair makes them fall, and the sweep ends play for both', () => {
  const win = { id: 5, left: 300, top: 700, right: 1100, bottom: 1080 };
  const r = rig({ windows: [win] });
  const [m, c] = r.pair('play');
  for (const x of [m, c]) { x.surface = { type: 'ledge', id: 5, y: 700 }; x.y = 700; }
  m.x = 600; c.x = 640;
  r.run(0.1);
  assert.ok(m.eng && c.eng);
  r.brain.setWorld({ windows: [], displays: [A] });   // the window closed
  r.run(0.5);
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  r.run(8);
  assert.equal(invariants(r.brain.cats.values(), {}).length, 0);
  assert.ok(finite(m) && finite(c));
});

test('engage: toss interrupts level two and idlesleep for the batter only, never a laser chaser', () => {
  const r = rig();
  const [m, c] = r.pair('play');
  r.brain.setCursor(500, 300);
  r.brain.tossToy();
  const batters = [];
  r.run(30, () => { for (const x of r.brain.cats.values()) if (x.state === 'bat') batters.push(x.id); });
  assert.ok(batters.length >= 1, 'somebody batted the toy');
  const batter = batters[0];
  assert.ok(r.t.log.some(x => x[0] === batter && x[1] === 'play' && x[2] === 'toy'), 'the batter was interrupted by the toy');
  assert.ok(m.eng === null || m.eng.kind !== 'play');
  assert.ok(c.eng === null || c.eng.kind !== 'play', 'the partner was released too');
  // a laser chaser is level three: the toy never takes her
  const r2 = rig();
  const [m2, c2] = r2.pair('laser');
  r2.brain.setCursor(500, 300);
  r2.brain.tossToy();
  const who = new Set();
  r2.run(20, () => { for (const x of r2.brain.cats.values()) if (x.state === 'bat') who.add(x.id); });
  assert.equal(who.size, 0, 'both chasers keep chasing; nobody bats');
  assert.ok(m2.eng && c2.eng);
  // an idlesleep cat is taken by a toss (she is the only candidate)
  const r3 = rig({ hide: ['pumpkin', 'ciggy'] });
  const s = r3.cat('molly');
  r3.t.api.set(s, 'sleep', Infinity); r3.t.api.engage.start(s, 'idlesleep');
  r3.brain.setCursor(s.x + 100, s.y - 50);
  r3.brain.tossToy();
  r3.run(30);
  assert.ok(r3.t.log.some(x => x[0] === 'molly' && x[1] === 'idlesleep' && x[2] === 'toy'), 'the toy woke her');
  assert.ok(finite(s));
  // a bed sleeper is asleep: not taken
  const r4 = rig({ hide: ['pumpkin', 'ciggy'] });
  const b = r4.cat('molly');
  r4.t.api.set(b, 'sleep', Infinity); r4.t.api.engage.start(b, 'bed');
  r4.brain.setCursor(b.x + 100, b.y - 50);
  r4.brain.tossToy();
  r4.run(20);
  assert.equal(b.eng?.kind, 'bed');
});

test('engage: cursor play only picks cats with no engagement', () => {
  const free = rig({ hide: ['pumpkin', 'ciggy'] });
  const m = free.cat('molly');
  free.brain.setCursor(m.x + 145, m.y - 40); free.brain.setCursor(m.x + 155, m.y - 40);
  assert.equal(m.state, 'walk', 'control: she walks over');
  const busy = rig({ hide: ['pumpkin', 'ciggy'] });
  const b = busy.cat('molly');
  busy.t.api.engage.start(b, 'ambush');
  busy.brain.setCursor(b.x + 145, b.y - 40); busy.brain.setCursor(b.x + 155, b.y - 40);
  assert.equal(b.state, 'stand', 'an engaged cat does not wander off to the cursor');
});

/* ---------- the existing cuddle is an engagement kind ---------- */

const cuddlePair = r => {
  const m = r.cat('molly'), c = r.cat('ciggy');
  c.x = m.x + 60; c.y = m.y; c.surface = { ...m.surface };
  r.t.api.set(c, 'sit', 30);
  r.t.api.walkTo(m, c.x - 30, { then: 'cuddle', partner: 'ciggy' });
  r.run(3);
  return [m, c];
};

test('engage: the existing cuddle starts both cats as a symmetric cuddle engagement', () => {
  const r = rig({ parts: true });
  const [m, c] = cuddlePair(r);
  assert.equal(m.state, 'cuddle'); assert.equal(c.state, 'cuddle');
  assert.deepEqual([m.eng.kind, m.eng.partner, c.eng.kind, c.eng.partner], ['cuddle', 'ciggy', 'cuddle', 'molly']);
  assert.equal(m.eng.max, 30);
  const f = r.frame();
  assert.equal(f.cats.find(x => x.id === 'molly').partner, 'ciggy', 'the frame says what it said before');
  assert.equal(invariants(r.brain.cats.values(), {}).length, 0);
});

test('engage: a cuddle ends by itself for both, nobody keeps a stale engagement', () => {
  const r = rig();
  const [m, c] = cuddlePair(r);
  r.run(25);
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.notEqual(m.state, 'cuddle'); assert.notEqual(c.state, 'cuddle');
});

test('engage: no cat ever ends a tick holding a cuddle engagement while her state is not cuddle (L18)', () => {
  let stale = 0;
  for (let seed = 1; seed <= 20; seed++) {
    let clock = 100;
    const brain = createBrain({ now: () => clock, random: seeded(seed), cats: starters, partFactories: [] });
    brain.setSettings({ activity: 'playful' }); brain.setWorld({ windows: [], displays: [A] });
    const m = brain.cats.get('molly'), c = brain.cats.get('ciggy');
    c.x = m.x + 60; c.y = m.y; c.surface = { ...m.surface };
    for (let s = 0; s < 60; s += 0.05) {
      clock += 0.05; brain.tick();
      for (const k of [m, c]) if ((k.eng?.kind === 'cuddle' || k.eng?.kind === 'nap-beside') && k.state !== 'cuddle') stale++;
    }
  }
  assert.equal(stale, 0);
});

test('engage: a cat the settings have hidden is not eligible, even through a reference taken before (L22)', () => {
  const r = rig();
  const c = r.cat('ciggy');
  assert.equal(r.t.api.engage.eligible(c), true);
  r.brain.setSettings({ cats: { pumpkin: { shown: false }, ciggy: { shown: false } } });
  assert.equal(r.brain.cats.has('ciggy'), false, 'she left the map');
  assert.equal(r.t.api.engage.eligible(c), false, 'and the stale reference is refused');
});

test('engage: start() takes a max, and never replaces a higher-level engagement with a lower one (L23)', () => {
  const c = mk('a');
  assert.equal(start(c, 'play', { now: 5, max: 7 }).max, 7);
  for (const bad of [0, -1, NaN, Infinity, '9', null]) assert.equal(start(mk('b'), 'play', { max: bad }).max, MAX.play, String(bad));
  const t = mk('c'); start(t, 'toy', { now: 1 });
  assert.equal(start(t, 'bed', { now: 2 }), null, 'a bed (level 1) cannot take a cat who is batting a toy (level 4)');
  assert.equal(t.eng.kind, 'toy', 'her engagement is left alone');
  const q = mk('d'); start(q, 'cuddle', { now: 1 });
  assert.equal(start(q, 'nap-beside', { now: 2 }).kind, 'nap-beside', 'equal level: the cuddle grows into a nap, as friends does');
  const l = mk('e'); start(l, 'idlesleep', { now: 1 });
  assert.equal(start(l, 'toy', { now: 2 }).kind, 'toy', 'a higher level replaces');
});

test('brain: a part cannot overwrite a core frame key, and its own keys still arrive (L25)', () => {
  const brain = createBrain({ now: () => 100, random: seeded(3), cats: starters, partFactories: [() => ({ kinds: ['x'], frame: () => ({ cats: 'x', rate: -1, snow: 'x', toy: 'x', bird: { x: 1 } }) })] });
  brain.setSettings({ activity: 'playful' }); brain.setWorld({ windows: [], displays: [A] });
  const f = brain.tick();
  assert.ok(Array.isArray(f.cats), 'cats is the core one');
  assert.ok(f.rate > 0, 'rate is the core one');
  assert.notEqual(f.snow, 'x'); assert.notEqual(f.toy, 'x');
  assert.deepEqual(f.bird, { x: 1 });
});

test('brain: a part may replace a core frame key only by declaring it in frameOverrides (windowplay\'s toy on a window)', () => {
  const mk2 = over => createBrain({ now: () => 100, random: seeded(3), cats: starters, partFactories: [() => ({ kinds: ['x'], frame: () => ({ toy: { x: 9, y: 9 } }), ...over })] });
  const plain = mk2({}), declared = mk2({ frameOverrides: ['toy'] });
  for (const b of [plain, declared]) { b.setSettings({ activity: 'playful' }); b.setWorld({ windows: [], displays: [A] }); }
  assert.equal(plain.tick().toy, null, 'undeclared: the core value stays');
  assert.deepEqual(declared.tick().toy, { x: 9, y: 9 }, 'declared: the part\'s value wins');
});

test('brain: api.part(kind) hands out flags only, never the part (L137)', () => {
  let seen = null;
  const brain = createBrain({ now: () => 100, random: seeded(3), cats: starters, partFactories: [
    () => ({ kinds: ['laser'], on: true, toggle() { throw new Error('reached'); }, secret: 1 }),
    api => { seen = api; return null; },
  ] });
  const v = seen.part('laser');
  assert.deepEqual(Object.keys(v).sort(), ['awayPc', 'night', 'on', 'out', 'sleepy']);   // [P] out added, P-1; the surprises added night and awayPc
  assert.equal(v.on, true); assert.equal(v.sleepy, false); assert.equal(v.out, false);
  assert.equal(v.toggle, undefined); assert.equal(v.secret, undefined);
  assert.ok(Object.isFrozen(v));
  assert.equal(seen.part('laser'), v, 'one cached view per kind: no allocation per call');
  assert.equal(seen.part('nope'), null);
  assert.equal(brain.part('laser').secret, 1, 'the app wiring (brain.part) still gets the part');
});

test('engage: the brain API\'s finish leaves a finite state even for an endless idlesleep cat (L17: the no-ctx path is not reachable from the app)', () => {
  const r = rig({ hide: ['pumpkin', 'ciggy'] });
  const c = r.cat('molly');
  r.t.api.set(c, 'sleep', Infinity); r.t.api.engage.start(c, 'idlesleep');
  r.t.api.engage.finish(c);
  assert.equal(c.eng, null);
  assert.ok(finite(c));
});

test('engage: a toss does not take a cuddling pair, and ARCHITECTURE rule 8 says who it does take (L21)', () => {
  const r = rig({ hide: ['pumpkin'] });
  const [m, c] = cuddlePair(r);                                  // a real cuddle, state 'cuddle'
  r.brain.setCursor(m.x + 100, m.y - 50); r.brain.tossToy();
  const batters = new Set();
  r.run(10, () => { for (const x of r.brain.cats.values()) if (x.state === 'bat') batters.add(x.id); });
  assert.equal(batters.size, 0, 'a cuddle (level 1) is not interrupted by a toss');
  const doc = readFileSync(new URL('../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
  const rule8 = doc.split('\n').find(l => l.startsWith('8. **The toy**'));
  assert.ok(rule8, 'rule 8 exists');
  assert.ok(/bed/.test(rule8) && /cuddl/.test(rule8) && /idlesleep/.test(rule8), 'it names the exceptions: the bed, a cuddle, idlesleep');
  assert.ok(!/not the laser, not calm/.test(rule8), 'the old wording is gone');
});

test('engage: steering or petting a cuddling cat ends it for both; a grabbed one too', () => {
  for (const how of ['steer', 'pet', 'grab']) {
    const r = rig();
    const [m, c] = cuddlePair(r);
    assert.ok(m.eng, how);
    if (how === 'steer') r.brain.steer('molly');
    else if (how === 'pet') r.brain.input({ type: 'pet', id: 'molly' });
    else { r.brain.setCursor(400, 300); r.brain.input({ type: 'grab', id: 'molly' }); }
    assert.equal(m.eng, null, how); assert.equal(c.eng, null, how);
    assert.equal(c.state, 'stand', `${how}: her partner stands up, as before`);
  }
});

test('engage: a cuddling pair on a covered screen is released on the first sweep', () => {
  const r = rig();
  const [m, c] = cuddlePair(r);
  r.brain.setWorld({ windows: [], displays: [{ ...A, covered: true }] });
  r.run(0.06);
  assert.equal(m.eng, null); assert.equal(c.eng, null);
  assert.equal(c.state, 'stand');
});

test('engage: a cuddle cannot start on an engaged or away partner', () => {
  for (const [name, mutate] of [['partner engaged', (m, c, r) => r.t.api.engage.start(c, 'bed')], ['partner away', (m, c) => { c.exit = { go: true, t: 0, dir: 1, floor: 1 }; }]]) {
    const r = rig();
    const m = r.cat('molly'), c = r.cat('ciggy');
    c.x = m.x + 60; c.y = m.y; c.surface = { ...m.surface };
    r.t.api.set(c, 'sit', 30);
    mutate(m, c, r);
    r.t.api.walkTo(m, c.x - 30, { then: 'cuddle', partner: 'ciggy' });
    assert.notEqual(m.state, 'cuddle', name);
  }
});

/* ---------- the seams ---------- */

test('parts: every hook is called through the brain, and absent hooks cost nothing', () => {
  const log = [];
  let api;
  const factory = a => {
    api = a;
    return {
      decide: () => { log.push('decide'); return false; },
      tick: () => log.push('tick'),
      cursor: (x, y, moved) => { log.push(['cursor', x, y, moved]); return x === 999; },
      input: ev => { log.push(['input', ev.type]); return ev.type === 'grab'; },
      world: w => log.push(['world', w.displays.length]),
      settings: (s, prev) => log.push(['settings', s.look, prev.look]),
      frame: () => ({ focus: { frac: 0.5 } }),
      moving: () => true,
      activities: () => ({ laser: true }),
      mods: () => ({ speed: 2 }),
      finish: () => log.push('finish'),
    };
  };
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(3), cats: [...starters, third], partFactories: [factory] });
  brain.setSettings({ activity: 'playful', cats: { pumpkin: { shown: false } } });
  brain.setWorld({ windows: [], displays: [A] });
  assert.ok(log.some(x => x[0] === 'world')); assert.ok(log.some(x => x[0] === 'settings' && x[2] === 'pixel'));
  for (let i = 0; i < 400; i++) { clock += 0.05; brain.tick(); }
  assert.ok(log.includes('tick') && log.includes('decide'));
  const f = brain.tick();
  assert.deepEqual(f.focus, { frac: 0.5 });
  assert.equal(f.rate, 50, 'moving() keeps the moving rate');
  assert.equal(brain.activities.laser, true); assert.equal(brain.activities.placing, false);
  brain.setCursor(10, 10); brain.setCursor(11, 10);
  assert.ok(log.some(x => x[0] === 'cursor' && x[3] === true));
  const m = brain.cats.get('molly');
  m.x = 849; m.state = 'stand'; m.dur = 99; m.t0 = clock;
  brain.setCursor(5, 5);
  brain.setCursor(999, m.y - 40);
  assert.equal(brain.cats.get('molly').state, 'stand', 'a part that handles the cursor stops core cursor play');
  brain.input({ type: 'grab', id: 'molly' });
  assert.equal(brain.held, null, 'a part that handles input swallows it');
  brain.finish();
  assert.equal(log.at(-1), 'finish');
  assert.equal(api.modsOf(m).speed, 2);
  const plain = createBrain({ now: () => clock, random: seeded(3), cats: [...starters, third], partFactories: [] });
  assert.deepEqual(plain.activities, { placing: false, pinned: false, quiet: false });
  plain.finish();
});

test('parts: a part that walks gets its speed mod; the default parts install nothing', () => {
  const walked = mods => {
    let clock = 100;
    const brain = createBrain({ now: () => clock, random: seeded(11), cats: [...starters, third], partFactories: mods ? [() => ({ mods: () => mods })] : [] });
    brain.setSettings({ cats: { pumpkin: { shown: false }, ciggy: { shown: false } } });
    brain.setWorld({ windows: [], displays: [A] });
    const m = brain.cats.get('molly');
    brain.tick();
    const x0 = m.x;
    m.state = 'walk'; m.t0 = clock; m.dur = 0; m.data = { target: x0 + 1000, next: null }; m.facing = 1;
    for (let i = 0; i < 20; i++) { clock += 0.05; brain.tick(); }
    return m.x - x0;
  };
  const base = walked(null);
  assert.ok(base > 0);
  assert.ok(Math.abs(walked({ speed: 2 }) / base - 2) < 0.02);
  assert.equal(walked({ speed: 1 }), base);
});

test('parts: their random streams are their own: main random is untouched, streams are repeatable and per kind', () => {
  const run = (spin, partSeed) => {
    let clock = 100;
    let draw;
    const factory = api => { draw = api.random; return spin ? { tick: () => { for (let i = 0; i < 7; i++) api.random('x')(); } } : null; };
    const brain = createBrain({ now: () => clock, random: seeded(21), partRandom: seeded(partSeed), cats: [...starters, third], partFactories: [factory] });
    brain.setSettings({ activity: 'playful', cats: { pumpkin: { shown: false } } });
    brain.setWorld({ windows: [], displays: [A] });
    for (let i = 0; i < 1200; i++) { clock += 0.05; brain.tick(); }
    return { pos: [...brain.cats.values()].map(c => [c.x, c.state]), draw };
  };
  const a = run(false, 1), b = run(true, 2);
  assert.deepEqual(a.pos, b.pos, 'a part drawing from its own stream does not move the cats');
  const s1 = a.draw('x'), s2 = a.draw('x'), other = a.draw('y');
  assert.equal(s1, s2, 'same kind, same stream');
  assert.notEqual(s1(), other());
  const x1 = run(false, 1).draw('x'), x2 = run(false, 1).draw('x');
  assert.equal(x1(), x2(), 'repeatable from partRandom');
});
