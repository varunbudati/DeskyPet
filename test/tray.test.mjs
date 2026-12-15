import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { menuTemplate, group } = createRequire(import.meta.url)('../src/main/tray.js');

const actions = { openApp() {} };
const build = (settings, cats, change = () => {}) => menuTemplate({ cats: {}, ...settings }, [], 1, change, actions, cats, 2);
// The cat entries: the menu items labelled with the cats' own names (ampersands doubled).
const items = (t, cats) => (t.find(i => /^Cats \(/.test(i.label || ''))?.submenu || t).filter(i => i.type === 'checkbox' && cats.some(c => i.label === c.name.replace(/&/g, '&&')));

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
  const login = t => t.find(i => i.label === 'More').submenu.find(i => i.type === 'checkbox' && /^Start /.test(i.label));
  assert.equal(login(menuTemplate({ cats: {} }, [], 1, () => {}, actions, [], 2)).label, 'Start with Windows');
  assert.equal(login(menuTemplate({ cats: {} }, [], 1, () => {}, { ...actions, loginLabel: 'Start at login' }, [], 2)).label, 'Start at login');
});

test('tray: the Look menu has Pixel, Photo and 3D radios, the saved one checked', () => {
  const look = s => build(s, []).find(i => i.label === 'Look && feel').submenu.filter(i => i.type === 'radio').slice(0, 3);
  const sub = look({ look: '3d' });
  assert.deepEqual(sub.map(i => i.label), ['Pixel art', 'Real photos', '3D']);
  assert.deepEqual(sub.map(i => i.checked), [false, false, true]);
  assert.deepEqual(look({ look: 'pixel' }).map(i => i.checked), [true, false, false]);
});

test('tray: Steer a cat has a radio per shown cat, Stop steering only while steering, all off while paused', () => {
  const calls = [];
  const acts = { ...actions, steerables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B & C' }], steering: null, steer: id => calls.push(id), stopSteer: () => calls.push('stop') };
  const sub = (s, a = acts) => menuTemplate({ cats: {}, ...s }, [], 1, () => {}, a, [], 2).find(i => i.label === 'Play').submenu.find(i => i.label === 'Steer a cat');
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

// ---- 1.7.0 grouped tray ----
const find = (t, label) => t.find(i => i.label === label);
const labels = t => t.filter(i => i.type !== 'separator').map(i => i.label);
const tpl = (settings = {}, acts = {}, cats = [], max = 20) => menuTemplate({ cats: {}, ...settings }, [], 1, () => {}, { ...actions, ...acts }, cats, max);
const mk = n => Array.from({ length: n }, (_, i) => ({ id: 'c' + i, name: 'Cat ' + i }));
const snap = (o = {}) => ({ reasons: { pause: false, hide: false, presenting: false, locked: false, suspended: false, ...o.reasons }, paused: false, hideUntil: null, backLabel: null, presenting: false, override: false, frozen: false, presentingSupported: true, ...o, reasons: { pause: false, hide: false, presenting: false, locked: false, suspended: false, ...o.reasons } });

test('tray: top-level order and labels', () => {
  const t = tpl({ paused: true }, { presentingSupported: true }, [{ id: 'm', name: 'Molly' }]);
  assert.deepEqual(labels(t), ['Open DesktopPet', 'Toss a toy', 'Play', 'Settle down for 25 minutes', 'Quiet && away', 'Pause (hide cats)', 'Molly', 'Look && feel', 'More', 'Quit']);
  const pause = find(t, 'Pause (hide cats)');
  assert.equal(pause.type, 'checkbox');
  assert.equal(pause.checked, true);
  assert.equal(find(tpl({}), 'Pause (hide cats)').checked, false);
  assert.deepEqual(find(tpl(), 'Play').submenu.map(i => i.label).filter(Boolean), ['Pin a perch…', 'Steer a cat', 'Take a photo of the cats']);
  assert.deepEqual(find(tpl({}, { presentingSupported: true }), 'Quiet && away').submenu.map(i => i.label), ['Hide for 15 minutes', 'Hide for 1 hour', 'Hide until tomorrow', 'Hide until I bring them back', undefined, 'Hide in presentations']);
  assert.deepEqual(find(tpl(), 'More').submenu.map(i => i.label), ['Screens', 'React to cursor', 'Start with Windows']);
  const lf = find(tpl(), 'Look && feel').submenu;
  assert.deepEqual(lf.map(i => i.type === 'separator' ? '--' : i.label), ['Look', 'Pixel art', 'Real photos', '3D', '--', 'Size', 'Small', 'Medium', 'Large', '--', 'Activity', 'Calm', 'Normal', 'Playful', '--', 'Shadows']);
  assert.ok(['Look', 'Size', 'Activity'].every(h => lf.find(i => i.label === h).enabled === false));
});

test('tray: Take a photo of the cats sits in Play, is on only with a cat out and not away, and calls takePhoto', () => {
  let n = 0;
  const photo = (acts, s = {}) => find(tpl(s, { takePhoto: () => { n++; }, ...acts }), 'Play').submenu.find(i => i.label === 'Take a photo of the cats');
  assert.equal(photo({}).enabled, false, 'nobody out');
  const out = { steerables: [{ id: 'm', name: 'Molly' }] };
  assert.equal(photo(out).enabled, true);
  photo(out).click();
  assert.equal(n, 1);
  assert.equal(photo(out, { paused: true }).enabled, false, 'paused');
  assert.equal(photo({ ...out, away: snap({ reasons: { hide: true } }) }).enabled, false, 'hidden');
  assert.equal(labels(tpl({}, out, [{ id: 'm', name: 'Molly' }])).length, 10, 'top-level count unchanged');
});

test('tray: Shadows is a checkbox in Look && feel after Activity; it saves { shadows } and is on by default', () => {
  const sent = [];
  const t = menuTemplate({ cats: {} }, [], 1, p => sent.push(p), actions, [], 6);
  const lf = find(t, 'Look && feel').submenu;
  const sh = lf.find(i => i.label === 'Shadows');
  assert.equal(sh.type, 'checkbox');
  assert.equal(sh.checked, true);
  assert.ok(lf.indexOf(sh) > lf.findIndex(i => i.label === 'Playful'));
  sh.click({ checked: false });
  assert.deepEqual(sent, [{ shadows: false }]);
  assert.equal(find(menuTemplate({ cats: {}, shadows: false }, [], 1, () => {}, actions, [], 6), 'Look && feel').submenu.find(i => i.label === 'Shadows').checked, false);
});

test('tray: ampersand in a cat name and in group labels doubled', () => {
  const t = tpl({}, {}, [{ id: 'a', name: 'Tom & Jerry' }]);
  assert.ok(find(t, 'Tom && Jerry'));
  assert.ok(find(t, 'Quiet && away') && find(t, 'Look && feel'));
  assert.ok(!t.some(i => i.label === 'Quiet & away' || i.label === 'Look & feel'));
  const folded = tpl({ cats: { c0: { shown: false } } }, {}, [{ id: 'c0', name: 'A & B' }, ...mk(3).map((c, i) => ({ id: 'x' + i, name: 'X' + i }))]);
  assert.ok(find(folded, 'Cats (3 of 4 out)').submenu.some(i => i.label === 'A && B'));
});

test('tray: top-level count <= 12 for 0..3 cats and <= 11 for 4, 6 and 8 cats; 4+ cats fold into "Cats (n of m out)"', () => {
  for (const n of [0, 1, 2, 3]) {
    const t = tpl({}, {}, mk(n));
    assert.ok(labels(t).length <= 12, `${n} cats: ${labels(t).length}`);
    assert.ok(!t.some(i => /^Cats \(/.test(i.label || '')), 'inline up to 3');
  }
  for (const n of [4, 6, 8]) {
    const t = tpl({}, {}, mk(n));
    assert.ok(labels(t).length <= 11, `${n} cats: ${labels(t).length}`);
    const g = t.find(i => /^Cats \(/.test(i.label || ''));
    assert.equal(g.label, `Cats (${n} of ${n} out)`);
    assert.equal(g.submenu.length, n);
  }
  assert.equal(tpl({ cats: { c0: { shown: false }, c1: { shown: false } } }, {}, mk(5)).find(i => /^Cats \(/.test(i.label || '')).label, 'Cats (3 of 5 out)');
});

test('tray: a group with one entry renders inline', () => {
  const one = { label: 'Pin a perch…' };
  assert.deepEqual(group('Play', [one]), [one]);
  assert.deepEqual(group('Play', []), []);
  assert.deepEqual(group('Play', [one, { type: 'separator' }]), [one], 'separators do not count');
  const g = group('Play', [one, { label: 'Other' }]);
  assert.equal(g.length, 1);
  assert.equal(g[0].label, 'Play');
});

test('tray: no submenu inside Quiet & away; deepest path is Play > Steer a cat > cat', () => {
  const depth = (items, d = 1) => Math.max(0, ...items.map(i => i.submenu ? depth(i.submenu, d + 1) : d));
  const t = tpl({}, { presentingSupported: true, steerables: [{ id: 'a', name: 'A' }], away: snap() }, mk(5));
  assert.ok(find(t, 'Quiet && away').submenu.every(i => !i.submenu));
  assert.equal(depth(t), 3, 'Play > Steer a cat > cat is the only third level');
  assert.equal(depth(find(t, 'Play').submenu, 2), 3);
  for (const l of ['Quiet && away', 'Look && feel', 'More']) assert.ok(depth(find(t, l).submenu, 2) <= (l === 'More' ? 3 : 2), l);
});

test('tray: hidden shows Bring the cats back (+ hotkey text only when registered) and the back-label line; presenting shows the status line and Show them anyway', () => {
  const calls = [];
  const hid = { away: snap({ reasons: { hide: true }, backLabel: 'back in 14 min' }), hotkeyLabel: 'Ctrl+Alt+H', comeBack: () => calls.push('back'), showAnyway: () => calls.push('anyway') };
  const t = tpl({}, hid);
  assert.deepEqual(labels(t).slice(0, 4), ['Open DesktopPet', 'Bring the cats back (Ctrl+Alt+H)', 'Out of the way: back in 14 min', 'Toss a toy']);
  assert.equal(find(t, 'Out of the way: back in 14 min').enabled, false);
  find(t, 'Bring the cats back (Ctrl+Alt+H)').click();
  assert.deepEqual(calls, ['back']);
  assert.ok(find(tpl({}, { ...hid, hotkeyLabel: null }), 'Bring the cats back'), 'no hotkey text when registration failed');
  assert.ok(!labels(tpl({}, { away: snap() })).some(l => /Bring the cats back|Out of the way/.test(l)));
  const pres = tpl({}, { away: snap({ reasons: { presenting: true }, presenting: true }) });
  const status = find(pres, 'Stepped out: presentation or full-screen game');
  assert.ok(status && status.enabled === false);
  const pres2 = tpl({}, { away: snap({ reasons: { presenting: true }, presenting: true }), showAnyway: () => calls.push('anyway') });
  find(pres2, 'Show them anyway').click();
  assert.equal(calls.at(-1), 'anyway');
  const shown = tpl({}, { away: snap({ reasons: { presenting: true }, presenting: true, override: true }) });
  assert.ok(!find(shown, 'Show them anyway') && !find(shown, 'Stepped out: presentation or full-screen game'), 'after Show them anyway the rows are gone');
});

test('tray: Toss/Pin/Settle/Steer/Hide disabled while paused, hidden or presenting', () => {
  const st = [{ id: 'a', name: 'A' }];
  const states = {
    paused: [{ paused: true }, { away: snap({ paused: true, reasons: { pause: true } }), steerables: st }],
    hidden: [{}, { away: snap({ reasons: { hide: true }, backLabel: 'x' }), steerables: st }],
    presenting: [{}, { away: snap({ reasons: { presenting: true }, presenting: true }), steerables: st }],
  };
  for (const [name, [s, a]] of Object.entries(states)) {
    const t = tpl(s, a);
    const play = find(t, 'Play').submenu;
    assert.equal(find(t, 'Toss a toy').enabled, false, name);
    assert.equal(find(play, 'Pin a perch…').enabled, false, name);
    assert.equal(find(play, 'Steer a cat').enabled, false, name);
    assert.equal(find(t, 'Settle down for 25 minutes').enabled, false, name);
  }
  const hide = find(tpl({ paused: true }, { away: snap({ paused: true, reasons: { pause: true } }) }), 'Quiet && away').submenu;
  assert.ok(hide.filter(i => /^Hide (for|until)/.test(i.label || '')).every(i => i.enabled === false), 'Hide choices off while paused');
  const ok = find(tpl({}, { away: snap(), steerables: st }), 'Play').submenu;
  assert.equal(find(ok, 'Steer a cat').enabled, true);
  // Show them anyway re-allows steering: the model says presenting is overridden
  const over = find(tpl({}, { away: snap({ reasons: { presenting: true }, presenting: true, override: true }), steerables: st }), 'Play').submenu;
  assert.equal(find(over, 'Steer a cat').enabled, true, 'keyed on stopsSteering, not reasons.presenting');
  assert.equal(find(find(tpl({}, { away: snap({ reasons: { presenting: true }, presenting: true, override: true, stopsSteering: true }), steerables: st }), 'Play').submenu, 'Steer a cat').enabled, false, 'an explicit stopsSteering wins');
  // locked/suspended also stop steering
  assert.equal(find(find(tpl({}, { away: snap({ frozen: true, reasons: { locked: true } }), steerables: st }), 'Play').submenu, 'Steer a cat').enabled, false);
});

test('tray: Hide choices call hideFor; Hide in presentations only when presentingSupported', () => {
  const calls = [], changes = [];
  const t = menuTemplate({ cats: {} }, [], 1, p => changes.push(p), { ...actions, presentingSupported: true, hideFor: c => calls.push(c) }, [], 2);
  const q = find(t, 'Quiet && away').submenu;
  for (const l of ['Hide for 15 minutes', 'Hide for 1 hour', 'Hide until tomorrow', 'Hide until I bring them back']) find(q, l).click();
  assert.deepEqual(calls, ['15m', '1h', 'tomorrow', 'forever']);
  const box = find(q, 'Hide in presentations');
  assert.equal(box.type, 'checkbox');
  assert.equal(box.checked, true, 'default on');
  box.click({ checked: false });
  assert.deepEqual(changes, [{ hideInPresentations: false }]);
  assert.equal(find(menuTemplate({ cats: {}, hideInPresentations: false }, [], 1, () => {}, { ...actions, presentingSupported: true }, [], 2), 'Quiet && away').submenu.find(i => i.label === 'Hide in presentations').checked, false);
  for (const a of [{}, { presentingSupported: false }]) {
    const sub = find(tpl({}, a), 'Quiet && away').submenu;
    assert.ok(!sub.some(i => i.label === 'Hide in presentations'));
    assert.ok(!sub.some(i => i.type === 'separator'), 'no dangling separator');
  }
});

test('tray: nothing from later releases appears', () => {
  const t = tpl({}, { toggleLaser() {}, giveTreat() {}, startFocus() {}, toggleBed() {}, dnd: true }, mk(2));
  const all = [];
  (function walk(items) { for (const i of items) { all.push(i.label || ''); if (i.submenu) walk(i.submenu); } })(t);
  assert.ok(!all.some(l => /Laser|Focus|\bBed\b|Treat|Do Not Disturb|Busy/i.test(l)), all.join('|'));
});

test('tray: every old action is still reachable and enabled as before', () => {
  const calls = [];
  const a = { openApp: () => calls.push('open'), tossToy: () => calls.push('toss'), beginPin: () => calls.push('pin'), removePin: () => calls.push('rm'), toggleQuiet: () => calls.push('quiet'), quit: () => calls.push('quit'), pinned: true, placing: false };
  const ch = [];
  const t = menuTemplate({ cats: {}, cursorPlay: true, startWithWindows: false }, [{ id: 7, bounds: {}, size: {} }].slice(0, 0), 1, p => ch.push(p), a, mk(1), 2);
  find(t, 'Open DesktopPet').click(); find(t, 'Toss a toy').click(); find(t, 'Settle down for 25 minutes').click(); find(t, 'Quit').click();
  const play = find(t, 'Play').submenu;
  find(play, 'Pin a perch…').click(); find(play, 'Remove perch').click();
  assert.deepEqual(calls, ['open', 'toss', 'quiet', 'quit', 'pin', 'rm']);
  assert.equal(find(tpl({}, { quiet: true }), 'End quiet time').enabled, true);
  assert.equal(find(tpl({}, { quiet: true }), 'Toss a toy').enabled, false);
  assert.equal(find(find(tpl({}, { placing: true }), 'Play').submenu, 'Cancel perch placement').enabled, true);
  const lf = find(t, 'Look && feel').submenu;
  find(lf, 'Real photos').click(); find(lf, 'Large').click(); find(lf, 'Playful').click();
  const more = find(t, 'More').submenu;
  find(more, 'React to cursor').click({ checked: false }); find(more, 'Start with Windows').click({ checked: true });
  find(t, 'Pause (hide cats)').click({ checked: true });
  assert.deepEqual(ch, [{ look: 'photo' }, { size: 'L' }, { activity: 'playful' }, { cursorPlay: false }, { startWithWindows: true }, { paused: true }]);
  assert.equal(find(more, 'Screens').submenu[0].label, 'All screens (roam freely)');
});
