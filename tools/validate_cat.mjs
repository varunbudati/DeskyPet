// Checks a cat folder before DesktopPet loads it.
//   node validate_cat.mjs <cat folder>        (or: npm run validate-cat -- <cat folder>)
// Prints one line per problem, then "OK <id>: N poses, M states" or "FAILED <id>: K problems".
// Exits 0 only when there are no errors. Works from the repo (tools/) and from the
// flat kit folder, where catdef.mjs sits beside this file.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const local = path.join(here, 'catdef.mjs');
const { normalizeCat, slugify, isSafeRelPath, RESERVED_IDS, MAX_STATE_POSES, PERSONALITIES } = await import(
  pathToFileURL(fs.existsSync(local) ? local : path.join(here, '..', 'src', 'renderer', 'logic', 'catdef.mjs')).href);

const BRAIN_STATES = ['walk', 'stand', 'sit', 'pet', 'loaf', 'sleep', 'jump', 'fall', 'climb', 'held', 'cuddle', 'stretch', 'bat', 'bellyroll'];
const KNOWN_KEYS = ['schemaVersion', 'id', 'name', 'pixel', 'traits', 'photos'];
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
// Is the real path `file` inside the real folder `dir`? (Windows paths ignore case.)
const fold = p => (process.platform === 'win32' ? p.toLowerCase() : p);
const inside = (dir, file) => fold(file).startsWith(fold(dir) + path.sep);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// { errors, warnings, summary } for one cat folder. summary is null when the folder is too broken to count.
export function validateCatDir(dir) {
  const errors = [];
  const warnings = [];
  const abs = path.resolve(dir);
  const id = path.basename(abs);
  const result = () => ({ id, errors, warnings, summary: summaryOf(raw) });
  let raw = null;

  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    errors.push(`${abs} is not a folder`);
    return result();
  }
  if (slugify(id) !== id || id.length > 24) errors.push(`folder name "${id}" is not a valid cat id: use lowercase a-z, 0-9 and single dashes, at most 24 characters`);
  else if (RESERVED_IDS.includes(id)) errors.push(`"${id}" is a built-in cat; use another folder name`);

  const file = path.join(abs, 'cat.json');
  if (!isFile(file)) {
    errors.push('cat.json is missing in the cat folder; run make_cutout.py with --name to create it');
    return result();
  }
  // A UTF-8 byte order mark (Notepad, PowerShell 5) is fine, as in the app.
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    errors.push(`cat.json is not valid JSON: ${e.message}`);
    return result();
  }
  if (!isObj(raw)) {
    errors.push('cat.json must hold a JSON object');
    raw = null;
    return result();
  }

  const r = normalizeCat(raw, { id, source: 'user' });
  errors.push(...r.errors.map(e => `cat.json: ${e}`));

  for (const k of Object.keys(raw)) if (!KNOWN_KEYS.includes(k)) warnings.push(`unknown top-level key "${k}" is ignored`);
  if (!isObj(raw.pixel)) warnings.push('no "pixel" design: the pixel look will use the default tabby; write one to match the coat');

  if (isObj(raw.traits) && raw.traits.personality !== undefined && !PERSONALITIES.includes(raw.traits.personality)) {
    warnings.push(`traits.personality ${JSON.stringify(raw.traits.personality)} is not one of ${PERSONALITIES.join(', ')}: the cat will be balanced`);
  }

  const photos = raw.photos;
  if (photos === undefined) warnings.push('no "photos": the cat will use its pixel design in the photo look too');
  else if (!isObj(photos) || !isObj(photos.poses)) errors.push('photos must be an object with a "poses" object');
  else {
    if (Object.keys(photos.poses).length === 0) errors.push('photos.poses is empty: add at least one pose, or remove "photos"');
    // An unsafe path was already reported by normalizeCat: not checked again here.
    const realAbs = fs.realpathSync(abs);
    const check = (name, kind, rel) => {
      if (typeof rel !== 'string' || !isSafeRelPath(rel)) return;
      const full = path.join(abs, rel);
      if (!isFile(full)) { errors.push(`pose ${name}: ${kind} "${rel}" does not exist in the cat folder`); return; }
      if (!inside(realAbs, fs.realpathSync(full))) errors.push(`pose ${name}: ${kind} "${rel}" is a link to a file outside the cat folder`);
    };
    for (const [name, p] of Object.entries(photos.poses)) {
      if (!isObj(p)) continue; // normalizeCat already reported it
      check(name, 'file', p.file);
      if (Array.isArray(p.frames)) for (const f of p.frames) check(name, 'frame', f);
    }
    if (isObj(photos.states)) {
      for (const [state, pose] of Object.entries(photos.states)) {
        if (!BRAIN_STATES.includes(state)) warnings.push(`state "${state}" is not a behaviour DesktopPet uses (${BRAIN_STATES.join(', ')}), so it is ignored`);
        if (typeof pose !== 'string' && !Array.isArray(pose)) { errors.push(`state ${state}: must be a pose name or a list of pose names`); continue; }
        const names = [].concat(pose);
        if (names.length === 0) { warnings.push(`state ${state}: the list is empty, so it is ignored (the state borrows the sit photo)`); continue; }
        if (names.length > MAX_STATE_POSES) warnings.push(`state ${state}: lists ${names.length} poses; only the first ${MAX_STATE_POSES} are used`);
        for (const n of names) {
          if (typeof n !== 'string') errors.push(`state ${state}: a list entry is not a pose name`);
          else if (!Object.hasOwn(photos.poses, n)) errors.push(`state ${state}: names the pose "${n}", which is not in photos.poses`);
        }
      }
      if (!Object.hasOwn(photos.states, 'sit')) warnings.push('no "sit" state: poses without their own photo cannot borrow the sit photo, so they will show the first pose');
    } else warnings.push('photos has no "states": no behaviour will use a photo, so nothing shows in the photo look');
  }
  return result();
}

function summaryOf(raw) {
  if (!isObj(raw) || !isObj(raw.photos) || !isObj(raw.photos.poses)) return { poses: 0, states: 0 };
  return { poses: Object.keys(raw.photos.poses).length, states: isObj(raw.photos.states) ? Object.keys(raw.photos.states).length : 0 };
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node validate_cat.mjs <cat folder>');
    process.exitCode = 2;
    return;
  }
  const { id, errors, warnings, summary } = validateCatDir(dir);
  for (const e of errors) console.log(`ERROR ${e}`);
  for (const w of warnings) console.log(`WARN  ${w}`);
  if (errors.length) console.log(`FAILED ${id}: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  else console.log(`OK ${id}: ${summary.poses} poses, ${summary.states} states`);
  process.exitCode = errors.length ? 1 : 0;
}

// Run main() only when this file is the script node was started with (not when
// a test imports it). Real paths, and on Windows without regard to case, so a
// differently written path to the same file still counts.
function isMain() {
  if (!process.argv[1]) return false;
  try {
    const a = fs.realpathSync(path.resolve(process.argv[1]));
    const b = fs.realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch { return false; }
}
if (isMain()) main();
