// The fallback tracker, for systems DesktopPet can't see the windows of: no
// windows, so cats walk along the bottoms of the screens, and no fullscreen
// check. `cursorKnown` says whether Electron can still see the pointer.
'use strict';

function noTracker({ cursorKnown = true } = {}) {
  return {
    kind: 'none',
    cursorKnown,
    listWindows: () => [],
    foreground: () => null,
    primaryButtonDown: () => null,
    keysDown: () => null,   // no key state: steering falls back to the auto-repeat rule
  };
}

module.exports = { noTracker };
