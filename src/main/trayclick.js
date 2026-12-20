// What a click on the tray icon does. Windows: a left click or a double click opens the app window (the double click covers a first press
// that was lost). A right click shows the menu, and Electron does that itself when a menu is set, so it never emits 'right-click' there.
// macOS and Linux: a click on a menu-bar or AppIndicator icon shows the menu by convention, so it only counts as someone being here.
'use strict';

function wireTrayClicks(tray, { platform, openApp, wake }) {
  if (platform === 'win32') {
    tray.on('click', () => openApp());          // openApp wakes the pets itself
    tray.on('double-click', () => openApp());
  } else {
    tray.on('click', () => wake());
  }
  tray.on('right-click', () => wake());   // macOS and Linux emit it; Windows never does when a menu is set
}

module.exports = { wireTrayClicks };
