// An ipcMain look-alike whose `handle` answers the app window only: any other sender (an overlay)
// gets `null` and the handler never runs. Overlays talk to main through ipcMain.on channels
// (pet:ready, pet:clickthrough, pet:input), never through these.
'use strict';
function appOnly(ipcMain, fromApp) {
  return { handle: (channel, fn) => ipcMain.handle(channel, (e, ...args) => (fromApp(e) ? fn(e, ...args) : null)) };
}
module.exports = { appOnly };
