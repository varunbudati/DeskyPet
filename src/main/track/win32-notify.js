// Binds SHQueryUserNotificationState (shell32) on its own, so a failure to load
// shell32 or find the symbol cannot take down window tracking in win32.js.
'use strict';

// Returns notificationState(): the QUERY_USER_NOTIFICATION_STATE number, or null
// when it can't be read. Returns null itself when the binding is unavailable.
function loadNotificationState(koffi) {
  try {
    const shell32 = koffi.load('shell32.dll');
    const query = shell32.func('long __stdcall SHQueryUserNotificationState(_Out_ int *state)');
    return function notificationState() {
      try {
        const s = [0];
        return query(s) === 0 ? s[0] : null;
      } catch { return null; }
    };
  } catch {
    return null;
  }
}

module.exports = { loadNotificationState };
