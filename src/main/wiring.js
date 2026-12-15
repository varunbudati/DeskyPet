// The 1.7.0 wiring that has no Electron in it: the shared away model, the loop registry, the energy governor,
// the presentation poll, the Ctrl+Alt+H hotkey and the one applyAway() that every reason runs through.
// main.js builds it with the real electron objects; test/mainwiring.test.mjs builds it with fakes and fake timers.
'use strict';
const { createAway } = require('./away');
const { createLoops } = require('./loops');
const { createGovernor } = require('./governor');
const { createDndWatcher } = require('./dnd');

const HIDE_KEY = 'Control+Alt+H';     // not Ctrl+Alt+K: that one is kept for steering a cat
const HIDE_LABEL = 'Ctrl+Alt+H';
const DND_MS = 2000, POWER_MS = 60000;
const IDLE_PAUSED_MS = 500, IDLE_HIDDEN_MS = 1000;

// d: {
//   powerMonitor, globalShortcut, onQuit(fn)
//   getBrain(), getSteering(), getSettings(), change(patch) -> Promise, tracker
//   refreshWindows()          show or hide every overlay for the current state
//   refreshWorld()            forget the last world and read the windows again
//   broadcastAway(state)      send the `away` event to the app window
//   sendStatus()              send the cats' status to the app window (it checks the window itself)
//   rebuildTray()
//   brainStep() -> ms         one brain tick plus its frames; the next delay
//   motion: { osPrefersReduced(), motionReduced(settings, os) }
//   log(...)
//   timers: setTimeout, clearTimeout, setInterval, clearInterval, now() (ms, wall), clock() (seconds, monotonic)
// }
function createWiring(d) {
  const T = d.timers || {};
  const setT = T.setTimeout || setTimeout, clearT = T.clearTimeout || clearTimeout;
  const setI = T.setInterval || setInterval, clearI = T.clearInterval || clearInterval;
  const wallNow = T.now || Date.now;
  const clock = T.clock || (() => performance.now() / 1000);
  const log = (...a) => { try { (d.log || console.error)(...a); } catch { /* logging must not throw */ } };
  const supported = !!(d.tracker && d.tracker.notificationState);

  let governor = null, started = false;
  let lastBrainAway = null, lastStops = null, inited = false, stopWatchdog = null;
  let wasIdle = null, hotkeyLabel = null, hotkeyFailLogged = false;
  let dndOn = null;

  /* ---- away ---- */
  const away = createAway({
    now: wallNow, setTimer: setT, clearTimer: clearT, presentingSupported: supported,
    onChange: () => {
      try { if (governor) governor.sync(); } catch (err) { log(err); }
      applyAway();
      syncPaused();
    },
  });
  const awayState = () => ({ ...away.snapshot(), stopsSteering: away.stopsSteering, brainAway: away.brainAway });

  // Pause is also a setting (it survives a restart); the model is the one that changes it from the tray's
  // "Bring the cats back" and the hotkey. One change at a time per target; a rejected change is logged, never thrown.
  let syncing = null;
  function syncPaused() {
    const want = !!away.snapshot().paused;
    if (want === !!(d.getSettings() || {}).paused) return Promise.resolve();
    if (syncing && syncing.want === want) return syncing.p;
    let started; try { started = Promise.resolve(d.change({ paused: want })); } catch (err) { started = Promise.reject(err); }   // called now, not a tick later
    const p = started.catch(err => log('could not change pause:', err && err.message))
      .then(() => { if (syncing && syncing.p === p) syncing = null; });
    syncing = { want, p };
    return p;
  }

  // The model's pause is the truth at once; settings.paused catches up when change() resolves. A change() that
  // starts in between must not spread the old value back: it takes its base pause from here.
  const withPause = patch => ({ paused: inited ? !!away.snapshot().paused : !!(d.getSettings() || {}).paused, ...patch });

  const idle = () => { const b = d.getBrain(); return away.windowsHidden(!!(b && b.away)); };

  function syncIdle(force) {
    const now = idle();
    const was = wasIdle;
    wasIdle = now;
    if (force || was !== now) d.refreshWindows();
    if (was === true && !now) d.refreshWorld();   // back: read the windows again at once
  }

  // The tray's "back in N min" line is part of the menu, so the menu is rebuilt when that text changes.
  let trayLabel = null;
  function rebuildTray() {
    trayLabel = away.snapshot().backLabel;
    try { d.rebuildTray(); } catch (err) { log(err); }
  }
  function checkTrayLabel() {   // called from the brain loop; cheap, and only does work while a label is showing
    if (trayLabel === null) return;
    if (away.snapshot().backLabel !== trayLabel) rebuildTray();
  }

  function applyAway(kick = true) {
    const brain = d.getBrain(), steering = d.getSteering();
    if (!brain) return;
    // Only when it changed: brain.setAway resets cuddles and vanishes cats, which an unrelated settings edit must not repeat.
    const awayKey = `${away.brainAway}|${away.instant}`;
    if (awayKey !== lastBrainAway) {
      lastBrainAway = awayKey;
      try { brain.setAway(away.brainAway, { instant: away.instant }); } catch (err) { log(err); }
    }
    // Likewise the K hotkey: re-registered only when steering is allowed again, not on every change.
    if (steering && away.stopsSteering !== lastStops) {
      lastStops = away.stopsSteering;
      try { steering.setPaused(away.stopsSteering); } catch (err) { log(err); }
    }
    syncIdle(true);
    try { d.broadcastAway(awayState()); } catch (err) { log(err); }
    rebuildTray();
    if (kick) kickBrain();
  }

  /* ---- loops ---- */
  const loops = createLoops({ setInterval: setI, clearInterval: clearI, onError: log });

  // The brain loop re-arms itself with a timeout; its stop clears whichever handle is current.
  let brainHandle = null, inStep = false, kicked = false;
  function brainLoop() {
    brainHandle = null;
    let rate = IDLE_PAUSED_MS;
    inStep = true; kicked = false;
    try { rate = d.brainStep(); } catch (err) { log(err); }
    inStep = false;
    if (!(rate >= 0)) rate = IDLE_PAUSED_MS;
    if (kicked) rate = 0;
    checkTrayLabel();
    if (loops.running) brainHandle = setT(brainLoop, rate);
  }
  function kickBrain() {   // do not sit out an idle delay when the state just changed
    if (!loops.running) return;
    if (inStep) { kicked = true; return; }
    if (brainHandle !== null) { clearT(brainHandle); brainHandle = null; }
    brainHandle = setT(brainLoop, 0);
  }
  loops.addCustom('brain', { start: brainLoop, stop: () => { if (brainHandle !== null) clearT(brainHandle); brainHandle = null; } });

  /* ---- presentation poll ---- */
  const dnd = createDndWatcher({
    read: () => (supported ? d.tracker.notificationState() : null),
    onChange: on => away.setPresenting(on), warn: log,
  });
  function syncDnd(force) {
    if (!supported) return;
    const on = (d.getSettings() || {}).hideInPresentations !== false;
    if (!force && on === dndOn) return;
    dndOn = on;
    if (on) { loops.add('dnd', () => dnd.poll(), DND_MS); dnd.resample(); }
    else { loops.remove('dnd'); dnd.reset(); away.setPresenting(false); }
  }

  function syncMotion() {
    const b = d.getBrain(); if (!b || !d.motion) return;
    let os = false; try { os = !!d.motion.osPrefersReduced(); } catch { /* unreadable: no */ }
    b.setReduceMotion(d.motion.motionReduced(d.getSettings(), os));
  }

  /* ---- governor ---- */
  governor = createGovernor({
    powerMonitor: d.powerMonitor, away, clock,
    setLimits: l => { const b = d.getBrain(); if (b) b.setGovernor(l); },
    onFreeze: () => loops.stopAll(),
    onWake: () => {   // someone is back: read the windows, start every loop, check the presentation and the hide expiry
      d.refreshWorld();
      loops.startAll();
      if (dndOn) dnd.resample(); else away.setPresenting(false);   // the setting is off: nothing may leave presenting set
      away.check();
      checkTrayLabel();
      syncMotion();
    },
  });
  // Electron's on-battery event exists on macOS only: elsewhere ask once a minute (stops while frozen, restarts on wake).
  if ((d.platform || process.platform) !== 'darwin') loops.add('power', () => governor.pollPower(), POWER_MS);
  // The brain's clock leaves the time spent frozen out, so a cat carries on where she was.
  const brainNow = () => clock() - governor.frozen();

  /* ---- status timer (the app window's, one second) ---- */
  function statusTick() {
    away.check();
    try { d.broadcastAway(awayState()); } catch (err) { log(err); }
    d.sendStatus();
  }
  const setStatus = on => { if (on) loops.add('status', statusTick, 1000); else loops.remove('status'); };

  /* ---- the hide hotkey ---- */
  function toggleHide() {
    away.wake('interaction');
    const s = away.snapshot();
    if (s.paused || s.reasons.hide) away.comeBack(); else away.hideFor('forever');
    return syncPaused();
  }
  const hideFor = choice => { away.hideFor(choice); return syncPaused(); };
  const comeBack = () => { away.comeBack(); return syncPaused(); };
  const showAnyway = () => { away.showAnyway(); return Promise.resolve(); };

  // Unregister on quit first, so nothing registered can outlive a failure further on; the label is set only on success.
  function registerHotkey() {
    try { d.onQuit(() => { try { d.globalShortcut.unregister(HIDE_KEY); } catch { /* quitting */ } }); } catch (err) { log(err); }
    let ok = false;
    try { ok = !!d.globalShortcut.register(HIDE_KEY, () => { try { toggleHide().catch(log); } catch (err) { log(err); } }); } catch (err) { log(`could not register ${HIDE_KEY}:`, err && err.message); }
    hotkeyLabel = ok ? HIDE_LABEL : null;
    if (!ok && !hotkeyFailLogged) { hotkeyFailLogged = true; log(`${HIDE_KEY} is not available; hide from the tray instead`); }
    return ok;
  }

  /* ---- start ---- */
  // The loops every run has; the callers' functions are already guarded.
  function addLoops({ pump, pollCursor, checkCompositing, keepOnTop, debugDump }, { trackMs = 125, cursorMs = 33 } = {}) {
    loops.add('pump', pump, trackMs);
    loops.add('cursor', pollCursor, cursorMs);
    if (checkCompositing) loops.add('compositing', checkCompositing, 2000);
    loops.add('ontop', keepOnTop, 3000);
    if (debugDump) loops.add('debug', debugDump, 2000);
  }

  function init() {   // after the brain and steering exist
    away.setPaused(!!(d.getSettings() || {}).paused);   // the only thing restored: pause
    inited = true;
    const b = d.getBrain();
    if (b) b.setGovernor(governor.limits());
    syncMotion();
    applyAway();
  }
  function begin() {   // after the overlays and loops are registered
    syncDnd(true);
    if (!away.frozen) loops.startAll();   // a lock that arrived during start-up: the unlock starts them
    stopWatchdog = governor.startWatchdog({ setInterval: setI, clearInterval: clearI });
    started = true;
  }

  return {
    away, loops, governor, dnd, brainNow,
    withPause, shutdown() { loops.stopAll(); if (stopWatchdog) { stopWatchdog(); stopWatchdog = null; } },
    awayState, applyAway, idle, syncIdle, syncPaused, kickBrain, syncDnd, syncMotion, statusTick, setStatus,
    toggleHide, rebuildTray, hideFor, comeBack, showAnyway, registerHotkey, addLoops, init, begin,
    wake: () => away.wake('interaction'),
    get hotkeyLabel() { return hotkeyLabel; },
    get presentingSupported() { return supported; },
    get started() { return started; },
  };
}

module.exports = { createWiring, HIDE_KEY, HIDE_LABEL, IDLE_PAUSED_MS, IDLE_HIDDEN_MS };
