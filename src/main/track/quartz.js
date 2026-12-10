// Pure rules for the macOS tracker (mac.js), kept apart so they can be tested
// on any system. `info` holds what mac.js read from one entry of
// CGWindowListCopyWindowInfo: layer, alpha, pid and bounds ({ x, y, width,
// height } in points, origin at the top left of the main display).

// Quartz bounds as the { left, top, right, bottom } rect the trackers share.
// Points are what Electron calls DIPs on macOS, so no scaling is needed.
function toRect(b) {
  return { left: Math.round(b.x), top: Math.round(b.y), right: Math.round(b.x + b.width), bottom: Math.round(b.y + b.height) };
}

// A normal app window: layer 0 (the menu bar, the Dock, floating panels and
// the desktop sit on other layers), visible, and not one of ours. Without the
// Screen Recording permission window titles can't be read, so unlike Windows
// an untitled window is not skipped.
function appWindow(info, { ownPid }) {
  if (!info || info.layer !== 0 || !(info.alpha > 0) || !info.bounds) return false;
  if (info.pid === ownPid) return false;
  return info.bounds.width >= 1 && info.bounds.height >= 1;
}

module.exports = { toRect, appWindow };
