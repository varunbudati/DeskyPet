// The Settings page's "Download and install": fetches the release file that
// updates this copy (picked and checked by updates.mjs), verifies it, and
// puts it in place. Runs only when the user clicks.
//   Windows   the installer, silently; it replaces the app and starts it again
//   macOS     the new DesktopPet.app swapped in for this one, then started
//   AppImage  the new file swapped in for this one, then started
//   .deb      handed to the system's software installer
// Where the app can't write to its own folder (a Mac app run from the
// download folder, an AppImage in a read-only place), the file is opened or
// shown instead, for the person to put in place.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');

class UpdateError extends Error {
  // reason: 'download' (network, size), 'checksum', or 'install'
  constructor(reason, message) { super(message); this.reason = reason; }
}

// How this copy was installed, which decides the file that updates it and
// how; null when it can't update itself (a development run, a portable
// build, the portable zip, a Linux install other than the AppImage or the
// .deb). `uninstaller` is whether the installer's uninstaller sits beside the
// exe: a zip copy has none, so it must not run the installer.
function installKind({ platform, arch, isPackaged, env, execPath, uninstaller = true }) {
  if (!isPackaged) return null;
  if (platform === 'win32') return uninstaller && !env.PORTABLE_EXECUTABLE_FILE ? 'nsis' : null;
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-arm64' : arch === 'x64' ? 'mac-x64' : null;
  if (platform === 'linux' && arch === 'x64') {
    if (execPath === '/opt/DesktopPet/desktoppet') return 'deb';
    // APPIMAGE is inherited by everything an AppImage starts, so it only
    // counts when this process really runs from inside that AppImage.
    if (env.APPIMAGE && env.APPDIR && execPath.startsWith(env.APPDIR + path.sep)) return 'appimage';
  }
  return null;
}

// What the person will see happen, for the button's note.
function howFor(kind) {
  if (!kind) return null;
  return kind === 'deb' ? 'installer' : 'restart';
}

// Streams `asset` ({ name, url, size, sha256 }) into `dir`, checking the size
// and SHA-256 as it comes; only a file that matches both gets its real name.
// onProgress(received, total) after each piece. Throws UpdateError.
async function download(asset, { fetch, dir, onProgress = () => {}, idleMs = 60000 }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  const part = file + '.part';
  const ctl = new AbortController();
  let idle = setTimeout(() => ctl.abort(), idleMs);
  const poke = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), idleMs); };
  const hash = crypto.createHash('sha256');
  let out = null, reader = null, received = 0;
  try {
    let res;
    try { res = await fetch(asset.url, { signal: ctl.signal }); } catch (err) { throw new UpdateError('download', err.message); }
    if (!res || !res.ok || !res.body) throw new UpdateError('download', `HTTP ${res ? res.status : 'no answer'}`);
    out = await fs.promises.open(part, 'w');
    reader = res.body.getReader();
    for (;;) {
      let step;
      try { step = await reader.read(); } catch (err) { throw new UpdateError('download', err.message); }
      if (step.done) break;
      poke();
      const buf = Buffer.from(step.value);
      received += buf.length;
      if (received > asset.size) throw new UpdateError('download', 'the file is larger than the release says');
      hash.update(buf);
      for (let at = 0; at < buf.length;) at += (await out.write(buf, at, buf.length - at)).bytesWritten;
      try { onProgress(received, asset.size); } catch { /* the window went away: keep downloading */ }
    }
    await out.close();
    out = null;
    if (received !== asset.size) throw new UpdateError('download', `got ${received} of ${asset.size} bytes`);
    if (hash.digest('hex') !== asset.sha256) throw new UpdateError('checksum', 'the file does not match the release checksum');
    fs.renameSync(part, file);
    return file;
  } catch (err) {
    if (reader) reader.cancel().catch(() => {});
    if (out) await out.close().catch(() => {});
    fs.rmSync(part, { force: true });
    throw err instanceof UpdateError ? err : new UpdateError('download', err.message);
  } finally {
    clearTimeout(idle);
    ctl.abort();   // nothing more is wanted from this connection
  }
}

// Hashes `file` again just before it is run or copied, so what runs is what was checked.
async function verifyFile(file, sha256) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== sha256) throw new UpdateError('checksum', `${path.basename(file)} changed after it was checked`);
}

// Old downloads, left after an update. Files younger than a day stay: one
// may still be open in an installer.
function cleanDownloads(dir, maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now()) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    const p = path.join(dir, n);
    try { if (now - fs.statSync(p).mtimeMs > maxAgeMs) fs.rmSync(p, { recursive: true, force: true }); } catch { /* in use: next time */ }
  }
}

// The .app bundle this process runs from, or null.
function macAppPath(execPath) {
  const app = path.resolve(execPath, '..', '..', '..');
  return app.endsWith('.app') ? app : null;
}

function writable(p) {
  try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; }
}

// Run once this process has exited ($1 is its pid): $2 is the app to start.
// The swap itself is already done, inside this process, so a failure can be
// reported before the app quits; the script only cleans up and starts it.
const WAIT = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; ';
const AFTER_MAC = WAIT + 'rm -rf "$3"; open "$2"';   // $3: the old bundle, moved aside
const AFTER_APPIMAGE = WAIT + 'exec "$2"';
const DETACHED = { detached: true, stdio: 'ignore' };
// The AppImage runtime's own variables describe the old file's mount.
const APPIMAGE_VARS = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD'];

const execFileP = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, err => (err ? reject(err) : resolve()));
});

// Starts `cmd` on its own, to outlive this process. Resolves once it is
// running; rejects if it could not start (a missing or quarantined file),
// which Node reports as an event rather than a throw.
function startDetached(spawnImpl, cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawnImpl(cmd, args, { ...DETACHED, ...opts }); } catch (err) { reject(err); return; }
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

// Copies DesktopPet.app out of the downloaded .dmg to a hidden folder beside
// the installed app, ready to swap in. Leaves nothing behind on failure.
async function stageMacApp(dmg, appPath, run) {
  const mnt = fs.mkdtempSync(path.join(os.tmpdir(), 'desktoppet-dmg-'));
  const staged = path.join(path.dirname(appPath), '.DesktopPet-update.app');
  try {
    await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, dmg]);
    try {
      fs.rmSync(staged, { recursive: true, force: true });
      await run('ditto', [path.join(mnt, 'DesktopPet.app'), staged]);
      return staged;
    } finally {
      await run('hdiutil', ['detach', mnt, '-quiet']).catch(() => {});
    }
  } catch (err) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw err;
  } finally {
    try { fs.rmdirSync(mnt); } catch { /* still mounted: the system removes it */ }
  }
}

// Moves `app` aside to `old` and `staged` into its place; puts `app` back if
// the second move fails. Renaming a running app's bundle is allowed on macOS.
function swapIn(app, staged, old) {
  fs.renameSync(app, old);
  try { fs.renameSync(staged, app); } catch (err) { fs.renameSync(old, app); throw err; }
}

// Puts the downloaded `file` in place for an install of `kind`, after hashing
// it once more against `sha256`. Returns { status: 'restarting' } (main then
// quits; the update starts the app again) or { status: 'opened', how:
// 'deb' | 'mac-drag' | 'appimage-folder' } when the person finishes it.
// Throws UpdateError ('checksum' or 'install'); the app is then unchanged.
async function install(kind, file, ctx) {
  const { pid, execPath, env, sha256, openPath, showItemInFolder, spawnImpl = spawn, run = execFileP } = ctx;
  const open = async how => {
    const err = await openPath(file);
    if (err) throw new UpdateError('install', err);
    return { status: 'opened', how };
  };
  try {
    await verifyFile(file, sha256);
    if (kind === 'nsis') {
      await startDetached(spawnImpl, file, ['/S', '--updated', '--force-run']);
      return { status: 'restarting' };
    }
    if (kind === 'mac-arm64' || kind === 'mac-x64') {
      const app = macAppPath(execPath);
      if (!app || !writable(app) || !writable(path.dirname(app))) return await open('mac-drag');
      const staged = await stageMacApp(file, app, run);
      const old = `${app}.old-${pid}`;
      try { swapIn(app, staged, old); } catch {
        fs.rmSync(staged, { recursive: true, force: true });
        return await open('mac-drag');   // macOS refused (App Management, permissions): the person drags it over
      }
      await startDetached(spawnImpl, '/bin/sh', ['-c', AFTER_MAC, 'sh', String(pid), app, old]);
      return { status: 'restarting' };
    }
    if (kind === 'appimage') {
      const target = env.APPIMAGE;
      if (!target || !writable(path.dirname(target))) { showItemInFolder(file); return { status: 'opened', how: 'appimage-folder' }; }
      const next = path.join(path.dirname(target), `.${path.basename(target)}.new`);
      fs.rmSync(next, { force: true });
      try {
        await fs.promises.copyFile(file, next, fs.constants.COPYFILE_EXCL);
        await verifyFile(next, sha256);
        fs.chmodSync(next, 0o755);
        fs.renameSync(next, target);   // the running copy keeps its old file open
      } catch (err) {
        fs.rmSync(next, { force: true });
        throw err;
      }
      const childEnv = { ...env };
      for (const k of APPIMAGE_VARS) delete childEnv[k];
      await startDetached(spawnImpl, '/bin/sh', ['-c', AFTER_APPIMAGE, 'sh', String(pid), target], { env: childEnv });
      return { status: 'restarting' };
    }
    if (kind === 'deb') return await open('deb');
  } catch (err) {
    throw err instanceof UpdateError ? err : new UpdateError('install', err.message);
  }
  throw new UpdateError('install', `this copy can't update itself (${kind})`);
}

module.exports = { UpdateError, installKind, howFor, download, verifyFile, cleanDownloads, macAppPath, swapIn, install, AFTER_MAC, AFTER_APPIMAGE };
