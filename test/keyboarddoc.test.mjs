// docs/KEYBOARD.md is hand-written; this pins only its anchors (the keys, the headings, the README link) so it cannot drift from steer.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SHORTCUTS, HOTKEY } = require('../src/main/steer.js');
const read = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('keyboard doc: names the hotkeys, every steering key, Tab and Space, one section per system', () => {
  const doc = read('docs/KEYBOARD.md');
  assert.equal(HOTKEY, 'CommandOrControl+Alt+K');
  for (const needle of ['Ctrl+Alt+K', 'Cmd+Option+K', 'Ctrl+Alt+H', 'Tab', 'Space']) assert.ok(doc.includes(needle), needle);
  const keys = Object.keys(SHORTCUTS).filter(k => !k.startsWith('Shift+'));
  assert.equal(keys.length, 9);
  for (const k of keys) assert.ok(new RegExp(`\\b${k}\\b`).test(doc), `the steering key ${k}`);
  for (const h of ['## Windows', '## macOS', '## Linux', '## The app window', '## Steering a cat']) assert.ok(doc.split(/\r?\n/).includes(h), h);
  assert.ok(/not yet tried on a real desktop/i.test(doc), 'what cannot be verified here is marked');
  assert.ok(!/on this PC/.test(doc), 'no wording that reads as the reader\'s own PC');
});

test('keyboard doc: says what still needs a mouse (bed, perch, laser, petting, cut-out)', () => {
  const doc = read('docs/KEYBOARD.md');
  assert.ok(doc.split(/\r?\n/).includes('## What still needs a mouse'));
  for (const w of ['Petting', 'perch', 'cat bed', 'laser', 'cut-out']) assert.ok(doc.includes(w), w);
});

test('keyboard doc: the README links it', () => {
  assert.ok(read('README.md').includes('docs/KEYBOARD.md'));
});
