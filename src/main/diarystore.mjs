// The diary on disk: diary.json beside settings.json in the app's userData folder (counts only: see renderer/logic/diary.mjs).
//   loadDiary   never throws. A missing file is an empty diary; a zero-length, corrupt or oversized (> 1 MB) file is kept as
//               diary.json.bak and treated as empty; what is read is capped (14 dates, 12 cats a date) before it is processed.
//   saveDiary   all-or-nothing: written to diary.json.tmp, then renamed over the old file (no fsync is claimed).
//   wipeDiary   turning the diary off: unlinks diary.json, diary.json.bak and diary.json.tmp. Returns true when nothing is left,
//               false when an unlink failed (the keeper tries again on its minute timer while the switch is off).
//   registerDiary   the one IPC channel, diary:get, answering the app window only.
//   createDiaryKeeper   the main process's minute-timer logic around a diary source (the brain's diary part).
import nodeFs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { normalizeDiary } from '../renderer/logic/diary.mjs';

const require = createRequire(import.meta.url);
const { appOnly } = require('./guard.js');

export const MAX_BYTES = 1024 * 1024;
const fileIn = dir => path.join(dir, 'diary.json');
const bakIn = dir => path.join(dir, 'diary.json.bak');
const tmpIn = dir => path.join(dir, 'diary.json.tmp');
const exists = (fs, p) => { try { fs.statSync(p); return true; } catch { return false; } };

function keepBackup(fs, dir) {
  try { fs.renameSync(fileIn(dir), bakIn(dir)); } catch { /* nothing more to do: the file stays and is read as empty again */ }
}

// -> { 'YYYY-MM-DD': { catId: counts } }
export function loadDiary(dir, { fs = nodeFs } = {}) {
  const file = fileIn(dir);
  let size;
  try { size = fs.statSync(file).size; } catch { return {}; }   // missing: an empty diary, nothing to back up
  if (size === 0 || size > MAX_BYTES) { keepBackup(fs, dir); return {}; }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { keepBackup(fs, dir); return {}; }
  return normalizeDiary(raw);
}

export function saveDiary(dir, days, { fs = nodeFs } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const text = JSON.stringify({ v: 1, days: normalizeDiary({ days }) });
  if (text.length > MAX_BYTES) throw new Error('the diary is too large to save');
  const tmp = tmpIn(dir);
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, fileIn(dir));
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* it may not exist */ }
    throw err;
  }
}

export function wipeDiary(dir, { fs = nodeFs } = {}) {
  let clean = true;
  for (const p of [fileIn(dir), bakIn(dir), tmpIn(dir)]) {
    try { fs.unlinkSync(p); } catch (err) { if (err?.code !== 'ENOENT') clean = false; }
  }
  return clean;
}

export const diaryFilesExist = (dir, { fs = nodeFs } = {}) => [fileIn(dir), bakIn(dir), tmpIn(dir)].some(p => exists(fs, p));

// The app window asks for { enabled, today, days } and gets a plain copy; any other sender gets null (guard.js appOnly).
export function registerDiary({ ipcMain, fromApp, get }) {
  appOnly(ipcMain, fromApp).handle('diary:get', () => {
    try {
      const r = get();
      return { enabled: !!r?.enabled, today: typeof r?.today === 'string' ? r.today : '', days: r?.enabled && r.days ? structuredClone(r.days) : {} };
    } catch { return { enabled: false, today: '', days: {} }; }
  });
}

// The main process's side of the diary. `source()` returns the brain's diary part (brain.part('diary')) or null;
// `enabled()` is settings.diary. Wire it like this in main.js:
//   keeper = createDiaryKeeper({ dir: app.getPath('userData'), source: () => brain.part('diary'), enabled: () => settings.diary !== false, log })
//   after brain.setSettings(settings): keeper.start();   setInterval(guarded(() => keeper.minute()), 60000);
//   in change(): if (settings.diary !== prev.diary) keeper.changed();   before quit (after finishBrain): keeper.flush();
//   registerDiary({ ipcMain, fromApp, get: () => keeper.get() })
export function createDiaryKeeper({ dir, source, enabled, store = { load: loadDiary, save: saveDiary, wipe: wipeDiary, exists: diaryFilesExist }, log = () => {} }) {
  const warn = (what, err) => { try { log(`${what}: ${err?.message || err}`); } catch { /* logging must not throw */ } };
  function wipe() {
    let ok = false;
    try { ok = store.wipe(dir) !== false; } catch (err) { warn('could not delete the diary', err); }
    if (!ok) warn('could not delete the diary', 'a file is still there; trying again in a minute');
    return ok;
  }
  function save() {
    const part = source();
    if (!part || !part.dirty) return false;
    try {
      const days = part.snapshot();
      if (Object.keys(days).length) store.save(dir, days);   // nothing to say: no file (a fresh start after the switch was off)
      part.markSaved();
      return true;
    }
    catch (err) { warn('could not save the diary (kept in memory)', err); return false; }
  }
  return {
    // After the brain has its settings: read the file into the part (on), or make sure no file stays (off).
    start() {
      const part = source();
      if (enabled()) { if (part) { try { part.load(store.load(dir)); } catch (err) { warn('could not read the diary', err); } } }
      else wipe();
    },
    // Once a minute: save when something changed; while off, delete again if a file is still there.
    minute() { if (enabled()) save(); else if (store.exists(dir)) wipe(); },
    // The switch changed: off deletes now (a failure is retried by minute()).
    changed() { if (!enabled()) wipe(); },
    // Before quit.
    flush() { if (enabled()) save(); else wipe(); },
    get() { const part = source(); return { enabled: !!part?.enabled && enabled(), today: part?.today?.() ?? '', days: part?.enabled && enabled() ? part.snapshot() : {} }; },
  };
}
