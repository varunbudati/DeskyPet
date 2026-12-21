// The shared rules of the rare surprises (2.0.0): when one may happen, when the next one is due, and who holds the one slot.
// Pure: no DOM, no clock of its own (times and gaps are passed in), no brain internals. The part (parts/surprises.mjs) owns the events.
//
// What counts as time: seconds of brain time in which the surprise is ALLOWED (the Surprises switch on, not paused, hidden or away, not
// quiet or focus, not Reduce motion, a cat out) AND its own condition holds (the plough: deep snow lies; the star: it is night). Nothing
// else counts, and nothing here runs between events: the scheduler is two numbers per kind that the part counts down on its own tick.
// Only one surprise at a time, and a gap of SURPRISE_GAP seconds after any of them before the next one starts.

export const SURPRISE_KINDS = Object.freeze(['plough', 'star']);   // later surprises are added to this list (Santa and the cat facts keep their own clocks)
// [low, high] seconds of counted time: `first` is the wait before the first one once the kind is ready, `after` the wait after one has run.
export const WAIT = Object.freeze({
  plough: Object.freeze({ first: Object.freeze([90, 240]), after: Object.freeze([1200, 2400]) }),
  star: Object.freeze({ first: Object.freeze([900, 2700]), after: Object.freeze([2400, 4800]) }),
});
export const SURPRISE_GAP = 300;   // s after any surprise before another may start
export const MAX_DT = 30;          // s one step may count (a sleep, a lock or a stall is not waiting)
const RETRY = 60;                  // s before another try when an event could not start

// The one gate, used both to start an event and to keep it going. `outCats` counts cats that are out (engaged or not: a follower or a
// looker never ends her own event); `awayPc` is the presence notion of an idle PC.
export const surprisesAllowed = ({ settings, calm, reduced, awayPc, world, outCats }) =>
  !!world && settings.surprises !== false && !settings.paused && !calm && !reduced && !awayPc && outCats > 0 &&
  world.floors.some(f => !world.blocked.has(f.id));

const draw = (rng, [a, b]) => a + rng() * (b - a);

// createScheduler(rng, kinds): step(dt, ready, busy) -> the kind that is due now, or null. `ready` is a Set of kinds whose own
// condition holds; `busy` is true while an event runs (nothing counts then). The caller calls done(kind) when the event it started has
// ended (a fresh wait of `after`, and the gap) or done(kind, true) when it could not start (a 60 s retry, no gap).
export function createScheduler(rng, kinds = SURPRISE_KINDS) {
  const left = new Map();
  let gap = 0;
  return {
    step(dt, ready, busy) {
      if (busy) return null;
      const d = Math.min(MAX_DT, Math.max(0, +dt || 0));
      gap -= d;
      let due = null, best = Infinity;
      for (const k of kinds) {
        if (!ready.has(k)) continue;
        if (!left.has(k)) left.set(k, draw(rng, WAIT[k].first));
        const v = left.get(k) - d;
        left.set(k, v);
        if (v <= 0 && v < best) { best = v; due = k; }
      }
      return gap <= 0 ? due : null;
    },
    done(kind, retry = false) {
      if (retry) { left.set(kind, RETRY); return; }
      left.set(kind, draw(rng, WAIT[kind].after));
      gap = SURPRISE_GAP;
    },
    keep(kind, v) { if (v != null) left.set(kind, v); },   // put a wait back as it was (an on-demand event cut early)
    left: kind => (left.has(kind) ? left.get(kind) : null),
  };
}

// The one-at-a-time slot, shared with Santa and the cat facts through api.offer('surprise'). Time is passed in (brain time, seconds).
export function createSlot() {
  let held = null, lastRelease = null;
  const free = t => held === null && (lastRelease === null || t - lastRelease >= SURPRISE_GAP);
  return {
    // `force` skips the 300 s gap, never the holder: the simulator's and the tests' seam, and the offer a part publishes passes it only
    // while Play > Surprise me is starting that part (parts/surprises.mjs `demanding`); day plans and scheduled claims always wait.
    claim(kind, t, force = false) { if (held !== null || !(force || free(t))) return false; held = kind; return true; },
    release(kind, t) { if (held !== null && held === kind) { held = null; lastRelease = t; } },
    holder: () => held,
    free,
  };
}
