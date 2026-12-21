import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Pins the global constraints of the 2.0.0 surprises (no network, no sound, no timers of their own, no randomness
// outside the injected rng, no click) so a later edit cannot break them silently.
const root = fileURLToPath(new URL('../src/', import.meta.url));
const read = f => readFileSync(root + f, 'utf8');
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

const NO_IO = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'Audio', 'AudioContext', 'speechSynthesis', 'setInterval', 'setTimeout', 'requestAnimationFrame'];
const LOGIC = ['logic/surprises.mjs', 'logic/plough.mjs', 'logic/star.mjs', 'logic/santa.mjs', 'logic/catfacts.mjs', 'logic/parts/surprises.mjs', 'logic/parts/santa.mjs', 'logic/parts/catfacts.mjs'];
const EXTRAS = ['extras/plough.mjs', 'extras/star.mjs', 'extras/santa.mjs', 'extras/catfact.mjs'];
const LOOKS = ['looks/plough.mjs', 'looks/star.mjs', 'looks/santa.mjs', 'looks/santa-smooth.mjs'];

test('v2 constraints: the logic and part files use no network, sound, timer, randomness or DOM', () => {
  for (const f of LOGIC) {
    const src = strip(read('renderer/' + f));
    for (const bad of [...NO_IO, 'Math.random', 'document', 'window.']) assert.ok(!src.includes(bad), `${f} contains ${bad}`);
  }
});
test('v2 constraints: the extras and looks use no network, sound or timer', () => {
  for (const f of [...EXTRAS, ...LOOKS]) {
    const src = strip(read('renderer/' + f));
    for (const bad of NO_IO) assert.ok(!src.includes(bad), `${f} contains ${bad}`);
  }
});
test('v2 constraints: every extra is click-through (pointer-events none, as CSS or as a style property) and adds no listener', () => {
  for (const f of EXTRAS) {
    const src = strip(read('renderer/' + f));
    assert.match(src, /pointer-?events['"]?\s*[:=]\s*['"]none['"]/i, `${f} is pointer-events none`);
    assert.ok(!src.includes('addEventListener'), `${f} adds a listener`);
  }
});
// The IPC channels registered with ipcMain.handle / ipcMain.on (directly or through the small handle() wrappers)
// under src/main. This is the 1.11.1 list: 2.0.0 adds none. A new channel fails this test until someone decides
// whether it needs fromApp.
const CHANNELS = [
  'app:getOpen',
  'app:version',
  'away:comeBack',
  'away:get',
  'away:showAnyway',
  'cats:addPhotoPose',
  'cats:adopt',
  'cats:list',
  'cats:openFolder',
  'cats:pickFolder',
  'cats:prompt',
  'cats:reload',
  'cats:removeUser',
  'cats:saveUser',
  'cats:stock',
  'cats:updateUser',
  'diary:get',
  'help:copy',
  'help:diagnostics',
  'help:export',
  'help:import',
  'help:reset',
  'packs:export',
  'packs:import',
  'pet:clickthrough',
  'pet:input',
  'pet:ready',
  'photo:copy',
  'photo:save',
  'photo:state',
  'settings:displays',
  'settings:get',
  'settings:set',
  'treat:give',
  'updates:check',
  'updates:install',
  'updates:openPage',
  'welcome:info',
];
const LITERAL_CHANNEL = /^(['"`])[A-Za-z0-9_:-]+\1$/;
// Calls of the local wrappers (handle(...), guard.handle(...), appIpc.handle(...), appOnly(...).handle(...)) whose first argument is not a literal channel (or the wrapper's own parameter `channel`).
const wrapperCallsNotLiteral = (src, where = '') => {
  const out = [];
  for (const re of [/(?<![.\w])handle\(\s*([^,)]*)/g, /\b(?:guard|appIpc|appOnly\([^)]*\))\.handle\(\s*([^,)]*)/g])
    for (const m of src.matchAll(re)) { const a = m[1].trim(); if (!LITERAL_CHANNEL.test(a) && a !== 'channel') out.push(`${where}: ${m[0]}`); }
  return out;
};
test('v2 constraints: the wrapper scan flags a non-literal channel', () => {
  assert.equal(wrapperCallsNotLiteral("handle(name, fn)").length, 1);
  assert.equal(wrapperCallsNotLiteral("guard.handle(x, fn)").length, 1);
  assert.equal(wrapperCallsNotLiteral("appOnly(win).handle(ch, fn)").length, 1);
  assert.deepEqual(wrapperCallsNotLiteral("handle('a:b', fn); guard.handle(\"c\", fn); function handle(channel, fn) {}; appIpc.handle(channel, fn)"), []);
});
test('v2 constraints: 2.0.0 registers no new IPC channel', () => {
  const found = new Set(), bad = [];
  // ipcMain.<method>( and the local wrappers under src/main: handle(channel, ...) in booth.js and help.js, guard.handle in guard.js.
  const CALL = /(?:\bipcMain\.(?:handle|handleOnce|on|once|addListener)|(?<!protocol\.)\bhandle)\(\s*(['"`])([A-Za-z0-9_:-]+)\1/g;
  const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = dir + e.name;
    if (e.isDirectory()) { walk(p + '/'); continue; }
    if (!/\.(m?js)$/.test(e.name)) continue;
    const src = strip(readFileSync(p, 'utf8'));
    for (const m of src.matchAll(CALL)) found.add(m[2]);
    bad.push(...wrapperCallsNotLiteral(src, p));
    for (const m of src.matchAll(/\bipcMain\.([A-Za-z]+)\(\s*([^,)]*)/g)) if (!/^(['"`])[A-Za-z0-9_:-]+\1$/.test(m[2].trim()) && m[2].trim() !== 'channel') bad.push(`${p}: ipcMain.${m[1]}(${m[2]}`);
  } };
  walk(root + 'main/');
  assert.deepEqual(bad, [], 'every ipcMain call names its channel with a literal (or the wrapper parameter `channel`)');
  assert.deepEqual([...found].sort(), [...CHANNELS].sort());
});
test('v2 constraints: the dependencies are the 1.11.1 ones', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(pkg.dependencies, { koffi: '^3.4.0' });
  assert.deepEqual(pkg.devDependencies, { electron: '^45.6.1', 'electron-builder': '^26.18.0', three: '0.187.0' });
});
