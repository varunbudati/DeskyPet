// The energy governor: decides when DesktopPet should do nothing at all and when it should run lighter.
// It only listens to events Electron's powerMonitor really has:
//   lock-screen / unlock-screen, suspend / resume   -> the shared away model's locked / suspended reasons
//   on-battery (macOS only) / on-ac (isOnBatteryPower, polled by main every 60 s off macOS) -> lower frame rates
// Electron has no event for "display turned off" and no read-out of Windows' Energy saver, so those are not used.
//
// Whether the cats are frozen is owned by `away` (away.frozen); the governor feeds it and watches it.
// Stopping and starting the loops is main's job (hooks onFreeze / onWake, called once per transition).
// Frozen time is kept so the cats' clock can leave it out: they carry on from where they were, no catch-up.
// The only timer that runs while frozen is the watchdog, for an unlock/resume that never arrives (RDP, fast
// user switching): idle state 'active' while frozen proves someone is there, so it wakes the model.
'use strict';

const NORMAL = Object.freeze({ restMs: 250, movingMs: 50, cap3d: 60, saver: false });
// On battery: a moving cat gets 10 frames a second (pixel) or at most 12 (3D); resting stays at 250 ms so a click lands at once.
const SAVER = Object.freeze({ restMs: 250, movingMs: 100, cap3d: 12, saver: true });

// away: the shared model. setLimits(limits): new frame-rate limits for the brain. clock(): seconds, monotonic.
function createGovernor({ powerMonitor, away, setLimits = () => {}, onFreeze = () => {}, onWake = () => {}, clock = () => performance.now() / 1000 }) {
  let onBattery = false;
  try { onBattery = !!powerMonitor.isOnBatteryPower(); } catch { /* no power info: treat as plugged in */ }

  let wasFrozen = !!away.frozen, since = wasFrozen ? clock() : 0, frozenS = 0, applied = onBattery;
  const limits = () => ({ ...(onBattery ? SAVER : NORMAL) });
  const safe = fn => { try { fn(); } catch (e) { console.error('[DesktopPet]', e); } };

  // Notice a change of the model's frozen flag (from our events or from away.wake() elsewhere).
  function sync() {
    const now = !!away.frozen;
    if (now === wasFrozen) { if (!now && applied !== onBattery) { applied = onBattery; safe(() => setLimits(limits())); } return; }
    wasFrozen = now;
    if (now) { since = clock(); safe(onFreeze); return; }
    frozenS += clock() - since;
    applied = onBattery;
    safe(() => setLimits(limits()));   // limits that changed while frozen apply now
    safe(onWake);
  }
  const power = b => { onBattery = b; sync(); };
  // Electron sends on-battery on macOS only: elsewhere main polls this (through the loops) to notice an unplug.
  function pollPower() {
    let b; try { b = !!powerMonitor.isOnBatteryPower(); } catch { return; }
    if (b !== onBattery) power(b);
  }

  powerMonitor.on('lock-screen', () => { away.setLocked(true); sync(); });
  powerMonitor.on('unlock-screen', () => { away.setLocked(false); sync(); });
  powerMonitor.on('suspend', () => { away.setSuspended(true); sync(); });
  powerMonitor.on('resume', () => { away.setSuspended(false); sync(); });
  powerMonitor.on('on-battery', () => power(true));
  powerMonitor.on('on-ac', () => power(false));

  // Returns stop(). Timer functions are injected so a test can drive it.
  function startWatchdog({ setInterval: setI = setInterval, clearInterval: clearI = clearInterval, idleThreshold = 60, ms = 30000 } = {}) {
    const h = setI(() => {
      if (!away.frozen) return;
      let state = 'unknown';
      try { state = powerMonitor.getSystemIdleState(idleThreshold); } catch { /* unreadable: stay frozen */ }
      if (state === 'active') { away.wake('watchdog'); sync(); }
    }, ms);
    if (h && h.unref) h.unref();
    return () => clearI(h);
  }

  return {
    get asleep() { return !!away.frozen; },
    get saver() { return onBattery; },
    limits,
    sync,
    pollPower,
    startWatchdog,
    // Seconds spent frozen so far (including the freeze in progress): the cats' clock is real time minus this.
    frozen: () => { sync(); return frozenS + (wasFrozen ? clock() - since : 0); },
  };
}

module.exports = { createGovernor, NORMAL, SAVER };
