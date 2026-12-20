// DesktopPet main process. It runs the cats' brain, gives every display a
// transparent overlay that draws them, tracks the open windows, and owns the
// tray, the settings and the app window. Coordinates shared with the brain are
// global DIPs.
'use strict';
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, net, protocol, screen, shell, dialog, globalShortcut, powerMonitor, systemPreferences, clipboard, Notification } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadSettings, saveSettings, normalize } = require('./store');
const { displayIsCovered, loginItemOptions, frameTouches, frameCarriesSnow, displayLabel, physToDip, dipToPhys } = require('./displays');
const { menuTemplate } = require('./tray');
const { wireTrayClicks } = require('./trayclick');
const { raiseWindow, raiseUnlessMovedOn } = require('./raise');
const { createSteering, HOTKEY } = require('./steer');
const { loadTracker, wantsXWayland } = require('./track');
const { applyAutostart } = require('./autostart');
const updater = require('./updater');
const { ensureKit, appFile, overlayCat, listCat } = require('./cats');
const { createWiring, IDLE_PAUSED_MS, IDLE_HIDDEN_MS } = require('./wiring');
const { registerHelp } = require('./help');
const { registerBooth } = require('./booth');
const { registerPhotoPose } = require('./photopose');
const { appOnly } = require('./guard');
const { cleanPetInput, welcomeTellFor } = require('./petinput.js');
const { isFirstRun } = require('./firstrun');
const { createLog, tee } = require('./applog');
const { activityKey: keyOf, finishBrain } = require('./brainseams');

const ROOT = path.join(__dirname, '..', '..');
const TRACK_MS = 125;
const CURSOR_MS = 33;

// Under Wayland, run through XWayland so the overlays can be placed and kept on top.
if (wantsXWayland(process.platform, process.env)) app.commandLine.appendSwitch('ozone-platform', 'x11');
const tracker = loadTracker();
const LOGIN_LABEL = process.platform === 'win32' ? 'Start with Windows' : 'Start at login';
const MAC = process.platform === 'darwin';
// How this copy was installed decides the file that updates it (null: it can't update itself).
const UPDATE_KIND = updater.installKind({ platform: process.platform, arch: process.arch, isPackaged: app.isPackaged, env: process.env, execPath: process.execPath, uninstaller: process.platform !== 'win32' || fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall DesktopPet.exe')) });

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (process.platform === 'win32') app.setAppUserModelId('app.deskypet.desktoppet');   // Windows only: other systems have no such call

let settings, brain, tray, appWin, steering, wiring, appLog;
let bw = null;                  // the behaviourwiring.mjs module (null when it could not load)
let behaviours = null;          // the 1.9.0 Behaviours wiring (behaviourwiring.mjs), attached once the brain exists
const QUIT_EXIT_MS = 2000;     // after the flushed quit: exit if the quit has not finished by then (see before-quit)
let quitFlushed = false, quitFlushing = false;        // the before-quit flush has run (the parts, friendships, diary and bed are written)
let catstore, catdef, settingsLogic, friendship, updates, backup, catpack;   // ES modules, loaded at start
let catList = { cats: [], problems: [], pairs: {} };
let userRoot;                  // <userData>/cats
let kitReady = false;
let kitErrors = [];
const overlays = new Map();   // display id -> { win, display, ready, covered, cursorKey }
let lastWorld = '';
let activityKey = '';
let lastFrame = null;          // the brain's latest frame (a reference, for the photo booth); null while nothing is drawn
let booth = null;              // the photo booth's handlers (the tray asks it to open the page)
let composited = true;         // false on X11 while no compositing manager runs
let compositorNoted = false;
let noCompositorSince = 0;
let firstRun = false;           // a brand-new profile (no settings.json, no cats folder): the welcome opens once
let openWhenStarted = false;   // a second launch arrived before start-up finished
let started = false;           // true once everything below is running
let pendingUpdate = null;      // the checked release file from the last check (the window never sees its address)
let installing = false;
const COMPOSITOR_GRACE_MS = 10000;   // at login the desktop's compositor may start a little after us

const live = w => !!w && !w.isDestroyed();
// Timers must never throw: an uncaught error in the main process shows a dialog.
const guarded = fn => (...a) => { try { return fn(...a); } catch (err) { console.error('[DesktopPet]', err); } };
const overlayOf = sender => [...overlays.values()].find(o => live(o.win) && o.win.webContents === sender);

function serveApp() {
  protocol.handle('app', req => {
    const file = appFile(req.url, ROOT, userRoot);   // the query (a picture's revision) is ignored
    if (!file) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href).then(async res => {
      if (!file.endsWith('.mjs')) return res;
      return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'text/javascript' } });
    }).catch(() => new Response('Not found', { status: 404 }));
  });
}

/* ---------------- cats ---------------- */

function catRoots() {
  return [
    { dir: path.join(ROOT, 'assets', 'cats'), source: 'starter', urlBase: 'app://pet/assets/cats/' },
    { dir: userRoot, source: 'user', urlBase: 'app://pet/usercats/' },
  ];
}

// How many cuddle pictures each pair has: the brain picks one per cuddle.
const pairCounts = () => Object.fromEntries(Object.entries(catList.pairs || {}).map(([k, p]) => [k, p?.cuddles?.length || 1]));
const catsPayload = () => ({ cats: catList.cats.map(overlayCat), pairs: catList.pairs });
const sendCats = o => { if (live(o.win)) o.win.webContents.send('cats', catsPayload()); };

// A cat missing from settings is shown, unless six already are: each cat that
// wasn't loaded before (`knownIds`) and would be a seventh starts hidden. It
// goes through change(), so the tray, the app window and the brain agree.
async function hideNewCatsPastMax(knownIds) {
  const patch = settingsLogic.hideNewPastMax(settings, catList.cats, knownIds, catdef.MAX_SHOWN);
  if (patch) await change(patch);
  const bonds = settingsLogic.bondsPrunePatch(settings, catList.cats, catList.problems);   // a deleted cat's bonds go (start-up, RELOAD CATS, restore)
  if (bonds) await change(bonds);
  const fade = friendship.bondsFadePatch(settings, Date.now());   // the friendships fade by the time the app was off (start-up, RELOAD CATS)
  if (fade) await change(fade);
}

// The cats' names and folder names are replaced in the log and in diagnostics.
const setLogWords = () => { if (appLog) appLog.setWords(catList.cats.flatMap(c => [c.name, c.id])); };

// Read the cat folders again and hand the result to the brain, overlays and tray.
async function reloadCats() {
  const known = catList.cats.map(c => c.id);
  catList = catstore.loadCats(catRoots());
  setLogWords();
  await hideNewCatsPastMax(known);
  brain.setCats(catList.cats);
  brain.setPairs(pairCounts());
  brain.setSettings(settings);
  for (const o of overlays.values()) sendCats(o);
  lastWorld = '';
  rebuildTray();
  const list = { cats: catList.cats.map(listCat), problems: catList.problems };
  if (live(appWin)) appWin.webContents.send('cats:changed', list);
  return list;
}

function kitDir() {
  const dir = path.join(app.getPath('userData'), 'kit');
  if (!kitReady || kitErrors.length) {
    kitErrors = ensureKit(dir, ROOT, app.isPackaged ? path.join(process.resourcesPath, 'kit') : null).errors;
    for (const e of kitErrors) console.error(`[kit] could not copy ${e}`);
    kitReady = true;
  }
  return dir;
}

/* ---------------- overlays, one per display ---------------- */

function wantedDisplays() {
  const all = screen.getAllDisplays();
  const one = all.find(d => d.id === settings.display);
  return one ? [one] : all;
}

function createOverlay(display) {
  const win = new BrowserWindow({
    ...display.bounds, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, hasShadow: false, alwaysOnTop: true,
    ...(MAC ? { enableLargerThanScreen: true } : {}),   // don't let macOS push the overlay down out of the menu bar
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), backgroundThrottling: false, sandbox: true, contextIsolation: true },
  });
  const o = { win, display, ready: false, covered: false, cursorKey: '', hadContent: true };
  overlays.set(display.id, o);
  win.setAlwaysOnTop(true, 'screen-saver');
  // macOS: on every desktop (Space). Fullscreen apps get a Space of their own, which the cats stay out of.
  if (MAC) win.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true });
  win.setIgnoreMouseEvents(true);
  win.loadURL('app://pet/src/renderer/overlay.html');
  win.once('ready-to-show', () => {
    if (!live(win)) return;
    win.setBounds(o.display.bounds);
    if (process.env.DP_DEBUG) process.stdout.write(`[overlay] display ${JSON.stringify(o.display.bounds)} window ${JSON.stringify(win.getBounds())}\n`);
    updateVisibility(o);
  });
  // Whatever goes wrong in an overlay, clicks must reach the user's windows.
  win.on('unresponsive', () => { if (live(win)) win.setIgnoreMouseEvents(true); });
  // Windows logoff or shutdown: Electron sends no before-quit, so flush the friendships, diary and bed here (best effort).
  win.on('session-end', () => { try { if (behaviours) behaviours.endSession(); } catch { /* the session is ending */ } });
  win.webContents.on('render-process-gone', () => {
    if (!live(win)) return;
    win.setIgnoreMouseEvents(true);
    o.ready = false;
    setTimeout(() => { if (live(win)) win.webContents.reload(); }, 1000);
  });
}

function reconcileOverlays() {
  const wanted = wantedDisplays();
  const ids = new Set(wanted.map(d => d.id));
  for (const [id, o] of overlays) {
    if (!ids.has(id)) { if (live(o.win)) o.win.destroy(); overlays.delete(id); }
  }
  for (const d of wanted) {
    const o = overlays.get(d.id);
    if (!o) createOverlay(d);
    else {
      o.display = d;
      if (live(o.win)) { o.win.setBounds(d.bounds); o.win.webContents.send('origin', { x: d.bounds.x, y: d.bounds.y }); }
    }
  }
  lastWorld = '';
  rebuildTray();
}

function updateVisibility(o) {
  if (!live(o.win)) return;
  const show = !wiring.idle() && !o.covered && composited;
  if (show && !o.win.isVisible()) { o.win.showInactive(); o.win.setAlwaysOnTop(true, 'screen-saver'); }
  else if (!show && o.win.isVisible()) { o.win.setIgnoreMouseEvents(true); o.win.hide(); }
}

/* ---------------- the brain loop ---------------- */

// The tray is rebuilt when what it shows changes (the key includes every part's activity: laser, focus minutes, bed placing, bird).
function refreshTrayIfChanged() {
  const key = `${keyOf(brain)}|snow=${brain.snowSeason()}`;   // the season too: Let it snow turns on and off at Dec 1 and Mar 1 (a calendar read cached for a minute)
  if (key === activityKey) return;
  activityKey = key;
  if (behaviours) behaviours.activityChanged();
  rebuildTray();
}

// The tray tooltip, "DesktopPet: Molly napping, Ciggy playing" (see traytip.js). This is the one place that sets it, and only when the text
// differs from the last (each call redraws the icon on Windows). It is looked at on every tray rebuild and at most once per 2 s from the
// brain loop; while the cats are paused, hidden or presenting it is only the focus text or the app's name (no per-cat work).
let lastTip = null;
function applyTip(text) {
  if (!tray || text === lastTip) return;
  lastTip = text;
  tray.setToolTip(text);
}
const tipCats = () => (wiring.idle() ? [] : [...brain.cats.values()].filter(c => !c.gone && !c.exit && !c.enter)
  .map(c => ({ name: catList.cats.find(x => x.id === c.id)?.name || c.id, state: c.state })));
const tipText = () => (behaviours ? behaviours.tooltip(tipCats()) : 'DesktopPet');
let tipAt = 0;
function refreshTip() {
  const now = Date.now();
  if (now - tipAt < 2000) return;
  tipAt = now;
  applyTip(tipText());
}

// One brain tick and its frames; returns the delay before the next one. The loop that re-arms it lives in
// the loops registry (wiring.js), so it stops while the screen is locked or the PC sleeps.
function brainStep() {
  if (wiring.idle()) {   // paused, presenting, or hidden with every cat gone: nothing to draw
    lastFrame = null;   // no stale picture for the booth
    wiring.syncIdle(false);
    // The brain is not ticked here, so a focus session still ends on time and the tray (its text, "End focus session", the
    // tooltip) does not go stale while the cats are away; a break message that waited for a presentation is shown now.
    if (behaviours) behaviours.step();
    refreshTrayIfChanged();
    applyTip(tipText());   // only the focus text or the app's name here: a string compare
    return wiring.away.snapshot().paused ? IDLE_PAUSED_MS : IDLE_HIDDEN_MS;
  }
  const frame = brain.tick();
  lastFrame = frame;
  if (behaviours) behaviours.step();
  refreshTrayIfChanged();   // what the tray shows (the parts' activities included)
  refreshTip();             // what the cats are doing, at most every 2 s
  // Only screens with something on them get frames, plus one last frame
  // for a screen something just left (so it clears). While a perch is
  // being placed every screen needs frames: they all catch the click.
  // A frame that carries the snow surfaces (or their end: null) goes to every visible screen, with or without a cat on it:
  // it is sent on each change and every few seconds, so a screen that was covered or just created catches up, and the
  // overlay's own revision check makes a repeat free.
  const snowNews = frameCarriesSnow(frame);
  for (const o of overlays.values()) {
    if (!o.ready || !live(o.win) || !o.win.isVisible()) { o.hadContent = true; continue; }
    const touches = frameTouches(frame, o.display.bounds);
    if (touches || o.hadContent || frame.placing || snowNews) o.win.webContents.send('frame', frame);
    o.hadContent = touches || !!frame.placing;
  }
  wiring.syncIdle(false);   // the last cat just left: the windows go
  return frame.rate;
}

/* ---------------- windows, displays, fullscreen ---------------- */

// Physical pixels <-> global DIPs: Electron's own conversion on Windows,
// none on macOS (Quartz already reports points, which are DIPs there),
// worked out from each display's pixel origin and scale elsewhere.
function converter() {
  if (process.platform === 'win32') return { toDip: r => screen.screenToDipRect(null, r), toPhys: r => screen.dipToScreenRect(null, r) };
  if (MAC) return { toDip: r => r, toPhys: r => r };
  const all = screen.getAllDisplays();
  return { toDip: r => physToDip(r, all), toPhys: r => dipToPhys(r, all) };
}

function pump() {
  if (wiring.idle()) return;
  const list = tracker.listWindows();
  const fg = tracker.foreground();
  const rects = list.map(w => w.rectPhys);
  const { toDip, toPhys } = converter();

  const displays = wantedDisplays().map(d => {
    const o = overlays.get(d.id);
    const covered = displayIsCovered(rects, fg ? fg.rectPhys : null, toPhys(d.bounds));
    if (o && o.covered !== covered) { o.covered = covered; updateVisibility(o); }
    return { id: d.id, bounds: d.bounds, work: d.workArea, covered };
  });
  // Global DIPs: each window converted by the display it is on.
  const windows = list.map(w => {
    const r = w.rectPhys;
    const d = toDip({ x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
    return { id: w.id, left: Math.round(d.x), top: Math.round(d.y), right: Math.round(d.x + d.width), bottom: Math.round(d.y + d.height) };
  });
  const world = { windows, displays };
  const key = JSON.stringify(world);
  if (key !== lastWorld) {
    lastWorld = key;
    brain.setWorld(world);
    wiring.kickBrain();   // a resting cat (a cat lying in wait, say) follows a dragged window now, not at her next 250 ms tick
    if (process.env.DP_DEBUG) {
      const top = windows[0] ? ` (top ${windows[0].left},${windows[0].top},${windows[0].right},${windows[0].bottom})` : '';
      process.stdout.write(`[world] ${windows.length} windows${top}, covered: ${displays.filter(d => d.covered).length}\n`);
    }
  }
}

// On X11 see-through windows need a compositing manager: without one every
// overlay would be an opaque black sheet over its screen. So the overlays are
// hidden until one runs, then made again (a window made without one stays
// opaque). Wayland and the other systems always composite. The note about it
// waits until none has run for a while, so a compositor still starting at
// login doesn't bring it up.
function checkCompositing() {
  const on = tracker.compositing ? tracker.compositing() : null;
  if (on === null) return;
  if (on !== composited) {
    composited = on;
    if (process.env.DP_DEBUG) process.stdout.write(`[compositor] ${on ? 'running' : 'none: cats hidden'}\n`);
    if (on) {
      for (const o of overlays.values()) if (live(o.win)) o.win.destroy();
      overlays.clear();
      reconcileOverlays();
      return;
    }
    noCompositorSince = Date.now();
    for (const o of overlays.values()) updateVisibility(o);
  }
  if (!on && !compositorNoted && Date.now() - noCompositorSince >= COMPOSITOR_GRACE_MS) {
    compositorNoted = true;
    dialog.showMessageBox({
      type: 'info', title: 'DesktopPet', buttons: ['OK'],
      message: 'The cats are hidden: your desktop has no compositor running.',
      detail: 'DesktopPet draws the cats in see-through windows, and on X11 those need a compositor. Turn on compositing in your desktop\'s settings (in Xfce: Window Manager Tweaks, then Compositor), or run one such as picom. The cats come back as soon as it is running.',
    }).catch(() => {});
  }
}

// Poll the cursor instead of forwarding mouse events: forwarding installs a
// system-wide mouse hook that wakes the app on every mouse report. Where the
// pointer can't be seen, the overlays never learn it is over a cat, so they
// stay click-through.
function pollCursor() {
  if (wiring.idle()) return;
  const p = tracker.cursorKnown ? screen.getCursorScreenPoint() : null;
  if (p) brain.setCursor(p.x, p.y);
  if (brain.held && tracker.primaryButtonDown() === false) { brain.input({ type: 'release' }); tellWelcome('drop'); }
  if (!p) return;
  for (const o of overlays.values()) {
    if (!o.ready || !live(o.win) || !o.win.isVisible()) continue;
    const b = o.display.bounds;
    const inside = p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
    const pos = inside ? { x: p.x - b.x, y: p.y - b.y } : { x: -1, y: -1 };
    const key = pos.x + ',' + pos.y;
    if (key !== o.cursorKey) { o.cursorKey = key; o.win.webContents.send('cursor', pos); }
  }
}

/* ---------------- settings, tray ---------------- */

async function change(patch) {
  const prev = settings;
  settings = await normalize({ ...settings, ...wiring.withPause(patch), cats: { ...settings.cats, ...(patch.cats || {}) } });
  try { saveSettings(app.getPath('userData'), settings); } catch (err) { console.error('[DesktopPet] could not save settings', err); }
  if (settings.startWithWindows !== prev.startWithWindows) applyLoginItem();
  brain.setSettings(settings);
  if (behaviours) behaviours.settingsChanged(prev);   // the presence loop on or off, the diary switch
  wiring.away.setPaused(!!settings.paused);   // unpausing clears a hide
  wiring.syncMotion();
  if (settings.hideInPresentations !== prev.hideInPresentations) wiring.syncDnd();
  if (settings.display !== prev.display) reconcileOverlays();
  wiring.applyAway(false);   // brain, steering (the K hotkey follows away.stopsSteering), windows, app window, tray
  broadcast();
}

// The setting is still called startWithWindows; on Linux it writes an XDG
// autostart entry (an AppImage registers the AppImage file, not its temporary mount).
function applyLoginItem() {
  const linux = process.platform === 'linux';
  const opts = loginItemOptions({
    enabled: settings.startWithWindows, isPackaged: app.isPackaged, execPath: process.execPath,
    appPath: app.getAppPath(), portableFile: linux ? process.env.APPIMAGE : process.env.PORTABLE_EXECUTABLE_FILE,
  });
  if (MAC) { app.setLoginItemSettings({ openAtLogin: opts.openAtLogin }); return; }
  if (!linux) { app.setLoginItemSettings(opts); return; }
  try { applyAutostart(opts); } catch (err) { console.error('[DesktopPet] could not change start at login', err); }
}

function broadcast() {
  for (const o of overlays.values()) if (live(o.win)) o.win.webContents.send('settings', settings);
  if (live(appWin)) appWin.webContents.send('settings', settings);
}

// What the cats did (petted, put down, ate the treat) goes to the app window while it is open, for the welcome page. Not gated on a setting.
function tellWelcome(type) {
  if (live(appWin)) appWin.webContents.send('welcome:event', { type });
}

function rebuildTray() {
  if (!tray) return;
  const template = menuTemplate(settings, screen.getAllDisplays(), screen.getPrimaryDisplay().id, change, {
    openApp: () => openApp(), takePhoto: () => { openApp(); if (booth) booth.openQueue.request('#/photo', live(appWin) ? appWin : null); }, quit: () => app.quit(), ...brain.activities, tossToy: () => brain.tossToy(), loginLabel: LOGIN_LABEL,
    beginPin: () => brain.beginPin(),
    removePin: () => brain.removePin(), toggleQuiet: () => brain.toggleQuiet(),
    ...(behaviours ? behaviours.trayActions() : {}),   // the laser, focus, bed and perch commands of 1.9.0
    snowSeason: brain.snowSeason(), letItSnow: () => { try { brain.letItSnow(); } catch (err) { console.error('[DesktopPet] let it snow failed', err); } },
    giveTreat: () => { try { brain.giveTreat(); } catch (err) { console.error('[DesktopPet] the treat failed', err); } rebuildTray(); },
    surpriseReady: (() => { try { return brain.surpriseChoices().length > 0; } catch { return false; } })(),   // Play > Surprise me: greyed when no surprise could run now
    surpriseNow: () => { try { brain.surpriseNow(); } catch (err) { console.error('[DesktopPet] the surprise failed', err); } rebuildTray(); },
    steerSupported: !(tracker.kind === 'none' && !tracker.cursorKnown),
    steerables: catList.cats.filter(c => brain.cats.has(c.id)).map(({ id, name }) => ({ id, name })), steering: brain.steering,
    steer: id => { steering.start(id); rebuildTray(); }, stopSteer: () => { steering.stop(); rebuildTray(); },
    away: wiring.awayState(), hideFor: c => wiring.hideFor(c), comeBack: () => wiring.comeBack(), showAnyway: () => wiring.showAnyway(),
    hotkeyLabel: wiring.hotkeyLabel, presentingSupported: wiring.presentingSupported,
  }, catList.cats, catdef.MAX_SHOWN);
  tray.setContextMenu(Menu.buildFromTemplate(template));
  applyTip(tipText());   // "Focus: 12 min left" while a session runs, else what the cats are doing
}

/* ---------------- the app window ---------------- */

const APP_URL = 'app://pet/src/renderer/app/index.html';

function openApp() {
  wiring.wake();   // real input: someone is here
  if (process.env.DP_DEBUG) process.stdout.write('[app] window opened\n');
  if (MAC) app.focus({ steal: true });   // a menu bar app is never frontmost on its own
  if (live(appWin)) { raiseWindow(appWin, process.platform); return; }
  appWin = new BrowserWindow({
    width: 920, height: 640, minWidth: 760, minHeight: 560, useContentSize: true, show: false, title: 'DesktopPet',
    backgroundColor: '#1f1d33', autoHideMenuBar: true, icon: path.join(ROOT, 'assets', 'icons', 'app.png'),
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  const win = appWin;
  // The window only ever shows its own pages; links elsewhere go nowhere.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(APP_URL)) e.preventDefault(); });
  win.webContents.on('did-finish-load', guarded(sendStatus));
  win.on('show', guarded(sendStatus));
  win.on('restore', guarded(sendStatus));
  win.loadURL(APP_URL + '#/cats');
  win.show();   // at once, in the dark backgroundColor, so a click is answered before the page has painted
  let movedOn = false;   // the window had focus and lost it since it opened: do not pull it back at ready-to-show
  win.once('blur', () => { movedOn = true; });
  win.once('ready-to-show', () => { if (live(win)) raiseUnlessMovedOn(win, process.platform, movedOn); });
  win.on('session-end', () => { try { if (behaviours) behaviours.endSession(); } catch { /* the session is ending */ } });
  win.on('closed', () => {
    if (appWin === win) appWin = null;
    wiring.setStatus(false);
  });
  wiring.setStatus(true);   // the one-second status timer: registered with the loops, so it stops while locked
}

// What each cat out on the desktop is doing, for the Cats page: her brain
// state and the display she is on (counted from 1, in getAllDisplays order).
function catStatus() {
  const all = screen.getAllDisplays();
  const out = {};
  for (const c of brain.cats.values()) {
    const d = screen.getDisplayNearestPoint({ x: Math.round(c.x), y: Math.round(c.y) - 1 });
    out[c.id] = { state: c.state, screen: all.findIndex(x => x.id === d.id) + 1 };
  }
  return out;
}

// Only while someone can see the window.
function sendStatus() {
  if (live(appWin) && appWin.isVisible() && !appWin.isMinimized()) appWin.webContents.send('cats:status', catStatus());
}

function start() {
  // Help, backup, the away:* channels and every channel below answer the app window only.
  const fromApp = e => live(appWin) && e.sender === appWin.webContents;
  const appIpc = appOnly(ipcMain, fromApp);
  ipcMain.on('pet:ready', e => {
    const o = overlayOf(e.sender);
    if (!o) return;
    o.ready = true; o.cursorKey = '';
    sendCats(o);
    o.win.webContents.send('settings', settings);
    o.win.webContents.send('origin', { x: o.display.bounds.x, y: o.display.bounds.y });
    updateVisibility(o);
  });
  ipcMain.on('pet:clickthrough', (e, ignore) => {
    const o = overlayOf(e.sender);
    if (o) o.win.setIgnoreMouseEvents(!!ignore);
  });
  ipcMain.on('pet:input', guarded((_e, ev) => {
    const clean = cleanPetInput(ev);
    if (!clean) return;
    const wasHeld = !!brain.held;
    brain.input(clean);
    const t = welcomeTellFor(clean, wasHeld);
    if (t) tellWelcome(t);
  }));
  appIpc.handle('settings:get', () => settings);
  appIpc.handle('settings:set', async (_e, patch) => { await change(patch || {}); return settings; });
  appIpc.handle('settings:displays', () => {
    const pid = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map(d => ({ id: d.id, label: displayLabel(d, pid) }));
  });

  // Updates: one GET to GitHub, only when the user clicks the button; the
  // download only when they click Download and install. Main never opens any
  // other URL for this.
  appIpc.handle('app:version', () => app.getVersion());
  // The welcome page asks whether cats can be touched here (not where the pointer is unknown: Wayland) and which system this is.
  appIpc.handle('welcome:info', () => ({ canTouch: tracker.cursorKnown !== false, platform: process.platform }));
  appIpc.handle('updates:check', async () => {
    const feed = updates.updateFeed(process.env.DP_UPDATE_FEED);
    let why = 'no answer';
    const fetch = async (url, opts) => {
      try {
        const res = await net.fetch(url, opts);
        why = res.ok ? 'an answer that is not a release' : `HTTP ${res.status}`;
        return res;
      } catch (err) { why = (err && err.message) || String(err); throw err; }
    };
    if (process.env.DP_DEBUG) process.stdout.write(`[update] checking ${feed.latestUrl}\n`);
    const result = await updates.checkForUpdate({ fetch, version: app.getVersion(), kind: UPDATE_KIND, feed });
    if (result.status === 'error') console.error(`[DesktopPet] update check failed: ${why}`);
    if (!installing) pendingUpdate = result.asset || null;   // an install under way keeps its file
    return { status: result.status, current: result.current, latest: result.latest, canInstall: !!pendingUpdate, how: updater.howFor(UPDATE_KIND) };
  });
  appIpc.handle('updates:install', async e => {
    if (!live(appWin) || e.sender !== appWin.webContents) return { status: 'error', reason: 'install' };   // the app window only
    if (installing) return { status: 'error', reason: 'busy' };
    const asset = pendingUpdate;
    if (!asset) return { status: 'error', reason: 'install' };
    installing = true;
    let last = 0, restarting = false;
    const tell = msg => { if (!e.sender.isDestroyed()) e.sender.send('updates:progress', msg); };
    try {
      const file = await updater.download(asset, {
        fetch: (url, opts) => net.fetch(url, opts), dir: path.join(app.getPath('userData'), 'updates'),
        onProgress: (received, total) => {
          const now = Date.now();
          if (now - last < 200 && received < total) return;
          last = now;
          tell({ received, total });
        },
      });
      tell({ phase: 'installing' });
      const outcome = await updater.install(UPDATE_KIND, file, {
        pid: process.pid, execPath: process.execPath, env: process.env, sha256: asset.sha256,
        openPath: p => shell.openPath(p), showItemInFolder: p => shell.showItemInFolder(p),
      });
      if (process.env.DP_DEBUG) process.stdout.write(`[update] ${asset.name}: ${outcome.status}${outcome.how ? ' ' + outcome.how : ''}\n`);
      if (outcome.status === 'restarting') {
        restarting = true;   // stays "installing" until the app is gone
        setTimeout(() => app.quit(), 500);   // the answer reaches the window first
      }
      return outcome;
    } catch (err) {
      console.error('[DesktopPet] update failed:', err && err.message);
      return { status: 'error', reason: (err && err.reason) || 'install' };
    } finally {
      if (!restarting) installing = false;
    }
  });
  appIpc.handle('updates:openPage', async () => { await shell.openExternal(updates.DOWNLOAD_PAGE); });

  appIpc.handle('cats:list', () => ({ cats: catList.cats.map(listCat), problems: catList.problems }));
  appIpc.handle('cats:reload', () => reloadCats());
  appIpc.handle('cats:saveUser', async (_e, def) => {
    const { id } = catstore.saveUserCat(userRoot, def || {}, catList.cats.map(c => c.id));
    await reloadCats();
    return { id };
  });
  appIpc.handle('cats:updateUser', (_e, id, patch) => { catstore.updateUserCat(userRoot, id, patch); return reloadCats(); });
  appIpc.handle('cats:removeUser', async (_e, id) => {
    catstore.removeUserCat(userRoot, id);
    if (settings.cats && id in settings.cats) { const { [id]: _drop, ...rest } = settings.cats; settings = { ...settings, cats: rest }; await change({}); }
    return reloadCats();
  });
  appIpc.handle('cats:openFolder', async (_e, id) => {
    const cat = catList.cats.find(c => c.id === id);
    if (!cat) throw new Error(`no such cat: ${id}`);
    const err = await shell.openPath(cat.dir);
    if (err) throw new Error(err);
  });
  // With `id` (a loaded user cat) the prompt adds photos to that cat's folder;
  // without, it names a new folder for the cat.
  appIpc.handle('cats:prompt', (_e, { name, photosDir, id } = {}) => {
    if (typeof name !== 'string' || typeof photosDir !== 'string' || !name.trim() || !photosDir.trim()) throw new Error('a name and a photo folder are needed');
    if (id != null && typeof id !== 'string') throw new Error('bad cat id');
    const catDir = catstore.promptCatDir(userRoot, { name, id }, catList.cats);
    const dir = kitDir();
    const out = { text: catstore.buildPrompt({ name, photosDir, catDir, guidePath: path.join(dir, 'ADD_A_CAT.md') }), catDir, kitDir: dir };
    if (kitErrors.length) out.warning = `Some kit files could not be copied (${kitErrors.join('; ')}), so your assistant may see old or missing files in ${dir}.`;
    return out;
  });
  appIpc.handle('cats:pickFolder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  });

  // Help, backup and the away:* channels. Every one of them answers the app window only.
  const osPrefersReducedMotion = () => { try { return !!systemPreferences.getAnimationSettings().prefersReducedMotion; } catch { return false; } };
  const facts = () => ({
    version: app.getVersion(), platform: process.platform, osVersion: typeof os.version === 'function' ? os.version() : os.release(), arch: process.arch,
    sessionType: process.platform === 'linux' ? (process.env.XDG_SESSION_TYPE || 'unknown') : process.platform === 'win32' ? 'Windows' : 'macOS',
    trackerKind: tracker.kind,
    displays: screen.getAllDisplays().map(d => ({ width: d.size.width, height: d.size.height, scale: d.scaleFactor })),
    settings, catCount: catList.cats.length, shownCount: catList.cats.filter(c => settingsLogic.isShown(settings, c.id)).length,
    reducedMotionOS: osPrefersReducedMotion(), catWords: catList.cats.flatMap(c => [c.name, c.id]),
  });
  // Settings REPLACE here (restore, reset): the per-cat entries not in `next` go away, then the usual change().
  const replaceSettings = async next => {
    if (behaviours) behaviours.resetBonds();   // friendships still waiting to be saved must not overwrite the restored ones
    settings = { ...settings, cats: {} };
    await change({ ...next, bondsAt: Date.now() });   // a restore means "as it was": the friendships are stamped now, not faded by the backup's age
    await hideNewCatsPastMax([]);
  };
  // A second launch in the first moments (before start-up finished) opens the window once start-up is done.
  app.on('second-instance', () => { if (started) openApp(); else openWhenStarted = true; });
  // macOS starts no second instance: opening the app again from Finder or Launchpad reopens this one.
  app.on('activate', () => { if (started) openApp(); });
  app.on('window-all-closed', e => e.preventDefault());

  app.whenReady().then(async () => {
    settings = await loadSettings(app.getPath('userData'));
    const { createBrain } = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'logic', 'brain.mjs')).href);
    catdef = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'logic', 'catdef.mjs')).href);
    catstore = await import(pathToFileURL(path.join(ROOT, 'src', 'main', 'catstore.mjs')).href);
    settingsLogic = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'logic', 'settings.mjs')).href);
    friendship = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'logic', 'friendship.mjs')).href);
    updates = await import(pathToFileURL(path.join(ROOT, 'src', 'renderer', 'logic', 'updates.mjs')).href);
    backup = await import(pathToFileURL(path.join(ROOT, 'src', 'main', 'backup.mjs')).href);
    catpack = await import(pathToFileURL(path.join(ROOT, 'src', 'main', 'catpack.mjs')).href);
    // A small local log of warnings and errors (never sent anywhere): it feeds "Copy diagnostics".
    appLog = createLog({ dir: path.join(app.getPath('userData'), 'logs') });
    tee(appLog);
    updater.cleanDownloads(path.join(app.getPath('userData'), 'updates'));
    userRoot = path.join(app.getPath('userData'), 'cats');
    firstRun = isFirstRun(app.getPath('userData'));
    fs.mkdirSync(userRoot, { recursive: true });
    // A restore that was cut off part-way is put right before any cat is read.
    try { backup.recoverRestore(app.getPath('userData'), userRoot, fs); backup.cleanStaging(app.getPath('userData'), fs); } catch (err) { console.error('[DesktopPet] restore recovery failed', err); }
    try { catpack.cleanImports(app.getPath('userData'), fs); } catch (err) { console.error('[DesktopPet] import cleanup failed', err); }
    catList = catstore.loadCats(catRoots());
    setLogWords();
    if (process.env.DP_DEBUG) {
      process.stdout.write(`[cats] ${catList.cats.map(c => c.id).join(' ')}\n`);
      for (const p of catList.problems) process.stdout.write(`[cats] problem ${p.id}: ${p.errors.join('; ')}\n`);
    }
    // The wiring owns the away model, the loops, the governor, the presentation poll and the hide hotkey.
    // The brain's clock leaves frozen time out; quiet time runs on the wall clock.
    wiring = createWiring({
      powerMonitor, globalShortcut, onQuit: fn => app.on('will-quit', fn),
      getBrain: () => brain, getSteering: () => steering, getSettings: () => settings, change, tracker,
      refreshWindows: () => { for (const o of overlays.values()) updateVisibility(o); },
      refreshWorld: () => { lastWorld = ''; guarded(pump)(); },
      broadcastAway: state => { if (live(appWin)) appWin.webContents.send('away', state); },
      sendStatus: guarded(sendStatus), rebuildTray,
      brainStep, motion: { osPrefersReduced: osPrefersReducedMotion, motionReduced: (...a) => settingsLogic.motionReduced(...a) },
      log: (...a) => console.error('[DesktopPet]', ...a), platform: process.platform,
    });
    brain = createBrain({ cats: catList.cats, now: wiring.brainNow, wall: () => Date.now() / 1000 });
    brain.setPairs(pairCounts());
    brain.setSettings(settings);
    // The start hotkey: the shown cat nearest the pointer, or stop. Taken by another app: logged once, the tray still works.
    steering = createSteering({
      globalShortcut, tracker, brain,
      hotkey: { accelerator: HOTKEY, onPress: () => {
        const p = screen.getCursorScreenPoint();
        steering.toggleNearest(p, [...brain.cats.values()].map(c => ({ id: c.id, x: c.x, y: c.y })));
        rebuildTray();
      } },
      beforeStart: () => behaviours?.endPlacing?.(),   // a bed placement holds Escape, which steering needs; read lazily, behaviours attach later
      warn: msg => console.error('[DesktopPet]', msg),
    });
    app.on('will-quit', () => steering.setPaused(true));
    wiring.init();   // restores pause only; hide, presenting and locked are never restored
    registerHelp({
      ipcMain, fromApp, dialog, clipboard, fsApi: fs, parentWindow: () => (live(appWin) ? appWin : undefined),
      getSettings: () => settings, replaceSettings, reloadCats, getCatIds: () => catList.cats.map(c => c.id), facts,
      userRoot, userData: app.getPath('userData'), appVersion: app.getVersion(), appLog, away: wiring.away, loginLabel: LOGIN_LABEL,
    });
    // More cats: the ready-made cats the Add page adopts. The module is ESM, so it is imported here like catstore.
    const stockcats = await import(pathToFileURL(path.join(ROOT, 'src', 'main', 'stockcats.mjs')).href);
    stockcats.registerStock({
      ipcMain, fromApp, stockRoot: path.join(ROOT, 'assets', 'stock-cats'), userRoot,
      getCatIds: () => catList.cats.map(c => c.id), reloadCats,
    });
    // Cat files (.deskycat): export a user cat through a save dialog, or add one from the bytes of a file. `out` is read
    // after reloadCats(), which is where hideNewCatsPastMax hides a new cat past the sixth.
    catpack.registerPacks({
      ipcMain, fromApp, dialog, parentWindow: () => (live(appWin) ? appWin : undefined),
      userRoot, userData: app.getPath('userData'), appVersion: app.getVersion(),
      getCatIds: () => catList.cats.map(c => c.id), reloadCats, isShown: id => settingsLogic.isShown(settings, id),
    });
    // The photo booth: the cats' own picture. Every channel (and app:getOpen) answers the app window only.
    booth = registerBooth({
      ipcMain, fromApp, dialog, clipboard, nativeImage, app, fsApi: fs, parentWindow: () => (live(appWin) ? appWin : undefined),
      getFrame: () => lastFrame, getState: () => ({ cats: catsPayload().cats, pairs: catList.pairs, settings }),
    });
    // Cut out a photo pose in the app: the PNG arrives as bytes and main validates it (catstore.addPhotoPose).
    registerPhotoPose({ ipcMain, fromApp, userRoot, reloadCats, addPhotoPose: catstore.addPhotoPose });
    // The 1.9.0 Behaviours: friendships, presence, diary, bed, laser, focus. It is an ES module like the other main-side .mjs files.
    // If it cannot be attached, the app runs without the 1.9.0 wiring (logged) instead of not starting at all.
    try {
      bw = await import(pathToFileURL(path.join(ROOT, 'src', 'main', 'behaviourwiring.mjs')).href);
      behaviours = bw.attachBehaviours({
        brain, loops: wiring.loops, getSettings: () => settings, change, userData: app.getPath('userData'),
        ipcMain, fromApp, globalShortcut, Notification, powerMonitor,
        systemIdle: () => powerMonitor.getSystemIdleTime(),   // the PC's idle time is read here and nowhere else
        pointer: () => (tracker.cursorKnown ? screen.getCursorScreenPoint() : null),
        idle: () => wiring.idle(),
        presenting: () => { const s = wiring.away.snapshot(); return !!s.reasons.presenting && !s.override; },
        rebuildTray, log: (...a) => console.warn('[DesktopPet]', ...a),
      });
      behaviours.start();
    } catch (err) { behaviours = null; bw = null; console.error('[DesktopPet] the Behaviours could not start; running without them', err); }
    // "Give them a treat" from the app window (the welcome's button): { ok, why } with why one of paused / away / calm / laser / nocats / held / out.
    appIpc.handle('treat:give', () => { let res; try { res = brain.giveTreat(); } catch (err) { console.error('[DesktopPet] the treat failed', err); res = { ok: false, why: 'error' }; } rebuildTray(); return res; });
    wiring.registerHotkey();   // Ctrl+Alt+H; the tray names it only when it registered
    await hideNewCatsPastMax([]);   // none known yet: the first six shown stay out, the ones the brain picks
    serveApp();
    // macOS: no Dock icon (the packaged app also says so in Info.plist), and a
    // black-and-clear template icon that the menu bar tints for light or dark.
    if (MAC) app.dock?.hide();
    tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'icons', MAC ? 'trayTemplate.png' : 'tray.png')));
    applyTip('DesktopPet');
    // Windows: a left or double click opens the app window and a right click shows the menu (Electron does that itself, so 'right-click'
    // never fires there). macOS and Linux: a click shows the menu by itself; here it only wakes the pets.
    wireTrayClicks(tray, { platform: process.platform, openApp, wake: () => wiring.wake() });
    if (process.env.DP_DEBUG) process.stdout.write(`[track] ${tracker.kind}\n`);
    guarded(checkCompositing)();
    reconcileOverlays();
    if (settings.startWithWindows) applyLoginItem();   // keep the registered path current
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, guarded(reconcileOverlays));
    guarded(pump)();
    // Every timer goes through the loops registry so that all of them stop while the screen is locked or the PC sleeps.
    wiring.addLoops({
      pump: guarded(pump), pollCursor: guarded(pollCursor),
      checkCompositing: tracker.compositing ? guarded(checkCompositing) : null,
      keepOnTop: guarded(() => { for (const o of overlays.values()) if (live(o.win) && o.win.isVisible()) o.win.setAlwaysOnTop(true, 'screen-saver'); }),
      // DP_DEBUG=1: print where each cat is every 2 s (for diagnosing behaviour on a real desktop).
      debugDump: process.env.DP_DEBUG ? () => {
        const line = [...brain.cats.values()].map(c => `${c.id}:${c.state}@${Math.round(c.x)},${Math.round(c.y)}/${c.surface.type}${c.surface.id ?? ''}`).join('  ');
        process.stdout.write(`[pets] ${new Date().toISOString().slice(11, 19)} ${line}\n`);
      } : null,
    }, { trackMs: TRACK_MS, cursorMs: CURSOR_MS });
    wiring.begin();   // the presentation poll, every loop (the brain's included) and the lock watchdog
    // Quit waits (a few seconds at most) for the parts to flush and for the friendships, the diary and the bed to be written.
    app.on('before-quit', e => {
      if (quitFlushed) return;
      e.preventDefault();
      if (quitFlushing) return;
      quitFlushing = true;
      // Every quit arms the exit timer below, and a normal quit (tray, update, Windows) has ended long before it fires. It is
      // for a quit that began with SIGTERM (Linux and macOS: logout, shutdown, `kill`): held here, its second app.quit() closes
      // the windows but never reaches will-quit. The flush has finished or used up its wait by then (a write it cut short
      // leaves the previous file: each is a temporary file and a rename), so the app exits.
      const done = () => { quitFlushed = true; app.quit(); setTimeout(() => app.exit(0), QUIT_EXIT_MS); };
      const flush = (() => { try { return behaviours ? behaviours.beforeQuit() : null; } catch (err) { console.error('[DesktopPet] quit flush failed', err); return null; } })();
      Promise.race([flush, new Promise(res => setTimeout(res, (bw && bw.QUIT_WAIT_MS) || 3000))]).then(done, done);
    });
    app.on('will-quit', () => { if (!quitFlushed && !behaviours?.ended) finishBrain(brain, m => console.warn(m)); wiring.shutdown(); });   // a failed flush still lets the parts finish
    started = true;
    // The treat's end tells the welcome (only 'eaten' counts); the page ignores it unless it is open. Rare and tiny, so not gated on a setting.
    try { const treat = brain.part('treat'); if (treat) treat.listen(ev => { if (ev && ev.type === 'eaten') tellWelcome('treat'); }); } catch (err) { console.error('[DesktopPet] the welcome cannot hear the treat', err); }
    if (firstRun) { firstRun = false; openApp(); if (booth) booth.openQueue.request('#/welcome', live(appWin) ? appWin : null); }
    if (openWhenStarted) { openWhenStarted = false; openApp(); }
  });
}

// A second launch just opens the app window of the one already running.
if (app.requestSingleInstanceLock()) start();
else app.quit();
