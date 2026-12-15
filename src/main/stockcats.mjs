// Ready-made cats that ship with the app but are not out by default: pure
// data in assets/stock-cats/<id>/cat.json (a pixel design and traits, no
// photos) plus index.json (one line about each). "Adopting" one copies its
// design into the user's own cats through the normal cat store, so it is
// validated like any cat and then behaves like any user cat.

import fs from 'node:fs';
import path from 'node:path';
import { normalizeCat, slugify } from '../renderer/logic/catdef.mjs';
import { saveUserCat } from './catstore.mjs';

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

// [{ id, name, blurb, pixel, traits }] in index order. A cat that cannot be
// read or does not validate is left out.
export function loadStock(stockRoot) {
  let index;
  try { index = readJson(path.join(stockRoot, 'index.json')); } catch { return []; }
  if (!Array.isArray(index)) return [];
  const out = [];
  for (const e of index) {
    if (!e || typeof e.id !== 'string' || slugify(e.id) !== e.id) continue;
    try {
      const r = normalizeCat(readJson(path.join(stockRoot, e.id, 'cat.json')), { id: e.id, source: 'stock' });
      if (r.ok) out.push({ id: e.id, name: r.cat.name, blurb: typeof e.blurb === 'string' ? e.blurb : '', pixel: r.cat.pixel, traits: r.cat.traits });
    } catch { /* skip an unreadable stock cat */ }
  }
  return out;
}

// A name a person may give an adopted cat: text with something in it.
// Control and line characters become spaces, bidi controls are dropped (as buildPrompt does for control characters).
export function checkName(name) {
  if (typeof name !== 'string') throw new Error('a name is needed');
  const clean = name.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
  if (!clean) throw new Error('a name is needed');
  if (clean.length > 40) throw new Error('a name can be at most 40 characters');
  return clean;
}

// Windows refuses these as folder names (and the backup code refuses them too).
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

// Copy stock cat `stockId` into the user's cats under `name` (her own name when
// none is given). Returns { id } of the new user cat. Unknown ids and bad names throw.
export function adoptStock(userRoot, stockRoot, stockId, name, existingIds = []) {
  const stock = loadStock(stockRoot).find(c => c.id === stockId);
  if (!stock) throw new Error(`no such ready-made cat: ${stockId}`);
  const nm = checkName(name === undefined ? stock.name : name);
  const base = slugify(nm);   // a device name as the id: count it as taken so the store makes con-2
  return saveUserCat(userRoot, { name: nm, pixel: stock.pixel, traits: stock.traits }, DEVICE.test(base) ? [...existingIds, base] : existingIds);
}

export const NOT_ALLOWED = Object.freeze({ status: 'error', reason: 'not allowed' });
export const CHANNELS = ['cats:stock', 'cats:adopt'];

// The IPC handlers, as a factory so a test can use a fake ipcMain. Each one asks
// fromApp(e) first (the app window only, never an overlay), then validates its
// arguments; adopting goes through saveUserCat (the normal validated cat store).
// deps: ipcMain, fromApp(e), stockRoot, userRoot, getCatIds() -> string[], reloadCats() -> Promise
export function registerStock({ ipcMain, fromApp, stockRoot, userRoot, getCatIds, reloadCats }) {
  ipcMain.handle('cats:stock', e => (fromApp(e) ? loadStock(stockRoot) : NOT_ALLOWED));
  ipcMain.handle('cats:adopt', async (e, stockId, name) => {
    if (!fromApp(e)) return NOT_ALLOWED;
    if (typeof stockId !== 'string' || slugify(stockId) !== stockId) throw new Error(`no such ready-made cat: ${String(stockId).slice(0, 40)}`);
    if (typeof name !== 'string') throw new Error('a name is needed');
    const { id } = adoptStock(userRoot, stockRoot, stockId, name, getCatIds());
    await reloadCats();
    return { id };
  });
  return { channels: CHANNELS };
}
