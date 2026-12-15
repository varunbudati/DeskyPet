// Ready-made (stock) cats: the data, adopting, the IPC handlers, and the "six are out" message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCatDir } from '../tools/validate_cat.mjs';
import { loadStock, adoptStock, checkName, registerStock, CHANNELS, NOT_ALLOWED } from '../src/main/stockcats.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { coatOf } from '../src/renderer/looks/coat.mjs';
import { metrics } from '../src/renderer/logic/metrics.mjs';
import { adoptNote } from '../src/renderer/app/status.mjs';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const STOCK = here('../assets/stock-cats');
const STARTERS = here('../assets/cats');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-stock-'));

test('four stock cats ship with the owner names, every one passes validate-cat', () => {
  const stock = loadStock(STOCK);
  assert.deepEqual(stock.map(c => c.name), ['Marmalade', 'Midnight', 'Snowball', 'Domino']);
  for (const c of stock) {
    assert.deepEqual(validateCatDir(path.join(STOCK, c.id)).errors, [], c.id);
    assert.ok(c.blurb.length > 10, `${c.id} has a blurb`);
  }
});

test('stock cats are not starters', () => {
  const ids = loadCats([{ dir: STARTERS, source: 'starter', urlBase: 'assets/cats/' }]).cats.map(c => c.id).sort();
  assert.deepEqual(ids, ['ciggy', 'molly']);
});

test('stock cats look different from each other and from the starters, in pixel and 3D coats', () => {
  const starters = loadCats([{ dir: STARTERS, source: 'starter', urlBase: 'assets/cats/' }]).cats.map(c => ({ id: c.id, pixel: c.pixel }));
  const all = [...starters, ...loadStock(STOCK)];
  const sig = c => JSON.stringify([c.pixel.coat, c.pixel.pattern, c.pixel.white, c.pixel.eyes]);
  assert.equal(new Set(all.map(sig)).size, all.length);
  assert.equal(new Set(all.map(c => coatOf(c.pixel).key)).size, all.length);
});

test('stock cats have no photos, so the photo look draws their pixel design', () => {
  for (const c of loadStock(STOCK)) {
    assert.equal(fs.existsSync(path.join(STOCK, c.id, 'photos')), false);
    assert.equal(c.photos, undefined);
    assert.deepEqual(metrics('photo', { ...c, photos: null }, 'sit', 'M'), metrics('pixel', { ...c, photos: null }, 'sit', 'M'));
  }
});

test('adopting copies the design into the user cats, validated', () => {
  const user = tmp();
  try {
    const { id } = adoptStock(user, STOCK, 'marmalade', 'Pip');
    assert.equal(id, 'pip');
    const stored = JSON.parse(fs.readFileSync(path.join(user, 'pip', 'cat.json'), 'utf8'));
    assert.deepEqual(stored.pixel, loadStock(STOCK)[0].pixel);
    assert.equal(stored.photos, undefined);
    assert.deepEqual(loadCats([{ dir: user, source: 'user', urlBase: 'x/' }]).problems, []);
    assert.equal(adoptStock(user, STOCK, 'marmalade', 'Pip', ['pip']).id, 'pip-2');
    assert.equal(checkName('  Pip  '), 'Pip');
  } finally { fs.rmSync(user, { recursive: true, force: true }); }
});

/* ---------- the IPC handlers ---------- */

function harness() {
  const user = tmp(), handlers = new Map(), calls = [];
  const app = {}, overlay = {};
  const ids = ['molly', 'ciggy'];
  const reg = registerStock({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, fromApp: e => e.sender === app,
    stockRoot: STOCK, userRoot: user, getCatIds: () => ids, reloadCats: async () => { calls.push('reload'); },
  });
  return { user, handlers, calls, app, overlay, reg, call: (ch, ...a) => handlers.get(ch)({ sender: app }, ...a), callFrom: (s, ch, ...a) => handlers.get(ch)({ sender: s }, ...a) };
}

test('stock handlers: both channels registered, a foreign sender gets not-allowed and nothing is written', async () => {
  const h = harness();
  try {
    assert.deepEqual([...h.handlers.keys()].sort(), [...CHANNELS].sort());
    assert.deepEqual(h.reg.channels, CHANNELS);
    for (const ch of CHANNELS) assert.deepEqual(await h.callFrom(h.overlay, ch, 'marmalade', 'Pip'), NOT_ALLOWED, ch);
    assert.deepEqual(await h.callFrom(undefined, 'cats:adopt', 'marmalade', 'Pip'), NOT_ALLOWED);
    assert.deepEqual(fs.readdirSync(h.user), []);
    assert.deepEqual(h.calls, []);
  } finally { fs.rmSync(h.user, { recursive: true, force: true }); }
});

test('stock handlers: list and adopt from the app window; adopt reloads the cats', async () => {
  const h = harness();
  try {
    assert.equal((await h.call('cats:stock')).length, 4);
    assert.deepEqual(await h.call('cats:adopt', 'midnight', 'Pip'), { id: 'pip' });
    assert.deepEqual(h.calls, ['reload']);
    assert.ok(fs.existsSync(path.join(h.user, 'pip', 'cat.json')));
  } finally { fs.rmSync(h.user, { recursive: true, force: true }); }
});

test('stock handlers: bad ids and names are refused before anything is written', async () => {
  const h = harness();
  try {
    for (const [id, name] of [['../cats/molly', 'Pip'], ['molly', 'Pip'], [42, 'Pip'], [undefined, 'Pip'], ['marmalade', ''], ['marmalade', '  '], ['marmalade', 7], ['marmalade', 'x'.repeat(41)], ['marmalade', undefined]]) {
      await assert.rejects(() => h.call('cats:adopt', id, name), Error, JSON.stringify([id, name]));
    }
    assert.deepEqual(fs.readdirSync(h.user), []);
    assert.deepEqual(h.calls, []);
  } finally { fs.rmSync(h.user, { recursive: true, force: true }); }
});

/* ---------- six cats out ---------- */

test('adoptNote says so when the adopted cat will start hidden, and says nothing otherwise', () => {
  const cats = n => Array.from({ length: n }, (_, i) => ({ id: `c${i}` }));
  assert.equal(adoptNote({ settings: { cats: {} }, cats: cats(5) }), '');
  assert.match(adoptNote({ settings: { cats: {} }, cats: cats(6) }), /six cats are already out.*hide one/i);
  const hidden = { cats: { c0: { shown: false } } };
  assert.equal(adoptNote({ settings: hidden, cats: cats(6) }), '');
});

test('adopted names are cleaned: control, line and bidi characters never reach the store', () => {
  const user = tmp();
  try {
    assert.equal(checkName('x\nINJECT'), 'x INJECT');
    assert.equal(checkName('a\u202Eb'), 'ab');
    assert.equal(checkName('a\u2066b\u200Ec\u200F'), 'abc');
    assert.equal(checkName('a\u2028b\u2029c'), 'a b c');
    for (const bad of ['\u0000', '\n\t', '\u202E', ' \u200E ']) assert.throws(() => checkName(bad), /name/, JSON.stringify(bad));
    adoptStock(user, STOCK, 'marmalade', 'x\nINJECT');
    const stored = JSON.parse(fs.readFileSync(path.join(user, fs.readdirSync(user)[0], 'cat.json'), 'utf8'));
    assert.equal(stored.name, 'x INJECT');
    assert.throws(() => adoptStock(user, STOCK, 'marmalade', '\u0000'), /name/);
  } finally { fs.rmSync(user, { recursive: true, force: true }); }
});

test('a name that makes a Windows device name gets another id', () => {
  const user = tmp();
  try {
    for (const nm of ['Con', 'NUL', 'com1', 'LPT9', 'Prn', 'AUX', '<b>']) {
      const { id } = adoptStock(user, STOCK, 'midnight', nm);
      assert.ok(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id), `${nm} -> ${id}`);
    }
    assert.equal(adoptStock(user, STOCK, 'midnight', 'Con').id, 'con-3');
  } finally { fs.rmSync(user, { recursive: true, force: true }); }
});
