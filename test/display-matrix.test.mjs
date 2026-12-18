// A headless matrix of fake display layouts (mixed DPI, negative origins,
// portrait, taskbars on every edge, gaps, hot-plug). It pins what a user would
// notice: cats always stand somewhere real, floors sit on each work area's
// bottom, windows convert between physical pixels and DIPs per display, and the
// "fullscreen app covers this screen" check looks at the right display.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { computeWorld, floorAt } from '../src/renderer/logic/surfaces.mjs';
import { loadCats } from '../src/main/catstore.mjs';
const require = createRequire(import.meta.url);
const D = require('../src/main/displays.js');

const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;

/* ---------- fake displays ----------
   spec: id, x,y (DIP origin), px,py (physical origin on Windows), pw,ph (physical size),
   scale, bar: 'bottom'|'left'|'top'|'right'|'auto', barSize (DIP, default 48). */
function mk(s) {
  const scale = s.scale || 1;
  const w = Math.round(s.pw / scale), h = Math.round(s.ph / scale), bs = s.barSize ?? 48;
  const bounds = { x: s.x, y: s.y, width: w, height: h };
  const work = { ...bounds };
  if (s.bar === 'bottom') work.height -= bs;
  else if (s.bar === 'top') { work.y += bs; work.height -= bs; }
  else if (s.bar === 'left') { work.x += bs; work.width -= bs; }
  else if (s.bar === 'right') work.width -= bs;
  return { id: s.id, label: 'D' + s.id, bounds, workArea: work, work, size: { width: w, height: h }, scaleFactor: scale,
    nativeOrigin: { x: s.px, y: s.py }, _phys: { x: s.px, y: s.py, width: s.pw, height: s.ph } };
}

const LAYOUTS = {
  'mixed 100% + 150%, bottoms unaligned': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' },
    { id: 2, x: 1920, y: 0, px: 1920, py: 0, pw: 2560, ph: 1440, scale: 1.5, bar: 'bottom' }],
  'mixed 125% + 175%': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 2560, ph: 1440, scale: 1.25, bar: 'bottom' },
    { id: 2, x: 2048, y: 0, px: 2560, py: 0, pw: 3840, ph: 2160, scale: 1.75, bar: 'bottom' }],
  '4K at 200% next to 1080p at 100%': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 3840, ph: 2160, scale: 2, bar: 'bottom' },
    { id: 2, x: 1920, y: 0, px: 3840, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' }],
  'monitor above the primary (negative y)': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' },
    { id: 2, x: 0, y: -1080, px: 0, py: -1080, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' }],
  'monitor left of the primary (negative x), taskbar on its left': [
    { id: 1, x: -1920, y: 0, px: -1920, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'left' },
    { id: 2, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' }],
  'portrait monitor, raised, 150% primary': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 2880, ph: 1620, scale: 1.5, bar: 'bottom' },
    { id: 2, x: 1920, y: -400, px: 2880, py: -400, pw: 1080, ph: 1920, scale: 1, bar: 'bottom' }],
  'taskbar on top and on the right': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'top' },
    { id: 2, x: 1920, y: 0, px: 1920, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'right' }],
  'auto-hidden taskbars (work area equals bounds)': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'auto' },
    { id: 2, x: 1920, y: 100, px: 1920, py: 100, pw: 1920, ph: 1080, scale: 1, bar: 'auto' }],
  'gap between monitors and offset bottoms': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' },
    { id: 2, x: 2000, y: 300, px: 2000, py: 300, pw: 1600, ph: 900, scale: 1, bar: 'bottom' }],
  'three in a row, mixed': [
    { id: 1, x: -1707, y: 200, px: -2560, py: 300, pw: 2560, ph: 1440, scale: 1.5, bar: 'bottom' },
    { id: 2, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, scale: 1, bar: 'bottom' },
    { id: 3, x: 1920, y: 0, px: 1920, py: 0, pw: 3840, ph: 2160, scale: 2, bar: 'bottom' }],
  'single laptop at 150%': [
    { id: 1, x: 0, y: 0, px: 0, py: 0, pw: 2880, ph: 1800, scale: 1.5, bar: 'bottom' }],
};
const layouts = Object.entries(LAYOUTS).map(([name, specs]) => [name, specs.map(mk)]);

/* ---------- brain rig ---------- */
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const view = d => ({ id: d.id, bounds: d.bounds, work: d.workArea, covered: false });
const windowsFor = displays => displays.map((d, i) => ({ id: 100 + d.id, left: d.workArea.x + 150 + i * 20, top: d.workArea.y + 200,
  right: d.workArea.x + 150 + i * 20 + 500, bottom: d.workArea.y + d.workArea.height }));

function rig(displays, { seed = 7, windows = windowsFor(displays) } = {}) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(seed), partRandom: seeded(seed + 500), cats: starters, snowing: () => 0 });   // no snow: the run is the same in every season
  brain.setSettings({ activity: 'playful' });
  const state = { displays, windows };
  const push = () => brain.setWorld({ windows: state.windows, displays: state.displays.map(view) });
  push();
  const check = [];
  const run = (sec, each) => { for (let t = 0; t < sec; t += 0.05) { clock += 0.05; brain.tick(); if (each) each(); } };
  return { brain, state, push, run, check };
}

const near = (a, b) => Math.abs(a - b) < 0.75;
// Is this cat standing on a real floor or on a real window ledge of `displays`?
function standing(c, displays, windows) {
  if (c.surface.type === 'floor') {
    return displays.some(d => near(c.y, d.workArea.y + d.workArea.height) && c.x >= d.workArea.x - 0.5 && c.x <= d.workArea.x + d.workArea.width + 0.5);
  }
  if (c.surface.type === 'ledge') {
    const w = windows.find(x => x.id === c.surface.id);
    return !!w && near(c.y, w.top) && c.x >= w.left - 0.5 && c.x <= w.right + 0.5;
  }
  return true;   // airborne: checked separately
}
function bbox(displays, m = 0) {
  return { x0: Math.min(...displays.map(d => d.bounds.x)) - m, y0: Math.min(...displays.map(d => d.bounds.y)) - m,
    x1: Math.max(...displays.map(d => d.bounds.x + d.bounds.width)) + m, y1: Math.max(...displays.map(d => d.bounds.y + d.bounds.height)) + m };
}
function assertSane(r, label, { airborneFree = false } = {}) {
  const { displays, windows } = r.state, box = bbox(displays, 400);
  for (const c of r.brain.cats.values()) {
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), `${label}: ${c.id} has a non-finite position`);
    if (airborneFree && c.surface.type === 'air') continue;   // falling straight down from a vanished screen; the landing is checked
    assert.ok(c.x >= box.x0 && c.x <= box.x1 && c.y >= box.y0 && c.y <= box.y1, `${label}: ${c.id} is off every display at ${c.x},${c.y}`);
    if (c.surface.type !== 'air' && c.state !== 'held') assert.ok(standing(c, displays, windows), `${label}: ${c.id} (${c.state}) hovers at ${c.x},${c.y} on ${JSON.stringify(c.surface)}`);
  }
}

/* ---------- 1. floors match each display's work-area bottom ---------- */
for (const [name, displays] of layouts) {
  test(`floors sit on each work area's bottom: ${name}`, () => {
    const world = computeWorld([], displays.map(view));
    assert.equal(world.floors.length, displays.length);
    for (const d of displays) {
      const f = world.floors.find(x => x.id === d.id);
      assert.equal(f.y, d.workArea.y + d.workArea.height);
      assert.equal(f.x0, d.workArea.x);
      assert.equal(f.x1, d.workArea.x + d.workArea.width);
    }
  });
}

test('an auto-hidden taskbar puts the floor on the screen edge', () => {
  const d = mk({ id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, bar: 'auto' });
  assert.equal(computeWorld([], [view(d)]).floors[0].y, 1080);
});

/* ---------- 2. cats stay on a real surface, everywhere, all the time ---------- */
for (const [name, displays] of layouts) {
  test(`cats always stand on a floor or window, never off screen: ${name}`, () => {
    for (const seed of [1, 2, 3]) {
      const r = rig(displays, { seed });
      assertSane(r, name);
      r.run(90, () => assertSane(r, `${name} seed ${seed}`));
    }
  });
}

/* ---------- 3. hot-plug ---------- */
for (const [name, displays] of layouts.filter(([, d]) => d.length > 1)) {
  test(`removing any monitor leaves every cat on a remaining floor: ${name}`, () => {
    for (const gone of displays) {
      const r = rig(displays, { seed: 5 });
      r.run(25);
      const rest = displays.filter(d => d !== gone);
      r.state.displays = rest;
      r.state.windows = windowsFor(rest);
      r.push();
      r.run(8, () => assertSane(r, `${name} minus ${gone.id}`, { airborneFree: true }));
      for (const c of r.brain.cats.values()) assert.notEqual(c.state, 'fall', `${name}: ${c.id} still falling 8 s after display ${gone.id} left`);
      // ...and plugging it back in keeps everyone sane too.
      r.state.displays = displays; r.state.windows = windowsFor(displays); r.push();
      r.run(30, () => assertSane(r, `${name} re-added ${gone.id}`));
    }
  });

  test(`a cat crossing to a monitor that vanishes lands safely: ${name}`, () => {
    let seen = 0;
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const r = rig(displays, { seed });
      let cut = false;
      r.run(240, () => {
        if (cut) return assertSane(r, `${name} after cut`, { airborneFree: true });
        for (const c of r.brain.cats.values()) {
          if (c.state === 'jump' && c.data.surface.type === 'floor' && c.data.surface.id !== undefined) {
            const target = c.data.surface.id;
            // mid-leap toward `target`: that monitor is unplugged
            const rest = r.state.displays.filter(d => d.id !== target);
            if (rest.length === r.state.displays.length) continue;
            r.state.displays = rest; r.state.windows = windowsFor(rest); r.push(); cut = true; seen++;
            return;
          }
        }
      });
      if (cut) { r.run(10, () => assertSane(r, `${name} landing`, { airborneFree: true })); for (const c of r.brain.cats.values()) assert.notEqual(c.state, 'fall'); }
    }
    assert.ok(seen > 0, 'no crossing happened in the run (the test saw nothing to cut)');
  });
}

test('the primary changing (display order shuffled) does not move a cat', () => {
  const [, displays] = layouts[0];
  const r = rig(displays);
  r.run(20);
  const before = [...r.brain.cats.values()].map(c => [c.id, c.x, c.y]);
  r.state.displays = [...displays].reverse(); r.push();
  for (const [id, x, y] of before) { const c = r.brain.cats.get(id); assert.deepEqual([c.x, c.y], [x, y]); }
  r.run(30, () => assertSane(r, 'reordered'));
});

test('a monitor going away while a cat was on its window drops her to a floor, not into the void', () => {
  const [, displays] = layouts.find(([n]) => n.startsWith('gap'));
  const r = rig(displays);
  let perched = null;
  r.run(400, () => { if (!perched) perched = [...r.brain.cats.values()].find(c => c.surface.type === 'ledge') || null; });
  if (!perched) return;   // never perched in this run: nothing to check
  const gone = displays.find(d => d.id !== (r.state.displays.find(x => perched.x >= x.workArea.x && perched.x <= x.workArea.x + x.workArea.width) || {}).id);
  r.state.displays = displays.filter(d => d !== gone); r.state.windows = windowsFor(r.state.displays); r.push();
  r.run(8, () => assertSane(r, 'perch lost', { airborneFree: true }));
});

test('a work-area change (taskbar appears / moves to the top) keeps cats on the new floor', () => {
  const d0 = mk({ id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, bar: 'auto' });
  const r = rig([d0], { windows: [] });
  r.run(5);
  for (const bar of ['bottom', 'left', 'top', 'right', 'auto']) {
    r.state.displays = [mk({ id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1920, ph: 1080, bar })];
    r.push();
    for (const c of r.brain.cats.values()) if (c.surface.type === 'floor') {
      const w = r.state.displays[0].workArea;
      assert.ok(near(c.y, w.y + w.height) && c.x >= w.x - 0.5 && c.x <= w.x + w.width + 0.5, `bar ${bar}: ${c.id} at ${c.x},${c.y}`);
    }
    r.run(3, () => assertSane(r, 'bar ' + bar));
  }
});

test('a resolution change that shrinks the screen pulls cats back inside it', () => {
  const big = mk({ id: 1, x: 0, y: 0, px: 0, py: 0, pw: 3840, ph: 2160, bar: 'bottom' });
  const r = rig([big], { windows: [] });
  r.run(30);
  const small = mk({ id: 1, x: 0, y: 0, px: 0, py: 0, pw: 1280, ph: 720, bar: 'bottom' });
  r.state.displays = [small]; r.push();
  r.run(5, () => assertSane(r, 'shrunk', { airborneFree: true }));
});

test('every display going away at once never throws, and cats return when one comes back', () => {
  const [, displays] = layouts[0];
  const r = rig(displays);
  r.run(10);
  r.state.displays = []; r.push();
  r.run(2);
  r.state.displays = [displays[1]]; r.state.windows = []; r.push();
  r.run(10, () => assertSane(r, 'one came back', { airborneFree: true }));
});

test('a monitor plugged in while the app runs gets visited', () => {
  const [a, b] = layouts[0][1];
  const r = rig([a], { windows: [] });
  r.run(10);
  r.state.displays = [a, b]; r.push();
  const seen = new Set();
  r.run(400, () => { for (const c of r.brain.cats.values()) if (c.surface.type === 'floor') seen.add(c.surface.id); assertSane(r, 'plugged in'); });
  assert.ok(seen.has(b.id), 'no cat ever walked onto the new monitor');
});

/* ---------- 4. coordinate conversion ---------- */
// Windows: a physical virtual-desktop point maps to the display holding it, then
// (p - physOrigin) / scale + DIP origin, which is what Electron's screenToDipRect does.
function winConv(displays) {
  const holder = (px, py) => displays.find(d => px >= d._phys.x && px < d._phys.x + d._phys.width && py >= d._phys.y && py < d._phys.y + d._phys.height) || displays[0];
  const toDip = r => { const d = holder(r.x + r.width / 2, r.y + r.height / 2), s = d.scaleFactor;
    return { x: d.bounds.x + (r.x - d._phys.x) / s, y: d.bounds.y + (r.y - d._phys.y) / s, width: r.width / s, height: r.height / s }; };
  const toPhys = r => { const d = displays.find(x => r.x + r.width / 2 >= x.bounds.x && r.x + r.width / 2 < x.bounds.x + x.bounds.width && r.y + r.height / 2 >= x.bounds.y && r.y + r.height / 2 < x.bounds.y + x.bounds.height) || displays[0], s = d.scaleFactor;
    return { x: d._phys.x + (r.x - d.bounds.x) * s, y: d._phys.y + (r.y - d.bounds.y) * s, width: r.width * s, height: r.height * s }; };
  return { toDip, toPhys };
}
const closeRect = (a, b, tol = 1.01) => ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) <= tol);

for (const [name, displays] of layouts) {
  test(`window rects convert physical -> DIP -> physical on every display (Windows model): ${name}`, () => {
    const { toDip, toPhys } = winConv(displays);
    for (const d of displays) {
      const p = d._phys, rect = { x: p.x + 120, y: p.y + 90, width: 640, height: 480 };
      const dip = toDip(rect);
      assert.ok(dip.x >= d.bounds.x && dip.x + dip.width <= d.bounds.x + d.bounds.width, 'lands inside its display');
      assert.ok(closeRect(toPhys(dip), rect));
      const loc = D.toLocalDip({ left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height }, d, toDip);
      assert.equal(loc.left, Math.round(120 / d.scaleFactor));
      assert.equal(loc.top, Math.round(90 / d.scaleFactor));
      assert.equal(loc.right - loc.left, Math.round(640 / d.scaleFactor));
    }
  });

  test(`the covered check uses the right display, not its neighbour: ${name}`, () => {
    const { toPhys } = winConv(displays);
    for (const d of displays) {
      const phys = toPhys(d.bounds);
      assert.ok(closeRect(phys, d._phys), 'a display\'s bounds convert to its own physical rect');
      const disp = { x: phys.x, y: phys.y, width: phys.width, height: phys.height };
      const video = { left: disp.x, top: disp.y, right: disp.x + disp.width, bottom: disp.y + disp.height };
      assert.equal(D.displayIsCovered([video], video, disp), true);
      for (const o of displays.filter(x => x !== d)) {
        const op = toPhys(o.bounds);
        assert.equal(D.displayIsCovered([video], video, { x: op.x, y: op.y, width: op.width, height: op.height }), false, `video on ${d.id} must not hide ${o.id}`);
      }
      // a maximized (not fullscreen) window does not cover
      const wp = toPhys(d.workArea);
      const maxed = { left: wp.x, top: wp.y, right: wp.x + wp.width, bottom: wp.y + wp.height };
      if (d.workArea.width !== d.bounds.width || d.workArea.height !== d.bounds.height) assert.equal(D.displayIsCovered([maxed], maxed, disp), false);
    }
  });

  test(`physToDip / dipToPhys round trip with native origins (X11 model): ${name}`, () => {
    // X11: Electron gives each display's pixel origin (nativeOrigin), as in `displays`.
    for (const d of displays) {
      const p = d._phys, rect = { x: p.x + 100, y: p.y + 80, width: 400, height: 300 };
      const dip = D.physToDip(rect, displays);
      assert.ok(dip.x >= d.bounds.x && dip.x < d.bounds.x + d.bounds.width, `lands on display ${d.id}`);
      assert.ok(closeRect(D.dipToPhys(dip, displays), rect), 'round trip');
      assert.ok(closeRect(dip, { x: d.bounds.x + 100 / d.scaleFactor, y: d.bounds.y + 80 / d.scaleFactor, width: 400 / d.scaleFactor, height: 300 / d.scaleFactor }));
    }
  });
}

test('physToDip with no native origin on a mixed-DPI layout (a platform that gives none)', { todo: 'pixelBounds scales the DIP origin by the display scale; with mixed DPI that is not where the pixels start. Only Windows (own converter), macOS (identity) and X11 (supplies nativeOrigin) reach it today, so it is latent.' }, () => {
  const [, displays] = layouts[0];   // 100% + 150%
  const bare = displays.map(d => ({ ...d, nativeOrigin: undefined }));
  const b = displays[1], rect = { x: b._phys.x + 100, y: 80, width: 400, height: 300 };
  const dip = D.physToDip(rect, bare);
  assert.ok(closeRect(dip, { x: b.bounds.x + 100 / b.scaleFactor, y: 80 / b.scaleFactor, width: 400 / b.scaleFactor, height: 300 / b.scaleFactor }));
});

test('pickDisplay survives the saved display vanishing in every layout', () => {
  for (const [, displays] of layouts) {
    const got = D.pickDisplay(displays, 999, displays[displays.length - 1].id);
    assert.equal(got, displays[displays.length - 1]);
  }
});

test('frameTouches draws a cat on the display she is on, including at a negative origin', () => {
  const [, displays] = layouts.find(([n]) => n.includes('negative x'));
  const [l, m] = displays;
  const f = { cats: [{ x: l.bounds.x + 400, y: l.bounds.y + 500 }], toy: null, cushion: null, floaties: [] };
  assert.equal(D.frameTouches(f, l.bounds), true);
  assert.equal(D.frameTouches(f, { ...m.bounds, x: m.bounds.x + 5000 }), false);
});

test('floorAt picks the floor under a point on stacked monitors', () => {
  const [, displays] = layouts.find(([n]) => n.includes('above'));
  const world = computeWorld([], displays.map(view));
  const upper = displays.find(d => d.id === 2), lower = displays.find(d => d.id === 1);
  assert.equal(floorAt(world, 500, upper.workArea.y + 100).id, upper.id);
  assert.equal(floorAt(world, 500, lower.workArea.y + 100).id, lower.id);
});

/* ---------- 5. travel, toy, held cat, covered screens ---------- */
for (const [name, displays] of layouts.filter(([, d]) => d.length > 1)) {
  test(`cats reach every monitor on their own: ${name}`, () => {
    const r = rig(displays, { seed: 3, windows: [] });
    const seen = new Set();
    r.run(900, () => { for (const c of r.brain.cats.values()) if (c.surface.type === 'floor') seen.add(c.surface.id); });
    for (const d of displays) assert.ok(seen.has(d.id), `no cat ever reached display ${d.id}`);
  });
}

test('a toy on a monitor that is unplugged goes away quietly and a cat held across a hot-plug still lands', () => {
  const [, displays] = layouts[0];
  const r = rig(displays, { windows: [] });
  r.run(5);
  r.brain.setCursor(displays[1].workArea.x + 300, displays[1].workArea.y + 500);
  r.brain.tossToy();
  const id = [...r.brain.cats.keys()][0];
  r.brain.input({ type: 'grab', id, x: displays[1].workArea.x + 400, y: 300 });
  r.state.displays = [displays[0]]; r.push();
  r.run(3);
  r.brain.input({ type: 'release', id });
  r.run(8, () => assertSane(r, 'toy + held', { airborneFree: true }));
});

test('with every screen covered by a fullscreen app nothing throws and cats wait where they are', () => {
  const [, displays] = layouts[0];
  const r = rig(displays, { windows: [] });
  r.run(10);
  const at = [...r.brain.cats.values()].map(c => [c.x, c.y]);
  r.brain.setWorld({ windows: [], displays: displays.map(d => ({ ...view(d), covered: true })) });
  r.run(5);
  [...r.brain.cats.values()].forEach((c, i) => assert.deepEqual([c.x, c.y], at[i]));
});

test('only the covered monitor freezes its cats; the other keeps walking', () => {
  const [, displays] = layouts[0];
  const r = rig(displays, { windows: [] });
  r.run(30);
  r.brain.setWorld({ windows: [], displays: displays.map(d => ({ ...view(d), covered: d.id === 1 })) });
  const frozen = [...r.brain.cats.values()].filter(c => c.surface.id === 1).map(c => [c.id, c.x]);
  const free = [...r.brain.cats.values()].filter(c => c.surface.id === 2).map(c => [c.id, c.x]);
  r.run(4);
  for (const [id, x] of frozen) assert.equal(r.brain.cats.get(id).x, x);
  if (free.length) assert.ok(free.some(([id, x]) => r.brain.cats.get(id).x !== x), 'the uncovered monitor\'s cats should still move');
});
