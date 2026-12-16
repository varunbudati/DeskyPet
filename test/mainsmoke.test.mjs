// main.js has to start. It is loaded in a child process against a stubbed `electron` module (test/fixtures/mainsmoke.cjs) and the
// app-ready callback is run to the end. Source-text pins never ran the file, which is how an undefined `Notification` got through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function run(env = {}) {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/mainsmoke.cjs', import.meta.url))], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...env } });
  const line = (r.stdout || '').split('\n').find(l => l.startsWith('SMOKE '));
  assert.ok(line, 'the smoke run printed no result: ' + (r.stderr || '').slice(0, 800));
  return JSON.parse(line.slice(6));
}

test('main.js start-up runs to the end with no undefined name and attaches the Behaviours', () => {
  const out = run();
  assert.equal(out.error, null, String(out.error));
  const logged = out.logs.join('\n');
  assert.ok(!/ReferenceError|could not start/.test(logged), logged.slice(0, 800));
  assert.ok(out.handles.includes('diary:get'), 'the Behaviours wiring was not attached (no diary channel)');
  assert.ok(out.appOn.includes('before-quit'), 'the quit flush was not registered, so start-up stopped early');
});

// On Linux a SIGTERM (logout, shutdown, kill) quits through before-quit; once the flush held it, the second app.quit()
// closed the windows but never reached will-quit, and the app kept running (found by the Linux CI on the 1.9.0 PR).
test('a held quit that never reaches will-quit (a SIGTERM on Linux) still exits once everything is written', () => {
  const out = run({ SMOKE_QUIT: '1' });
  assert.equal(out.error, null, String(out.error));
  const q = out.quitRun;
  assert.equal(q.firstPrevented, true, 'the first before-quit holds the quit for the flush');
  assert.equal(q.quitCalls, 1, 'the flush ends in app.quit()');
  assert.equal(q.secondPrevented, false, 'the second before-quit lets the quit through');
  assert.equal(q.exitAtOnce, null, 'it does not exit at once: a normal quit finishes by itself');
  assert.equal(q.exitCode, 0, 'it exits when will-quit never came');
});

// Starting steering from the tray while the bed is being placed: the placement holds Escape, a second register of a held key fails in
// Electron, and the placement then ends and frees Escape, so Esc would stop nothing. main.js passes steering a hook that ends the placement first.
test('steering started during bed placement still gets Escape (main wires beforeStart; the registry fails a second register like Electron)', () => {
  const out = run({ SMOKE_STEER: '1' });
  assert.equal(out.error, null, String(out.error));
  const s = out.steer;
  assert.ok(s.placeFound && s.radioFound, 'the tray items were not found');
  assert.equal(s.escHeldWhilePlacing, true, 'placing the bed holds Escape');
  assert.equal(s.steerEscRegisterFailed, false, 'steering registering Escape must not fail');
  assert.equal(s.steeringHoldsEscape, true, 'steering holds Escape itself');
  assert.equal(s.shortcutsHeld, 20, 'the start hotkey, Ctrl+Alt+H and the 18 steering keys');
});

// the welcome opens by itself on a brand-new profile, once; an upgrade (a cats folder, no settings.json) never sees it.
test('SMOKE_FIRSTRUN: a fresh profile opens the welcome once; the next start does not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-firstrun-'));
  try {
    const first = run({ SMOKE_FIRSTRUN: '1', SMOKE_USERDATA: dir });
    assert.equal(first.error, null, String(first.error));
    assert.equal(first.open, '#/welcome', 'the first start did not ask for the welcome');
    assert.ok(fs.existsSync(path.join(dir, 'cats')), 'start-up creates the cats folder, which is what ends the first run');
    const second = run({ SMOKE_FIRSTRUN: '1', SMOKE_USERDATA: dir });
    assert.equal(second.error, null, String(second.error));
    assert.equal(second.open, null, 'the second start opened the welcome again');
    assert.equal(second.appWindows, 0, 'the second start opened an app window by itself');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('SMOKE_FIRSTRUN: an upgrade from 1.9.1 that never changed a setting (a cats folder, no settings.json) never sees the welcome', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-upgrade-'));
  try {
    fs.mkdirSync(path.join(dir, 'cats'));
    const out = run({ SMOKE_FIRSTRUN: '1', SMOKE_USERDATA: dir });
    assert.equal(out.error, null, String(out.error));
    assert.equal(out.open, null);
    assert.equal(out.appWindows, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
