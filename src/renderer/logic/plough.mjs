// The snow plough's pure rules: where it drives and how fast, how much snow it has cleared by now. No DOM, no clock (elapsed time is passed in).
// The part (parts/surprises.mjs) owns the event, the follower cat and the pile; the overlay extra only draws frame.plough.
import { MOVED } from './bird.mjs';

export const PLOUGH_DEEP_STEP = 12;   // of 16 drift steps: a drift this deep may be ploughed
export const MINI_SHARE = 1 / 3;      // of the ploughs that run along a window top (a small one) when a deep window exists
export const MINI_SCALE = 0.6;        // the small plough's size

const MIN_FLOOR = 600, MIN_LEDGE = 200, EDGE_FLOOR = 40, EDGE_LEDGE = 20;

// px/s: about 20 s across the span, never slower than 60 or faster than 200.
export const ploughSpeed = span => Math.min(200, Math.max(60, span / 20));

// Choose a run. `displays` is the Set of display ids with a cat out; `floorStep` the drift step (0..16) and `winSteps` a Map window id -> step.
// A run is { kind: 'floor' | 'window', id, display, x0, x1, y, dir: 1 | -1, speed, mini }; null when nothing is deep enough.
export function pickRun(world, rng, { displays, floorStep, winSteps, mini }) {
  const floors = world.floors.filter(f => displays.has(f.id) && !world.blocked.has(f.id) && f.x1 - f.x0 >= MIN_FLOOR);
  let spot = null;
  if (mini) {
    let best = null;
    for (const l of world.ledges || []) {
      if (!displays.has(l.display) || world.blocked.has(l.display) || l.x1 - l.x0 < MIN_LEDGE) continue;
      if ((winSteps.get(l.id) ?? 0) < PLOUGH_DEEP_STEP) continue;
      if (!best || l.x1 - l.x0 > best.x1 - best.x0) best = l;
    }
    if (best) spot = { kind: 'window', id: best.id, display: best.display, x0: best.x0 + EDGE_LEDGE, x1: best.x1 - EDGE_LEDGE, y: best.y };
  }
  if (!spot && floorStep >= PLOUGH_DEEP_STEP && floors.length) {
    const f = floors.reduce((a, b) => (b.x1 - b.x0 > a.x1 - a.x0 ? b : a));
    spot = { kind: 'floor', id: f.id, display: f.id, x0: f.x0 + EDGE_FLOOR, x1: f.x1 - EDGE_FLOOR, y: f.y };
  }
  if (!spot) return null;
  return { ...spot, dir: rng() < 0.5 ? 1 : -1, speed: ploughSpeed(spot.x1 - spot.x0), mini: spot.kind === 'window' };
}

// Where it is `elapsed` seconds in; the run starts at x0 going right, at x1 going left, and stops at the far end.
export function ploughX(run, elapsed) {
  const d = Math.min(run.x1 - run.x0, Math.max(0, run.speed * elapsed));
  return run.dir > 0 ? run.x0 + d : run.x1 - d;
}
export const ploughProgress = (run, elapsed) => Math.min(1, Math.max(0, run.speed * elapsed / (run.x1 - run.x0)));
// The drift it leaves behind: the depth the run started with, thinned in step with how far it has driven (0 at the end).
export const ploughDepth = (depth0, progress) => depth0 * (1 - Math.min(1, Math.max(0, progress)));
// Where a cat trotting behind it stands: `gap` px behind the plough's x.
export const followTarget = (run, x, gap) => x - run.dir * gap;

// Is the ground it drives on still there? A window top must still exist with the same stretch and height (within MOVED px);
// a floor needs its display not covered.
export function runStillValid(run, world) {
  if (run.kind === 'floor') return world.floors.some(f => f.id === run.id && !world.blocked.has(f.id));
  return (world.ledges || []).some(l => l.id === run.id && !world.blocked.has(l.display) &&
    Math.abs(l.x0 + EDGE_LEDGE - run.x0) <= MOVED && Math.abs(l.x1 - EDGE_LEDGE - run.x1) <= MOVED && Math.abs(l.y - run.y) <= MOVED);
}
