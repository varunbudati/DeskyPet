// The laser pointer, the pure parts (1.9.0): where the dot sits for the cats, how far from it a cat must stop, and whether she may
// get there. No clock reads, no brain internals: the part (parts/laser.mjs) feeds these the world, the cat and the time.
import { floorAt } from './surfaces.mjs';
import { poseList } from './metrics.mjs';
import { SIZE, catScale } from './settings.mjs';
import { HOP_DX, HOP_DY } from './behavior.mjs';

export const RANGE = 700;       // px a cat may be from the dot (sideways) and still notice it
export const BORED = 8;         // s the dot may stand still before the cats lose interest
export const SESSION = 120;     // s a session lasts at most
export const REACH = 150;       // px above their surface the cats can bat at (and a window top this far under the dot draws them up)
export const BAND = 12;         // px the dot may sit below a window top and still be "on" it (the title bar, 15-40 px under, is not)
export const STILL = 8;         // px the pointer must move to count as moving
export const CROUCH = 0.7;      // s of the noticing crouch (divided by her laser multiplier, 0.5..1.4)
export const CHECK = 0.3;       // s between one cat's checks
export const REGARD = 4;        // s: a cat who chased within this long ago does not crouch again
export const GAP = 16;          // px of clear space between her picture and the pointer
export const TAIL = 1.5;        // s the brain keeps its moving rate after the dot's last move (and after the session)
export const POUNCE_SECONDS = 0.35;
export const SKITTER_SECONDS = 0.2;   // a cat the pointer lands on dashes clear this fast
export const POUNCE_MAX = 160;  // px a pounce covers at most
export const RUN_FROM = 280;    // px: further than this from her spot she runs
export const LEAP_DX = 600;     // the laser's own cap on a leap up to a window top (the planner's has none)
export const LEAP_RISE = 450;
export const MAX_HOPS = 8;      // jumps one cat makes in a session (a window that keeps dropping her does not loop)

// What a click at the pointer could land on: the widest and tallest picture she can be showing, as the overlay would place it.
// Pixel and 3D sprites are 64 x 48 logical px with her feet at (32, 45); a photo is as wide as the picture is (the widest of her
// pictures is a 2.4:1 walk, so 1.25 x its height is a half width that no picture exceeds). Returns { half, top }: px each side of her
// feet, and px above them.
const POSES = ['stand', 'sit', 'loaf', 'walk', 'bat'];
export function bodyBox(look, def, size, factor = 1) {
  if (look === 'photo' && def?.photos) {
    const k = (SIZE[size] || SIZE.M).photo * factor;
    let h = 0;
    for (const pose of POSES) for (const name of poseList(def.photos, pose)) h = Math.max(h, (def.photos.poses[name]?.h || 0) * k);
    if (h > 0) return { half: h * 1.25, top: h };
  }
  const sc = catScale(size, factor);
  return { half: 32 * sc, top: 45 * sc };
}

// Where the dot is for the cats: a window top it sits on (at most REACH above it, or BAND below), else the floor of its screen.
// null when there is nothing to stand on (a screen covered by a full-screen app, no floor).
export function targetFor(world, x, y, hw, room = hw) {
  if (!world) return null;
  let best = null;
  for (const l of world.ledges) {
    if (world.blocked?.has(l.display) || x < l.x0 || x > l.x1 || l.x1 - l.x0 < 2 * hw || (x - l.x0 < room && l.x1 - x < room)) continue;   // room: on one side of the pointer she can stand clear of it
    const d = l.y - y;   // how far under the dot the top lies
    if (d < -BAND || d > REACH + BAND) continue;
    if (!best || d < best.d) best = { l, d };
  }
  if (best) { const l = best.l; return { surface: { type: 'ledge', id: l.id, y: l.y }, y: l.y, display: l.display, x0: l.x0, x1: l.x1 }; }
  const f = floorAt(world, x, y);
  if (!f || world.blocked?.has(f.id)) return null;
  return { surface: { type: 'floor', id: f.id, y: f.y }, y: f.y, display: f.id, x0: f.x0, x1: f.x1 };
}

// Is the dot at body height (or lower) for a cat standing at `surfaceY`? Then nobody may stand at it: a click there would land on her.
export const atBody = (dotY, surfaceY, box) => dotY > surfaceY - box.top - 24;

// Can she bat at it from her surface?
export const reachable = (dotY, surfaceY) => dotY >= surfaceY - REACH && dotY <= surfaceY + 60;

// Where she stands to watch or bat: on her own side of the dot, `half + GAP` clear of it when the dot is at body height, directly
// under it when it is high above her; a place in the span, and not on another chasing cat (`taken`: x positions). Returns null
// when there is no such place (a ledge too short for the gap): she gazes from where she is.
export function standX({ dotX, dotY, x, span, hw, surfaceY, box, gap, taken = [] }) {
  const stop = atBody(dotY, surfaceY, box) ? box.half + GAP : 0;
  const side = dotX >= x ? 1 : -1;
  const lo = span.x0 + hw, hi = span.x1 - hw;
  if (lo > hi) return null;
  // Her own side first, a taken place sending her one body further out; when her side has no room (the pointer near a screen or ledge
  // end) the other side: the walk crosses the pointer once, which is better than parking under it. Neither fits: null.
  for (const s of [side, -side]) {
    for (let k = 0; k < 4; k++) {
      const px = Math.min(hi, Math.max(lo, dotX - s * (stop + k * gap)));
      if (Math.abs(px - dotX) < stop - 1) break;
      if (taken.some(o => Math.abs(o - px) < gap * 0.9)) continue;
      return px;
    }
  }
  return null;
}

// How she gets onto a surface other than her own: 'hop', 'climb' or 'leap' up to a window top, or 'down' (a hop to whatever lies below
// her, one step at a time). null: she cannot (too far, too high): she watches from where she is. `climb`: climbOption's result or null.
export function crossPlan({ cat, tgY, landX, climb }) {
  if (tgY >= cat.y - 30) return { method: 'down' };
  const dx = Math.abs(landX - cat.x), rise = cat.y - tgY;
  if (dx <= HOP_DX && rise <= HOP_DY) return { method: 'hop' };
  if (climb) return { method: 'climb' };
  if (dx <= LEAP_DX && rise <= LEAP_RISE) return { method: 'leap' };
  return null;
}

// Where a hop down from a window top lands: towards `x`, at most HOP_DX sideways, on whatever is under that spot.
export const downX = (cat, x) => cat.x + Math.min(HOP_DX, Math.max(-HOP_DX, x - cat.x));
