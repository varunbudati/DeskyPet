// Cat folders on disk: <root>/<id>/cat.json plus photos. Starter cats ship in
// assets/cats, user cats live in <userData>/cats. Main process and node tests.

import fs from 'node:fs';
import path from 'node:path';
import { RESERVED_IDS, slugify, normalizeCat, normalizePairs } from '../renderer/logic/catdef.mjs';
import { checkPoseRequest, appendPose, poseFile } from '../renderer/logic/addpose.mjs';

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// A JSON file, read the same with or without a UTF-8 byte order mark (Windows
// Notepad and PowerShell 5 write one).
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

// Write the whole file or nothing: a temp file renamed over the old one.
function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Drop poses (and their entries in the states' lists) whose files are not on disk.
function dropMissingPoses(cat, folder, errors) {
  if (!cat.photos) return;
  const poses = Object.create(null);
  for (const [name, p] of Object.entries(cat.photos.poses)) {
    const files = [p.file, ...(p.frames || [])];
    const missing = files.find(f => !isFile(path.join(folder, f)));
    if (missing) errors.push(`pose ${name}: missing file ${missing}`);
    else poses[name] = p;
  }
  if (Object.keys(poses).length === 0) { cat.photos = null; return; }
  const states = Object.create(null);
  for (const [s, list] of Object.entries(cat.photos.states)) {
    const kept = list.filter(n => poses[n]);
    if (kept.length) states[s] = kept;
  }
  cat.photos = { poses, states };
}

// A revision for some files of a folder: it changes when any of them is
// rewritten (its size or modified time changes, even to an older time, as a
// copied file keeps its own). The renderers put it in the pictures' URLs, so a
// redone pose with the same file name is fetched again, not served from cache.
// null when none of the files is there.
function revision(folder, files) {
  let h = 0x811c9dc5, seen = false;
  for (const f of files) {
    let s;
    try { s = fs.statSync(path.join(folder, f)); } catch { continue; }
    seen = true;
    const key = `${f}\0${s.size}\0${s.mtimeMs}\0`;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  }
  return seen ? (h >>> 0).toString(36) : null;
}

const photoFiles = cat => (cat.photos ? Object.values(cat.photos.poses).flatMap(p => [p.file, ...(p.frames || [])]) : []);

// The pair sprites of the starter root. A pairs.json that cannot be read, or an
// entry that is unsafe or invalid, is reported in `problems` (and skipped).
function loadPairs(root, problems) {
  const out = {};
  const file = path.join(root.dir, 'pairs.json');
  if (!isFile(file)) return out;
  const problem = msg => problems.push({ id: 'pairs.json', dir: root.dir, errors: [msg] });
  let raw;
  try { raw = readJson(file); } catch (e) { problem(`cannot read pairs.json: ${e.message}`); return out; }
  if (!isObj(raw)) { problem('pairs.json must hold a JSON object'); return out; }
  const r = normalizePairs(raw);
  for (const msg of r.errors) problem(msg);
  for (const [key, pair] of Object.entries(r.pairs)) {
    out[key] = { cuddles: pair.cuddles.map(c => ({ url: root.urlBase + c.file, h: c.h, facing: c.facing })) };
    const rev = revision(root.dir, pair.cuddles.map(c => c.file));
    if (rev) out[key].rev = rev;
  }
  return out;
}

export function loadCats(roots) {
  const cats = [];
  const problems = [];
  let pairs = {};
  for (const root of roots) {
    if (root.source === 'starter') pairs = { ...pairs, ...loadPairs(root, problems) };
    if (!isDir(root.dir)) continue;
    for (const ent of fs.readdirSync(root.dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const id = ent.name;
      if (root.source === 'starter' && id === 'pairs') continue; // pair sprites, not a cat
      const dir = path.join(root.dir, id);
      if (slugify(id) !== id) { problems.push({ id, dir, errors: ['folder name is not a valid id'] }); continue; }
      if (root.source === 'user' && RESERVED_IDS.includes(id)) { problems.push({ id, dir, errors: ['id is reserved for a starter cat'] }); continue; }
      let raw;
      try { raw = readJson(path.join(dir, 'cat.json')); } catch (e) {
        problems.push({ id, dir, errors: [`cannot read cat.json: ${e.code === 'ENOENT' ? 'missing' : e.message}`] });
        continue;
      }
      const r = normalizeCat(raw, { id, source: root.source });
      if (!r.ok) { problems.push({ id, dir, errors: r.errors }); continue; }
      const errors = [...r.errors];
      dropMissingPoses(r.cat, dir, errors);
      if (errors.length) problems.push({ id, dir, errors });
      cats.push({ ...r.cat, dir, baseUrl: root.urlBase + id + '/', rev: revision(dir, ['cat.json', ...photoFiles(r.cat)]) });
    }
  }
  return { cats, problems, pairs };
}

// A one-pose state is written as a plain string, as cat.json has always had it.
export function serialize(cat) {
  const out = { schemaVersion: 1, id: cat.id, name: cat.name, pixel: cat.pixel, traits: cat.traits };
  if (cat.photos) {
    const states = Object.fromEntries(Object.entries(cat.photos.states).map(([s, l]) => [s, l.length === 1 ? l[0] : l]));
    out.photos = { ...cat.photos, states };
  }
  return JSON.stringify(out, null, 2) + '\n';
}

// A free id for a new user cat: the name's slug, or slug-2, slug-3... when the
// id is reserved, already loaded, a folder exists, or it is a Windows device name
// (CON, PRN, AUX, NUL, COM1-9, LPT1-9: such a folder cannot be made). Creates nothing.
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
export function uniqueUserId(userRoot, name, existingIds = []) {
  const taken = id => RESERVED_IDS.includes(id) || DEVICE.test(id) || existingIds.includes(id) || fs.existsSync(path.join(userRoot, id));
  const base = slugify(name);
  let id = base;
  for (let n = 2; taken(id); n++) {
    const suffix = `-${n}`;
    id = base.slice(0, 24 - suffix.length).replace(/-+$/, '') + suffix;
  }
  return id;
}

export function saveUserCat(userRoot, { name, pixel, traits }, existingIds = []) {
  const r = normalizeCat({ name, pixel, traits }, { id: '', source: 'user' });
  if (!r.ok) throw new Error(r.errors.join('; '));
  fs.mkdirSync(userRoot, { recursive: true });
  const id = uniqueUserId(userRoot, name, existingIds);
  r.cat.id = id;
  const dir = path.join(userRoot, id);
  fs.mkdirSync(dir);
  try { writeAtomic(path.join(dir, 'cat.json'), serialize(r.cat)); } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true }); // do not leave an empty folder that burns the id
    throw e;
  }
  return { id };
}

// Where the AI assistant is told to write a cat: the folder of the loaded user
// cat `id` (adding photos to a cat that already exists), or else a new folder
// named after `name` (not created here). Starter cats are refused.
export function promptCatDir(userRoot, { name, id }, cats) {
  if (id != null) {
    const cat = cats.find(c => c.id === id);
    if (!cat || cat.source !== 'user' || RESERVED_IDS.includes(id)) throw new Error(`not a user cat: ${id}`);
    return cat.dir;
  }
  return path.join(userRoot, uniqueUserId(userRoot, name, cats.map(c => c.id)));
}

// The text a person pastes into their AI assistant to add a cat. Paths with
// spaces are wrapped in double quotes.
export function buildPrompt({ name, photosDir, catDir, guidePath }) {
  const q = p => (/\s/.test(p) ? `"${p}"` : p);
  // A name with a newline or other control character could add lines to the prompt.
  name = String(name ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim();
  if (!name) throw new Error('a name is needed');
  return `Add my cat to DesktopPet. My cat is called ${name}, and the photos and videos are in ${q(photosDir)}. ` +
    `Follow the guide at ${q(guidePath)}: pick the clearest photo for each pose, cut them out, turn any good videos into loops, ` +
    `write the cat's profile into ${q(catDir)}, and show me the preview before finishing.`;
}

function userCatDir(userRoot, id) {
  if (typeof id !== 'string' || RESERVED_IDS.includes(id) || slugify(id) !== id) throw new Error(`not a user cat id: ${id}`);
  const dir = path.join(userRoot, id);
  if (!isDir(dir)) throw new Error(`no such user cat: ${id}`);
  return dir;
}

// Change a user cat's name, pixel design and traits (the app's editor). Only
// those three are rewritten (normalised); everything else in cat.json, her
// photos above all, stays exactly as stored, even entries the loader skips,
// so an edit in the app never loses an assistant's work.
export function updateUserCat(userRoot, id, patch) {
  const dir = userCatDir(userRoot, id);
  const file = path.join(dir, 'cat.json');
  const stored = readJson(file);
  if (!isObj(stored)) throw new Error('cat.json must hold a JSON object');
  const p = patch || {};
  const r = normalizeCat({
    name: p.name !== undefined ? p.name : stored.name,
    pixel: { ...(isObj(stored.pixel) ? stored.pixel : {}), ...(p.pixel || {}) },
    traits: { ...(isObj(stored.traits) ? stored.traits : {}), ...(p.traits || {}) },
  }, { id, source: 'user' });
  if (!r.ok) throw new Error(r.errors.join('; '));
  const { name, pixel, traits } = r.cat;
  writeAtomic(file, JSON.stringify({ ...stored, name, pixel, traits }, null, 2) + '\n');
}

export function removeUserCat(userRoot, id) {
  fs.rmSync(userCatDir(userRoot, id), { recursive: true, force: true });
}

// The size limits for a photo pose made in the app (bytes; pixels a side).
export const POSE_PNG = Object.freeze({ maxBytes: 8 * 1024 * 1024, minSide: 8, maxSide: 2048 });

const crc32 = (() => {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  return b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = t[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
})();

const PNG_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };   // colour type -> allowed bit depths

// What a PNG says about itself from its first and last bytes: { width, height, alpha },
// or throws. Only the signature, the IHDR chunk (with its checksum), the chunk lengths and the
// closing IEND chunk are read; nothing is decoded here.
export function pngInfo(bytes) {
  const b = Buffer.from(bytes.buffer ? bytes.buffer : bytes, bytes.byteOffset || 0, bytes.byteLength);
  const bad = () => new Error('not a PNG picture');
  if (b.length < 45 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a) throw bad();
  if (b.readUInt32BE(8) !== 13 || b.toString('latin1', 12, 16) !== 'IHDR') throw bad();
  if (crc32(b.subarray(12, 29)) !== b.readUInt32BE(29)) throw bad();
  if (b.readUInt32BE(b.length - 12) !== 0 || b.toString('latin1', b.length - 8, b.length - 4) !== 'IEND') throw bad();
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20), depth = b[24], colour = b[25];
  // The colour type must go with the bit depth (PNG spec table 11.1), and the file needs pixel data: at least one IDAT chunk between
  // IHDR and the closing IEND (each chunk's length is checked against the file, nothing is decoded).
  if (!PNG_DEPTHS[colour] || !PNG_DEPTHS[colour].includes(depth)) throw bad();
  let sawIdat = false;
  for (let p = 33; ;) {
    if (p + 12 > b.length) throw bad();
    const len = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8);
    if (len > b.length - p - 12) throw bad();
    if (type === 'IEND') { if (p !== b.length - 12) throw bad(); break; }
    if (type === 'IDAT') sawIdat = true;
    p += 12 + len;
  }
  if (!sawIdat) throw bad();
  return { width, height, alpha: colour === 4 || colour === 6 };
}

// Add one photo pose to a user cat: photos/<name>.png plus the entries in her
// cat.json (`poses`, and appended to each chosen state's list). `req` is
// { name, png, height, facing, states }: the name, height, facing and behaviours are
// checked (addpose.mjs), the picture must be a PNG with transparency and a sane
// size, and every path is built here from the validated name, never taken from the
// caller. The picture goes first and is removed again if cat.json cannot be
// written; an existing picture is never replaced. Everything else in cat.json is kept.
// Returns { ok: true, pose: { name, file, h, facing } } or { ok: false, why }; it does not throw.
export function addPhotoPose(userRoot, id, req) {
  let target = null;
  try {
    const dir = userCatDir(userRoot, id);
    const file = path.join(dir, 'cat.json');
    const stored = readJson(file);
    if (!isObj(stored)) return { ok: false, why: 'cat.json must hold a JSON object' };
    const existing = isObj(stored.photos) && isObj(stored.photos.poses) ? stored.photos.poses : null;
    const checked = checkPoseRequest(req, existing);
    if (!checked.ok) return { ok: false, why: checked.error };
    const png = req.png;
    if (!(png instanceof Uint8Array || png instanceof ArrayBuffer)) return { ok: false, why: 'no picture' };
    const bytes = png instanceof ArrayBuffer ? new Uint8Array(png) : png;
    if (bytes.byteLength > POSE_PNG.maxBytes) return { ok: false, why: 'the picture is too big' };
    let info;
    try { info = pngInfo(bytes); } catch (e) { return { ok: false, why: e.message }; }
    if (!info.alpha) return { ok: false, why: 'the picture has no transparent background' };
    const { minSide, maxSide } = POSE_PNG;
    if (info.width < minSide || info.height < minSide || info.width > maxSide || info.height > maxSide) {
      return { ok: false, why: `the picture must be ${minSide} to ${maxSide} pixels a side` };
    }
    const { name, h, facing } = checked.value;
    const photosDir = path.join(dir, 'photos');
    const dest = path.join(dir, ...poseFile(name).split('/'));
    if (path.dirname(dest) !== photosDir) return { ok: false, why: 'bad pose name' };   // belt and braces
    if (fs.existsSync(dest)) return { ok: false, why: `photos/${name}.png already exists` };
    let photos;
    try { photos = appendPose(stored.photos, checked.value); } catch (e) { return { ok: false, why: e.message }; }   // a full state, before any write
    fs.mkdirSync(photosDir, { recursive: true });
    try { fs.writeFileSync(dest, bytes, { flag: 'wx' }); } catch (e) {   // wx: never over a file that appeared meanwhile
      if (e.code === 'EEXIST') return { ok: false, why: `photos/${name}.png already exists` };
      fs.rmSync(dest, { force: true });   // a half-written picture
      throw e;
    }
    target = dest;
    writeAtomic(file, JSON.stringify({ ...stored, photos }, null, 2) + '\n');
    return { ok: true, pose: { name, file: poseFile(name), h, facing } };
  } catch (e) {
    if (target) fs.rmSync(target, { force: true });
    const m = String(e && e.message);
    return { ok: false, why: /^not a user cat id|^no such user cat/.test(m) ? m.replace(/^not a user cat id/, 'not a user cat') : 'could not save the pose' };
  }
}
