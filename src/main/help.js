// The help, backup and "away" IPC handlers, as a factory so they can be tested
// with a fake ipcMain. Everything here is local: nothing is sent anywhere.
// EVERY handler first asks `fromApp(e)` (the sender must be the app window,
// never an overlay) and does nothing else for any other sender.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const applog = require('./applog');

const NOT_ALLOWED = Object.freeze({ status: 'error', reason: 'not allowed' });
const CHANNELS = ['help:diagnostics', 'help:copy', 'help:export', 'help:import', 'help:reset', 'away:get', 'away:comeBack', 'away:showAnyway'];
const GPU_MAX = 200;
const COPY_MAX = 20000;

// What the restore confirmation says; kept in one place so the wording is tested.
const restoreDetail = (n, login = 'Start with Windows') => [
  `This restores ${n} cat${n === 1 ? '' : 's'} and the look and behaviour settings from the backup.`,
  'Cats with the same folder name are replaced; the old copy is kept once in restore-undo (in the DesktopPet data folder).',
  `This PC's ${login}, pause and screen choice are not changed.`,
].join('\n\n');

// What the reset confirmation (shown in the app window) says.
const resetDetail = (login = 'Start with Windows') => `This puts every setting back to its default, shows all your cats again and brings them back if they were paused. Your cats and photos are not touched. This PC's ${login} and screen choice are kept as they are.`;
const RESET_DETAIL = resetDetail();

// deps:
//   ipcMain, fromApp(e) -> bool, dialog, clipboard, fsApi (default fs)
//   parentWindow() -> BrowserWindow | undefined       (dialog parent)
//   getSettings() -> settings
//   replaceSettings(next) -> Promise                  (replace, not merge: per-cat entries not in `next` go away)
//   reloadCats() -> Promise; getCatIds() -> string[]  (every loaded cat, starter and user, after a reload)
//   facts(gpu) -> { version, platform, osVersion, arch, sessionType, trackerKind, displays, settings,
//                   catCount, shownCount, reducedMotionOS, catWords }
//   userRoot, userData, appVersion, appLog (applog instance), away (optional: snapshot/comeBack/showAnyway)
//   backupApi (default: ./backup.mjs), diagnosticsApi (default: ./diagnostics.mjs); change(patch) is accepted but unused here.
// Returns { channels, ready } where `ready` resolves when the ES modules are loaded.
function registerHelp(deps) {
  const { ipcMain, fromApp, dialog, clipboard, fsApi = fs, parentWindow = () => undefined, appLog, away } = deps;
  let backup = deps.backupApi, diagnostics = deps.diagnosticsApi;
  const ready = (async () => {
    if (!backup) backup = await import(pathToFileURL(path.join(__dirname, 'backup.mjs')).href);
    if (!diagnostics) diagnostics = await import(pathToFileURL(path.join(__dirname, 'diagnostics.mjs')).href);
  })();
  const log = (...a) => { try { appLog && appLog.write('ERROR', ...a); } catch { /* never throws */ } };
  const redactForUser = text => applog.redact(text, { home: applog.homeDir(), username: applog.userName(), words: (deps.facts({}).catWords || []) });

  // Wrap a handler: sender check first, then the work; an exception becomes an error result.
  const handle = (channel, fn) => ipcMain.handle(channel, async (e, ...args) => {
    if (!fromApp(e)) return NOT_ALLOWED;
    try { await ready; return await fn(...args); } catch (err) {
      log(`${channel} failed:`, err && err.message);
      return { status: 'error', reason: 'failed' };
    }
  });

  handle('help:diagnostics', gpu => {
    const f = deps.facts({});
    return diagnostics.buildDiagnostics({
      ...f, gpu: typeof gpu === 'string' && gpu.length <= GPU_MAX ? gpu : '',
      log: appLog ? appLog.recent(20) : [], home: applog.homeDir(), username: applog.userName(),
    });
  });

  handle('help:copy', text => { clipboard.writeText(redactForUser(String(text).slice(0, COPY_MAX))); return true; });

  handle('help:export', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const r = await dialog.showSaveDialog(parentWindow(), { title: 'Back up DesktopPet', defaultPath: `desktoppet-backup-${day}.json`, filters: [{ name: 'DesktopPet backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { status: 'cancelled' };
    try {
      const out = backup.writeBackup({ file: r.filePath, settings: deps.getSettings(), userRoot: deps.userRoot, appVersion: deps.appVersion, fsApi });
      return { status: 'saved', cats: out.cats, files: out.files, skipped: out.skipped, leftOut: out.leftOut };
    } catch (err) {
      log('backup failed:', err && err.message);
      return { status: 'error', reason: (err && err.message) || 'failed' };
    }
  });

  let restoring = false;   // one restore at a time, also while reloadCats() is awaited
  handle('help:import', async () => {
    if (restoring) return { status: 'error', reason: 'a restore is already running' };
    restoring = true;
    try { return await importBackup(); } finally { restoring = false; }
  });
  const importBackup = async () => {
    const r = await dialog.showOpenDialog(parentWindow(), { title: 'Restore a DesktopPet backup', properties: ['openFile'], filters: [{ name: 'DesktopPet backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { status: 'cancelled' };
    const file = r.filePaths[0];
    let valid;
    try {
      if (fsApi.statSync(file).size > backup.MAX_BACKUP_FILE_BYTES) return { status: 'error', reason: 'this file is too big to be a DesktopPet backup' };   // stat first, never read it
      valid = backup.validateBackup(JSON.parse(fsApi.readFileSync(file, 'utf8')));
    } catch { return { status: 'error', reason: 'this file could not be read as a DesktopPet backup' }; }
    if (!valid.ok) return { status: 'error', reason: valid.errors[0] };
    const n = valid.cats.length;
    const ask = await dialog.showMessageBox(parentWindow(), {
      type: 'question', buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1, title: 'DesktopPet',
      message: `Restore ${n} cat${n === 1 ? '' : 's'} and the settings from this backup?`, detail: restoreDetail(n, deps.loginLabel || undefined),
    });
    if (ask.response !== 0) return { status: 'cancelled' };
    const done = backup.restoreBackup(valid, { userRoot: deps.userRoot, userData: deps.userData, fsApi });
    if (!done.ok) { log('restore failed:', done.error && done.error.message, done.reason); return { status: 'error', reason: done.reason }; }
    try {
      await deps.reloadCats();   // the cats are in place; now the settings, for the cats that exist
      await deps.replaceSettings(backup.settingsAfterRestore(valid.settings, deps.getSettings(), deps.getCatIds()));
    } catch (err) {
      log('restore: applying settings failed:', err && err.message);
      return { status: 'error', reason: 'the cats were restored but the settings could not be applied' };
    }
    return { status: 'restored', cats: done.cats.length };
  };

  handle('help:reset', async () => {   // settings only: cats and their photos are not touched
    const cur = deps.getSettings() || {};   // this PC's startup entry and screen choice are not "settings to reset"
    await deps.replaceSettings({ ...backup.defaultSettings(), startWithWindows: !!cur.startWithWindows, display: Number.isFinite(cur.display) ? cur.display : null });
    return deps.getSettings();
  });

  if (away) {
    handle('away:get', () => away.snapshot());
    handle('away:comeBack', () => { away.comeBack(); return away.snapshot(); });
    handle('away:showAnyway', () => { away.showAnyway(); return away.snapshot(); });
  }

  return { channels: away ? CHANNELS : CHANNELS.slice(0, 5), ready };
}

module.exports = { registerHelp, CHANNELS, NOT_ALLOWED, restoreDetail, RESET_DETAIL, resetDetail };
