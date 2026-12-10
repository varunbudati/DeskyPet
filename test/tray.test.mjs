import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { menuTemplate } = createRequire(import.meta.url)('../src/main/tray.js');

const actions = { openApp() {} };
const build = (settings, cats, change = () => {}) => menuTemplate({ cats: {}, ...settings }, [], 1, change, actions, cats, 2);
// The cat entries: the menu items labelled with the cats' own names (ampersands doubled).
const items = (t, cats) => t.filter(i => i.type === 'checkbox' && cats.some(c => i.label === c.name.replace(/&/g, '&&')));

test('tray: Open DesktopPet first, cats built from the list, ampersands doubled', () => {
  const cats = [{ id: 'molly', name: 'Molly' }, { id: 'a-b', name: 'Tom & Jerry' }];
  const t = build({}, cats);
  assert.equal(t[0].label, 'Open DesktopPet');
  assert.ok(!t.some(i => i.label === 'Settings…'), 'the app window replaced the settings window');
  assert.deepEqual(items(t, cats).map(i => i.label), ['Molly', 'Tom && Jerry']);
  assert.ok(items(t, cats).every(i => i.checked));
});

test('tray: unchecked cats are disabled once maxShown are out; click works without a settings entry', () => {
  const calls = [];
  const cats = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  const t = build({}, cats, p => calls.push(p));
  assert.deepEqual(items(t, cats).map(i => i.enabled), [true, true, true]); // all shown by default: 3 > max, all stay enabled
  const t2 = build({ cats: { c: { shown: false } } }, cats);
  assert.deepEqual(items(t2, cats).map(i => [i.checked, i.enabled]), [[true, true], [true, true], [false, false]]);
  items(t, cats)[0].click({ checked: false });
  assert.deepEqual(calls[0], { cats: { a: { shown: false } } });
});

test('tray: the start-at-login item is worded for the system', () => {
  const login = t => t.find(i => i.type === 'checkbox' && /^Start /.test(i.label));
  assert.equal(login(menuTemplate({ cats: {} }, [], 1, () => {}, actions, [], 2)).label, 'Start with Windows');
  assert.equal(login(menuTemplate({ cats: {} }, [], 1, () => {}, { ...actions, loginLabel: 'Start at login' }, [], 2)).label, 'Start at login');
});
