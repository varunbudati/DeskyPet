import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { computeWorld } from '../src/renderer/logic/surfaces.mjs';
import { FALL_FPS, LIGHT_FALL_FPS, fallStyle, createFallClock, flakeCount, landingY, flakeAt, flakeShape, fallAlive, flakeSprite } from '../src/renderer/logic/snowfall.mjs';

const rnd = v => () => v;   // constant random: 0 picks the low end of every range, 1 the high end
test('fallLevel: off, out of season and calm are 0 whatever else is set', () => {
  const c = createFallClock({ random: rnd(0) }); c.letItSnow(0);
  for (const ctx of [{ mode: 'off', season: true }, { mode: 'all', season: false }, { mode: 'all', season: true, calm: true }]) assert.equal(c.level(10, ctx), 0);
});
test('fallLevel: all winter is 1; let it snow is 2 for exactly 120 s, then 1', () => {
  const c = createFallClock({ random: rnd(0) }), ctx = { mode: 'all', season: true };
  assert.equal(c.level(0, ctx), 1);
  assert.equal(c.letItSnow(100), 220);
  assert.equal(c.level(100, ctx), 2); assert.equal(c.level(219.9, ctx), 2); assert.equal(c.level(220, ctx), 1);
});
test('fallLevel: showers: first after SHOWER_FIRST, lasts SHOWER_SECONDS, then a gap of SHOWER_GAP, repeating', () => {
  const lo = createFallClock({ random: rnd(0) }), ctx = { mode: 'showers', season: true };
  assert.equal(lo.level(0, ctx), 0); assert.equal(lo.level(179.9, ctx), 0);
  assert.equal(lo.level(180, ctx), 1); assert.equal(lo.level(239.9, ctx), 1); assert.equal(lo.level(240, ctx), 0);
  assert.equal(lo.level(240 + 1799, ctx), 0); assert.equal(lo.level(240 + 1800, ctx), 1);
  const hi = createFallClock({ random: rnd(1) });          // 600 s first, 120 s shower, 3600 s gap
  assert.equal(hi.level(0, ctx), 0); assert.equal(hi.level(599.9, ctx), 0); assert.equal(hi.level(600, ctx), 1); assert.equal(hi.level(720, ctx), 0);
  assert.equal(hi.level(720 + 3599, ctx), 0); assert.equal(hi.level(720 + 3600, ctx), 1);
});
test('fallLevel: let it snow works in showers mode between showers; switching off forgets the schedule', () => {
  const c = createFallClock({ random: rnd(0) }), on = { mode: 'showers', season: true };
  c.level(0, on); c.letItSnow(50);
  assert.equal(c.level(60, on), 2); assert.equal(c.level(170, on), 0);   // heavy ended at 170, the shower is not until 180
  c.level(500, { mode: 'off', season: true });
  assert.equal(c.level(501, on), 0); assert.equal(c.level(501 + 179, on), 0); assert.equal(c.level(501 + 180, on), 1);   // rescheduled from the moment it came back
});
test('fallLevel (RF-3): a gap over GAP_S between calls (lock, sleep, pause) pushes the pending shower by the gap, so none starts the instant the PC wakes', () => {
  const c = createFallClock({ random: rnd(0) }), ctx = { mode: 'showers', season: true };
  assert.equal(c.level(0, ctx), 0); assert.equal(c.level(10, ctx), 0);        // first shower due at 180
  assert.equal(c.level(3600, ctx), 0);                                         // locked for 3590 s: still nothing
  assert.equal(c.level(3600 + 169, ctx), 0);                                   // 170 s of the original wait were left at t = 10
  assert.equal(c.level(3600 + 170, ctx), 1);
  assert.equal(c.letItSnow(5000), 5120); assert.equal(c.level(5100, ctx), 2); // heavy is plain brain time
});
test('flakeCount: 10 flakes per 1000 DIP of width light, 28 heavy, at least 6, none at level 0, never more than a 1600 DIP screen has (snow-5)', () => {
  assert.equal(flakeCount(0, 1920), 0);
  assert.equal(flakeCount(1, 1600), 16); assert.equal(flakeCount(2, 1600), 45);
  assert.equal(flakeCount(1, 1920), 16); assert.equal(flakeCount(2, 1920), 45);   // capped at the measured screen
  assert.equal(flakeCount(1, 3840), 16); assert.equal(flakeCount(2, 3840), 45);
  assert.equal(flakeCount(1, 7680), 16); assert.equal(flakeCount(2, 7680), 45);   // the cap holds on a very wide screen (Graphics wide-screen gate)
  assert.equal(flakeCount(1, 1000), 10); assert.equal(flakeCount(2, 1000), 28);   // below the cap: the density
  assert.equal(flakeCount(1, 300), 6); assert.equal(flakeCount(2, 300), 8);   // 28 * 0.3 = 8.4 -> 8
});
test('landingY: a flake melts inside the drift, the dusting, or falls on past a window flush with the top', () => {
  const sn = { floors: [{ id: 'f', x0: 0, x1: 1000, y: 800 }], ledges: [{ id: 1, x0: 100, x1: 300, y: 400 }, { id: 2, x0: 600, x1: 700, y: 20 }], covers: [] };
  assert.equal(landingY(sn, 50, 3), 800 - 9);          // half the drift height at scale 3 (18 * 3/3 / 2)
  assert.equal(landingY(sn, 200, 3), 400 - 1.5);       // half DUST_HEIGHT into the dusting
  assert.equal(landingY(sn, 650, 3), 800 - 9);         // a ledge at y 20 (< minY 40) is skipped
  assert.equal(landingY(sn, 1500, 3), null);           // beside every surface: falls to the display bottom (the caller's default)
  assert.equal(landingY({ ...sn, covers: [{ floor: 'f', x0: 400, x1: 500 }] }, 450, 3), 800 - 1.5);   // under a maximized window: the dusting
  assert.equal(landingY(null, 5, 3), null);
});
test('landingY (snow-3): only the flake\'s own display counts: a screen below keeps its floor, a screen above keeps its own too', () => {
  const sn = { floors: [{ id: 'a', x0: 0, x1: 1920, y: 1031 }, { id: 'b', x0: 0, x1: 1920, y: 2111 }, { id: 'u', x0: 0, x1: 1920, y: -49 }],
    ledges: [{ id: 1, x0: 500, x1: 700, y: 398 }, { id: 2, x0: 500, x1: 700, y: -700 }, { id: 3, x0: 500, x1: 700, y: 1500 }], covers: [] };
  // The lower screen B (origin y 1080): its floor and window top, not A's.
  assert.equal(landingY(sn, 100, 3, 40, 1080, 2160), 2111 - 9);
  assert.equal(landingY(sn, 600, 3, 40, 1080, 2160), 1500 - 1.5);
  // The main screen A: neither the screen above nor the one below.
  assert.equal(landingY(sn, 100, 3, 40, 0, 1080), 1031 - 9);
  assert.equal(landingY(sn, 600, 3, 40, 0, 1080), 398 - 1.5);
  // The screen above U (origin y -1080): its floor (-49, which the old global minY would have passed over) and window top.
  assert.equal(landingY(sn, 100, 3, 40, -1080, 0), -49 - 9);
  assert.equal(landingY(sn, 600, 3, 40, -1080, 0), -700 - 1.5);
  // The old call is unchanged.
  assert.equal(landingY({ floors: [{ id: 'f', x0: 0, x1: 100, y: 800 }], ledges: [], covers: [] }, 50, 3), 800 - 9);
});
test('landingY (snow-3) with the real computeWorld: two stacked displays and one above', () => {
  const disp = (id, y) => ({ id, bounds: { x: 0, y, width: 1920, height: 1080 }, work: { x: 0, y, width: 1920, height: 1040 } });
  const A = disp(1, 0), B = disp(2, 1080), U = disp(3, -1080);
  const world = computeWorld([{ id: 5, left: 500, top: 398, right: 700, bottom: 800 }, { id: 6, left: 500, top: 1500, right: 700, bottom: 1900 }, { id: 7, left: 500, top: -700, right: 700, bottom: -300 }], [A, B, U]);
  const sn = { floors: world.floors, ledges: world.ledges, covers: world.covers };
  for (const d of [A, B, U]) {
    const top = d.bounds.y, bottom = top + 1080;
    const y100 = landingY(sn, 100, 3, 40, top, bottom);
    assert.ok(y100 != null && y100 > top && y100 < bottom, `display ${d.id}: its own floor at ${y100}`);
    const y600 = landingY(sn, 600, 3, 40, top, bottom);
    assert.ok(y600 != null && y600 > top + 40 && y600 < bottom && y600 < y100, `display ${d.id}: its own window top at ${y600}`);
  }
});
test('flakeAt (snow-9): two screens of one width show different snow (the origin salts the hash)', () => {
  const g = (ox, oy) => ({ w: 1920, h: 1080, ox, oy, landing: () => null });
  const a = {}, b = {}, main = g(0, 0), right = g(1920, 0);
  let same = 0;
  for (let i = 0; i < 16; i++) { flakeAt(i, 3.5, main, a); flakeAt(i, 3.5, right, b); if (Math.abs((a.x - 0) - (b.x - 1920)) < 1 && Math.abs(a.y - b.y) < 1) same++; }
  assert.ok(same <= 1, `${same} of 16 flakes at the same place on both screens`);
});
test('flakeAt: deterministic, inside the display, never below its landing, melts there, respawns', () => {
  const geom = { w: 1000, h: 900, ox: 0, oy: 0, landing: x => 791 };
  const a = {}, b = {};
  let melted = 0;
  for (let i = 0; i < 50; i++) for (let t = 0; t <= 60; t += 0.125) {
    flakeAt(i, t, geom, a); flakeAt(i, t, geom, b);
    assert.deepEqual(a, b);
    assert.ok(a.x >= 0 && a.x <= 1000 && a.y >= -8 && a.y <= 791 + 0.001, `${i} ${t} ${a.x} ${a.y}`);
    assert.ok(a.a >= 0 && a.a <= 1);
    if (a.melting) { melted++; assert.ok(Math.abs(a.y - 791) < 0.001 && a.a < 1); }
  }
  assert.ok(melted > 100);
  const falling = []; for (let t = 0; t < 60; t += 0.125) { flakeAt(0, t, geom, a); falling.push(a.y); }
  assert.ok(new Set(falling).size > 20 && Math.min(...falling) < 100, 'flake 0 comes back to the top after melting');
  const geom2 = { ...geom, landing: () => null };   // nothing under it: lands at the display bottom
  for (let t = 0; t < 60; t += 0.5) { flakeAt(3, t, geom2, a); assert.ok(a.y <= 900); }
});
test('flakeShape: square in the pixel look, round in photo and 3d; fallAlive: dead-man 8 s and hidden', () => {
  assert.deepEqual(['pixel', 'photo', '3d'].map(flakeShape), ['square', 'round', 'round']);
  assert.equal(fallAlive(100, 107.9, false), true); assert.equal(fallAlive(100, 108, false), false); assert.equal(fallAlive(100, 101, true), false);
});

/* ---- the brain owns the level ---- */
const DISPLAY = { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, work: { x: 0, y: 0, width: 800, height: 560 } };
const MOLLY = [{ id: 'molly', name: 'Molly', pixel: {}, photos: null }];
function rig(extra = {}, date = new Date(2026, 11, 24), settings = {}) {
  let t = 1000, snowFrame = null;
  const b = createBrain({ now: () => t, today: () => date, fallRandom: () => 0, cats: MOLLY, ...extra });
  b.setSettings({ cats: { molly: {} }, ...settings });
  b.setWorld({ windows: [], displays: [DISPLAY] });
  const frames = [];
  const step = dt => { t += dt; const f = b.tick(); if (f.snow !== undefined) { snowFrame = f; frames.push({ t, snow: f.snow, rev: f.snowRev }); } return f; };
  return { b, step, frames, time: () => t, last: () => snowFrame };
}

test('brain: winter, default settings: the surfaces carry fall 1 and snowLevel() says 1', () => {
  const { b } = rig();
  assert.equal(b.snowLevel(), 0);                       // before any tick
  const f = b.tick(); assert.equal(f.snow.fall, 1); assert.equal(b.snowLevel(), 1);
});
test('brain: fallingSnow off keeps the drift but no flakes; showers start with none', () => {
  const { b, step } = rig();
  b.setSettings({ cats: { molly: {} }, fallingSnow: 'off' });
  let f = step(0.1); assert.ok(f.snow.floors.length); assert.equal(f.snow.fall, 0);
  b.setSettings({ cats: { molly: {} }, fallingSnow: 'showers' });
  f = step(0.1); assert.equal(f.snow, undefined);   // 0 -> 0: no change, nothing resent
  assert.equal(b.snowLevel(), 0); assert.equal(step(6).snow.fall, 0);   // the 5 s resend says fall 0
});
test('brain: letItSnow -> fall 2 for 120 s of brain time (one rev bump), back to 1; refused out of season / Off', () => {
  const { b, step } = rig();
  const rev0 = step(0.1).snowRev; assert.equal(b.letItSnow(), true);
  const f = step(0.1); assert.equal(f.snow.fall, 2); assert.equal(f.snowRev, rev0 + 1); assert.equal(b.snowLevel(), 2);
  step(0.1); assert.equal(b.letItSnow(), true);        // a second click restarts the 120 s
  for (let i = 0; i < 119; i++) step(1);
  assert.equal(b.snowLevel(), 2);
  step(2); assert.equal(b.snowLevel(), 1);
  const summer = rig({}, new Date(2026, 5, 15)); summer.step(0.1);
  assert.equal(summer.b.letItSnow(), false); assert.equal(summer.step(0.1).snow, undefined); assert.equal(summer.b.snowLevel(), 0);
  const off = rig({}, new Date(2026, 11, 24), { snow: 'off' }); off.step(0.1);
  assert.equal(off.b.letItSnow(), false);
  const nofall = rig({}, new Date(2026, 11, 24), { fallingSnow: 'off' }); nofall.step(0.1);
  assert.equal(nofall.b.letItSnow(), false); assert.equal(nofall.b.snowLevel(), 0);
});
test('brain: Reduce motion and battery saver stop the flakes, not the drift; level comes back when they end', () => {
  const { b, step } = rig();
  step(0.1);
  b.setReduceMotion(true); let f = step(0.1); assert.equal(f.snow.fall, 0); assert.ok(f.snow.floors.length);
  b.setReduceMotion(false); assert.equal(step(0.1).snow.fall, 1);
  b.setGovernor({ restMs: 250, movingMs: 100, cap3d: 12, saver: true }); assert.equal(step(0.1).snow.fall, 0);
  b.setGovernor({ restMs: 250, movingMs: 50, cap3d: 60 }); assert.equal(step(0.1).snow.fall, 1);   // no saver key = not saving
});
test('brain: away: the last frame has snow null and snowLevel() is 0', () => {
  const { b, step } = rig();
  step(0.1); assert.equal(b.snowLevel(), 1);
  b.setAway(true);
  let last;
  for (let i = 0; i < 1200 && !b.away; i++) { const f = step(0.05); if (f.snow !== undefined) last = f.snow; }
  assert.equal(b.away, true); assert.equal(last, null); assert.equal(b.snowLevel(), 0);
});
test('brain: the fall clock never draws from random, pickRandom or partRandom', () => {
  const run = (fallingSnow, heavy) => {
    const n = { r: 0, p: 0, q: 0 };
    let seed = 1; const lcg = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const { b, step } = rig({ random: () => (n.r++, lcg()), pickRandom: () => (n.p++, 0.5), partRandom: () => (n.q++, 0.5) }, new Date(2026, 11, 24), { fallingSnow });
    if (heavy) b.letItSnow();
    for (let i = 0; i < 400; i++) step(0.1);
    return [n.r, n.p, n.q];
  };
  assert.deepEqual(run('showers', true), run('off', false));
  assert.deepEqual(run('all', true), run('off', false));
});
test('brain (RF-2): the current fall is resent with frame.snow every 5 s, so an overlay opened mid-shower catches up', () => {
  const { b, step, frames } = rig();
  for (let i = 0; i < 48; i++) step(0.25);
  assert.ok(frames.length >= 2 && frames.every(x => x.snow.fall === 1 && x.rev === frames[0].rev), JSON.stringify(frames.map(x => [x.snow.fall, x.rev])));
  b.letItSnow(); step(0.25);
  const n = frames.length; assert.equal(frames[n - 1].snow.fall, 2); assert.notEqual(frames[n - 1].rev, frames[0].rev);
  for (let i = 0; i < 24; i++) step(0.25);
  assert.ok(frames.length > n && frames.slice(n).every(x => x.snow.fall === 2));
});
test('brain: api.snowing() is the level, or the injected value', () => {
  let api = null;
  const factory = a => { api = a; return { kind: 'probe' }; };
  const { b, step } = rig({ partFactories: [factory] });
  assert.equal(api.snowing(), 0); step(0.1); assert.equal(api.snowing(), b.snowLevel()); assert.equal(api.snowing(), 1);
  const inj = rig({ partFactories: [factory], snowing: () => 2 }, new Date(2026, 5, 15));
  const f = inj.step(0.1);
  assert.equal(api.snowing(), 2); assert.equal(f.snow, null); assert.equal(inj.b.snowLevel(), 0);
});

test('fallStyle: the Pixel look draws a light fall with no outline at the light rate, a heavy fall with the outline at FALL_FPS', () => {
  assert.ok(LIGHT_FALL_FPS < FALL_FPS);
  assert.deepEqual(fallStyle(1, 'pixel'), { fps: LIGHT_FALL_FPS, outline: false });
  assert.deepEqual(fallStyle(2, 'pixel'), { fps: FALL_FPS, outline: true });
  for (const look of ['photo', '3d']) for (const level of [1, 2]) assert.deepEqual(fallStyle(level, look), { fps: FALL_FPS, outline: true }, `${look} ${level} unchanged`);
  assert.equal(fallStyle(1, 'pixel'), fallStyle(1, 'pixel'), 'the same shared object every redraw (no allocation per frame)');
  assert.equal(fallStyle(2, 'photo'), fallStyle(1, '3d'), 'one shared full style');
});

test('fallStyle with graphics: light is today\'s; balanced 15 and smooth 24 at every level and look; the outline rule does not change', () => {
  assert.deepEqual(fallStyle(1, 'pixel', 'light'), { fps: 6, outline: false });
  assert.equal(fallStyle(1, 'pixel'), fallStyle(1, 'pixel', 'light'));
  for (const [g, fps] of [['balanced', 15], ['smooth', 24]]) {
    assert.deepEqual(fallStyle(1, 'pixel', g), { fps, outline: false });
    assert.deepEqual(fallStyle(2, 'pixel', g), { fps, outline: true });
    for (const look of ['photo', '3d']) for (const level of [1, 2]) assert.deepEqual(fallStyle(level, look, g), { fps, outline: true });
    assert.equal(fallStyle(2, 'photo', g), fallStyle(1, '3d', g), 'shared frozen object per level');
  }
  assert.deepEqual(fallStyle(1, 'pixel', 'bogus'), { fps: 6, outline: false });   // unknown = Light
});
test('flakeSprite: geometry in DIP, anchored on the flake\'s point', () => {
  assert.deepEqual(flakeSprite('pixel', 0, 3, true), { kind: 'square', w: 5, h: 5, ax: 1, ay: 1 });    // 3 DIP flake + 1 DIP outline each side
  assert.deepEqual(flakeSprite('pixel', 1, 3, true), { kind: 'square', w: 8, h: 8, ax: 1, ay: 1 });
  assert.deepEqual(flakeSprite('pixel', 1, 3, false), { kind: 'square', w: 6, h: 6, ax: 0, ay: 0 });   // light fall: fill only
  assert.deepEqual(flakeSprite('photo', 0, 3, true), { kind: 'round', w: 4, h: 4, ax: 2, ay: 2 });     // radius 1.1, w = ceil(2 * (r + 0.5))
  assert.deepEqual(flakeSprite('3d', 1, 4, true), { kind: 'round', w: 6, h: 6, ax: 3, ay: 3 });        // radius 2.5; scale does not size a round flake
});
