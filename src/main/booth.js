// The photo booth's IPC handlers, as a factory so they can be tested with a fake
// ipcMain (like help.js). The picture is made of the cats alone: nothing here
// captures a screen or a window. Main only hands the app window the cats' own
// state, shows the save dialog and writes the clipboard.
// EVERY handler first asks `fromApp(e)` (the sender must be the app window,
// never an overlay) and does nothing else for any other sender.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const NOT_ALLOWED = Object.freeze({ status: 'error', reason: 'not allowed' });
const CHANNELS = ['photo:state', 'photo:save', 'photo:copy', 'app:getOpen'];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_SIDE = 4096;                 // no preset is near this; a header above it is refused before any decode
const MAX_PIXELS = 4096 * 2304;        // 1200x630 and 1080x1080 are about 1 million
const OPEN_HASH = /^#\/[a-z]+$/;       // only fixed page hashes are ever sent to the app window

const two = n => String(n).padStart(2, '0');
const photoFileName = (now = new Date()) => `desktoppet-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.png`;

// Reads the width and height a PNG declares in its IHDR chunk (right after the signature).
function declaredSize(b) {
  if (b.length < 33 || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// The bytes of a picture the app window made, or an error. Checks the signature, the size, and the
// dimensions the header declares BEFORE anything decodes it (a tiny PNG can declare a huge picture).
function pngBytes(bytes) {
  const ok = bytes instanceof Uint8Array || Buffer.isBuffer(bytes);
  const b = ok ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.alloc(0);
  if (b.length < 33 || !b.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
  if (b.length > MAX_BYTES) throw new Error('too big');
  const d = declaredSize(b);
  if (!d || !d.width || !d.height || d.width > MAX_SIDE || d.height > MAX_SIDE || d.width * d.height > MAX_PIXELS) throw new Error('picture dimensions too large');
  return b;
}

// The page the app window is asked to show. A hash goes out at once when the window has loaded;
// while it is still loading (or not yet listening) it is kept, and the page pulls it on start
// (`app:getOpen`) exactly once. Anything but a fixed '#/page' hash is ignored.
function createOpenQueue() {
  let pending = null;
  return {
    request(hash, win) {
      if (typeof hash !== 'string' || !OPEN_HASH.test(hash)) return false;
      const wc = win && win.webContents;
      if (wc && !wc.isLoading()) { pending = null; wc.send('app:open', hash); } else pending = hash;
      return true;
    },
    take() { const h = pending; pending = null; return h; },
  };
}

// deps:
//   ipcMain, fromApp(e) -> bool, dialog, clipboard, nativeImage, app (getPath), fsApi (default fs)
//   getFrame() -> the brain's latest frame, or null while paused   (kept by main: a reference, no copy)
//   getState() -> { cats, pairs, settings }                         (catsPayload().cats, catList.pairs, settings)
//   parentWindow() -> BrowserWindow | undefined                     (dialog parent)
// Returns { channels, openQueue }; main calls `openQueue.request('#/photo', appWin)` after showing the window.
function registerBooth(deps) {
  const { ipcMain, fromApp, dialog, clipboard, nativeImage, app, fsApi = fs, parentWindow = () => undefined, getFrame, getState } = deps;
  const openQueue = createOpenQueue();
  let visibleCats = null;
  const ready = import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'logic', 'booth.mjs')).href).then(m => { visibleCats = m.visibleCats; });

  const handle = (channel, denied, fn) => ipcMain.handle(channel, async (e, ...args) => {
    if (!fromApp(e)) return denied;
    try { return await fn(...args); } catch { return { status: 'error', reason: 'failed' }; }
  });

  handle('photo:state', null, async () => {
    await ready;
    const frame = getFrame(), state = getState();
    if (!frame || !state || !Array.isArray(frame.cats)) return null;
    const cats = visibleCats(frame.cats, state.settings);
    if (!cats.length) return null;
    return { frame: { cats, cushion: frame.cushion ?? null, placing: !!frame.placing, pairPicks: frame.pairPicks || {} }, cats: state.cats, pairs: state.pairs, settings: state.settings };
  });

  handle('photo:save', { status: 'canceled' }, async bytes => {
    const png = pngBytes(bytes);
    const r = await dialog.showSaveDialog(parentWindow(), {
      title: 'Save the photo', defaultPath: path.join(app.getPath('pictures'), photoFileName()),
      filters: [{ name: 'PNG picture', extensions: ['png'] }],
    });
    if (r.canceled || !r.filePath) return { status: 'canceled' };
    await fsApi.promises.writeFile(r.filePath.toLowerCase().endsWith('.png') ? r.filePath : r.filePath + '.png', png);
    return { status: 'saved' };
  });

  handle('photo:copy', { status: 'canceled' }, async bytes => {
    const img = nativeImage.createFromBuffer(pngBytes(bytes));
    if (img.isEmpty()) return { status: 'error', reason: 'empty picture' };
    const { width, height } = img.getSize();   // checked again after the decode, before the clipboard
    if (!(width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE)) return { status: 'error', reason: 'picture dimensions too large' };
    clipboard.writeImage(img);
    return { status: 'copied' };
  });

  handle('app:getOpen', null, () => openQueue.take());

  return { channels: CHANNELS, openQueue, ready };
}

module.exports = { registerBooth, createOpenQueue, pngBytes, photoFileName, CHANNELS, NOT_ALLOWED };
