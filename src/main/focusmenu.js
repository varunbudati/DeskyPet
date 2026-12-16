// The tray's "Focus for..." entry as pure data (tray.js places it; focusmenu.mjs re-exports this for ES modules).
// `focus` is what the brain reports: { state: 'idle'|'focus'|'break', minutesLeft, presets: [25, 50], custom }.
// `actions.startFocus(minutes)` and `actions.endFocus()` are the clicks. It replaces "Settle down for 25 minutes".
'use strict';
const minutes = n => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

// The submenu: the presets, the owner's own length (Settings > Behaviours; left out when it equals a preset), then, only while a
// session is running, End focus session.
function focusMenuItems(focus = {}, actions = {}) {
  const presets = Array.isArray(focus.presets) && focus.presets.length ? focus.presets : [25, 50];
  const lengths = [...presets];
  if (Number.isFinite(focus.custom) && !lengths.includes(focus.custom)) lengths.push(focus.custom);
  const items = lengths.map(n => ({ label: minutes(n), click: () => actions.startFocus?.(n) }));
  if (focus.state === 'focus') items.push({ type: 'separator' }, { label: 'End focus session', click: () => actions.endFocus?.() });
  return items;
}

// The top-level entry. `enabled` follows the caller (off while paused or away, as the other play entries are).
const focusMenuEntry = (focus, actions, { enabled = true } = {}) => ({ label: 'Focus for...', enabled, submenu: focusMenuItems(focus, actions) });

// The tray tooltip while a session runs ("Focus: 12 min left"); null otherwise (the caller keeps its own text).
const focusTooltip = focus => (focus?.state === 'focus' && Number.isFinite(focus.minutesLeft) ? `Focus: ${Math.max(0, focus.minutesLeft)} min left` : null);

module.exports = { focusMenuItems, focusMenuEntry, focusTooltip };
