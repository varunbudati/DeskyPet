// Helpers for the cat folders: the AI kit and serialisable cat copies.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The kit a person's AI assistant works from, copied flat into kitDir. In
// development the files come from the repo; packaged, from resources/kit.
// catdef.mjs is part of the app itself, so it always comes from the app's own
// files (inside app.asar when packaged): electron-builder leaves a file out of
// the app on Linux when extraResources also copies it. Sources that do not
// exist are skipped.
const DEV_ONLY = new Set(['build_cat_model.py']);   // a maintainer tool (builds the 3D model); not for a user's kit
function kitSources(root, packagedKit) {
  const catdef = { from: path.join(root, 'src', 'renderer', 'logic', 'catdef.mjs'), name: 'catdef.mjs' };
  if (packagedKit) {
    let shipped = [];
    try { shipped = fs.readdirSync(packagedKit).filter(n => n !== 'catdef.mjs' && !DEV_ONLY.has(n)).map(n => ({ from: path.join(packagedKit, n), name: n })); } catch { /* no kit folder */ }
    return [...shipped, catdef];
  }
  const list = [];
  try {
    for (const n of fs.readdirSync(path.join(root, 'tools'))) if (n.endsWith('.py') && !DEV_ONLY.has(n)) list.push({ from: path.join(root, 'tools', n), name: n });
  } catch { /* no tools dir */ }
  list.push({ from: path.join(root, 'tools', 'requirements.txt'), name: 'requirements.txt' });
  list.push({ from: path.join(root, 'tools', 'validate_cat.mjs'), name: 'validate_cat.mjs' });
  list.push(catdef);
  list.push({ from: path.join(root, 'docs', 'ADD_A_CAT.md'), name: 'ADD_A_CAT.md' });
  return list;
}

// Copy each kit file once per version of the app's copy: a note of every
// source's size and modified time sits in kitDir (KIT_STATE), and a file is
// copied only when its source differs from that note (or the file is gone), so
// a person's edits to a kit file survive until the app's own copy changes.
// Returns { dir, errors }: errors names each file that could not be copied.
const KIT_STATE = '.kit-state.json';
function ensureKit(kitDir, root, packagedKit) {
  const errors = [];
  try { fs.mkdirSync(kitDir, { recursive: true }); } catch (e) { return { dir: kitDir, errors: [`${kitDir}: ${e.message}`] }; }
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(path.join(kitDir, KIT_STATE), 'utf8')) || {}; } catch { /* first run, or unreadable */ }
  const next = {};
  for (const { from, name } of kitSources(root, packagedKit)) {
    let st;
    try { st = fs.statSync(from); } catch { continue; } // a source that does not exist is skipped
    if (!st.isFile()) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    const to = path.join(kitDir, name);
    if (seen[name] === sig && fs.existsSync(to)) { next[name] = sig; continue; }
    // Read and write rather than copyFileSync: the source may be inside app.asar.
    try { fs.writeFileSync(to, fs.readFileSync(from)); next[name] = sig; } catch (e) {
      errors.push(`${name}: ${e.message}`);
      if (seen[name]) next[name] = seen[name];
    }
  }
  try { fs.writeFileSync(path.join(kitDir, KIT_STATE), JSON.stringify(next, null, 1)); } catch (e) { errors.push(`${KIT_STATE}: ${e.message}`); }
  return { dir: kitDir, errors };
}

// The file an app:// URL names, or null for a 404. app://pet/usercats/<path>
// is a picture in the user's cat folders (pictures only: a cat folder is
// written by whoever made the cat, so nothing in it is served as a page or a
// script); any other path is a file of the app under `root`. The query (a
// picture's revision) is not part of the file.
const PICTURE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
function appFile(url, root, userRoot) {
  let rel;
  try { rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, ''); } catch { return null; }
  const user = rel.startsWith('usercats/');
  const base = user ? userRoot : root;
  const file = path.normalize(path.join(base, user ? rel.slice('usercats/'.length) : rel));
  if (!file.startsWith(base + path.sep)) return null;
  if (user && !PICTURE.has(path.extname(file).toLowerCase())) return null;
  return file;
}

// What overlays get: plain data, no folder paths. `rev` goes into her
// pictures' URLs (see photoUrl in logic/metrics.mjs).
const overlayCat = c => ({ id: c.id, name: c.name, pixel: c.pixel, photos: c.photos, baseUrl: c.baseUrl, rev: c.rev });
// What the app window gets: the same plus her traits (for her page) and
// where she lives.
const listCat = c => ({ ...overlayCat(c), traits: c.traits, source: c.source, dir: c.dir });

module.exports = { ensureKit, appFile, overlayCat, listCat };
