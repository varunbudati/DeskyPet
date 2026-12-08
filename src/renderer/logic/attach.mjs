// Keeping a cat stuck to whatever she stands on. On a window she remembers
// her offset from its left edge, so she rides along when it's dragged; on a
// floor she remembers which display's floor it is.
import { floorById, clampToFloor } from './surfaces.mjs';

export function attachTo(world, surface, x) {
  if (surface.type !== 'ledge') return { type: 'floor', id: surface.id };
  const w = world.wins.get(surface.id);
  return { type: 'ledge', id: surface.id, offset: x - (w ? w.left : 0) };
}

const moveToward = (a, b, step) => (Math.abs(b - a) <= step ? b : a + Math.sign(b - a) * step);

// One walking step. On a window, `target` is an offset from the window's left
// edge (so it moves with the window) and the walk is held to the piece of
// ledge she is on; if that piece is gone from under her, she falls.
export function walkStep(cat, world, target, step) {
  const hw = cat.halfWidth, s = cat.surface;
  if (s.type !== 'ledge') {
    const f = floorById(world, s.id);
    if (!f) return { fall: true };
    const tx = clampToFloor(f, target, hw);
    const x = moveToward(clampToFloor(f, cat.x, hw), tx, step);
    return { x, y: f.y, arrived: x === tx };
  }
  const w = world.wins.get(s.id);
  if (!w) return { fall: true };
  const here = w.left + s.offset;
  const piece = world.ledges.find(l => l.id === s.id && here >= l.x0 && here <= l.x1);
  if (!piece) return { fall: true };
  const lo = piece.x0 + hw, hi = piece.x1 - hw;
  const tx = lo <= hi ? Math.min(Math.max(w.left + target, lo), hi) : here;
  const x = moveToward(here, tx, step);
  return { x, y: w.top, offset: x - w.left, arrived: x === tx };
}

export function followAttachment(cat, world) {
  const s = cat.surface;
  if (s.type !== 'ledge') {
    const f = floorById(world, s.id);
    return f ? { x: clampToFloor(f, cat.x, cat.halfWidth), y: f.y } : { fall: true };
  }
  const w = world.wins.get(s.id);
  if (!w) return { fall: true };
  const x = w.left + s.offset;
  const onEdge = world.ledges.some(l => l.id === s.id && x >= l.x0 && x <= l.x1);
  return onEdge ? { x, y: w.top } : { fall: true };
}
