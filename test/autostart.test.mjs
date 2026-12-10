import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { autostartFile, execArg, desktopEntry, applyAutostart } = require('../src/main/autostart.js');

test('the entry goes in ~/.config/autostart, or $XDG_CONFIG_HOME/autostart when that is absolute', () => {
  assert.equal(autostartFile({}, '/home/kim'), path.join('/home/kim', '.config', 'autostart', 'desktoppet.desktop'));
  assert.equal(autostartFile({ XDG_CONFIG_HOME: '/cfg' }, '/home/kim'), path.join('/cfg', 'autostart', 'desktoppet.desktop'));
  assert.equal(autostartFile({ XDG_CONFIG_HOME: 'relative' }, '/home/kim'), path.join('/home/kim', '.config', 'autostart', 'desktoppet.desktop'));
});

test('plain arguments stay bare; others are quoted and escaped by the Desktop Entry rules', () => {
  assert.equal(execArg('/opt/DesktopPet/desktoppet'), '/opt/DesktopPet/desktoppet');
  assert.equal(execArg('/home/kim/My Apps/DesktopPet.AppImage'), '"/home/kim/My Apps/DesktopPet.AppImage"');
  // Inside quotes " ` $ \ get a backslash; then every backslash is doubled (string escape).
  assert.equal(execArg('/a"b'), '"/a\\\\"b"');
  assert.equal(execArg('/a$b`c'), '"/a\\\\$b\\\\`c"');
  assert.equal(execArg('/a\\b'), '"/a\\\\\\\\b"');
  assert.equal(execArg('/100%'), '"/100%%"');
  assert.throws(() => execArg('/a\nb'), /line break/);
});

test('the entry runs the app with its arguments', () => {
  const text = desktopEntry({ openAtLogin: true, path: '/home/kim/dev/node_modules/electron/dist/electron', args: ['/home/kim/dev pet'] });
  assert.match(text, /^\[Desktop Entry\]\n/);
  assert.match(text, /\nType=Application\n/);
  assert.match(text, /\nExec=\/home\/kim\/dev\/node_modules\/electron\/dist\/electron "\/home\/kim\/dev pet"\n/);
  assert.match(text, /\nName=DesktopPet\n/);
});

test('turning it on writes the entry; turning it off removes it, and removing a missing one is fine', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-autostart-'));
  try {
    const file = path.join(dir, 'autostart', 'desktoppet.desktop');
    applyAutostart({ openAtLogin: true, path: '/opt/DesktopPet/desktoppet', args: [] }, { file });
    assert.match(fs.readFileSync(file, 'utf8'), /\nExec=\/opt\/DesktopPet\/desktoppet\n/);
    applyAutostart({ openAtLogin: false, path: '/opt/DesktopPet/desktoppet', args: [] }, { file });
    assert.equal(fs.existsSync(file), false);
    applyAutostart({ openAtLogin: false, path: '/x', args: [] }, { file });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
