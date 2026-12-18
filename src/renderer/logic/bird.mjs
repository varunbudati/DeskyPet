// The bird visitor's pure rules: no DOM, no clock of its own (times are passed in), no brain internals.
// A bird flies in from a screen edge, lands on a window top or the bottom of a screen where a cat is out, hops and pecks
// for a while, then flies off. Nobody ever catches it: it leaves when a cat gets close. The part (parts/bird.mjs) owns the
// bird and the cats' reactions; the overlay extra (extras/bird.mjs) only draws what the frame says.

// Seconds between visits, by activity (a fresh random wait in this range after each visit).
export const BIRD_DELAY = { calm: [2400, 4200], normal: [1200, 2400], playful: [600, 1200] };
export const STAY = [14, 24];        // s on its perch
export const FLEE_RANGE = 4;         // cat half-widths = two body widths: a cat closer than this and the bird goes
export const NOTICE_RANGE = 900;     // px: cats farther than this on the same screen don't notice it
export const MOVED = 3;              // px a window may move under the bird before it flies off
export const CURSOR_RANGE = 150;     // px: the pointer this close sends it off (it is not for the work in hand)

export const visitDelay = (activity, rng) => {
  const [a, b] = BIRD_DELAY[activity] || BIRD_DELAY.normal;
  return a + rng() * (b - a);
};

// Visits happen only while a cat is out and awake to see one: not paused, not calm (quiet or focus), no laser, the
// setting on, a screen that is not behind a fullscreen app. `outCats` is how many cats are out (the caller decides which count).
export const visitAllowed = ({ settings, calm, laser = false, world, outCats }) =>
  !!world && settings.birds !== false && !settings.paused && !calm && !laser && outCats > 0 &&
  world.floors.some(f => !world.blocked.has(f.id));

const between = (rng, [a, b]) => a + rng() * (b - a);

// Where on the world a bird can sit: the open bottom of a screen or a window top. `displays` (a Set of display ids)
// limits it to screens with a cat out; the topmost window (the one the owner is probably working in) is left out
// when anything else is available.
export function perches(world, displays = null, withTop = false) {
  const out = [];
  for (const f of world.floors) if (!world.blocked.has(f.id) && f.x1 - f.x0 > 120 && (!displays || displays.has(f.id))) out.push({ type: 'floor', id: f.id, x0: f.x0 + 30, x1: f.x1 - 30, display: f.id });
  const top = world.wins.keys().next().value;
  const ledges = [];
  for (const l of world.ledges) if (!world.blocked.has(l.display) && l.x1 - l.x0 > 100 && (!displays || displays.has(l.display))) ledges.push({ type: 'ledge', id: l.id, x0: l.x0 + 20, x1: l.x1 - 20, display: l.display });
  const rest = ledges.filter(l => l.id !== top);
  out.push(...(withTop || !(out.length + rest.length) ? ledges : rest));
  return out;
}

// Choose a perch. `near` ({ x, surface, gap }) prefers the surface a cat is on, at least `gap` px from her (her flee range, with
// room to spare) and at most about 380, so the visit is where she can see it; else any perch, uniformly, but never within
// `avoid` ([{ surface, x, range }]: a cat and how close the bird may sit to her) or within CURSOR_RANGE (and a margin) of `cursor`
// ({ x, y }: a bird that lands by the pointer would be sent off at once). Null when every try clashes: the visit is tried again later.
export function pickPerch(world, rng, { near = null, displays = null, avoid = [], cursor = null } = {}) {
  const all = perches(world, displays);
  if (!all.length) return null;
  const withTop = near ? perches(world, displays, true) : all;   // a bird may land by a cat on the topmost window; it just does not pick that window by itself
  const perchY = p => (p.type === 'floor' ? world.floors.find(f => f.id === p.id) : world.ledges.find(l => l.id === p.id))?.y;
  const clash = (p, x) => avoid.some(a => a.surface.type === p.type && a.surface.id === p.id && Math.abs(a.x - x) < a.range) ||
    (!!cursor && Math.hypot(cursor.x - x, cursor.y - (perchY(p) ?? cursor.y)) < CURSOR_RANGE + 30);
  if (near) {
    const spot = withTop.find(p => p.type === near.surface.type && p.id === near.surface.id &&
      (p.type === 'floor' || near.x >= p.x0 - 20 && near.x <= p.x1 + 20));
    if (spot) {
      const min = Math.max(160, near.gap || 0), room = n => Math.max(spot.x0, Math.min(spot.x1, n));
      const sides = [near.x - spot.x0 > spot.x1 - near.x ? -1 : 1];   // toward the roomier side first
      sides.push(-sides[0]);
      for (const side of sides) {
        const avail = side > 0 ? spot.x1 - near.x : near.x - spot.x0;
        if (avail < min) continue;
        const base = Math.min(Math.max(min, avail * 0.8), Math.max(380, min + 60));
        for (let d = Math.min(avail, base); d <= avail; d += 40) {   // a little farther until no other cat is in the way
          const x = room(near.x + side * d);
          if (!clash(spot, x)) return { ...spot, x };
        }
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const p = all[Math.floor(rng() * all.length) % all.length], x = p.x0 + rng() * Math.max(0, p.x1 - p.x0);
    if (!clash(p, x)) return { ...p, x };
  }
  return null;
}

// A perch is stored as an offset (from the window's left edge, on a window), so the bird rides the window's tiny jitters.
export function createBird(world, perch, rng, t, displays) {
  const w = perch.type === 'ledge' ? world.wins.get(perch.id) : null;
  const off = perch.type === 'ledge' ? perch.x - (w ? w.left : 0) : perch.x;
  const disp = displays.find(d => d.id === perch.display);
  const b = disp ? disp.bounds : { x: perch.x0 - 200, y: 0, width: perch.x1 - perch.x0 + 400, height: 1000 };
  const fromLeft = rng() < 0.5;
  const sx = fromLeft ? b.x - 40 : b.x + b.width + 40;
  const bird = {
    phase: 'in', perch: { type: perch.type, id: perch.id, display: perch.display }, off,
    x: sx, y: 0, x0: sx, y0: 0, t0: t, dur: 2.4, facing: fromLeft ? 1 : -1, anim: 'fly',
    act: 'stand', actAt: t, actUntil: t, stayUntil: 0, hop: null, display: perch.display, bounds: b, since: t,
    anchor: w ? { left: w.left, top: w.top } : null, gy: 0,
  };
  const at = birdSpot(bird, world);
  if (!at) return null;
  bird.gy = at.y;
  bird.y0 = Math.max(b.y + 30, at.y - 170 - rng() * 120);
  bird.y = bird.y0;
  bird.dur = Math.min(5, Math.max(1.6, Math.hypot(at.x - sx, at.y - bird.y0) / 320));
  return bird;
}

// The bird's perch right now in global coordinates, or null when it is gone (window closed, covered at that spot, or screen blocked).
export function birdSpot(bird, world) {
  const p = bird.perch;
  if (p.type === 'floor') {
    const f = world.floors.find(f => f.id === p.id);
    if (!f || world.blocked.has(f.id)) return null;
    return { x: Math.min(f.x1 - 12, Math.max(f.x0 + 12, bird.off)), y: f.y, display: f.id };
  }
  const w = world.wins.get(p.id);
  if (!w) return null;
  const x = w.left + bird.off;
  const piece = world.ledges.find(l => l.id === p.id && x >= l.x0 + 6 && x <= l.x1 - 6 && !world.blocked.has(l.display));
  return piece ? { x, y: piece.y, display: piece.display, x0: piece.x0, x1: piece.x1 } : null;
}

// Did the bird's window move more than MOVED px since it set off for it?
export function perchMoved(bird, world) {
  if (!bird.anchor) return false;
  const w = world.wins.get(bird.perch.id);
  return !!w && (Math.abs(w.left - bird.anchor.left) > MOVED || Math.abs(w.top - bird.anchor.top) > MOVED);
}

export function leave(bird, t, rng, why = 'time') {
  if (bird.phase === 'out') return;
  const b = bird.bounds, left = bird.x - b.x < b.x + b.width - bird.x;   // the nearer edge
  bird.phase = 'out'; bird.why = why; bird.t0 = t; bird.x0 = bird.x; bird.y0 = bird.y;
  bird.tx = left ? b.x - 60 : b.x + b.width + 60;
  bird.ty = Math.max(b.y - 20, bird.y - 140 - rng() * 120);
  bird.dur = Math.max(1.2, Math.abs(bird.tx - bird.x) / 380);
  bird.facing = left ? -1 : 1; bird.anim = 'fly'; bird.since = t;
}

// Advance one tick. Returns false once the bird has flown off the edge.
export function stepBird(bird, world, t, rng) {
  if (bird.phase === 'in') {
    const at = birdSpot(bird, world);
    if (!at) { leave(bird, t, rng, 'gone'); return stepBird(bird, world, t, rng); }
    const u = Math.min(1, (t - bird.t0) / bird.dur);
    bird.x = bird.x0 + (at.x - bird.x0) * (1 - (1 - u) * (1 - u));
    bird.y = bird.y0 + (at.y - bird.y0) * u * u + Math.sin(t * 11) * 2 * (1 - u);
    bird.gy = at.y;
    if (u >= 1) {
      bird.phase = 'perch'; bird.anim = 'stand'; bird.x = at.x; bird.y = at.y; bird.since = t;
      bird.stayUntil = t + between(rng, STAY); bird.actUntil = t + 0.6;
    }
    return true;
  }
  if (bird.phase === 'out') {
    const u = Math.min(1, (t - bird.t0) / bird.dur);
    bird.x = bird.x0 + (bird.tx - bird.x0) * u;
    bird.y = bird.y0 + (bird.ty - bird.y0) * (u * u) - Math.sin(Math.PI * u) * 24 + Math.sin(t * 13) * 2;
    return u < 1;
  }
  // perch
  const at = birdSpot(bird, world);
  if (!at) { leave(bird, t, rng, 'gone'); return true; }
  bird.gy = at.y;
  if (t >= bird.stayUntil) { leave(bird, t, rng, 'time'); return true; }
  if (bird.act === 'hop' && bird.hop) {
    const u = Math.min(1, (t - bird.hop.t0) / 0.28);
    bird.off = bird.hop.from + (bird.hop.to - bird.hop.from) * u;
    const now = birdSpot(bird, world) || at;
    bird.x = now.x; bird.y = now.y - Math.sin(Math.PI * u) * 9;
    if (u >= 1) bird.hop = null;
  } else { bird.x = at.x; bird.y = at.y; }
  if (t >= bird.actUntil) {
    const r = rng();
    if (r < 0.5) { bird.act = 'peck'; bird.actUntil = t + 0.7 + rng() * 1.1; }
    else if (r < 0.78) {
      const wl = world.wins.get(bird.perch.id)?.left ?? 0;
      const lo = at.x0 !== undefined ? at.x0 - wl + 12 : null;
      const hi = at.x1 !== undefined ? at.x1 - wl - 12 : null;
      let to = bird.off + (rng() < 0.5 ? -1 : 1) * (14 + rng() * 26);
      if (lo !== null && hi !== null) to = Math.min(Math.max(to, lo), Math.max(lo, hi));
      else if (bird.perch.type === 'floor') { const f = world.floors.find(f => f.id === bird.perch.id); if (f) to = Math.min(Math.max(to, f.x0 + 12), f.x1 - 12); }
      bird.facing = to >= bird.off ? 1 : -1;
      bird.act = 'hop'; bird.hop = { t0: t, from: bird.off, to }; bird.actUntil = t + 0.28 + 0.15;
    } else { bird.act = 'stand'; bird.actUntil = t + 0.5 + rng() * 0.9; if (rng() < 0.4) bird.facing = -bird.facing; }
    bird.actAt = t;
  }
  bird.anim = bird.act === 'hop' && bird.hop ? 'hop' : bird.act === 'peck' ? 'peck' : 'stand';
  return true;
}

// Which of the four drawn frames the bird shows at brain time t: flying flaps at 10 fps (flap A, B), pecking nods at 4, the rest hold still.
export const POSES = Object.freeze(['stand', 'peck', 'flapA', 'flapB']);
export function birdPose(bird, t) {
  if (bird.phase === 'in' || bird.phase === 'out') return Math.floor(t * 10) % 2 ? 'flapA' : 'flapB';
  if (bird.act === 'peck') return Math.floor(t * 4) % 2 ? 'peck' : 'stand';
  return 'stand';
}
