// 1.8.0 main-process wiring that needs no Electron: the preload bridge (run against a fake electron),
// the register lines in main.js, and the settings path that must let shadows / snow / per-cat size through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { normalizeSettings } from '../src/renderer/logic/settings.mjs';

const require = createRequire(import.meta.url);
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

function loadPreload() {
  const exposed = {}, calls = [], listeners = {};
  let open = null;
  const ipcRenderer = {
    invoke: (ch, ...a) => { calls.push([ch, ...a]); return Promise.resolve(ch === 'app:getOpen' ? open : null); },
    on: (ch, fn) => { (listeners[ch] ||= []).push(fn); },
    send() {}, removeListener() {},
  };
  const fake = { contextBridge: { exposeInMainWorld: (k, v) => { exposed[k] = v; } }, ipcRenderer };
  new Function('require', read('../src/preload.cjs'))(m => { assert.equal(m, 'electron'); return fake; });
  return { exposed, calls, listeners, setOpen: h => { open = h; } };
}

test('preload: the booth and adopt methods the pages call exist and use the registered channels', async () => {
  const { exposed, calls } = loadPreload();
  const app = exposed.petApp;
  for (const k of ['photoState', 'savePhoto', 'copyPhoto', 'onOpen', 'getStockCats', 'adoptCat']) assert.equal(typeof app[k], 'function', k);
  assert.equal(app.photoSave, undefined, 'the page calls savePhoto');
  await app.photoState(); await app.savePhoto(new Uint8Array([1])); await app.copyPhoto(new Uint8Array([2]));
  await app.getStockCats(); await app.adoptCat('marmalade', 'Mango');
  assert.deepEqual(calls.map(c => c[0]), ['photo:state', 'photo:save', 'photo:copy', 'cats:stock', 'cats:adopt']);
  assert.deepEqual(calls[4].slice(1), ['marmalade', 'Mango']);
});

test('preload: onOpen listens for app:open and replays a hash main kept while the window loaded', async () => {
  const t = loadPreload();
  t.setOpen('#/photo');
  const got = [];
  t.exposed.petApp.onOpen(h => got.push(h));
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(got, ['#/photo']);
  t.listeners['app:open'][0]({}, '#/cats');
  assert.deepEqual(got, ['#/photo', '#/cats']);
  const t2 = loadPreload();
  const g2 = []; t2.exposed.petApp.onOpen(h => g2.push(h));
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(g2, [], 'nothing pending: no replay');
});

test('preload: setSettings passes the patch through untouched (no key whitelist)', async () => {
  const { exposed, calls } = loadPreload();
  const patch = { shadows: false, snow: 'off', cats: { molly: { size: 1.15 } } };
  await exposed.petApp.setSettings(patch);
  assert.deepEqual(calls[0], ['settings:set', patch]);
  assert.match(read('../src/main/main.js'), /appIpc\.handle\('settings:set', async \(_e, patch\) => \{ await change\(patch \|\| \{\}\); return settings; \}\)/);
});

test('settings path: shadows, snow and per-cat size survive normalize (what change() runs)', () => {
  const s = normalizeSettings({ shadows: false, snow: 'off', cats: { molly: { size: 1.15, shown: true } } });
  assert.equal(s.shadows, false);
  assert.equal(s.snow, 'off');
  assert.equal(s.cats.molly.size, 1.15);
  const back = normalizeSettings({ ...s, ...{ shadows: true }, cats: { ...s.cats } });
  assert.equal(back.shadows, true);
  assert.equal(back.snow, 'off');
});

test('main.js registers the stock and booth handlers (stock through a dynamic import), keeps lastFrame honest, and hands the tray takePhoto', () => {
  const src = read('../src/main/main.js');
  assert.match(src, /await import\(pathToFileURL\(path\.join\(ROOT, 'src', 'main', 'stockcats\.mjs'\)\.href\)|await import\(pathToFileURL\(path\.join\(ROOT, 'src', 'main', 'stockcats\.mjs'\)\)\.href\)/);
  assert.match(src, /registerStock\(\{[^}]*fromApp[^}]*stockRoot[^}]*userRoot[^}]*getCatIds[^}]*reloadCats/s);
  assert.match(src, /booth = registerBooth\(\{[^}]*fromApp[^}]*getFrame: \(\) => lastFrame/s);
  // lastFrame: null in the idle early return, set right after brain.tick()
  const step = src.slice(src.indexOf('function brainStep()'));
  const idle = step.slice(0, step.indexOf('const frame = brain.tick();'));
  assert.match(idle, /lastFrame = null;[\s\S]*return /);
  assert.match(step, /const frame = brain\.tick\(\);\s*lastFrame = frame;/);
  assert.match(src, /takePhoto: \(\) => \{ openApp\(\); .*openQueue\.request\('#\/photo'/);
});

test('main.js: the brain hands overlays one last frame (snow: null) when the last cat leaves, before the windows go', () => {
  const src = read('../src/main/main.js');
  const step = src.slice(src.indexOf('function brainStep()'));
  // the frame is sent to overlays that had content before syncIdle(false) can hide them
  assert.ok(step.indexOf("send('frame', frame)") > 0 && step.indexOf("send('frame', frame)") < step.indexOf('wiring.syncIdle(false);   // the last cat'));
  assert.match(step, /o\.hadContent \|\| frame\.placing \|\| snowNews/);
  assert.match(step, /const snowNews = frameCarriesSnow\(frame\);/);   // snow surfaces, the pile depths or a puff (1.11.0)
  assert.ok(!src.includes('snowClearedRev'));
});

test('snow: after snow is switched off the brain keeps resending null every few seconds (a screen that was covered catches up)', () => {
  let t = 1000;
  const b = createBrain({ now: () => t, today: () => new Date(2026, 11, 24), cats: [{ id: 'molly', name: 'Molly', pixel: {}, photos: null }] });
  b.setSettings({ cats: { molly: {} } });
  b.setWorld({ windows: [], displays: [{ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, work: { x: 0, y: 0, width: 800, height: 560 } }] });
  assert.ok(b.tick().snow);
  b.setSettings({ cats: { molly: {} }, snow: 'off' });
  t += 0.1;
  const f1 = b.tick();
  assert.equal(f1.snow, null);
  const seen = [];
  for (let i = 0; i < 160; i++) { t += 0.1; const f = b.tick(); if (f.snow !== undefined) seen.push(f.snow); }
  assert.ok(seen.length >= 2 && seen.every(x => x === null), `resends: ${seen.length}`);
});

test('every ipcMain.handle channel in main.js is app-window only; overlays keep only their ipcMain.on channels', () => {
  const src = read('../src/main/main.js');
  assert.ok(!/\bipcMain\.handle\(/.test(src), 'a channel bypasses appOnly');
  assert.deepEqual([...src.matchAll(/ipcMain\.on\('([a-z:]+)'/g)].map(m => m[1]), ['pet:ready', 'pet:clickthrough', 'pet:input']);
  const appChannels = [...src.matchAll(/appIpc\.handle\('([a-zA-Z:]+)'/g)].map(m => m[1]);
  for (const c of ['settings:get', 'settings:set', 'settings:displays', 'app:version', 'updates:check', 'updates:install', 'updates:openPage', 'cats:list', 'cats:reload', 'cats:saveUser', 'cats:updateUser', 'cats:removeUser', 'cats:openFolder', 'cats:prompt', 'cats:pickFolder']) assert.ok(appChannels.includes(c), c);
});

test('appOnly: the app window is served, an overlay sender gets null and the handler never runs', async () => {
  const { appOnly } = require('../src/main/guard.js');
  const handlers = new Map(), ran = [];
  const app = { id: 'app' }, overlay = { id: 'overlay' };
  appOnly({ handle: (c, f) => handlers.set(c, f) }, e => e.sender === app).handle('settings:set', async (_e, p) => { ran.push(p); return 'ok'; });
  assert.equal(await handlers.get('settings:set')({ sender: app }, { shadows: false }), 'ok');
  assert.equal(await handlers.get('settings:set')({ sender: overlay }, { shadows: true }), null);
  assert.deepEqual(ran, [{ shadows: false }]);
});

test('snow: main.js hands the tray Let it snow and the season (1.11.0); no new IPC channel', () => {
  const src = read('../src/main/main.js');
  assert.match(src, /letItSnow: \(\) => \{ try \{ brain\.letItSnow\(\); \} catch/);
  assert.match(src, /snowSeason: brain\.snowSeason\(\)/);
});
