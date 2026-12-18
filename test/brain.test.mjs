import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { TOY } from '../src/renderer/logic/props.mjs';
import { SIZE } from '../src/renderer/logic/settings.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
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

function rig({ displays = [A, B], windows = [], settings = {}, seed = 7 } = {}) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(seed), partRandom: seeded(seed + 500), cats: starters });
  brain.setSettings({ activity: 'playful', ...settings });
  brain.setWorld({ windows, displays });
  const run = (seconds, each) => {
    for (let t = 0; t < seconds; t += 0.05) { clock += 0.05; const f = brain.tick(); if (each) each(f); }
  };
  return { brain, run, cat: id => brain.cats.get(id) };
}

const onSomeFloor = (c, displays) => displays.some(d => {
  const fy = d.work.y + d.work.height;
  return Math.abs(c.y - fy) < 0.5 && c.x >= d.work.x && c.x <= d.work.x + d.work.width;
});

test('cursor play approaches once, stops short, and respects the setting', () => {
  const { brain, cat, run } = rig({ settings: { cats: { ciggy: { shown: false } } } });
  const m = cat('molly');
  const x = m.x, y = m.y - 40;
  brain.setCursor(x + 145, y);
  brain.setSettings({ cursorPlay: false });
  brain.setCursor(x + 150, y);
  assert.equal(m.state, 'stand');
  brain.setSettings({ cursorPlay: true });
  brain.setCursor(x + 155, y);
  assert.equal(m.state, 'walk');
  run(1.2);
  assert.ok(m.x > x && m.x < x + 155);
  assert.equal(m.state, 'stand');
  brain.setCursor(x - 60, y);
  assert.equal(m.state, 'stand');
});

test('both cats appear on a floor when the world arrives', () => {
  const { cat } = rig();
  for (const id of ['molly', 'ciggy']) {
    assert.ok(cat(id), id);
    assert.equal(cat(id).surface.type, 'floor');
    assert.ok(onSomeFloor(cat(id), [A, B]));
  }
});

test('Ciggy occasionally rolls for pets and shows hearts, then gets up', () => {
  const { brain, run, cat } = rig();
  for (let i = 0; i < 40 && cat('ciggy').state !== 'bellyroll'; i++) brain.input({ type: 'pet', id: 'ciggy' });
  const frame = brain.tick();
  assert.equal(frame.cats.find(c => c.id === 'ciggy').pose, 'bellyroll');
  assert.ok(frame.floaties.length >= 3);
  run(2.5);
  assert.equal(cat('ciggy').state, 'sit');
});

test('perch preview snaps to an exposed ledge, carries both cats and disappears with the window', () => {
  const w = { id: 55, left: 160, top: 370, right: 980, bottom: 740 };
  const { brain, run } = rig({ windows: [w] });
  brain.beginPin();
  brain.setCursor(550, 190);
  assert.equal(brain.confirmPin(), false);
  brain.setCursor(550, 375);
  assert.ok(brain.confirmPin());
  run(3);
  assert.ok(brain.tick().cats.every(c => c.onCushion && c.y === 370));
  brain.setWorld({ displays: [A, B], windows: [{ ...w, left: 200, right: 1020, top: 400 }] });
  const frame = brain.tick();
  assert.equal(frame.cushion.x, 590);
  assert.ok(frame.cats.every(c => c.y === 400));
  brain.setWorld({ displays: [A, B], windows: [] });
  assert.equal(brain.tick().cushion, null);
  assert.equal(brain.activities.pinned, false);
});

test('the quiet timer suppresses play, expires at 25 minutes and wakes with a stretch', () => {
  let time = 0;
  const brain = createBrain({ now: () => time, random: seeded(3), partRandom: seeded(503), cats: starters });
  brain.setWorld({ displays: [A], windows: [] });
  brain.toggleQuiet();
  brain.tossToy();
  assert.equal(brain.tick().toy, null);
  time = 1499;
  assert.ok(brain.tick().cats.every(c => c.state === 'sleep'));
  time = 1500;
  assert.ok(brain.tick().cats.every(c => c.state === 'stretch'));
  assert.equal(brain.activities.quiet, false);
  brain.toggleQuiet();
  brain.tick();
  brain.toggleQuiet();
  assert.ok(brain.tick().cats.every(c => c.state === 'stretch'));
});

test('the felt mouse can be dragged, batted over the monitor seam, and intercepted', () => {
  const { brain, run, cat } = rig();
  const m = cat('molly'), c = cat('ciggy');
  Object.assign(m, { x: 1850, facing: 1, dur: 60 });
  Object.assign(c, { x: 2180, y: 1440, surface: { type: 'floor', id: 2 }, dur: 60 });
  brain.tossToy();
  brain.input({ type: 'grab', id: TOY });
  brain.setCursor(1860, 1060);
  assert.equal(brain.tick().toy.x, 1860);
  brain.input({ type: 'release' });
  const batters = new Set();
  run(18, f => { for (const actor of f.cats) if (actor.state === 'bat') batters.add(actor.id); });
  assert.deepEqual([...batters], ['molly', 'ciggy']);
});

test('full-screen displays cannot receive a cushion or an incoming toy', () => {
  const blocked = { ...B, covered: true };
  const {brain, run, cat} = rig({displays: [A, blocked], windows: [{id: 5, left: 2100, top: 450, right: 2800, bottom: 800}]});
  brain.beginPin();
  brain.setCursor(2400, 450);
  assert.equal(brain.confirmPin(), false);
  brain.beginPin();
  Object.assign(cat('molly'), { x: 1850, facing: 1, dur: 60 });
  brain.tossToy();
  brain.input({type: 'grab', id: TOY});
  brain.setCursor(1850, 1070);
  brain.input({type: 'release'});
  run(6, f => assert.ok(f.toy.x <= 1920));
});

test('hiding a cat in settings removes her', () => {
  const { brain, cat } = rig();
  brain.setSettings({ cats: { molly: { shown: false } } });
  assert.equal(cat('molly'), undefined);
  assert.ok(cat('ciggy'));
});

test('given time, the cats roam onto the other screen and are always standing on a floor there', () => {
  const { run, cat } = rig();
  const visited = new Set();
  run(600, () => {
    for (const id of ['molly', 'ciggy']) {
      const c = cat(id);
      if (c.surface.type === 'floor' && !['jump', 'fall', 'held'].includes(c.state)) {
        visited.add(c.surface.id);
        assert.ok(onSomeFloor(c, [A, B]), `${id} off the floor at ${c.x},${c.y} in ${c.state}`);
      }
    }
  });
  assert.deepEqual([...visited].sort(), [1, 2]);
});

test('a cat dragged to the other screen and let go lands on that screen\'s floor', () => {
  const { brain, run, cat } = rig({ settings: { activity: 'calm' } });
  brain.input({ type: 'grab', id: 'molly' });
  brain.setCursor(3000, 600);
  run(0.2);
  assert.equal(cat('molly').state, 'held');
  assert.equal(cat('molly').x, 3000);
  brain.input({ type: 'release' });
  run(1.5);
  assert.equal(cat('molly').surface.type, 'floor');
  assert.equal(cat('molly').surface.id, 2);
  assert.equal(cat('molly').y, 1440);
});

test('a cat dropped over the taskbar between screens lands on a floor, not behind the taskbar', () => {
  const { brain, run, cat } = rig({ settings: { activity: 'calm' } });
  brain.input({ type: 'grab', id: 'ciggy' });
  brain.setCursor(1940, 300);
  run(0.1);
  brain.input({ type: 'release' });
  run(1.5);
  assert.ok(onSomeFloor(cat('ciggy'), [A, B]), `${cat('ciggy').x},${cat('ciggy').y}`);
});

test('confined to one screen, both cats live only there', () => {
  const { run, cat } = rig({ settings: { display: 2 } });
  run(300, () => {
    for (const id of ['molly', 'ciggy']) {
      const c = cat(id);
      if (c.surface.type === 'floor') assert.equal(c.surface.id, 2);
    }
  });
});

test('a screen covered by a fullscreen app is never visited', () => {
  const { brain, run, cat } = rig({ displays: [A, { ...B, covered: true }] });
  run(400, () => {
    for (const id of ['molly', 'ciggy']) assert.notEqual(cat(id).surface.id, 2, `${id} went onto the covered screen`);
  });
});

test('if a cat\'s screen is unplugged she ends up on a remaining floor', () => {
  const { brain, run, cat } = rig({ settings: { display: 2 } });
  run(2);
  brain.setSettings({ display: null });
  brain.setWorld({ windows: [], displays: [A] });
  run(3);
  for (const id of ['molly', 'ciggy']) assert.ok(onSomeFloor(cat(id), [A]), `${id} at ${cat(id).x},${cat(id).y}`);
});

test('a click pets the cat: happy face and hearts', () => {
  const { brain, cat } = rig({ settings: { activity: 'calm' } });
  brain.input({ type: 'pet', id: 'ciggy' });
  const f = brain.tick();
  assert.equal(cat('ciggy').state, 'pet');
  assert.equal(f.cats.find(c => c.id === 'ciggy').face, 'happy');
  assert.equal(f.floaties.filter(p => p.ch === '❤').length, 3);
});

test('frames describe each cat and say how soon to tick again', () => {
  const { brain } = rig();
  const f = brain.tick();
  assert.equal(f.cats.length, 2);
  for (const c of f.cats) for (const k of ['id', 'x', 'y', 'pose', 'face', 't', 'since', 'facing', 'state']) assert.ok(k in c, k);
  assert.ok([16, 50, 250].includes(f.rate));
});

test('while placing a perch the brain ticks fast so the preview keeps up with the pointer', () => {
  const { brain } = rig({ windows: [{ id: 55, left: 160, top: 370, right: 980, bottom: 740 }], settings: { activity: 'calm' } });
  for (const c of brain.cats.values()) Object.assign(c, { state: 'sleep', dur: 600, data: {} });
  assert.equal(brain.tick().rate, 250);
  brain.beginPin();
  assert.equal(brain.tick().rate, 50);
  brain.input({ type: 'cancelPin' });
  assert.equal(brain.activities.placing, false);
  assert.equal(brain.tick().rate, 250);
});

test('a placement click from an overlay pins the perch where it was clicked', () => {
  const { brain } = rig({ windows: [{ id: 55, left: 160, top: 370, right: 980, bottom: 740 }] });
  brain.beginPin();
  brain.setCursor(10, 10);                                // the polled cursor may lag behind the click
  brain.input({ type: 'pin', x: 300, y: 190 });            // nowhere near a ledge: stays in placing mode
  assert.equal(brain.activities.pinned, false);
  assert.equal(brain.activities.placing, true);
  brain.input({ type: 'pin', x: 550, y: 375 });
  assert.equal(brain.activities.pinned, true);
  assert.equal(brain.activities.placing, false);
  assert.equal(brain.tick().cushion.y, 370);
});

test('Molly sometimes rolls on her back when petted, long enough to show her rolling loop, then sits up', () => {
  const { brain, run, cat } = rig();
  let rolls = 0;
  for (let i = 0; i < 60; i++) {
    brain.input({ type: 'pet', id: 'molly' });
    if (cat('molly').state === 'bellyroll') { rolls++; break; }
  }
  assert.equal(rolls, 1);
  assert.ok(cat('molly').dur >= 3.4, `roll lasts ${cat('molly').dur}s`);
  run(2.6);
  assert.equal(cat('molly').state, 'bellyroll');
  run(1.2);
  assert.equal(cat('molly').state, 'sit');
});

test('a resting cat playing a filmed loop keeps the frame rate up to the loop speed (photo look only)', () => {
  const rest = brain => { for (const c of brain.cats.values()) Object.assign(c, { state: 'loaf', dur: 600, data: {} }); };
  const photo = rig({ settings: { look: 'photo', activity: 'calm' } });
  rest(photo.brain);
  assert.ok(photo.brain.tick().rate <= 1000 / 6, 'sunbathing loop plays at 6 fps');
  const pixel = rig({ settings: { look: 'pixel', activity: 'calm' } });
  rest(pixel.brain);
  assert.equal(pixel.brain.tick().rate, 250);
});

// ---- cats as data ----
const pixel = starters[0].pixel;
const mk = (id, traits = {}, photos = null) => ({ id, name: id.toUpperCase(), pixel, traits: { likesHeights: false, inspectsEdges: false, rollChance: 0.3, rollSeconds: 2.4, ...traits }, photos });
// Every random source is seeded (the parts' too), so no test here depends on Math.random. `extra` adds createBrain options.
const manyRig = (cats, settings = {}, extra = {}) => {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(3), partRandom: seeded(503), cats, ...extra });
  brain.setSettings({ activity: 'playful', ...settings });
  brain.setWorld({ windows: [], displays: [A] });
  return { brain, run: s => { for (let t = 0; t < s; t += 0.05) { clock += 0.05; brain.tick(); } }, cat: id => brain.cats.get(id) };
};

test('seven cats, all shown: the brain spawns six, in order, spread across the floor', () => {
  const cats = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => mk(id));
  const { brain } = manyRig(cats);
  assert.deepEqual([...brain.cats.keys()], ['a', 'b', 'c', 'd', 'e', 'f']);
  const xs = [...brain.cats.values()].map(c => c.x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1] - 160, 'roughly left to right');
  assert.ok(Math.max(...xs) - Math.min(...xs) > 600);
});

test('hiding a cat in settings lets a later one in, never past six', () => {
  const cats = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => mk(id));
  const { brain } = manyRig(cats);
  brain.setSettings({ cats: { a: { shown: false } } });
  assert.deepEqual([...brain.cats.keys()].sort(), ['b', 'c', 'd', 'e', 'f', 'g']);
  brain.setSettings({ cats: { a: { shown: true } } });
  assert.equal(brain.cats.size, 6);
});

test('setCats swaps definitions: gone cats leave, new ones appear, the rest keep their state', () => {
  const { brain, cat } = manyRig([mk('a'), mk('b')]);
  const a = cat('a');
  Object.assign(a, { state: 'sleep', dur: 600 });
  brain.setCats([mk('a', { rollSeconds: 9 }), mk('c')]);
  assert.deepEqual([...brain.cats.keys()].sort(), ['a', 'c']);
  assert.equal(cat('a'), a);
  assert.equal(a.state, 'sleep');
  assert.equal(a.def.traits.rollSeconds, 9);
});

test('rollSeconds sets the roll length', () => {
  const { brain, cat } = manyRig([mk('a', { rollChance: 1, rollSeconds: 7.5 })]);
  brain.input({ type: 'pet', id: 'a' });
  assert.equal(cat('a').state, 'bellyroll');
  assert.equal(cat('a').dur, 7.5);
});

test('two user cats can cuddle', () => {
  const { brain, run, cat } = manyRig([mk('a'), mk('b')], { activity: 'calm' });
  let cuddled = false;
  for (let i = 0; i < 400 && !cuddled; i++) {
    Object.assign(cat('a'), { state: 'sit', dur: 0.05, x: 900, t0: 0 });
    Object.assign(cat('b'), { state: 'sit', dur: 600, x: 1000, y: cat('a').y, surface: cat('a').surface, t0: 0 });
    run(2);
    cuddled = cat('a').state === 'cuddle' && cat('a').data.partner === 'b';
  }
  assert.ok(cuddled);
});

test('frame cats carry name and hasPhotos', () => {
  const { brain } = manyRig([mk('a'), mk('b', {}, starters[0].photos)]);
  const f = brain.tick();
  assert.deepEqual(f.cats.map(c => [c.id, c.name, c.hasPhotos]), [['a', 'A', false], ['b', 'B', true]]);
});

test('on a shared cushion the perch side alternates by spawn order', () => {
  const w = { id: 55, left: 160, top: 370, right: 980, bottom: 740 };
  const { brain, run } = manyRig([mk('a'), mk('b'), mk('c')]);
  brain.setWorld({ displays: [A], windows: [w] });
  brain.beginPin(); brain.setCursor(550, 375); assert.ok(brain.confirmPin());
  run(4);
  const [a, b, c] = ['a', 'b', 'c'].map(id => brain.cats.get(id));
  assert.ok(a.x > b.x && c.x > b.x, `${a.x} ${b.x} ${c.x}`);
  assert.equal(a.facing, -1);
  assert.equal(b.facing, 1);
});

test('a cat called Toy (id "toy") grabs and lets go like any cat; the felt mouse still drags', () => {
  const { brain, run, cat } = manyRig([mk('toy'), mk('b')]);
  brain.setCursor(600, 900);
  brain.input({ type: 'grab', id: 'toy' });
  assert.equal(brain.held, 'toy');
  assert.equal(cat('toy').state, 'held');
  brain.input({ type: 'release' });
  assert.equal(brain.held, null);
  assert.equal(cat('toy').state, 'fall');
  run(3);
  assert.ok(!['held', 'fall'].includes(cat('toy').state), cat('toy').state);

  // With the mouse out, grabbing her still takes her, not the mouse.
  brain.tossToy();
  const toyX = brain.tick().toy.x;
  brain.input({ type: 'grab', id: 'toy' });
  assert.equal(brain.held, 'toy');
  assert.equal(cat('toy').state, 'held');
  brain.setCursor(toyX + 300, 800);
  assert.equal(brain.tick().toy.x, toyX);
  brain.input({ type: 'release' });
  assert.equal(brain.held, null);

  // The mouse has its own id, which no cat can have.
  brain.input({ type: 'grab', id: TOY });
  assert.equal(brain.held, TOY);
  brain.setCursor(700, 1070);
  assert.equal(brain.tick().toy.x, 700);
  brain.input({ type: 'release' });
  assert.equal(brain.held, null);
  brain.input({ type: 'pet', id: TOY });   // a click on the mouse pets nobody
  assert.notEqual(cat('toy').state, 'pet');
});

test('settings without a removed cat\'s entry forget she was hidden: added again, she comes out', () => {
  const { brain, cat } = manyRig([mk('a'), mk('pumpkin')]);
  const full = cats => ({ look: 'pixel', size: 'M', activity: 'playful', cats });   // main always sends whole settings
  brain.setSettings(full({ pumpkin: { shown: false } }));
  assert.equal(cat('pumpkin'), undefined);
  brain.setCats([mk('a')]);                    // removed: main drops her entry
  brain.setSettings(full({}));
  brain.setCats([mk('a'), mk('pumpkin')]);     // a new cat with the same name
  assert.ok(cat('pumpkin'), 'she spawns');
  assert.equal(brain.settings.cats.pumpkin, undefined);
});

test('a settings change without cats keeps the per-cat entries', () => {
  const { brain, cat } = manyRig([mk('a'), mk('b')], { cats: { b: { shown: false } } });
  brain.setSettings({ cursorPlay: false });
  assert.equal(cat('b'), undefined);
  assert.deepEqual(brain.settings.cats, { b: { shown: false } });
});

test('the nearest other cat prefers one on the same surface, then the nearest overall (3 cats cuddle past a closer cat on a ledge)', () => {
  const w = { id: 55, left: 160, top: 370, right: 980, bottom: 740 };
  // The core only (no parts), like brainregress: the friends part may legitimately walk a to nap beside b on the ledge, and this pins the core rule.
  const { brain, run, cat } = manyRig([mk('a'), mk('b'), mk('c')], { activity: 'calm' }, { partFactories: [] });
  brain.setWorld({ displays: [A], windows: [w] });
  const ledge = { type: 'ledge', id: 55 };
  const floor = { ...cat('c').surface };
  let cuddled = false;
  for (let i = 0; i < 600 && !cuddled; i++) {
    if (cat('a').state !== 'walk') Object.assign(cat('a'), { state: 'sit', dur: 0.05, x: 900, y: cat('c').y, surface: { ...floor }, t0: 0 });
    Object.assign(cat('b'), { state: 'sit', dur: 600, x: cat('a').x + 3, y: 370, surface: { ...ledge }, t0: 0 });
    Object.assign(cat('c'), { state: 'sit', dur: 600, x: 1000, y: cat('a').y, surface: { ...floor }, t0: 0 });
    run(2);
    cuddled = cat('a').state === 'cuddle' && cat('a').data.partner === 'c';
    assert.notEqual(cat('a').data.partner, 'b');
  }
  assert.ok(cuddled, 'a cuddles c, the cat on her own surface');
});

test('the cushion side follows the live shown order: after hide/show no two neighbours share a side', () => {
  const w = { id: 55, left: 160, top: 370, right: 980, bottom: 740 };
  const { brain, run } = manyRig([mk('a'), mk('b'), mk('c'), mk('d')]);
  brain.setWorld({ displays: [A], windows: [w] });
  brain.setSettings({ cats: { a: { shown: false } } });   // b, c, d remain; d was spawned with a stale slot 3 before
  brain.beginPin(); brain.setCursor(550, 375); assert.ok(brain.confirmPin());
  run(5);
  const [b, c, d] = ['b', 'c', 'd'].map(id => brain.cats.get(id));
  // order b,c,d -> sides +,-,+ : b and d right of c
  assert.ok(b.x > c.x && d.x > c.x, `${b.x} ${c.x} ${d.x}`);
  assert.equal(c.facing, 1);
  assert.equal(b.facing, -1);
});

test('a shown patch keeps the stored collar, hiding and showing a cat', () => {
  const { brain } = manyRig([mk('a'), mk('b')]);
  brain.setSettings({ cats: { a: { collar: '#112233' } } });
  brain.setSettings({ cats: { a: { ...brain.settings.cats.a, shown: false } } });   // main merges the entry and sends it whole
  assert.deepEqual(brain.settings.cats.a, { shown: false, collar: '#112233' });
  brain.setSettings({ cats: { a: { ...brain.settings.cats.a, shown: true } } });
  assert.deepEqual(brain.settings.cats.a, { shown: true, collar: '#112233' });
  assert.ok(brain.cats.get('a'));
});

test('traits are merged once per definition, not per call', () => {
  const { brain, cat } = manyRig([mk('a', { rollChance: 1, rollSeconds: 3 })]);
  brain.input({ type: 'pet', id: 'a' });
  assert.equal(cat('a').dur, 3);
  const def = cat('a').def;
  brain.setCats([mk('a', { rollChance: 1, rollSeconds: 5 })]);
  assert.notEqual(cat('a').def, def);
  brain.input({ type: 'pet', id: 'a' });
  assert.equal(cat('a').dur, 5, 'a new definition is merged afresh');
});

// ---- photo variety: one pick per state ----
const poseSet = hs => Object.fromEntries(hs.map((h, i) => [`p${h}_${i}`, { file: `${h}_${i}.png`, h, facing: 1 }]));
const variety = (states, extra = {}) => {
  const poses = poseSet([60, 90, 120, 100, 40, 140]);
  const names = Object.keys(poses);
  const byH = h => names.filter(n => poses[n].h === h);
  const photos = { poses, states: Object.fromEntries(Object.entries(states).map(([s, hs]) => [s, hs.map(h => byH(h)[0])])), ...extra };
  return photos;
};
function pickRig(cats, { pickRandom, settings = {} } = {}) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(3), partRandom: seeded(503), pickRandom, cats });
  brain.setSettings({ activity: 'playful', look: 'photo', ...settings });
  brain.setWorld({ windows: [], displays: [A] });
  return { brain, step: dt => { clock += dt; return brain.tick(); }, cat: id => brain.cats.get(id) };
}

test('the pick is fixed for the whole state and sent in the frame', () => {
  const photos = variety({ sit: [100], pet: [60, 90, 120] });
  const { brain, step, cat } = pickRig([mk('a', { rollChance: 0 }, photos)], { pickRandom: () => 0.9 });
  brain.input({ type: 'pet', id: 'a' });
  assert.equal(cat('a').state, 'pet');
  const picks = new Set();
  for (let i = 0; i < 20; i++) {
    const f = step(0.1).cats[0];
    if (f.state !== 'pet') break;
    picks.add(f.pick);
  }
  assert.equal(picks.size, 1);
  assert.ok([...picks][0] >= 0 && [...picks][0] < 3);
});

test('a new state with several photos never repeats the last pick', () => {
  const photos = variety({ sit: [100], pet: [60, 90, 120] });
  const { brain, cat } = pickRig([mk('a', { rollChance: 0 }, photos)], { pickRandom: () => 0 });
  const picks = [];
  for (let i = 0; i < 6; i++) { cat('a').state = 'sit'; brain.input({ type: 'pet', id: 'a' }); picks.push(cat('a').pick); }
  for (let i = 1; i < picks.length; i++) assert.notEqual(picks[i], picks[i - 1], picks.join());
});

test('a state with one photo never calls pickRandom', () => {
  const photos = variety({ sit: [100], stand: [100] });
  const pickRandom = () => { throw new Error('pickRandom called'); };
  const { brain, step } = pickRig([mk('a', {}, photos), mk('b'), mk('c', {}, photos)], { pickRandom });
  brain.input({ type: 'pet', id: 'a' });
  for (let t = 0; t < 5; t += 0.05) step(0.05);
});

test('release falls from her feet using the new fall photo\'s height', () => {
  const photos = variety({ sit: [100], held: [100], fall: [40, 140] });
  const { brain, cat } = pickRig([mk('a', {}, photos)], { pickRandom: () => 0.99 });
  const f = SIZE.M.photo;
  brain.setCursor(500, 300);
  brain.input({ type: 'grab', id: 'a' });
  assert.equal(cat('a').pick, 0);
  brain.input({ type: 'release' });
  assert.equal(cat('a').state, 'fall');
  assert.equal(cat('a').pick, 1);
  assert.ok(Math.abs(cat('a').y - (300 - 0.12 * 100 * f + 140 * f)) < 0.5, `${cat('a').y}`);
});

test('sniff takes its heights from the stand list', () => {
  const photos = variety({ sit: [100], stand: [60, 90, 120] });
  const w = { id: 55, left: 160, top: 370, right: 980, bottom: 740 };
  const { brain, step, cat } = pickRig([mk('a', { inspectsEdges: true }, photos)], { pickRandom: () => 0.99 });
  brain.setWorld({ displays: [A], windows: [w] });
  Object.assign(cat('a'), { x: 400, y: 370, surface: { type: 'ledge', id: 55, offset: 240 }, state: 'stand', dur: 0 });
  let f;
  for (let i = 0; i < 6000 && cat('a').state !== 'sniff'; i++) step(0.05);
  assert.equal(cat('a').state, 'sniff');
  f = brain.tick().cats[0];
  assert.equal(f.pose, 'stand');
  assert.equal(f.pick, 2, 'picked from the three-photo stand list, not the one-photo sit list');
});

// ---- photo variety: re-entering a state, hop landings, hearts height ----
test('re-entering the state she is already in keeps her pick', () => {
  const photos = variety({ sit: [100], pet: [60, 90, 120] });
  const { brain, cat } = pickRig([mk('a', { rollChance: 0 }, photos)], { pickRandom: () => 0 });
  brain.input({ type: 'pet', id: 'a' });
  const first = cat('a').pick;
  for (let i = 0; i < 4; i++) { brain.input({ type: 'pet', id: 'a' }); assert.equal(cat('a').pick, first); }
});

test('the brief stand after landing uses pick 0 and does not disturb the stand memory', () => {
  const photos = variety({ sit: [100], stand: [60, 90, 120] });
  const { brain, cat } = pickRig([mk('a', {}, photos)], { pickRandom: () => 0.99 });
  const c = cat('a');
  c.state = 'fall'; c.surface = { type: 'air' }; c.data = { vy: 5000 };
  const before = c.lastPick?.stand;
  for (let i = 0; i < 40 && c.state === 'fall'; i++) brain.tick();
  assert.equal(c.state, 'stand');
  assert.equal(c.pick, 0);
  assert.equal(c.lastPick?.stand, before);
});

test('hearts start just above the photo she is shown, not her stand photo', () => {
  const photos = variety({ sit: [100], stand: [140], pet: [60] });
  const { brain, step, cat } = pickRig([mk('a', { rollChance: 0 }, photos)], { pickRandom: () => 0 });
  brain.input({ type: 'pet', id: 'a' });
  assert.equal(cat('a').state, 'pet');
  const f = step(0.01);
  assert.ok(f.floaties.length >= 1);
  for (const fl of f.floaties) assert.ok(Math.abs(fl.y - (cat('a').y - 60 * SIZE.M.photo - 10)) < 0.01, `${fl.y}`);
});

// ---- photo variety: one cuddle picture per pair, chosen by the brain ----
function cuddleRig(counts, pickRandom) {
  const rig = pickRig([mk('a', {}, starters[0].photos), mk('b', {}, starters[1].photos)], { pickRandom });
  rig.brain.setPairs(counts);
  const apart = () => { for (const c of rig.brain.cats.values()) Object.assign(c, { state: 'stand', data: {}, dur: Infinity }); };
  const together = () => {
    const [a, b] = [rig.cat('a'), rig.cat('b')];
    Object.assign(a, { state: 'cuddle', data: { partner: 'b' }, dur: Infinity, x: 500 });
    Object.assign(b, { state: 'cuddle', data: { partner: 'a' }, dur: Infinity, x: 540, y: a.y, surface: a.surface });
  };
  return { ...rig, apart, together };
}

test('a pair keeps one cuddle picture while together and gets a new one next time', () => {
  const { step, apart, together } = cuddleRig({ 'a+b': 3 }, () => 0);
  together();
  const first = step(0.05).pairPicks['a+b'];
  assert.ok(first >= 0 && first < 3);
  for (let k = 0; k < 20; k++) assert.equal(step(0.05).pairPicks['a+b'], first);
  apart();
  assert.deepEqual(step(0.05).pairPicks, {});
  together();
  const second = step(0.05).pairPicks['a+b'];
  assert.notEqual(second, first);
  assert.ok(second >= 0 && second < 3);
});

test('a pair with one picture (or unknown) picks 0 without calling pickRandom', () => {
  const { step, together } = cuddleRig({ 'a+b': 1 }, () => { throw new Error('pickRandom called'); });
  together();
  assert.equal(step(0.05).pairPicks['a+b'], 0);
  const r2 = cuddleRig({}, () => { throw new Error('pickRandom called'); });
  r2.together();
  assert.equal(r2.step(0.05).pairPicks['a+b'], 0);
});

test('3D look: the moving frame rate follows fps3d; pixel stays 50; resting stays 250', () => {
  const at = (settings, state, dur = 600) => {
    const { brain } = rig({ settings: { activity: 'calm', ...settings } });
    for (const c of brain.cats.values()) Object.assign(c, { state, dur, data: {}, t0: 0 });   // long in this state: no fade pending
    return brain.tick().rate;
  };
  assert.equal(at({ look: '3d', fps3d: 60 }, 'walk'), 17);
  assert.equal(at({ look: '3d', fps3d: 30 }, 'walk'), 33);
  assert.equal(at({ look: '3d', fps3d: 20 }, 'walk'), 50);
  assert.equal(at({ look: '3d', fps3d: 12 }, 'walk'), 83);
  assert.equal(at({ look: 'pixel', fps3d: 60 }, 'walk'), 50);
  assert.equal(at({ look: 'photo', fps3d: 60 }, 'walk'), 50);
  assert.equal(at({ look: '3d', fps3d: 60 }, 'sleep'), 250);
});

test('3D look: a cat that just changed state counts as moving for 0.3 s, so the cross-fade gets frames; pixel and photo are unchanged', () => {
  const at = (look, since) => {
    const { brain, cat } = rig({ settings: { activity: 'calm', look, fps3d: 30 } });
    const m = cat('molly');
    for (const c of brain.cats.values()) Object.assign(c, { state: 'sleep', dur: 600, data: {}, t0: 0 });
    brain.tick();
    Object.assign(m, { state: 'sit', dur: 600, data: {}, t0: 100 - since });   // the clock stays at 100: the state is `since` seconds old
    return brain.tick().rate;
  };
  for (const look of ['3d']) {
    assert.equal(at(look, 0.1), 33);
    assert.equal(at(look, 0.25), 33);
    assert.equal(at(look, 0.4), 250);
  }
  assert.equal(at('pixel', 0.1), 250);
  assert.equal(at('photo', 0.1), 250);
});

/* ---------- steering ---------- */

const WIN = { id: 5, left: 600, top: 600, right: 1400, bottom: 1080 };
function steerRig(opts = {}) {
  const r = rig({ displays: [A], windows: [WIN], ...opts });
  const m = r.cat('molly');
  const put = (x, surface) => {
    if (surface) Object.assign(m, { x, y: WIN.top, surface: { type: 'ledge', id: WIN.id, offset: x - WIN.left } });
    else Object.assign(m, { x, y: 1080, surface: { type: 'floor', id: 1 } });
    m.state = 'stand'; m.dur = 60; m.t0 = 1e9;
  };
  return { ...r, m, put, scale: SIZE[r.brain.settings.size].scale };
}
const nextDecision = (c, secs = 60) => { c.dur = secs; };

test('steer: holding right walks right, shift runs faster, release stands', () => {
  const { brain, run, m, put, scale } = steerRig();
  put(300);
  brain.steer('molly');
  assert.equal(brain.steering, 'molly');
  brain.steerInput({ down: ['right'], pressed: [] });
  const x0 = m.x; run(1); const walked = m.x - x0;
  assert.ok(walked > 0 && m.state === 'walk');
  assert.ok(Math.abs(walked - 20 * scale) < 4 * scale, `walk speed ${walked}`);
  brain.steerInput({ down: ['right', 'shift'], pressed: [] });
  const x1 = m.x; run(1);
  assert.ok(Math.abs((m.x - x1) / walked - 2) < 0.2, `ratio ${(m.x - x1) / walked}`);
  brain.steerInput({ down: [], pressed: [] });
  run(0.1);
  assert.equal(m.state, 'stand');
  const x2 = m.x; run(1); assert.equal(m.x, x2);
});

test('steer: up jumps onto the ledge above; with none, a hop in place and back on the same surface', () => {
  const { brain, run, m, put } = steerRig();
  put(1000);
  brain.steer('molly');
  brain.steerInput({ down: ['up'], pressed: ['up'] });
  assert.equal(m.state, 'jump');
  run(2);
  assert.deepEqual([m.surface.type, m.surface.id, m.y], ['ledge', 5, 600]);
  brain.steerInput({ down: [], pressed: [] });
  brain.steerInput({ down: ['up'], pressed: ['up'] });          // nothing above the window top
  assert.equal(m.state, 'jump');
  const x = m.x; run(1.5);
  assert.deepEqual([m.surface.type, m.surface.id, m.y], ['ledge', 5, 600]);
  assert.ok(Math.abs(m.x - x) < 1);
  put(300);                                                       // and on a floor with no window overhead
  brain.steerInput({ down: [], pressed: ['up'] });
  assert.equal(m.state, 'jump');
  run(1.5);
  assert.deepEqual([m.surface.type, m.y], ['floor', 1080]);
});

test('steer: up beside a window side climbs', () => {
  const { brain, run, m, put, scale } = steerRig();
  put(WIN.left - 18 * scale - 2);
  brain.steer('molly');
  brain.steerInput({ down: [], pressed: ['up'] });
  assert.equal(m.state, 'climb');
  run(6);
  assert.deepEqual([m.surface.type, m.surface.id, m.y], ['ledge', 5, 600]);
});

test('steer: keys pressed while she climbs do not start another move; they are not replayed when she is up (the climb guard)', () => {
  const { brain, run, m, put, scale } = steerRig();
  put(WIN.left - 18 * scale - 2);
  brain.steer('molly');
  brain.steerInput({ down: [], pressed: ['up'] });
  assert.equal(m.state, 'climb');
  const ys = [], states = [];
  run(1);   // she is well up the side now
  for (const key of ['up', 'down', 'space', 'z']) { brain.steerInput({ down: [key], pressed: [key] }); run(0.4, () => { if (m.state === 'climb') ys.push(m.y); }); }
  brain.steerInput({ down: [], pressed: [] });
  assert.equal(m.state, 'climb', 'still climbing after four presses: none of them started a jump, a hop or a sleep');
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] <= ys[i - 1], 'she only goes up the side: no restart, no slide down');
  run(6, () => states.push(m.state));
  assert.deepEqual([m.surface.type, m.surface.id, m.y], ['ledge', 5, 600], 'she got to the top');
  // the last key was z (sleep), pressed seconds ago: stale, so she does not drop off to sleep on arrival
  assert.notEqual(m.state, 'sleep'); assert.ok(!states.includes('sleep'));
  assert.ok(Number.isFinite(m.dur));
});

test('steer: down from a ledge lands on the floor below; on a floor it does nothing', () => {
  const { brain, run, m, put } = steerRig();
  put(1000, true);
  brain.steer('molly');
  brain.steerInput({ down: [], pressed: ['down'] });
  assert.equal(m.state, 'jump');
  run(2);
  assert.deepEqual([m.surface.type, m.y], ['floor', 1080]);
  brain.steerInput({ down: [], pressed: ['down'] });
  assert.equal(m.state, 'stand');
});

test('steer: space pounces ahead on her own surface, clamped to it', () => {
  const { brain, run, m, put } = steerRig();
  put(300); m.facing = 1;
  brain.steer('molly');
  brain.steerInput({ down: [], pressed: ['space'] });
  assert.equal(m.state, 'jump');
  run(1.5);
  assert.ok(Math.abs(m.x - 360) < 1 && m.y === 1080);
  put(WIN.right - 20, true); m.facing = 1;
  brain.steerInput({ down: [], pressed: ['space'] });
  run(1.5);
  assert.deepEqual([m.surface.type, m.surface.id], ['ledge', 5]);
  assert.ok(m.x <= WIN.right);
});

test('steer: s/l/z hold the rest until the next input', () => {
  const { brain, run, m, put } = steerRig();
  put(300);
  brain.steer('molly');
  for (const [key, state] of [['s', 'sit'], ['l', 'loaf'], ['z', 'sleep']]) {
    brain.steerInput({ down: [], pressed: [key] });
    run(30);
    assert.equal(m.state, state);
  }
  brain.steerInput({ down: ['left'], pressed: [] });
  run(0.2);
  assert.equal(m.state, 'walk');
});

test('steer: mouse mode walks to the pointer x and goes up when the pointer is over the ledge', () => {
  const { brain, run, m, put } = steerRig();
  put(300);
  brain.setCursor(300, 900);
  brain.steer('molly');
  brain.setCursor(500, 1000);                                     // more than 40 px away: the mouse takes over
  run(4);
  assert.ok(Math.abs(m.x - 500) <= 6, `x ${m.x}`);
  assert.equal(m.state, 'stand');
  brain.setCursor(1000, 560);                                     // over the window's top
  run(8);                                                         // she was by the window's side, so she climbs it
  assert.deepEqual([m.surface.type, m.surface.id], ['ledge', 5]);
  brain.setCursor(1100, 1000);                                    // far below her ledge
  run(3);
  assert.equal(m.surface.type, 'floor');
  brain.setCursor(1100, 1010);                                    // a small move keeps mouse mode; a key takes back over
  brain.steerInput({ down: ['left'], pressed: [] });
  const x = m.x; run(1);
  assert.ok(m.x < x);
});

test('steer: 60 s idle releases her; the other cat kept deciding throughout', () => {
  const { brain, run, m, put, cat } = steerRig();
  put(300);
  brain.steer('molly');
  const states = new Set();
  run(59, () => states.add(cat('ciggy').state));
  assert.equal(brain.steering, 'molly');
  assert.ok(states.size > 1, [...states].join());
  brain.steerInput({ down: [], pressed: ['z'] });
  run(59);
  assert.equal(brain.steering, 'molly');
  run(2);
  assert.equal(brain.steering, null);
  assert.notEqual(m.dur, Infinity);                              // a held rest ends with steering
});

test('steer: ignored while paused; pause and hiding stop steering', () => {
  const { brain, cat } = steerRig();
  brain.setSettings({ paused: true });
  brain.steer('molly');
  assert.equal(brain.steering, null);
  brain.setSettings({ paused: false });
  brain.steer('nobody');
  assert.equal(brain.steering, null);
  brain.steer('molly');
  assert.equal(brain.steering, 'molly');
  brain.setSettings({ paused: true });
  assert.equal(brain.steering, null);
  brain.setSettings({ paused: false });
  brain.steer('molly');
  brain.setSettings({ cats: { molly: { shown: false } } });
  assert.equal(brain.steering, null);
  brain.steer('molly');
  assert.equal(brain.steering, null);
  assert.equal(cat('molly'), undefined);
});

test('steer: a cuddling cat\'s cuddle ends for both; a held cat stays held, then steering resumes after release', () => {
  const { brain, run, m, put, cat } = steerRig();
  put(300);
  const c = cat('ciggy');
  Object.assign(c, { x: 340, y: 1080, surface: { type: 'floor', id: 1 }, state: 'cuddle', dur: 60, t0: 1e9, data: { partner: 'molly' } });
  Object.assign(m, { state: 'cuddle', data: { partner: 'ciggy' } });
  brain.steer('molly');
  assert.notEqual(m.state, 'cuddle');
  assert.notEqual(c.state, 'cuddle');
  brain.steer(null);
  put(300);
  brain.steer('molly');
  brain.setCursor(300, 1000);
  brain.input({ type: 'grab', id: 'molly' });
  brain.steerInput({ down: ['right'], pressed: [] });
  run(1);
  assert.equal(m.state, 'held');
  assert.equal(brain.steering, 'molly');
  brain.input({ type: 'release' });
  run(1.5);
  const x = m.x; run(1);
  assert.equal(m.state, 'walk');
  assert.ok(m.x > x);
});

test('steer: other cats do not cuddle, play with the toy or follow the cursor to the steered cat', () => {
  const { brain, run, m, put, cat } = steerRig({ settings: { activity: 'calm' } });
  put(300); m.state = 'sit'; m.dur = Infinity;
  Object.assign(cat('ciggy'), { x: 360, y: 1080, surface: { type: 'floor', id: 1 }, state: 'stand', dur: 0 });
  brain.steer('molly');
  brain.steerInput({ down: [], pressed: ['s'] });
  brain.tossToy();
  let cuddled = false;
  run(40, f => { if (f.cats.some(a => a.state === 'cuddle')) cuddled = true; });
  assert.equal(cuddled, false);
  assert.equal(m.state, 'sit');
  brain.setCursor(m.x + 100, m.y - 40); brain.setCursor(m.x + 105, m.y - 40);
  assert.equal(m.state, 'sit');
});

test('steer: a frozen screen (fullscreen app) freezes her, and steering survives it', () => {
  const { brain, run, m, put } = steerRig();
  put(300);
  brain.steer('molly');
  brain.setWorld({ displays: [{ ...A, covered: true }], windows: [WIN] });
  brain.steerInput({ down: ['right'], pressed: [] });
  const x = m.x; run(3);
  assert.equal(m.x, x);
  assert.equal(brain.steering, 'molly');
  brain.setWorld({ displays: [A], windows: [WIN] });
  run(1);
  assert.ok(m.x > x);
});

test('frame.steered is the id while steering, else null', () => {
  const { brain } = steerRig();
  assert.equal(brain.tick().steered, null);
  brain.steer('ciggy');
  assert.equal(brain.tick().steered, 'ciggy');
  brain.steer(null);
  assert.equal(brain.tick().steered, null);
});

test('steer: a standing cat in mouse mode re-plans at most every 0.25 s', () => {
  // snow off: in winter every frame hands the ledges to the overlay, which would count as a read
  const { brain, run, m, put } = steerRig({ settings: { snow: 'off', cats: { ciggy: { shown: false } } } });
  put(300); m.dur = 0;
  brain.setCursor(300, 900);
  brain.steer('molly');
  brain.setCursor(303, 1000);                                     // mouse mode, but she is already under it
  let reads = 0, ledges = brain.world.ledges;
  Object.defineProperty(brain.world, 'ledges', { get() { reads++; return ledges; } });   // each plan reads the ledges once
  run(1);
  assert.ok(reads >= 1 && reads <= 5, `plans ${reads}`);
});

test('steer: a press just before landing is applied after it; an older one is dropped', () => {
  for (const [wait, expectJump] of [[0.25, true], [0, false]]) {
    const { brain, run, m, put } = steerRig();
    put(1000);
    brain.steer('molly');
    brain.steerInput({ down: [], pressed: ['space'] });          // a 0.44 s hop
    assert.equal(m.state, 'jump');
    run(wait);
    brain.steerInput({ down: ['up'], pressed: ['up'] });
    let guard = 0;
    while (m.state === 'jump' && guard++ < 40) run(0.05);
    assert.equal(m.state, 'stand');
    run(0.05);
    assert.equal(m.state === 'jump', expectJump, `wait ${wait}: ${m.state}`);
  }
});

/* ---------- steering: final-review fixes ---------- */

const twoRig = (opts = {}) => {
  const r = rig({ displays: [A, B], windows: [], settings: { cats: { ciggy: { shown: false } } }, ...opts });
  const m = r.cat('molly');
  const put = (x, floorId = 1) => {
    const d = floorId === 1 ? A : B;
    Object.assign(m, { x, y: d.work.y + d.work.height, surface: { type: 'floor', id: floorId }, state: 'stand', dur: 60, t0: 1e9 });
  };
  return { ...r, m, put };
};

test('steer: a covered screen does not renew the idle timer (keys or mouse), so the keys are freed at 60 s', () => {
  for (const viaMouse of [false, true]) {
    const { brain, run, m, put } = steerRig();
    put(300);
    brain.steer('molly');
    brain.setCursor(300, 900);
    brain.setWorld({ windows: [], displays: [{ ...A, covered: true }] });   // the screen is taken by a fullscreen app
    for (let s = 0; s < 58; s++) {
      if (viaMouse) brain.setCursor(300 + s * 7, 900); else brain.steerInput({ down: ['right'], pressed: ['up'] });
      run(1);
    }
    assert.equal(brain.steering, 'molly');
    run(3);
    assert.equal(brain.steering, null, viaMouse ? 'mouse' : 'keys');
  }
});

test('steer: small pointer moves renew the idle timer in key mode, without leaving key mode', () => {
  const { brain, run, m, put } = steerRig();
  put(300);
  brain.steer('molly');
  brain.setCursor(300, 900);
  brain.steerInput({ down: ['right'], pressed: [] });
  brain.steerInput({ down: [], pressed: [] });
  for (let i = 0; i < 4; i++) {                                    // 10 px every 30 s for 2 minutes, back and forth
    run(30);
    brain.setCursor(i % 2 ? 300 : 310, 900);
    assert.equal(brain.steering, 'molly', `at ${(i + 1) * 30} s`);
  }
  assert.equal(brain.steering, 'molly');
  const x0 = m.x;                                                  // still key mode: a held arrow drives her, the pointer does not
  brain.steerInput({ down: ['left'], pressed: [] });
  run(1);
  assert.ok(m.x < x0, `x ${m.x} vs ${x0}`);
});

test('steer: a move just under 40 px from the last key stays in key mode, just over switches to mouse mode', () => {
  for (const [dx, mouse] of [[39, false], [41, true]]) {
    const { brain, run, m, put } = steerRig();
    put(100);
    brain.steer('molly');
    brain.setCursor(300, 900);
    brain.steerInput({ down: ['right'], pressed: [] });
    brain.steerInput({ down: [], pressed: [] });
    run(0.5);
    const x0 = m.x;
    brain.setCursor(300 + dx, 900);
    run(4);
    if (mouse) assert.ok(m.x > x0 + 20, `dx ${dx}: x ${m.x} vs ${x0}`);
    else assert.ok(Math.abs(m.x - x0) < 1, `dx ${dx}: x ${m.x} vs ${x0}`);
  }
});

test('steer: the first cursor point after steering began with none known is a reference, not a movement', () => {
  const { brain, run, m, put } = steerRig();
  put(100);
  brain.steer('molly');
  run(50);
  brain.setCursor(500, 900);
  const x0 = m.x;
  run(4);
  assert.ok(Math.abs(m.x - x0) < 1, 'she did not head for the pointer');
  run(8);
  assert.equal(brain.steering, null);                              // 50 s + 12 s: the first point did not renew
});

test('steer: no key and no pointer movement for 60 s ends steering', () => {
  const { brain, run, put } = steerRig();
  put(300);
  brain.steer('molly');
  brain.setCursor(300, 900);
  brain.steerInput({ down: ['right'], pressed: [] });
  brain.steerInput({ down: [], pressed: [] });
  run(58);
  assert.equal(brain.steering, 'molly');
  run(4);
  assert.equal(brain.steering, null);
});

test('steer: setCursor with the same coordinates is not movement and does not renew', () => {
  for (const mouseMode of [false, true]) {
    const { brain, run, put } = steerRig();
    put(300);
    brain.steer('molly');
    brain.setCursor(300, 900);
    if (!mouseMode) { brain.steerInput({ down: ['right'], pressed: [] }); brain.steerInput({ down: [], pressed: [] }); }
    else brain.setCursor(500, 900);
    for (let s = 0; s < 58; s++) { brain.setCursor(mouseMode ? 500 : 300, 900); run(1); }
    assert.equal(brain.steering, 'molly');
    run(4);
    assert.equal(brain.steering, null, mouseMode ? 'mouse' : 'key');
  }
});

test('steer: pointer movement while her screen is covered does not renew in key mode either', () => {
  const { brain, run, put } = steerRig();
  put(300);
  brain.steer('molly');
  brain.setCursor(300, 900);
  brain.steerInput({ down: ['right'], pressed: [] });
  brain.steerInput({ down: [], pressed: [] });
  brain.setWorld({ windows: [], displays: [{ ...A, covered: true }] });
  for (let s = 0; s < 58; s++) { brain.setCursor(300 + (s % 2) * 10, 900); run(1); }
  assert.equal(brain.steering, 'molly');
  run(4);
  assert.equal(brain.steering, null);
});

test('steer: holding right at the floor edge crosses to the neighbouring screen; left crosses back', () => {
  const { brain, run, m, put } = twoRig();
  put(1700);
  brain.steer('molly');
  brain.steerInput({ down: ['right'], pressed: [] });
  run(12);
  assert.equal(m.surface.id, 2, `x ${m.x}`);
  assert.ok(m.x >= 1968, `x ${m.x}`);
  brain.steerInput({ down: ['left'], pressed: [] });
  run(40);
  assert.equal(m.surface.id, 1);
});

test('steer: she stops at the edge instead of crossing onto a covered screen, or at the far edge of the last one', () => {
  const { brain, run, m, put } = twoRig({ displays: [A, { ...B, covered: true }] });
  put(1700);
  brain.steer('molly');
  brain.steerInput({ down: ['right'], pressed: [] });
  run(12);
  assert.equal(m.surface.id, 1);
  assert.ok(m.x <= 1920);
  assert.equal(m.state, 'stand');
});

test('steer: in mouse mode, with the pointer on another unblocked floor, she walks to the edge and crosses', () => {
  const { brain, run, m, put } = twoRig();
  put(1700);
  brain.setCursor(1700, 900);
  brain.steer('molly');
  brain.setCursor(2600, 1300);                                    // far from the last key: the mouse takes over, over screen B
  run(12);
  assert.equal(m.surface.id, 2);
  run(12);
  assert.ok(Math.abs(m.x - 2600) <= 6, `x ${m.x}`);
});

test('steer: in mouse mode a pointer on a covered screen does not pull her across', () => {
  const { brain, run, m, put } = twoRig({ displays: [A, { ...B, covered: true }] });
  put(1700);
  brain.setCursor(1700, 900);
  brain.steer('molly');
  brain.setCursor(2600, 1300);
  run(12);
  assert.equal(m.surface.id, 1);
});

test('steer: stopping while she walks makes her stand; a held rest gets a finite normal length', () => {
  const { brain, run, m, put } = steerRig();
  put(300);
  brain.steer('molly');
  brain.steerInput({ down: ['right'], pressed: [] });
  run(1);
  assert.equal(m.state, 'walk');
  brain.steer(null);
  assert.equal(m.state, 'stand');
  for (const [key, state, lo, hi] of [['s', 'sit', 5, 15], ['l', 'loaf', 5, 15], ['z', 'sleep', 20, 40]]) {
    put(300);
    brain.steer('molly');
    brain.steerInput({ down: [], pressed: [key] });
    run(1);
    assert.equal(m.state, state);
    assert.equal(m.dur, Infinity);
    brain.steer(null);
    assert.equal(m.state, state, 'she keeps resting, not snapping to stand');
    assert.ok(Number.isFinite(m.dur));
    assert.ok(m.dur >= lo && m.dur <= hi + 5, `${state} rests ${m.dur}`);
  }
});

test('steer: the brain runs at 33 ms while steering in every look', () => {
  for (const look of ['pixel', 'photo', '3d']) {
    const { brain, m, put } = steerRig({ settings: { look, fps3d: 20 } });
    put(300);
    brain.steer('molly');
    brain.steerInput({ down: ['right'], pressed: [] });
    assert.equal(brain.tick().rate, 33, look);
  }
});

/* ---- the ground shadow's surface (frame gy) ---- */

test('brain: gy finite for hop, fall, jump with dur 0, null floor', () => {
  const win = { id: 11, left: 300, top: 400, right: 800, bottom: 700 };
  const r = rig({ displays: [A], windows: [win], settings: { cats: { ciggy: { shown: false } } } });
  const m = r.cat('molly'), floorY = A.work.y + A.work.height;
  const gyOf = () => r.brain.tick().cats.find(c => c.id === 'molly').gy;
  // standing: her own feet
  Object.assign(m, { x: 900, y: floorY, surface: { type: 'floor', id: 1 }, state: 'stand', dur: 1e9, t0: 1e9, data: {} });
  assert.equal(gyOf(), floorY);
  // a hop from the window top down to the floor: the ground slides from where she left to where she lands
  Object.assign(m, { x: 500, y: 400, surface: { type: 'air' }, state: 'jump', dur: 1, t0: 1e9, data: { x0: 500, y0: 400, tx: 900, ty: floorY, arc: 60, surface: { type: 'floor', id: 1 }, offset: null } });
  assert.equal(gyOf(), 400);   // not yet started (the clock is behind t0): the ground is where she left
  const rr = rig({ displays: [A], windows: [win], settings: { cats: { ciggy: { shown: false } } } });
  const mm = rr.cat('molly');
  rr.run(0.1);
  Object.assign(mm, { x: 500, y: 400, surface: { type: 'air' }, state: 'jump', dur: 1, t0: 100.1, data: { x0: 500, y0: 400, tx: 900, ty: floorY, arc: 60, surface: { type: 'floor', id: 1 }, offset: null } });
  const seen = [];
  rr.run(0.9, f => { const c = f.cats.find(k => k.id === 'molly'); if (c.state === 'jump') seen.push(c.gy); });
  assert.ok(seen.length > 5 && seen.every(Number.isFinite), 'finite all the way');
  assert.ok(seen[0] < 460 && seen[seen.length - 1] > floorY - 100, `slides ${seen[0]} .. ${seen[seen.length - 1]}`);
  assert.ok(seen.every((g, i) => i === 0 || g >= seen[i - 1]), 'monotonic towards the landing');
  // dur 0: u would be NaN; gy stays finite and is the landing line
  Object.assign(mm, { x: 500, y: 400, surface: { type: 'air' }, state: 'jump', dur: 0, t0: 1e9, data: { x0: 500, y0: 400, tx: 900, ty: floorY, arc: 60, surface: { type: 'floor', id: 1 }, offset: null } });
  const z = rr.brain.tick().cats.find(c => c.id === 'molly');
  assert.ok(Number.isFinite(z.gy), `dur 0 gy ${z.gy}`);
  // a fall: the surface under her (the floor here)
  Object.assign(mm, { x: 900, y: 200, surface: { type: 'air' }, state: 'fall', dur: 1e9, t0: 1e9, data: { vy: 0 } });
  assert.equal(rr.brain.tick().cats.find(c => c.id === 'molly').gy, floorY);
  // a fall over a window top: its top is the surface
  Object.assign(mm, { x: 500, y: 200, surface: { type: 'air' }, state: 'fall', dur: 1e9, t0: 1e9, data: { vy: 0 } });
  assert.equal(rr.brain.tick().cats.find(c => c.id === 'molly').gy, 400);
  // a fall with the world gone from under her: no crash, no gy
  rr.brain.setWorld({ windows: [], displays: [] });
  Object.assign(mm, { x: 500, y: 200, surface: { type: 'air' }, state: 'fall', dur: 1e9, t0: 1e9, data: { vy: 0 } });
  let f; assert.doesNotThrow(() => { f = rr.brain.tick(); });
  const fc = f.cats.find(c => c.id === 'molly');
  assert.ok(fc.gy == null || Number.isFinite(fc.gy));
  // held and climbing: none
  for (const state of ['held', 'climb']) {
    rr.brain.setWorld({ windows: [win], displays: [A] });
    Object.assign(mm, { x: 300, y: 500, surface: { type: 'air' }, state, dur: 1e9, t0: 1e9, data: { id: 11, side: 'left', offset: 100 } });
    assert.equal(rr.brain.tick().cats.find(c => c.id === 'molly').gy ?? null, null, state);
  }
});

test('brain: exiting cats keep their ground until gone; gone cats are not in the frame', () => {
  const r = rig({ displays: [A] });
  let f0; r.run(0.2, f => { f0 = f; });
  for (const c of f0.cats) assert.ok(Number.isFinite(c.gy), c.id);
  r.brain.setAway(true);
  let sawExit = false;
  r.run(1, f => { for (const c of f.cats) if (r.cat(c.id).exit) { sawExit = true; assert.ok(Number.isFinite(c.gy), c.id + ' exiting keeps her shadow surface'); } });
  assert.ok(sawExit, 'a cat was seen leaving');
  r.run(60);
  assert.equal(r.brain.away, true);
  assert.equal(r.brain.tick().cats.length, 0);
});

test('brain: a steered cat keeps her ground height', () => {
  const r = rig({ displays: [A], settings: { cats: { ciggy: { shown: false } } } });
  r.run(0.3);
  r.brain.steer('molly');
  let last; r.run(0.2, f => { last = f; });
  const c = last.cats.find(k => k.id === 'molly');
  assert.ok(Number.isFinite(c.gy));
});

test("brain: every part's cursor hook sees a move even when an earlier part claims it", async () => {
  const { fileURLToPath } = await import('node:url');
  const { loadCats } = await import('../src/main/catstore.mjs');
  const cats = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
  const seen = [];
  const mk = (name, claim) => () => ({ cursor: (x, y, moved) => { seen.push([name, moved]); return claim; } });
  let clock = 1;
  const brain = createBrain({ now: () => clock, random: seeded(3), partRandom: seeded(503), cats, partFactories: [mk('a', true), mk('b', false)] });
  brain.setSettings({});
  brain.setWorld({ windows: [], displays: [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 } }] });
  brain.setCursor(10, 10); brain.setCursor(20, 10);
  assert.deepEqual(seen.slice(-2), [['a', true], ['b', true]]);
});
