// Live check of the Windows key-state read steering depends on.
//   node tools/keys-check.mjs            prints keysDown() for 5 s while you hold keys
//   node tools/keys-check.mjs --self     also presses and releases Shift itself (synthetic) and checks it is seen
//   node tools/keys-check.mjs --hotkey   registers F24 as a hotkey (RegisterHotKey), injects only F24, and reports whether
//                                        GetAsyncKeyState still reads it as down while it is registered
// Electron is not needed for the koffi part. Whether a key still reads as down
// while it is registered as an Electron global shortcut has to be checked in the
// packaged app (see steer.js: createSteering's forceRepeat is the fallback).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
if (process.platform !== 'win32') { console.log('Windows only'); process.exit(0); }
const t = require('../src/main/track/win32.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (process.argv.includes('--hotkey')) {
  // F24 is used by no app, so this cannot disturb anything. Only F24 is ever injected.
  const koffi = require('koffi');
  const u = koffi.load('user32.dll');
  const RegisterHotKey = u.func('bool __stdcall RegisterHotKey(void *hWnd, int id, uint32_t mods, uint32_t vk)');
  const UnregisterHotKey = u.func('bool __stdcall UnregisterHotKey(void *hWnd, int id)');
  const GetAsyncKeyState = u.func('int16_t __stdcall GetAsyncKeyState(int vk)');
  const keybd_event = u.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)');
  const VK_F24 = 0x87;
  const reg = RegisterHotKey(null, 1, 0, VK_F24);
  console.log('RegisterHotKey(F24):', reg);
  let during = null, after = null;
  try {
    if (reg) {
      keybd_event(VK_F24, 0, 0, 0);
      await sleep(100);
      during = (GetAsyncKeyState(VK_F24) & 0x8000) !== 0;
      keybd_event(VK_F24, 0, 2, 0);
      await sleep(100);
      after = (GetAsyncKeyState(VK_F24) & 0x8000) !== 0;
    }
  } finally {
    if (reg) { keybd_event(VK_F24, 0, 2, 0); console.log('UnregisterHotKey(F24):', UnregisterHotKey(null, 1)); }
  }
  console.log('registered F24 injected down -> reads down:', during, '| after release -> reads down:', after);
  console.log(during === true && after === false ? 'HOTKEY PASS: a registered key still reads as down (key state works while shortcuts are registered)'
    : during === false ? 'HOTKEY FINDING: a registered key does NOT read as down (the repeat rule is needed on this system)' : 'HOTKEY INCONCLUSIVE');
  process.exit(0);
}

const first = t.keysDown();
console.log('keysDown() is', first instanceof Set ? 'a Set' : first, '- now held:', [...first]);

if (process.argv.includes('--self')) {
  const koffi = require('koffi');
  const keybd_event = koffi.load('user32.dll').func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)');
  keybd_event(0x10, 0, 0, 0);          // Shift down
  await sleep(100);
  const during = t.keysDown();
  keybd_event(0x10, 0, 2, 0);          // Shift up (KEYEVENTF_KEYUP)
  await sleep(100);
  const after = t.keysDown();
  console.log('synthetic Shift down ->', [...during], '| after release ->', [...after]);
  console.log(during.has('shift') && !after.has('shift') ? 'SELF PASS' : 'SELF FAIL');
  process.exit(during.has('shift') && !after.has('shift') ? 0 : 1);
}

console.log('hold some of: arrows, Shift, Space, Esc, S, L, Z (5 s)');
let last = '';
for (const end = Date.now() + 5000; Date.now() < end; await sleep(33)) {
  const k = [...t.keysDown()].sort().join('+');
  if (k !== last) { last = k; console.log(k || '(none)'); }
}
