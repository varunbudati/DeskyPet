// More cats, geometry half: each cat's own size (settings.cats.<id>.size, 0.7..1.3) reaches the brain's
// geometry (spawn, floors, ledges, walk speed, cuddle gap, away exit/enter, steering) and the metrics the
// three looks anchor on. Size 1 must change nothing (tools/check-pixels.sh compare stays identical).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { SIZE, CAT_SIZE, SIZE_STEP, catSize, catScale, normalizeSettings } from '../src/renderer/logic/settings.mjs';
import { metrics } from '../src/renderer/logic/metrics.mjs';
import { sizePatch } from '../src/renderer/app/status.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const WALK_SPEED = 20;   // brain.mjs: px/s per unit of pixel scale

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
function rig({ displays = [A], windows = [], settings = {}, seed = 7 } = {}) {
  let clock = 100, wall = 5000;
  const brain = createBrain({ now: () => clock, wall: () => wall, random: seeded(seed), partRandom: seeded(seed + 500), cats: starters, snowing: () => 0 });   // no snow: the run is the same in every season
  brain.setSettings({ activity: 'playful', ...settings });
  brain.setWorld({ windows, displays });
  let frame = null;
  const run = (seconds, each) => { for (let t = 0; t < seconds - 1e-9; t += 0.05) { clock += 0.05; wall += 0.05; frame = brain.tick(); if (each) each(frame); } return frame; };
  const until = (pred, max = 60) => { for (let t = 0; t < max; t += 0.05) { if (pred()) return true; run(0.05); } return pred(); };
  return { brain, run, until, cat: id => brain.cats.get(id), floor: id => brain.world.floors.find(f => f.id === id) };
}
const hw = (size, k) => 18 * catScale(size, k);
const stand = (c, x, y, surface) => Object.assign(c, { x, y, surface, state: 'stand', dur: 1e9, t0: 1e9, data: {} });

test('catSize: clamps 0.7-1.3, steps 0.05, rejects "1.3", NaN, Infinity, drops 1', () => {
  const k = v => catSize({ cats: { m: { size: v } } }, 'm');
  assert.equal(k(2), 1.3); assert.equal(k(0.1), 0.7); assert.equal(k(-5), 0.7);
  assert.equal(k(1.12), 1.1); assert.equal(k(1.13), 1.15); assert.equal(k(0.83), 0.85);
  assert.equal(k('1.3'), 1); assert.equal(k(NaN), 1); assert.equal(k(Infinity), 1); assert.equal(k(-Infinity), 1);
  assert.equal(k(null), 1); assert.equal(k(undefined), 1); assert.equal(k({}), 1);
  assert.equal(catSize({}, 'm'), 1); assert.equal(catSize(undefined, 'm'), 1); assert.equal(catSize({ cats: {} }, 'm'), 1);
  assert.equal(SIZE_STEP, 0.05); assert.deepEqual([CAT_SIZE.min, CAT_SIZE.max, CAT_SIZE.default], [0.7, 1.3, 1]);
  // normalizeSettings: 1 is not stored, bad values vanish, good ones stay, other keys of the entry are kept
  const s = normalizeSettings({ cats: { a: { size: 1 }, b: { size: '1.3' }, c: { size: NaN }, d: { size: Infinity }, e: { size: 1.3, shown: false }, f: { size: 0.9 }, g: { size: 5 } } });
  for (const id of ['a', 'b', 'c', 'd']) assert.deepEqual(s.cats[id], {}, id);
  assert.deepEqual(s.cats.e, { shown: false, size: 1.3 }); assert.equal(s.cats.f.size, 0.9); assert.equal(s.cats.g.size, 1.3);
  assert.deepEqual(normalizeSettings(normalizeSettings({ cats: { e: { size: 1.3 } } })), normalizeSettings({ cats: { e: { size: 1.3 } } }), 'idempotent');
});

test('sizePatch: sets a size, keeps the rest of the entry, 1 removes the key', () => {
  const st = { cats: { molly: { collar: '#ff0000', size: 1.2 } } };
  assert.deepEqual(sizePatch(st, 'molly', 0.7), { cats: { molly: { collar: '#ff0000', size: 0.7 } } });
  assert.deepEqual(sizePatch(st, 'molly', 1), { cats: { molly: { collar: '#ff0000' } } });
  assert.deepEqual(sizePatch({}, 'ciggy', 1.3), { cats: { ciggy: { size: 1.3 } } });
  assert.deepEqual(sizePatch({}, 'ciggy', 9), { cats: { ciggy: { size: 1.3 } } });
  assert.deepEqual(sizePatch({}, 'ciggy', 'x'), { cats: { ciggy: {} } });
});

test('catScale: eighths rounding for pixel and 3D, photo height scales', () => {
  for (const size of ['S', 'M', 'L']) assert.equal(catScale(size, 1), SIZE[size].scale, 'factor 1 is exactly the global scale');
  assert.equal(catScale('M'), 3);
  assert.equal(catScale('M', 1.3), 3.875);                 // 3.9 -> 3.875
  assert.equal(catScale('M', 0.85), 2.5);                  // 2.55 -> 2.5
  assert.equal(catScale('S', 0.7), 1.375);                 // 1.4 -> 1.375
  assert.equal(catScale('L', 1.3), 5.25);                  // 5.2 -> 5.25
  for (const size of ['S', 'M', 'L']) for (let k = 0.7; k <= 1.3001; k += 0.05) assert.equal(catScale(size, k) * 8, Math.round(catScale(size, k) * 8));
  assert.equal(catScale('XL', 1), 3, 'unknown size is M');
  const molly = starters.find(c => c.id === 'molly');
  const base = metrics('photo', molly, 'stand', 'M', 0, 1).height;
  assert.ok(base > 0);
  assert.equal(metrics('photo', molly, 'stand', 'M', 0).height, base, 'no factor = 1');
  assert.ok(Math.abs(metrics('photo', molly, 'stand', 'M', 0, 1.3).height - base * 1.3) < 1e-9);
  assert.ok(Math.abs(metrics('photo', molly, 'stand', 'L', 0, 0.7).height - base * 1.33 * 0.7) < 1e-9);
});

test('overlay/metrics: anchors and height scale with factor in all three looks', () => {
  const molly = starters.find(c => c.id === 'molly');
  for (const look of ['pixel', 'photo', '3d']) for (const pose of ['stand', 'climb', 'held', 'fall']) for (const size of ['S', 'M', 'L']) {
    const m1 = metrics(look, molly, pose, size, 0, 1), m0 = metrics(look, molly, pose, size, 0);
    assert.deepEqual(m0, m1, `${look} ${pose} ${size}: factor 1 changes nothing`);
    for (const k of [0.7, 0.85, 1.15, 1.3]) {
      const m = metrics(look, molly, pose, size, 0, k);
      const ratio = look === 'photo' ? k : catScale(size, k) / SIZE[size].scale;
      assert.ok(Math.abs(m.height - m1.height * ratio) < 1e-6, `${look} ${pose} ${size} ${k} height`);
      assert.ok(Math.abs(m.anchorY - m1.anchorY * ratio) < 1e-6, `${look} ${pose} ${size} ${k} anchor`);
    }
  }
  // The overlay draws with the same numbers: its source passes catScale / sz.photo * k and sizes the combined cuddle by the larger factor.
  const src = fs.readFileSync(new URL('../src/renderer/overlay.mjs', import.meta.url), 'utf8');
  assert.match(src, /scale = catScale\(settings\.size, k\)/);
  assert.match(src, /photoFactor: sz\.photo \* k/);
  assert.match(src, /photoFactor: sz\.photo \* Math\.max\(catSize\(settings, a\.id\), catSize\(settings, b\.id\)\)/, 'cuddle picture: larger of the two, as the brain spaces by');
  assert.doesNotMatch(src, /sz\.scale/, 'no draw path ignores the cat\'s own size');
});

test('brain: floor bounds, walk speed and spawn follow each cat\'s size', () => {
  const cats = { molly: { size: 1.3 }, ciggy: { size: 0.7 } };
  const r = rig({ settings: { cats } });
  const f = r.floor(1), m = r.cat('molly'), c = r.cat('ciggy');
  for (const x of [m.x]) assert.ok(x >= f.x0 + hw('M', 1.3) - 1e-9 && x <= f.x1 - hw('M', 1.3) + 1e-9, 'spawn inside the floor by her own half width');
  // floor bounds: pushed against the edges, a resting cat is held by her own half width
  stand(m, f.x1 - 1, f.y, { type: 'floor', id: 1 }); stand(c, f.x1 - 1, f.y, { type: 'floor', id: 1 });
  r.run(0.1);
  assert.ok(Math.abs(m.x - (f.x1 - hw('M', 1.3))) < 1e-6, `big cat ${m.x}`);
  assert.ok(Math.abs(c.x - (f.x1 - hw('M', 0.7))) < 1e-6, `small cat ${c.x}`);
  // walk speed
  r.brain.setSettings({ cats: { molly: { size: 1.3 }, ciggy: { size: 0.7 } }, activity: 'playful' });
  for (const [cat, k] of [[m, 1.3], [c, 0.7]]) {
    stand(cat, 300, f.y, { type: 'floor', id: 1 });
    Object.assign(cat, { state: 'walk', dur: 0, data: { target: 1500, next: null } });
  }
  r.run(2);
  const dm = m.x - 300, dc = c.x - 300;
  assert.ok(Math.abs(dm - WALK_SPEED * catScale('M', 1.3) * 2) < 2, `big walked ${dm}`);
  assert.ok(Math.abs(dc - WALK_SPEED * catScale('M', 0.7) * 2) < 2, `small walked ${dc}`);
  assert.ok(dm > dc * 1.8);
  // spawn: a settings change before first world also spaces by half width
  const r2 = rig({ settings: { cats: { molly: { size: 1.3 }, ciggy: { size: 1.3 } } } });
  for (const id of ['molly', 'ciggy']) assert.ok(r2.cat(id).x >= r2.floor(1).x0 + hw('M', 1.3));
});

test('brain: two sizes cuddle at max half width * 1.2', () => {
  const big = hw('M', 1.3), small = hw('M', 0.7);
  for (const [mover, other] of [['ciggy', 'molly'], ['molly', 'ciggy']]) {
    const r = rig({ settings: { activity: 'calm', cats: { molly: { size: 1.3 }, ciggy: { size: 0.7 } } } });
    const f = r.floor(1), a = r.cat(mover), b = r.cat(other);
    let gap = null;
    for (let i = 0; i < 400 && gap === null; i++) {
      Object.assign(a, { state: 'sit', dur: 0.05, x: 900, y: f.y, surface: { type: 'floor', id: 1 }, t0: 0 });
      Object.assign(b, { state: 'sit', dur: 600, x: 1000, y: f.y, surface: { type: 'floor', id: 1 }, t0: 0 });
      r.run(2);
      if (a.state === 'cuddle' && a.data.partner === other) gap = Math.abs(a.x - b.x);
    }
    assert.ok(gap !== null, mover + ' cuddles');
    assert.ok(gap >= Math.max(big, small) * 1.2 - 0.5, `gap ${gap} >= ${(Math.max(big, small) * 1.2).toFixed(1)}`);
    // and the approach target is the same rule: the larger half width, whichever cat walks
    assert.ok(Math.abs(gap - Math.max(big, small) * 1.6) < 3, `approach ${gap}`);
  }
  // spaced() in the walk-to-a-spot rule: the photo look's combined cuddle picture is sized by the larger factor (overlay test above)
});

test('brain: 1.3x cat on a narrow ledge stays put (no walk off)', () => {
  // The window hangs over the screen edge: only 100 px of its top is visible, less than 2 * half width of a 1.3x cat (139.5).
  const W = { id: 9, left: 1820, top: 600, right: 2020, bottom: 1000 };
  const mk = size => {
    const r = rig({ windows: [W], settings: { cats: { molly: { size }, ciggy: { shown: false } } } });
    const l = r.brain.world.ledges.find(x => x.id === 9);
    assert.ok(l && l.x1 - l.x0 < 139.5 && l.x1 - l.x0 >= 40, 'the narrow piece is a ledge');
    const m = r.cat('molly');
    stand(m, 1870, 600, { type: 'ledge', id: 9, offset: 50 });
    return { r, m, l };
  };
  const { r, m, l } = mk(1.3);
  Object.assign(m, { state: 'walk', dur: 0, data: { target: 5, next: null } });   // an offset past the ledge's left end
  r.run(3);
  assert.equal(m.surface.type, 'ledge', 'a walk target past the end does not take her off a ledge she does not fit on');
  assert.ok(m.x >= l.x0 - 1e-6 && m.x <= l.x1 + 1e-6);
  m.state = 'stand'; m.dur = 1; m.t0 = 0; m.data = {};
  // she may hop down on purpose, but she never falls; while she is up there she stays on the visible edge
  r.run(40, f => {
    const c = f.cats.find(k => k.id === 'molly');
    assert.notEqual(c.state, 'fall', 'never falls off');
    if (m.surface.type === 'ledge') assert.ok(c.x >= l.x0 - 1e-6 && c.x <= l.x1 + 1e-6, 'x ' + c.x);
  });
});

test('brain: size change on a ledge / while climbing re-anchors', () => {
  const W = { id: 9, left: 600, top: 600, right: 1400, bottom: 1000 };
  const r = rig({ windows: [W], settings: { cats: { ciggy: { shown: false } } } });
  const m = r.cat('molly'), f = r.floor(1);
  // on a floor next to the edge: growing re-clamps her by the NEW half width
  stand(m, f.x1 - hw('M', 1), f.y, { type: 'floor', id: 1 });
  r.run(0.1);
  r.brain.setSettings({ cats: { molly: { size: 1.3 }, ciggy: { shown: false } } });
  r.run(0.1);
  assert.ok(Math.abs(m.x - (f.x1 - hw('M', 1.3))) < 1e-6, `floor re-clamp ${m.x}`);
  // on a ledge: she stays up there, at the window top, and shrinking again keeps her attached
  stand(m, 700, 600, { type: 'ledge', id: 9, offset: 100 });
  r.run(0.1);
  r.brain.setSettings({ cats: { molly: { size: 0.7 }, ciggy: { shown: false } } });
  const fr = r.run(0.1);
  assert.equal(m.surface.type, 'ledge'); assert.equal(m.y, 600);
  assert.ok(fr.cats.some(c => c.id === 'molly' && c.y === 600));
  // while climbing: the top-out test uses her height in the climb pose, so a bigger cat tops out sooner
  const top = size => {
    const rr = rig({ windows: [W], settings: { cats: { molly: { size }, ciggy: { shown: false } } } });
    const c = rr.cat('molly');
    Object.assign(c, { x: W.left, y: 900, surface: { type: 'air' }, state: 'climb', dur: 0, t0: 1e9, data: { id: 9, side: 'left', offset: 100 } });
    let n = 0; while (rr.cat('molly').state === 'climb' && n++ < 400) rr.run(0.05);
    return n;
  };
  assert.ok(top(1.3) < top(0.7), 'height-based top-out follows her size');
  // size changed mid-climb: she keeps climbing and lands on the ledge
  const rc = rig({ windows: [W], settings: { cats: { ciggy: { shown: false } } } });
  const c = rc.cat('molly');
  Object.assign(c, { x: W.left, y: 900, surface: { type: 'air' }, state: 'climb', dur: 0, t0: 1e9, data: { id: 9, side: 'left', offset: 100 } });
  rc.run(0.5);
  rc.brain.setSettings({ cats: { molly: { size: 1.3 }, ciggy: { shown: false } } });
  assert.ok(rc.until(() => c.surface.type === 'ledge', 20), 'lands on the window');
  assert.equal(c.y, 600);
});

test('brain: away exit and return use the cat\'s own half width (1.3x and 0.7x)', () => {
  const r = rig({ settings: { cats: { molly: { size: 1.3 }, ciggy: { size: 0.7 } } } });
  const f = r.floor(1), m = r.cat('molly'), c = r.cat('ciggy');
  stand(m, 200, f.y, { type: 'floor', id: 1 }); stand(c, 1700, f.y, { type: 'floor', id: 1 });
  r.brain.setAway(true);
  // each is out of sight only when her own half width * 1.6 is past the edge
  let mMax = Infinity, cMax = -Infinity;
  assert.ok(r.until(() => { if (!m.gone) mMax = Math.min(mMax, m.x); if (!c.gone) cMax = Math.max(cMax, c.x); return r.brain.away; }, 60));
  const e = { x0: A.bounds.x, x1: A.bounds.x + A.bounds.width };   // the screen's edges (brain screenEdges), not the work area
  assert.ok(mMax <= e.x0 - 0.0 && mMax > e.x0 - hw('M', 1.3) * 1.6 - 5, `big cat last seen at ${mMax}`);
  assert.ok(cMax >= e.x1 && cMax < e.x1 + hw('M', 0.7) * 1.6 + 5, `small cat last seen at ${cMax}`);
  assert.ok(m.x < e.x0 - hw('M', 1.3) * 1.6 + 1e-6 || m.gone);
  // return: each strolls in from beyond the edge by her own half width and stops inside the floor by her own
  r.brain.setAway(false);
  let firstM = null, firstC = null;
  assert.ok(r.until(() => {
    if (!m.gone && firstM === null) firstM = m.x;
    if (!c.gone && firstC === null) firstC = c.x;
    return !m.gone && !c.gone && !m.enter && !c.enter;
  }, 60));
  assert.ok(Math.abs(firstM - (e.x0 - hw('M', 1.3) * 1.6)) < 8 || Math.abs(firstM - (e.x1 + hw('M', 1.3) * 1.6)) < 8, `big entered at ${firstM}`);
  assert.ok(Math.abs(firstC - (e.x0 - hw('M', 0.7) * 1.6)) < 8 || Math.abs(firstC - (e.x1 + hw('M', 0.7) * 1.6)) < 8, `small entered at ${firstC}`);
  assert.ok(m.x >= f.x0 + hw('M', 1.3) - 1e-6 && m.x <= f.x1 - hw('M', 1.3) + 1e-6);
  assert.ok(c.x >= f.x0 + hw('M', 0.7) - 1e-6 && c.x <= f.x1 - hw('M', 0.7) + 1e-6);
});

test('brain: steering a 1.3x cat clamps at the screen edge by her half width', () => {
  const r = rig({ settings: { cats: { molly: { size: 1.3 }, ciggy: { shown: false } } } });
  const f = r.floor(1), m = r.cat('molly');
  stand(m, 1700, f.y, { type: 'floor', id: 1 });
  r.brain.steer('molly');
  r.brain.steerInput({ down: ['right'], pressed: [] });
  r.run(15);
  assert.ok(Math.abs(m.x - (f.x1 - hw('M', 1.3))) < 1.5, `stopped at ${m.x}, edge ${f.x1 - hw('M', 1.3)}`);
  assert.ok(m.x <= f.x1 - hw('M', 1.3) + 1e-6);
  r.brain.steerInput({ down: ['left'], pressed: [] });
  r.run(60);
  assert.ok(Math.abs(m.x - (f.x0 + hw('M', 1.3))) < 1.5, `left stop at ${m.x}`);
  // the small one goes closer to the edge than the big one
  const r2 = rig({ settings: { cats: { molly: { size: 0.7 }, ciggy: { shown: false } } } });
  const m2 = r2.cat('molly'); stand(m2, 1700, f.y, { type: 'floor', id: 1 });
  r2.brain.steer('molly'); r2.brain.steerInput({ down: ['right'], pressed: [] }); r2.run(15);
  assert.ok(m2.x > m.x - 0 && Math.abs(m2.x - (f.x1 - hw('M', 0.7))) < 1.5 || m2.x > 1700);
});

test('size 1 and no size give identical brain runs', () => {
  const run = cats => { const r = rig({ settings: { cats } }); r.run(30); return [...r.brain.cats.values()].map(c => [c.id, c.x, c.y, c.state]); };
  assert.deepEqual(run({}), run({ molly: { size: 1 }, ciggy: { size: 1 } }));
});

test('settings: a cat removed and adopted again starts at 1x (the size goes with her entry)', () => {
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const i = main.indexOf("'cats:removeUser'");
  assert.ok(i > 0);
  const body = main.slice(i, i + 500);
  assert.match(body, /settings\.cats && id in settings\.cats/);
  assert.match(body, /const \{ \[id\]: _drop, \.\.\.rest \} = settings\.cats/, 'the whole entry (size included) is dropped');
  // and what is left in settings after dropping an entry has no size for that id
  const after = normalizeSettings({ cats: { domino: { size: 1.3 } } });
  const { domino: _d, ...rest } = after.cats;
  assert.equal(catSize({ cats: rest }, 'domino'), 1);
});
