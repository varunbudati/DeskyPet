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

test('keyboard doc: says what still needs a mouse (bed, perch, laser, petting), and that the cut-out is painted by keys', () => {
  const doc = read('docs/KEYBOARD.md');
  assert.ok(doc.split(/\r?\n/).includes('## What still needs a mouse'));
  for (const w of ['Petting', 'perch', 'cat bed', 'laser']) assert.ok(doc.includes(w), w);
  assert.ok(doc.split(/\r?\n/).some(l => /cut-out[^\n]*Space[^\n]*pen|pen[^\n]*Space[^\n]*cut-out/i.test(l)), 'the cut-out page\'s keyboard painting is described in one paragraph');
  assert.ok(doc.split(/\r?\n/).some(l => /click the tray icon/i.test(l) && /Windows/.test(l)), 'the one-click tray line says it is Windows');
  assert.ok(!/planned for 2\.0\.0/.test(doc), 'keyboard painting is no longer a plan');
  const mouse = doc.split(/^## /m).find(x => x.startsWith('What still needs a mouse'));
  assert.ok(mouse && !/cut-out/.test(mouse), 'the cut-out is not listed under what needs a mouse');
});

test('keyboard doc: the README links it', () => {
  assert.ok(read('README.md').includes('docs/KEYBOARD.md'));
});
