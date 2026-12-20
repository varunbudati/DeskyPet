// Focus sessions, as a part: "Focus for..." 25 / 50 / N minutes. The cats settle at the left edge of their screen and sleep side by side, a ring
// above them empties, at the end they wake with a stretch, the cat nearest the cursor walks to the middle of her screen and sits looking at it,
// a SILENT notification says "Break time" (main shows it, from the 'focusEnd' event), then 5 minutes of Playful, then everything is as before.
//
// The timer (logic/focus.mjs) runs on the WALL clock, frozen only by the app's Pause: a locked PC, a hidden desk and a presentation do not stop it.
// Because the brain is not ticked while the cats are away, the app also calls `brain.pollFocus()` on its idle path; the end then still fires the
// event (cue: false when nobody is out), the calm ends and the break runs.
//
// The cats' side is the brain's calm engine (quietUntil, endQuiet, settle; `api.quiet`): starting ends every transient engagement and leaves bed and
// idlesleep sleepers asleep; a focus calm sends a floor cat to the left edge (brain decide), a cat on a window sleeps where she is. A session is not an
// engagement kind of its own (`kind: 'focus'` only names this part for brain.part('focus')). Nothing persists: a restart ends a session.
//
// Hooks: tick/poll (the timer), decide (the cue walk), cursor (remembers the pointer), settings (Pause), frame (the ring), activities (tray).
// frame.focus = { frac, minutes, paused, rings: [{ x, y, display }] } | absent. One ring per screen that has sleeping cats, over the middle one (global x, y).
import { createFocus, clampMinutes, FOCUS_PRESETS, BREAK_MINUTES } from '../focus.mjs';
import { metrics } from '../metrics.mjs';

export const CUE_SECONDS = 25;        // how long the cue cat sits looking at the cursor
export const CUE_STRETCH = 2.2;       // her stretch (the others' is the brain's 1.5)
const CUE_WINDOW = 30;                // s after the end in which she may still walk out (a held or busy cat misses it)

export function create(api) {
  const timer = createFocus({ wall: api.wall });
  let listener = null;
  let cursor = null;                  // the last pointer sample
  let cue = null;                     // { id, until, walking } while the cue cat is stretching or on her way

  const emit = ev => { try { listener?.(ev); } catch { /* the app's listener must not break the brain */ } };
  const present = c => !c.gone && !c.exit && !c.enter;
  const blocked = c => !!api.world()?.blocked.has(api.displayOf(c));

  // The cat who sits for the cue: asleep, out, free of an engagement, not steered, her screen not covered; the nearest to the cursor.
  function cueCat() {
    let best = null, bestD = Infinity;
    for (const c of api.cats.values()) {
      if (c.state !== 'sleep' || !present(c) || c.eng || c.id === api.steeredId() || blocked(c)) continue;
      const d = cursor ? Math.hypot(c.x - cursor.x, c.y - cursor.y) : 0;
      if (d < bestD) { best = c; bestD = d; }
    }
    return best;
  }

  function endOfFocus() {
    const c = cueCat();
    api.quiet.end();                  // everyone else wakes with a stretch
    if (c) {
      api.set(c, 'stretch', CUE_STRETCH, { cue: true });
      cue = { id: c.id, until: api.now() + CUE_STRETCH + CUE_WINDOW, walking: false };
    } else cue = null;
    api.quiet.playful(true);          // the break
    emit({ type: 'focusEnd', cue: !!c, breakMinutes: BREAK_MINUTES });
  }

  function poll() {
    for (const ev of timer.tick()) {
      if (ev === 'focusEnd') endOfFocus();
      else { api.quiet.playful(false); emit({ type: 'breakEnd' }); }
    }
  }

  // Start (or restart) a session of `minutes` (bad values: 40). Returns the minutes used.
  function start(minutes) {
    const was = timer.phase;
    const m = clampMinutes(minutes);
    if (was === 'break') api.quiet.playful(false);
    timer.stop();
    cue = null;
    if (was !== 'focus') api.quiet.begin();   // ends every transient engagement; bed and idlesleep sleepers stay. A restart of a running session keeps the sleepers asleep
    timer.start(m);
    timer.setPaused(!!api.settings().paused);
    return m;
  }

  // End now (the user, or quiet time taking over): a focus ends as a plain stretch, a break just stops. True if it was a focus session.
  function stop() {
    const was = timer.stop();
    cue = null;
    if (was === 'focus') api.quiet.end();
    else if (was === 'break') api.quiet.playful(false);
    return was === 'focus';
  }

  function info() {
    const state = timer.phase;
    return { state, paused: timer.paused, remaining: timer.remaining, total: timer.total, minutesLeft: timer.minutesLeft,
      presets: FOCUS_PRESETS, custom: api.settings().focusMinutes, activity: state === 'break' ? 'playful' : null };
  }

  return {
    kind: 'focus',                    // names the part for brain.part('focus'); never an engagement kind
    decideFirst: true,                // the cue cat is spoken for before any other part (a cuddle roll) can take her; decide() is false for everyone else
    start, stop, poll, info,
    listen(fn) { listener = typeof fn === 'function' ? fn : null; },
    setSecondsPerMinute: n => timer.setSecondsPerMinute(n),   // the preview sim compresses a minute
    get phase() { return timer.phase; },

    tick() { poll(); },
    cursor(x, y) { cursor = { x, y }; return false; },
    settings(s) { timer.setPaused(!!s.paused); },
    // No breakAll hook: away, pause and world changes leave the session alone (it is durable: Pause freezes the timer, hiding does not);
    // quiet time cuts a break short through brain.toggleQuiet, which stops this part first.

    // The cue cat's walk: after her stretch she goes to the middle of her screen, then sits looking at the pointer. Once.
    decide(c) {
      if (!cue || cue.id !== c.id) return false;
      const world = api.world(), f = world && world.floors.find(g => g.id === api.displayOf(c));
      if (api.now() > cue.until || !f) { cue = null; return false; }
      const hw = api.halfWidth(c), mid = Math.min(Math.max((f.x0 + f.x1) / 2, f.x0 + hw), f.x1 - hw);
      if (c.surface.type !== 'floor') { api.jumpTo(c, mid, f.y, { type: 'floor', id: f.id }, 'hop'); return true; }
      if (!cue.walking) { cue.walking = true; api.walkTo(c, mid); return true; }
      if (cursor) c.facing = cursor.x >= c.x ? 1 : -1;
      cue = null;
      api.set(c, 'sit', CUE_SECONDS, { cue: true });
      return true;
    },

    // The ring: while a session runs and someone is asleep. One per screen, over the sleepers of that screen (also on a window top).
    frame() {
      if (timer.phase !== 'focus') return null;
      const groups = new Map();   // display -> its sleepers, each { x, top }
      for (const c of api.cats.values()) {
        if (c.state !== 'sleep' || !present(c) || blocked(c)) continue;
        const d = api.displayOf(c);
        if (d == null) continue;
        const top = c.y - metrics(api.settings().look, c.def, 'sleep', api.settings().size, c.pick, api.sizeOf(c)).height;
        if (!groups.has(d)) groups.set(d, []);
        groups.get(d).push({ x: c.x, top });
      }
      if (!groups.size) return null;
      // One ring per screen, over the middle sleeper (the lower median by x) at that cat's own height: never floating between two far-apart cats.
      const rings = [...groups].map(([display, list]) => {
        list.sort((a, b) => a.x - b.x);
        const mid = list[Math.ceil(list.length / 2) - 1];
        return { x: mid.x, y: mid.top - 20, display };
      });
      return { focus: { frac: Math.min(1, timer.remaining / (timer.total || 1)), minutes: timer.minutesLeft, paused: timer.paused, rings } };
    },

    activities() {
      const i = info();
      return { focus: { state: i.state, minutesLeft: i.minutesLeft, presets: FOCUS_PRESETS, custom: i.custom } };
    },
  };
}
