// The cat bed, pure rules (the part is logic/parts/bed.mjs; it draws nothing and the overlay never hit-tests it).
// A bed is { on, x, win } where `win` ({ id, offset }) is set while it sits on a window top and then follows that window.
import { clampToFloor, floorAt } from './surfaces.mjs';
import { HOP_DX, HOP_DY } from './behavior.mjs';

export const BED_PREF = 0.85;   // how often a cat that has decided to nap uses the bed, if she can reach it
export const JOIN = 0.3;        // how often a cat deciding anything joins the cat already curled up in it
export const SLOT = 0.8;        // a sleeping place's distance from the bed's middle, in cat half-widths
export const BED_LOGICAL = 68;  // the bed's drawing is 68 logical pixels wide (a cat's is 64, her half-width 18)
export const BED_RAISE = 6;     // a cat in the bed is drawn this many logical pixels higher: further back in it, behind the front rim
export const GRACE = 1.5;       // s a window may be missing before the bed on it drops to the floor
export const REATTACH = 5;      // s after it went that the same window id coming back takes the bed up again
export const TWEEN = 0.3;       // s a cat takes to stand up out of the bed when it goes from under her

export const bedHalf = halfWidth => halfWidth * (BED_LOGICAL / 2) / 18;

// Where a dropped bed lands: `point` is where its base line would be. The nearest window top at or just below it (if it is wide
// enough) wins over the floor, like a falling cat. Returns { x, win } (win null on the floor) or null when there is no floor at all.
export function bedSpot(world, point, half) {
  if (!world || !point) return null;
  const ledge = world.ledges
    .filter(l => !world.blocked?.has(l.display) && point.x >= l.x0 && point.x <= l.x1 && l.y >= point.y - 10 && l.x1 - l.x0 >= 2 * half)
    .sort((a, b) => a.y - b.y)[0];
  const floor = floorAt(world, point.x, point.y);
  if (ledge && (!floor || ledge.y <= floor.y)) {
    const x = clampToFloor(ledge, point.x, half);
    return { x, win: { id: ledge.id, offset: x - world.wins.get(ledge.id).left } };
  }
  if (!floor || world.blocked?.has(floor.id)) return null;   // nowhere a cat can stand beside it
  return { x: clampToFloor(floor, point.x, half), win: null };
}

// The bed's place in the world right now, or null (off, or its window is gone). `reachable` is false while a cat cannot stand beside
// it (the window top covered, half off the screen or too narrow, the display covered): then it is neither drawn nor a target.
export function bedPosition(world, bed, half) {
  if (!world || !bed || !bed.on) return null;
  if (bed.win) {
    const w = world.wins.get(bed.win.id);
    if (!w) return null;
    const x = w.left + bed.win.offset;
    const piece = world.ledges.find(l => l.id === bed.win.id && x - half >= l.x0 && x + half <= l.x1 && !world.blocked?.has(l.display));
    return { x, y: w.top, width: 2 * half, surface: { type: 'ledge', id: bed.win.id, y: w.top }, display: piece ? piece.display : null, reachable: !!piece, onWindow: true };
  }
  if (!Number.isFinite(bed.x)) return null;
  const f = floorAt(world, bed.x, Infinity);
  if (!f) return null;
  return { x: clampToFloor(f, bed.x, half), y: f.y, width: 2 * half, surface: { type: 'floor', id: f.id, y: f.y }, display: f.id, reachable: !world.blocked?.has(f.id), onWindow: false };
}

export const slotX = (pos, slot, halfWidth) => pos.x + (slot === 0 ? -1 : 1) * halfWidth * SLOT;

// How a cat gets to the bed, or null when she cannot (unreachable, on another screen, both places taken, too high to reach).
// { slot, tx, method } with method 'walk' (same surface), 'hop' or 'leap' (one jump, always inside the ledge reach rules: HOP_DX
// across and HOP_DY up, times `reach`; a leap is only a longer arc inside that reach), or 'approach' (too far to jump: she walks
// to `ax` on her own surface first, then asks again). `taken` is the set of places other cats hold.
// cat: { x, y, surface: { type, id }, display }.
export function bedPlan(pos, cat, taken, halfWidth, reach = 1) {
  if (!pos || !pos.reachable || cat.display == null || cat.display !== pos.display) return null;
  const free = [0, 1].filter(i => !taken.has(i));
  if (!free.length) return null;
  free.sort((a, b) => Math.abs(slotX(pos, a, halfWidth) - cat.x) - Math.abs(slotX(pos, b, halfWidth) - cat.x));
  const slot = free[0], tx = slotX(pos, slot, halfWidth);
  if (cat.surface.type === pos.surface.type && cat.surface.id === pos.surface.id) return { slot, tx, method: 'walk' };
  const rx = HOP_DX * reach, ry = HOP_DY * reach, dx = tx - cat.x, up = cat.y - pos.y;
  if (up > ry) return null;                                   // higher than any ledge hop reaches: not chosen
  if (Math.abs(dx) <= rx) return { slot, tx, method: Math.abs(dx) > rx / 2 || up > ry / 2 ? 'leap' : 'hop' };
  return { slot, tx, method: 'approach', ax: cat.x + Math.sign(dx) * (Math.abs(dx) - rx * 0.6) };
}

// 0 outside the bed, 1 well inside: how far a cat is "in" it, so she settles in and climbs out smoothly.
export function bedLift(pos, x) {
  const d = pos.width / 2 - Math.abs(x - pos.x);
  return Math.min(1, Math.max(0, d / (pos.width * 0.12)));
}
