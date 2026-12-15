// "Hide in presentations": decides, from the system's own notification state,
// when the cats should step out of the way because the user is presenting or
// playing a full-screen game. The state comes from the tracker
// (tracker.notificationState(), Windows only for now: SHQueryUserNotificationState)
// and is a QUERY_USER_NOTIFICATION_STATE number, or null when it can't be read.
// Pure and injectable: the away model calls the result, nothing here touches Electron.
'use strict';

const QUNS = { NOT_PRESENT: 1, BUSY: 2, RUNNING_D3D_FULL_SCREEN: 3, PRESENTATION_MODE: 4, ACCEPTS_NOTIFICATIONS: 5, QUIET_TIME: 6, APP: 7 };

// Only these two count. BUSY means "a full-screen app is in front", which the
// per-display fullscreen freeze already handles, and finer. QUIET_TIME is the
// first hour after a new account's first sign-in, not a user setting.
const AWAY_STATES = new Set([QUNS.RUNNING_D3D_FULL_SCREEN, QUNS.PRESENTATION_MODE]);
const wantsAway = state => AWAY_STATES.has(state);

// Turns a stream of readings into stable "away" / "back" changes. A change
// only counts once `hold` polls in a row agree (so a flash or a game's
// launcher does not make the cats flap); null (can't tell) changes nothing.
// onChange(away) fires once per change.
function createDndWatcher({ read, onChange, hold = 2, warn = () => {} }) {
  let away = false, streak = 0;
  const reading = () => {
    let state = null;
    try { state = read(); } catch { /* an unreadable state is "can't tell" */ }
    return state === undefined ? null : state;
  };
  const apply = next => { away = next; streak = 0;
    try { onChange(away); } catch (err) { try { warn('[DesktopPet] presenting listener failed:', err && err.message); } catch { /* logging must not throw */ } }
  };
  return {
    get away() { return away; },
    poll() {
      const state = reading();
      if (state === null) return away;
      if (wantsAway(state) === away) { streak = 0; return away; }
      if (++streak >= hold) apply(!away);
      return away;
    },
    // Apply the current reading at once, no hold (on wake, or when the setting turns on).
    resample() {
      const state = reading();
      streak = 0;
      if (state !== null && wantsAway(state) !== away) apply(!away);
      return away;
    },
    // The setting was turned off: come back at once, forget any half-counted change.
    reset() { streak = 0; if (away) apply(false); },
  };
}

module.exports = { QUNS, AWAY_STATES, wantsAway, createDndWatcher };
