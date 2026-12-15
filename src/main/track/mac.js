// The macOS tracker: the same answers as win32.js, read from Quartz
// (CoreGraphics) via koffi. CGWindowListCopyWindowInfo lists on-screen
// windows front to back with their bounds, layer and owner; reading those
// needs no permission (only titles would need Screen Recording). The rules
// for which windows count are in quartz.js.
'use strict';
const koffi = require('koffi');
const { toRect, appWindow } = require('./quartz');

const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');

const CGRect = koffi.struct('DP_CGRect', { x: 'double', y: 'double', width: 'double', height: 'double' });
const CFStringCreateWithCString = cf.func('void *CFStringCreateWithCString(void *alloc, const char *str, uint32_t encoding)');
const CFArrayGetCount = cf.func('intptr_t CFArrayGetCount(void *array)');
const CFArrayGetValueAtIndex = cf.func('void *CFArrayGetValueAtIndex(void *array, intptr_t i)');
const CFDictionaryGetValue = cf.func('void *CFDictionaryGetValue(void *dict, void *key)');
const CFNumberGetInt = cf.func('CFNumberGetValue', 'bool', ['void *', 'int', koffi.out(koffi.pointer('int64_t'))]);
const CFNumberGetDouble = cf.func('CFNumberGetValue', 'bool', ['void *', 'int', koffi.out(koffi.pointer('double'))]);
const CFRelease = cf.func('void CFRelease(void *obj)');
const CGWindowListCopyWindowInfo = cg.func('void *CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeTo)');
const CGRectMakeWithDictionaryRepresentation = cg.func('bool CGRectMakeWithDictionaryRepresentation(void *dict, _Out_ DP_CGRect *rect)');
const CGEventSourceButtonState = cg.func('bool CGEventSourceButtonState(int32_t state, uint32_t button)');
const CGEventSourceKeyState = cg.func('bool CGEventSourceKeyState(int32_t state, uint16_t key)');

const UTF8 = 0x08000100;                 // kCFStringEncodingUTF8
const SINT64 = 4, DOUBLE = 13;           // kCFNumberSInt64Type, kCFNumberDoubleType
const ON_SCREEN_ONLY = 1 << 0, EXCLUDE_DESKTOP = 1 << 4;
const COMBINED_SESSION = 0, LEFT_BUTTON = 0;

// The dictionary keys. kCGWindowNumber and friends are CFStrings holding their
// own names, so equal strings made here find the same entries.
const key = name => CFStringCreateWithCString(null, name, UTF8);   // kept for the life of the app
const K = {
  number: key('kCGWindowNumber'), layer: key('kCGWindowLayer'), pid: key('kCGWindowOwnerPID'),
  alpha: key('kCGWindowAlpha'), bounds: key('kCGWindowBounds'),
};

function int(dict, k) {
  const v = CFDictionaryGetValue(dict, k);
  const out = [0];
  return v && CFNumberGetInt(v, SINT64, out) ? Number(out[0]) : undefined;
}

function dbl(dict, k) {
  const v = CFDictionaryGetValue(dict, k);
  const out = [0];
  return v && CFNumberGetDouble(v, DOUBLE, out) ? out[0] : undefined;
}

function bounds(dict) {
  const v = CFDictionaryGetValue(dict, K.bounds);
  const r = {};
  return v && CGRectMakeWithDictionaryRepresentation(v, r) ? r : null;
}

// Every on-screen window, front to back, as plain objects.
function onScreen() {
  const list = CGWindowListCopyWindowInfo(ON_SCREEN_ONLY | EXCLUDE_DESKTOP, 0);
  if (!list) return [];
  try {
    const out = [];
    const n = Number(CFArrayGetCount(list));
    for (let i = 0; i < n; i++) {
      const d = CFArrayGetValueAtIndex(list, i);
      out.push({ id: int(d, K.number), layer: int(d, K.layer), pid: int(d, K.pid), alpha: dbl(d, K.alpha), bounds: bounds(d) });
    }
    return out;
  } finally { CFRelease(list); }
}

// Real, visible app windows only, top of the z-order first.
function listWindows(ownPid = process.pid) {
  return onScreen().filter(w => appWindow(w, { ownPid })).map(w => ({ id: w.id, rectPhys: toRect(w.bounds) }));
}

// macOS keeps the focused app's front window at the top of the normal layer,
// so the frontmost normal window stands in for the focused one (null when
// that is ours).
function foreground(ownPid = process.pid) {
  const top = onScreen().find(w => appWindow(w, { ownPid: -1 }));
  return top && top.pid !== ownPid ? { id: top.id, rectPhys: toRect(top.bounds) } : null;
}

function primaryButtonDown() {
  return CGEventSourceButtonState(COMBINED_SESSION, LEFT_BUTTON);
}

// The steering keys held right now, by the brain's key names (see steer.js).
// Virtual key codes of the ANSI layout; shift has a left and a right key.
const KEY_CODES = { left: [123], right: [124], down: [125], up: [126], space: [49], esc: [53], shift: [56, 60], s: [1], l: [37], z: [6] };
function keysDown() {
  const out = new Set();
  for (const [name, codes] of Object.entries(KEY_CODES)) if (codes.some(c => CGEventSourceKeyState(COMBINED_SESSION, c))) out.add(name);
  return out;
}

module.exports = { kind: 'mac', cursorKnown: true, listWindows, foreground, primaryButtonDown, keysDown };
