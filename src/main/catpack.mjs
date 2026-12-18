// Cat files: one cat as one shareable file, <Name>.deskycat.
//
// A .deskycat is ONE JSON file (no zip, so no zip risks), in the style of the 1.7.0 backup:
//   { format: 'desktoppet-cat', version: 1, app, cat, files: { 'photos/<name>': <base64> } }
// `cat` is the cat's normalised cat.json; `files` holds only the pictures it names.
//
// The file comes from a stranger, so:
//   readPack    pure. The size is checked before JSON.parse; then format, version, every path, every size
//               (before decoding), every picture by its magic bytes, and the cat through normalizeCat.
//   importPack  stages in <userData>/import-<random>/, makes the staged cat load through the app's own
//               catstore.loadCats with no problems, and only then renames her into the cats folder. It never
//               overwrites a folder, and the staging folder is always removed.
//   Main never opens a path the renderer gave it: the bytes arrive over IPC, and the save dialog is main's.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeCat, slugify, RESERVED_IDS } from '../renderer/logic/catdef.mjs';
import { serialize, loadCats, uniqueUserId } from './catstore.mjs';

export const FORMAT = 'desktoppet-cat';
export const VERSION = 1;
export const EXT = '.deskycat';
// Owner choice: the two starter cats are his own and ship with the app, so they get no export.
export const ALLOW_STARTER_EXPORT = false;

export const LIMITS = Object.freeze({
  fileBytes: 25 * 2 ** 20,       // the .deskycat file itself
  files: 200,                    // pictures in it
  pictureBytes: 12 * 2 ** 20,    // one picture, decoded
  catJsonBytes: 256 * 2 ** 10,   // the cat's description
  totalBytes: 60 * 2 ** 20,      // all pictures, decoded
  depth: 3,                      // folders + file name
});
const MAX_SIDE = 4096, MAX_PIXELS = 16e6;   // a small file can still hold a picture that is enormous once drawn (real poses are at most 2048 a side)

export class PackError extends Error {
  constructor(msg) { super(msg); this.name = 'PackError'; }
}
const bad = msg => { throw new PackError(msg); };
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const mb = n => `${Math.round(n / 2 ** 20)} MB`;

/* ---------------- paths ---------------- */

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp'];
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 _.\-]*$/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// A picture's path inside a cat file: forward slashes, a few plain segments, a png/jpg/webp name.
// -> the reason it is refused, or null.
export function badPackPath(name) {
  if (typeof name !== 'string' || name === '') return 'an empty file name';
  if (name.length > 100) return 'a file name that is too long';
  if (/[\x00-\x1f\x7f\\:*?"<>|]/.test(name)) return 'a file name with a forbidden character';
  if (name.startsWith('/')) return 'an absolute path';
  const segs = name.split('/');
  for (const s of segs) {
    if (s === '..' || s === '.') return 'a path that climbs out of the folder (..)';
    if (!SEGMENT.test(s) || /[. ]$/.test(s) || s.includes('..')) return 'an unusual file name';
    if (WIN_RESERVED.test(s)) return 'a reserved file name';
  }
  if (segs.length > LIMITS.depth) return 'folders nested too deep';
  if (!IMAGE_EXT.includes(path.posix.extname(name).toLowerCase())) return 'a file that is not a png, jpg or webp picture';
  return null;
}

/* ---------------- pictures: size, then metadata ---------------- */

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// What a PNG needs to show: size, colours, transparency, pixels, animation. Text, EXIF, time and the rest go.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'acTL', 'fcTL', 'fdAT']);

function stripPng(b) {
  if (b.length < 33 || !b.subarray(0, 8).equals(PNG_SIG)) bad('a .png file is not a PNG picture');
  const parts = [PNG_SIG];
  let p = 8, ended = false, sawHeader = false;
  while (p < b.length && !ended) {
    if (p + 12 > b.length) bad('a PNG picture is cut short');
    const len = b.readUInt32BE(p);
    const type = b.toString('latin1', p + 4, p + 8);
    if (len > b.length || p + 12 + len > b.length) bad('a PNG picture is cut short');
    if (p === 8 && type !== 'IHDR') bad('a PNG picture is damaged');
    if (type === 'IHDR') sawHeader = true;
    if (PNG_KEEP.has(type)) parts.push(b.subarray(p, p + 12 + len));
    if (type === 'IEND') ended = true;
    p += 12 + len;
  }
  if (!sawHeader || !ended) bad('a PNG picture is damaged');
  return Buffer.concat(parts);
}

// Which marker segments stay. APP0 only as JFIF, APP2 only as an ICC colour profile, APP14 (Adobe colour) stays;
// every other APPn (EXIF, XMP, IPTC, MPF...) and comments go. The one thing taken from an EXIF block is the picture's
// rotation, and it is not kept either: stripJpeg writes it again as a segment of its own (see exifOrientation).
function keepJpegSegment(m, b, p, len) {
  if (m === 0xfe) return false;
  if (m < 0xe0 || m > 0xef) return true;
  const id = (s) => b.toString('latin1', p + 4, p + 4 + s.length) === s && len >= 2 + s.length;
  if (m === 0xe0) return id('JFIF\0');
  if (m === 0xe2) return id('ICC_PROFILE\0');
  return m === 0xee;
}

// The Orientation (2..8) of the EXIF block in the APP1 segment at b[p] (marker, length, then `len - 2` payload bytes
// that are known to be inside b), or 0 when there is none, it is 1 (upright), or anything about the block is wrong.
// Every read is bounds-checked against the payload and nothing here throws.
function exifOrientation(b, p, len) {
  const t = b.subarray(p + 4 + 6, p + 2 + len);                // the TIFF block after 'Exif\0\0'
  if (t.length < 8) return 0;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return 0;
  const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  if (u16(2) !== 42) return 0;
  const ifd = u32(4);
  if (ifd > t.length - 2) return 0;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) return 0;
    if (u16(e) !== 0x0112) continue;
    if (u16(e + 2) !== 3 || u32(e + 4) !== 1) return 0;       // SHORT, one value
    const v = u16(e + 8);
    return v >= 2 && v <= 8 ? v : 0;
  }
  return 0;
}

// The only EXIF a cat file keeps: a big-endian block holding just the Orientation tag (36 bytes, built here, never copied).
function rotationSegment(v) {
  return Buffer.from([0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, v, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

// Whether the SOS segment at b[p] (marker, length `len`, payload inside b) has a sound header: 1 to 4 components, the length that
// many components need, and Ss, Se, Ah and Al that agree with the frame header seen before it (JPEG T.81, B.2.3). `frame` is 'seq'
// (baseline or extended sequential), 'prog' (progressive) or null (no frame header read yet, or another kind): then only Ah and Al
// of at most 13 and Ss at most Se are asked.
//   seq   Ss = 0, Se = 63, Ah = Al = 0
//   prog  Ss <= Se <= 63; a DC scan (Ss = 0) has Se = 0; an AC scan (Ss > 0) has one component; Ah and Al at most 13, and an Ah
//         above 0 refines the bit above it (Al = Ah - 1)
function sosHeaderOk(b, p, len, frame = null) {
  if (len < 3) return false;
  const ns = b[p + 4];
  if (ns < 1 || ns > 4 || len !== 6 + 2 * ns) return false;
  const q = p + 5 + 2 * ns;                                 // Ss, Se, Ah/Al: the last three bytes of the segment
  const ss = b[q], se = b[q + 1], ah = b[q + 2] >> 4, al = b[q + 2] & 15;
  if (frame === 'seq') return ss === 0 && se === 63 && ah === 0 && al === 0;
  if (ss > se || ah > 13 || al > 13 || se > 63) return false;
  if (frame === 'prog') {
    if (ss === 0 ? se !== 0 : ns !== 1) return false;
    if (ah !== 0 && al !== ah - 1) return false;
  }
  return true;
}

// The picture from SOI to its first EOI, with the scans walked properly, and nothing at all after it. From a JPEG's
// metadata only the rotation stays (the first EXIF block's Orientation, as a segment we build). A picture that is cut
// short (the bytes run out, or another picture starts) once at least one scan has been read ends after its last data
// and gets an EOI; before the first scan there is no picture, so it is still refused.
function stripJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) bad('a .jpg file is not a JPEG picture');
  const parts = [b.subarray(0, 2)];
  const EOI = Buffer.from([0xff, 0xd9]);
  let p = 2, scans = 0, exifSeen = false, frame = null;   // frame: what the frame header said ('seq' or 'prog'), for the scan headers
  while (p + 2 <= b.length) {
    if (b[p] !== 0xff) bad('a JPEG picture is damaged');
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }                       // fill byte
    if (m === 0xd9) {                                        // EOI: the picture ends here, whatever follows is not kept
      if (!scans) bad('a JPEG picture is damaged');
      parts.push(b.subarray(p, p + 2));
      return Buffer.concat(parts);
    }
    if (m === 0xd8 && scans) break;                          // another picture starts: this one ends here
    if (m === 0x00 || m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) bad('a JPEG picture is damaged');
    if (m === 0x01) { parts.push(b.subarray(p, p + 2)); p += 2; continue; }   // TEM has no length
    if (p + 4 > b.length) break;
    const len = b.readUInt16BE(p + 2);
    if (len < 2) bad('a JPEG picture is cut short');
    if (p + 2 + len > b.length) { if (scans) break; bad('a JPEG picture is cut short'); }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) frame = m === 0xc0 || m === 0xc1 ? 'seq' : m === 0xc2 ? 'prog' : null;   // a frame header (only observed)
    if (m === 0xda && !sosHeaderOk(b, p, len, frame)) {            // a scan header that does not add up is not walked: its "data" would be whatever follows
      if (!scans) bad('a JPEG picture is damaged');
      break;
    }
    if (m === 0xe1 && !exifSeen && len >= 8 && b.toString('latin1', p + 4, p + 10) === 'Exif\0\0') {
      exifSeen = true;                                       // only the first EXIF block counts, however it turns out
      const v = exifOrientation(b, p, len);
      if (v) parts.push(rotationSegment(v));
    } else if (keepJpegSegment(m, b, p, len)) parts.push(b.subarray(p, p + 2 + len));
    p += 2 + len;
    if (m !== 0xda) continue;
    // Start of scan: the entropy-coded data runs to the next real marker. 0xFF00 is a stuffed byte, RSTn is part of the scan.
    scans++;
    const from = p;
    while (p < b.length) {
      if (b[p] !== 0xff) { p++; continue; }
      if (p + 1 >= b.length) break;
      const n = b[p + 1];
      if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { p += 2; continue; }
      if (n === 0xff) { p++; continue; }
      break;
    }
    let end = p;
    while (end > from && b[end - 1] === 0xff) end--;         // fill bytes in front of the marker are not data
    parts.push(b.subarray(from, end));
    p = end;
    if (end === b.length || p + 1 >= b.length) break;
  }
  if (!scans) bad('a JPEG picture is damaged');
  parts.push(EOI);
  return Buffer.concat(parts);
}

function stripWebp(b) {
  if (b.length < 20 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') bad('a .webp file is not a WebP picture');
  const riffEnd = Math.min(b.length, 8 + b.readUInt32LE(4));
  const chunks = [];
  let p = 12;
  while (p + 8 <= riffEnd) {
    const type = b.toString('latin1', p, p + 4);
    const len = b.readUInt32LE(p + 4);
    const end = p + 8 + len + (len & 1);
    if (p + 8 + len > riffEnd) bad('a WebP picture is cut short');
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = Buffer.from(b.subarray(p, Math.min(end, riffEnd)));
      if (type === 'VP8X' && len >= 10) chunk[8] &= ~(0x08 | 0x04);   // no EXIF, no XMP flags
      chunks.push(chunk);
    }
    p = end;
  }
  if (chunks.length === 0) bad('a WebP picture is damaged');
  const body = Buffer.concat([Buffer.from('WEBP'), ...chunks]);
  const len = Buffer.alloc(4); len.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF'), len, body]);
}

// [width, height] read from the picture's own header, or null when it cannot be told (the browser then decides).
function sizeOf(ext, b) {
  try {
    if (ext === '.png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (ext === '.webp') {
      const t = b.toString('latin1', 12, 16);
      if (t === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      if (t === 'VP8L' && b[20] === 0x2f) { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1]; }
      if (t === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
      return null;
    }
    for (let p = 2; p + 9 <= b.length;) {   // JPEG: the start-of-frame marker
      if (b[p] !== 0xff) return null;
      const m = b[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xda) return null;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(p + 7), b.readUInt16BE(p + 5)];
      p += 2 + b.readUInt16BE(p + 2);
    }
  } catch { /* header too short: the strip step already refuses a cut-off picture */ }
  return null;
}

// The picture without its metadata (PNG text/EXIF, JPEG APPn and comments, WebP EXIF/XMP). A file that is not the
// picture its name says, or is huge once drawn, is refused. Throws PackError.
export function stripMetadata(rel, bytes) {
  const ext = path.posix.extname(String(rel)).toLowerCase();
  const out = ext === '.png' ? stripPng(bytes) : ext === '.webp' ? stripWebp(bytes) : stripJpeg(bytes);
  const size = sizeOf(ext === '.jpeg' ? '.jpg' : ext, out);
  if (size && (size[0] > MAX_SIDE || size[1] > MAX_SIDE || size[0] * size[1] > MAX_PIXELS)) bad('a picture has too many pixels');
  return out;
}

/* ---------------- reading (pure) ---------------- */

const photoFiles = cat => (cat.photos ? Object.values(cat.photos.poses).flatMap(p => [p.file, ...(p.frames || [])]) : []);
const toBuffer = bytes => (Buffer.isBuffer(bytes) ? bytes
  : bytes instanceof ArrayBuffer ? Buffer.from(bytes)
  : ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null);
const NOT_A_CAT = "This isn't a DesktopPet cat file.";

// bytes (Buffer, Uint8Array or ArrayBuffer) -> { ok: true, cat, files: Map<rel, Buffer> } | { ok: false, why }.
// Touches nothing: no disk, no network.
export function readPack(bytes) {
  try { return read(bytes); } catch (e) {
    if (e instanceof PackError) return { ok: false, why: e.message };
    throw e;
  }
}

function read(bytes) {
  const buf = toBuffer(bytes);
  if (!buf) bad(NOT_A_CAT);
  if (buf.length > LIMITS.fileBytes) bad(`That file is bigger than ${mb(LIMITS.fileBytes)}.`);   // before any parsing
  let top;
  try { top = JSON.parse(buf.toString('utf8').replace(/^﻿/, '')); } catch { bad(NOT_A_CAT); }
  if (!isObj(top) || top.format !== FORMAT) bad(NOT_A_CAT);
  if (top.version !== VERSION) {
    bad(Number.isInteger(top.version) && top.version > VERSION
      ? 'This cat file was made by a newer DesktopPet. Update DesktopPet and try again.'
      : `This cat file's version (${String(top.version).slice(0, 12)}) is not supported.`);
  }
  if (!isObj(top.files)) bad('The picture list in this file is damaged.');
  const names = Object.keys(top.files);
  if (names.length > LIMITS.files) bad(`This file has more than ${LIMITS.files} pictures.`);

  // Every name and every claimed size, before any picture is decoded.
  const seen = new Set();
  let claimed = 0;
  for (const name of names) {
    const why = badPackPath(name);
    if (why) bad(`This file holds ${why}: "${name.slice(0, 40)}".`);
    if (seen.has(name.toLowerCase())) bad(`"${name.slice(0, 40)}" appears twice in this file.`);
    seen.add(name.toLowerCase());
    const data = top.files[name];
    if (typeof data !== 'string') bad(`The picture "${name}" is damaged.`);
    const size = Math.floor(data.length * 3 / 4);
    if (size > LIMITS.pictureBytes) bad(`The picture "${name}" is too large.`);
    claimed += size;
    if (claimed > LIMITS.totalBytes) bad('The pictures in this file are too much data.');
  }

  if (!isObj(top.cat)) bad('This file has no cat in it.');
  if (JSON.stringify(top.cat).length > LIMITS.catJsonBytes) bad("The cat's description in this file is too big.");
  const r = normalizeCat(top.cat, { id: '', source: 'user' });
  if (!r.ok) bad(`The cat in this file can't be used: ${r.errors[0]}.`);
  if (r.errors.length) bad(`The cat in this file can't be used: ${r.errors[0]}.`);   // a pose with a bad shape or path: refuse it all
  const cat = r.cat;

  // Only the pictures the cat names are kept; each is checked and cleaned before anything touches the disk.
  const files = new Map();
  for (const rel of new Set(photoFiles(cat))) {
    const why = badPackPath(rel);
    if (why) bad(`The cat names a picture that is not allowed: "${String(rel).slice(0, 40)}".`);
    if (!Object.hasOwn(top.files, rel)) bad(`The cat names "${rel}", which is not in the file.`);
    const data = top.files[rel];
    if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) bad(`The picture "${rel}" is damaged.`);
    try { files.set(rel, stripMetadata(rel, Buffer.from(data, 'base64'))); } catch (e) {
      if (e instanceof PackError) bad(`The picture "${rel.slice(0, 40)}" can't be used: ${e.message}.`);
      throw e;
    }
  }
  return { ok: true, cat, files };
}

/* ---------------- building ---------------- */

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));

// The file for a user cat -> Buffer: her normalised cat.json and the pictures it names, stripped of metadata.
// Not her path, her settings, or any other file in her folder. Throws PackError with a sentence to show.
export function buildPack({ userRoot, id, appVersion, fsApi = fs }) {
  if (typeof id !== 'string' || slugify(id) !== id) bad('There is no such cat.');
  if (RESERVED_IDS.includes(id) && !ALLOW_STARTER_EXPORT) bad("The starter cats can't be exported.");
  const dir = path.join(userRoot, id);
  let raw;
  try {
    const st = fsApi.lstatSync(path.join(dir, 'cat.json'));
    if (!st.isFile()) bad("Her cat.json can't be read.");
    if (st.size > LIMITS.catJsonBytes) bad("Her cat.json is too big to share.");
    raw = JSON.parse(fsApi.readFileSync(path.join(dir, 'cat.json'), 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    if (e instanceof PackError) throw e;
    bad(e.code === 'ENOENT' ? 'There is no such cat.' : "Her cat.json can't be read.");
  }
  const r = normalizeCat(raw, { id, source: 'user' });
  if (!r.ok) bad(`Her cat.json can't be used: ${r.errors[0]}.`);
  if (r.errors.length) bad(`Her cat.json has a problem: ${r.errors[0]}.`);   // a pack with it would be refused on the other side
  const cat = r.cat;
  const slash = f => f.replace(/\\/g, '/');
  const files = {};
  let total = 0;
  for (const f of new Set(photoFiles(cat).map(slash))) {
    const why = badPackPath(f);
    if (why) bad(`The picture "${f}" can't go in a cat file: ${why}.`);
    const full = path.join(dir, ...f.split('/'));
    let st;
    try { st = fsApi.lstatSync(full); } catch { st = null; }
    if (!st || !st.isFile()) bad(`The picture "${f}" is missing or is not a plain file.`);
    if (st.size > LIMITS.pictureBytes) bad(`The picture "${f}" is too big to share (over ${mb(LIMITS.pictureBytes)}).`);
    total += st.size;
    if (total > LIMITS.totalBytes) bad('The pictures are too big to share in one file.');
    files[f] = stripMetadata(f, fsApi.readFileSync(full)).toString('base64');
  }
  const photos = cat.photos && {
    poses: Object.fromEntries(Object.entries(cat.photos.poses).map(([n, p]) =>
      [n, { ...p, file: slash(p.file), ...(p.frames ? { frames: p.frames.map(slash) } : {}) }])),
    states: cat.photos.states,
  };
  const { id: _id, ...shared } = JSON.parse(serialize({ ...cat, photos }));   // her folder name stays home
  const out = Buffer.from(JSON.stringify({ format: FORMAT, version: VERSION, app: String(appVersion ?? ''), cat: shared, files }));
  if (out.length > LIMITS.fileBytes) bad(`This cat's file would be bigger than ${mb(LIMITS.fileBytes)}.`);
  return out;
}

/* ---------------- importing ---------------- */

const STAGING = /^import-[0-9a-f]{12}$/;

// Remove staging folders a crash may have left. Call at start-up.
export function cleanImports(userData, fsApi = fs) {
  let names = [];
  try { names = fsApi.readdirSync(userData); } catch { return; }
  for (const n of names) if (STAGING.test(n)) { try { fsApi.rmSync(path.join(userData, n), { recursive: true, force: true }); } catch { /* ignore */ } }
}

// Add a cat from readPack's answer. The cat is staged in <userData>/import-<random>/<id>/ (the same volume as the cats
// folder), must load through the app's own loader with no problems, and is then renamed into place. An existing folder is
// never touched, and the staging folder is always removed. -> { id }; throws PackError (a sentence to show) otherwise.
// `pickId`, `load`, `random` are for tests.
export function importPack(valid, { userRoot, userData = path.dirname(userRoot), existingIds = [], fsApi = fs, load = loadCats,
  random = () => crypto.randomBytes(6).toString('hex'), pickId = uniqueUserId } = {}) {
  const id = pickId(userRoot, valid.cat.name, existingIds);
  if (typeof id !== 'string' || slugify(id) !== id || RESERVED_IDS.includes(id)) bad("That cat's name can't be used for a folder.");
  const stage = path.join(userData, `import-${random()}`);
  const catDir = path.join(stage, id);
  try {
    fsApi.mkdirSync(userData, { recursive: true });
    fsApi.mkdirSync(stage);
    fsApi.mkdirSync(catDir);
    for (const [rel, data] of valid.files) {
      const target = path.join(catDir, ...rel.split('/'));
      const back = path.relative(catDir, target);
      if (back.startsWith('..') || path.isAbsolute(back)) bad('That file holds an unsafe path.');
      fsApi.mkdirSync(path.dirname(target), { recursive: true });
      fsApi.writeFileSync(target, data, { flag: 'wx' });
    }
    fsApi.writeFileSync(path.join(catDir, 'cat.json'), serialize({ ...valid.cat, id }), { flag: 'wx' });
    const staged = load([{ dir: stage, source: 'user', urlBase: 'user://import/' }]);
    if (staged.problems.length || staged.cats.length !== 1) {
      const p = staged.problems[0];
      bad(`The cat in this file can't be loaded${p ? `: ${String(p.errors[0]).slice(0, 100)}` : ''}.`);
    }
    const dest = path.join(userRoot, id);
    fsApi.mkdirSync(userRoot, { recursive: true });
    if (fsApi.existsSync(dest)) bad('A cat folder with that name already exists, so nothing was added.');
    fsApi.renameSync(catDir, dest);
    return { id };
  } catch (e) {
    if (e instanceof PackError) throw e;
    console.error('[catpack] import failed:', e);
    throw new PackError("Couldn't add that cat.");
  } finally {
    try { fsApi.rmSync(stage, { recursive: true, force: true }); } catch { /* cleanImports gets it at the next start */ }
  }
}

/* ---------------- IPC ---------------- */

export const CHANNELS = ['packs:export', 'packs:import'];

// A file name from a cat's name: no path characters, no Windows device names.
function fileNameFor(name, id) {
  const clean = String(name ?? '').replace(/[\x00-\x1f\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 40);
  return `${clean && !WIN_RESERVED.test(clean) ? clean : id}${EXT}`;
}

// Both handlers answer the app window only (fromApp). Export builds the file, then main shows its own save dialog;
// import takes the BYTES of a file (never a path), checks them with readPack and stages them with importPack.
// deps: ipcMain, fromApp(e), dialog, parentWindow() -> window | undefined, userRoot, userData, appVersion,
//   getCatIds() -> string[], reloadCats() -> Promise (main's, which also hides a new cat past the sixth),
//   isShown(id) -> boolean (read AFTER the reload, so `out` is what main decided), fsApi.
export function registerPacks({ ipcMain, fromApp, dialog, parentWindow = () => undefined, userRoot, userData, appVersion, getCatIds, reloadCats, isShown = () => true, fsApi = fs }) {
  ipcMain.handle('packs:export', async (e, id) => {
    if (!fromApp(e)) return { status: 'error', why: 'not allowed' };
    try {
      if (typeof id !== 'string' || !getCatIds().includes(id)) bad('There is no such cat.');
      const bytes = buildPack({ userRoot, id, appVersion, fsApi });
      const name = JSON.parse(bytes.toString('utf8')).cat.name;
      const options = { title: 'Save a cat file', defaultPath: fileNameFor(name, id), filters: [{ name: 'DesktopPet cat', extensions: ['deskycat'] }] };
      const win = parentWindow();
      const r = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
      if (r.canceled || !r.filePath) return { status: 'cancelled' };
      const tmp = `${r.filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;   // a name nobody else has, written with wx
      try {
        fsApi.writeFileSync(tmp, bytes, { flag: 'wx' });
        fsApi.renameSync(tmp, r.filePath);
      } catch (err) {
        if (!err || err.code !== 'EEXIST') { try { fsApi.rmSync(tmp, { force: true }); } catch { /* ignore */ } }   // EEXIST: not our file
        console.error('[catpack] save failed:', err && err.message);
        return { status: 'error', why: "Couldn't save the file there." };
      }
      return { status: 'saved', file: path.basename(r.filePath) };
    } catch (err) {
      if (err instanceof PackError) return { status: 'error', why: err.message };
      console.error('[catpack] export failed:', err);
      return { status: 'error', why: "Couldn't export that cat." };
    }
  });

  ipcMain.handle('packs:import', async (e, bytes) => {
    if (!fromApp(e)) return { status: 'refused', why: 'not allowed' };
    if (!(bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes))) return { status: 'refused', why: NOT_A_CAT };
    if (bytes.byteLength > LIMITS.fileBytes) return { status: 'refused', why: `That file is bigger than ${mb(LIMITS.fileBytes)}.` };
    const valid = readPack(bytes);
    if (!valid.ok) return { status: 'refused', why: valid.why };
    try {
      const { id } = importPack(valid, { userRoot, userData, existingIds: getCatIds(), fsApi });
      await reloadCats();
      return { status: 'added', id, out: !!isShown(id) };
    } catch (err) {
      if (err instanceof PackError) return { status: 'refused', why: err.message };
      console.error('[catpack] import failed:', err);
      return { status: 'refused', why: "Couldn't add that cat." };
    }
  });
  return { channels: CHANNELS };
}
