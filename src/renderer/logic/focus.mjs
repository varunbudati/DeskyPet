// The focus session timer: a small state machine with no DOM and no cats.
// idle -> focus -> break -> idle. It is told the time and answers with events; the brain's focus part decides what the cats do.
//
// The clock is the WALL clock (`wall`, seconds), not the brain's: the brain's clock stops while the PC is locked or asleep, and a
// lunch break behind a lock screen must not stretch a session. Only Pause (setPaused, the app's own pause) freezes the time left;
// hiding the cats, a presentation or a locked screen do not. `tick()` therefore has to be callable while the cats are away.
export const BREAK_MINUTES = 5;
export const FOCUS_PRESETS = Object.freeze([25, 50]);
export const MIN_MINUTES = 1, MAX_MINUTES = 180, DEFAULT_MINUTES = 40;

// A length in minutes: a number rounds and clamps to 1..180; anything else (empty, text, NaN, null) is the default, 40.
export const clampMinutes = (v, dflt = DEFAULT_MINUTES) => {
  if (typeof v === 'string' && v.trim() === '') return dflt;
  if (typeof v !== 'number' && typeof v !== 'string') return dflt;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, n)) : dflt;
};

// secondsPerMinute: 60 for real; the preview sim passes a small number to compress a session.
export function createFocus({ wall, secondsPerMinute = 60 } = {}) {
  let phase = 'idle', end = 0, total = 0, frozen = null, breakLen = 0, spm = secondsPerMinute;   // frozen: seconds left while paused

  const left = () => (phase === 'idle' ? 0 : frozen ?? Math.max(0, end - wall()));
  const enter = (p, seconds) => { phase = p; total = seconds; end = wall() + seconds; if (frozen !== null) frozen = seconds; };

  return {
    // Begin a session (a running one is replaced). breakMinutes 0: no break afterwards.
    start(minutes, { breakMinutes = BREAK_MINUTES } = {}) {
      breakLen = Math.max(0, breakMinutes) * spm;
      enter('focus', clampMinutes(minutes) * spm);
    },
    // End now; returns what was ended ('focus', 'break') or null. Ending early gives no break and no cue.
    stop() { const was = phase === 'idle' ? null : phase; phase = 'idle'; frozen = null; return was; },
    setPaused(on) {
      if (phase === 'idle') { frozen = null; return; }
      if (on && frozen === null) frozen = Math.max(0, end - wall());
      else if (!on && frozen !== null) { end = wall() + frozen; frozen = null; }
    },
    // Call whenever the wall clock may have passed an end. Returns events: 'focusEnd' (the cue), 'breakEnd'. The break counts from the moment
    // the end is noticed (a session that ended behind a lock screen gives you your break when you are back).
    tick() {
      const ev = [];
      if (phase === 'idle' || frozen !== null || wall() < end) return ev;
      if (phase === 'focus') {
        ev.push('focusEnd');
        if (breakLen > 0) enter('break', breakLen); else phase = 'idle';
      } else { phase = 'idle'; ev.push('breakEnd'); }
      return ev;
    },
    setSecondsPerMinute(n) { if (phase === 'idle' && n > 0) spm = n; },
    get phase() { return phase; },
    get paused() { return frozen !== null; },
    get remaining() { return left(); },
    get total() { return total; },
    // Whole minutes left, rounded up ("12 min left"); at the compressed sim rate it still reads as minutes.
    get minutesLeft() { return Math.max(0, Math.ceil(left() / spm - 1e-9)); },
  };
}
