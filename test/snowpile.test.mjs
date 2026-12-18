// Snow piling up (1.11.0 D2): the pure depth model, the part that grows and sheds it, the cats that watch the flakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pileAdvance, pileStep, driftExtra, dustExtra, pileLift, shedWindows, PILE_STEPS } from '../src/renderer/logic/snowpile.mjs';
import { driftHeight, dustHeight, DUST_HEIGHT } from '../src/renderer/logic/snow.mjs';
import { SIZE } from '../src/renderer/logic/settings.mjs';

test('snowpile: depth grows 15 min on light snow, 5 min on heavy, melts in 5 min, always inside 0..1', () => {
  assert.equal(pileAdvance(0, 1, 900), 1);
  assert.ok(Math.abs(pileAdvance(0, 1, 90) - 0.1) < 1e-9);
  assert.equal(pileAdvance(0, 2, 300), 1);
  assert.equal(pileAdvance(0.5, 2, 1e6), 1);                       // capped
  assert.ok(Math.abs(pileAdvance(1, 0, 150) - 0.5) < 1e-9);
  assert.equal(pileAdvance(0.5, 0, 1e6), 0);                       // melted away, never negative
  assert.equal(pileAdvance(0.3, 2, 0), 0.3);
  assert.equal(pileStep(0.5), 8); assert.equal(pileStep(0.03), 0); assert.equal(pileStep(1), PILE_STEPS);
});
test('snowpile: the caps never hide a title bar (window dusting <= 8 DIP) or climb over the taskbar (drift <= 26 at M, <= 36 at L)', () => {
  assert.equal(driftHeight(SIZE.M.scale), 18);                     // step 0 is the 1.8.0 drift, unchanged
  assert.equal(driftHeight(SIZE.M.scale, PILE_STEPS), 26);
  assert.ok(driftHeight(SIZE.L.scale, PILE_STEPS) <= 36);
  assert.equal(dustHeight(0), DUST_HEIGHT); assert.equal(dustHeight(PILE_STEPS), 7); assert.ok(dustHeight(PILE_STEPS) <= 8);
  assert.equal(driftHeight(SIZE.M.scale, 99), 26, 'a step above the cap is clamped');
  assert.equal(pileLift(driftExtra(PILE_STEPS, SIZE.M.scale)), 4);  // a cat on the drift stands 4 DIP higher at M, half the extra depth
  assert.equal(pileLift(dustExtra(PILE_STEPS)), 2);
  assert.equal(pileLift(driftExtra(0, SIZE.M.scale)), 0);
});
test('snowpile: a window that moved 6 DIP or more since the last report sheds; slow drags add up; new and closed windows are not reports', () => {
  const anchor = new Map([[1, { left: 100, top: 200 }]]);
  const w = (l, t) => new Map([[1, { left: l, top: t, right: l + 400, bottom: t + 300 }]]);
  assert.deepEqual(shedWindows(anchor, w(105, 200)), { moved: [], gone: [] });
  assert.deepEqual(shedWindows(anchor, w(106, 200)).moved, [1]);
  assert.deepEqual(anchor.get(1), { left: 106, top: 200 });                 // the anchor follows only a report
  assert.deepEqual(shedWindows(anchor, w(109, 200)).moved, []);              // +3
  assert.deepEqual(shedWindows(anchor, w(112, 200)).moved, [1]);             // +3 more: 6 since the last report
  assert.deepEqual(shedWindows(anchor, w(112, 210)).moved, [1]);             // vertical counts too
  const added = shedWindows(anchor, new Map([[1, { left: 112, top: 210 }], [2, { left: 5, top: 5 }]]));
  assert.deepEqual(added, { moved: [], gone: [] }); assert.ok(anchor.has(2));
  assert.deepEqual(shedWindows(anchor, new Map()).gone.sort(), [1, 2]); assert.equal(anchor.size, 0);
});

/* ---------- the part: pile, shed, lift ---------- */

import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createSnowpile } from '../src/renderer/logic/parts/snowpile.mjs';
import * as E from '../src/renderer/logic/engage.mjs';
import { PART_NAMES } from '../src/renderer/logic/parts/index.mjs';
import { pileLift as lift, driftExtra as dExtra, dustExtra as uExtra } from '../src/renderer/logic/snowpile.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });
const SHELF = win(2, 200, 500, 700, 800), TALL = win(1, 1000, 300, 1500, 900);

function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// `parts` null = the whole registry. A cat sits where the test puts her (a long rest). `level` is what api.snowing() says.
function rig({ windows = [SHELF, TALL], seed = 7, parts = [createSnowpile], settings = {}, level: first = 0, n = 2 } = {}) {
  let clock = 100, level = first, day = new Date(2026, 11, 17);   // a winter day: the part asks the season, so the rig must not depend on the real date
  const opts = { today: () => day, now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats: starters.slice(0, n), snowing: () => level };
  const brain = createBrain(parts ? { ...opts, partFactories: parts } : opts);
  brain.setSettings({ activity: 'calm', cursorPlay: false, ...settings });
  let ws = windows;
  brain.setWorld({ windows: ws, displays: [A] });
  const frames = [];
  const run = (s, each) => { for (let t = 0; t < s - 1e-9; t += 0.25) { clock += 0.25; const f = brain.tick(); frames.push(f); each?.(f); } };
  const until = (pred, max = 30) => { for (let t = 0; t < max; t += 0.25) { if (pred()) return true; run(0.25); } return pred(); };
  const cat = id => brain.cats.get(id);
  const put = (id, x, state = 'sit') => {
    const c = cat(id), f = brain.world.floors[0];
    Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state, t0: clock, dur: 9999, data: {}, eng: null });
    return c;
  };
  const putOn = (id, x, winId) => {
    const c = cat(id), w = brain.world.wins.get(winId);
    Object.assign(c, { x, y: w.top, surface: { type: 'ledge', id: winId, offset: x - w.left }, state: 'sit', t0: clock, dur: 9999, data: {}, eng: null });
    return c;
  };
  return {
    brain, run, until, cat, put, putOn, frames, now: () => clock, part: () => brain.part('snowwatch'),
    snow: l => { level = l; },
    date: d => { day = d; },
    jump: s => { clock += s; },
    world: w => { ws = w; brain.setWorld({ windows: ws, displays: [A] }); },
  };
}
const frameOf = (f, id) => f.cats.find(c => c.id === id);

test('snowpile: nothing is sent and nothing is lifted while it has never snowed (level 0 for 120 s)', () => {
  const r = rig();
  r.put('molly', 600);
  r.run(120, f => { assert.ok(!('pile' in f) && !('pileRev' in f) && !('puffs' in f) && f.cats.every(c => c.snowLift === undefined)); });
  assert.deepEqual(r.part().pile, { f: 0, w: {} });
});
test('snowpile: light snow for 150 s -> floor step 3; heavy 300 s -> 16 and never 17; level 0 for 301 s -> a zero pile sent once, then silence', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600);
  r.run(150);
  const last = () => [...r.frames].reverse().find(f => 'pile' in f);
  assert.equal(last().pile.f, 3);
  r.snow(2); r.run(300);
  assert.equal(last().pile.f, 16);
  assert.equal(Math.max(...r.frames.filter(f => 'pile' in f).map(f => f.pile.f)), 16);
  r.snow(0);
  const from = r.frames.length;
  r.run(301);
  const sent = r.frames.slice(from).filter(f => 'pile' in f);
  const z = sent[sent.length - 1];
  assert.deepEqual(z.pile, { f: 0, w: {} });
  assert.ok(sent.length >= 2 && z.pileRev > sent[sent.length - 2].pileRev, 'a new revision for the zero pile');
  const n = r.frames.length;
  r.run(60);
  assert.ok(r.frames.slice(n).every(f => !('pile' in f) && !('pileRev' in f)), 'silence after the zero pile');
});
test('snowpile: once the snow has melted the part holds no window entries and goes idle (no scanning out of season)', () => {
  const r = rig({ level: 1 });
  r.run(60);
  assert.ok(Object.keys(r.part().pile.w).length > 0 && !r.part().idle);
  r.snow(0); r.run(310); r.run(2);
  assert.deepEqual(r.part().pile, { f: 0, w: {} });
  assert.equal(r.part().idle, true);
});
test('snowpile: Snow in winter Off ends the pile at once: no snowLift, one zero pile frame, then idle and silent (no float over bare ground)', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600); r.put('ciggy', 1200);
  r.part().seed({ f: 1, w: { 2: 1 } });
  r.run(2);
  assert.ok(r.frames.at(-1).cats.some(c => c.snowLift > 0), 'lifted while the drift is there');
  r.brain.setSettings({ snow: 'off' });
  r.run(0.5);
  const from = r.frames.length;
  r.run(60);
  const after = r.frames.slice(from - 1);
  assert.ok(after.every(f => f.snow === null || f.snow === undefined));
  assert.ok(after.every(f => f.cats.every(c => c.snowLift === undefined)), 'no lift over bare ground');
  assert.ok(after.filter(f => 'pile' in f).length <= 1, 'at most one zero pile frame');
  assert.equal(r.part().idle, true);
  assert.deepEqual(r.part().pile, { f: 0, w: {} });
});
test('snowpile: the season ending (Mar 1, after the 60 s calendar cache) clears the pile the same way', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600);
  r.part().seed({ f: 1, w: { 2: 1 } });
  r.run(2);
  r.date(new Date(2027, 2, 1));
  r.run(61);
  const from = r.frames.length;
  r.run(60);
  const after = r.frames.slice(from);
  assert.ok(after.every(f => f.cats.every(c => c.snowLift === undefined)));
  assert.ok(after.every(f => !('pile' in f)), 'silent');
  assert.equal(r.part().idle, true);
});
test('snowpile: a non-zero pile is resent every 5 s with the same pileRev so an overlay that opened late catches up', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600);
  r.part().seed({ f: 1, w: {} });
  r.run(21);
  const sent = r.frames.filter(f => 'pile' in f);
  assert.ok(sent.length >= 4 && sent.length <= 6, `${sent.length} frames carried the pile`);
  assert.ok(sent.every(f => f.pileRev === sent[0].pileRev && f.pile.f === 16));
});
test('snowpile: cats on the floor stand pileLift(driftExtra) higher, cats on a window pileLift(dustExtra), cats in the air or held none', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600); r.putOn('ciggy', 400, 2);
  r.part().seed({ f: 1, w: { 2: 1 } });
  r.run(1);
  const f = r.frames[r.frames.length - 1];
  assert.equal(frameOf(f, 'molly').snowLift, lift(dExtra(16, 3)));
  assert.equal(frameOf(f, 'molly').snowLift, 4);
  assert.equal(frameOf(f, 'ciggy').snowLift, lift(uExtra(16)));
  assert.equal(frameOf(f, 'ciggy').snowLift, 2);
  const m = r.cat('molly'), part = r.part();
  for (const patch of [{ state: 'jump' }, { state: 'fall' }, { state: 'held' }, { surface: { type: 'air' } }]) {
    const out = {}; part.decorate({ ...m, ...patch, eng: null }, out);
    assert.equal(out.snowLift, undefined, JSON.stringify(patch));
  }
  // [RF-5, P-4] a cat curled in the bed on the floor under deep snow is not raised, and her own lift is left alone
  r.cat('molly').eng = { kind: 'bed', t0: r.now(), partner: null, max: Infinity };
  r.run(1);
  const g = frameOf(r.frames[r.frames.length - 1], 'molly');
  assert.equal(g.snowLift, undefined); assert.equal(g.lift, undefined);
});
test('snowpile (snow-8): a cat the bed already lifts gets only the snow lift beyond it, so the total is the larger of the two, not the sum', () => {
  const r = rig({ level: 1 });
  const c = r.put('molly', 600);
  r.part().seed({ f: 1, w: {} });
  r.run(1);
  const solo = r.frames.at(-1).cats.find(x => x.id === 'molly').snowLift;
  assert.equal(solo, 4);
  const dec = bedLift => { const out = { t: 0, lift: bedLift }; r.part().decorate(c, out); return (out.lift || 0) + (out.snowLift || 0); };
  assert.equal(dec(0), 4);
  assert.equal(dec(2), 4, 'a small bed lift is topped up to the snow lift');
  assert.equal(dec(18), 18, 'a larger bed lift is kept alone');
  const big = { t: 0, lift: 18 }; r.part().decorate(c, big);
  assert.equal(big.snowLift, undefined);
});
test('snowpile: moving a window 40 DIP sheds its snow in one puff at its old place; the floor and other windows keep theirs', () => {
  const r = rig({ level: 2 });
  r.put('molly', 600);
  r.run(150);
  assert.equal(r.part().pile.w[2], 8); assert.equal(r.part().pile.w[1], 8);
  const floorBefore = r.part().pile.f;
  r.world([win(2, 240, 500, 740, 800), TALL]);
  const n = r.frames.length;
  r.run(0.25);
  const f = r.frames[n];
  assert.deepEqual(f.puffs, [{ n: 1, x0: 200, x1: 700, y: 500, step: 8 }]);
  assert.ok(!(2 in f.pile.w) && f.pile.w[1] >= 8 && f.pile.f >= floorBefore);
  r.run(0.5);
  assert.ok(r.frames.slice(n + 1).every(g => !('puffs' in g)), 'the puff is one frame');
  r.world([win(2, 300, 500, 800, 800), TALL]);
  const k = r.frames.length;
  r.run(0.5);
  assert.ok(r.frames.slice(k).every(g => !('puffs' in g)), 'nothing left to shed');
});
test('snowpile: a light dusting (step < 2) is shed without a puff; Reduce motion sheds without a puff too; a closed window just forgets', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600);
  r.run(1);
  r.part().seed({ f: 0, w: { 2: 0.05, 1: 1 } });
  r.run(0.25);
  r.world([win(2, 240, 500, 740, 800), TALL]);
  const n = r.frames.length;
  r.run(0.5);
  assert.ok(r.frames.slice(n).every(g => !('puffs' in g)), 'a dusting makes no puff');
  assert.ok(!(2 in r.part().pile.w));
  r.brain.setReduceMotion(true);
  r.world([win(2, 240, 500, 740, 800), win(1, 1100, 300, 1600, 900)]);
  const k = r.frames.length;
  r.run(0.5);
  assert.ok(r.frames.slice(k).every(g => !('puffs' in g)), 'no puff under Reduce motion');
  assert.ok(!(1 in r.part().pile.w), 'but the snow is shed');
  r.brain.setReduceMotion(false);
  r.part().seed({ f: 0, w: { 2: 1 } });
  r.run(0.25);
  r.world([TALL]);
  const m = r.frames.length;
  r.run(0.5);
  assert.ok(r.frames.slice(m).every(g => !('puffs' in g)) && !(2 in r.part().pile.w), 'a closed window just forgets');
});
test('snowpile: a pause or lock costs no snow time (a 600 s clock jump with no tick adds at most the 1 s clamp)', () => {
  const r = rig({ level: 2 });
  r.put('molly', 600);
  r.run(1);
  r.jump(600);
  r.run(0.25);
  assert.equal(r.part().pile.f, 0);
  r.part().seed({ f: 1, w: {} });
  r.snow(0);
  r.jump(600); r.run(0.25);
  assert.ok(r.part().pile.f >= 15, `${r.part().pile.f}: it melted by at most a second`);
});

/* ---------- the cats notice ---------- */

const watching = c => c.eng?.kind === 'snowwatch';
const inv = r => E.invariants(r.brain.cats, { calm: !!r.brain.activities.quiet });

test('snowwatch: the table says level 1, transient, 25 s, interruptible, blocked by reduce motion; the part is registered', () => {
  assert.equal(E.PRIORITY.snowwatch, 1); assert.equal(E.CLASS.snowwatch, 'transient'); assert.equal(E.MAX.snowwatch, 25);
  assert.equal(E.INTERRUPTIBLE.snowwatch, true); assert.ok(E.REDUCED_BLOCKED.has('snowwatch'));
  assert.ok(PART_NAMES.includes('snowpile'));
});
test('snowwatch: with light snow a free cat on a floor sits and watches within 400 s, wide-eyed, for 6 to 14 s, then rests; the invariants hold every tick', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600); r.put('ciggy', 1200);
  const bad = [];
  const who = () => ['molly', 'ciggy'].map(r.cat).find(watching);
  assert.ok(r.until(() => who(), 400), 'someone watched');
  const c = who(), t0 = r.now();
  assert.equal(c.state, 'sit');
  let wide = 0;
  r.run(15, f => { bad.push(...inv(r)); if (watching(c) && frameOf(f, c.id).face === 'wide') wide++; assert.ok(Number.isFinite(c.dur)); });
  assert.deepEqual(bad, []);
  assert.ok(wide > 0, 'wide-eyed while she watched');
  assert.equal(c.eng, null, 'she is done within 15 s');
  assert.ok(r.now() - t0 >= 15);
});
test('snowwatch: now and then she bats at a flake (existing state bat, 0.45 s) and the engagement ends right after it', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600); r.put('ciggy', 1200);
  const batting = () => ['molly', 'ciggy'].map(r.cat).find(c => c.state === 'bat' && watching(c));
  assert.ok(r.until(batting, 900), 'someone batted at a flake');
  const c = batting();
  r.run(2);
  assert.equal(c.eng, null); assert.notEqual(c.state, 'bat');
});
test('snowwatch: under All winter (snowing all the time) a cat watches at most about 5% of the time: a cooldown of 3 to 7 min follows every watch', () => {
  for (const seed of [7, 11, 23]) {
    const r = rig({ level: 1, seed });
    r.put('molly', 600); r.put('ciggy', 1200);
    let on = 0, total = 0;
    r.run(3600, () => { total++; if (['molly', 'ciggy'].some(id => watching(r.cat(id)))) on++; });
    assert.ok(on / total <= 0.06, `seed ${seed}: watching ${(100 * on / total).toFixed(1)}% of an hour`);
  }
});
test('snowwatch: at most one cat watches at a time (two cats, 1500 s)', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600); r.put('ciggy', 1200);
  let most = 0, watches = 0, was = false;
  r.run(1500, () => { const n = ['molly', 'ciggy'].filter(id => watching(r.cat(id))).length; most = Math.max(most, n); if (n && !was) watches++; was = n > 0; });
  assert.equal(most, 1); assert.ok(watches >= 2, `${watches} watches in 1500 s`);
});
test('snowwatch: it stops at once when the snow stops, and never starts at level 0, under Reduce motion, in calm/quiet, or for a cat who is asleep, held or engaged', () => {
  const r = rig({ level: 1 });
  r.put('molly', 600); r.put('ciggy', 1200);
  const who = () => ['molly', 'ciggy'].map(r.cat).find(watching);
  assert.ok(r.until(() => who(), 400));
  const c = who();
  r.snow(0); r.run(0.5);
  assert.equal(c.eng, null); assert.ok(Number.isFinite(c.dur));
  const never = (name, setup, level = 1, secs = 600) => {
    const q = rig({ level });
    q.put('molly', 600); q.put('ciggy', 1200);
    setup(q);
    let n = 0;
    q.run(secs, () => { if (['molly', 'ciggy'].some(id => watching(q.cat(id)))) n++; });
    assert.equal(n, 0, name + ' watched ' + n);
  };
  never('level 0', () => {}, 0);
  never('reduce motion', q => q.brain.setReduceMotion(true));
  never('quiet', q => q.brain.toggleQuiet());
  never('asleep', q => { for (const id of ['molly', 'ciggy']) q.put(id, 600, 'sleep'); }, 1, 300);
  never('engaged', q => { for (const id of ['molly', 'ciggy']) q.cat(id).eng = { kind: 'treat', t0: q.now(), partner: null, max: Infinity }; }, 1, 300);
  never('held', q => { q.cat('ciggy').hidden = true; q.brain.input({ type: 'grab', id: 'molly' }); }, 1, 300);
});
test('snowwatch: she follows a window that moves under her and falls like anyone if it goes', () => {
  const q = rig({ level: 1, seed: 11 });
  q.putOn('molly', 400, 2); q.cat('ciggy').hidden = true;
  assert.ok(q.until(() => watching(q.cat('molly')), 600), 'she watches from the window');
  const x0 = q.cat('molly').x;
  q.world([win(2, 220, 500, 720, 800), TALL]); q.run(0.5);
  assert.ok(watching(q.cat('molly')) && Math.abs(q.cat('molly').x - (x0 + 20)) < 1e-6, `followed: ${q.cat('molly').x} vs ${x0 + 20}`);
  q.world([TALL]); q.run(0.5);
  assert.equal(q.cat('molly').eng, null); assert.ok(['fall', 'jump', 'stand', 'sit', 'loaf'].includes(q.cat('molly').state));
  assert.deepEqual(inv(q), []);
});
test('snowwatch: a watch is not a cuddle partner and a treat (level 3) takes her over', () => {
  const r = rig({ level: 1, parts: null });
  r.put('molly', 600); r.put('ciggy', 1500);
  const who = () => ['molly', 'ciggy'].map(r.cat).find(watching);
  assert.ok(r.until(() => who(), 600));
  const c = who();
  assert.deepEqual(r.brain.part('treat').give(), { ok: true });
  r.run(2, () => assert.deepEqual(inv(r), []));
  assert.ok(!watching(c), `she is on ${c.eng?.kind}`);
});
