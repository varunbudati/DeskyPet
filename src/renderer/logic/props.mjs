import { clampToFloor, floorById } from './surfaces.mjs';

// The felt mouse's id in grab/pet/release input and the overlay's hit test.
// A cat id is a slug (a-z, 0-9, dashes), so no cat can ever have this one.
export const TOY = ':toy';

export function cushionSpot(world, point, halfWidth) {
  if (!point) return null;
  const ledge = world.ledges.filter(l => !world.blocked.has(l.display) && point.x >= l.x0 && point.x <= l.x1 &&
    Math.abs(point.y - l.y) <= 60 && l.x1 - l.x0 >= 2 * halfWidth)
    .sort((a, b) => Math.abs(point.y - a.y) - Math.abs(point.y - b.y))[0];
  if (!ledge) return null;
  const x = clampToFloor(ledge, point.x, halfWidth);
  return { id: ledge.id, offset: x - world.wins.get(ledge.id).left };
}

export function cushionPosition(world, pin, halfWidth) {
  const w = pin && world.wins.get(pin.id);
  if (!w) return null;
  const x = w.left + pin.offset;
  const ledge = world.ledges.find(l => l.id === pin.id && x - halfWidth >= l.x0 && x + halfWidth <= l.x1 && !world.blocked.has(l.display));
  return ledge && { x, y: ledge.y, width: halfWidth * 2, surface: { type: 'ledge', id: pin.id, y: ledge.y } };
}

// Roll along the work area. A taskbar can leave a gap between neighbouring floors.
export function rollMouse(mouse, world, dt) {
  const floor = floorById(world, mouse.floor);
  if (!floor || world.blocked.has(floor.id)) return false;
  const x = mouse.x + mouse.vx * dt;
  const direction = Math.sign(mouse.vx);
  if ((direction > 0 && x > floor.x1) || (direction < 0 && x < floor.x0)) {
    const next = world.floors.filter(f => !world.blocked.has(f.id) &&
      (direction > 0 ? f.x0 >= floor.x1 : f.x1 <= floor.x0))
      .sort((a, b) => direction > 0 ? a.x0 - b.x0 : b.x1 - a.x1)[0];
    if (next) {
      mouse.floor = next.id;
      mouse.x = direction > 0 ? next.x0 + 1 : next.x1 - 1;
    } else {
      mouse.x = clampToFloor(floor, x, 1);
      mouse.vx *= -0.45;
    }
  } else mouse.x = clampToFloor(floor, x, 0);
  const ground = floorById(world, mouse.floor).y - 7;
  mouse.vy += 1100 * dt;
  mouse.y = Math.min(ground, mouse.y + mouse.vy * dt);
  if (mouse.y === ground) mouse.vy = 0;
  mouse.vx *= Math.exp(-0.9 * dt);
  if (Math.abs(mouse.vx) < 5) mouse.vx = 0;
  return true;
}
