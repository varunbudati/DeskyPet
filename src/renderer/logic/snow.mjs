// Winter scene helpers (pure; no DOM). The season window, where a cat stands on snow, how far apart
// paw prints fall and how they fade, how thick the drift is. looks/snow.mjs draws.

import { driftExtra, dustExtra } from './snowpile.mjs';

export const SNOW_MODES = ['auto', 'off'];
export const FALL_MODES = ['off', 'showers', 'all'];   // falling snow: never, now and then, all winter

// Winter is December 1 to the end of February (February 29 included in a leap year, so the window needs
// no leap-year special case). 'off' never snows.
export function winterActive(date, mode = 'auto') {
  if (mode === 'off') return false;
  const m = date.getMonth();       // 0 = January
  return m === 11 || m === 0 || m === 1;
}

/* ---- the drift ---- */

export const DRIFT_AT_M = 18;     // DIP of drift on the floor at size M (scale 3); it grows and shrinks with the size
export const DUST_HEIGHT = 3;     // DIP of dusting on a window top: thin, so it never hides a title bar
// The drift's visible height for a global pixel scale (S 2, M 3, L 4).
export const driftHeight = (scale, step = 0) => Math.round((DRIFT_AT_M * (scale / 3) + driftExtra(step, scale)) * 10) / 10;
// The dusting on a window top at a pile step (0 = the thin 1.8.0 one).
export const dustHeight = (step = 0) => DUST_HEIGHT + dustExtra(step);

/* ---- paw prints ---- */

export const PRINT_LIFE = 26;     // seconds until a print is gone
export const PRINT_HOLD = 5;      // seconds it stays fully dark first
export const MAX_PRINTS_PER_CAT = 40;   // a cat's oldest prints go first beyond this
export const FADE_STEPS = 8;      // opacity comes in this many steps, so the layer redraws only when one changes

// Pixels of walking between two prints: 7 x the cat's own scale.
export const printGap = scale => Math.round(7 * scale);

// A print every `gap` px of walking, alternating sides. `track` is a cat's { x, side }, changed in
// place; returns the new prints (x, side) in order. A jump of more than 12 gaps (a teleport, a new
// screen) starts the track afresh.
export function stepTrack(track, x, gap, out = []) {
  out.length = 0;
  if (track.x == null || Math.abs(x - track.x) > 12 * gap) { track.x = x; return out; }
  while (Math.abs(x - track.x) >= gap) {
    track.x += Math.sign(x - track.x) * gap;
    track.side = -(track.side || 1);
    out.push({ x: track.x, side: track.side });
  }
  return out;
}

// The y of the floor or ledge a point stands on (snow lies on both), or null.
export function snowSurfaceY(snow, x, y, slack = 3) {
  if (!snow) return null;
  for (const f of snow.floors) if (x >= f.x0 && x <= f.x1 && Math.abs(y - f.y) <= slack) return f.y;
  for (const l of snow.ledges) if (x >= l.x0 && x <= l.x1 && Math.abs(y - l.y) <= slack) return l.y;
  return null;
}

// How dark a print is at `age` seconds: 1 while fresh, 0 when gone, in FADE_STEPS steps.
export function printAlpha(age) {
  if (age <= PRINT_HOLD) return 1;
  if (age >= PRINT_LIFE) return 0;
  const f = 1 - (age - PRINT_HOLD) / (PRINT_LIFE - PRINT_HOLD);
  return Math.ceil(f * FADE_STEPS) / FADE_STEPS;
}

// Add prints ({ id, x, y, side, ... }; capped per cat), drop the expired. Returns true when anything was added.
export function addPrints(list, fresh, now) {
  if (!fresh.length) return false;
  for (const p of fresh) {
    list.push({ ...p, born: now });
    let n = 0;
    for (const q of list) if (q.id === p.id) n++;
    if (n > MAX_PRINTS_PER_CAT) list.splice(list.findIndex(q => q.id === p.id), 1);
  }
  return true;
}
export function expirePrints(list, now) {
  const n = list.length;
  let w = 0;
  for (const p of list) if (printAlpha(now - p.born) > 0) list[w++] = p;
  list.length = w;
  return w !== n;
}

/* ---- redrawing the drift ---- */

// Are two surface sets the same? Compared number by number, allocating nothing (it runs on every winter frame,
// and a frame that crossed IPC has new objects each time, so identity is no help).
const NONE = [];
export function surfacesEqual(a, b) {
  if (a === b) return true;
  const ac = a?.covers || NONE, bc = b?.covers || NONE;
  if (!a || !b || a.floors.length !== b.floors.length || a.ledges.length !== b.ledges.length || ac.length !== bc.length) return false;
  for (let i = 0; i < ac.length; i++) { const p = ac[i], q = bc[i]; if (p.floor !== q.floor || p.x0 !== q.x0 || p.x1 !== q.x1) return false; }
  for (let i = 0; i < a.floors.length; i++) { const p = a.floors[i], q = b.floors[i]; if (p.x0 !== q.x0 || p.x1 !== q.x1 || p.y !== q.y) return false; }
  for (let i = 0; i < a.ledges.length; i++) { const p = a.ledges[i], q = b.ledges[i]; if (p.id !== q.id || p.x0 !== q.x0 || p.x1 !== q.x1 || p.y !== q.y) return false; }
  return true;
}

// Has any print moved to another fade step (or expired) since it was last drawn? Each print remembers the opacity
// it was drawn with (`a`); true means the canvas must be redrawn. Nothing is allocated.
export function fadeChanged(list, now) {
  let changed = false;
  for (const p of list) { const a = printAlpha(now - p.born); if (a !== p.a) { p.a = a; changed = true; } }
  return changed;
}

const sig = (kind, s) => `${kind}${s.id ?? ''},${s.x0},${s.x1},${s.y}`;

// What must be drawn again when the surfaces go from `prev` to `next`: { full: true } when the floors changed
// (or there was nothing before); otherwise the rectangles round the ledges that were added or removed, so a
// dragged window redraws its own strip and nothing else. `reach` is how far above a surface snow can lie.
export function diffSurfaces(prev, next, reach) {
  if (!prev || !next) return { full: true, rects: [] };
  if (prev.floors.length !== next.floors.length || prev.floors.some((f, i) => sig('f', f) !== sig('f', next.floors[i]))) return { full: true, rects: [] };
  const before = new Map(prev.ledges.map(l => [sig('l', l), l])), after = new Map(next.ledges.map(l => [sig('l', l), l]));
  const rects = [];
  // A window that reaches a floor (covers) changes that floor's drift under it: the strip of drift round it is redrawn.
  const csig = c => `${c.floor},${c.x0},${c.x1}`;
  const pc = prev.covers || NONE, nc = next.covers || NONE;
  const cb = new Set(pc.map(csig)), ca = new Set(nc.map(csig));
  for (const [list, other] of [[pc, ca], [nc, cb]]) for (const c of list) {
    if (other.has(csig(c))) continue;
    const f = next.floors.find(g => g.id === c.floor);
    if (f) rects.push({ x0: Math.floor(c.x0) - 2, x1: Math.ceil(c.x1) + 2, y0: Math.floor(f.y - reach) - 2, y1: Math.ceil(f.y) + 2 });
  }
  const box = l => ({ x0: Math.floor(l.x0) - 2, x1: Math.ceil(l.x1) + 2, y0: Math.floor(l.y - reach) - 2, y1: Math.ceil(l.y) + 2 });
  for (const [k, l] of before) if (!after.has(k)) rects.push(box(l));
  for (const [k, l] of after) if (!before.has(k)) rects.push(box(l));
  return { full: false, rects };
}

// A floor split by the windows that reach down to it: [{ x0, x1, full }] left to right. `full` pieces are open floor
// (the whole drift); the others lie under a window, where only a dusting is drawn.
export function floorSegments(floor, covers) {
  const cuts = [];
  if (covers) for (const c of covers) if (c.floor === floor.id && c.x1 > floor.x0 && c.x0 < floor.x1) cuts.push([Math.max(c.x0, floor.x0), Math.min(c.x1, floor.x1)]);
  cuts.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const c of cuts) { const last = merged[merged.length - 1]; if (last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1]); else merged.push(c); }
  const out = [];
  let x = floor.x0;
  for (const [a, b] of merged) {
    if (a > x) out.push({ x0: x, x1: a, full: true });
    out.push({ x0: a, x1: b, full: false });
    x = b;
  }
  if (x < floor.x1) out.push({ x0: x, x1: floor.x1, full: true });
  return out;
}
