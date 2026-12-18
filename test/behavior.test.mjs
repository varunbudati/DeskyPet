import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWorld } from '../src/renderer/logic/surfaces.mjs';
import { ACTIVITY, IDENTITY, WEIGHT_KEYS, combineMods, combineModsList, chooseAction, planAscent, planRoam, wantsCuddle, ledgeAboveAt, surfaceBelowAt } from '../src/renderer/logic/behavior.mjs';

const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
const D = [A];
const win = (id, left, top, right, bottom) => ({ id, left, top, right, bottom });
const FLOOR = { type: 'floor', id: 1, y: 1080 };
const FLOOR_B = { type: 'floor', id: 2, y: 1440 };
const cat = (x, surface = FLOOR) => ({ x, y: surface.y, surface, halfWidth: 40 });

// Small deterministic generator so every seed is reproducible.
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
const methods = (c, world, n = 300) => {
  const seen = new Set();
  for (let s = 1; s <= n; s++) { const p = planAscent(c, world, seeded(s)); if (p) seen.add(p.method); }
  return seen;
};

test('Molly favours high perches and Ciggy inspects a nearby ledge edge', () => {
  const world = computeWorld([win(8, 300, 720, 700, 950), win(9, 900, 300, 1400, 850)], D);
  assert.equal(planAscent({ ...cat(450), traits: { likesHeights: true } }, world, () => 0.1).ledgeId, 9);
  const ciggy = { ...cat(400, { type: 'ledge', id: 8, y: 720 }), traits: { inspectsEdges: true } };
  assert.deepEqual(chooseAction(ciggy, world, () => 0.1), { type: 'inspectEdge', tx: 340, facing: -1 });
});

test('activity tables cover every action', () => {
  for (const level of ['calm', 'normal', 'playful', 'reduced']) {
    assert.deepEqual(Object.keys(ACTIVITY[level]).sort(), ['ascend', 'descend', 'loaf', 'roam', 'sit', 'sleep', 'walk']);
  }
});

test('a ledge 600 px up is reached by leap or climb, never a hop', () => {
  const world = computeWorld([win(1, 600, 480, 1200, 1080)], D);
  const seen = methods(cat(400), world);
  assert.equal(seen.has('hop'), false);
  assert.equal(seen.has('leap'), true);
  assert.equal(seen.has('climb'), true);
});

test('a ledge 200 px up and close by can be hopped onto', () => {
  const world = computeWorld([win(1, 450, 880, 750, 1080)], D);
  assert.equal(methods(cat(500), world).has('hop'), true);
});

test('climb is never chosen when the window side stops well above the cat', () => {
  const world = computeWorld([win(1, 600, 300, 1200, 900)], D);
  const seen = methods(cat(400), world);
  assert.equal(seen.has('climb'), false);
  assert.equal(seen.has('leap'), true);
});

test('a climb plan says where to stand and which side to climb', () => {
  const world = computeWorld([win(1, 600, 480, 1200, 1080)], D);
  for (let s = 1; s <= 300; s++) {
    const p = planAscent(cat(400), world, seeded(s));
    if (p?.method !== 'climb') continue;
    assert.equal(p.ledgeId, 1);
    assert.equal(p.ty, 480);
    assert.ok(['left', 'right'].includes(p.via.side));
    assert.equal(p.via.x, p.via.side === 'left' ? 600 : 1200);
    assert.equal(p.via.y0, 480);
    return;
  }
  assert.fail('no climb plan in 300 seeds');
});

test('ledges on a blocked display (fullscreen app) are never targets', () => {
  const world = { ...computeWorld([win(1, 2500, 1100, 3200, 1440)], [A, B]), blocked: new Set([2]) };
  assert.equal(planAscent(cat(3000, FLOOR_B), world, seeded(1)), null);
});

test('with no ledges, ascend is never chosen and planAscent returns null', () => {
  const world = computeWorld([], D);
  assert.equal(planAscent(cat(400), world, seeded(1)), null);
  for (let s = 1; s <= 300; s++) assert.notEqual(chooseAction(cat(400), world, seeded(s), 'playful').type, 'ascend');
});

test('walk targets stay on the current surface, inside the walls', () => {
  const world = computeWorld([win(1, 600, 400, 1000, 800)], D);
  const onLedge = cat(800, { type: 'ledge', id: 1, y: 400 });
  for (let s = 1; s <= 300; s++) {
    const a = chooseAction(cat(400), world, seeded(s), 'playful');
    if (a.type === 'walk') assert.ok(a.tx >= 48 + 40 && a.tx <= 1920 - 40, `floor tx ${a.tx}`);
    const b = chooseAction(onLedge, world, seeded(s), 'playful');
    if (b.type === 'walk') assert.ok(b.tx >= 640 && b.tx <= 960, `ledge tx ${b.tx}`);
  }
});

test('walking on the second display stays on its floor', () => {
  const world = computeWorld([], [A, B]);
  for (let s = 1; s <= 300; s++) {
    const a = chooseAction(cat(3000, FLOOR_B), world, seeded(s), 'playful');
    if (a.type === 'walk') assert.ok(a.tx >= 1968 + 40 && a.tx <= 4480 - 40, `tx ${a.tx}`);
  }
});

test('descend is only chosen from a ledge and lands on a lower surface', () => {
  const world = computeWorld([win(1, 600, 400, 1000, 800)], D);
  const onLedge = cat(800, { type: 'ledge', id: 1, y: 400 });
  let sawDescend = false;
  for (let s = 1; s <= 300; s++) {
    assert.notEqual(chooseAction(cat(400), world, seeded(s), 'playful').type, 'descend');
    const a = chooseAction(onLedge, world, seeded(s), 'playful');
    if (a.type !== 'descend') continue;
    sawDescend = true;
    assert.ok(a.ty > 400);
    assert.ok(a.tx >= 88 && a.tx <= 1880);
  }
  assert.equal(sawDescend, true);
});

test('rests come with a duration', () => {
  const world = computeWorld([], D);
  for (let s = 1; s <= 100; s++) {
    const a = chooseAction(cat(400), world, seeded(s), 'calm');
    if (['sit', 'loaf', 'sleep'].includes(a.type)) assert.ok(a.dur > 0);
  }
});

test('with one display, a cat never roams', () => {
  const world = computeWorld([], D);
  assert.equal(planRoam(cat(400), world, seeded(1)), null);
  for (let s = 1; s <= 300; s++) assert.notEqual(chooseAction(cat(400), world, seeded(s), 'playful').type, 'roam');
});

test('roaming right: walk to the right edge, then drop onto the next screen near its left edge', () => {
  const world = computeWorld([], [A, B]);
  const p = planRoam(cat(400), world, seeded(3));
  assert.equal(p.edgeX, 1880);                 // floor A right end minus half a cat
  assert.ok(p.tx >= 2008 && p.tx <= 2008 + 120, `tx ${p.tx}`);
  assert.equal(p.ty, 1440);
  assert.deepEqual(p.surface, { type: 'floor', id: 2, y: 1440 });
  assert.equal(p.method, 'hop');                // a short drop down
});

test('roaming left back up 360 px is a leap', () => {
  const world = computeWorld([], [A, B]);
  const p = planRoam(cat(3000, FLOOR_B), world, seeded(3));
  assert.equal(p.edgeX, 2008);
  assert.ok(p.tx <= 1880 && p.tx >= 1880 - 120, `tx ${p.tx}`);
  assert.equal(p.ty, 1080);
  assert.equal(p.method, 'leap');
});

test('a cat never roams onto a blocked display', () => {
  const world = { ...computeWorld([], [A, B]), blocked: new Set([2]) };
  assert.equal(planRoam(cat(400), world, seeded(1)), null);
});

test('roam is only offered from a floor, and playful cats do roam', () => {
  const world = computeWorld([win(1, 600, 400, 1000, 800)], [A, B]);
  const onLedge = cat(800, { type: 'ledge', id: 1, y: 400 });
  let roamed = false;
  for (let s = 1; s <= 300; s++) {
    assert.notEqual(chooseAction(onLedge, world, seeded(s), 'playful').type, 'roam');
    const a = chooseAction(cat(400), world, seeded(s), 'playful');
    if (a.type === 'roam') { roamed = true; assert.equal(a.plan.surface.id, 2); }
  }
  assert.equal(roamed, true);
});

test('cats only cuddle on the same surface and close together', () => {
  const ledge = { type: 'ledge', id: 1, y: 400 };
  const always = () => 0;
  assert.equal(wantsCuddle(cat(400), cat(500, ledge), always), false);
  assert.equal(wantsCuddle(cat(400), cat(600), always), false);
  assert.equal(wantsCuddle(cat(400), cat(520), always), true);
  assert.equal(wantsCuddle(cat(700, ledge), cat(800, ledge), always), true);
  assert.equal(wantsCuddle(cat(700, ledge), cat(800, { type: 'ledge', id: 2, y: 400 }), always), false);
  assert.equal(wantsCuddle(cat(1900), cat(1990, FLOOR_B), always), false);
});

test('a climb uses the nearer side of the window', () => {
  const world = computeWorld([win(1, 600, 480, 1200, 1080)], D);
  for (let s = 1; s <= 300; s++) {
    const p = planAscent(cat(1500), world, seeded(s));
    if (p?.method === 'climb') assert.equal(p.via.side, 'right');
    const q = planAscent(cat(300), world, seeded(s));
    if (q?.method === 'climb') assert.equal(q.via.side, 'left');
  }
});

// Cats are data now: behaviour follows traits, never ids.
test('a cat with likesHeights picks the highest ledge at least 70% of the time; one without does not', () => {
  const world = computeWorld([win(8, 300, 720, 700, 950), win(9, 900, 300, 1400, 850)], D);
  const share = traits => {
    let high = 0;
    for (let s = 1; s <= 300; s++) if (planAscent({ ...cat(450), id: 'x', traits }, world, seeded(s)).ledgeId === 9) high++;
    return high / 300;
  };
  assert.ok(share({ likesHeights: true }) >= 0.7, 'with the trait');
  assert.ok(share({ likesHeights: false }) < 0.7, 'without it');
  assert.ok(share(undefined) < 0.7, 'with no traits at all');
});

test('only a cat with inspectsEdges sniffs a ledge edge', () => {
  const world = computeWorld([win(8, 300, 720, 700, 950)], D);
  const onLedge = traits => ({ ...cat(400, { type: 'ledge', id: 8, y: 720 }), id: 'molly', traits });
  assert.equal(chooseAction(onLedge({ inspectsEdges: true }), world, () => 0.1).type, 'inspectEdge');
  assert.notEqual(chooseAction(onLedge({ likesHeights: true }), world, () => 0.1).type, 'inspectEdge');
});

test('ledgeAboveAt picks the nearest ledge over x, and none when there is nothing to land on', () => {
  const world = computeWorld([win(8, 300, 600, 900, 950), win(9, 400, 300, 800, 500)], D);
  assert.equal(ledgeAboveAt(cat(500), world, 500).id, 8);                       // the lower of the two
  assert.equal(ledgeAboveAt(cat(500, { type: 'ledge', id: 8, y: 600 }), world, 500).id, 9);   // from the lower one, the next up
  assert.equal(ledgeAboveAt(cat(500), world, 1500), null);                      // nothing over x
  assert.equal(ledgeAboveAt(cat(500, { type: 'ledge', id: 9, y: 300 }), world, 500), null);   // already on top
});

test('surfaceBelowAt gives the surface a hop down lands on, and nothing from a floor or a covered screen', () => {
  const world = computeWorld([win(8, 300, 600, 900, 950), win(9, 400, 300, 800, 500)], D);
  const top = { type: 'ledge', id: 9, y: 300 };
  const d = surfaceBelowAt(cat(500, top), world, 500);
  assert.deepEqual(d.surface, { type: 'ledge', id: 8, y: 600 });
  assert.equal(d.ty, 600);
  const off = surfaceBelowAt(cat(790, top), world, 1000);                       // past the window: down to the floor, clamped
  assert.deepEqual(off.surface, { type: 'floor', id: 1, y: 1080 });
  assert.equal(surfaceBelowAt(cat(500), world, 500), null);
  world.blocked = new Set([1]);
  assert.equal(surfaceBelowAt(cat(790, top), world, 1000), null);
});

test('the reduced profile (reduce motion) never roams and is the calmest walker', () => {
  assert.equal(ACTIVITY.reduced.roam, 0);
  assert.ok(ACTIVITY.reduced.walk < ACTIVITY.calm.walk + 1 && ACTIVITY.reduced.sleep >= ACTIVITY.calm.sleep);
  const world = computeWorld([], [A, B]);
  for (let s = 1; s <= 300; s++) assert.notEqual(chooseAction(cat(400), world, seeded(s), 'reduced').type, 'roam');
});

// A generator that counts its draws, so "draw-for-draw identical" is checkable.
const counted = seed => { const r = seeded(seed); const f = () => { f.n++; return r(); }; f.n = 0; return f; };

test('behavior: neutral mods are draw-for-draw identical over 400 seeds', () => {
  const world = computeWorld([win(1, 450, 880, 750, 1080), win(2, 900, 300, 1400, 850)], [A, B]);
  const cats = [
    { ...cat(500), traits: { likesHeights: true } },
    { ...cat(800, { type: 'ledge', id: 2, y: 300 }), traits: { inspectsEdges: true } },
    cat(300, { type: 'ledge', id: 1, y: 880 }),
    cat(1200),
  ];
  const neutral = [undefined, IDENTITY, combineMods(), combineMods(IDENTITY, null, {}), { weights: {} }, {}];
  for (const activity of ['calm', 'normal', 'playful', 'reduced']) {
    for (let seed = 1; seed <= 400; seed++) {
      const c = cats[seed % cats.length];
      const base = counted(seed), want = chooseAction(c, world, base, activity);
      for (const mods of neutral) {
        const r = counted(seed);
        assert.deepEqual(chooseAction(c, world, r, activity, mods), want, `${activity} seed ${seed}`);
        assert.equal(r.n, base.n, `draws, ${activity} seed ${seed}`);
      }
    }
  }
  assert.deepEqual(wantsCuddle(cat(100), cat(130), () => 0.2), wantsCuddle(cat(100), cat(130), () => 0.2, 1));
});

test('behavior: mods multiply: weights, rest, reach, and combineMods ignores junk', () => {
  const world = computeWorld([], D);
  const c = cat(500);
  const tally = mods => {
    const n = {};
    for (let s = 1; s <= 600; s++) { const a = chooseAction(c, world, seeded(s), 'normal', mods); n[a.type] = (n[a.type] || 0) + 1; }
    return n;
  };
  const base = tally(IDENTITY);
  const sleepy = tally(combineMods({ weights: { sleep: 8 } }));
  assert.ok(sleepy.sleep > base.sleep * 1.5, 'sleep weight raises sleeps');
  assert.equal(tally(combineMods({ weights: { walk: 0 } })).walk ?? 0, 0);
  const slow = chooseAction(c, world, () => 0.5, 'normal', combineMods({ weights: { sit: 100 } }));
  assert.equal(slow.type, 'sit');
  const long = chooseAction(c, world, () => 0.5, 'normal', combineMods({ weights: { sit: 1000 }, rest: 2 }));
  const norm = chooseAction(c, world, () => 0.5, 'normal', combineMods({ weights: { sit: 1000 } }));
  assert.equal(long.dur, norm.dur * 2);
  const m = combineMods({ speed: 2, weights: { walk: 3 } }, { speed: 1.5, weights: { walk: 2, bogus: 9 } }, { speed: NaN, rest: 'x' }, null);
  assert.equal(m.speed, 3); assert.equal(m.weights.walk, 6); assert.equal(m.rest, 1); assert.equal(m.weights.bogus, undefined);
  assert.deepEqual(Object.keys(IDENTITY.weights), [...WEIGHT_KEYS]);
  assert.ok(Object.isFrozen(IDENTITY) && Object.isFrozen(IDENTITY.weights));
  // reach: a ledge that a hop cannot span with reach 1 can be hopped with a longer reach
  const w2 = computeWorld([win(1, 900, 640, 1500, 1080)], D);
  const far = cat(500);
  const hops = reach => { let n = 0; for (let s = 1; s <= 300; s++) if (planAscent(far, w2, seeded(s), reach)?.method === 'hop') n++; return n; };
  assert.equal(hops(1), 0);
  assert.ok(hops(3) > 0);
});

test('combineModsList: the same result as combineMods, shared for frozen inputs, and the caller may reuse its array', () => {
  const a = Object.freeze({ speed: 1.2 }), b = Object.freeze({ speed: 0.5, gap: 2 });
  const list = [a, null, b];
  const r = combineModsList(list);
  assert.equal(r, combineMods(a, b)); assert.equal(r.speed, 0.6); assert.equal(r.gap, 2);
  list.length = 0; list.push(a);
  assert.equal(combineModsList(list), combineMods(a));
  const loose = combineModsList([{ speed: 2 }]); loose.speed = 9;                 // not frozen: a fresh object each time
  assert.equal(combineModsList([{ speed: 2 }]).speed, 2);
});
