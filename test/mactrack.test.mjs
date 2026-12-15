// The macOS tracker against real windows. Opens TextEdit, so it only runs
// when asked: on macOS with DP_MAC_TESTS=1 (bash tools/mac-ci.sh sets it).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const skip = process.platform === 'darwin' && process.env.DP_MAC_TESTS === '1' ? false : 'needs macOS and DP_MAC_TESTS=1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

let t, w, pid;
after(() => { if (pid) try { process.kill(pid); } catch { /* gone */ } });

test('the Quartz tracker loads', { skip }, () => {
  t = require('../src/main/track/mac.js');
  assert.equal(t.kind, 'mac');
  assert.ok(Array.isArray(t.listWindows(0)));
});

test('an open window is listed, and skipped when it is ours', { skip }, async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-')), 'note.txt');
  fs.writeFileSync(file, 'cats');
  const before = new Set(t.listWindows(0).map(x => x.id));
  execFileSync('open', ['-a', 'TextEdit', file]);
  w = await until('a new TextEdit window', () => t.listWindows(0).find(x => !before.has(x.id)));
  pid = Number(execFileSync('pgrep', ['-x', 'TextEdit'], { encoding: 'utf8' }).trim().split('\n')[0]);
  const r = w.rectPhys;
  assert.ok(r.right - r.left >= 100 && r.bottom - r.top >= 50, JSON.stringify(r));
  assert.ok(!t.listWindows(pid).some(x => x.id === w.id), 'the window is skipped when its app is "us"');
});

test('foreground() is the front window', { skip }, async () => {
  await until('TextEdit in front', () => t.foreground(0)?.id === w.id);
  assert.equal(t.foreground(pid), null, 'null when the front window is ours');
});

test('primaryButtonDown() is false with no button held', { skip }, () => {
  assert.equal(t.primaryButtonDown(), false);
});

test('a closed window drops out', { skip }, async () => {
  process.kill(pid);
  await until('the TextEdit window gone', () => !t.listWindows(0).some(x => x.id === w.id));
  pid = 0;
});

test('keysDown() is a Set (nothing held while the test runs)', { skip }, () => {
  const k = t.keysDown();
  assert.ok(k instanceof Set);
  assert.ok(!k.has('esc'));
});
