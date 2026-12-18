// Bring a window to the front. Windows can refuse the foreground to a window that asks for it, so when focus() did not take, a brief
// always-on-top nudge makes it stick. The nudge always ends with setAlwaysOnTop(false), even if focus throws.
'use strict';

function raiseWindow(win, platform) {
  if (win.isMinimized()) win.restore();
  win.show(); win.moveTop(); win.focus();
  if (platform === 'win32' && !win.isFocused()) {
    win.setAlwaysOnTop(true);
    try { win.focus(); } finally { win.setAlwaysOnTop(false); }
  }
}

// The late raise at ready-to-show: skipped when the user has moved on, that is, the window had focus and lost it (a blur) since openApp.
// A window that never got focus (Windows refused it) is not "moved on": that is exactly the case the late raise is for.
function raiseUnlessMovedOn(win, platform, movedOn) {
  if (movedOn) return false;
  raiseWindow(win, platform); return true;
}

module.exports = { raiseWindow, raiseUnlessMovedOn };
