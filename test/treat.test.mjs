// The treat (1.10.0): a biscuit the cats come to eat. A part (logic/parts/treat.mjs, engagement kind `treat`, level 3, transient, 40 s)
// and an overlay extra (extras/treat.mjs). These tests drive real brains (seeded), the treat part alone unless a row names more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createTreat } from '../src/renderer/logic/parts/treat.mjs';
import { create as createLaser } from '../src/renderer/logic/parts/laser.mjs';
import { catScale } from '../src/renderer/logic/settings.mjs';
import * as E from '../src/renderer/logic/engage.mjs';
import { PART_NAMES } from '../src/renderer/logic/parts/index.mjs';
import { EXTRA_NAMES } from '../src/renderer/extras/index.mjs';
import { create as createBiscuit } from '../src/renderer/extras/treat.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1920, y: 0, width: 2560, height: 1400 } };
const FLOOR = 1040;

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

// `parts` null = the whole registry. Cats sit where the test puts them (a long rest), so nothing wanders off by itself.
function rig({ windows = [], displays = [A], seed = 7, parts = [createTreat], settings = {} } = {}) {
  let clock = 100;
  const opts = { now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats: [...starters, { ...starters[0], id: 'pumpkin', name: 'Pumpkin' }] };
  const brain = createBrain(parts ? { ...opts, partFactories: parts } : opts);
  brain.setSettings({ activity: 'calm', cursorPlay: false, ...settings });
  let ws = windows, ds = displays;
  brain.setWorld({ windows: ws, displays: ds });
  const events = [];
  const part = () => brain.part('treat');
  part()?.listen(e => events.push({ ...e, at: clock, states: Object.fromEntries([...brain.cats.values()].map(c => [c.id, c.state])) }));
  const run = (s, each) => { for (let t = 0; t < s - 1e-9; t += 0.05) { clock += 0.05; const f = brain.tick(); each?.(f); } };
  const until = (pred, max = 30) => { for (let t = 0; t < max; t += 0.05) { if (pred()) return true; run(0.05); } return pred(); };
  const cat = id => brain.cats.get(id);
  const put = (id, x, display = 1, state = 'sit') => {
    const c = cat(id), f = brain.world.floors.find(g => g.id === display);
    Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state, t0: clock, dur: 9999, data: {}, eng: null });
    return c;
  };
  const putOn = (id, x, winId) => {
    const c = cat(id), w = brain.world.wins.get(winId);
    Object.assign(c, { x, y: w.top, surface: { type: 'ledge', id: winId, offset: x - w.left }, state: 'sit', t0: clock, dur: 9999, data: {}, eng: null });
    return c;
  };
  return {
    brain, run, until, cat, put, putOn, events, part, now: () => clock,
    world: (w = ws, d = ds) => { ws = w; ds = d; brain.setWorld({ windows: ws, displays: ds }); },
    get displays() { return ds; },
    treat: () => part().frame().treat,
  };
}
const engaged = c => c.eng?.kind === 'treat';
// Molly and Ciggy near the middle of display 1 (the treat lands in its middle 20 %); Pumpkin is not out.
const two = r => { r.brain.setSettings({ cats: { pumpkin: { shown: false } } }); r.put('molly', 700); r.put('ciggy', 1250); };
const give = r => { const g = r.part().give(); assert.deepEqual(g, { ok: true }); return g; };

/* ---------- the table ---------- */

test('treat: the engagement table says level 3, transient, 40 s, interruptible; reduce motion does not refuse it', () => {
  assert.equal(E.PRIORITY.treat, 3);
  assert.equal(E.CLASS.treat, 'transient');
  assert.equal(E.MAX.treat, 40);
  assert.equal(E.INTERRUPTIBLE.treat, true);
  assert.ok(!E.REDUCED_BLOCKED.has('treat'));
  assert.ok(PART_NAMES.includes('treat') && EXTRA_NAMES.includes('treat'), 'the part and its extra are in the registries');
});

/* ---------- landing ---------- */

test('treat: it lands on the floor of the display with the most cats out (x in the middle 20 %, y = the floor)', () => {
  const r = rig({ displays: [A, B] });
  r.brain.setSettings({ cats: {} });
  r.put('molly', 2400, 2); r.put('ciggy', 3300, 2); r.put('pumpkin', 400, 1);
  give(r);
  r.run(1);
  const t = r.treat(), f = r.brain.world.floors.find(g => g.id === 2);
  assert.ok(t, 'a treat is out');
  assert.equal(t.display, 2);
  assert.equal(t.y, f.y);
  const mid = (f.x0 + f.x1) / 2, w = f.x1 - f.x0;
  assert.ok(Math.abs(t.x - mid) <= w * 0.1, `x ${t.x} within the middle 20 % of ${f.x0}..${f.x1}`);
  assert.equal(t.bite, 0);
  assert.deepEqual(r.part().activities(), { treat: true });
  assert.equal(r.brain.activities.treat, true);
  assert.equal(r.brain.tick().treat.display, 2, 'the brain frame carries it');
});

test('treat: it drops from above and is at rest on the floor within half a second', () => {
  const r = rig();
  two(r); give(r);
  r.run(0.05);
  assert.ok(r.treat().y < FLOOR - 20, `still falling at ${r.treat().y}`);
  r.run(0.5);
  assert.equal(r.treat().y, FLOOR);
});

/* ---------- the cats come ---------- */

test('treat: floor cats walk to it and sniff; a cat on a window hops down first, but not under reduced motion', () => {
  const r = rig({ windows: [{ id: 'w', left: 200, top: 600, right: 800, bottom: 1000 }] });
  r.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  r.putOn('molly', 500, 'w'); r.put('ciggy', 1500);
  give(r);
  const seen = { molly: new Set(), ciggy: new Set() }, surfaces = new Set();
  r.until(() => { for (const id of ['molly', 'ciggy']) seen[id].add(r.cat(id).state); surfaces.add(r.cat('molly').surface.type); return r.cat('molly').state === 'sniff' && r.cat('ciggy').state === 'sniff'; }, 40);
  assert.ok(seen.ciggy.has('walk') && seen.ciggy.has('sniff'), [...seen.ciggy].join());
  assert.ok(seen.molly.has('jump'), 'Molly hopped down: ' + [...seen.molly].join());
  assert.ok(surfaces.has('ledge') && r.cat('molly').surface.type === 'floor', 'from the window to the floor');
  assert.ok(engaged(r.cat('molly')) && engaged(r.cat('ciggy')));
  assert.ok(Math.abs(r.cat('molly').x - r.treat().x) < 160 && Math.abs(r.cat('ciggy').x - r.treat().x) < 160, 'beside it');

  // reduced motion: the floor cat still comes, the window cat stays where she is (no hop down)
  const q = rig({ windows: [{ id: 'w', left: 200, top: 600, right: 800, bottom: 1000 }] });
  q.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  q.brain.setReduceMotion(true);
  q.putOn('molly', 500, 'w'); q.put('ciggy', 1500);
  give(q);
  let hopped = false;
  const ciggySeen = new Set();
  q.run(20, () => { ciggySeen.add(q.cat('ciggy').state); if (q.cat('molly').state === 'jump' || q.cat('molly').surface.type !== 'ledge') hopped = true; });
  assert.ok(!hopped, 'she did not hop down');
  assert.ok(ciggySeen.has('walk') && ciggySeen.has('sniff'), `the floor cat walked to it and reached the sniff: ${[...ciggySeen].join()}`);
  assert.ok(q.events.some(e => e.type === 'eaten') || engaged(q.cat('ciggy')), 'the floor cat came');
  assert.equal(q.cat('molly').surface.type, 'ledge', 'the window cat is still on her window');
});

/* ---------- eaten ---------- */

test('treat: it is eaten once: one eaten event, every cat that reached it is happy with hearts, then each decides again', () => {
  const r = rig();
  two(r); give(r);
  let hearts = 0;
  assert.ok(r.until(() => r.events.length > 0, 40), 'eaten');
  r.run(0.05, f => { hearts = Math.max(hearts, f.floaties.filter(x => x.ch === '❤').length); });
  const ev = r.events[0];
  assert.equal(ev.type, 'eaten');
  assert.equal(ev.states.molly, 'pet'); assert.equal(ev.states.ciggy, 'pet');
  assert.ok(hearts >= 3, `hearts ${hearts}`);
  assert.equal(r.treat(), null);
  assert.equal(r.part().activities().treat, false);
  r.run(30);
  assert.equal(r.events.filter(e => e.type === 'eaten').length, 1, 'once');
  assert.equal(r.events.length, 1, 'and no gone event after it');
  for (const c of r.brain.cats.values()) {
    assert.ok(!engaged(c), `${c.id} is free`);
    assert.ok(Number.isFinite(c.dur), `${c.id} dur ${c.dur}`);
  }
});

test('treat: the bite grows from 0 to 1 while it is eaten', () => {
  const r = rig();
  two(r); give(r);
  const bites = [];
  r.until(() => { const t = r.treat(); if (t) bites.push(t.bite); return r.events.length > 0; }, 40);
  assert.ok(bites.some(b => b > 0 && b < 1), 'partly eaten for a moment');
  assert.ok(bites.every((b, i) => i === 0 || b >= bites[i - 1]), 'never shrinks back');
});

/* ---------- it goes away ---------- */

const GONE = {
  pause: r => r.brain.setSettings({ paused: true }),
  hide: r => r.brain.setAway(true),
  presentation: r => r.brain.setAway(true, { instant: true }),
  'a blocked display': r => r.world([], r.displays.map(d => ({ ...d, covered: true }))),
};
for (const [why, fn] of Object.entries(GONE)) {
  test(`treat: ${why} removes it and releases the cats finite`, () => {
    const r = rig();
    two(r); give(r);
    r.run(1.5);
    assert.ok(r.treat() && engaged(r.cat('molly')), 'it is out and a cat is coming');
    fn(r);
    r.run(0.1);
    assert.equal(r.treat(), null, 'frame().treat is null');
    assert.equal(r.brain.tick().treat ?? null, null);
    assert.equal(r.part().activities().treat, false);
    assert.deepEqual(r.events.map(e => e.type), ['gone']);
    for (const c of r.brain.cats.values()) { assert.ok(!engaged(c), `${c.id} released`); assert.ok(Number.isFinite(c.dur), `${c.id} finite (${c.dur})`); }
    r.run(5);
    assert.equal(r.treat(), null, 'and it does not come back');
  });
}

test('treat: a re-invited cat gets the slot she had, not one further out (t1-02)', () => {
  const r = rig(); two(r); give(r);
  const both = () => engaged(r.cat('molly')) && engaged(r.cat('ciggy')) && r.cat('molly').state === 'sniff' && r.cat('ciggy').state === 'sniff';
  assert.ok(r.until(both, 15), 'both are sniffing');
  const first = [r.cat('molly').x, r.cat('ciggy').x].sort((a, b) => a - b);
  for (const id of ['molly', 'ciggy']) Object.assign(r.cat(id), { eng: null, state: 'sit', t0: r.now(), dur: 9999, data: {} });   // both lose it, as after a hop
  assert.ok(r.until(both, 15), 'both are invited again');
  const second = [r.cat('molly').x, r.cat('ciggy').x].sort((a, b) => a - b);
  for (let i = 0; i < 2; i++) assert.ok(Math.abs(second[i] - first[i]) < 8, `slot ${i}: ${second[i]}, first ${first[i]}`);
});

test('treat: three cats take three different slots, and a re-invited cat takes the free one', () => {
  const r = rig();
  r.put('molly', 700); r.put('ciggy', 1100); r.put('pumpkin', 1500);
  give(r);
  const ids = ['molly', 'ciggy', 'pumpkin'];
  const all = () => ids.every(id => engaged(r.cat(id)) && r.cat(id).state === 'sniff');
  assert.ok(r.until(all, 30), 'all three are sniffing');
  Object.assign(r.cat('ciggy'), { eng: null, state: 'sit', t0: r.now(), dur: 9999, data: {} });   // she loses it, as after a hop
  assert.ok(r.until(all, 30), 'she is invited again');
  const xs = ids.map(id => r.cat(id).x).sort((a, b) => a - b);
  const half = 18 * catScale(r.brain.settings?.size ?? 'M');   // one body-width of the default size
  for (let i = 1; i < 3; i++) assert.ok(xs[i] - xs[i - 1] >= half, `slots apart: ${xs.join()}`);
});

test('treat: quiet time and a laser session also remove it', () => {
  const r = rig({ parts: [createTreat, createLaser] });
  two(r); give(r); r.run(1);
  r.brain.toggleQuiet();
  r.run(0.1);
  assert.equal(r.treat(), null);
  const q = rig({ parts: [createTreat, createLaser] });
  two(q); give(q); q.run(1);
  q.brain.setCursor(900, FLOOR - 10);
  assert.equal(q.brain.part('laser').start(), false, 'a programmatic start is refused while a treat is out');
  q.run(0.1);
  assert.ok(q.treat() !== null, 'the treat stays');
  assert.equal(q.brain.part('laser').on, false);
  assert.ok(q.until(() => q.treat() === null, 60), 'the treat is gone in the end');
  assert.equal(q.brain.part('laser').start(), true, 'and then the laser can start');
});

test('treat: its y follows the floor when the work area changes', () => {
  const r = rig();
  two(r); give(r);
  r.run(1);
  assert.equal(r.treat().y, FLOOR);
  r.world([], [{ ...A, work: { ...A.work, height: 980 } }]);   // the taskbar grew
  r.run(0.05);
  assert.equal(r.treat().y, 980);
  r.world([], [{ ...A, work: { ...A.work, height: 1040 } }]);
  r.run(0.05);
  assert.equal(r.treat().y, FLOOR);
});

test('treat: nobody reaches it: it is gone 45 s after it lands, with one gone event', () => {
  const r = rig({ parts: null });
  r.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  r.put('molly', 700); r.put('ciggy', 1250);
  r.brain.input({ type: 'presence', hour: 12, date: '2026-12-15', idleSeconds: 700 });   // you left the PC: both curl up
  r.run(0.2);
  assert.ok(['molly', 'ciggy'].every(id => r.cat(id).eng?.kind === 'idlesleep'));
  assert.deepEqual(r.part().give(), { ok: true });
  r.run(44);
  assert.ok(r.treat(), 'still there at 44 s');
  r.run(1.5);
  assert.equal(r.treat(), null, 'gone at 45 s');
  assert.deepEqual(r.events.map(e => e.type), ['gone']);
});

/* ---------- refusals ---------- */

test('treat: refused while calm, while the laser is on, with no cats out, while one is out already, and paused or away (exact reasons)', () => {
  const why = (r) => r.part().give();
  let r = rig({ parts: [createTreat, createLaser] });
  two(r);
  r.brain.toggleQuiet();
  assert.deepEqual(why(r), { ok: false, why: 'calm' });
  assert.deepEqual(r.brain.giveTreat(), { ok: false, why: 'calm' }, 'the brain passes it through');

  r = rig({ parts: [createTreat, createLaser] });
  two(r); r.brain.setCursor(900, FLOOR - 10);
  assert.ok(r.brain.part('laser').start());
  assert.deepEqual(why(r), { ok: false, why: 'laser' });

  r = rig();
  r.brain.setSettings({ cats: { molly: { shown: false }, ciggy: { shown: false }, pumpkin: { shown: false } } });
  assert.deepEqual(why(r), { ok: false, why: 'nocats' });

  r = rig(); two(r);
  assert.deepEqual(why(r), { ok: true });
  assert.deepEqual(why(r), { ok: false, why: 'out' });

  r = rig(); two(r);
  r.brain.setSettings({ paused: true });
  assert.deepEqual(why(r), { ok: false, why: 'paused' });

  r = rig(); two(r);
  r.brain.setAway(true);
  assert.deepEqual(why(r), { ok: false, why: 'away' });

  assert.deepEqual(createBrain({ cats: starters, partFactories: [] }).giveTreat(), { ok: false, why: 'out' }, 'no treat part: refused');
});

test('treat: refused (held) while the user holds a cat', () => {
  const r = rig(); two(r);
  r.brain.input({ type: 'grab', id: 'molly' });
  assert.deepEqual(r.part().give(), { ok: false, why: 'held' });
  r.brain.input({ type: 'release', x: 600, y: 900 });
  r.run(4);
  assert.deepEqual(r.part().give(), { ok: true });
});

/* ---------- who is invited ---------- */

test('treat: a steered or held cat is not invited and not waited for', () => {
  const run = (hand) => {
    const r = rig();
    two(r); r.put('molly', 160);   // Molly far away: if she were waited for, the biscuit would wait up to 6 s
    r.put('ciggy', 1150);
    give(r);
    hand(r);
    let sniffAt = null;
    r.until(() => { if (sniffAt == null && r.cat('ciggy').state === 'sniff') sniffAt = r.now(); return r.events.length > 0; }, 40);
    assert.equal(r.events[0]?.type, 'eaten', 'it was eaten');
    assert.ok(!engaged(r.cat('molly')), 'Molly was never taken in');
    assert.ok(r.events[0].at - sniffAt < 3.2, `eaten ${(r.events[0].at - sniffAt).toFixed(2)} s after Ciggy began to sniff (nobody waited)`);
  };
  run(r => r.brain.steer('molly'));
  run(r => { r.run(0.1); r.brain.input({ type: 'grab', id: 'molly' }); });
});

test('treat: cats asleep in the bed, curled up while you were away, or plainly asleep stay asleep', () => {
  const r = rig({ parts: null });
  r.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  r.put('molly', 700); r.put('ciggy', 1250);
  r.brain.input({ type: 'presence', hour: 12, date: '2026-12-15', idleSeconds: 700 });
  r.run(0.2);
  assert.equal(r.cat('ciggy').eng?.kind, 'idlesleep');
  assert.equal(r.cat('molly').eng?.kind, 'idlesleep');
  assert.deepEqual(r.part().give(), { ok: true });
  r.run(8);
  for (const id of ['molly', 'ciggy']) { assert.ok(!engaged(r.cat(id)), `${id} was left asleep`); assert.equal(r.cat(id).eng?.kind, 'idlesleep'); }

  const s = rig();
  s.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  s.put('molly', 700); s.put('ciggy', 1250);
  Object.assign(s.cat('molly'), { state: 'sleep', dur: 9999 });
  assert.deepEqual(s.part().give(), { ok: true });
  s.run(8);
  assert.ok(!engaged(s.cat('molly')) && s.cat('molly').state === 'sleep', 'a plain sleeper stays asleep');

  const b = rig({ parts: null });
  b.brain.setSettings({ cats: { pumpkin: { shown: false } } });
  const bed = b.brain.part('bed');
  assert.ok(bed.placeAt(900, FLOOR - 4), 'a bed');
  b.put('molly', 700); b.put('ciggy', 1500);
  let went = false;
  for (let i = 0; i < 60 && !went; i++) went = bed.napped(b.cat('molly'), { type: 'sleep' });
  assert.ok(went && b.until(() => b.cat('molly').eng?.kind === 'bed', 30), 'Molly curled up in the bed');
  assert.deepEqual(b.part().give(), { ok: true });
  b.run(8);
  assert.equal(b.cat('molly').eng?.kind, 'bed', 'she stays in the bed');
});

test('treat: a cat on another screen is not invited', () => {
  const r = rig({ displays: [A, B] });
  r.brain.setSettings({ cats: {} });
  r.put('molly', 2400, 2); r.put('ciggy', 3300, 2); r.put('pumpkin', 400, 1);
  give(r);
  r.run(10);
  assert.ok(!engaged(r.cat('pumpkin')), 'Pumpkin is on the other screen');
  assert.ok(engaged(r.cat('molly')) || r.events.length > 0);
});

/* ---------- the overlay extra ---------- */

test('treat extra: draws the biscuit from frame.treat, hides without one, takes no click, shrinks as it is eaten', () => {
  const made = [];
  globalThis.document = { createElement: () => { const el = { style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }; made.push(el); return el; } };
  globalThis.innerWidth = 2560; globalThis.innerHeight = 1440;
  try {
    const stage = { append() {} };
    const setStyle = (el, k, v) => { el.style[k] = v; };
    const x = createBiscuit({ stage, api: {}, setStyle });
    const el = made[0];
    assert.equal(el.style.pointerEvents, 'none');
    assert.equal(el.attrs['aria-hidden'], 'true');
    const origin = { x: 1920, y: 0 };
    x.draw({}, { origin });
    assert.equal(el.style.display, 'none');
    x.draw({ treat: { x: 2400, y: 1040, display: 2, bite: 0 } }, { origin });
    assert.equal(el.style.display, '');
    assert.match(el.style.transform, /translate\(\d+px,\d+px\)/);
    const full = el.style.transform;
    x.draw({ treat: { x: 2400, y: 1040, display: 2, bite: 0.5 } }, { origin });
    assert.notEqual(el.style.transform, full, 'smaller when bitten');
    x.draw({ treat: null }, { origin });
    assert.equal(el.style.display, 'none');
    x.draw({ treat: { x: 100, y: 1040, display: 1, bite: 0 } }, { origin });
    assert.equal(el.style.display, 'none', 'another screen\'s treat is off this one');
    x.dispose();
    assert.equal(el.removed, true);
  } finally { delete globalThis.document; delete globalThis.innerWidth; delete globalThis.innerHeight; }
});

test('an eaten treat is not a pet in the diary, but a real pet still is (Ruling 3)', () => {
  const r = rig({ parts: null, settings: { diary: true } });
  r.put('molly', 700); r.put('ciggy', 1250);
  r.run(1);
  const pets = () => Object.values(r.brain.part('diary').snapshot()).reduce((n, d) => n + Object.values(d).reduce((m, e) => m + (e?.pets || 0), 0), 0);
  const before = pets();
  assert.equal(r.brain.giveTreat().ok, true);
  assert.ok(r.until(() => r.events.some(e => e.type === 'eaten'), 40), 'the treat was eaten');
  r.run(1);
  assert.equal(pets(), before, 'eating a treat adds no pets');
  r.put('molly', 700);
  r.run(0.2);
  r.brain.input({ type: 'pet', id: 'molly' });
  r.run(0.3);
  assert.equal(pets(), before + 1, 'a real pet still counts');
});

test('treat:give: a throw from the brain answers { ok: false, why } and the tray still rebuilds (never a rejection)', async () => {
  const main = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const m = /appIpc\.handle\('treat:give', (\(\) => \{.*\})\);/.exec(main);
  assert.ok(m, 'the treat:give handler is on one line in main.js');
  let rebuilt = 0;
  const make = brain => new Function('brain', 'rebuildTray', 'console', `return ${m[1]};`)(brain, () => { rebuilt++; }, { error() {} });
  assert.deepEqual(await make({ giveTreat: () => ({ ok: true }) })(), { ok: true });
  const res = await make({ giveTreat: () => { throw new Error('boom'); } })();
  assert.equal(res.ok, false);
  assert.equal(res.why, 'error');
  assert.equal(rebuilt, 2);
});
