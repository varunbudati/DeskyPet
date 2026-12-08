// Helpers for the cat folders: the AI kit and serialisable cat copies.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// The kit a person's AI assistant works from, copied flat into kitDir. In
// development the files come from the repo; packaged, from resources/kit.
// Sources that do not exist are skipped.
function kitSources(root, packagedKit) {
  if (packagedKit) {
    try { return fs.readdirSync(packagedKit).map(n => ({ from: path.join(packagedKit, n), name: n })); } catch { return []; }
  }
  const list = [];
  try {
    for (const n of fs.readdirSync(path.join(root, 'tools'))) if (n.endsWith('.py')) list.push({ from: path.join(root, 'tools', n), name: n });
  } catch { /* no tools dir */ }
  list.push({ from: path.join(root, 'tools', 'requirements.txt'), name: 'requirements.txt' });
  list.push({ from: path.join(root, 'tools', 'validate_cat.mjs'), name: 'validate_cat.mjs' });
  list.push({ from: path.join(root, 'src', 'renderer', 'logic', 'catdef.mjs'), name: 'catdef.mjs' });
  list.push({ from: path.join(root, 'docs', 'ADD_A_CAT.md'), name: 'ADD_A_CAT.md' });
  return list;
}

function ensureKit(kitDir, root, packagedKit) {
  fs.mkdirSync(kitDir, { recursive: true });
  for (const { from, name } of kitSources(root, packagedKit)) {
    try { if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(kitDir, name)); } catch { /* missing source */ }
  }
  return kitDir;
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
