// The X11 tracker against a real X server and window manager. Opens xterm
// windows and moves the pointer, so it only runs when asked: on Linux with
// DP_X11_TESTS=1 and xterm, xdotool, xprop and xcompmgr installed
// (bash tools/linux-ci.sh sets all of that up on a virtual display).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const skip = process.platform === 'linux' && process.env.DISPLAY && process.env.DP_X11_TESTS === '1'
  ? false : 'needs Linux, an X display with a window manager, and DP_X11_TESTS=1';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const xdo = (...a) => execFileSync('xdotool', a.map(String), { encoding: 'utf8', timeout: 10000 }).trim();
async function until(what, fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}
const kids = [];
const spawnKid = (cmd, args) => { const p = spawn(cmd, args, { stdio: 'ignore' }); kids.push(p); return p; };
after(() => { for (const p of kids) p.kill(); });

let t, a, b, termA;
const ids = () => t.listWindows(0).map(w => w.id);
const openXterm = async (title, geometry) => {
  const p = spawnKid('xterm', ['-T', title, '-geometry', geometry, '-e', 'sleep', '600']);
  const id = Number(xdo('search', '--sync', '--name', `^${title}$`).split('\n')[0]);
  await until(`${title} in the list`, () => ids().includes(id));
  return { p, id };
};

test('the X11 tracker connects', { skip }, () => {
  t = require('../src/main/track/x11.js');
  assert.equal(t.kind, 'x11');
  assert.equal(t.connect(), true);
});

test('an open window is listed with its visible frame, title bar included', { skip }, async () => {
  ({ p: termA, id: a } = await openXterm('dp-a', '60x15+200+150'));
  const r = t.listWindows(0).find(w => w.id === a).rectPhys;
  const g = Object.fromEntries(xdo('getwindowgeometry', '--shell', a).split('\n').map(l => l.split('=')));
  const width = Number(g.WIDTH), height = Number(g.HEIGHT);
  const msg = JSON.stringify({ r, client: { width, height } });
  assert.ok(Math.abs(r.left - 200) <= 40 && Math.abs(r.top - 150) <= 40, `frame near +200+150: ${msg}`);
  assert.ok(r.right - r.left >= width && r.right - r.left <= width + 20, `frame as wide as the client plus borders: ${msg}`);
  assert.ok(r.bottom - r.top > height && r.bottom - r.top <= height + 60, `frame taller than the client by a title bar: ${msg}`);
});

test('the list runs top first and follows raising', { skip }, async () => {
  ({ id: b } = await openXterm('dp-b', '60x15+400+300'));
  assert.ok(ids().indexOf(b) < ids().indexOf(a), 'the newest window is on top');
  xdo('windowactivate', '--sync', a);
  await until('dp-a raised above dp-b', () => ids().indexOf(a) < ids().indexOf(b));
});

test('foreground() is the focused window', { skip }, async () => {
  await until('dp-a focused', () => t.foreground(0)?.id === a);
  assert.deepEqual(t.foreground(0).rectPhys, t.listWindows(0).find(w => w.id === a).rectPhys);
});

test('our own windows are skipped', { skip }, () => {
  let pid;
  try { pid = Number(xdo('getwindowpid', a)); } catch { return; }   // xterm without _NET_WM_PID: nothing to check
  assert.ok(!t.listWindows(pid).some(w => w.id === a));
  assert.equal(t.foreground(pid), null);
});

test('a minimized window is not listed', { skip }, async () => {
  xdo('windowminimize', '--sync', b);
  await until('dp-b gone from the list', () => !ids().includes(b));
});

test('a closed window drops out, and a dead window id is no error', { skip }, async () => {
  termA.kill();
  await until('dp-a gone from the list', () => !ids().includes(a));
  // Point _NET_ACTIVE_WINDOW at a window that doesn't exist: the failed requests come back as errors, not a crash.
  execFileSync('xprop', ['-root', '-f', '_NET_ACTIVE_WINDOW', '32c', '-set', '_NET_ACTIVE_WINDOW', '4194303']);
  assert.equal(t.foreground(0), null);
  assert.ok(Array.isArray(t.listWindows(0)));
});

test('primaryButtonDown() follows the left button', { skip }, async () => {
  xdo('mousemove', 5, 5);
  assert.equal(t.primaryButtonDown(), false);
  xdo('mousedown', 1);
  try { await until('button down', () => t.primaryButtonDown() === true, 2000); } finally { xdo('mouseup', 1); }
  await until('button up', () => t.primaryButtonDown() === false, 2000);
});

test('compositing() sees a compositor start and stop', { skip }, async () => {
  assert.equal(t.compositing(), false, 'no compositor yet');
  const cm = spawnKid('xcompmgr', []);
  await until('compositor running', () => t.compositing() === true);
  cm.kill();
  await until('compositor gone', () => t.compositing() === false);
});

test('keysDown() follows a held key', { skip }, async () => {
  assert.ok(!t.keysDown().has('shift'));
  xdo('keydown', 'Shift_L');
  try { await until('shift down', () => t.keysDown().has('shift'), 2000); } finally { xdo('keyup', 'Shift_L'); }
  await until('shift up', () => !t.keysDown().has('shift'), 2000);
});
