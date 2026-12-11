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
  const brain = createBrain({ now: () => clock, random: seeded(seed), cats: starters });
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
  const brain = createBrain({ now: () => time, cats: starters });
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
const manyRig = (cats, settings = {}) => {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(3), cats });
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
  const { brain, run, cat } = manyRig([mk('a'), mk('b'), mk('c')], { activity: 'calm' });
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
  const brain = createBrain({ now: () => clock, random: seeded(3), pickRandom, cats });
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
