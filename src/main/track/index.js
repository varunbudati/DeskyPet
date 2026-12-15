// Picks how DesktopPet sees the desktop. Every tracker has the same shape:
//   kind                'win32', 'x11', 'mac' or 'none'
//   cursorKnown         can screen.getCursorScreenPoint() see the pointer anywhere?
//   listWindows()       the visible app windows, top of the z-order first, as
//                       [{ id, rectPhys: { left, top, right, bottom } }] in physical pixels
//   foreground()        the focused window as { id, rectPhys }, or null
//   primaryButtonDown() is the primary mouse button held: true, false, or null
//                       when this system can't tell
//   keysDown()          the steering keys now held, as a Set of 'left' 'right' 'up' 'down'
//                       'shift' 'space' 's' 'l' 'z' 'esc', or null when this system can't tell
//   notificationState() (optional, Windows) the system's QUERY_USER_NOTIFICATION_STATE
//                       number, or null when unreadable. The key is ABSENT when the
//                       binding could not load, so callers test for its existence.
//   compositing()       (X11 only) is a compositing manager running: true,
//                       false, or null when it can't be told
// A system without a tracker of its own gets the fallback (none.js).
'use strict';
const { noTracker } = require('./none');

// A Wayland session. Wayland keeps other apps' windows and the pointer
// private, so there is no tracker for it.
function isWayland(env) {
  return env.XDG_SESSION_TYPE === 'wayland' || (!env.XDG_SESSION_TYPE && !!env.WAYLAND_DISPLAY);
}

// Under Wayland the app runs through XWayland (when it is there): a native
// Wayland window can't place itself or stay on top, which the overlays need.
function wantsXWayland(platform, env) {
  return platform === 'linux' && isWayland(env) && !!env.DISPLAY;
}

function trackerKind(platform, env = {}) {
  if (platform === 'win32') return 'win32';
  if (platform === 'darwin') return 'mac';
  if (platform === 'linux' && !isWayland(env) && env.DISPLAY) return 'x11';
  return 'none';
}

function loadTracker(platform = process.platform, env = process.env) {
  const kind = trackerKind(platform, env);
  try {
    if (kind === 'win32') return require('./win32');
    if (kind === 'mac') return require('./mac');
    if (kind === 'x11') {
      const x11 = require('./x11');
      if (!x11.connect()) console.error(`[DesktopPet] could not reach the X server on ${env.DISPLAY}; trying again later`);
      return x11;
    }
  } catch (err) {
    console.error('[DesktopPet] window tracking is off:', err && err.message);
  }
  // XWayland's pointer position goes stale whenever the pointer is over a
  // native Wayland window, so it is not used there.
  return noTracker({ cursorKnown: !(platform === 'linux' && isWayland(env)) });
}

module.exports = { isWayland, wantsXWayland, trackerKind, loadTracker };
