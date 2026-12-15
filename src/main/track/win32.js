// The Windows tracker: lists the visible top-level windows (top of the
// z-order first) with their on-screen frame in physical pixels, straight from
// Win32 via koffi. See index.js for the shape every tracker shares.
'use strict';
const koffi = require('koffi');
const { loadNotificationState } = require('./win32-notify');

const user32 = koffi.load('user32.dll');
const dwmapi = koffi.load('dwmapi.dll');

const RECT = koffi.struct('DP_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
const EnumProc = koffi.proto('bool __stdcall DP_EnumProc(void *hwnd, intptr_t lParam)');

const EnumWindows = user32.func('bool __stdcall EnumWindows(DP_EnumProc *cb, intptr_t lParam)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void *hwnd)');
const IsIconic = user32.func('bool __stdcall IsIconic(void *hwnd)');
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hwnd, int index)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(void *hwnd, _Out_ uint16_t *buf, int max)');
const GetWindowTextLengthW = user32.func('int __stdcall GetWindowTextLengthW(void *hwnd)');
const GetForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()');
const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(void *hwnd, _Out_ DP_RECT *rect)');
const DwmGetRect = dwmapi.func('DwmGetWindowAttribute', 'long', ['void *', 'uint32_t', koffi.out(koffi.pointer(RECT)), 'uint32_t']);
const DwmGetInt = dwmapi.func('DwmGetWindowAttribute', 'long', ['void *', 'uint32_t', koffi.out(koffi.pointer('int')), 'uint32_t']);

const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_TRANSPARENT = 0x20;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const SHELL = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow']);
const DESKTOP = new Set(['Progman', 'WorkerW']);

const idOf = hwnd => Number(koffi.address(hwnd));

function className(hwnd) {
  const buf = new Uint16Array(256);
  const n = GetClassNameW(hwnd, buf, 256);
  return String.fromCharCode(...buf.subarray(0, Math.max(0, n)));
}

function frame(hwnd) {
  const r = {};
  if (DwmGetRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, r, 16) === 0) return r;
  const g = {};
  return GetWindowRect(hwnd, g) ? g : null;
}

function cloaked(hwnd) {
  const v = [0];
  return DwmGetInt(hwnd, DWMWA_CLOAKED, v, 4) === 0 && v[0] !== 0;
}

function pidOf(hwnd) { const p = [0]; GetWindowThreadProcessId(hwnd, p); return p[0]; }

// Real, visible app windows only: skips tool windows, click-through overlays,
// untitled helpers, shell surfaces and our own windows.
function listWindows(ownPid = process.pid) {
  const out = [];
  EnumWindows(hwnd => {
    try {
      if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;
      const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
      if (ex & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT)) return true;
      if (GetWindowTextLengthW(hwnd) === 0) return true;
      if (pidOf(hwnd) === ownPid) return true;
      if (SHELL.has(className(hwnd)) || cloaked(hwnd)) return true;
      const r = frame(hwnd);
      if (!r || r.right - r.left < 1 || r.bottom - r.top < 1) return true;
      out.push({ id: idOf(hwnd), rectPhys: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
    } catch { /* a window vanished mid-enumeration */ }
    return true;
  }, 0);
  return out;
}

function foreground(ownPid = process.pid) {
  const hwnd = GetForegroundWindow();
  if (!hwnd || !koffi.address(hwnd)) return null;
  if (pidOf(hwnd) === ownPid || DESKTOP.has(className(hwnd))) return null;
  const r = frame(hwnd);
  return r ? { id: idOf(hwnd), rectPhys: r } : null;
}

// Is the primary mouse button held right now? (Catches a drag whose mouseup
// landed somewhere the overlay never saw.) Honours swapped buttons.
function primaryButtonDown() {
  const swapped = GetSystemMetrics(23) !== 0;   // SM_SWAPBUTTON
  return (GetAsyncKeyState(swapped ? 0x02 : 0x01) & 0x8000) !== 0;
}

// The steering keys held right now, by the brain's key names (see steer.js).
const KEY_VK = { left: 0x25, up: 0x26, right: 0x27, down: 0x28, shift: 0x10, space: 0x20, esc: 0x1B, s: 0x53, l: 0x4C, z: 0x5A };
function keysDown() {
  const out = new Set();
  for (const [name, vk] of Object.entries(KEY_VK)) if (GetAsyncKeyState(vk) & 0x8000) out.add(name);
  return out;
}

// notificationState is optional: only present when shell32's
// SHQueryUserNotificationState could be bound. build() takes the loader so the
// absent case can be tested.
function build(loadNotify) {
  const notificationState = loadNotify(koffi);
  return {
    kind: 'win32', cursorKnown: true, listWindows, foreground, primaryButtonDown, keysDown,
    ...(notificationState ? { notificationState } : {}),
  };
}

module.exports = build(loadNotificationState);
Object.defineProperty(module.exports, 'build', { value: build, enumerable: false });
