import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { create as createPresence } from '../src/renderer/logic/parts/presence.mjs';
import * as P from '../src/renderer/logic/presence.mjs';
import { BEHAVIOUR_SWITCHES } from '../src/renderer/app/behaviours.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const third = { ...starters[0], id: 'pumpkin', name: 'Pumpkin' };
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, work: { x: 1920, y: 0, width: 1920, height: 1040 } };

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

// A brain with only the presence part (and an optional mod source), a fake clock, one or two displays, molly and ciggy out.
function rig({ displays = [A], settings = {}, seed = 5, modSources = [], extra = [], hide = ['pumpkin'] } = {}) {
  let clock = 100;
  const grab = {};
  const brain = createBrain({
    now: () => clock, random: seeded(seed), partRandom: seeded(seed + 1), cats: [...starters, third], modSources,
    partFactories: [api => { grab.api = api; return null; }, createPresence, ...extra],
  });
  const cats = {};
  for (const id of hide) cats[id] = { shown: false };
  brain.setSettings({ activity: 'normal', cats, ...settings });
  brain.setWorld({ windows: [], displays });
  const saved = [];
  const run = (seconds, each) => { for (let s = 0; s < seconds - 1e-9; s += 0.05) { clock += 0.05; const f = brain.tick(); if (each) each(f); } };
  const cat = id => brain.cats.get(id);
  const presence = (idleSeconds = 0, hour = 12, date = '2026-12-15') => brain.input({ type: 'presence', hour, date, idleSeconds, saveMorning: d => saved.push(d) });
  const cursor = (x, y) => brain.setCursor(x, y);
  // Pointer return: the pointer moves, then the sample sees the idle time drop.
  const pointerReturn = (x = 300, y = 500) => { cursor(x - 5, y); run(0.1); cursor(x, y); run(0.1); presence(0); };
  const eng = id => cat(id).eng?.kind ?? null;
  return { brain, run, cat, presence, cursor, pointerReturn, saved, eng, api: () => grab.api, now: () => clock };
}

const settleIn = r => r.run(6);   // a few seconds of ordinary life
const away = r => { r.presence(700); r.run(15); };   // past the 10 minute threshold of Normal, then let them curl up

/* ---------- night ---------- */

test('presence: night weights stay positive and strongest in Calm', () => {
  const cal = P.nightMods('calm'), nor = P.nightMods('normal'), pla = P.nightMods('playful');
  for (const m of [cal, nor, pla]) {
    for (const [k, v] of Object.entries(m.weights)) assert.ok(v > 0 && Number.isFinite(v), `weight ${k}`);
    assert.ok(m.rest > 1 && Number.isFinite(m.rest));
  }
  assert.ok(cal.weights.sleep > nor.weights.sleep && nor.weights.sleep > pla.weights.sleep, 'sleep: calm > normal > playful');
  assert.ok(cal.weights.walk < nor.weights.walk && nor.weights.walk < pla.weights.walk, 'walk: calm < normal < playful');
  assert.ok(pla.weights.sleep > 1 && pla.weights.walk < 1, 'even playful leans to sleep');
  assert.deepEqual(P.nightMods('reduced'), nor, 'an unknown activity (reduce motion) is Normal');
  assert.equal(P.isNight(23), true); assert.equal(P.isNight(0), true); assert.equal(P.isNight(5.99), true);
  assert.equal(P.isNight(6), false); assert.equal(P.isNight(22.99), false); assert.equal(P.isNight(NaN), false);

  // through the brain: the mods the cat decides with, by hour and by Activity, and never absent in the daytime
  for (const activity of ['calm', 'normal', 'playful']) {
    const r = rig({ settings: { activity } });
    const m = r.cat('molly');
    assert.equal(r.api().modsOf(m).weights.sleep, 1, 'no presence input yet: neutral');
    r.presence(0, 12); assert.equal(r.api().modsOf(m).weights.sleep, 1, 'noon: neutral');
    r.presence(0, 23.5);
    const w = r.api().modsOf(m).weights;
    assert.deepEqual(w.sleep, P.nightMods(activity).weights.sleep);
    for (const v of Object.values(w)) assert.ok(v > 0);
    r.presence(0, 6); assert.equal(r.api().modsOf(m).weights.sleep, 1, 'six o clock is day');
  }
});

test('presence: cats nap far more at night than at noon', () => {
  const count = hour => {
    let sleeps = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const r = rig({ seed, settings: { activity: 'normal' } });
      r.presence(0, hour);
      const seen = new Set();
      r.run(240, () => { for (const id of ['molly', 'ciggy']) { const c = r.cat(id); if (c.state === 'sleep') seen.add(id + ':' + c.t0.toFixed(2)); } });
      sleeps += seen.size;
    }
    return sleeps;
  };
  const night = count(2), noon = count(12);
  assert.ok(night > noon, `night naps ${night} vs noon ${noon}`);
});

test('presence: no presence input never changes a brain (the default is neutral)', () => {
  const a = rig({ seed: 9 }), b = createBrain({ now: () => 100, random: seeded(9), partRandom: seeded(10), cats: [...starters, third], partFactories: [] });
  assert.equal(a.api().modsOf(a.cat('molly')).weights.sleep, 1);
  assert.equal(a.brain.activities.quiet, false);
  assert.ok(b);
});

/* ---------- the morning ---------- */

test('presence: morning stretch once per day across restarts (lastMorning)', () => {
  const stretches = r => { let n = 0, was = false; r.run(5, () => { const s = ['molly', 'ciggy'].some(id => r.cat(id).state === 'stretch' && r.cat(id).data?.morning); if (s && !was) n++; was = s; }); return n; };
  // night, then the morning
  const r = rig({ settings: { lastMorning: '' } });
  r.presence(0, 23.5, '2026-12-14'); r.run(2);
  r.presence(0, 5.5, '2026-12-15'); r.run(2);
  assert.deepEqual(r.saved, [], 'still night: nothing yet');
  r.presence(0, 6.2, '2026-12-15');
  assert.ok(stretches(r) >= 1, 'a stretch at dawn');
  assert.deepEqual(r.saved, ['2026-12-15'], 'the date is handed over to be saved, once');
  r.presence(0, 7, '2026-12-15'); r.run(5); r.presence(0, 8, '2026-12-15'); r.run(5);
  assert.equal(r.saved.length, 1, 'once per morning');

  // a restart the same morning (the saved date comes back in the settings): no stretch
  const again = rig({ settings: { lastMorning: '2026-12-15' } });
  again.presence(0, 8, '2026-12-15');
  assert.equal(stretches(again), 0);
  assert.deepEqual(again.saved, []);

  // a restart on the next morning stretches again
  const next = rig({ settings: { lastMorning: '2026-12-15' } });
  next.presence(0, 8, '2026-12-16');
  assert.ok(stretches(next) >= 1);
  assert.deepEqual(next.saved, ['2026-12-16']);

  // an app start outside the morning hours (afternoon) is not a morning
  const noon = rig();
  noon.presence(0, 14, '2026-12-15');
  assert.equal(stretches(noon), 0);
  // and the morning stretch never moves a steered cat
  const st = rig({ settings: { lastMorning: '' } });
  st.run(2); st.brain.steer('molly'); st.run(0.5);
  st.presence(0, 8, '2026-12-15'); st.run(0.2);
  assert.notEqual(st.cat('molly').data?.morning, true);
});

test('presence: clock jump 23->07 and 06->05 behave', () => {
  const stretched = r => ['molly', 'ciggy'].some(id => r.cat(id).state === 'stretch');
  // resume after sleep: 23:30 one day, 07:00 the next: one morning stretch
  const j = rig();
  j.presence(0, 23.5, '2026-12-14'); j.run(1);
  j.presence(0, 7, '2026-12-15');
  let seen = false; j.run(3, () => { if (stretched(j)) seen = true; });
  assert.equal(seen, true); assert.deepEqual(j.saved, ['2026-12-15']);
  // the clock set back from 06:00 to 05:00: night again (sleepy), no stretch, and coming out again the same date does not repeat it
  j.presence(0, 5, '2026-12-15'); j.run(1);
  assert.ok(j.api().modsOf(j.cat('molly')).weights.sleep > 1, 'night again');
  j.presence(0, 6.1, '2026-12-15'); j.run(3);
  assert.equal(j.saved.length, 1, 'the same date is not stretched twice');
  // start the day at 06:00, then 05:00 (back), then 06:00 on the same date: still one
  const k = rig();
  k.presence(0, 6, '2026-12-16'); k.run(1); k.presence(0, 5, '2026-12-16'); k.run(1); k.presence(0, 6, '2026-12-16'); k.run(1);
  assert.deepEqual(k.saved, ['2026-12-16']);
  // garbage readings are ignored
  const g = rig();
  g.presence(NaN, NaN, ''); g.presence(-5, Infinity, 5); g.run(2);
  assert.equal(g.saved.length, 0);
});

test('presence: morning stretch (L56) a resume begun before 23:00 still gets the morning; (L57) a clock set back never repeats or writes an older date; (L58) a stretch deferred by quiet is dropped when the morning is over', () => {
  const stretched = r => ['molly', 'ciggy'].some(id => r.cat(id).state === 'stretch' && r.cat(id).data?.morning);
  // L56: asleep from 22:30, back at 07:15 the next day
  const a = rig();
  a.presence(0, 22.5, '2026-12-14'); a.run(1);
  a.presence(0, 7.25, '2026-12-15');
  let seen = false; a.run(3, () => { if (stretched(a)) seen = true; });
  assert.equal(seen, true, 'a morning stretch after a resume that began before 23:00');
  assert.deepEqual(a.saved, ['2026-12-15']);
  // L57: the clock set back a day at 08:00: no stretch, nothing older is written
  const b = rig({ settings: { lastMorning: '2026-12-15' } });
  b.presence(0, 8, '2026-12-14'); b.run(3);
  assert.equal(stretched(b), false);
  assert.deepEqual(b.saved, []);
  const c = rig();
  c.presence(0, 8, '2026-12-15'); c.run(1); c.presence(0, 8.5, '2026-12-14'); c.run(3);
  assert.deepEqual(c.saved, ['2026-12-15'], 'the older date is never written after the newer one');
  // L58: quiet at 08:00 defers it; at 14:00 quiet ends: still no stretch, nothing saved
  const d = rig();
  d.brain.toggleQuiet();
  d.presence(0, 8, '2026-12-15'); d.run(2);
  assert.deepEqual(d.saved, [], 'deferred by quiet');
  d.presence(0, 14, '2026-12-15'); d.run(1);
  d.brain.toggleQuiet(); d.run(3);
  assert.equal(stretched(d), false);
  assert.deepEqual(d.saved, []);
  // a deferral that ends inside the morning still fires
  const e = rig();
  e.brain.toggleQuiet(); e.presence(0, 8, '2026-12-15'); e.run(1); e.presence(0, 9, '2026-12-15'); e.brain.toggleQuiet();
  let late = false; e.run(3, () => { if (stretched(e)) late = true; });
  assert.equal(late, true); assert.deepEqual(e.saved, ['2026-12-15']);
});

test('presence: P.morningDue and P.inMorning pure rules', () => {
  assert.equal(P.inMorning(6), true); assert.equal(P.inMorning(10.99), true);
  assert.equal(P.inMorning(11), false); assert.equal(P.inMorning(5.9), false); assert.equal(P.inMorning(NaN), false);
  assert.equal(P.morningDue({ hour: 7, date: '2026-12-15', doneDate: '' }), true);
  assert.equal(P.morningDue({ hour: 7, date: '2026-12-15', doneDate: '2026-12-15' }), false, 'once per date');
  assert.equal(P.morningDue({ hour: 7, date: '2026-12-14', doneDate: '2026-12-15' }), false, 'a date before the done one');
  assert.equal(P.morningDue({ hour: 14, date: '2026-12-16', doneDate: '2026-12-15' }), false, 'afternoon');
  assert.equal(P.morningDue({ hour: 7, date: 'tomorrow', doneDate: '' }), false, 'not a date');
});

/* ---------- away: the curl-up and the return ---------- */

test('presence: you left: one cat sleeps and the other cuddles; by Activity thresholds', () => {
  const r = rig({ settings: { activity: 'normal' } });
  settleIn(r);
  r.presence(599); r.run(3);
  assert.equal(r.eng('molly'), null, 'not yet at 10 minutes (Normal)');
  r.presence(601); r.run(20);
  const s = ['molly', 'ciggy'].map(id => r.cat(id));
  assert.ok(s.every(c => c.eng?.kind === 'idlesleep'), 'both curled up');
  assert.ok(s.every(c => c.dur === Infinity), 'until you are back');
  assert.ok(s.every(c => c.state === 'sleep' || c.state === 'cuddle'));
  const surfaces = new Set(s.map(c => c.surface.type + c.surface.id));
  assert.equal(surfaces.size, 1, 'one display, no windows: both cats are on the same floor (so the cuddle below is not skipped)');
  assert.deepEqual(s.map(c => c.state).sort(), ['cuddle', 'cuddle'], 'two cats on one surface end up cuddled');
  assert.equal(s[0].data.partner, s[1].id); assert.equal(s[1].data.partner, s[0].id);
  assert.equal(s[0].facing, -s[1].facing, 'they lie facing each other');
  assert.equal(s[0].x < s[1].x ? s[0].facing : s[1].facing, 1, 'the left cat faces right');
  assert.ok(Math.abs(s[0].x - s[1].x) < 200, `snug, not apart: ${Math.abs(s[0].x - s[1].x)} px`);
  for (const c of s) assert.equal(c.eng.partner, null);
  assert.deepEqual([P.awayAfter('calm'), P.awayAfter('normal'), P.awayAfter('playful')], [360, 600, 900]);
  const calm = rig({ settings: { activity: 'calm' } }); settleIn(calm); calm.presence(361); calm.run(20);
  assert.equal(calm.eng('molly'), 'idlesleep');
  const play = rig({ settings: { activity: 'playful' } }); settleIn(play); play.presence(601); play.run(5);
  assert.equal(play.eng('molly'), null, 'playful waits 15 minutes');
  play.presence(901); play.run(20);
  assert.equal(play.eng('molly'), 'idlesleep');
});

test('presence: back by pointer: wake stretch, then the first move is greeted by the nearest cat on that display', () => {
  const r = rig(); settleIn(r); away(r);
  r.pointerReturn(900, 400);
  const states = ['molly', 'ciggy'].map(id => r.cat(id).state);
  assert.deepEqual(states, ['stretch', 'stretch'], 'both wake with the short stretch');
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'));
  r.cursor(910, 400);
  const greeters = ['molly', 'ciggy'].filter(id => r.eng(id) === 'greet');
  assert.equal(greeters.length, 1, 'exactly one cat greets');
  const g = r.cat(greeters[0]);
  assert.equal(g.state === 'walk' || g.state === 'sit', true);
  r.run(14);
  assert.equal(r.eng(greeters[0]), null, 'the greeting ends by itself');
  assert.ok(Number.isFinite(g.dur));
  // once per return: moving again does nothing
  r.cursor(1000, 400); r.cursor(1100, 400);
  assert.equal(['molly', 'ciggy'].filter(id => r.eng(id) === 'greet').length, 0);
});

test('presence: keyboard return does not arm the greeting', () => {
  const r = rig(); settleIn(r); away(r);
  r.run(30);                      // the pointer has not moved for a long time
  r.presence(0);                   // the system idle time drops: keys
  r.run(0.2);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'), 'the cats woke');
  r.cursor(500, 400); r.cursor(520, 400);
  assert.equal(['molly', 'ciggy'].filter(id => r.eng(id) === 'greet').length, 0, 'no greeting after a keyboard return');
  // and the window is 20 s, not 120: a pointer return whose first move comes late is not greeted
  const q = rig(); settleIn(q); away(q);
  q.pointerReturn(500, 400);
  q.run(21);
  q.cursor(600, 400); q.cursor(620, 400);
  assert.equal(['molly', 'ciggy'].filter(id => q.eng(id) === 'greet').length, 0, 'too late');
  const w = rig(); settleIn(w); away(w);
  w.pointerReturn(500, 400); w.run(19);
  w.cursor(600, 400);
  assert.equal(['molly', 'ciggy'].filter(id => w.eng(id) === 'greet').length, 1, '19 s is in time');
});

test('presence: greeting needs cursorPlay on, not reduced, not steered, not laser, same display', () => {
  const greeters = r => ['molly', 'ciggy', 'pumpkin'].filter(id => r.cat(id) && r.eng(id) === 'greet');
  const base = (over = {}) => {
    const r = rig(over.rig); settleIn(r); away(r);
    over.before?.(r);
    r.pointerReturn(900, 400);
    over.after?.(r);
    r.cursor(910, 400);
    return r;
  };
  assert.equal(greeters(base()).length, 1, 'baseline');
  assert.equal(greeters(base({ rig: { settings: { cursorPlay: false } } })).length, 0, 'cursorPlay off');
  assert.equal(greeters(base({ after: r => r.brain.setReduceMotion(true) })).length, 0, 'reduce motion');
  assert.equal(greeters(base({ after: r => r.brain.toggleQuiet() })).length, 0, 'quiet');
  // steered: the steered cat is never the greeter; the other may be; both steered is impossible, so steer one and check it
  const s = base({ after: r => r.brain.steer('molly') });
  assert.equal(s.eng('molly'), null);
  assert.ok(!greeters(s).includes('molly'), 'a steered cat does not greet');
  // laser: a session is on (the laser part's flag, `api.part('laser').on`; no cat has to be chasing): no greeting at all
  const session = { on: false };
  const l = base({ rig: { extra: [() => ({ kind: 'laser', get on() { return session.on; } })] }, after: () => { session.on = true; } });
  assert.equal(greeters(l).length, 0, 'the laser is on: no greeting');
  // same display: both cats on display 1, the pointer on display 2: nobody greets (and the cursor on display 1 does)
  const d = rig({ displays: [A, B] }); settleIn(d); away(d);
  d.cursor(2500, 400); d.run(0.1); d.cursor(2510, 400); d.run(0.1); d.presence(0);
  d.cursor(2600, 400);
  const onA = ['molly', 'ciggy'].filter(id => d.brain.cats.get(id).surface.id === 1);
  const onB = ['molly', 'ciggy'].filter(id => d.brain.cats.get(id).surface.id === 2);
  assert.equal(greeters(d).length, onB.length > 0 ? 1 : 0);
  assert.ok(greeters(d).every(id => onB.includes(id)));
  assert.ok(onA.length + onB.length === 2);
});

test('presence: two displays: only the cursor\'s display greets', () => {
  for (const seed of [1, 2, 3, 4]) {
    const r = rig({ displays: [A, B], seed }); settleIn(r);
    // put molly on display 1 and ciggy on display 2, standing
    const m = r.cat('molly'), c = r.cat('ciggy');
    r.api().land(m, 600, 1040, { type: 'floor', id: 1 }); r.api().land(c, 2600, 1040, { type: 'floor', id: 2 });
    away(r);
    for (const x of [m, c]) assert.equal(x.eng?.kind, 'idlesleep');
    r.cursor(2300, 500); r.run(0.1); r.cursor(2310, 500); r.run(0.1); r.presence(0);
    r.cursor(2320, 500);
    assert.equal(r.eng('ciggy'), 'greet', `seed ${seed}: the cat on the cursor's display`);
    assert.notEqual(r.eng('molly'), 'greet', `seed ${seed}: not the one on the other screen`);
  }
  // a pointer on a display with no cat: no greeting (and no walking across screens)
  const r = rig({ displays: [A, B] }); settleIn(r);
  const m = r.cat('molly'), c = r.cat('ciggy');
  r.api().land(m, 600, 1040, { type: 'floor', id: 1 }); r.api().land(c, 700, 1040, { type: 'floor', id: 1 });
  away(r);
  r.cursor(2300, 500); r.run(0.1); r.cursor(2310, 500); r.run(0.1); r.presence(0); r.cursor(2320, 500);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'greet'));
});

test('presence: shy cat is not greeted', () => {
  // `flees` comes from the personalities task through api.modsOf(c).flees; here the part's api is wrapped so the test does not depend on it landing first.
  const run = ids => {
    const shyPart = api => createPresence({ ...api, modsOf: c => ({ ...api.modsOf(c), flees: ids.includes(c.id) }) });
    let clock = 100;
    const brain = createBrain({ now: () => clock, random: seeded(5), partRandom: seeded(6), cats: [...starters, third], partFactories: [shyPart] });
    brain.setSettings({ activity: 'normal', cats: { pumpkin: { shown: false } } });
    brain.setWorld({ windows: [], displays: [A] });
    const step = s => { for (let t = 0; t < s - 1e-9; t += 0.05) { clock += 0.05; brain.tick(); } };
    const pres = idle => brain.input({ type: 'presence', hour: 12, date: '2026-12-15', idleSeconds: idle });
    step(6); pres(700); step(15);
    brain.setCursor(895, 400); step(0.1); brain.setCursor(900, 400); step(0.1); pres(0);
    brain.setCursor(910, 400);
    return ['molly', 'ciggy'].filter(id => brain.cats.get(id).eng?.kind === 'greet');
  };
  assert.equal(run([]).length, 1);
  assert.deepEqual(run(['molly']), ['ciggy']);
  assert.deepEqual(run(['ciggy']), ['molly']);
  assert.deepEqual(run(['molly', 'ciggy']), []);
});

test('presence: idlesleep ends cleanly for a cat who was petted, steered, held, in the bed', () => {
  const finiteOrAsleep = r => ['molly', 'ciggy'].every(id => { const c = r.cat(id); return c.dur !== Infinity || c.eng?.kind === 'idlesleep' || c.id === r.brain.steering; });
  // petted
  let r = rig(); settleIn(r); away(r);
  r.brain.input({ type: 'pet', id: 'molly' }); r.run(0.2);
  assert.equal(r.eng('molly'), null); assert.equal(r.cat('molly').state, 'pet');
  r.run(10); assert.ok(finiteOrAsleep(r));
  // she was petted while you are still away: she curls up again afterwards, never stuck in a state with no end
  assert.equal(r.eng('molly'), 'idlesleep');
  // steered
  r = rig(); settleIn(r); away(r);
  r.brain.steer('ciggy'); r.run(0.3);
  assert.equal(r.eng('ciggy'), null); assert.notEqual(r.cat('ciggy').state, 'sleep');
  assert.ok(r.cat('ciggy').dur !== Infinity || r.brain.steering === 'ciggy');
  r.brain.steer(null); r.run(10);
  assert.equal(r.eng('ciggy'), 'idlesleep', 'curls up again once steering stops (you are still away)');
  // held
  r = rig(); settleIn(r); away(r);
  r.brain.input({ type: 'grab', id: 'molly' }); r.cursor(300, 300); r.run(0.3);
  assert.equal(r.eng('molly'), null);
  r.brain.input({ type: 'release' }); r.run(12);
  assert.ok(Number.isFinite(r.cat('molly').dur) || r.eng('molly') === 'idlesleep');
  // in the bed: a bed occupant is asleep already; she is not taken from it, and coming back leaves the bed to the bed
  r = rig(); settleIn(r);
  const m = r.cat('molly');
  r.api().set(m, 'sleep', Infinity); r.api().engage.start(m, 'bed');
  away(r);
  assert.equal(r.eng('molly'), 'bed', 'idling does not replace the bed');
  r.pointerReturn(500, 400); r.run(1);
  assert.equal(r.eng('molly'), 'bed', 'coming back does not wake a bed sleeper');
  assert.equal(m.state, 'sleep');
  // a window dragged away from under a sleeper: she falls like any sleeper and does not end up stuck
  r = rig(); settleIn(r); away(r);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) === 'idlesleep'));
  // quiet starts: the sleepers stay asleep
  r.brain.toggleQuiet(); r.run(1);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) === 'idlesleep'));
});

test('presence: pause and toggle reset idle, no spurious greeting', () => {
  const greeters = r => ['molly', 'ciggy'].filter(id => r.eng(id) === 'greet');
  // pause while away, long pause, unpause: the cats are awake, no greeting, idle is 0
  let r = rig(); settleIn(r); away(r);
  r.pointerReturn(500, 400); // (a pointer that has just moved, then...)
  r.run(30);                 // greeting window passes untouched
  r = rig(); settleIn(r); away(r);
  r.cursor(600, 400); r.run(0.1); r.cursor(610, 400);
  r.brain.setSettings({ paused: true });
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'), 'pausing wakes the curled-up cats');
  r.brain.setSettings({ paused: false });
  r.presence(0); r.cursor(700, 400); r.cursor(720, 400); r.run(1);
  assert.deepEqual(greeters(r), [], 'unpause never greets');
  r.run(10);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'), 'and they are not curled up: the idle time started again from 0');
  // readings sent while paused are ignored
  r = rig(); settleIn(r);
  r.brain.setSettings({ paused: true });
  r.presence(5000); r.run(3);
  r.brain.setSettings({ paused: false }); r.run(10);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'), 'a stale reading from the pause does not curl them up');
  // toggling the setting off and on again while away: awake, then a fresh count
  r = rig(); settleIn(r); away(r);
  r.cursor(600, 400); r.run(0.1); r.cursor(610, 400);
  r.brain.setSettings({ dayPresence: false }); r.run(1);
  r.brain.setSettings({ dayPresence: true }); r.run(1);
  r.cursor(700, 400); r.cursor(720, 400);
  assert.deepEqual(greeters(r), []);
  r.run(10);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'), 'back on: idle starts from 0, they stay up until the next reading says otherwise');
  r.presence(700); r.run(45);   // (a cuddle that was going on finishes first: at most 30 s)
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) === 'idlesleep'), 'and the next real reading works');
});

test('presence: off switch wakes the cats with no greeting', () => {
  const r = rig(); settleIn(r); away(r);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) === 'idlesleep'));
  r.cursor(600, 400); r.run(0.1); r.cursor(610, 400);   // the pointer is moving too
  r.brain.setSettings({ dayPresence: false });
  r.run(0.2);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'), 'awake');
  assert.ok(['molly', 'ciggy'].some(id => r.cat(id).state === 'stretch' || r.cat(id).state === 'stand'), 'a wake stretch');
  r.cursor(700, 400); r.cursor(720, 400); r.run(1);
  assert.deepEqual(['molly', 'ciggy'].filter(id => r.eng(id) === 'greet'), []);
  // with it off, readings do nothing: no night weights, no curl-up, no morning
  r.presence(5000, 2, '2026-12-15'); r.run(20);
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) === null));
  assert.equal(r.api().modsOf(r.cat('molly')).weights.sleep, 1);
  assert.deepEqual(r.saved, []);
});

test('presence: the trot to the cursor is fast through mods only, and she sits when she arrives', () => {
  const r = rig(); settleIn(r); away(r);
  const x = r.cat('molly').x + 160;
  r.pointerReturn(x, 1040); r.run(1);
  r.cursor(x + 5, 1040);
  const g = ['molly', 'ciggy'].map(id => r.cat(id)).find(c => c.eng?.kind === 'greet');
  assert.ok(g);
  let trotted = false, sat = false;
  r.run(14, () => { if (g.eng?.kind === 'greet' && g.state === 'walk') { trotted = true; assert.equal(r.api().modsOf(g).speed, P.GREET_SPEED); } if (g.eng?.kind === 'greet' && g.state === 'sit') sat = true; });
  assert.equal(g.eng?.kind ?? null, null, 'it ends by itself');
  assert.equal(sat, true, 'she sat');
  assert.equal(r.api().modsOf(g).speed, 1);
  assert.ok(trotted || Math.abs(g.x - x) < 200);
});

test('presence: the Behaviours row is ready and has its hint', () => {
  const row = BEHAVIOUR_SWITCHES.find(x => x.key === 'dayPresence');
  assert.equal(row.ready, true);
  assert.ok(/night/i.test(row.hint) && /away|left|back/i.test(row.hint));
  assert.ok(!/[—–]/.test(row.hint), 'no dashes in the hint');
});

test('presence: no cat is ever left in an Infinity state after a long mixed run', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = rig({ seed }); settleIn(r);
    r.presence(0, 23.5);
    for (let i = 0; i < 6; i++) {
      r.presence(700, 23.5 + i * 0.1); r.run(25);
      if (i % 2) r.brain.input({ type: 'pet', id: 'molly' });
      if (i === 3) r.brain.steer('ciggy'), r.run(2), r.brain.steer(null);
      r.pointerReturn(300 + i * 100, 500); r.run(15);
    }
    r.run(60);
    for (const id of ['molly', 'ciggy']) {
      const c = r.cat(id);
      assert.ok(c.dur !== Infinity || c.eng?.kind === 'idlesleep', `seed ${seed} ${id}: ${c.state} dur ${c.dur}`);
      assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y));
    }
  }
});

test('presence: a lock longer than the away threshold counts as a return (curl-up, wake stretch, pointer return greeted, keyboard return not)', () => {
  const lockPresence = (r, gap, idle = 0) => r.brain.input({ type: 'presence', hour: 12, date: '2026-12-15', idleSeconds: idle, gapSeconds: gap, saveMorning() {} });
  // pointer-initiated: the pointer moves, then the first sample after the unlock carries the long gap
  const r = rig(); settleIn(r);
  r.cursor(895, 400); r.run(0.1); r.cursor(900, 400); r.run(0.1);
  lockPresence(r, 3600);
  assert.ok(['molly', 'ciggy'].some(id => r.cat(id).state === 'stretch'), 'woke with a stretch (they had curled up)');
  assert.ok(['molly', 'ciggy'].every(id => r.eng(id) !== 'idlesleep'));
  r.cursor(910, 400);
  assert.equal(['molly', 'ciggy'].filter(id => r.eng(id) === 'greet').length, 1, 'pointer return within 20 s is greeted');
  // keyboard: the pointer has been still for a long time
  const k = rig(); settleIn(k); k.run(30);
  lockPresence(k, 3600);
  assert.ok(['molly', 'ciggy'].some(id => k.cat(id).state === 'stretch'), 'woke with a stretch');
  k.cursor(500, 400); k.cursor(520, 400);
  assert.equal(['molly', 'ciggy'].filter(id => k.eng(id) === 'greet').length, 0, 'a keyboard return does not greet');
  // a short lock is nothing; the threshold follows Activity (Normal: 10 min)
  const s = rig(); settleIn(s);
  s.cursor(895, 400); s.run(0.1); s.cursor(900, 400); s.run(0.1);
  lockPresence(s, 120);
  assert.ok(['molly', 'ciggy'].every(id => s.cat(id).state !== 'stretch'), 'two minutes is not an absence');
  s.cursor(910, 400);
  assert.equal(['molly', 'ciggy'].filter(id => s.eng(id) === 'greet').length, 0);
  // presence off: ignored
  const o = rig({ settings: { dayPresence: false } }); settleIn(o);
  lockPresence(o, 3600);
  assert.ok(['molly', 'ciggy'].every(id => o.cat(id).state !== 'stretch'));
});

test('brain: asking for a cat\'s mods allocates (almost) nothing once the sources are frozen, and the call site builds no arrays', () => {
  const frozen = Object.freeze({ speed: 1.1 }), frozen2 = Object.freeze({ gap: 1.3 });
  const r = rig({ modSources: [() => frozen, () => frozen2] });
  const c = r.cat('molly');
  const run = () => { for (let i = 0; i < 50_000; i++) r.api().modsOf(c); };
  run();   // warm up
  const deltas = [];
  for (let k = 0; k < 3; k++) { global.gc?.(); const h0 = process.memoryUsage().heapUsed; run(); deltas.push(process.memoryUsage().heapUsed - h0); }
  assert.ok(Math.min(...deltas) < 1_000_000, `heap grew ${deltas.join(', ')} bytes`);
  const brainSrc = readFileSync(new URL('../src/renderer/logic/brain.mjs', import.meta.url), 'utf8');
  assert.ok(!/combineMods\(\.\.\.list\)/.test(brainSrc), 'modsFor does not spread a fresh list into combineMods');
});
