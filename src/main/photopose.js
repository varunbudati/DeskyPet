// The cut-out page's IPC handler, as a factory so a test can use a fake ipcMain
// (like booth.js and help.js). The picture arrives as PNG bytes from the app
// window; main checks every field and the PNG itself (catstore.addPhotoPose),
// builds the path from the validated name inside that user cat's own folder, and
// never opens a path that came from the renderer.
// The handler first asks `fromApp(e)` (the sender must be the app window, never an overlay).
'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const NOT_ALLOWED = Object.freeze({ ok: false, why: 'not allowed' });
const CHANNELS = ['cats:addPhotoPose'];

// deps:
//   ipcMain, fromApp(e) -> bool, userRoot, reloadCats() -> Promise
//   addPhotoPose(userRoot, id, req) -> { ok, pose } | { ok: false, why }   (catstore's; loaded from catstore.mjs when not given)
// Returns { channels }.
function registerPhotoPose({ ipcMain, fromApp, userRoot, reloadCats, addPhotoPose }) {
  let add = addPhotoPose;
  const load = async () => (add || (add = (await import(pathToFileURL(path.join(__dirname, 'catstore.mjs')).href)).addPhotoPose));
  ipcMain.handle('cats:addPhotoPose', async (e, id, req) => {
    if (!fromApp(e)) return NOT_ALLOWED;
    if (typeof id !== 'string' || req === null || typeof req !== 'object' || Array.isArray(req)) return { ok: false, why: 'bad request' };
    // Only the five fields are passed on: nothing else the window sends (a path, say) goes any further.
    const { name, png, height, facing, states } = req;
    const r = (await load())(userRoot, id, { name, png, height, facing, states });
    if (r.ok) { try { await reloadCats(); } catch { /* the pose is saved; the cat list catches up on the next reload */ } }
    return r;
  });
  return { channels: CHANNELS };
}

module.exports = { registerPhotoPose, CHANNELS, NOT_ALLOWED };
