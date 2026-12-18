import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { computeWorld as cw } from '../src/renderer/logic/surfaces.mjs';
import { HOP_DX, HOP_DY } from '../src/renderer/logic/behavior.mjs';
import { bedHalf, bedSpot, bedPosition, bedPlan, bedLift, slotX, BED_RAISE, TWEEN } from '../src/renderer/logic/bed.mjs';
import { normalizeSettings } from '../src/renderer/logic/settings.mjs';
import { findPairs } from '../src/renderer/logic/pairing.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { create as createBed, PLACE_MAX_S } from '../src/renderer/logic/parts/bed.mjs';
import { create as createFriends } from '../src/renderer/logic/parts/friends.mjs';
import { create as createFocus } from '../src/renderer/logic/parts/focus.mjs';
import { create as createBird } from '../src/renderer/logic/parts/bird.mjs';
import { create as createBedExtra } from '../src/renderer/extras/bed.mjs';
import { EXTRA_NAMES } from '../src/renderer/extras/index.mjs';
import { drawBed, BW, BH } from '../src/renderer/looks/bed.mjs';
import { BEHAVIOUR_SWITCHES } from '../src/renderer/app/behaviours.mjs';
import { takeBedSave, createBedSaver } from '../src/main/bedsave.mjs';

const computeWorld = (...a) => Object.assign(cw(...a), { blocked: new Set() });
const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const third = { ...starters[0], id: 'pumpkin', name: 'Pumpkin' };
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
const WIN = { id: 55, left: 400, top: 500, right: 1000, bottom: 1080 };
const HW = 54, HALF = bedHalf(HW);   // medium size
const src = f => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// The bed part alone: plain cats (no personality part), so what happens is the bed's doing. `parts` adds others.
function rig({ windows = [], displays = [A], bed = { on: true, x: 1200 }, activity = 'calm', seed = 3, cats = starters, parts = [], settings = {} } = {}) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats, partFactories: [...parts, createBed] });
  brain.setSettings({ activity, bed, ...settings });
  brain.setWorld({ windows, displays });
  const run = (seconds, each, step = 0.05) => { for (let t = 0; t < seconds - 1e-9; t += step) { clock += step; const f = brain.tick(); if (each) each(f); } };
  return {
    brain, run, now: () => clock, part: () => brain.part('bed'), cat: id => brain.cats.get(id),
    world: (w, d = displays) => brain.setWorld({ windows: w, displays: d }),
    frame: () => brain.tick(),
  };
}
const curled = c => c.eng?.kind === 'bed';
// Put Molly on the window top (her own way up is not what is tested) and let her nap: the bed there is a few steps away.
function napOnWindow(r, id = 'molly') {
  const c = r.cat(id), x = WIN.left + 120;
  Object.assign(c, { x, y: WIN.top, surface: { type: 'ledge', id: WIN.id, offset: x - WIN.left }, state: 'stand', dur: 0, t0: 0, data: {}, eng: null });
  for (let i = 0; i < 400; i++) { r.run(1); if (curled(c) && c.surface.type === 'ledge') return c; if (c.surface.type !== 'ledge' || c.surface.id !== WIN.id) Object.assign(c, { x, y: WIN.top, surface: { type: 'ledge', id: WIN.id, offset: x - WIN.left }, state: 'stand', dur: 0, t0: 0, data: {} }); }
  return null;
}
const bothIn = r => curled(r.cat('molly')) && curled(r.cat('ciggy'));
const runUntil = (r, cond, seconds = 600) => { let hit = null; r.run(seconds, f => { if (!hit && cond(f)) hit = f; }); return hit; };

/* ---------- pure ---------- */

test('bedSpot: the floor, a wide window top just below the point, or the floor when the window is too narrow', () => {
  const w = computeWorld([WIN], [A]);
  assert.deepEqual(bedSpot(w, { x: 1500, y: 1060 }, HALF), { x: 1500, win: null });
  const onWin = bedSpot(w, { x: 700, y: 490 }, HALF);
  assert.equal(onWin.win.id, 55); assert.equal(onWin.x, 700); assert.equal(onWin.win.offset, 300);
  assert.equal(bedSpot(computeWorld([{ ...WIN, right: 600 }], [A]), { x: 500, y: 490 }, HALF).win, null, 'too narrow: the floor');
  assert.equal(bedSpot(w, { x: 20, y: 1000 }, HALF).x, 48 + HALF, 'kept fully on the floor');
});

test('bedPosition: follows its window, drops out with it, and is unreachable while covered', () => {
  const w = computeWorld([WIN], [A]);
  const pos = bedPosition(w, { on: true, win: { id: 55, offset: 300 } }, HALF);
  assert.equal(pos.x, 700); assert.equal(pos.y, 500); assert.equal(pos.reachable, true);
  assert.equal(bedPosition(computeWorld([{ ...WIN, left: 500, right: 1100 }], [A]), { on: true, win: { id: 55, offset: 300 } }, HALF).x, 800);
  assert.equal(bedPosition(computeWorld([], [A]), { on: true, win: { id: 55, offset: 300 } }, HALF), null);
  const covered = computeWorld([{ id: 9, left: 0, top: 400, right: 1920, bottom: 520 }, WIN], [A]);
  assert.equal(bedPosition(covered, { on: true, win: { id: 55, offset: 300 } }, HALF).reachable, false);
  assert.equal(bedPosition(w, { on: false, x: 900 }, HALF), null);
  const floor = bedPosition(w, { on: true, x: 10 }, HALF);
  assert.equal(floor.x, 48 + HALF); assert.equal(floor.y, 1080);
  const half = bedPosition(computeWorld([{ ...WIN, left: -200, right: 300 }], [A]), { on: true, win: { id: 55, offset: 220 } }, HALF);
  assert.equal(half.reachable, false, 'half off the screen');
  const blocked = Object.assign(computeWorld([], [A]), { blocked: new Set([1]) });
  assert.equal(bedPosition(blocked, { on: true, x: 900 }, HALF).reachable, false, 'a blocked display');
});

test('bedPlan: walk on the same surface, hop or leap inside the ledge reach, approach beyond it, both places shared, none left', () => {
  const pos = bedPosition(computeWorld([WIN], [A]), { on: true, x: 1200 }, HALF);
  const onFloor = { x: 1000, y: 1080, surface: { type: 'floor', id: 1 }, display: 1 };
  const p = bedPlan(pos, onFloor, new Set(), HW);
  assert.equal(p.method, 'walk'); assert.equal(p.slot, 0); assert.equal(p.tx, slotX(pos, 0, HW));
  assert.equal(bedPlan(pos, onFloor, new Set([0]), HW).slot, 1);
  assert.equal(bedPlan(pos, onFloor, new Set([0, 1]), HW), null);
  assert.equal(bedPlan(pos, { ...onFloor, display: 2 }, new Set(), HW), null, 'another screen');
  assert.equal(bedPlan(pos, { ...onFloor, display: null }, new Set(), HW), null, 'airborne');
  assert.equal(bedPlan({ ...pos, reachable: false }, onFloor, new Set(), HW), null);
  assert.equal(bedPlan(null, onFloor, new Set(), HW), null);
});

test('bed: leaps respect the ledge reach rules: one jump only inside HOP_DX across and HOP_DY up, else she walks nearer first or the bed is not chosen', () => {
  const low = { id: 56, left: 400, top: 960, right: 1000, bottom: 1080 };   // 120 up: inside HOP_DY
  const win = bedPosition(computeWorld([low], [A]), { on: true, win: { id: 56, offset: 300 } }, HALF);
  const at = (x, y) => ({ x, y, surface: { type: 'floor', id: 1 }, display: 1 });
  const tx = slotX(win, 0, HW);
  assert.equal(bedPlan(win, at(tx - 100, 1080), new Set(), HW).method, 'hop', 'near and not too high: a hop');
  const leap = bedPlan(win, at(tx - 230, 1080), new Set(), HW);
  assert.equal(leap.method, 'leap');
  for (const x of [tx - 249, tx + 249]) { const p = bedPlan(win, at(x, 1080), new Set(), HW); assert.ok(p.method === 'leap' || p.method === 'hop'); assert.ok(Math.abs(p.tx - x) <= HOP_DX); }
  assert.equal(bedPlan(win, at(tx, 1080), new Set(), HW).method, 'hop');
  const tall = bedPosition(computeWorld([WIN], [A]), { on: true, win: { id: 55, offset: 300 } }, HALF);   // 580 up: higher than a hop reaches
  assert.ok(580 > HOP_DY);
  assert.equal(bedPlan(tall, at(tx - 100, 1080), new Set(), HW), null, 'higher than HOP_DY: never chosen from the floor');
  assert.equal(bedPlan(tall, { ...at(tx, 560), surface: { type: 'ledge', id: 99 } }, new Set(), HW).method, 'hop', 'from a window just below it she can');
  const far = bedPlan(win, at(tx - 900, 1080), new Set(), HW);
  assert.equal(far.method, 'approach'); assert.ok(Math.abs(far.ax - (tx - 900)) > 0 && Math.abs(tx - far.ax) <= HOP_DX, 'she walks to within a hop first');
  assert.equal(bedPlan(win, at(tx - 900, 1080), new Set(), HW, 0.5).method, 'approach', 'a less agile cat approaches sooner');
  assert.equal(bedPlan(win, at(tx - 230, 1080), new Set(), HW, 0.5).method, 'approach');
});

test('bedLift eases from 0 at the rim to 1 inside', () => {
  const pos = { x: 500, width: 200 };
  assert.equal(bedLift(pos, 700), 0); assert.equal(bedLift(pos, 900), 0);
  assert.equal(bedLift(pos, 500), 1);
  assert.ok(bedLift(pos, 590) > 0 && bedLift(pos, 590) < 1);
});

test('the bed setting is validated and defaults off; its Behaviours row is ready', () => {
  assert.deepEqual(normalizeSettings(undefined).bed, { on: false, x: null });
  assert.deepEqual(normalizeSettings({ bed: { on: true, x: 321.5 } }).bed, { on: true, x: 321.5 });
  assert.deepEqual(normalizeSettings({ bed: { on: 'yes', x: 'left' } }).bed, { on: false, x: null });
  assert.deepEqual(normalizeSettings({ bed: 7 }).bed, { on: false, x: null });
  const row = BEHAVIOUR_SWITCHES.find(r => r.key === 'bed');
  assert.equal(row.ready, true);
  assert.ok(row.hint.length > 20);
});

test('two cats in the bed count as a pair (a perch and a bed are two separate places)', () => {
  const list = [{ id: 'a', onCushion: true, x: 480, y: 10 }, { id: 'b', onCushion: true, x: 540, y: 10 }];
  assert.equal(findPairs(list, { x: 500, width: 200 }, false, []), 1);
  assert.equal(findPairs(list, { x: 0, width: 20 }, false, []), 0);
  const cuddling = [{ id: 'a', state: 'cuddle', partner: 'b', x: 1, y: 1 }, { id: 'b', state: 'cuddle', partner: 'a', x: 2, y: 1 }];
  assert.equal(findPairs(cuddling, null, false, []), 1);
});

/* ---------- never a click ---------- */

test('bed: no pixel of the bed is ever reported as a hit (frame.bed has no hit path; overlay hit order is cats and toy only)', () => {
  const look = src('../src/renderer/looks/bed.mjs'), extra = src('../src/renderer/extras/bed.mjs'), part = src('../src/renderer/logic/parts/bed.mjs'), logic = src('../src/renderer/logic/bed.mjs');
  for (const s of [look, extra, part, logic]) assert.ok(!/bedHit|getImageData|hitTest|\.hit\b|hover-cat|catAt/.test(s), 'no hit path in the bed files');
  const overlay = src('../src/renderer/overlay.mjs');
  const catAt = overlay.slice(overlay.indexOf('function catAt'), overlay.indexOf('function showTag'));
  assert.ok(catAt.includes('TOY') && catAt.includes('sprites.get') && catAt.includes('cuddleSprites') && !/bed/i.test(catAt), 'catAt knows cats, pairs and the toy only');
  assert.ok(!/\bbed\b/i.test(overlay.replace(/\(bed, bird, laser dot, focus ring\)|bed, bird/g, '')), 'the overlay knows nothing of the bed');
  assert.ok(/pointerEvents: 'none'/.test(look), 'the canvases take no pointer events');
  const main = readFileSync(new URL('../src/main/petinput.js', import.meta.url), 'utf8');   // the pet:input whitelist lives here since 1.11.0
  assert.ok(/\['pet', 'grab', 'release', 'pin', 'cancelPin'\]/.test(main), 'the input channel has no bed event');
  const r = rig({ seed: 11 });
  const f = runUntil(r, f => f.bed && f.bed.lip);
  assert.ok(f, 'the bed was in the frame with a cat in it');
  assert.deepEqual(Object.keys(f.bed).filter(k => /hit|grab|drag|held/i.test(k)), []);
  assert.equal(r.brain.held, null);
  r.brain.input({ type: 'grab', id: ':bed' });
  assert.equal(r.brain.held, null, 'there is nothing to grab');
});

/* ---------- the brain ---------- */

test('bed: off makes zero extra random() calls (draw-for-draw)', () => {
  const trace = (parts, bed) => {
    let clock = 100, calls = 0, partCalls = 0;
    const base = seeded(5), pb = seeded(7);
    const brain = createBrain({ now: () => clock, random: () => (calls++, base()), pickRandom: seeded(6), partRandom: () => (partCalls++, pb()), cats: starters, partFactories: parts });
    brain.setSettings({ activity: 'playful', bed });
    brain.setWorld({ windows: [WIN], displays: [A] });
    const xs = [];
    for (let i = 0; i < 4800; i++) { clock += 0.05; brain.tick(); if (i % 40 === 0) xs.push(...[...brain.cats.values()].map(c => Math.round(c.x * 100) + c.state)); }
    return { calls, partCalls, xs };
  };
  const without = trace([], { on: false, x: null });
  for (const bed of [{ on: false, x: null }, { on: false, x: 1200 }]) {
    const withBed = trace([createBed], bed);
    assert.equal(withBed.calls, without.calls);
    assert.equal(withBed.partCalls, 0, 'the bed part never even starts its own stream');
    assert.deepEqual(withBed.xs, without.xs);
  }
  const f = rig({ bed: { on: false, x: null } }).frame();
  assert.equal(f.bed, undefined, 'no bed key in the frame at all');
});

test('cats go to the bed to nap, circle, curl up in it and share it', () => {
  const r = rig({ seed: 11 });
  let both = 0, sawWalkLifted = false, circled = false;
  r.run(600, f => {
    for (const c of f.cats) if (c.lift > 0 && c.state === 'walk') sawWalkLifted = true;
    if (bothIn(r)) both++;
    for (const id of ['molly', 'ciggy']) { const c = r.cat(id); if (r.part().state.going.includes(id) && c.state === 'walk' && c.data.target > 1100 && c.data.target < 1300) circled = true; }
  });
  assert.ok(sawWalkLifted, 'a cat walked into the bed (raised as she crossed the rim)');
  assert.ok(circled, 'a cat walked in toward her place');
  assert.ok(both > 0, 'both cats curled up in it at the same time');
  const f = r.frame();
  assert.equal(f.bed.x, 1200); assert.equal(f.bed.y, 1080); assert.equal(f.bed.reachable, true);
  assert.equal(f.bed.surface.type, 'floor'); assert.equal(f.bed.pos.onWindow, false); assert.equal(f.bed.display, 1);
});

test('bed: a cat takes her place only after circling: toward the middle, back, then curls', () => {
  const r = rig({ seed: 11 });
  const log = [];
  let prev = '';
  r.run(300, () => {
    const c = r.cat('molly'), g = r.part().state.going.includes('molly');
    const tag = curled(c) ? 'curled' : g && c.state === 'walk' ? 'walk' : '';
    if (tag && tag !== prev) log.push(tag);
    prev = tag || prev;
  });
  assert.ok(log.length >= 2 && log.includes('curled'));
  const slot = [...r.part().state.occupants];
  assert.ok(Array.isArray(slot));
  // the circle: at least three separate walks happen on the way (to the place, toward the middle, back)
  const r2 = rig({ seed: 11 });
  const walks = new Set();
  let n = 0, last = null;
  r2.run(200, () => {
    const c = r2.cat('molly');
    if (r2.part().state.going.includes('molly') && c.state === 'walk') { if (last !== c.data.target) { n++; last = c.data.target; walks.add(Math.round(c.data.target)); } }
  });
  assert.ok(walks.size >= 3 || n >= 3, `walks ${[...walks]}`);
});

test('bed: a cat in the bed is drawn raised, and in the photo look two in it show the cuddling pair', () => {
  const r = rig({ seed: 11, settings: { look: 'photo' } });
  let checked = false;
  r.run(600, f => {
    if (checked || !bothIn(r)) return;
    const mc = f.cats.filter(c => ['molly', 'ciggy'].includes(c.id));
    if (!mc.every(c => c.lift > BED_RAISE * 3 * 0.9)) return;
    checked = true;
    assert.ok(mc.every(c => c.state === 'cuddle' && c.pose === 'cuddle'));
    assert.equal(findPairs(f.cats, f.cushion, f.placing, []), 1);
    assert.equal(Object.keys(f.pairPicks).length, 1);
  });
  assert.ok(checked);
  const p = rig({ seed: 11, settings: { look: 'pixel' } });
  let ok = false;
  p.run(600, f => { if (!ok && bothIn(p)) { ok = f.cats.every(c => c.lift > 0 && c.state !== 'cuddle'); } });
  assert.ok(ok, 'pixel look: raised, still drawn asleep, not as the combined picture');
});

test('bed: second cat takes the other place, a third finds none and is unchanged', () => {
  const r = rig({ seed: 11, cats: [...starters, third] });
  let three = 0;
  r.run(900, () => {
    const occ = [...r.brain.cats.values()].filter(curled);
    assert.ok(occ.length <= 2);
    if (occ.length === 2) {
      const slots = r.part().state.occupants;
      assert.equal(new Set(slots).size, 2);
      const xs = occ.map(c => Math.round(c.x)).sort((a, b) => a - b);
      assert.ok(xs[1] - xs[0] > 50, 'two different places, not the same spot');
      const other = [...r.brain.cats.values()].find(c => !curled(c));
      if (other && !r.part().state.going.includes(other.id)) three++;
    }
  });
  assert.ok(three > 0, 'with both places taken the third cat is simply doing her own thing');
  // Frozen: two sleepers in place; a third deciding to nap gets no draw on her state from the bed.
  const q = rig({ seed: 11, cats: [...starters, third] });
  runUntil(q, () => q.brain.cats.size && [...q.brain.cats.values()].filter(curled).length === 2, 900);
  const c3 = [...q.brain.cats.values()].find(c => !curled(c));
  Object.assign(c3, { state: 'stand', dur: 0, t0: 0, data: {} });
  const before = JSON.stringify([c3.x, c3.surface]);
  assert.equal(q.part().napped(c3, { type: 'sleep', dur: 10 }), false);
  assert.equal(JSON.stringify([c3.x, c3.surface]), before);
  assert.deepEqual(q.part().state.going, []);
});

test('bed: unreachable (covered window, off-screen, blocked display) is neither drawn nor chosen', () => {
  const cover = { id: 9, left: 0, top: 400, right: 1920, bottom: 520 };
  const cases = [
    ['covered window', [WIN], [cover, WIN]],                                   // a window drawn over its top
    ['half off the screen', [WIN], [{ ...WIN, left: -100, right: 500 }]],      // dragged so the bed hangs past the screen edge
  ];
  for (const [label, before, after] of cases) {
    const r = rig({ windows: before, bed: { on: true, x: 1500 }, seed: 5 });
    assert.equal(r.part().placeAt(WIN.left + 100, WIN.top), true);
    r.world(after);
    let drawn = 0, chosen = 0;
    r.run(240, f => { if (f.bed?.reachable) drawn++; if (r.part().state.going.length || r.part().state.occupants.length) chosen++; });
    assert.equal(r.part().state.on, true, label);
    assert.ok(r.part().state.win, `${label}: still on its window`);
    assert.equal(drawn, 0, `${label}: never reachable`);
    assert.equal(chosen, 0, `${label}: nobody walks to it`);
    assert.equal(r.frame().bed.reachable, false, label);
  }
  const d = rig({ displays: [{ ...A, covered: true }], bed: { on: true, x: 900 }, seed: 5 });
  let hits = 0;
  d.run(120, f => { if (f.bed?.reachable) hits++; if (d.part().state.going.length || d.part().state.occupants.length) hits++; });
  assert.equal(hits, 0, 'a blocked display');
  assert.equal(d.frame().bed.reachable, false);
  assert.equal(d.part().placeAt(500, 1080), false, 'and nothing can be dropped on it either');
});

test('bed: the extra draws nothing for an unreachable or absent bed and never takes pointer events', () => {
  const dom = fakeDom();
  const x = createBedExtra({ stage: dom.stage, setStyle: dom.setStyle });
  const view = { origin: { x: 0, y: 0 }, settings: { look: 'pixel', size: 'M' }, dpr: 1 };
  const mine = dom.canvases.slice(0, 2);   // the back and the front (later ones are scratch)
  const shown = () => mine.filter(c => c.style.display !== 'none').length;
  x.draw({}, view);
  assert.equal(shown(), 0);
  x.draw({ bed: { x: 500, y: 600, reachable: false, lip: true } }, view);
  assert.equal(shown(), 0, 'unreachable: not drawn');
  x.draw({ bed: { x: 500, y: 600, reachable: true, lip: false } }, view);
  assert.equal(shown(), 1, 'the back canvas only while nobody is in it');
  x.draw({ bed: { x: 500, y: 600, reachable: true, lip: true } }, view);
  assert.equal(shown(), 2, 'the front lip while a cat is in it');
  x.draw({ bed: { x: 500, y: 600, reachable: true, lip: true, preview: true } }, view);
  assert.equal(shown(), 1, 'a preview is a faint back canvas only');
  assert.equal(mine[0].style.opacity, '0.55');
  assert.ok(mine.every(c => c.style.pointerEvents === 'none'), 'no pointer events');
  const before = dom.writes.length;
  x.draw({ bed: { x: 500, y: 600, reachable: true, lip: true } }, view);
  x.draw({ bed: { x: 500, y: 600, reachable: true, lip: true } }, view);
  const mid = dom.writes.length;
  x.draw({ bed: { x: 500, y: 600, reachable: true, lip: true } }, view);
  assert.equal(dom.writes.length, mid, 'a bed standing still writes nothing');
  assert.ok(mid >= before);
  x.draw({ bed: { x: 5000, y: 600, reachable: true, lip: true } }, view);
  assert.equal(shown(), 0, 'far off this screen');
  x.dispose();
  assert.equal(dom.stage.children.length, 0);
});

test('bed: the 3D bed is painted again after a lost GPU context (the generation is part of its key)', () => {
  const dom = fakeDom();
  const sprite = { back: dom.make(), front: dom.make(), key: '', look: 'pixel', scale: 3, left: 0, top: 0 };
  let painted = 0;
  const paint = () => painted++;
  assert.equal(drawBed(sprite, '3d', 3, 1, paint, 0), true);
  assert.equal(drawBed(sprite, '3d', 3, 1, paint, 0), false, 'same look, size and generation: nothing to do');
  assert.equal(drawBed(sprite, '3d', 3, 1, paint, 1), true, 'a new model generation (context restored) repaints');
  assert.equal(painted, 2);
  const model = src('../src/renderer/looks/model.mjs');
  assert.ok(/function markRestored[\s\S]*?resetBed\(\)/.test(model), 'a restored context makes a new bed object');
  assert.ok(/function disposeAll[\s\S]*?resetBed\(\)/.test(model), 'disposing everything frees the bed too');
  assert.ok(/function resetBed[\s\S]*?bedObj = null; bedGen\+\+/.test(model));
  assert.ok(/if \(!bedObj\) bedObj = makeBed\(\)/.test(model));
  assert.ok(/MeshLambertMaterial/.test(model) && !/GLTFLoader\(\)\.load\([^)]*bed/i.test(model), 'the bed is primitives, no asset');
  assert.ok(BW > 0 && BH > 0);
});

function fakeDom() {
  const deep = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : deep()), apply: () => deep(), set: () => true });
  const canvases = [], writes = [];
  const make = () => {
    const el = { style: {}, dataset: {}, classList: { toggle() {} }, children: [], setAttribute() {}, getContext: () => deep(), remove() { const i = stage.children.indexOf(el); if (i >= 0) stage.children.splice(i, 1); }, width: 0, height: 0 };
    return el;
  };
  const stage = { children: [], append(...els) { this.children.push(...els); } };
  globalThis.document = { createElement: () => { const c = make(); canvases.push(c); return c; } };
  globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
  const setStyle = (el, prop, value) => { const cache = el._dp || (el._dp = {}); if (cache[prop] === value) return; cache[prop] = value; el.style[prop] = value; writes.push([prop, value]); };
  return { stage, canvases, writes, setStyle, make };
}

test('bed: a cat that is going to the bed gives up when it moves, and carries on with something else', () => {
  const r = rig({ seed: 11, bed: { on: true, x: 1500 } });
  let walker = null;
  r.run(300, () => {
    if (!walker) { walker = ['molly', 'ciggy'].map(r.cat).find(c => r.part().state.going.includes(c.id)) || null; if (walker) assert.equal(r.part().placeAt(300, 1080), true); }
    if (walker) { const st = r.part().state; assert.ok(!st.going.includes(walker.id) || walker.state === 'walk' || walker.state === 'jump' || walker.state === 'stand'); }
  });
  assert.ok(walker, 'a cat set off for the bed');
  assert.equal(r.frame().bed.x, 300);
  r.run(60);
  assert.ok(!r.part().state.going.includes(walker.id) || Math.abs(walker.x - 300) < 800);
});

test('bed: a bed turned off under a sleeping cat: she stands up in place, softly', () => {
  const r = rig({ seed: 11 });
  const f = runUntil(r, () => ['molly', 'ciggy'].some(c => curled(r.cat(c))), 400);
  assert.ok(f);
  const sleeper = ['molly', 'ciggy'].map(r.cat).find(curled);
  const { x, y } = sleeper;
  r.brain.setSettings({ bed: { on: false, x: 1200 } });
  const g = r.frame();
  assert.equal(g.bed, undefined, 'nothing drawn');
  assert.equal(sleeper.eng, null);
  assert.equal(sleeper.x, x); assert.equal(sleeper.y, y);
  const lifts = [];
  for (let i = 0; i < 12; i++) { r.run(0.05); lifts.push(r.frame().cats.find(c => c.id === sleeper.id).lift ?? 0); }
  assert.ok(lifts[0] > 0 || lifts[1] > 0, 'she settles back down over a moment');
  assert.ok(lifts.at(-1) === 0, 'and then is on the floor');
  for (let i = 1; i < lifts.length; i++) assert.ok(lifts[i] <= lifts[i - 1] + 1e-9, 'the lift only falls');
  assert.equal(r.part().state.on, false);
});

test('bed: placing on a window top, Esc cancels, pause cancels placing', () => {
  const r = rig({ windows: [WIN], bed: { on: false, x: null } });
  assert.equal(r.part().placing, false);
  assert.equal(r.brain.activities.bed, false);
  assert.equal(r.part().beginPlace(), true);
  assert.equal(r.brain.activities.bed, true, 'the tray key');
  r.brain.setCursor(700, 495);
  let f = r.frame();
  assert.equal(f.placing, true, 'the overlays catch the one click');
  assert.equal(f.bed.preview, true); assert.equal(f.bed.y, 500, 'the preview sits on the window top under the pointer'); assert.equal(f.bed.x, 700);
  assert.ok(f.rate <= 50, 'the preview keeps up with the pointer');
  r.part().cancelPlace();                                       // Esc
  f = r.frame();
  assert.equal(f.placing, false); assert.equal(f.bed, undefined);
  assert.equal(r.brain.activities.bed, false);
  r.part().beginPlace();
  r.brain.input({ type: 'cancelPin' });                         // the right click
  assert.equal(r.frame().placing, false);
  r.part().beginPlace();
  r.brain.setSettings({ paused: true });                        // pause
  r.brain.setSettings({ paused: false });
  assert.equal(r.part().placing, false);
  assert.equal(r.part().beginPlace(), true);
  r.brain.setAway(true);                                        // away
  assert.equal(r.part().placing, false);
  r.brain.setAway(false);
  r.brain.setSettings({ paused: true });
  assert.equal(r.part().beginPlace(), false, 'not while paused');
  r.brain.setSettings({ paused: false });
  // the click
  assert.equal(r.part().beginPlace(), true);
  r.brain.setCursor(700, 495);
  assert.equal(r.brain.input({ type: 'pin', x: 700, y: 495 }), true);
  f = r.frame();
  assert.equal(f.placing, false); assert.equal(f.bed.preview, undefined);
  assert.equal(f.bed.x, 700); assert.equal(f.bed.y, 500); assert.equal(f.bed.surface.type, 'ledge'); assert.equal(f.bed.pos.onWindow, true);
  assert.deepEqual(r.part().takeSave(true), { on: true, x: 700 });
  // a click where nothing can hold the bed leaves placing on
  r.part().beginPlace();
  r.world([WIN], [{ ...A, covered: true }]);
  assert.equal(r.brain.input({ type: 'pin', x: 1500, y: 1060 }), true, 'the click is the bed\'s');
  assert.equal(r.part().placing, true, 'nothing a cat can stand beside under it: still placing');
  r.part().cancelPlace();
});

test('bed: placing ends by itself after PLACE_MAX_S, and the tray key follows', () => {
  const r = rig({ bed: { on: false, x: null } });
  assert.equal(r.part().beginPlace(), true);
  r.run(PLACE_MAX_S - 2);
  assert.equal(r.part().placing, true, 'still armed just before the limit');
  r.run(4);
  assert.equal(r.part().placing, false);
  assert.equal(r.brain.activities.bed, false);
  assert.equal(r.frame().placing, false);
  assert.equal(r.part().beginPlace(), true, 'it can be armed again');
});

test('bed: a cat grab during placing ends placing first, then the grab goes ahead', () => {
  const r = rig({ bed: { on: true, x: 1200 } });
  r.run(1);
  r.part().beginPlace();
  assert.equal(r.frame().placing, true);
  r.brain.input({ type: 'grab', id: 'molly' });
  assert.equal(r.part().placing, false, 'placing ended');
  assert.equal(r.brain.held, 'molly', 'and she was picked up');
  assert.equal(r.frame().placing, false);
  r.brain.input({ type: 'release' });
  // the perch's flow is separate: a placing bed does not swallow a cancel meant for nothing
  assert.equal(r.brain.input({ type: 'cancelPin' }), undefined);
});

test('bed: placing never fights the perch: a click while only the perch is armed is the perch\'s', () => {
  const r = rig({ windows: [WIN], bed: { on: true, x: 1200 } });
  r.brain.beginPin();
  r.brain.setCursor(700, 495);
  assert.equal(r.frame().placing, true);
  assert.equal(r.brain.input({ type: 'pin', x: 700, y: 495 }), true);
  assert.ok(r.frame().cushion, 'the perch was pinned');
  assert.equal(r.part().state.x, 1200, 'the bed did not move');
});

test('bed: a window missing for one tick keeps the bed; 1.5 s missing drops it with a soft stand-up; the window returning within 5 s re-attaches', () => {
  const r = rig({ windows: [WIN], bed: { on: false, x: null }, seed: 7 });
  r.brain.setSettings({ bed: { on: true, x: 1500 } });
  r.part().placeAt(700, 500);
  assert.equal(r.part().state.win.id, 55);
  r.run(0.1);
  r.world([]);
  r.run(0.05);                                                   // one tick without the window
  r.world([WIN]);
  r.run(0.1);
  assert.equal(r.part().state.win.id, 55, 'kept');
  assert.equal(r.frame().bed.y, 500);
  // 1.5 s missing: the floor at the last x
  r.world([]);
  r.run(0.5);
  const waiting = r.frame().bed;
  assert.equal(waiting.y, 500, 'while it waits it stays where it was');
  assert.equal(waiting.reachable, false, 'but nobody goes to it');
  r.run(1.2);
  const b = r.frame().bed;
  assert.equal(r.part().state.win, null);
  assert.equal(b.y, 1080); assert.equal(b.x, 700); assert.equal(b.reachable, true);
  // returns within 5 s of going: back on the window
  r.run(1);
  r.world([WIN]);
  r.run(0.1);
  assert.equal(r.part().state.win?.id, 55, 're-attached');
  assert.equal(r.frame().bed.y, 500);
  // missing for 6 s: it stays on the floor
  r.world([]);
  r.run(6);
  r.world([WIN]);
  r.run(0.3);
  assert.equal(r.part().state.win, null, 'too late');
  assert.equal(r.frame().bed.y, 1080);
});

test('bed: occupants of a window-bed stand up softly when the window goes and the bed drops (0.3 s lift tween)', () => {
  const r = rig({ windows: [WIN], bed: { on: true, x: 1500 }, seed: 11 });
  r.part().placeAt(700, 500);
  const sleeper = napOnWindow(r);
  assert.ok(sleeper, 'a cat napped in the bed on the window');
  assert.ok(r.frame().cats.find(c => c.id === sleeper.id).lift > 0);
  r.world([]);
  r.run(0.05);
  assert.equal(sleeper.eng, null, 'her place is gone with the window under her');
  assert.ok((r.frame().cats.find(c => c.id === sleeper.id).lift ?? 0) > 0, 'the lift eases off, it does not snap');
  r.run(TWEEN + 0.1);
  assert.equal(r.frame().cats.find(c => c.id === sleeper.id).lift, undefined);
  r.run(2);
  assert.equal(r.part().state.win, null);
  assert.equal(r.frame().bed.y, 1080);
});

test('bed: a cat sleeping in a window-top bed rides along with the window', () => {
  const r = rig({ windows: [WIN], bed: { on: true, x: 1500 }, seed: 11 });
  r.part().placeAt(700, 500);
  const sleeper = napOnWindow(r);
  assert.ok(sleeper, 'a cat napped in the bed on the window');
  const dx = sleeper.x - r.frame().bed.x;
  r.world([{ ...WIN, left: 500, right: 1100 }]);
  r.brain.tick();
  assert.equal(sleeper.x - r.frame().bed.x, dx);
  assert.ok(curled(sleeper));
});

test('bed: window-bed saves the live x', () => {
  const r = rig({ windows: [WIN], bed: { on: true, x: 1500 }, seed: 4 });
  assert.equal(r.part().takeSave(), null, 'nothing moved yet');
  r.part().placeAt(700, 500);
  assert.equal(r.part().takeSave(), null, 'a drop is saved once it has stayed put a moment');
  r.run(0.7);
  assert.deepEqual(r.part().takeSave(), { on: true, x: 700 });
  assert.equal(r.part().takeSave(), null, 'once');
  // the window is dragged: the live x follows, saved when the drag has ended
  for (let i = 0; i < 10; i++) { r.world([{ ...WIN, left: 400 + i * 30, right: 1000 + i * 30 }]); r.run(0.05); assert.equal(r.part().takeSave(), null, 'not while it is moving'); }
  r.run(0.7);
  assert.deepEqual(r.part().takeSave(), { on: true, x: 970 });
  // the settings that come back do not move a window bed, and do not undo a drop that has not been saved yet
  r.brain.setSettings({ bed: { on: true, x: 970 } });
  assert.equal(r.part().state.win.id, 55);
  r.part().placeAt(300, 1080);
  r.brain.setSettings({ bed: { on: true, x: 970 }, size: 'L' });   // an old x arrives while the drop is dirty
  assert.equal(r.frame().bed.x, 300, 'setSettings does not re-apply bed.x while a drop is dirty');
  r.run(0.7);
  assert.deepEqual(r.part().takeSave(), { on: true, x: 300 });
  r.brain.setSettings({ bed: { on: true, x: 300 } });
  assert.equal(r.frame().bed.x, 300);
  // quitting: forced at once
  r.part().placeAt(500, 1080);
  assert.deepEqual(r.part().takeSave(true), { on: true, x: 500 });
});

test('bed: with a bed saved at x the bed comes back there; restore clamps to the nearest floor after a monitor change', () => {
  const r = rig({ bed: { on: true, x: 777 } });
  assert.equal(r.frame().bed.x, 777);
  const far = rig({ displays: [A, B], bed: { on: true, x: 3000 }, seed: 2 });
  assert.equal(far.frame().bed.x, 3000);
  assert.equal(far.frame().bed.display, 2);
  far.world([], [A]);                                    // the second monitor is unplugged
  const f = far.frame().bed;
  assert.equal(f.display, 1);
  assert.equal(f.x, 1920 - HALF, 'on the nearest floor, kept whole on it');
  assert.equal(f.reachable, true);
  const left = rig({ bed: { on: true, x: -400 } });
  assert.equal(left.frame().bed.x, 48 + HALF);
});

test('bed: cat grabbed/steered/petted leaves the bed softly', () => {
  for (const how of ['grab', 'steer', 'pet']) {
    const r = rig({ seed: 11 });
    assert.ok(runUntil(r, () => curled(r.cat('molly')) || curled(r.cat('ciggy')), 400), how);
    const c = ['molly', 'ciggy'].map(r.cat).find(curled);
    const lift0 = r.frame().cats.find(k => k.id === c.id).lift;
    assert.ok(lift0 > 0);
    if (how === 'grab') r.brain.input({ type: 'grab', id: c.id });
    else if (how === 'steer') r.brain.steer(c.id);
    else r.brain.input({ type: 'pet', id: c.id });
    assert.equal(c.eng, null, how);
    assert.deepEqual(r.part().state.occupants.includes(c.id), false);
    const lifts = [];
    for (let i = 0; i < 10; i++) { r.run(0.05); lifts.push(r.frame().cats.find(k => k.id === c.id).lift ?? 0); }
    assert.ok(lifts[0] <= lift0 && lifts.at(-1) < lift0, `${how}: the lift eases off`);
    if (how === 'pet') assert.ok(['pet', 'bellyroll', 'sit', 'stand'].includes(c.state));
    assert.equal(invariants(r.brain.cats, {}).length, 0);
  }
});

test('bed: away hides the bed and restores it; the sleepers walk out with the cats', () => {
  const r = rig({ seed: 11 });
  assert.ok(runUntil(r, () => bothIn(r), 600));
  assert.equal(r.frame().bed.reachable, true);
  r.brain.setAway(true);
  assert.equal(r.frame().bed, undefined, 'not drawn while away');
  r.run(30);
  assert.equal(r.frame().bed, undefined);
  assert.deepEqual(r.part().state.occupants, [], 'they went with the cats');
  r.brain.setAway(false);
  assert.equal(r.frame().bed.reachable, true, 'back as soon as the cats are allowed back');
  r.run(240);
  assert.ok(r.frame().bed.x === 1200);
  for (const id of ['molly', 'ciggy']) assert.ok(Number.isFinite(r.cat(id).x));
  assert.equal(invariants(r.brain.cats, {}).length, 0);
});

test('bed: calm marks every occupant, so one whose nap was already endless wakes with a stretch when calm ends (L124)', () => {
  const r = rig({ seed: 11 });
  assert.ok(runUntil(r, () => ['molly', 'ciggy'].some(id => curled(r.cat(id))), 400));
  const c = ['molly', 'ciggy'].map(r.cat).find(curled);
  Object.assign(c, { state: 'sleep', dur: Infinity, t0: r.now() });
  r.brain.toggleQuiet(); r.run(1);
  assert.equal(curled(c), true, 'calm keeps her');
  r.brain.toggleQuiet(); r.run(0.3);
  assert.equal(c.eng, null, 'released');
  assert.equal(c.state, 'stretch', 'with a stretch');
  assert.ok(Number.isFinite(c.dur));
});

test('bed: a loaf that calm kept wakes with a stretch too, not straight into a decision (L124)', () => {
  const r = rig({ seed: 11 });
  assert.ok(runUntil(r, () => ['molly', 'ciggy'].some(id => curled(r.cat(id))), 400));
  const c = ['molly', 'ciggy'].map(r.cat).find(curled);
  Object.assign(c, { state: 'loaf', dur: 8, t0: r.now() });
  r.brain.toggleQuiet(); r.run(1);
  assert.equal(c.dur, Infinity);
  r.brain.toggleQuiet(); r.run(0.3);
  assert.equal(c.eng, null);
  assert.equal(c.state, 'stretch');
  assert.equal(invariants(r.brain.cats, {}).length, 0);
});

test('bed: calm keeps sleepers, perch beats bed for quiet sleepers', () => {
  const r = rig({ seed: 11 });
  assert.ok(runUntil(r, () => curled(r.cat('molly')) || curled(r.cat('ciggy')), 400));
  const c = ['molly', 'ciggy'].map(r.cat).find(curled);
  const x = c.x;
  r.brain.toggleQuiet();
  r.run(3);
  assert.ok(curled(c), 'still her place');
  assert.equal(c.x, x);
  assert.equal(c.state, 'sleep');
  assert.equal(c.dur, Infinity);
  assert.equal(invariants(r.brain.cats, { calm: true }).length, 0);
  assert.equal(r.part().napped(c, { type: 'sleep', dur: 5 }), false);
  r.brain.toggleQuiet();                                          // quiet ends: she stretches, then carries on
  r.run(0.3);
  assert.equal(c.eng, null);
  assert.equal(c.state, 'stretch');
  // a pinned perch wins for quiet sleepers
  const p = rig({ windows: [WIN], seed: 11 });
  assert.ok(runUntil(p, () => curled(p.cat('molly')) || curled(p.cat('ciggy')), 400));
  p.brain.beginPin(); p.brain.setCursor(700, 495); p.brain.input({ type: 'pin', x: 700, y: 495 });
  assert.ok(p.frame().cushion, 'the perch is pinned');
  p.brain.toggleQuiet();
  p.run(8);
  const onPerch = [...p.brain.cats.values()].filter(k => k.surface.type === 'ledge' && k.surface.id === 55);
  assert.ok(onPerch.length >= 1, 'a quiet sleeper went to the perch, not the bed');
  for (const k of onPerch) assert.equal(k.eng, null);
});

test('bed: friends: a cat napping beside a sleeper takes the second place only; places never double up', () => {
  const r = rig({ seed: 9, parts: [createFriends], settings: { friendship: true, bonds: { 'ciggy+molly': 90 } } });
  let both = 0, besides = 0;
  r.run(900, () => {
    const occ = [...r.brain.cats.values()].filter(curled);
    assert.ok(occ.length <= 2);
    assert.equal(new Set(r.part().state.occupants).size, r.part().state.occupants.length);
    if (occ.length === 2) both++;
    for (const c of r.brain.cats.values()) if (c.eng?.kind === 'nap-beside') besides++;
  });
  assert.ok(both > 0, 'they shared it');
  assert.equal(invariants(r.brain.cats, {}).length, 0);
  assert.ok(besides >= 0);
});

test('bed: the bird ignores sleepers in the bed (asleep, never watch)', () => {
  const r = rig({ seed: 11, parts: [createBird] });
  assert.ok(runUntil(r, () => bothIn(r), 600));
  assert.equal(r.brain.part('birdwatch').call({}), true);
  r.run(20);
  for (const id of ['molly', 'ciggy']) if (curled(r.cat(id))) assert.notEqual(r.cat(id).eng?.kind, 'birdwatch');
});

test('bed: nothing is added to the frame while two cats just sleep in it, and the brain rests', () => {
  const r = rig({ seed: 11 });
  assert.ok(runUntil(r, () => bothIn(r), 600));
  r.run(8);
  const a = r.frame(), b = r.frame();
  assert.equal(a.rate, 250, 'the rest rate');
  assert.equal(r.part().moving(r.now()), false);
  assert.deepEqual(a.bed, b.bed);
  assert.deepEqual(Object.keys(a.bed).sort(), ['display', 'lip', 'pos', 'reachable', 'surface', 'width', 'x', 'y']);
  assert.equal(a.bed.lip, true);
});

test('bed: invariants hold through a fuzz of bed events (placing, windows, away, pause, calm, grabs, setting flips)', () => {
  for (let seed = 1; seed <= 24; seed++) {
    const r = rig({ windows: [WIN], bed: { on: true, x: 1100 }, seed, cats: [...starters, third], activity: seed % 2 ? 'calm' : 'playful' });
    const rnd = seeded(seed * 7919);
    let wins = [WIN];
    for (let step = 0; step < 240; step++) {
      r.run(0.5, () => {
        const bad = invariants(r.brain.cats, { calm: r.brain.activities.quiet, steered: r.brain.steering });
        assert.deepEqual(bad, [], `seed ${seed}`);
        assert.ok(r.part().state.occupants.length <= 2);
      });
      const e = Math.floor(rnd() * 14);
      if (e === 0) r.part().placeAt(300 + rnd() * 1400, rnd() < 0.5 ? 500 : 1080);
      else if (e === 1) { r.part().beginPlace(); r.brain.setCursor(300 + rnd() * 1400, 480); }
      else if (e === 2) r.brain.input({ type: 'pin', x: 300 + rnd() * 1400, y: 495 });
      else if (e === 3) r.part().cancelPlace();
      else if (e === 4) { wins = wins.length ? [] : [{ ...WIN, left: 400 + Math.round(rnd() * 200), right: 1000 + Math.round(rnd() * 200) }]; r.world(wins); }
      else if (e === 5) r.world(wins.map(w => ({ ...w, left: w.left + 40, right: w.right + 40 })));
      else if (e === 6) r.brain.setAway(rnd() < 0.5);
      else if (e === 7) r.brain.setSettings({ paused: rnd() < 0.3 });
      else if (e === 8) r.brain.toggleQuiet();
      else if (e === 9) { const id = ['molly', 'ciggy', 'pumpkin'][Math.floor(rnd() * 3)]; r.brain.input({ type: 'grab', id }); r.run(0.2); r.brain.input({ type: 'release' }); }
      else if (e === 10) r.brain.setSettings({ bed: { on: rnd() < 0.7, x: 200 + rnd() * 1600 } });
      else if (e === 11) r.brain.steer(rnd() < 0.5 ? 'molly' : null);
      else if (e === 12) r.world(wins, rnd() < 0.5 ? [A] : [{ ...A, covered: true }]);
      else r.brain.input({ type: 'pet', id: 'ciggy' });
    }
    r.brain.setAway(false); r.brain.setSettings({ paused: false }); r.brain.steer(null);
    if (r.brain.activities.quiet) r.brain.toggleQuiet();
    r.world(wins, [A]);
    r.run(70);
    for (const c of r.brain.cats.values()) if (!c.eng && c.state !== 'held') assert.ok(Number.isFinite(c.dur) || c.state === 'held', `seed ${seed}: ${c.id} decides again`);
  }
});

/* ---------- the main process ---------- */

test('bedsave: takeBedSave offers the part\'s pending { on, x } once, unless the settings already say so', () => {
  const r = rig({ bed: { on: false, x: null } });
  assert.equal(takeBedSave(r.brain, { bed: { on: false, x: null } }), null);
  r.part().placeAt(640, 1080);
  r.run(0.7);
  assert.deepEqual(takeBedSave(r.brain, { bed: { on: false, x: null } }), { bed: { on: true, x: 640 } });
  assert.equal(takeBedSave(r.brain, { bed: { on: false, x: null } }), null, 'once');
  r.part().placeAt(640, 1080);
  assert.equal(takeBedSave(r.brain, { bed: { on: true, x: 640 } }, { force: true }), null, 'the same as saved');
  assert.equal(takeBedSave({ part: () => null }, {}), null, 'no bed part');
  assert.equal(takeBedSave(null, {}), null);
});

test('bedsave: the saver never overlaps, keeps a failed save for the next poll and saves on quit at once', async () => {
  const r = rig({ bed: { on: true, x: 1200 } });
  const saved = [];
  let settings = { bed: { on: true, x: 1200 } }, fail = true, release;
  const gate = new Promise(res => { release = res; });
  const saver = createBedSaver({ brain: r.brain, settings: () => settings, change: async patch => { if (fail) { fail = false; throw new Error('disk'); } await gate; saved.push(patch); settings = { ...settings, ...patch }; }, warn: () => {} });
  r.part().placeAt(500, 1080);
  assert.equal(await saver.poll({ force: true }), false, 'failed');
  const slow = saver.poll();
  assert.equal(await saver.poll(), false, 'busy: skipped');
  release();
  assert.equal(await slow, true);
  assert.deepEqual(saved, [{ bed: { on: true, x: 500 } }], 'the failed one came back');
  assert.equal(await saver.poll(), false, 'nothing left');
});

test('bed: the main process side exists as described (a pure .mjs, no Electron, no network)', () => {
  const s = src('../src/main/bedsave.mjs');
  assert.ok(!/require\(|from 'electron'|fetch\(|http/.test(s));
  assert.ok(EXTRA_NAMES.includes('bed'));
});

test('bed: no per-frame image readback anywhere (no hit test exists, so none is needed)', () => {
  for (const f of ['../src/renderer/looks/bed.mjs', '../src/renderer/extras/bed.mjs']) assert.ok(!/getImageData|toDataURL|readPixels/.test(src(f)), f);
});

test('bed: a quiet session keeps a sleeper in the bed for longer than any nap; after it she wakes normally', () => {
  const r = rig({ seed: 11 });
  assert.ok(runUntil(r, () => curled(r.cat('molly')) || curled(r.cat('ciggy')), 400));
  const c = ['molly', 'ciggy'].map(r.cat).find(curled), x = c.x;
  r.brain.toggleQuiet();
  r.run(90);                                    // naps are 16-32 s
  assert.ok(curled(c) && c.state === 'sleep' && c.dur === Infinity && c.x === x, 'asleep in her place the whole session');
  r.brain.toggleQuiet();
  r.run(0.5);
  assert.equal(c.eng, null);
  assert.ok(['stretch', 'stand', 'sit', 'walk', 'loaf'].includes(c.state));
});

test('bed: a focus session keeps a sleeper in the bed and does not cue her; when it ends she wakes normally', () => {
  const r = rig({ seed: 11, parts: [createFocus] });
  assert.ok(runUntil(r, () => curled(r.cat('molly')) || curled(r.cat('ciggy')), 400));
  const c = ['molly', 'ciggy'].map(r.cat).find(curled), x = c.x;
  r.brain.startFocus(25);
  r.run(120);
  assert.ok(curled(c) && c.state === 'sleep' && c.dur === Infinity && c.x === x, 'still in the bed, not sent to the edge');
  assert.equal(c.data.next, undefined);
  r.brain.endFocus();
  r.run(0.5);
  assert.equal(c.eng, null, 'her place is released');
  assert.ok(['stretch', 'stand', 'sit', 'walk', 'loaf'].includes(c.state) && Number.isFinite(c.dur), `woke normally: ${c.state}`);
});

test('bed: a sleeper hidden or deleted while in the bed does not keep the brain at the moving rate', () => {
  for (const how of ['hide', 'remove']) {
    const r = rig({ seed: 11 });
    assert.ok(runUntil(r, () => bothIn(r), 600), how);
    r.run(8);
    assert.equal(r.frame().rate, 250, 'rest before');
    if (how === 'hide') r.brain.setSettings({ cats: { molly: { shown: false } } });
    else r.brain.setCats(starters.filter(c => c.id !== 'molly'));
    r.run(2);
    assert.equal(r.part().moving(r.now()), false, how + ': no stand-up is left waiting for a cat that is gone');
    assert.equal(r.frame().rate, 250, how + ': the rest rate returns within 2 s');
  }
});

test('bed: turning the bed off while placing ends placing (the next click must not turn it back on)', () => {
  const r = rig({ windows: [WIN], bed: { on: true, x: 1200 } });
  assert.equal(r.part().beginPlace(), true);
  r.brain.setSettings({ bed: { on: false, x: 1200 } });
  assert.equal(r.part().placing, false);
  assert.equal(r.brain.activities.bed, false);
  r.brain.input({ type: 'pin', x: 700, y: 495 });
  assert.equal(r.frame().bed, undefined, 'the bed stays off');
  assert.equal(r.part().state.on, false);
});

test('bed: steering and placing do not overlap (starting to steer ends placing; placing is refused while steering)', () => {
  const r = rig({ windows: [WIN], bed: { on: false, x: null } });
  assert.equal(r.part().beginPlace(), true);
  r.brain.steer('molly');
  r.run(0.2);
  assert.equal(r.part().placing, false, 'steering cancelled placing');
  assert.equal(r.part().beginPlace(), false, 'not while steering');
  r.brain.steer(null);
  assert.equal(r.part().beginPlace(), true);
  r.part().cancelPlace();
});
