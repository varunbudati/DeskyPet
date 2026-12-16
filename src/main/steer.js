// Steering a cat from the keyboard: the main process owns the keys. The start
// hotkey is the only shortcut held while not steering. While steering, the
// steering keys are registered as global shortcuts (so they don't reach the
// app behind) and the tracker's key state is polled; all of it is released on
// stop, on the brain ending steering (60 s idle, cat hidden) and on pause.
'use strict';
const { performance } = require('node:perf_hooks');

const HOTKEY = 'CommandOrControl+Alt+K';
const POLL_MS = 33;
const WATCH_MS = 100;        // a shortcut's key must read as down within this long, or that press counts as unseen
const UNSEEN_LIMIT = 2;      // this many unseen presses: key state is taken as hidden, use the repeat rule
const FIRST_HOLD_MS = 700;   // auto-repeat rule: a key counts as held this long after its first press (Xorg's default delay is 660)...
const REPEAT_HOLD_MS = 150;  // ...and this long after each repeat

// Accelerator -> the brain's key names it stands for. Every key is also taken with Shift held (it holds shift too),
// so a held Shift never lets a steering key through to the app behind.
const BASE = {
  Left: ['left'], Right: ['right'], Up: ['up'], Down: ['down'],
  Space: ['space'], S: ['s'], L: ['l'], Z: ['z'], Escape: ['esc'],
};
const SHORTCUTS = { ...BASE };
for (const [acc, names] of Object.entries(BASE)) SHORTCUTS['Shift+' + acc] = [...names, 'shift'];

// `forceRepeat` always uses the auto-repeat rule, for a platform where a key
// registered as a shortcut stops showing as down in the tracker's key state.
// `hotkey` is { accelerator, onPress }; `warn` logs a failure; `beforeStart` runs at the top of start(). Nothing here throws out of a timer or a callback.
function createSteering({ globalShortcut, tracker, brain, now = () => performance.now(), setInterval: setTimer = setInterval, clearInterval: clearTimer = clearInterval,
  hotkey = null, forceRepeat = false, env = process.env, warn = () => {}, beforeStart = () => {} }) {
  let timer = null;
  let registered = [];        // exactly the steering accelerators that registered
  let hotkeyOn = false, warned = false, failWarned = false;
  let presses = new Map();    // key name -> was it a new press, since the last poll
  const fired = new Set();    // key names a steering shortcut fired for during the current hold; cleared when a poll sees the key up
  const repeat = new Map();   // key name -> { first, last, n } (auto-repeat rule)
  // This session reads held keys by the repeat rule: asked for (forceRepeat, DP_STEER_REPEAT=1), or switched
  // to because the key state hid shortcut keys (see watch) or threw.
  let repeatMode = forceRepeat || env.DP_STEER_REPEAT === '1';
  const watch = new Map();    // key name -> when its shortcut fired, until the key state shows it down
  let unseen = 0;
  let modeWarned = false;
  const useRepeat = why => {
    repeatMode = true; watch.clear(); fired.clear();
    if (!modeWarned) { modeWarned = true; warn(`steering reads held keys by auto-repeat (${why})`); }
  };
  const fail = (what, err) => {
    if (!failWarned) { failWarned = true; try { warn(`steering ${what} failed: ${err && err.message}`); } catch { /* logging must not throw */ } }
  };

  const heldByRepeat = (k, t) => {
    const r = repeat.get(k);
    return !!r && t - r.last < (r.n === 1 ? FIRST_HOLD_MS - (r.last - r.first) : REPEAT_HOLD_MS);
  };

  // A shortcut fired: record the press. The first callback of a hold is a press edge; the repeats are not.
  function pressed(names) {
    const t = now();
    for (const k of names) {
      const held = heldByRepeat(k, t);
      const fresh = repeatMode ? !held : !fired.has(k);
      if (held) { const r = repeat.get(k); r.last = t; r.n++; }
      else repeat.set(k, { first: t, last: t, n: 1 });
      if (k !== 'shift') presses.set(k, fresh || presses.get(k) === true);
      if (fresh && !repeatMode && k !== 'shift') watch.set(k, t);
      fired.add(k);
    }
  }

  function poll() {
    if (brain.steering == null) return stop();
    const t = now();
    let keys = null;
    if (!repeatMode) {
      try { keys = tracker.keysDown?.() ?? null; } catch { useRepeat('key state failed'); }
    }
    if (keys) {
      // A registered shortcut whose key never reads as down is an unseen press; a few of them mean the key state is hidden.
      for (const [k, at] of [...watch]) {
        if (keys.has(k)) { watch.delete(k); unseen = 0; }
        else if (t - at >= WATCH_MS) {
          watch.delete(k); fired.delete(k);
          if (++unseen >= UNSEEN_LIMIT) { useRepeat(`${k} not reported down`); keys = null; break; }
        }
      }
    }
    let down, edges;
    if (keys) {
      // Held only with a shortcut having fired during this hold; a key seen up starts a new hold.
      down = [...keys].filter(k => fired.has(k));
      for (const k of [...fired]) if (!keys.has(k) && !watch.has(k)) { fired.delete(k); repeat.delete(k); }
      edges = [...presses].filter(([, fresh]) => fresh).map(([k]) => k);
    } else {
      down = [...repeat.keys()].filter(k => heldByRepeat(k, t));
      for (const k of [...repeat.keys()]) if (!heldByRepeat(k, t)) repeat.delete(k);
      edges = [...presses].filter(([, fresh]) => fresh).map(([k]) => k);
    }
    presses = new Map();
    brain.steerInput({ down, pressed: edges });
    if (brain.steering == null) stop();   // Esc, or the brain ended it
  }

  const safePoll = () => { try { poll(); } catch (err) { fail('poll', err); stop(); } };
  const safe = (what, fn) => () => { try { fn(); } catch (err) { fail(what, err); } };

  // A throw inside a steering-key callback ends steering like a throwing poll does: stop() frees every key, and it logs once.
  const onKey = names => () => { try { pressed(names); } catch (err) { fail('key', err); stop(); } };

  function start(id) {
    // First, before the brain steers and before any key is registered: whatever else holds a steering key (the bed placement holds
    // Escape) lets go, since a second register of a held key fails. A throw here is logged and steering starts anyway.
    // Intended: this runs before the brain is asked to steer, so a steer the brain then refuses still ends a bed placement.
    try { beforeStart(); } catch (err) { fail('beforeStart', err); }
    try {
      brain.steer(id);
      if (brain.steering == null) return stop();
      if (timer != null) return;
      presses = new Map(); fired.clear(); repeat.clear(); watch.clear(); unseen = 0;
      repeatMode = forceRepeat || env.DP_STEER_REPEAT === '1';
      for (const [acc, names] of Object.entries(SHORTCUTS)) {
        if (globalShortcut.register(acc, onKey(names))) registered.push(acc);
      }
      timer = setTimer(safePoll, POLL_MS);
    } catch (err) {
      fail('start', err);
      stop();   // a partial registration must not linger
    }
  }

  function stop() {
    const was = timer != null || registered.length > 0;
    if (timer != null) { try { clearTimer(timer); } catch { /* gone */ } timer = null; }
    for (const acc of registered) { try { globalShortcut.unregister(acc); } catch { /* keep releasing the rest */ } }   // never unregisterAll: the start hotkey stays
    registered = [];
    presses = new Map(); fired.clear(); repeat.clear();
    try { if (was || brain.steering != null) brain.steer(null); } catch (err) { fail('stop', err); }
  }

// Start the shown cat nearest the pointer, or stop; nothing when no cat is shown.
  // `cats` are the shown cats as { id, x, y } in the pointer's coordinates.
  function toggleNearest(cursor, cats) {
    if (timer != null) return stop();
    let best = null, bd = Infinity;
    for (const c of cats) {
      const d = Math.hypot(c.x - cursor.x, c.y - cursor.y);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) start(best.id);
  }

  // The start hotkey exists only while not paused; pausing also ends steering.
  function setPaused(paused) {
    if (paused) {
      stop();
      if (hotkeyOn) globalShortcut.unregister(hotkey.accelerator);
      hotkeyOn = false;
    } else if (hotkey && !hotkeyOn) {
      hotkeyOn = !!globalShortcut.register(hotkey.accelerator, safe('hotkey', hotkey.onPress));
      if (!hotkeyOn && !warned) { warned = true; warn(`could not register ${hotkey.accelerator} (another app has it); steer from the tray`); }
    }
  }

  return { start, stop, toggleNearest, setPaused, get active() { return timer != null; } };
}

module.exports = { createSteering, HOTKEY, SHORTCUTS, POLL_MS };
