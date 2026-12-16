import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { isFirstRun } = createRequire(import.meta.url)('../src/main/firstrun.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-first-'));

test('no settings.json and no cats folder: first run', () => {
  const dir = tmp();
  assert.equal(isFirstRun(dir), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a cats folder alone (an upgrade that never changed a setting): not first run', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'cats'));
  assert.equal(isFirstRun(dir), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('settings.json alone: not first run', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"size":"L"}');
  assert.equal(isFirstRun(dir), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a corrupt settings.json: not first run', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ not json');
  assert.equal(isFirstRun(dir), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a profile folder that does not exist yet is a first run, and an unreadable one is not', () => {
  assert.equal(isFirstRun(path.join(os.tmpdir(), 'dp-first-missing-' + Date.now())), true);
  const broken = { existsSync() { throw new Error('EACCES'); } };
  assert.equal(isFirstRun('x', broken), false, 'when in doubt, never open the welcome by itself');
});
