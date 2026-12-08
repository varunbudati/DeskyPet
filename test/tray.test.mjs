import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { menuTemplate } = createRequire(import.meta.url)('../src/main/tray.js');

const actions = { openApp() {} };
const build = (settings, cats, change = () => {}) => menuTemplate({ cats: {}, ...settings }, [], 1, change, actions, cats, 2);
const items = t => t.filter(i => i.type === 'checkbox' && i.label !== 'React to cursor' && i.label !== 'Pause (hide cats)' && i.label !== 'Start with Windows');

test('tray: Open DesktopPet first, cats built from the list, ampersands doubled', () => {
  const t = build({}, [{ id: 'molly', name: 'Molly' }, { id: 'a-b', name: 'Tom & Jerry' }]);
  assert.equal(t[0].label, 'Open DesktopPet');
  assert.ok(!t.some(i => i.label === 'Settings…'), 'the app window replaced the settings window');
  assert.deepEqual(items(t).map(i => i.label), ['Molly', 'Tom && Jerry']);
  assert.ok(items(t).every(i => i.checked));
});

test('tray: unchecked cats are disabled once maxShown are out; click works without a settings entry', () => {
  const calls = [];
  const cats = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  const t = build({}, cats, p => calls.push(p));
  assert.deepEqual(items(t).map(i => i.enabled), [true, true, true]); // all shown by default: 3 > max, all stay enabled
  const t2 = build({ cats: { c: { shown: false } } }, cats);
  assert.deepEqual(items(t2).map(i => [i.checked, i.enabled]), [[true, true], [true, true], [false, false]]);
  items(t)[0].click({ checked: false });
  assert.deepEqual(calls[0], { cats: { a: { shown: false } } });
});
