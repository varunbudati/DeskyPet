// What a cat decides to do next. Pure: takes the world and a random source,
// returns a decision for the brain to carry out.
import { surfaceUnder, floorById, clampToFloor } from './surfaces.mjs';

export const HOP_DX = 250;
export const HOP_DY = 300;
export const CLIMB_SLACK = 40;   // a side must reach to within this of the cat's feet
export const CUDDLE_RANGE = 150;
export const DESCEND_RANGE = 250;
export const ROAM_LANDING = 120; // how far onto the next screen a cat lands

export const ACTIVITY = {
  calm:    { walk: 2, sit: 3,   loaf: 3, sleep: 4, ascend: 1,   descend: 1,   roam: 1 },
  normal:  { walk: 4, sit: 2.5, loaf: 2, sleep: 2, ascend: 2.5, descend: 1.5, roam: 1.6 },
  reduced: { walk: 1.5, sit: 3, loaf: 3.5, sleep: 5, ascend: 0.5, descend: 0.5, roam: 0 },   // reduce motion: slow, never to another screen
  playful: { walk: 6, sit: 1,   loaf: 1, sleep: 1, ascend: 4,   descend: 2.5, roam: 2.4 },
};

const REST = { sit: [3, 6], loaf: [4, 8], sleep: [8, 15] };
const between = (rng, a, b) => a + rng() * (b - a);
const blocked = (world, displayId) => !!world.blocked?.has(displayId);

function weightedPick(weights, rng) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  let r = rng() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) { if ((r -= w) < 0) return k; }
  return entries[entries.length - 1][0];
}

// The horizontal stretch the cat can walk on right now.
export function spanOf(cat, world) {
  if (cat.surface.type === 'ledge') {
    const mine = world.ledges.filter(l => l.id === cat.surface.id);
    const here = mine.find(l => cat.x >= l.x0 - 1 && cat.x <= l.x1 + 1) || mine[0];
    if (here) return { x0: here.x0, x1: here.x1 };
  }
  const f = floorById(world, cat.surface.id) || world.floors[0];
  return { x0: f.x0, x1: f.x1 };
}

const fits = (l, hw) => l.x1 - l.x0 >= 2 * hw;
export const ledgesAbove = (cat, world) =>
  world.ledges.filter(l => l.y < cat.y - 30 && fits(l, cat.halfWidth) && !blocked(world, l.display) &&
    !(cat.surface.type === 'ledge' && cat.surface.id === l.id));

export function climbOption(cat, world, ledge) {
  const hw = cat.halfWidth, span = spanOf(cat, world);
  const options = [];
  for (const s of world.sides) {
    if (s.id !== ledge.id || s.y0 !== ledge.y || s.y1 < cat.y - CLIMB_SLACK || s.y0 >= cat.y) continue;
    const standX = s.side === 'left' ? s.x - hw - 2 : s.x + hw + 2;
    const stepX = s.side === 'left' ? s.x + hw + 4 : s.x - hw - 4;
    if (standX < span.x0 + hw || standX > span.x1 - hw) continue;
    if (!world.ledges.some(l => l.id === ledge.id && stepX >= l.x0 && stepX <= l.x1)) continue;
    options.push({ tx: stepX, via: { x: s.x, y0: s.y0, y1: Math.min(s.y1, cat.y), side: s.side, standX } });
  }
  // The nearer side: less walking before the climb.
  options.sort((a, b) => Math.abs(a.via.standX - cat.x) - Math.abs(b.via.standX - cat.x));
  return options[0] || null;
}

// Steering: the nearest ledge over x that she could get onto from where she is (null if none).
export function ledgeAboveAt(cat, world, x) {
  let best = null;
  for (const l of ledgesAbove(cat, world)) {
    if (x < l.x0 || x > l.x1) continue;
    if (!best || l.y > best.y) best = l;
  }
  return best;
}

// Steering: where a hop down from a ledge at x would land (null on a floor, or onto a covered screen).
export function surfaceBelowAt(cat, world, x) {
  if (cat.surface.type !== 'ledge') return null;
  const s = surfaceUnder(world, x, cat.y + 1), hw = cat.halfWidth;
  if (s.type === 'floor') {
    const f = floorById(world, s.id);
    return blocked(world, s.id) ? null : { tx: clampToFloor(f, x, hw), ty: s.y, surface: s };
  }
  const l = world.ledges.find(l => l.id === s.id && x >= l.x0 && x <= l.x1);
  if (!l || blocked(world, l.display)) return null;
  return { tx: Math.min(Math.max(x, l.x0 + hw), Math.max(l.x0 + hw, l.x1 - hw)), ty: s.y, surface: s };
}

export function planAscent(cat, world, rng) {
  const options = ledgesAbove(cat, world);
  if (!options.length) return null;
  const highest = Math.min(...options.map(l => l.y));
  const candidates = cat.traits?.likesHeights && rng() < 0.75 ? options.filter(l => l.y === highest) : options;
  const ledge = candidates[Math.floor(rng() * candidates.length)];
  const hw = cat.halfWidth;
  const tx = between(rng, ledge.x0 + hw, ledge.x1 - hw);

  const methods = ['leap'];
  if (Math.abs(tx - cat.x) <= HOP_DX && cat.y - ledge.y <= HOP_DY) methods.push('hop');
  const climb = climbOption(cat, world, ledge);
  if (climb) methods.push('climb');

  const method = methods[Math.floor(rng() * methods.length)];
  if (method === 'climb') return { method, ledgeId: ledge.id, tx: climb.tx, ty: ledge.y, via: climb.via };
  return { method, ledgeId: ledge.id, tx, ty: ledge.y };
}

// Going to another screen: walk to this floor's edge facing it, then hop
// (if it's within reach) or leap onto that screen's floor, near its edge.
// The unblocked floor right beside hers in a direction (1 right, -1 left): the nearest one wholly past her edge, or null.
export function floorBeside(cat, world, dir) {
  const cur = cat.surface.type === 'floor' && floorById(world, cat.surface.id);
  if (!cur) return null;
  const gap = f => dir > 0 ? f.x0 - cur.x1 : cur.x0 - f.x1;
  const side = world.floors.filter(f => f !== cur && !blocked(world, f.id) && gap(f) >= 0);
  side.sort((a, b) => gap(a) - gap(b) || Math.abs(a.y - cur.y) - Math.abs(b.y - cur.y));
  return side[0] || null;
}

// A jump to another screen's floor: `target` (an unblocked floor) when given, else a random one.
export function planRoam(cat, world, rng, target = null) {
  if (cat.surface.type !== 'floor') return null;
  const cur = floorById(world, cat.surface.id);
  const others = world.floors.filter(f => f !== cur && !blocked(world, f.id));
  if (!cur || !others.length) return null;
  if (target && !others.includes(target)) return null;
  const to = target || others[Math.floor(rng() * others.length)];
  const hw = cat.halfWidth;
  const dir = to.x0 >= cur.x1 ? 1 : to.x1 <= cur.x0 ? -1 : 0;
  const edgeX = dir === 1 ? cur.x1 - hw : dir === -1 ? cur.x0 + hw : clampToFloor(cur, cat.x, hw);
  const into = rng() * ROAM_LANDING;
  const tx = dir === 1 ? to.x0 + hw + into : dir === -1 ? to.x1 - hw - into : clampToFloor(to, edgeX, hw);
  const method = Math.abs(tx - edgeX) <= HOP_DX && cur.y - to.y <= HOP_DY ? 'hop' : 'leap';
  return { edgeX, tx, ty: to.y, surface: { type: 'floor', id: to.id, y: to.y }, method };
}

export function chooseAction(cat, world, rng, activity = 'normal') {
  const w = { ...(ACTIVITY[activity] || ACTIVITY.normal) };
  if (cat.traits?.likesHeights) w.ascend *= 1.5;
  if (!ledgesAbove(cat, world).length) w.ascend = 0;
  if (cat.surface.type !== 'ledge') w.descend = 0;
  if (cat.surface.type !== 'floor' || world.floors.filter(f => !blocked(world, f.id)).length < 2) w.roam = 0;
  const type = weightedPick(w, rng);
  const hw = cat.halfWidth;

  if (type === 'walk') {
    const span = spanOf(cat, world);
    if (span.x1 - span.x0 < 2 * hw + 10) return { type: 'sit', dur: between(rng, ...REST.sit) };
    if (cat.traits?.inspectsEdges && cat.surface.type === 'ledge' && rng() < 0.5) {
      const facing = cat.x < (span.x0 + span.x1) / 2 ? -1 : 1;
      return { type: 'inspectEdge', tx: facing < 0 ? span.x0 + hw : span.x1 - hw, facing };
    }
    return { type, tx: between(rng, span.x0 + hw, span.x1 - hw) };
  }
  if (type === 'ascend') {
    const plan = planAscent(cat, world, rng);
    return plan ? { type, plan } : { type: 'sit', dur: between(rng, ...REST.sit) };
  }
  if (type === 'roam') {
    const plan = planRoam(cat, world, rng);
    return plan ? { type, plan } : { type: 'sit', dur: between(rng, ...REST.sit) };
  }
  if (type === 'descend') {
    const tx = cat.x + (rng() * 2 - 1) * DESCEND_RANGE;
    const surface = surfaceUnder(world, tx, cat.y + 1);
    const landX = surface.type === 'floor' ? clampToFloor(floorById(world, surface.id), tx, hw) : tx;
    return { type, tx: landX, ty: surface.y, surface };
  }
  return { type, dur: between(rng, ...REST[type]) };
}

const sameSurface = (a, b) => a.type === b.type && a.id === b.id;

export function wantsCuddle(a, b, rng) {
  if (!sameSurface(a.surface, b.surface)) return false;
  if (Math.abs(a.x - b.x) > CUDDLE_RANGE) return false;
  return rng() < 0.35;
}
