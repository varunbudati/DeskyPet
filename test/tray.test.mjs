import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { GRAPHICS, GRAPHICS_DEFAULT } from '../src/renderer/logic/graphics.mjs';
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
  assert.equal(sub({}, { ...acts, laser: true }).enabled, false, 'greyed out while the laser is on (the docs say so)');
  assert.equal(sub({}, { ...acts, laser: false }).enabled, true);
});

// ---- 1.7.0 grouped tray ----
const find = (t, label) => t.find(i => i.label === label);
const labels = t => t.filter(i => i.type !== 'separator').map(i => i.label);
const tpl = (settings = {}, acts = {}, cats = [], max = 20) => menuTemplate({ cats: {}, ...settings }, [], 1, () => {}, { ...actions, ...acts }, cats, max);
const mk = n => Array.from({ length: n }, (_, i) => ({ id: 'c' + i, name: 'Cat ' + i }));
const snap = (o = {}) => ({ reasons: { pause: false, hide: false, presenting: false, locked: false, suspended: false, ...o.reasons }, paused: false, hideUntil: null, backLabel: null, presenting: false, override: false, frozen: false, presentingSupported: true, ...o, reasons: { pause: false, hide: false, presenting: false, locked: false, suspended: false, ...o.reasons } });

test('tray: top-level order and labels', () => {
  const t = tpl({ paused: true }, { presentingSupported: true }, [{ id: 'm', name: 'Molly' }]);
  assert.deepEqual(labels(t), ['Open DesktopPet', 'Toss a toy', 'Play', 'Quiet && away', 'Pause (hide cats)', 'Molly', 'Look && feel', 'More', 'Quit']);
  const pause = find(t, 'Pause (hide cats)');
  assert.equal(pause.type, 'checkbox');
  assert.equal(pause.checked, true);
  assert.equal(find(tpl({}), 'Pause (hide cats)').checked, false);
  assert.deepEqual(find(tpl(), 'Play').submenu.map(i => i.label).filter(Boolean), ['Pin a perch…', 'Steer a cat', 'Laser pointer', 'Give them a treat', 'Take a photo of the cats', 'Let it snow', 'Surprise me']);
  assert.deepEqual(find(tpl({}, { presentingSupported: true }), 'Quiet && away').submenu.map(i => i.label), ['Focus for...', undefined, 'Hide for 15 minutes', 'Hide for 1 hour', 'Hide until tomorrow', 'Hide until I bring them back', undefined, 'Hide in presentations']);
  assert.deepEqual(find(tpl(), 'More').submenu.map(i => i.label), ['Screens', 'React to cursor', 'Start with Windows', 'Behaviours']);
  const lf = find(tpl(), 'Look && feel').submenu;
  assert.deepEqual(lf.map(i => i.type === 'separator' ? '--' : i.label), ['Look', 'Pixel art', 'Real photos', '3D', '--', 'Size', 'Small', 'Medium', 'Large', '--', 'Activity', 'Calm', 'Normal', 'Playful', '--', 'Graphics', 'Light', 'Balanced', 'Smooth', '--', 'Shadows', 'Cat bed', 'Place the cat bed...', 'Falling snow']);
  assert.ok(['Look', 'Size', 'Activity', 'Graphics'].every(h => lf.find(i => i.label === h).enabled === false));
});

test('tray: Graphics is three radios in Look && feel, default GRAPHICS_DEFAULT, saves { graphics }', () => {
  const calls = [], menu = s => menuTemplate({ cats: {}, ...s }, [], 1, p => calls.push(p), actions, [], 2);
  const lf = s => find(menu(s), 'Look && feel').submenu, radios = s => lf(s).filter(i => ['Light', 'Balanced', 'Smooth'].includes(i.label));
  assert.deepEqual(radios({ graphics: 'balanced' }).map(i => [i.label, i.type, i.checked]), [['Light', 'radio', false], ['Balanced', 'radio', true], ['Smooth', 'radio', false]]);
  assert.deepEqual(radios({}).map(i => i.checked), GRAPHICS.map(g => g === GRAPHICS_DEFAULT));
  radios({}).forEach(i => i.click());
  assert.deepEqual(calls, [{ graphics: 'light' }, { graphics: 'balanced' }, { graphics: 'smooth' }]);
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
  assert.equal(labels(tpl({}, out, [{ id: 'm', name: 'Molly' }])).length, 9, 'top-level count unchanged');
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

test('tray: top-level count <= 11 for 0..3 cats and <= 10 for 4, 6 and 8 cats (Settle down is gone); 4+ cats fold into "Cats (n of m out)"', () => {
  for (const n of [0, 1, 2, 3]) {
    const t = tpl({}, {}, mk(n));
    assert.ok(labels(t).length <= 11, `${n} cats: ${labels(t).length}`);
    assert.ok(!t.some(i => /^Cats \(/.test(i.label || '')), 'inline up to 3');
  }
  for (const n of [4, 6, 8]) {
    const t = tpl({}, {}, mk(n));
    assert.ok(labels(t).length <= 10, `${n} cats: ${labels(t).length}`);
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

test('tray: Quiet & away holds one submenu (Focus for...); deepest path is Play > Steer a cat > cat', () => {
  const depth = (items, d = 1) => Math.max(0, ...items.map(i => i.submenu ? depth(i.submenu, d + 1) : d));
  const t = tpl({}, { presentingSupported: true, steerables: [{ id: 'a', name: 'A' }], away: snap() }, mk(5));
  assert.deepEqual(find(t, 'Quiet && away').submenu.filter(i => i.submenu).map(i => i.label), ['Focus for...']);
  assert.equal(depth(t), 3, 'Play > Steer a cat > cat and Quiet && away > Focus for... > N minutes are the third levels');
  assert.equal(depth(find(t, 'Play').submenu, 2), 3);
  for (const l of ['Quiet && away', 'Look && feel', 'More']) assert.ok(depth(find(t, l).submenu, 2) <= 3, l);   // 1.11.0: Look && feel > Falling snow > Off | Showers | All winter is a third level too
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

test('tray: Toss/Pin/Focus/Steer/Hide disabled while paused, hidden or presenting', () => {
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
    assert.equal(find(find(t, 'Quiet && away').submenu, 'Focus for...').enabled, false, name);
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
    assert.ok(sub.at(-1).type !== 'separator' && sub.filter(i => i.type === 'separator').length === 1, 'only the separator under Focus for..., none dangling');
  }
});

test('tray: nothing from later releases (no peek, no hotkey)', () => {
  const t = tpl({}, { peek() {}, dnd: true, laserHotkey: 'Ctrl+Alt+L' }, mk(2));
  const all = [];
  (function walk(items) { for (const i of items) { all.push(i.label || ''); if (i.submenu) walk(i.submenu); } })(t);
  assert.ok(!all.some(l => /Peek|Do Not Disturb|Busy|Ctrl\+|Alt\+/i.test(l)), all.join('|'));
  assert.ok(!all.some(l => /Settle down|End quiet time/.test(l)), 'the old quiet entry is gone');
});

test('tray: every old action is still reachable and enabled as before', () => {
  const calls = [];
  const a = { openApp: () => calls.push('open'), tossToy: () => calls.push('toss'), beginPin: () => calls.push('pin'), removePin: () => calls.push('rm'), quit: () => calls.push('quit'), pinned: true, placing: false };
  const ch = [];
  const t = menuTemplate({ cats: {}, cursorPlay: true, startWithWindows: false }, [{ id: 7, bounds: {}, size: {} }].slice(0, 0), 1, p => ch.push(p), a, mk(1), 2);
  find(t, 'Open DesktopPet').click(); find(t, 'Toss a toy').click(); find(t, 'Quit').click();
  const play = find(t, 'Play').submenu;
  find(play, 'Pin a perch…').click(); find(play, 'Remove perch').click();
  assert.deepEqual(calls, ['open', 'toss', 'quit', 'pin', 'rm']);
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

const sub = (t, label) => find(t, label).submenu;
const quietGroup = t => sub(t, 'Quiet && away');

test('tray: Laser pointer is in Play and disabled while away, calm, steering and without a pointer', () => {
  const calls = [];
  const ok = { laserAvailable: true, laserWhy: null, laser: false, toggleLaser: () => calls.push('laser') };
  const laser = (a = {}, s = {}) => sub(tpl(s, { ...ok, ...a }), 'Play').find(i => /^Laser pointer/.test(i.label || ''));
  const base = laser();
  assert.equal(base.type, 'checkbox');
  assert.equal(base.checked, false);
  assert.equal(base.enabled, true);
  base.click();
  assert.deepEqual(calls, ['laser']);
  assert.equal(laser({ laser: true }).checked, true, 'checked while a session runs');
  assert.equal(laser({}, { paused: true }).enabled, false, 'paused');
  assert.equal(laser({ away: snap({ reasons: { hide: true }, backLabel: 'x' }) }).enabled, false, 'hidden');
  assert.equal(laser({ away: snap({ reasons: { presenting: true }, presenting: true }) }).enabled, false, 'presenting');
  assert.equal(laser({ quiet: true, laserWhy: 'calm', laserAvailable: false }).enabled, false, 'calm');
  assert.equal(laser({ steering: 'molly', laserWhy: 'steering', laserAvailable: false }).enabled, false, 'steering');
  const noPointer = laser({ laserWhy: 'pointer', laserAvailable: false });
  assert.equal(noPointer.enabled, false, 'no pointer');
  assert.equal(noPointer.label, 'Laser pointer (needs the pointer)');
  assert.equal(base.label, 'Laser pointer');
  assert.equal(laser({ laser: true, laserAvailable: false }).enabled, true, 'a session that is on can always be switched off');
  assert.equal(laser({ toggleLaser: undefined }).enabled, false, 'no handler: nothing to click');
});

test('tray: Give them a treat is in Play under the laser; disabled while away, calm, a laser session or a treat is on, with nobody out, or no handler', () => {
  const calls = [];
  const ok = { steerables: [{ id: 'm', name: 'Molly' }], giveTreat: () => calls.push('treat'), treat: false, laser: false, toggleLaser() {} };
  const play = (a = {}, s = {}) => sub(tpl(s, { ...ok, ...a }), 'Play');
  const treat = (a = {}, s = {}) => play(a, s).find(i => i.label === 'Give them a treat');
  const items = play().map(i => i.label);
  assert.equal(items.indexOf('Give them a treat'), items.indexOf('Laser pointer') + 1, 'right under the laser');
  assert.equal(treat().enabled, true);
  treat().click();
  assert.deepEqual(calls, ['treat']);
  assert.equal(treat({}, { paused: true }).enabled, false, 'paused');
  assert.equal(treat({ away: snap({ reasons: { hide: true }, backLabel: 'x' }) }).enabled, false, 'hidden');
  assert.equal(treat({ away: snap({ reasons: { presenting: true }, presenting: true }) }).enabled, false, 'presenting');
  assert.equal(treat({ quiet: true }).enabled, false, 'calm');
  assert.equal(treat({ laser: true }).enabled, false, 'a laser session is on');
  assert.equal(treat({ treat: true }).enabled, false, 'one is out already');
  assert.equal(treat({ steerables: [] }).enabled, false, 'nobody is out');
  assert.equal(treat({ giveTreat: undefined }).enabled, false, 'no handler: nothing to click');
  assert.equal(treat({ steering: 'm' }).enabled, true, 'a steered cat just is not invited');
  // the laser is the other half: disabled while a treat is out (a session that is on can always be ended)
  const laser = (a = {}) => play(a).find(i => /^Laser pointer/.test(i.label || ''));
  assert.equal(laser({ laserAvailable: true, laserWhy: null }).enabled, true);
  assert.equal(laser({ laserAvailable: true, laserWhy: null, treat: true }).enabled, false, 'a treat is out');
  assert.equal(laser({ laser: true, treat: true }).enabled, true, 'on is on');
  assert.ok(labels(tpl({}, ok, mk(2))).length <= 12, 'no new top-level entry');
});

test('tray: Cat bed items are in Look && feel', () => {
  const sent = [], calls = [];
  const t = menuTemplate({ cats: {}, bed: { on: false, x: null } }, [], 1, p => sent.push(p), { ...actions, placeBed: () => calls.push('place'), cancelBed: () => calls.push('cancel') }, [], 6);
  const lf = sub(t, 'Look && feel');
  const names = lf.map(i => i.label);
  assert.ok(names.indexOf('Cat bed') === names.indexOf('Shadows') + 1 && names.indexOf('Place the cat bed...') === names.indexOf('Cat bed') + 1, names.join('|'));
  const bed = find(lf, 'Cat bed');
  assert.equal(bed.type, 'checkbox');
  assert.equal(bed.checked, false);
  bed.click({ checked: true });
  assert.deepEqual(sent, [{ bed: { on: true, x: null } }], 'the saved place is kept');
  const place = find(lf, 'Place the cat bed...');
  assert.equal(place.enabled, true);
  place.click();
  const on = menuTemplate({ cats: {}, bed: { on: true, x: 300 } }, [], 1, () => {}, { ...actions, placeBed: () => calls.push('place'), cancelBed: () => calls.push('cancel'), placingBed: true }, [], 6);
  assert.equal(find(sub(on, 'Look && feel'), 'Cat bed').checked, true);
  const cancel = find(sub(on, 'Look && feel'), 'Cancel bed placement');
  assert.ok(cancel && cancel.enabled);
  cancel.click();
  assert.deepEqual(calls, ['place', 'cancel']);
  assert.equal(find(sub(tpl({ paused: true }, { placeBed() {} }), 'Look && feel'), 'Place the cat bed...').enabled, false, 'not while away');
});

test('tray: Focus for... replaces Settle down; top-level count and labels updated', async () => {
  const { focusMenuItems } = await import('../src/main/focusmenu.mjs');
  const focus = { state: 'focus', minutesLeft: 12, presets: [25, 50], custom: 40 };
  const t = tpl({}, { focus }, [{ id: 'm', name: 'Molly' }]);
  assert.ok(!labels(t).some(l => /Settle down/.test(l)));
  assert.deepEqual(labels(t), ['Open DesktopPet', 'Toss a toy', 'Play', 'Quiet && away', 'Pause (hide cats)', 'Molly', 'Look && feel', 'More', 'Quit']);
  const entry = find(quietGroup(t), 'Focus for...');
  assert.deepEqual(entry.submenu.map(i => i.label || i.type), focusMenuItems(focus, {}).map(i => i.label || i.type));
  assert.equal(entry.enabled, true);
  assert.equal(labels(tpl({}, {}, mk(3))).length, 11, 'three cats: Open, Toss, Play, Quiet, Pause, 3 cats, Look, More, Quit');
});

test('tray: End focus session only while focusing, label shows N from focusMinutes', () => {
  const calls = [];
  const acts = { startFocus: m => calls.push(['start', m]), endFocus: () => calls.push(['end']) };
  const entry = (focus, extra = {}, s = {}) => find(quietGroup(tpl(s, { ...acts, focus, ...extra })), 'Focus for...');
  const idle = entry({ state: 'idle', presets: [25, 50], custom: 40, minutesLeft: 0 });
  assert.deepEqual(idle.submenu.map(i => i.label), ['25 minutes', '50 minutes', '40 minutes']);
  idle.submenu[0].click(); idle.submenu[2].click();
  assert.deepEqual(calls, [['start', 25], ['start', 40]], 'clicks reach startFocus with the minutes');
  const odd = entry({ state: 'idle', presets: [25, 50], custom: 1 });
  assert.equal(odd.submenu[2].label, '1 minute');
  assert.deepEqual(entry({ state: 'idle', presets: [25, 50], custom: 50 }).submenu.map(i => i.label), ['25 minutes', '50 minutes'], 'a custom length equal to a preset is not repeated');
  const on = entry({ state: 'focus', presets: [25, 50], custom: 25, minutesLeft: 9 });
  assert.deepEqual(on.submenu.map(i => i.label || i.type), ['25 minutes', '50 minutes', 'separator', 'End focus session']);
  on.submenu.at(-1).click();
  assert.deepEqual(calls.at(-1), ['end']);
  assert.ok(!entry({ state: 'break', presets: [25, 50], custom: 25 }).submenu.some(i => i.label === 'End focus session'), 'not during the break');
  // while away: starting is off, but a running session can still be ended
  const hid = { away: snap({ reasons: { hide: true }, backLabel: 'x' }) };
  const awayIdle = entry({ state: 'idle', presets: [25, 50], custom: 40 }, hid);
  assert.equal(awayIdle.enabled, false);
  const awayOn = entry({ state: 'focus', presets: [25, 50], custom: 40, minutesLeft: 3 }, hid, { paused: true });
  assert.equal(awayOn.enabled, true);
  assert.deepEqual(awayOn.submenu.filter(i => i.type !== 'separator').map(i => i.enabled !== false), [false, false, false, true]);
  assert.ok(entry(undefined).submenu.length >= 2, 'no focus info yet: the presets still show');
});

test('tray: Behaviours submenu has six checkboxes that write friendship, dayPresence, birds, surprises, diary, windowPlay', () => {
  const sent = [];
  const b = menu => find(sub(menu, 'More'), 'Behaviours');
  const t = menuTemplate({ cats: {} }, [], 1, p => sent.push(p), actions, [], 6);
  assert.deepEqual(b(t).submenu.map(i => [i.label, i.type, i.checked]), [['Cat friendships', 'checkbox', true], ['Day and presence', 'checkbox', true], ['Bird visitors', 'checkbox', true], ['Surprises', 'checkbox', true], ['Keep a diary', 'checkbox', true], ['Window play', 'checkbox', true]]);
  b(t).submenu.forEach((i, n) => i.click({ checked: n % 2 === 0 }));
  assert.deepEqual(sent, [{ friendship: true }, { dayPresence: false }, { birds: true }, { surprises: false }, { diary: true }, { windowPlay: false }]);
  const off = menuTemplate({ cats: {}, friendship: false, dayPresence: false, birds: false, surprises: false, diary: false, windowPlay: false }, [], 1, () => {}, actions, [], 6);
  assert.deepEqual(b(off).submenu.map(i => i.checked), [false, false, false, false, false, false]);
});

test('tray: Falling snow is a Look && feel submenu of three radios, Let it snow is in Play', () => {
  const calls = [];
  const menu = (s, a = {}, change = () => {}) => menuTemplate({ cats: {}, ...s }, [], 1, change, { ...actions, ...a }, [], 2);
  const sub = (s, a = {}, change) => find(find(menu(s, a, change), 'Look && feel').submenu, 'Falling snow');
  const fs = sub({ fallingSnow: 'showers' });
  assert.deepEqual(fs.submenu.map(i => [i.label, i.type, i.checked]), [['Off', 'radio', false], ['Showers', 'radio', true], ['All winter', 'radio', false]]);
  assert.deepEqual(sub({}).submenu.map(i => i.checked), [false, false, true]);                 // default All winter
  assert.equal(sub({ snow: 'off' }).enabled, false); assert.equal(sub({ snow: 'auto' }).enabled, true);   // greyed when Snow in winter is Off
  const s2 = sub({ fallingSnow: 'all' }, {}, p => calls.push(p));
  s2.submenu[0].click(); s2.submenu[1].click();
  assert.deepEqual(calls, [{ fallingSnow: 'off' }, { fallingSnow: 'showers' }]);
});
test('main: the tray rebuild key includes the snow season, and a moved window wakes the brain (snow-7, engine-3)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.match(src, /keyOf\(brain\)\}\|snow=\$\{brain\.snowSeason\(\)\}/, 'the season is part of the tray key');
  assert.match(src, /brain\.setWorld\(world\);\s*\n\s*wiring\.kickBrain\(\);/, 'kickBrain follows setWorld in the window poll');
});
test('main: a tray click opens the app window, never pops the menu, and a new window shows before ready-to-show (1.11.1)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /popUpContextMenu\(\)/, 'no click handler pops the menu');
  assert.match(src, /wireTrayClicks\(tray, \{[^}]*openApp[^}]*\}\)/, 'the tray clicks go through wireTrayClicks with openApp');
  const open = (() => {
    const from = src.indexOf('function openApp()'), to = src.indexOf('// What each cat out on the desktop');
    assert.ok(from > -1 && to > from, 'openApp and the comment that follows it are found');
    return src.slice(from, to);
  })();
  assert.match(open, /raiseWindow\(/, 'openApp raises through raiseWindow');
  assert.match(open, /raiseUnlessMovedOn\(/, 'the ready-to-show raise respects a blur');
  assert.ok(open.indexOf('win.show()') > -1 && open.indexOf('win.show()') < open.indexOf("'ready-to-show'"), 'win.show() comes before the ready-to-show handler');
});
test('tray: Let it snow: in season and not Off only; one click calls the action; not while away', () => {
  let n = 0; const acts = { snowSeason: true, steerables: [{ id: 'a', name: 'A' }], letItSnow: () => { n++; } };
  const item = (s, a) => find(find(tpl(s, a), 'Play').submenu, 'Let it snow');
  assert.equal(item({}, acts).enabled, true); item({}, acts).click(); assert.equal(n, 1);
  assert.equal(item({}, { ...acts, snowSeason: false }).enabled, false);
  assert.equal(item({}, {}).enabled, false);
  assert.equal(item({}, { ...acts, steerables: [] }).enabled, false, 'main-5: no cat out, nothing would fall (the brain draws snow only while a cat is out)');
  assert.equal(item({ fallingSnow: 'off' }, acts).enabled, false);
  assert.equal(item({ snow: 'off' }, acts).enabled, false);
  assert.equal(item({ paused: true }, acts).enabled, false);
  assert.deepEqual(labels(tpl({}, acts)), ['Open DesktopPet', 'Toss a toy', 'Play', 'Quiet && away', 'Pause (hide cats)', 'Look && feel', 'More', 'Quit']);   // no new top-level entry
});

test('tray: Surprise me (Play): on when the brain says one can run now, greyed when none can, Surprises is off, paused, away or quiet; one click calls the action', () => {
  let n = 0; const acts = { surpriseReady: true, steerables: [{ id: 'a', name: 'A' }], surpriseNow: () => { n++; } };
  const item = (s, a) => find(find(tpl(s, a), 'Play').submenu, 'Surprise me');
  assert.equal(item({}, acts).enabled, true); item({}, acts).click(); assert.equal(n, 1);
  assert.equal(item({}, { ...acts, surpriseReady: false }).enabled, false, 'none can run now');
  assert.equal(item({}, {}).enabled, false);
  assert.equal(item({}, { ...acts, surpriseNow: undefined }).enabled, false);
  assert.equal(item({ surprises: false }, acts).enabled, false, 'the Surprises switch is off');
  assert.equal(item({ paused: true }, acts).enabled, false);
  assert.equal(item({}, { ...acts, quiet: true }).enabled, false, 'quiet time or a focus session');
  assert.equal(item({}, { ...acts, steerables: [] }).enabled, false, 'no cat out');
});
