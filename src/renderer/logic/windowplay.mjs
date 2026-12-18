// Window play, the pure parts (1.9.0): where a cat lies in wait, when a dragged window startles the cat riding it,
// and where a toy on a window top is batted off. No clock reads, no brain internals: the part (parts/windowplay.mjs) feeds
// these the world, the cat and the time.
import { floorById } from './surfaces.mjs';

export const AMBUSH_REACH = 700;   // how far she will walk to a hiding edge
export const AMBUSH_OPEN = 120;    // open floor wanted on the outer side of the edge
export const AMBUSH_TUCK = 0.35;   // how far (in half-widths) her centre sits inside the window edge
export const EDGE_MOVED = 3;       // px the edge may drift before the ambush is over
export const SETTLE = 1.2;         // s she lies still before she will pounce
export const POUNCE_NEAR = 15;     // the cursor must be at least this far out from her (px, on the open side)
export const POUNCE_FAR = 300;     // ... and no further than this
export const POUNCE_SECONDS = 0.45;
export const POUNCE_GAP = 3;       // s between two pounces of any two cats (one cursor sweep, one leap)
export const LIE = [20, 35];       // s she waits
export const AFTER = [60, 120];    // s before the same cat lies in wait again
export const CHANCE = Object.freeze({ calm: 0.02, normal: 0.045, playful: 0.07 });   // per decision, by the activity setting

export const STARTLE_SPEED = 450;  // px/s a dragged window must reach...
export const STARTLE_SAMPLES = 2;  // ...in this many samples in a row
export const STILL_SPEED = 40;     // px/s
export const STILL_FOR = 0.5;      // s of rest before the next drag can startle again
export const STARTLE_SECONDS = 0.9;
export const HOP_SECONDS = 0.5;

export const knockKey = (id, side) => `${id}:${side}`;

// The hidden side of a clipped cat is the window's side: a window's LEFT edge has the window to its right.
export const hiddenSide = side => (side === 'left' ? 'right' : 'left');

// Side edges of windows that reach the floor she is on, with open floor beside them: { id, side, edgeX, tx, facing, key }.
// `cat`: { x, surface, halfWidth }. `blockedDisplay(id)` says whether a fullscreen app covers a screen.
export function ambushSpots(cat, world, blockedDisplay = () => false) {
  if (!world || cat.surface?.type !== 'floor') return [];
  const f = floorById(world, cat.surface.id);
  if (!f || blockedDisplay(f.id)) return [];
  const hw = cat.halfWidth, out = [];
  for (const s of world.sides) {
    if (s.y1 < f.y - 4 || s.x < f.x0 || s.x > f.x1) continue;     // it must reach this floor
    const dir = s.side === 'left' ? -1 : 1;                        // which way the open floor lies
    const room = dir < 0 ? s.x - f.x0 : f.x1 - s.x;
    if (room < AMBUSH_OPEN || Math.abs(s.x - cat.x) > AMBUSH_REACH) continue;
    out.push({ id: s.id, side: s.side, edgeX: s.x, tx: s.x - dir * hw * AMBUSH_TUCK, facing: dir, key: knockKey(s.id, s.side) });
  }
  return out;
}

// Is the spot she lies at still good? The window is there, its edge has not moved, nothing higher covers it, the edge still
// reaches the floor she is on, and that screen is not covered by a fullscreen app.
export function spotValid(spot, floorId, world, blockedDisplay = () => false) {
  if (!spot || !world) return false;
  const w = world.wins.get(spot.id);
  if (!w) return false;
  const edge = spot.side === 'left' ? w.left : w.right;
  if (Math.abs(edge - spot.edgeX) > EDGE_MOVED) return false;
  const f = floorById(world, floorId);
  if (!f || blockedDisplay(f.id)) return false;
  const s = world.sides.find(o => o.id === spot.id && o.side === spot.side);
  return !!s && Math.abs(s.x - spot.edgeX) <= EDGE_MOVED && s.y1 >= f.y - 4;
}

// May she pounce on the cursor at (x, y)? She faces the open floor; the cursor is out there, close, and not far above her.
export function pounceReady({ x: cx, y: cy }, cat, height, lyingFor) {
  const dx = (cx - cat.x) * cat.facing;
  return lyingFor > SETTLE && dx > POUNCE_NEAR && dx < POUNCE_FAR && cy > cat.y - height - 220 && cy < cat.y + 10;
}

// Is the pointer close enough to a lying cat that a pounce may come within moments? Then the brain tick (which draws the leap) must not be
// resting: it runs at the moving rate for a while. Wider than the pounce zone (POUNCE_FAR) so the first frame is never late.
export const WATCH = 600;
export const cursorNear = ({ x, y }, cat, height) => Math.abs(x - cat.x) < WATCH && y > cat.y - height - 300 && y < cat.y + 60;

// Where the leap lands: out from the edge, in proportion to how far the cursor is.
export function pounceReach(cursorX, catX) { return Math.min(190, Math.max(80, Math.abs(cursorX - catX) * 0.7)); }

// Tracks the windows' movement between samples and says which window has just been dragged fast. Once per drag: it must come
// to rest (STILL_SPEED for STILL_FOR) before it can startle again; two fast samples in a row are needed (one jump is a snap or
// an app moving itself); a window whose size changes is being resized or animated, not dragged.
export function createRideTracker() {
  const seen = new Map();
  return {
    sample(windows, t) {
      const out = [];
      for (const w of windows) {
        const width = w.right - w.left, height = w.bottom - w.top;
        const m = seen.get(w.id);
        if (!m) { seen.set(w.id, { left: w.left, top: w.top, width, height, t, fast: 0, still: 0, reacted: false }); continue; }
        const dt = t - m.t;
        if (dt < 0.04) continue;
        const speed = Math.hypot(w.left - m.left, w.top - m.top) / dt;
        const resized = Math.abs(width - m.width) > 2 || Math.abs(height - m.height) > 2;
        m.left = w.left; m.top = w.top; m.width = width; m.height = height; m.t = t;
        if (resized) { m.fast = 0; m.still = 0; continue; }
        if (speed >= STARTLE_SPEED) {
          m.still = 0; m.fast++;
          if (m.fast >= STARTLE_SAMPLES && !m.reacted) { m.reacted = true; out.push(w.id); }
        } else {
          m.fast = 0;
          if (speed < STILL_SPEED) { m.still += dt; if (m.still >= STILL_FOR) m.reacted = false; } else m.still = 0;
        }
      }
      if (seen.size > windows.length) {
        const ids = new Set(windows.map(w => w.id));
        for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id);
      }
      return out;
    },
  };
}

// A cat riding a window hops and shakes when it is dragged: the lift (0..1 of a hop) and the tilt (degrees) at `el` seconds in.
export const hopOf = el => (el < HOP_SECONDS ? Math.sin(Math.PI * el / HOP_SECONDS) : 0);
export const shakeOf = el => { const u = Math.min(1, Math.max(0, el / STARTLE_SECONDS)); return 7 * Math.sin(2 * Math.PI * 3 * u) * (1 - u); };

// A toy on a window top, batted off: the cat stands on the inner side and the toy flies off the nearer end of the top.
// `piece`: { x0, x1 } of the ledge, `toyX`. Returns { dir, stand, speed, edge }.
export function knockPlan(piece, toyX, halfWidth) {
  const dir = toyX - piece.x0 < piece.x1 - toyX ? -1 : 1;
  const edge = dir < 0 ? toyX - piece.x0 : piece.x1 - toyX;
  return { dir, stand: toyX - dir * halfWidth * 1.1, edge, speed: dir * Math.min(700, 260 + edge * 2.2) };
}

// Where a toy tossed to a cat on a window top comes to rest: a few body lengths towards the nearer end (null: the top is too small).
export function toyLanding(piece, catX, halfWidth) {
  if (piece.x1 - piece.x0 < halfWidth * 5) return null;
  const dir = catX - piece.x0 < piece.x1 - catX ? -1 : 1;
  return Math.min(Math.max(catX + dir * halfWidth * 3, piece.x0 + 16), piece.x1 - 16);
}
