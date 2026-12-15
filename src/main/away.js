// Every reason the cats are off the desktop or frozen, in one place: pause, hide, presenting, locked, suspended.
// Pure state: no electron, no real clock or timers (all injected). main.js, the tray, steering, the governor and
// the presentation poll read it; nothing else keeps its own "hidden" boolean. Hide is memory only and is never
// written to settings. One reason ending only ends itself; the only cross-reason rules are that unpausing clears
// a hide and that comeBack() clears pause and hide.
// check() is safe to call at any time (a status tick, resume, unlock, a clock change): it ends a hide whose wall
// time has passed and re-arms the one timer from the current clock.
'use strict';

const MAX_TIMER_MS = 2 ** 31 - 1;       // longest delay a timer holds
const MORNING_HOUR = 7;                 // "until tomorrow" ends at the next 7 am
const CHOICES = ['15m', '1h', 'tomorrow', 'forever'];
const MIN = 60000, HOUR = 3600000;

// The next 7:00:00 strictly after `t`, in local time.
function nextMorning(t) {
  const d = new Date(t);
  d.setHours(MORNING_HOUR, 0, 0, 0);
  if (d.getTime() <= t) { d.setDate(d.getDate() + 1); d.setHours(MORNING_HOUR, 0, 0, 0); }
  return d.getTime();
}

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

function createAway({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onChange = () => {}, presentingSupported = true } = {}) {
  let paused = false, presenting = false, override = false, locked = false, suspended = false;
  let hidden = false, hideUntil = null, hideKind = null;   // hideUntil null = until brought back
  let timer = null;

  const frozen = () => locked || suspended;
  const effPresenting = () => presenting && !override;

  function backLabel() {
    if (!hidden) return null;
    if (hideUntil === null) return 'until you bring them back';
    const t = now();
    if (hideKind === 'tomorrow' && !sameDay(t, hideUntil)) return 'back tomorrow morning';
    const left = Math.max(0, hideUntil - t);
    if (left < 90 * MIN) return `back in ${Math.max(1, Math.ceil(left / MIN))} min`;
    return `back in ${Math.round(left / HOUR)} h`;
  }

  function snapshot() {
    return {
      reasons: { pause: paused, hide: hidden, presenting, locked, suspended },
      paused, hideUntil: hidden ? hideUntil : null, backLabel: backLabel(),
      presenting, override, frozen: frozen(), presentingSupported,
    };
  }
  const sig = () => JSON.stringify([paused, hidden, hideUntil, presenting, override, locked, suspended]);

  // Run a mutation; fire onChange once if the state really changed. onChange throwing must not break the model.
  function change(which, fn) {
    const before = sig();
    fn();
    if (sig() !== before) { try { onChange(snapshot(), which); } catch { /* a listener must not break the model */ } }
  }

  function disarm() { if (timer !== null) { clearTimer(timer); timer = null; } }
  // One timer for the end time, clamped to what a timer can hold; it re-checks the wall clock when it fires.
  function arm() {
    disarm();
    if (!hidden || hideUntil === null || frozen()) return;
    timer = setTimer(() => { timer = null; check(); }, Math.min(MAX_TIMER_MS, Math.max(0, hideUntil - now())));
  }
  function endHide() { hidden = false; hideUntil = null; hideKind = null; disarm(); }

  // End a hide whose time has passed (never while frozen: nothing runs then); otherwise keep one timer armed.
  function settle() {
    if (hidden && hideUntil !== null && !frozen() && now() >= hideUntil) endHide();
    else arm();
  }
  function check() { change('hide', settle); }

  function setPaused(b) {
    b = !!b;
    change('pause', () => { if (paused && !b) endHide(); paused = b; });
  }
  function hideFor(choice) {
    if (!CHOICES.includes(choice)) return;
    change('hide', () => {
      const t = now();
      hidden = true; hideKind = choice;
      hideUntil = choice === '15m' ? t + 15 * MIN : choice === '1h' ? t + HOUR : choice === 'tomorrow' ? nextMorning(t) : null;
      arm();
    });
  }
  function comeBack() { change('comeBack', () => { paused = false; endHide(); }); }
  function setPresenting(b) {
    b = !!b;
    change('presenting', () => { presenting = b; if (!b) override = false; });
  }
  function showAnyway() { change('override', () => { if (presenting) override = true; }); }
  // Freezing clears the expiry timer; unfreezing re-checks the wall clock (a hide that ended while locked ends now).
  function setLocked(b) { change('locked', () => { locked = !!b; settle(); }); }
  function setSuspended(b) { change('suspended', () => { suspended = !!b; settle(); }); }
  // Proof that someone is there (watchdog, tray click, hotkey): clears locked and suspended, nothing else.
  function wake(why) { void why; change('wake', () => { locked = false; suspended = false; settle(); }); }

  return {
    setPaused, hideFor, comeBack, setPresenting, showAnyway, setLocked, setSuspended, wake, check, snapshot,
    // The windows themselves are hidden: paused, presenting (instant), or hidden once the brain says every cat is gone.
    windowsHidden: (brainGone = false) => paused || effPresenting() || (hidden && !!brainGone),
    get frozen() { return frozen(); },
    get brainAway() { return hidden || effPresenting(); },
    get instant() { return effPresenting() && !hidden; },
    get stopsSteering() { return paused || hidden || effPresenting() || frozen(); },
  };
}

module.exports = { createAway, nextMorning, MAX_TIMER_MS, CHOICES };
