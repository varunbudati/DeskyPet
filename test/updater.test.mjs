import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { installKind, howFor, download, verifyFile, cleanDownloads, macAppPath, swapIn, install, AFTER_APPIMAGE } = require('../src/main/updater.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-upd-'));
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const body = (buf, pieces = 4) => new ReadableStream({
  start(c) { const n = Math.ceil(buf.length / pieces); for (let i = 0; i < buf.length; i += n) c.enqueue(buf.subarray(i, i + n)); c.close(); },
});
const serve = (buf, init = {}) => async () => new Response(body(buf), { status: 200, ...init });
const DATA = crypto.randomBytes(100000);
const ASSET = { name: 'DesktopPet-Setup-1.3.0.exe', url: 'https://github.com/x', size: DATA.length, sha256: sha(DATA) };

test('installKind: how this copy was installed', () => {
  const k = o => installKind({ platform: 'linux', arch: 'x64', isPackaged: true, env: {}, execPath: '/x', ...o });
  assert.equal(k({ platform: 'win32' }), 'nsis');
  assert.equal(k({ platform: 'win32', uninstaller: false }), null, 'a zip copy');
  assert.equal(k({ platform: 'win32', uninstaller: true }), 'nsis');
  assert.equal(k({ platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'D:/p.exe' } }), null, 'portable build');
  assert.equal(k({ platform: 'darwin', arch: 'arm64' }), 'mac-arm64');
  assert.equal(k({ platform: 'darwin', arch: 'x64' }), 'mac-x64');
  const mount = path.join(path.sep, 'tmp', '.mount_DeskXy');
  assert.equal(k({ env: { APPIMAGE: '/home/k/DesktopPet.AppImage', APPDIR: mount }, execPath: path.join(mount, 'desktoppet') }), 'appimage');
  assert.equal(k({ env: { APPIMAGE: '/home/k/Other.AppImage', APPDIR: mount }, execPath: '/usr/local/bin/desktoppet' }), null, 'APPIMAGE inherited from another AppImage');
  assert.equal(k({ env: { APPIMAGE: '/home/k/Other.AppImage', APPDIR: mount }, execPath: '/opt/DesktopPet/desktoppet' }), 'deb', 'the .deb, started from inside another AppImage');
  assert.equal(k({ execPath: '/opt/DesktopPet/desktoppet' }), 'deb');
  assert.equal(k({}), null, 'some other Linux install');
  assert.equal(k({ arch: 'arm64', execPath: '/opt/DesktopPet/desktoppet' }), null, 'no arm64 Linux packages');
  assert.equal(k({ platform: 'win32', isPackaged: false }), null, 'a development run');
  assert.equal(howFor('nsis'), 'restart');
  assert.equal(howFor('deb'), 'installer');
  assert.equal(howFor(null), null);
});

test('download writes the file once its size and checksum match, reporting progress', async () => {
  const dir = tmp();
  try {
    const seen = [];
    const file = await download(ASSET, { fetch: serve(DATA), dir, onProgress: (got, total) => seen.push([got, total]) });
    assert.equal(file, path.join(dir, ASSET.name));
    assert.ok(fs.readFileSync(file).equals(DATA));
    assert.ok(seen.length >= 2 && seen.at(-1)[0] === DATA.length && seen.every(([, t]) => t === DATA.length));
    assert.deepEqual(fs.readdirSync(dir), [ASSET.name], 'no .part left behind');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a checksum mismatch, a short or long file, an HTTP error or a dropped connection leaves nothing behind', async () => {
  const bad = Buffer.from(DATA); bad[5] ^= 1;
  const broken = async () => new Response(new ReadableStream({ start(c) { c.enqueue(DATA.subarray(0, 10)); c.error(new Error('reset')); } }));
  for (const [label, fetch, reason] of [
    ['checksum', serve(bad), 'checksum'],
    ['short', serve(DATA.subarray(0, 500)), 'download'],
    ['long', serve(Buffer.concat([DATA, Buffer.from('x')])), 'download'],
    ['404', serve(DATA, { status: 404 }), 'download'],
    ['offline', async () => { throw new Error('offline'); }, 'download'],
    ['dropped', broken, 'download'],
  ]) {
    const dir = tmp();   // a folder per case, so each case's own leftovers would show
    try {
      await assert.rejects(download(ASSET, { fetch, dir }), e => e.reason === reason, label);
      assert.deepEqual(fs.readdirSync(dir), [], `${label} left a file`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('a progress listener that throws does not stop the download', async () => {
  const dir = tmp();
  try {
    const file = await download(ASSET, { fetch: serve(DATA), dir, onProgress: () => { throw new Error('window gone'); } });
    assert.ok(fs.readFileSync(file).equals(DATA));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a download that stops sending gives up after the idle time', async () => {
  const dir = tmp();
  try {
    const stall = async (url, { signal }) => new Response(new ReadableStream({
      start(c) { c.enqueue(DATA.subarray(0, 10)); signal.addEventListener('abort', () => c.error(new Error('aborted'))); },
    }));
    await assert.rejects(download(ASSET, { fetch: stall, dir, idleMs: 50 }), e => e.reason === 'download');
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('cleanDownloads removes old downloads and keeps recent ones', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'old.exe'), 'x');
    fs.writeFileSync(path.join(dir, 'new.exe'), 'x');
    const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);   // two days: past the one-day keep
    fs.utimesSync(path.join(dir, 'old.exe'), old, old);
    cleanDownloads(dir);
    assert.deepEqual(fs.readdirSync(dir), ['new.exe']);
    cleanDownloads(path.join(dir, 'missing'));   // no folder: nothing to do
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('macAppPath finds the bundle the app runs from', () => {
  assert.equal(macAppPath('/Applications/DesktopPet.app/Contents/MacOS/DesktopPet'), path.resolve('/Applications/DesktopPet.app'));
  assert.equal(macAppPath('/opt/DesktopPet/desktoppet'), null);
});

test('verifyFile passes the checked file and catches one changed since', async () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'x');
    fs.writeFileSync(f, DATA);
    await verifyFile(f, sha(DATA));
    fs.appendFileSync(f, 'x');
    await assert.rejects(verifyFile(f, sha(DATA)), e => e.reason === 'checksum');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('swapIn moves the old app aside and the new one in, and puts the old one back if that fails', () => {
  const dir = tmp();
  try {
    const app = path.join(dir, 'DesktopPet.app'), staged = path.join(dir, '.DesktopPet-update.app'), old = app + '.old-1';
    fs.mkdirSync(app); fs.writeFileSync(path.join(app, 'v'), 'old');
    assert.throws(() => swapIn(app, staged, old));   // nothing staged: the second move fails
    assert.equal(fs.readFileSync(path.join(app, 'v'), 'utf8'), 'old', 'the old app is back');
    assert.ok(!fs.existsSync(old));
    fs.mkdirSync(staged); fs.writeFileSync(path.join(staged, 'v'), 'new');
    swapIn(app, staged, old);
    assert.equal(fs.readFileSync(path.join(app, 'v'), 'utf8'), 'new');
    assert.equal(fs.readFileSync(path.join(old, 'v'), 'utf8'), 'old');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// install() with stand-ins for spawn, the shell tools and the file opener.
const fake = ({ spawnFails = false } = {}) => {
  const spawned = [], opened = [], shown = [], ran = [];
  const spawnImpl = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.unref = () => { child.unrefd = true; };
    spawned.push({ cmd, args, opts, child });
    process.nextTick(() => (spawnFails ? child.emit('error', new Error('EACCES')) : child.emit('spawn')));
    return child;
  };
  // hdiutil does nothing here; ditto makes the staged copy as if from the .dmg.
  const run = async (cmd, args) => {
    ran.push(cmd);
    if (cmd === 'ditto') { fs.mkdirSync(args[1], { recursive: true }); fs.writeFileSync(path.join(args[1], 'v'), 'new'); }
  };
  return {
    spawned, opened, shown, ran,
    ctx: o => ({ pid: 4242, execPath: '/x', env: {}, sha256: '', spawnImpl, run,
      openPath: async p => { opened.push(p); return ''; }, showItemInFolder: p => shown.push(p), ...o }),
  };
};
const download1 = (dir, name, content = 'new') => { const f = path.join(dir, name); fs.writeFileSync(f, content); return { file: f, sha256: sha(Buffer.from(content)) }; };

test('Windows: the checked installer runs silently on its own, as an update that starts the app again', async () => {
  const dir = tmp();
  try {
    const { file, sha256 } = download1(dir, 'DesktopPet-Setup-1.3.0.exe');
    const f = fake();
    assert.deepEqual(await install('nsis', file, f.ctx({ sha256 })), { status: 'restarting' });
    assert.equal(f.spawned.length, 1);
    assert.deepEqual([f.spawned[0].cmd, f.spawned[0].args, f.spawned[0].opts], [file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }]);
    assert.ok(f.spawned[0].child.unrefd);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an installer that cannot start (quarantined, missing) is an error, not a restart', async () => {
  const dir = tmp();
  try {
    const { file, sha256 } = download1(dir, 'DesktopPet-Setup-1.3.0.exe');
    await assert.rejects(install('nsis', file, fake({ spawnFails: true }).ctx({ sha256 })), e => e.reason === 'install');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a file changed after the download is not run', async () => {
  const dir = tmp();
  try {
    const { file, sha256 } = download1(dir, 'DesktopPet-Setup-1.3.0.exe');
    fs.appendFileSync(file, 'tampered');
    const f = fake();
    await assert.rejects(install('nsis', file, f.ctx({ sha256 })), e => e.reason === 'checksum');
    assert.deepEqual(f.spawned, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('.deb: the package opens in the software installer, and a failure to open is an error', async () => {
  const dir = tmp();
  try {
    const { file, sha256 } = download1(dir, 'desktoppet_1.3.0_amd64.deb');
    const f = fake();
    assert.deepEqual(await install('deb', file, f.ctx({ sha256 })), { status: 'opened', how: 'deb' });
    assert.deepEqual(f.opened, [file]);
    await assert.rejects(install('deb', file, f.ctx({ sha256, openPath: async () => 'no application' })), e => e.reason === 'install');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('AppImage: the new file replaces the old one before the app quits; the script only starts it', async () => {
  const dir = tmp();
  try {
    const target = path.join(dir, 'DesktopPet.AppImage');
    fs.writeFileSync(target, 'old');
    const { file, sha256 } = download1(dir, 'download.AppImage');
    const f = fake();
    const env = { APPIMAGE: target, APPDIR: '/tmp/.mount_x', ARGV0: 'a', OWD: '/home', HOME: '/home/k', APPIMAGE_EXTRACT_AND_RUN: '1' };
    assert.deepEqual(await install('appimage', file, f.ctx({ env, sha256 })), { status: 'restarting' });
    assert.equal(fs.readFileSync(target, 'utf8'), 'new');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['DesktopPet.AppImage', 'download.AppImage'], 'no .new copy left');
    const [s] = f.spawned;
    assert.equal(s.cmd, '/bin/sh');
    assert.deepEqual(s.args.slice(1), [AFTER_APPIMAGE, 'sh', '4242', target]);
    assert.deepEqual(s.opts.env, { HOME: '/home/k', APPIMAGE_EXTRACT_AND_RUN: '1' }, "the old file's AppImage variables are dropped");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('macOS: the new app is staged from the .dmg and swapped in before the app quits', async () => {
  const dir = tmp();
  try {
    const app = path.join(dir, 'DesktopPet.app');
    fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
    fs.writeFileSync(path.join(app, 'v'), 'old');
    const { file, sha256 } = download1(dir, 'DesktopPet-1.3.0-arm64.dmg');
    const f = fake();
    const r = await install('mac-arm64', file, f.ctx({ sha256, execPath: path.join(app, 'Contents', 'MacOS', 'DesktopPet') }));
    assert.deepEqual(r, { status: 'restarting' });
    assert.deepEqual(f.ran, ['hdiutil', 'ditto', 'hdiutil'], 'attach, copy, detach');
    assert.equal(fs.readFileSync(path.join(app, 'v'), 'utf8'), 'new');
    const old = `${app}.old-4242`;
    assert.equal(fs.readFileSync(path.join(old, 'v'), 'utf8'), 'old', 'the old app waits aside for the script to remove it');
    assert.deepEqual(f.spawned[0].args.slice(3), ['4242', app, old]);
    assert.ok(!fs.existsSync(path.join(dir, '.DesktopPet-update.app')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('macOS app run from somewhere it cannot replace itself: the .dmg opens in Finder', async () => {
  const dir = tmp();
  try {
    const { file, sha256 } = download1(dir, 'DesktopPet-1.3.0-arm64.dmg');
    const f = fake();
    assert.deepEqual(await install('mac-arm64', file, f.ctx({ sha256, execPath: '/nowhere/DesktopPet.app/Contents/MacOS/DesktopPet' })), { status: 'opened', how: 'mac-drag' });
    assert.deepEqual(f.opened, [file]);
    assert.deepEqual(f.spawned, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a copy that cannot update itself is refused', async () => {
  const dir = tmp();
  try {
    const { file, sha256 } = download1(dir, 'x');
    await assert.rejects(install(null, file, fake().ctx({ sha256 })), e => e.reason === 'install');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The start-again script itself, run by a real shell (Linux and macOS; CI runs it).
test('AFTER_APPIMAGE waits for the old process, then starts the app', { skip: process.platform === 'win32' && 'needs a POSIX shell' }, () => {
  const dir = tmp();
  try {
    const target = path.join(dir, 'app.sh'), out = path.join(dir, 'ran');
    fs.writeFileSync(target, `#!/bin/sh\necho started > "${out}"\n`, { mode: 0o755 });
    const r = spawnSync('/bin/sh', ['-c', AFTER_APPIMAGE, 'sh', '999999', target], { encoding: 'utf8' });   // pid 999999: already gone
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(out, 'utf8').trim(), 'started');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
