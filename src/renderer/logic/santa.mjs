// Santa's sleigh, the pure rules: when it flies (the Santa hat's days), who rides, the flight path and the rider's lift, and the day plan that
// starts it once or twice a day. No DOM, no clock of its own, no random of its own (every function takes its inputs).
//
// The flight, left cat -> right (the mirror image when she is on the right): the sleigh swoops in from off screen to hover over her floor spot,
// she hops in, it climbs in a gentle arc to a cruise height near the top of the screen and across, swoops low near the far edge, she hops down,
// and it climbs away. Everything is a function of time since the flight began.
import { seasonalItem } from './accessories.mjs';

export const SPEED_ENTRY = 320;   // DIP/s: the swoop in and the climb out (straight-line distance)
export const SPEED_RIDE = 200;    // DIP/s: across
export const MIN_LEG_S = 2.5;     // s: no leg is shorter than this
export const DWELL_S = 1.6;       // s: the hover at the pickup and at the drop
export const HOP_AT_S = 0.4;      // s into a hover when her hop starts
export const HOP_S = 0.5;         // s: a hop
export const HOP_ARC = 0.35;      // of her half-width: how far above the straight line her hop peaks
export const HOVER_HW = 1.7;      // half-widths: the sleigh's deck hovers this high over her floor spot
export const CRUISE_FRAC = 0.14;  // of the screen's height down from its top: the cruise
export const SLEIGH_K = 2.4;      // the sleigh sheet is drawn this many times the cat's cell size (extras/santa.mjs), so the seat holds her
// DIP outside the screen where the seat starts and ends, so that the whole drawing (the lead reindeer's far edge is 46 cells ahead of the seat: painted
// column 69 ends at 70, less the anchor column 24) is off screen at the largest size: size L's cell is 4 * SLEIGH_K = 9.6, up to 10.1 with Pixel's whole-device-pixel rounding
// (10.2 allowed), so 46 * 10.2 = 470, plus 30. The frame gate for the sleigh (main/displays.js SANTA_MARGIN) is at least this.
export const OFF_MARGIN = 500;
export const MIN_RIDE = 400;      // DIP: a shorter ride is not worth a flight
export const DROP_HW = 3;         // half-widths from the far edge: where she hops down
export const GALLOP_HZ = 6;       // the reindeer's two frames, changes a second
export const BOB = 3;             // DIP: the hover's bob

// One definition of the dates: the Santa hat's (Dec 20-26).
export const santaDay = date => seasonalItem(date)?.item === 'santa';

// A cat wearing the Santa hat first, else any; uniform among equals.
export function pickRider(cands, rng) {
  if (!cands.length) return null;
  const hatted = cands.filter(c => c.hatted), pool = hatted.length ? hatted : cands;
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

export function planFlight({ bounds, floor, catX, hw, t0 }) {
  if (!floor) return null;
  const dir = catX < (floor.x0 + floor.x1) / 2 ? 1 : -1;
  const hover = Math.round(HOVER_HW * hw);
  const cruiseY = Math.round(bounds.y + CRUISE_FRAC * bounds.height);
  const pickup = { x: catX, y: floor.y - hover };
  const dropX = dir > 0 ? floor.x1 - DROP_HW * hw : floor.x0 + DROP_HW * hw;
  if (Math.abs(dropX - catX) < MIN_RIDE) return null;
  const drop = { x: dropX, y: pickup.y };
  const start = { x: dir > 0 ? bounds.x - OFF_MARGIN : bounds.x + bounds.width + OFF_MARGIN, y: cruiseY };
  const end = { x: dir > 0 ? bounds.x + bounds.width + OFF_MARGIN : bounds.x - OFF_MARGIN, y: cruiseY };
  const leg = (dist, speed) => Math.max(MIN_LEG_S, dist / speed);
  const a = t0, b = a + leg(Math.hypot(pickup.x - start.x, pickup.y - start.y), SPEED_ENTRY);
  const c = b + DWELL_S, d = c + leg(Math.abs(dropX - catX), SPEED_RIDE), e = d + DWELL_S, f = e + leg(Math.hypot(end.x - drop.x, end.y - drop.y), SPEED_ENTRY);
  return {
    dir, t0, floor, hw, hover, cruiseY, arc: pickup.y - cruiseY, pickup, dropX, drop, start, end, catX,
    times: { in: [a, b], board: [b, c], ride: [c, d], drop: [d, e], out: [e, f] },
    hopIn: [b + HOP_AT_S, b + HOP_AT_S + HOP_S], hopOut: [d + HOP_AT_S, d + HOP_AT_S + HOP_S],
    until: f,
  };
}

// Progress 0..1 through a [from, to] span.
const ratio = (t, [a, b]) => (t - a) / (b - a);

export function sleighAt(plan, t) {
  const T = plan.times, { pickup, drop, start, end } = plan;
  if (t >= plan.until) return { x: end.x, y: end.y, phase: 'out', done: true };
  if (t <= plan.t0) return { x: start.x, y: start.y, phase: 'in', done: false };
  if (t < T.board[0]) { const u = ratio(t, T.in), e = 1 - (1 - u) * (1 - u); return { x: start.x + (pickup.x - start.x) * e, y: start.y + (pickup.y - start.y) * e, phase: 'in', done: false }; }
  if (t < T.board[1]) return { x: pickup.x, y: pickup.y + BOB * Math.sin(2 * Math.PI * ratio(t, T.board)), phase: 'board', done: false };
  if (t < T.ride[1]) {
    const u = ratio(t, T.ride), s = u * u * (3 - 2 * u);
    return { x: pickup.x + (drop.x - pickup.x) * s, y: pickup.y - plan.arc * Math.sin(Math.PI * u), phase: 'ride', done: false };
  }
  if (t < T.drop[1]) return { x: drop.x, y: drop.y + BOB * Math.sin(2 * Math.PI * ratio(t, T.drop)), phase: 'drop', done: false };
  const u = ratio(t, T.out), e = u * u;
  return { x: drop.x + (end.x - drop.x) * e, y: drop.y + (end.y - drop.y) * e, phase: 'out', done: false };
}

export function riderAt(plan, t) {
  const { floor, hw } = plan, bump = Math.round(HOP_ARC * hw);
  if (t < plan.hopIn[0]) return { phase: 'wait', x: plan.catX, lift: 0 };
  if (t >= plan.hopOut[1]) return { phase: 'down', x: plan.dropX, lift: 0 };
  const s = sleighAt(plan, t), full = floor.y - s.y, x = Math.min(floor.x1 - hw, Math.max(floor.x0 + hw, s.x));
  if (t < plan.hopIn[1]) { const u = ratio(t, plan.hopIn); return { phase: 'hopin', x, lift: full * u + bump * Math.sin(Math.PI * u) }; }
  if (t < plan.hopOut[0]) return { phase: 'riding', x, lift: full };
  const u = ratio(t, plan.hopOut);
  return { phase: 'hopout', x: plan.dropX, lift: full * (1 - u) + bump * Math.sin(Math.PI * u) };
}

export const gallopFrame = t => Math.floor(t * GALLOP_HZ) % 2;

/* ---------- the day plan ---------- */

export const DAY_FIRST = Object.freeze([600, 1200]);     // a draw of 600 + r * 1200 s of allowed time after the day starts
export const DAY_SECOND = Object.freeze([3600, 3600]);   // the second flight: 3600 + r * 3600 s after the first
export const DAY_RETRY = 60;
export const DAY_MAX_DT = 30;

// One or two flights a day, counted in allowed time only. step(dt, dayKey, ready) -> true when a flight is due; then call started() or retry().
export function createDayPlan(rng) {
  let day = null, flights = 0, done = 0, left = null;
  const draw = ([lo, span]) => lo + rng() * span;
  return {
    step(dt, dayKey, ready) {
      if (dayKey !== day) { day = dayKey; flights = rng() < 0.5 ? 1 : 2; done = 0; left = draw(DAY_FIRST); }
      if (left == null || !ready) return false;
      left -= Math.min(DAY_MAX_DT, Math.max(0, dt));
      return left <= 0;
    },
    started() { done++; left = done < flights ? draw(DAY_SECOND) : null; },
    retry() { left = DAY_RETRY; },
    left: () => left,
  };
}
