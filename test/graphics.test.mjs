import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { GRAPHICS, GRAPHICS_FPS, GRAPHICS_DEFAULT, SURPRISE_FPS, surpriseFps } from '../src/renderer/logic/graphics.mjs';

test('graphics: three levels, rising rates, Light is today\'s 8', () => {
  assert.deepEqual(GRAPHICS, ['light', 'balanced', 'smooth']);
  assert.deepEqual({ ...GRAPHICS_FPS }, { light: 8, balanced: 15, smooth: 24 });
  assert.ok(Object.isFrozen(GRAPHICS_FPS) && GRAPHICS.includes(GRAPHICS_DEFAULT));
});
test('surpriseFps: the level\'s rate; anything else falls back to the default level\'s', () => {
  assert.equal(surpriseFps('balanced'), 24); assert.equal(surpriseFps('smooth'), 30); assert.deepEqual({ ...SURPRISE_FPS }, { light: 15, balanced: 24, smooth: 30 }); assert.ok(Object.isFrozen(SURPRISE_FPS));
  for (const bad of [undefined, null, 'ultra', 3, {}]) assert.equal(surpriseFps(bad), SURPRISE_FPS[GRAPHICS_DEFAULT]);
});

// ---- the brain's frame rate for a moving surprise (a part that declares `surprise: true` next to `moving(t)`) ----
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const DISPLAY = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };

function rateRig(parts) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: () => 0.5, pickRandom: () => 0.5, partRandom: () => 0.5, cats: starters, partFactories: parts });
  brain.setSettings({ activity: 'normal' });
  brain.setWorld({ windows: [], displays: [DISPLAY] });
  const rest = () => { for (const c of brain.cats.values()) Object.assign(c, { state: 'sleep', dur: 9999, t0: clock, data: {}, eng: null }); };
  const rate = () => { clock += 0.05; rest(); return brain.tick().rate; };
  return { brain, rate, rest, cats: brain.cats };
}

test('brain: a moving surprise runs the tick at the Graphics level\'s rate; ordinary movers keep the moving rate', () => {
  const flag = { on: false };
  const r = rateRig([() => ({ kind: 'stubsurprise', surprise: true, moving: () => flag.on })]);
  assert.equal(r.rate(), 250, 'rest rate while the surprise is not moving');
  flag.on = true;
  for (const g of GRAPHICS) { r.brain.setSettings({ graphics: g }); assert.equal(r.rate(), Math.round(1000 / surpriseFps(g)), g); }
  assert.deepEqual(GRAPHICS.map(g => (r.brain.setSettings({ graphics: g }), r.rate())), [67, 42, 33]);
  // a battery saver never gets a faster surprise than the governor allows
  r.brain.setGovernor({ movingMs: 100, saver: true });
  for (const g of GRAPHICS) { r.brain.setSettings({ graphics: g }); assert.equal(r.rate(), 100, `saver ${g}`); }
  r.brain.setGovernor({});
  // a cat walking and the surprise on: the smaller of 50 and the surprise rate
  r.brain.setSettings({ graphics: 'light' });
  const c = r.cats.get('molly');
  r.brain.setGovernor({ movingMs: 50 });
  Object.assign(c, { state: 'walk', dur: 9999, data: {} });
  const f = r.brain.tick();
  assert.equal(f.rate, 50, 'walking cat + 15 fps surprise: 50');
  // at Balanced and Smooth the surprise is faster than 50 ms, so the smaller one wins
  r.brain.setSettings({ graphics: 'balanced' });
  assert.equal(r.brain.tick().rate, 42, 'walking cat + 24 fps surprise: 42');
  r.brain.setSettings({ graphics: 'smooth' });
  assert.equal(r.brain.tick().rate, 33, 'walking cat + 30 fps surprise: 33');
});

test('brain: a part that moves without `surprise: true` keeps the moving rate at every level', () => {
  const r = rateRig([() => ({ kind: 'stubplain', moving: () => true })]);
  for (const g of GRAPHICS) { r.brain.setSettings({ graphics: g }); assert.equal(r.rate(), 50, g); }
});

test('tray: when the graphics module cannot be loaded it warns once and the Graphics radios fall back to Light', () => {
  const require = createRequire(import.meta.url), trayPath = require.resolve('../src/main/tray.js');
  const load = Module._load, warn = console.warn, warnings = [], saved = require.cache[trayPath];
  Module._load = function (request, ...rest) { if (/graphics\.mjs$/.test(request)) throw new Error('ERR_REQUIRE_ESM'); return load.call(this, request, ...rest); };
  console.warn = (...a) => warnings.push(a.join(' '));
  let tray;
  try { delete require.cache[trayPath]; tray = require(trayPath); } finally { Module._load = load; console.warn = warn; delete require.cache[trayPath]; if (saved) require.cache[trayPath] = saved; }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /graphics module not loadable: using Light/);
  const t = tray.menuTemplate({ cats: {} }, [], 1, () => {}, { openApp() {} }, [], 2);
  const lf = t.find(i => i.label === 'Look && feel').submenu;
  assert.deepEqual(lf.filter(i => ['Light', 'Balanced', 'Smooth'].includes(i.label)).map(i => i.checked), [true, false, false]);
});
