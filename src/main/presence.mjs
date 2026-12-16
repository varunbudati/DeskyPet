// Main-process side of "Day and presence": reads the PC's idle time and clock once a second and hands them to the brain.
// ESM like backup.mjs and catstore.mjs (main.js loads it with a dynamic import). Everything it touches is injected, so it is
// tested in node: no Electron import here.
import { localDate, localHour, cleanSeconds } from '../renderer/logic/presence.mjs';

// Seconds since your last mouse or keyboard input.
//   systemIdle   the system's idle time: a number of seconds, or a function returning one (it may throw: not available here)
//   pointerKnown whether the pointer position can be read at all (false on Wayland)
//   lastMoveAt, now   (ms) when the pointer last moved, and the time now: the fallback when the system call is unavailable
// A system value that is not a finite number >= 0 counts as 0. When the call throws, the pointer's own stillness is used,
// and when the pointer is not known either the answer is 0: the feature stays inert instead of counting up for ever.
export function idleSeconds({ systemIdle, pointerKnown = false, lastMoveAt = NaN, now = NaN } = {}) {
  let value;
  if (typeof systemIdle === 'function') {
    try { value = systemIdle(); } catch { return pointerIdle(pointerKnown, lastMoveAt, now); }
  } else if (systemIdle === undefined || systemIdle === null) {
    return pointerIdle(pointerKnown, lastMoveAt, now);
  } else value = systemIdle;
  return cleanSeconds(value);
}
function pointerIdle(known, lastMoveAt, now) {
  if (!known || !Number.isFinite(lastMoveAt) || !Number.isFinite(now)) return 0;
  return cleanSeconds((now - lastMoveAt) / 1000);
}

export const SAMPLE_MS = 1000;
// A gap this long between two samples (the loops stop with the screen lock or sleep) is told to the brain, which decides whether it
// was a long enough absence to count as the owner coming back.
export const GAP_MIN_S = 60;

// The sampler: a 1 Hz loop in the loops registry (so the energy governor and the lock/sleep freeze stop it with the others),
// present only while settings.dayPresence is on. The wiring calls sync() once after the brain exists and after every settings change.
//   brain        { input(ev) }
//   loops        the loops registry ({ add, remove, has })
//   settings     () => current settings ({ dayPresence, paused })
//   systemIdle   () => seconds (Electron: powerMonitor.getSystemIdleTime); may throw
//   pointer      () => { x, y } | null (null = unknown), the polled pointer (tracker.cursorKnown ? screen.getCursorScreenPoint() : null)
//   clock        () => Date (default: new Date()),  nowMs () => ms (default Date.now)
//   saveMorning  (date) => void: the brain asks for the date of the morning stretch to be saved (settings.lastMorning, via change())
export function createPresenceSampler({ brain, loops, settings, systemIdle, pointer = () => null, clock = () => new Date(), nowMs = () => Date.now(), saveMorning = () => {}, name = 'presence' } = {}) {
  let lastKey = '', lastMoveAt = nowMs(), lastSampleAt = nowMs();
  const on = () => settings().dayPresence !== false;

  // The brain calls this from inside tick(); the real save (main's change(), which may call brain.setSettings) must never re-enter the
  // brain mid-tick, so it runs on a microtask. The part has already recorded the date, so once per day holds.
  const deferredSave = date => { queueMicrotask(() => { try { saveMorning(date); } catch { /* main's save failing must not reach the brain */ } }); };

  function sample() {
    const s = settings();
    const t = nowMs();
    const gap = (t - lastSampleAt) / 1000;   // seconds since the last reading: long when the screen was locked or the PC slept
    lastSampleAt = t;
    if (s.dayPresence === false || s.paused) return false;   // paused or off: the brain keeps what it last had and is reset by its own settings hook
    const p = pointer();
    const key = p ? p.x + ',' + p.y : '';
    if (key !== lastKey) { lastKey = key; lastMoveAt = t; }
    const d = clock();
    brain.input({
      type: 'presence', hour: localHour(d), date: localDate(d),
      idleSeconds: idleSeconds({ systemIdle, pointerKnown: !!p, lastMoveAt, now: t }),
      saveMorning: deferredSave,
      ...(gap >= GAP_MIN_S && Number.isFinite(gap) ? { gapSeconds: gap } : {}),
    });
    return true;
  }

  // Add or remove the loop to match the setting. Safe to call as often as you like.
  function sync() {
    if (on()) { if (!loops.has(name)) { lastSampleAt = nowMs(); loops.add(name, sample, SAMPLE_MS); } }
    else if (loops.has(name)) loops.remove(name);
  }
  return { sample, sync, name };
}
