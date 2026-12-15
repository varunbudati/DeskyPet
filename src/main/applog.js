// A small local log: warnings and errors from the main process go to
// <userData>/logs/desktoppet.log, which rotates at a size cap and keeps one
// older file. Nothing here is ever sent anywhere; it only feeds "Copy
// diagnostics", which shows the user exactly what would be copied.
//
// Bounded on every side: two files of at most MAX_BYTES, lines of at most
// MAX_LINE characters, at most FLOOD_LINES lines per FLOOD_MS (the rest are
// counted, not written), and recent() never reads more than READ_LIMIT per
// file. Writing never throws. This file also holds the ONE copy of the
// redaction rules (diagnostics.mjs imports it).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_BYTES = 256 * 1024;   // per file: two files, so at most 512 KB on disk
const MAX_LINE = 600;
const READ_LIMIT = 256 * 1024;  // recent() reads at most this much of each file
const FLOOD_LINES = 50;
const FLOOD_MS = 10000;

// The account name, or '' when the system cannot say (some containers have no passwd entry).
function userName() {
  try { const n = os.userInfo().username; if (n) return String(n); } catch { /* fall through */ }
  return process.env.USERNAME || process.env.USER || '';
}
function homeDir() { try { return os.homedir() || ''; } catch { return ''; } }

// Every way the home folder can be written: as is, with either slash, and with spaces as %20
// (file:///C:/Users/Jane%20Doe/...).
function homeForms(home) {
  const out = new Set();
  for (const h of [home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')]) {
    out.add(h);
    out.add(h.replace(/ /g, '%20'));
    try { out.add(encodeURI(h)); } catch { /* lone surrogate: skip */ }
  }
  return [...out].filter(Boolean);
}


// A name as it can appear in text: as written, composed (NFC) and decomposed (NFD), and for the
// user name also URL-encoded (spaces as %20, accents as %C3%AB).
function nameForms(name, urlToo) {
  const out = new Set();
  for (const n of [name, name.normalize('NFC'), name.normalize('NFD')]) {
    out.add(n);
    if (urlToo) for (const enc of [encodeURI, encodeURIComponent]) { try { out.add(enc(n)); } catch { /* lone surrogate */ } }
  }
  return [...out];
}

// Replace the home folder, the user name and any given words (cat names) so a line carries no
// personal detail, and drop file names that follow a cat id (photo names are personal). Longest
// first, so a path wins over its parts.
function redact(text, { home, username, words = [] } = {}) {
  let out = String(text).replace(/(\bcats[\\/]+[^\\/\s|"']+)[\\/]+(?:[^|"']*?\.(?:png|jpe?g|webp|gif|glb|json|txt|md|tmp)\b|[^\s|"']+)/gi, '$1/<file>')   // file names may contain spaces: cut to the extension
  const swaps = [];
  if (home) for (const h of homeForms(home)) swaps.push([h, '~']);
  if (username && username.trim().length > 1) for (const f of nameForms(username.trim(), true)) swaps.push([f, '<user>']);
  for (const w of words) if (typeof w === 'string' && w.trim().length > 1) for (const f of nameForms(w.trim(), false)) swaps.push([f, '<cat>']);
  swaps.sort((x, y) => y[0].length - x[0].length);
  for (const [from, to] of swaps) {   // names match whole words only (a user called "ann" must not break "cannot"); paths match anywhere
    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(to === '~' ? esc : `(?<![\\p{L}\\p{N}\\p{M}])${esc}(?![\\p{L}\\p{N}\\p{M}])`, 'giu'), to);
  }
  return out;
}

const flatten = s => s.replace(/\s*\r?\n\s*/g, ' | ').slice(0, MAX_LINE);

function show(p) {
  if (p instanceof Error) return p.stack || p.message;
  if (typeof p === 'string') return p;
  try { return JSON.stringify(p) ?? String(p); } catch { return String(p); }
}

function createLog({ dir, maxBytes = MAX_BYTES, home, username, words = [], now = () => new Date() }) {
  const file = path.join(dir, 'desktoppet.log');
  const older = file + '.1';
  if (home === undefined) home = homeDir();
  if (username === undefined) username = userName();
  let names = [...words];
  let windowStart = -Infinity, inWindow = 0, dropped = 0;
  const size = () => { try { return fs.statSync(file).size; } catch { return 0; } };
  const scrub = t => flatten(redact(t, { home, username, words: names }));

  function append(line) {
    fs.mkdirSync(dir, { recursive: true });
    if (size() + Buffer.byteLength(line) > maxBytes) { fs.rmSync(older, { force: true }); if (fs.existsSync(file)) fs.renameSync(file, older); }
    fs.appendFileSync(file, line);
  }

  function write(level, ...parts) {
    try {
      const at = now();
      const t = at.getTime();
      if (t - windowStart >= FLOOD_MS || t < windowStart) {   // a new window (or the clock went back)
        if (dropped > 0) append(`${at.toISOString()} WARN (${dropped} more lines dropped)\n`);
        windowStart = t; inWindow = 0; dropped = 0;
      }
      if (inWindow >= FLOOD_LINES) { dropped++; return; }
      inWindow++;
      append(`${at.toISOString()} ${level} ${scrub(parts.map(show).join(' '))}\n`);
    } catch { /* logging must never break the app */ }
  }

  function tail(f) {
    let fd;
    try {
      fd = fs.openSync(f, 'r');
      const { size: total } = fs.fstatSync(fd);
      const len = Math.min(total, READ_LIMIT);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, total - len);
      let s = buf.toString('utf8');
      if (total > len) s = s.slice(s.indexOf('\n') + 1);   // the first line may be cut
      return s.split('\n').filter(Boolean);
    } catch { return []; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ } }
  }

  // The last `n` lines, oldest first, across both files, redacted again with the words known now.
  function recent(n = 20) {
    try { return [...tail(older), ...tail(file)].slice(-n).map(scrub); } catch { return []; }
  }

  // Cat names (and ids) to hide, set once the cats are loaded.
  function setWords(list) { names = (Array.isArray(list) ? list : []).filter(w => typeof w === 'string'); }

  return { write, recent, setWords, file };
}

// Make console.warn and console.error also write to the log (they still print).
function tee(log, con = console) {
  for (const level of ['warn', 'error']) {
    const orig = con[level].bind(con);
    con[level] = (...args) => { log.write(level.toUpperCase(), ...args); orig(...args); };
  }
}

module.exports = { createLog, tee, redact, userName, homeDir, MAX_BYTES, MAX_LINE, FLOOD_LINES, FLOOD_MS };
