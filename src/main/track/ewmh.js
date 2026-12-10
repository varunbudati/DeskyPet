// Pure rules for the X11 tracker (x11.js), kept apart so they can be tested on
// any system. Window properties follow the EWMH spec; `atoms` maps atom names
// to the ids the X server gave them.
'use strict';

const STICKY = 0xFFFFFFFF;   // _NET_WM_DESKTOP of a window shown on every workspace
const KEEP_TYPES = ['_NET_WM_WINDOW_TYPE_NORMAL', '_NET_WM_WINDOW_TYPE_DIALOG'];

// The frame a person sees, from the client window's position on the root
// window and its size: grown by the window manager's decorations
// (_NET_FRAME_EXTENTS) and shrunk by a client-side-decorated window's own
// invisible shadow (_GTK_FRAME_EXTENTS). Both are [left, right, top, bottom].
function visibleFrame(x, y, width, height, frame, csd) {
  const f = frame && frame.length >= 4 ? frame : [0, 0, 0, 0];
  const g = csd && csd.length >= 4 ? csd : [0, 0, 0, 0];
  return {
    left: x - f[0] + g[0], top: y - f[2] + g[2],
    right: x + width + f[1] - g[1], bottom: y + height + f[3] - g[3],
  };
}

// Is this a real app window a cat could sit on? Mirrors the Windows rules:
// shown, on this workspace, titled, not minimized, not a panel, dock, menu or
// desktop, and not one of our own. `info` holds what x11.js read: mapped,
// rect, titled, and the property values state, type, desktop and pid (arrays;
// empty when unset).
function appWindow(info, { ownPid, desktop, atoms }) {
  if (!info.mapped || !info.rect || !info.titled) return false;
  if (has(info.state, atoms._NET_WM_STATE_HIDDEN)) return false;
  if (info.type && info.type.length && !KEEP_TYPES.some(t => has(info.type, atoms[t]))) return false;
  const d = info.desktop && info.desktop.length ? info.desktop[0] : undefined;
  if (d !== undefined && d !== STICKY && desktop !== undefined && d !== desktop) return false;
  if (info.pid && info.pid.length && info.pid[0] === ownPid) return false;
  const r = info.rect;
  return r.right - r.left >= 1 && r.bottom - r.top >= 1;
}

// The focused window counts unless it is ours or the desktop itself (which
// covers the whole screen and would hide the cats as if it were fullscreen).
function focusWindow(info, { ownPid, atoms }) {
  if (!info.rect) return false;
  if (info.pid && info.pid.length && info.pid[0] === ownPid) return false;
  return !has(info.type, atoms._NET_WM_WINDOW_TYPE_DESKTOP);
}

const has = (list, atom) => !!list && !!atom && Array.prototype.includes.call(list, atom);

const ATOM_NAMES = [
  '_NET_CLIENT_LIST_STACKING', '_NET_CLIENT_LIST', '_NET_ACTIVE_WINDOW', '_NET_CURRENT_DESKTOP',
  '_NET_WM_STATE', '_NET_WM_STATE_HIDDEN', '_NET_WM_WINDOW_TYPE', ...KEEP_TYPES, '_NET_WM_WINDOW_TYPE_DESKTOP',
  '_NET_WM_DESKTOP', '_NET_WM_PID', '_NET_FRAME_EXTENTS', '_GTK_FRAME_EXTENTS', '_NET_WM_NAME', 'WM_NAME',
];

module.exports = { STICKY, ATOM_NAMES, visibleFrame, appWindow, focusWindow };
