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

test('tray: the Look menu has Pixel, Photo and 3D radios, the saved one checked', () => {
  const look = s => build(s, []).find(i => i.label === 'Look').submenu;
  const sub = look({ look: '3d' });
  assert.deepEqual(sub.map(i => i.label), ['Pixel art', 'Real photos', '3D']);
  assert.deepEqual(sub.map(i => i.checked), [false, false, true]);
  assert.deepEqual(look({ look: 'pixel' }).map(i => i.checked), [true, false, false]);
});

test('tray: Steer a cat has a radio per shown cat, Stop steering only while steering, all off while paused', () => {
  const calls = [];
  const acts = { ...actions, steerables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B & C' }], steering: null, steer: id => calls.push(id), stopSteer: () => calls.push('stop') };
  const sub = (s, a = acts) => menuTemplate({ cats: {}, ...s }, [], 1, () => {}, a, [], 2).find(i => i.label === 'Steer a cat');
  const idle = sub({});
  assert.equal(idle.enabled, true);
  assert.deepEqual(idle.submenu.slice(0, 2).map(i => [i.label, i.type, i.checked]), [['A', 'radio', false], ['B && C', 'radio', false]]);
  const stop = idle.submenu.find(i => i.label === 'Stop steering');
  assert.equal(stop.enabled, false);
  idle.submenu[1].click();
  assert.deepEqual(calls, ['b']);
  const on = sub({}, { ...acts, steering: 'a' });
  assert.deepEqual(on.submenu.slice(0, 2).map(i => i.checked), [true, false]);
  const stop2 = on.submenu.find(i => i.label === 'Stop steering');
  assert.equal(stop2.enabled, true);
  stop2.click();
  assert.equal(calls.at(-1), 'stop');
  assert.equal(sub({ paused: true }).enabled, false);
  assert.equal(sub({}, { ...actions }).enabled, false, 'nothing to steer: disabled');
  assert.equal(sub({}, { ...acts, steerSupported: false }).enabled, false, 'Wayland without a pointer: greyed out');
  assert.equal(sub({}, { ...acts, steerSupported: true }).enabled, true);
});
