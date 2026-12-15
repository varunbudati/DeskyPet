// Where a cat can stand or climb, across every display.
// All coordinates are global DIPs. `windows` is ordered from the top of the
// z-order down: earlier windows cover later ones. `displays` is
// [{ id, bounds: {x,y,width,height}, work: {x,y,width,height} }].

export const MIN_WIDTH = 200;   // narrower windows are ignored
export const MIN_TOP = 40;      // tops this close to the work-area top count as maximized
export const MIN_LEDGE = 40;    // a cat needs at least this much edge to stand on

// Remove the intervals in `cuts` from [a, b]; returns the remaining pieces.
function subtract(a, b, cuts) {
  let pieces = [[a, b]];
  for (const [c0, c1] of cuts) {
    const next = [];
    for (const [p0, p1] of pieces) {
      if (c1 <= p0 || c0 >= p1) { next.push([p0, p1]); continue; }
      if (c0 > p0) next.push([p0, c0]);
      if (c1 < p1) next.push([c1, p1]);
    }
    pieces = next;
  }
  return pieces;
}

const floorOf = d => ({ id: d.id, y: d.work.y + d.work.height, x0: d.work.x, x1: d.work.x + d.work.width });

export const COVER_REACH = 30;  // a window whose bottom edge is this close to a floor (or below it) hides the snow drift there

export function computeWorld(windows, displays) {
  const floors = displays.map(floorOf);
  const ledges = [], sides = [], wins = new Map(), covers = [];

  windows.forEach((w, i) => {
    wins.set(w.id, w);
    if (w.right - w.left < MIN_WIDTH) return;
    // The stretches of floor this window reaches down to (a maximized one, or one dragged to the bottom): the winter drift is kept off them.
    for (const f of floors) {
      if (w.top >= f.y || w.bottom < f.y - COVER_REACH) continue;
      const a = Math.max(w.left, f.x0), b = Math.min(w.right, f.x1);
      if (b > a) covers.push({ floor: f.id, x0: a, x1: b });
    }
    const above = windows.slice(0, i);

    // The display(s) whose work area holds this window's top edge.
    for (const d of displays) {
      const wk = d.work, floorY = wk.y + wk.height;
      if (w.top < wk.y || w.top >= floorY || w.top - wk.y < MIN_TOP) continue;

      // Top edge: what's left after windows above cover the line just over it.
      const lineY = w.top - 1;
      const x0 = Math.max(w.left, wk.x), x1 = Math.min(w.right, wk.x + wk.width);
      if (x1 - x0 >= MIN_LEDGE) {
        const cuts = above.filter(o => o.top <= lineY && lineY < o.bottom).map(o => [o.left, o.right]);
        for (const [a, b] of subtract(x0, x1, cuts)) {
          if (b - a >= MIN_LEDGE) ledges.push({ id: w.id, y: w.top, x0: a, x1: b, display: d.id });
        }
      }

      // Sides: climbable from the top corner down to the first covering window.
      for (const side of ['left', 'right']) {
        const x = side === 'left' ? w.left : w.right;
        const lineX = side === 'left' ? x - 1 : x + 1;
        if (lineX < wk.x || lineX >= wk.x + wk.width) continue;
        const cuts = above.filter(o => o.left <= lineX && lineX < o.right).map(o => [o.top, o.bottom]);
        const first = subtract(w.top, Math.min(w.bottom, floorY), cuts)[0];
        if (first && first[0] === w.top) sides.push({ id: w.id, side, x, y0: first[0], y1: first[1] });
      }
    }
  });

  return { floors, ledges, sides, wins, covers };
}

export const floorById = (world, id) => world.floors.find(f => f.id === id);

export function clampToFloor(floor, x, halfWidth) {
  return Math.min(Math.max(x, floor.x0 + halfWidth), floor.x1 - halfWidth);
}

// The floor a point belongs to: one whose span contains x (the nearest one at
// or below y, else the lowest), otherwise the horizontally nearest floor.
export function floorAt(world, x, y) {
  const here = world.floors.filter(f => x >= f.x0 && x <= f.x1);
  if (here.length) {
    const below = here.filter(f => f.y >= y).sort((a, b) => a.y - b.y);
    return below[0] || here.sort((a, b) => b.y - a.y)[0];
  }
  const gap = f => (x < f.x0 ? f.x0 - x : x - f.x1);
  return [...world.floors].sort((a, b) => gap(a) - gap(b))[0];
}

// The nearest surface at or below (x, y): the highest ledge whose span
// contains x and that is not above y, unless the floor there is higher.
export function surfaceUnder(world, x, y) {
  const floor = floorAt(world, x, y);
  let best = null;
  for (const l of world.ledges) {
    if (x < l.x0 || x > l.x1 || l.y < y || (floor && l.y > floor.y)) continue;
    if (!best || l.y < best.y) best = l;
  }
  if (best) return { type: 'ledge', id: best.id, y: best.y };
  return { type: 'floor', id: floor.id, y: floor.y };
}
