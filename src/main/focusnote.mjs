// The "Break time" notification at the end of a focus session. SILENT (no sound) and with no action buttons: the cat sitting up is the
// real cue, this is only for when the cats are not on screen. It must not appear over a presentation or a full-screen game, so the
// caller passes `isQuiet()` (the existing do-not-disturb check, src/main/dnd.js); a quiet moment shows nothing and returns false, so the
// caller may try once more when the presentation ends.
// `Notification` is Electron's class, injected (tests pass a stub); nothing here touches Electron.
export function notifyBreak({ Notification, isQuiet = () => false, breakMinutes = 5, warn = () => {} } = {}) {
  try {
    if (typeof Notification !== 'function') return false;
    if (typeof Notification.isSupported === 'function' && !Notification.isSupported()) return false;
    if (isQuiet()) return false;
    const n = new Notification({
      title: 'Break time',
      body: `You can rest for ${breakMinutes} ${breakMinutes === 1 ? 'minute' : 'minutes'}.`,
      silent: true,
    });
    n.show();
    return true;
  } catch (err) {
    try { warn('[DesktopPet] break notification failed:', err && err.message); } catch { /* logging must not throw */ }
    return false;
  }
}
