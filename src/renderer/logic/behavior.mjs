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

// The mods seam: a cat's tendencies, all neutral by default. Personalities and day-and-presence each supply a
// partial object (any field may be missing); the brain combines them with combineMods(). Neutral mods change
// nothing: every multiplier is exactly 1, so decisions are draw-for-draw identical (test/behavior.test.mjs).
//   weights: multipliers on the action weights; speed: walking speed; reach: how far a hop reaches;
//   rest: how long sit/loaf/sleep last; cuddle: how often she goes to cuddle; cursor: how far away she notices the pointer;
//   burst, follow: reserved multipliers (a personality's burst and follow chances are in logic/parts/personality.mjs).
//   Added for 1.9.0 (personalities): play, laser, bird (multipliers on how often she joins a play fight, chases the laser,
//   watches a bird; read by those parts as `api.modsOf(c).play ?? 1`), gap (spacing from the other cat), inspect (chance a
//   ledge walk ends at the edge), stroll (the farthest a plain walk goes, px: the smallest wins, Infinity = whole span),
//   cursorWait (seconds between her reactions to the cursor: the largest wins, 0 = the brain's own), and the flags
//   flees (backs away from the cursor), perchHigh (prefers the highest ledge), inspects (inspects edges): any one true wins.
export const WEIGHT_KEYS = Object.freeze(['sleep', 'walk', 'sit', 'loaf', 'ascend', 'descend', 'roam']);
const neutralWeights = () => { const w = {}; for (const k of WEIGHT_KEYS) w[k] = 1; return w; };
const SCALARS = ['speed', 'reach', 'rest', 'cuddle', 'cursor', 'burst', 'follow', 'play', 'laser', 'bird', 'gap', 'inspect'];
const FLAGS = ['flees', 'perchHigh', 'inspects'];
const neutralMods = () => {
  const out = { weights: neutralWeights(), stroll: Infinity, cursorWait: 0 };
  for (const k of SCALARS) out[k] = 1;
  for (const k of FLAGS) out[k] = false;
  return out;
};
export const IDENTITY = Object.freeze({ ...neutralMods(), weights: Object.freeze(neutralWeights()) });
const num = v => typeof v === 'number' && Number.isFinite(v);
const memo = new WeakMap();   // frozen partials -> their combination (a personality is a frozen constant: no allocation per tick)
function combineNow(list) {
  const out = neutralMods();
  for (const m of list) {
    if (!m) continue;
    for (const k of SCALARS) if (num(m[k])) out[k] *= m[k];
    for (const k of FLAGS) if (m[k] === true) out[k] = true;
    if (num(m.stroll) && m.stroll > 0) out.stroll = Math.min(out.stroll, m.stroll);
    if (num(m.cursorWait) && m.cursorWait > out.cursorWait) out.cursorWait = m.cursorWait;
    if (m.weights) for (const k of WEIGHT_KEYS) if (num(m.weights[k])) out.weights[k] *= m.weights[k];
  }
  return out;
}
// Inputs that are all frozen objects are combined once (the result is frozen too and shared); anything else is computed fresh.
// The memo walk allocates nothing (no filter, no key list). combineModsList takes the caller's array (which may be reused at once:
// nothing here keeps it); combineMods(...list) is the same with the rest array of the call as the list.
export function combineMods(...list) { return combineModsList(list); }
export function combineModsList(list) {
  let node = memo, n = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m === null || m === undefined) continue;
    if (typeof m !== 'object' || !Object.isFrozen(m)) return combineNow(list);
    let next = node.get(m);
    if (!next) { next = new WeakMap(); node.set(m, next); }
    node = next; n++;
  }
  if (n === 0) return combineNow(list);
  let done = node.get(memo);
  if (!done) { done = combineNow(list); Object.freeze(done.weights); Object.freeze(done); node.set(memo, done); }
  return done;
}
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

export function planAscent(cat, world, rng, reach = 1, perchHigh = false) {
  const options = ledgesAbove(cat, world);
  if (!options.length) return null;
  const highest = Math.min(...options.map(l => l.y));
  const candidates = (cat.traits?.likesHeights || perchHigh) && rng() < 0.75 ? options.filter(l => l.y === highest) : options;
  const ledge = candidates[Math.floor(rng() * candidates.length)];
  const hw = cat.halfWidth;
  const tx = between(rng, ledge.x0 + hw, ledge.x1 - hw);

  const methods = ['leap'];
  if (Math.abs(tx - cat.x) <= HOP_DX * reach && cat.y - ledge.y <= HOP_DY * reach) methods.push('hop');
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
export function planRoam(cat, world, rng, target = null, reach = 1) {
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
  const method = Math.abs(tx - edgeX) <= HOP_DX * reach && cur.y - to.y <= HOP_DY * reach ? 'hop' : 'leap';
  return { edgeX, tx, ty: to.y, surface: { type: 'floor', id: to.id, y: to.y }, method };
}

export function chooseAction(cat, world, rng, activity = 'normal', mods = IDENTITY) {
  const w = { ...(ACTIVITY[activity] || ACTIVITY.normal) };
  const mw = mods.weights, rest = mods.rest ?? 1, reach = mods.reach ?? 1, high = mods.perchHigh === true;
  const restFor = type => [REST[type][0] * rest, REST[type][1] * rest];
  if (cat.traits?.likesHeights) w.ascend *= 1.5;
  if (!ledgesAbove(cat, world).length) w.ascend = 0;
  if (cat.surface.type !== 'ledge') w.descend = 0;
  if (cat.surface.type !== 'floor' || world.floors.filter(f => !blocked(world, f.id)).length < 2) w.roam = 0;
  if (mw) for (const k of WEIGHT_KEYS) w[k] *= mw[k] ?? 1;
  const type = weightedPick(w, rng);
  const hw = cat.halfWidth;

  if (type === 'walk') {
    const span = spanOf(cat, world);
    if (span.x1 - span.x0 < 2 * hw + 10) return { type: 'sit', dur: between(rng, ...restFor('sit')) };
    if ((cat.traits?.inspectsEdges || mods.inspects === true) && cat.surface.type === 'ledge' && rng() < 0.5 * (mods.inspect ?? 1)) {
      const facing = cat.x < (span.x0 + span.x1) / 2 ? -1 : 1;
      return { type: 'inspectEdge', tx: facing < 0 ? span.x0 + hw : span.x1 - hw, facing };
    }
    const stroll = mods.stroll ?? Infinity;   // lazy cats only go a short way: the neutral bounds are the whole span, as before
    return { type, tx: between(rng, Math.max(span.x0 + hw, cat.x - stroll), Math.min(span.x1 - hw, cat.x + stroll)) };
  }
  if (type === 'ascend') {
    const plan = planAscent(cat, world, rng, reach, high);
    return plan ? { type, plan } : { type: 'sit', dur: between(rng, ...restFor('sit')) };
  }
  if (type === 'roam') {
    const plan = planRoam(cat, world, rng, null, reach);
    return plan ? { type, plan } : { type: 'sit', dur: between(rng, ...restFor('sit')) };
  }
  if (type === 'descend') {
    const tx = cat.x + (rng() * 2 - 1) * DESCEND_RANGE;
    const surface = surfaceUnder(world, tx, cat.y + 1);
    const landX = surface.type === 'floor' ? clampToFloor(floorById(world, surface.id), tx, hw) : tx;
    return { type, tx: landX, ty: surface.y, surface };
  }
  return { type, dur: between(rng, ...restFor(type)) };
}

const sameSurface = (a, b) => a.type === b.type && a.id === b.id;

// The brain rolls `0.3 * mods.cuddle` itself and calls this with the default `mult`; `mult` is for callers outside the brain.
export function wantsCuddle(a, b, rng, mult = 1) {
  if (!sameSurface(a.surface, b.surface)) return false;
  if (Math.abs(a.x - b.x) > CUDDLE_RANGE) return false;
  return rng() < 0.35 * mult;
}
