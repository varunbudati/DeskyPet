// The 1.9.0 Behaviours, connected to the real app. main.js (CommonJS, Electron) loads this with a dynamic import and hands it the
// live objects; nothing here imports Electron, so test/behaviourwiring.test.mjs runs it with fakes.
//
// What it wires (the contract each feature task handed over):
//   friends   brain.part('play').onBonds -> createBondSaver -> change({ bonds }); flushed at quit; dropped by a restore
//   presence  createPresenceSampler: a 1 Hz entry in the loops registry, only while dayPresence is on
//   diary     createDiaryKeeper (minute save, quit flush, delete on off) and the app-only `diary:get` channel
//   bed       createBedSaver on a 500 ms loops entry, present only while the bed is on or being placed (forced at quit); Place/Cancel; Esc while placing
//   laser     the tray toggle
//   focus     start/end, the silent "Break time" toast (retried once after a presentation), the tray tooltip, pollFocus when idle
import { createBondSaver } from './bonds.mjs';
import { createPresenceSampler } from './presence.mjs';
import { createDiaryKeeper, registerDiary } from './diarystore.mjs';
import { createBedSaver } from './bedsave.mjs';
import { notifyBreak } from './focusnote.mjs';
import { focusTooltip } from './focusmenu.mjs';

export const BASE_TOOLTIP = 'DesktopPet';
export const QUIT_WAIT_MS = 3000;

// d: {
//   brain, loops (the registry), getSettings(), change(patch) -> Promise, userData (folder of settings.json)
//   ipcMain, fromApp(e)                 for the diary channel (answers the app window only)
//   globalShortcut                      Esc while a bed is being placed
//   Notification                        Electron's class (injected)
//   systemIdle() -> seconds             powerMonitor.getSystemIdleTime; stays in the main process
//   pointer() -> {x,y}|null             the polled pointer (null when it cannot be read)
//   idle() -> bool                      wiring.idle(): paused, presenting or hidden with no cat out
//   presenting() -> bool                a presentation or full-screen game is hiding the cats (and was not overridden)
//   rebuildTray(), setTooltip(text), log(...)
// }
export function attachBehaviours(d) {
  const { brain, loops } = d;
  const log = (...a) => { try { (d.log || console.warn)(...a); } catch { /* logging must not throw */ } };
  const part = kind => { try { return brain.part?.(kind) ?? null; } catch { return null; } };

  /* ---- friends: bonds ---- */
  const bondSaver = createBondSaver({
    // A failed write puts the pair back (it is tried again after the quiet period) instead of losing it.
    save: async bonds => { try { await d.change({ bonds }); } catch (err) { bondSaver.set(bonds); throw err; } },
    read: () => d.getSettings().bonds,
    onError: err => log('could not save friendships:', err && err.message),
  });
  try { part('play')?.onBonds?.(bonds => bondSaver.set(bonds)); } catch (err) { log(err); }

  /* ---- presence ---- */
  // Not while the cats are away (paused, presenting, hidden): the sampler's reading would only be dropped. The 1 Hz entry is in the
  // loops registry, so lock, sleep and the energy governor stop it with the others.
  const presenceBrain = { input: ev => (d.idle() ? false : brain.input(ev)) };
  const presence = createPresenceSampler({
    brain: presenceBrain, loops, settings: d.getSettings, systemIdle: d.systemIdle, pointer: d.pointer,
    saveMorning: date => d.change({ lastMorning: date }),
  });

  /* ---- diary ---- */
  const keeper = createDiaryKeeper({ dir: d.userData, source: () => part('diary'), enabled: () => d.getSettings().diary !== false, log });
  registerDiary({ ipcMain: d.ipcMain, fromApp: d.fromApp, get: () => keeper.get() });

  /* ---- bed ---- */
  const bedSaver = createBedSaver({ brain, settings: d.getSettings, change: d.change, warn: log });
  let escOn = false;
  const ESC = 'Escape';
  function syncPlacing() {   // Esc cancels placing; registered only while a bed is being placed, so no other app loses it
    const want = !!brain.activities?.bed;
    if (want === escOn || !d.globalShortcut) return;
    if (want) {
      try { escOn = !!d.globalShortcut.register(ESC, () => { try { part('bed')?.cancelPlace?.(); d.rebuildTray(); } catch (err) { log(err); } }); }
      catch (err) { log('could not register Esc:', err && err.message); escOn = false; }
    } else {
      try { d.globalShortcut.unregister(ESC); } catch { /* quitting */ }
      escOn = false;
    }
  }

  // The 500 ms save poll runs only while there is a bed to save: it is on (saved or just placed) or being placed. Off, it costs nothing.
  function syncBedLoop() {
    const want = !!(d.getSettings().bed?.on || brain.activities?.bed || part('bed')?.state?.on);
    if (want === loops.has('bedsave')) return;
    if (want) loops.add('bedsave', () => { bedSaver.poll(); }, 500);
    else loops.remove('bedsave');
  }

  /* ---- focus ---- */
  // The break message is silent and never shown over a presentation. If one is in the way, it waits (one try) and is shown when the
  // presentation ends, only if the break is still running, with the minutes that are left.
  let pendingBreak = false;
  const isQuiet = () => !!d.presenting();
  function showBreak(minutes) {
    return notifyBreak({ Notification: d.Notification, isQuiet, breakMinutes: minutes, warn: log });
  }
  function onFocusEvent(e) {
    if (!e) return;
    if (e.type === 'focusEnd') {
      const shown = showBreak(e.breakMinutes ?? 5);
      pendingBreak = !shown && isQuiet();   // retried only when something quiet was the reason
    } else if (e.type === 'breakEnd') pendingBreak = false;
  }
  try { brain.onFocus?.(onFocusEvent); } catch (err) { log(err); }
  function retryBreak() {
    if (!pendingBreak || isQuiet()) return;
    pendingBreak = false;   // one try
    const f = brain.focus;
    if (f?.state === 'break' && f.minutesLeft >= 1) showBreak(Math.max(1, Math.round(f.minutesLeft)));
  }

  /* ---- what main calls ---- */
  return {
    presence, keeper, bondSaver, bedSaver, brain,
    // After start-up, once the brain has its settings: read the diary, start the loops.
    start() {
      keeper.start();
      presence.sync();
      loops.add('diary', () => keeper.minute(), 60000);
      syncBedLoop();
    },
    // After every change() (brain.setSettings has already run).
    settingsChanged(prev) {
      presence.sync();
      syncBedLoop();
      if ((d.getSettings().diary !== false) !== (prev?.diary !== false)) keeper.changed();
    },
    // The brain loop calls it on every pass, the idle ones included (the brain is not ticked then).
    step() {
      try { brain.pollFocus?.(); } catch (err) { log(err); }
      retryBreak();
      syncBedLoop();
    },
    // When the tray's activity key changes.
    activityChanged() { syncPlacing(); syncBedLoop(); },
    // Steering is about to register Escape: end a bed placement now and release Escape at once (a second register of a held key fails).
    // Nothing is being placed: does nothing. Never throws.
    endPlacing() {
      try {
        if (!brain.activities?.bed) return;
        part('bed')?.cancelPlace?.();
        syncPlacing();
      } catch (err) { log(err); }
    },
    // The tray tooltip: "Focus: 12 min left" while focusing, else the app's name. Called on every tray rebuild.
    tooltip: () => focusTooltip(brain.activities?.focus) || BASE_TOOLTIP,
    // A backup restore or a reset replaces the settings: friendships still waiting to be saved must not overwrite the restored ones.
    resetBonds() { bondSaver.dispose(); },
    // The tray's non-setting commands (the click handlers; each one refreshes the tray, as Electron flips a checkbox itself).
    trayActions() {
      const refresh = () => d.rebuildTray();
      return {
        toggleLaser: () => { try { part('laser')?.toggle(); } catch (err) { log(err); } refresh(); },
        startFocus: m => { try { brain.startFocus(m); } catch (err) { log(err); } refresh(); },
        endFocus: () => { try { brain.endFocus(); } catch (err) { log(err); } refresh(); },
        // Placing: end a perch placement first (the part does not see the brain's private perch flag), then arm the bed.
        placeBed: () => { try { brain.input({ type: 'cancelPin' }); part('bed')?.beginPlace(); } catch (err) { log(err); } refresh(); },
        cancelBed: () => { try { part('bed')?.cancelPlace(); } catch (err) { log(err); } refresh(); },
        // The existing perch action: a pending bed placement ends first, or the next click would go to the bed.
        beginPin: () => { try { part('bed')?.cancelPlace?.(); brain.beginPin(); } catch (err) { log(err); } refresh(); },
        placingBed: !!brain.activities?.bed,
      };
    },
    // Before quit (main waits for it): the parts flush, then the friendships, the diary and the bed are written. Never throws, never hangs.
    async beforeQuit() {
      const run = async what => { try { await what(); } catch (err) { log('quit:', err && err.message); } };
      await run(() => brain.finish?.());
      await run(() => bondSaver.flush());
      await run(() => keeper.flush());
      await run(() => bedSaver.poll({ force: true }));
      try { d.globalShortcut?.unregister(ESC); } catch { /* quitting */ }
    },
  };
}
