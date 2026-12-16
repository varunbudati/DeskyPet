// Child process for test/mainsmoke.test.mjs: loads src/main/main.js against a stubbed `electron` module, runs the app-ready
// callback to the end and prints one JSON line (what started, what was registered, what was logged). Nothing here is real Electron.
'use strict';
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-smoke-'));
const seen = { handles: [], appOn: [], logs: [], shortcuts: [] };
const handlers = {};
let ready, quits = 0, exitCode = null;

// A stand-in that accepts any call, property or construction and hands back another stand-in (never a thenable).
function stub(name = 'stub') {
  const fn = function () { return stub(name + '()'); };
  return new Proxy(fn, {
    get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => name : k === 'isDestroyed' ? () => false : k === 'isVisible' ? () => false : stub(name + '.' + String(k))),
    apply: () => stub(name + '()'),
    construct: () => stub('new ' + name),
  });
}

// A real object whose missing members are stand-ins.
function withStubs(name, real) {
  return new Proxy(real, { get: (t, k) => (k in t ? t[k] : k === 'then' ? undefined : stub(name + '.' + String(k))) });
}

const display = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1, size: { width: 1920, height: 1080 } };
const electron = {
  app: withStubs('app', {
    isPackaged: false,
    requestSingleInstanceLock: () => true,
    whenReady: () => ({ then: cb => { ready = cb; return Promise.resolve(); } }),
    getPath: () => userData, getVersion: () => '0.0.0', getLoginItemSettings: () => ({}),
    on: (ev, fn) => { seen.appOn.push(ev); (handlers[ev] ||= []).push(fn); },
    quit: () => { quits++; }, exit: code => { exitCode = code; },
    commandLine: { appendSwitch() {} },
  }),
  ipcMain: { handle: ch => { seen.handles.push(ch); }, on() {}, removeHandler() {} },
  globalShortcut: { register: k => { seen.shortcuts.push(k); return true; }, unregister() {}, unregisterAll() {}, isRegistered: () => false },
  screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getCursorScreenPoint: () => ({ x: 10, y: 10 }), on() {} },
  powerMonitor: { on() {}, getSystemIdleTime: () => 0 },
  Notification: class { constructor() {} show() {} on() {} static isSupported() { return true; } },
  protocol: { registerSchemesAsPrivileged() {}, handle() {} },
  systemPreferences: { on() {}, getAnimationSettings: () => ({ prefersReducedMotion: false }) },
  nativeImage: { createFromPath: () => stub('image') },
  Tray: class { setToolTip() {} on() {} setContextMenu() {} popUpContextMenu() {} },
  Menu: { buildFromTemplate: t => ({ items: t }), setApplicationMenu() {} },
  BrowserWindow: class {
    constructor() { this.webContents = stub('webContents'); }
    isDestroyed() { return false; } isVisible() { return false; } once() {} on() {} loadURL() {}
    setAlwaysOnTop() {} setIgnoreMouseEvents() {} setBounds() {} showInactive() {} hide() {} destroy() {}
    getBounds() { return display.bounds; } setVisibleOnAllWorkspaces() {}
  },
  net: stub('net'), shell: stub('shell'), dialog: stub('dialog'), clipboard: stub('clipboard'),
};

const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return electron;
  return realLoad.call(this, request, ...rest);
};
for (const lvl of ['error', 'warn']) console[lvl] = (...a) => { seen.logs.push(a.map(x => (x && x.stack) || String(x)).join(' ')); };

(async () => {
  let error = null;
  try {
    require('../../src/main/main.js');
    if (!ready) throw new Error('app.whenReady was never used');
    await ready();
    // SMOKE_QUIT=1: quit the way a SIGTERM does on Linux, where the held quit closes the windows but will-quit never comes.
    if (process.env.SMOKE_QUIT) {
      const emit = ev => { let prevented = false; for (const fn of handlers[ev] || []) fn({ preventDefault() { prevented = true; } }); return prevented; };
      const q = seen.quitRun = { firstPrevented: emit('before-quit') };
      for (const t0 = Date.now(); quits === 0 && Date.now() - t0 < 5000;) await new Promise(r => setTimeout(r, 20));
      q.quitCalls = quits;
      q.secondPrevented = emit('before-quit');
      q.exitAtOnce = exitCode;
      await new Promise(r => setTimeout(r, 2600));
      q.exitCode = exitCode;
    }
  } catch (err) { error = String((err && err.stack) || err); }
  process.stdout.write('SMOKE ' + JSON.stringify({ error, ...seen }) + '\n');
  fs.rmSync(userData, { recursive: true, force: true });
  process.exit(0);
})();
