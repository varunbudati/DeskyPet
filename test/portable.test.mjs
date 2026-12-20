import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetName, pickAsset, DOWNLOAD_PREFIX } from '../src/renderer/logic/updates.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const SHA = 'a'.repeat(64);
const file = name => ({ name, size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOAD_PREFIX}v2.0.0/${name}` });

test('package.json builds the portable zip under its own name and keeps the setup name', () => {
  assert.equal(pkg.scripts['dist:portable'], 'electron-builder --win zip');
  assert.equal(pkg.build.win.artifactName, 'DesktopPet-Portable-${version}.${ext}');
  assert.equal(pkg.build.nsis.artifactName, 'DesktopPet-Setup-${version}.exe');
});

test('the updater picks the setup file and never the zip', () => {
  const both = { tag_name: 'v2.0.0', assets: [file('DesktopPet-Portable-2.0.0.zip'), file('DesktopPet-Setup-2.0.0.exe')] };
  assert.equal(pickAsset(both, 'nsis', '2.0.0').name, 'DesktopPet-Setup-2.0.0.exe');
  const zipOnly = { tag_name: 'v2.0.0', assets: [file('DesktopPet-Portable-2.0.0.zip')] };
  assert.equal(pickAsset(zipOnly, 'nsis', '2.0.0'), null);
  for (const kind of ['nsis', 'mac-arm64', 'mac-x64', 'appimage', 'deb']) assert.doesNotMatch(assetName(kind, '2.0.0'), /Portable|\.zip$/);
});

test('no new dependency', () => {
  assert.deepEqual(pkg.dependencies, { koffi: '^3.4.0' });
  assert.deepEqual(pkg.devDependencies, { electron: '^45.6.1', 'electron-builder': '^26.18.0', three: '0.187.0' });
});

test('check-portable.sh exists and names what it checks', () => {
  const sh = fs.readFileSync(path.join(root, 'tools', 'check-portable.sh'), 'utf8');
  for (const s of ['DesktopPet.exe', 'resources/app.asar', 'resources/app.asar.unpacked/node_modules/koffi/', 'Uninstall', '500']) assert.ok(sh.includes(s), s);
  assert.match(sh, /set -euo pipefail/);
});
