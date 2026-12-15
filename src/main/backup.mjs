// Back up and restore: settings plus the user's own cats folder, as ONE JSON
// file (the project has no zip helper, so the cat files are stored inside the
// JSON as base64; no new dependency).
//
// Restore is all-or-nothing:
//   validateBackup  - format, version, caps, safe paths, no duplicates, sane cat.json
//   stage           - every file written to <userData>/restore-<random>/ (same volume as the cats folder)
//   load            - the staged cats go through the app's own catstore.loadCats; ANY problem rejects the whole backup
//   swap            - each existing cat folder moves to <userData>/restore-undo/<id>, the staged folder is renamed in;
//                     any failure rolls back; the staging folder is always deleted
// Settings are applied by the caller only after the swap succeeded.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeSettings } from '../renderer/logic/settings.mjs';
import { slugify, RESERVED_IDS, normalizeCat } from '../renderer/logic/catdef.mjs';
import { loadCats } from './catstore.mjs';

export const FORMAT = 'desktoppet-backup';
export const FORMAT_VERSION = 1;
export const MAX_FILES = 3000;
export const MAX_BYTES = 100 * 1024 * 1024;     // all cat files together
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_BACKUP_FILE_BYTES = 150 * 1024 * 1024;   // the JSON on disk: MAX_BYTES as base64 plus the framing
const OK_EXT = new Set(['.json', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.glb', '.txt', '.md']);
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/;
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;   // Windows device names, with or without an extension

// A relative path inside the cats folder: `/` separated, 2 to 4 parts, a cat id first. Every part
// must also be a legal Windows name: no device names, no trailing dot or space.
export function safeRel(rel) {
  if (typeof rel !== 'string' || rel.length > 300 || rel.includes('\\') || rel.includes('\0')) return false;
  const parts = rel.split('/');
  if (parts.length < 2 || parts.length > 4) return false;
  if (!parts.every(p => SEGMENT.test(p) && p !== '.' && !p.includes('..') && !/[. ]$/.test(p) && !DEVICE.test(p.split('.')[0]))) return false;
  if (slugify(parts[0]) !== parts[0] || RESERVED_IDS.includes(parts[0])) return false;
  return OK_EXT.has(path.extname(parts[parts.length - 1]).toLowerCase());
}

// Files of a cats folder that can be backed up, and how many were left out (unsafe name,
// unsupported type, nested too deep, not a plain file).
function walk(root, fsApi, rel = '', out = { files: [], skipped: 0 }) {
  let entries;
  try { entries = fsApi.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { if (rel) out.skipped++; return out; }   // an unreadable folder is counted
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, fsApi, r, out);
    else if (e.isFile() && safeRel(r)) out.files.push(r);
    else out.skipped++;
  }
  return out;
}

// -> { bundle, skipped, leftOut }. Throws when the folders are over the caps. The size of each file is
// read with stat BEFORE it is read. A cat the app's own loader reports a problem for (a pose photo
// deleted by hand, a folder with no cat.json) would make the whole backup unrestorable, so it is left
// out and named in `leftOut` (its files are not counted in `skipped`).
export function createBackup({ settings, userRoot, appVersion, now = () => new Date(), fsApi = fs, caps = {}, load = loadCats }) {
  const maxFiles = caps.maxFiles ?? MAX_FILES, maxBytes = caps.maxBytes ?? MAX_BYTES, maxFile = caps.maxFileBytes ?? MAX_FILE_BYTES;
  const found = walk(userRoot, fsApi);
  const broken = new Set(load([{ dir: userRoot, source: 'user', urlBase: 'user://cats/' }]).problems.map(p => p.id));
  const leftOut = [...new Set(found.files.map(r => r.split('/')[0]))].filter(id => broken.has(id)).sort();
  const files = [];
  let total = 0;
  const tooBig = () => { throw new Error('your cat folders are too big to back up in one file'); };
  const keep = found.files.filter(r => !leftOut.includes(r.split('/')[0]));
  if (keep.length > maxFiles) tooBig();
  for (const rel of keep) {
    const p = path.join(userRoot, ...rel.split('/'));
    const size = fsApi.statSync(p).size;
    total += size;
    if (size > maxFile || total > maxBytes) tooBig();
    const buf = fsApi.readFileSync(p);
    files.push({ path: rel, data: buf.toString('base64') });
  }
  const bundle = { format: FORMAT, formatVersion: FORMAT_VERSION, appVersion, created: now().toISOString(), settings: normalizeSettings(settings), files };
  return { bundle, skipped: found.skipped, leftOut };
}

// Write the backup to `file` atomically (file.tmp, then rename), so a crash never leaves a truncated
// file over the user's previous backup. -> { cats, files, skipped, leftOut }.
export function writeBackup({ file, fsApi = fs, ...opts }) {
  const { bundle, skipped, leftOut } = createBackup({ fsApi, ...opts });
  const tmp = file + '.tmp';
  try {
    fsApi.writeFileSync(tmp, JSON.stringify(bundle));
    fsApi.renameSync(tmp, file);
  } catch (err) {
    try { fsApi.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
  return { cats: new Set(bundle.files.map(f => f.path.split('/')[0])).size, files: bundle.files.length, skipped, leftOut };
}

// Check a parsed backup; returns { ok, errors, settings, files, cats }. Never touches the disk.
// `caps` is for tests only.
export function validateBackup(bundle, caps = {}) {
  const maxFiles = caps.maxFiles ?? MAX_FILES, maxBytes = caps.maxBytes ?? MAX_BYTES, maxFile = caps.maxFileBytes ?? MAX_FILE_BYTES;
  const bad = errors => ({ ok: false, errors });
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return bad(['this is not a DesktopPet backup']);
  if (bundle.format !== FORMAT) return bad(['this is not a DesktopPet backup']);
  if (bundle.formatVersion !== FORMAT_VERSION) return bad([`backup version ${String(bundle.formatVersion).slice(0, 12)} is not supported`]);
  if (!bundle.settings || typeof bundle.settings !== 'object' || Array.isArray(bundle.settings)) return bad(['the backup has no settings']);
  if (!Array.isArray(bundle.files) || bundle.files.length > maxFiles) return bad(['the backup has a bad file list']);
  const files = [], seen = new Set();
  let total = 0;
  for (const f of bundle.files) {
    if (!f || typeof f.path !== 'string' || typeof f.data !== 'string' || !safeRel(f.path)) return bad([`unsafe or malformed file entry: ${String(f?.path).slice(0, 60)}`]);
    if (seen.has(f.path.toLowerCase())) return bad([`file listed twice: ${f.path}`]);
    seen.add(f.path.toLowerCase());
    if (Math.floor(f.data.length * 3 / 4) > maxFile) return bad(['the backup is too big']);   // before decoding
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(f.data)) return bad([`file data is not valid: ${f.path}`]);
    const buf = Buffer.from(f.data, 'base64');
    total += buf.length;
    if (buf.length > maxFile || total > maxBytes) return bad(['the backup is too big']);
    files.push({ path: f.path, buf });
  }
  const cats = [...new Set(files.map(f => f.path.split('/')[0]))];
  for (const id of cats) {
    const cj = files.find(f => f.path === `${id}/cat.json`);
    if (!cj) return bad([`cat "${id}" has no cat.json`]);
    let raw;
    try { raw = JSON.parse(cj.buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { return bad([`cat "${id}" has a broken cat.json`]); }
    const r = normalizeCat(raw, { id, source: 'user' });   // {} parses but is not a cat
    if (!r.ok) return bad([`cat "${id}" has a cat.json the app cannot use: ${String(r.errors[0]).slice(0, 80)}`]);
  }
  return { ok: true, errors: [], settings: normalizeSettings(bundle.settings), files, cats };
}

// Remove staging folders a crash may have left (never restore-undo).
export function cleanStaging(userData, fsApi = fs) {
  let names = [];
  try { names = fsApi.readdirSync(userData); } catch { return; }
  for (const n of names) if (/^restore-[0-9a-f]{12}$/.test(n)) { try { fsApi.rmSync(path.join(userData, n), { recursive: true, force: true }); } catch { /* ignore */ } }
}

const SWAPPING = '.swapping';   // exists in restore-undo only while a swap runs (or could not be undone)

// Call at start-up. If a restore was interrupted (a crash, or a rollback that failed), a cat may be
// only in restore-undo: move it back when cats/<id> is missing. Does nothing without the marker, so a
// cat the user deleted later is never brought back. -> the ids put back.
export function recoverRestore(userData, userRoot, fsApi = fs) {
  const undoRoot = path.join(userData, 'restore-undo');
  const back = [];
  if (!fsApi.existsSync(path.join(undoRoot, SWAPPING))) return back;
  let ids = [];
  try { ids = String(fsApi.readFileSync(path.join(undoRoot, SWAPPING), 'utf8')).split('\n').filter(Boolean); } catch { return back; }
  let failed = false;
  for (const id of ids) {   // only the cats the interrupted restore was working on; other undo copies are left alone
    if (!/^[a-z0-9-]+$/.test(id)) continue;
    const dest = path.join(userRoot, id), plain = path.join(undoRoot, id), pending = plain + '.new';
    try {
      if (!fsApi.existsSync(dest)) {
        const from = fsApi.existsSync(pending) ? pending : fsApi.existsSync(plain) ? plain : null;
        if (from) { fsApi.renameSync(from, dest); back.push(id); }
      } else if (fsApi.existsSync(pending)) {   // the new cat is in place; file its old copy as the undo copy
        fsApi.rmSync(plain, { recursive: true, force: true });
        fsApi.renameSync(pending, plain);
      }
    } catch { failed = true; }
  }
  if (!failed) { try { fsApi.rmSync(path.join(undoRoot, SWAPPING), { force: true }); } catch { /* ignore */ } }
  return back;
}

// Restore a validated backup into `userRoot`, all or nothing (see the top of this file).
// -> { ok: true, cats } or { ok: false, reason }. Never throws. Leaves no staging folder behind.
export function restoreBackup(valid, { userRoot, userData = path.dirname(userRoot), fsApi = fs, load = loadCats, random = () => crypto.randomBytes(6).toString('hex') } = {}) {
  const stage = path.join(userData, `restore-${random()}`);
  const undoRoot = path.join(userData, 'restore-undo');
  const marker = path.join(undoRoot, SWAPPING);
  const moved = [], placed = [];
  const rm = p => { try { fsApi.rmSync(p, { recursive: true, force: true }); return true; } catch { return false; } };
  try {
    recoverRestore(userData, userRoot, fsApi);
    cleanStaging(userData, fsApi);
    fsApi.mkdirSync(stage, { recursive: true });
    for (const f of valid.files) {
      const target = path.join(stage, ...f.path.split('/'));
      if (path.relative(stage, target).startsWith('..')) throw new Error('unsafe path');
      fsApi.mkdirSync(path.dirname(target), { recursive: true });
      fsApi.writeFileSync(target, f.buf);
    }
    const staged = load([{ dir: stage, source: 'user', urlBase: 'user://restore/' }]);
    if (staged.problems.length || staged.cats.length !== valid.cats.length) {
      const p = staged.problems[0];
      return { ok: false, reason: p ? `cat "${p.id}" has a problem: ${String(p.errors[0]).slice(0, 100)}` : 'a cat in the backup could not be loaded' };
    }
    fsApi.mkdirSync(userRoot, { recursive: true });
    fsApi.mkdirSync(undoRoot, { recursive: true });
    fsApi.writeFileSync(marker, valid.cats.join('\n'));
    let failure;
    try {
      for (const id of valid.cats) {
        const dest = path.join(userRoot, id), undo = path.join(undoRoot, id), incoming = undo + '.new';
        const had = fsApi.existsSync(dest);
        if (had) { rm(incoming); fsApi.renameSync(dest, incoming); moved.push(id); }   // the old undo copy is not touched yet
        fsApi.renameSync(path.join(stage, id), dest);
        placed.push(id);
        if (had) { fsApi.rmSync(undo, { recursive: true, force: true }); fsApi.renameSync(incoming, undo); }   // now the old copy replaces the older one
      }
    } catch (err) {
      failure = err;
    }
    if (!failure) { rm(marker); return { ok: true, cats: [...valid.cats] }; }
    // Roll back: remove what was placed, then put each moved-aside old copy back (it is either still
    // under its `.new` name or already filed under its id).
    const stuck = [];
    for (const id of [...placed].reverse()) if (!rm(path.join(userRoot, id))) stuck.push(id);
    for (const id of [...moved].reverse()) {
      const dest = path.join(userRoot, id);
      try {
        if (fsApi.existsSync(dest)) continue;
        const from = fsApi.existsSync(path.join(undoRoot, id + '.new')) ? path.join(undoRoot, id + '.new') : path.join(undoRoot, id);
        fsApi.renameSync(from, dest);
      } catch { stuck.push(id); }
    }
    if (!stuck.length) { rm(marker); try { fsApi.rmdirSync(undoRoot); } catch { /* not empty: fine */ } return { ok: false, reason: 'the backup could not be written; your cats were left as they were', error: failure }; }
    return { ok: false, partial: true, error: failure, stuck,
      reason: `the backup could not be written and the old copy of ${[...new Set(stuck)].join(', ')} could not be put back; it is in the restore-undo folder of the DesktopPet data folder, and DesktopPet puts it back the next time it starts` };
  } catch (err) {
    rm(stage);
    return { ok: false, reason: 'the backup could not be written; your cats were left as they were', error: err };
  } finally {
    rm(stage);
  }
}

// The settings to apply after a restore: the backup's look-and-feel, but never this PC's own
// startWithWindows, paused or display, and per-cat entries only for cats that exist now.
// `known` is the ids of every loaded cat (starter and user) after the restore.
export function settingsAfterRestore(restored, local, known) {
  const keep = new Set(known);
  const cats = {};
  for (const [id, entry] of Object.entries(restored.cats || {})) if (keep.has(id)) cats[id] = entry;
  const l = normalizeSettings(local);
  return { ...restored, startWithWindows: l.startWithWindows, paused: l.paused, display: l.display, cats };
}

export const defaultSettings = () => normalizeSettings(undefined);
