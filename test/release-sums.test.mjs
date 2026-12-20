import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sumsFromRelease } from '../tools/release-sums.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixtures', 'release-sample.json');
const release = () => JSON.parse(fs.readFileSync(fixture, 'utf8'));

test('five assets give five lines in sha256sum format, sorted by name, LF ends', () => {
  const out = sumsFromRelease(release());
  const lines = out.split('\n');
  assert.equal(lines.pop(), '', 'ends with one newline');
  assert.equal(lines.length, 5);
  assert.ok(!out.includes('\r'));
  for (const l of lines) assert.match(l, /^[0-9a-f]{64} {2}\S+$/);
  const names = lines.map(l => l.slice(66));
  assert.deepEqual(names, [...names].sort());
  assert.equal(names.length, 5);
  const exe = release().assets.find(a => a.name.endsWith('.exe'));
  assert.ok(lines.includes(`${exe.digest.slice(7)}  ${exe.name}`));
});

test('an asset with no sha256 digest throws and names it', () => {
  for (const bad of [undefined, null, '', 'md5:abcd', 'sha256:', 'sha256:xyz']) {
    const r = release();
    r.assets[1].digest = bad;
    assert.throws(() => sumsFromRelease(r), err => err.message.includes(r.assets[1].name));
  }
});

test('every asset without a digest is named in the one error', () => {
  const r = release();
  delete r.assets[0].digest; delete r.assets[2].digest;
  assert.throws(() => sumsFromRelease(r), err => err.message.includes(r.assets[0].name) && err.message.includes(r.assets[2].name));
});

test('SHA256SUMS.txt itself is skipped, even without a digest', () => {
  const r = release();
  assert.ok(r.assets.some(a => a.name === 'SHA256SUMS.txt'));
  delete r.assets.find(a => a.name === 'SHA256SUMS.txt').digest;
  const out = sumsFromRelease(r);
  assert.ok(!out.includes('SHA256SUMS.txt'));
  assert.equal(out.trim().split('\n').length, 5);
});

test('a release with no assets is an error', () => {
  assert.throws(() => sumsFromRelease({ assets: [] }), /no assets/i);
  assert.throws(() => sumsFromRelease({}), /no assets/i);
});

test('the command line prints the sums for a release file, and fails on a bad one', () => {
  const tool = path.join(here, '..', 'tools', 'release-sums.mjs');
  const ok = spawnSync(process.execPath, [tool, fixture], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, sumsFromRelease(release()));
  const none = spawnSync(process.execPath, [tool], { encoding: 'utf8' });
  assert.notEqual(none.status, 0);
  assert.match(none.stderr, /usage/i);
});

test('the command line also runs through a symlinked or junctioned folder', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sums-link-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, 'tools-link');
  try { fs.symlinkSync(path.join(here, '..', 'tools'), link, 'junction'); }
  catch (err) { t.skip(`cannot make a link here: ${err.code}`); return; }
  const r = spawnSync(process.execPath, [path.join(link, 'release-sums.mjs'), fixture], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, sumsFromRelease(release()));
});

test('the portable zip and the setup file both get a line, Portable first', () => {
  const d = c => `sha256:${c.repeat(64)}`;
  const out = sumsFromRelease({ assets: [
    { name: 'DesktopPet-Setup-2.0.0.exe', digest: d('b') },
    { name: 'DesktopPet-Portable-2.0.0.zip', digest: d('a') },
  ] });
  assert.deepEqual(out.trim().split('\n').map(l => l.slice(66)), ['DesktopPet-Portable-2.0.0.zip', 'DesktopPet-Setup-2.0.0.exe']);
});
