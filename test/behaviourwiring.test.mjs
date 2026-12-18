// The 1.9.0 Behaviours wiring (src/main/behaviourwiring.mjs) with fakes: no Electron, fake timers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { attachBehaviours } from '../src/main/behaviourwiring.mjs';
const { createLoops } = createRequire(import.meta.url)('../src/main/loops.js');

function fakeTimers() {
  let t = 0, id = 0;
  const items = new Map();
  return {
    setInterval: (fn, ms) => { items.set(++id, { at: t + ms, fn, ms }); return id; },
    clearInterval: h => items.delete(h),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [k, it] of items) if (it.at <= end && (!next || it.at < next[1].at)) next = [k, it];
        if (!next) break;
        t = next[1].at; next[1].at += next[1].ms; next[1].fn();
      }
      t = end;
    },
    count: () => items.size,
  };
}

function fakeBrain() {
  const b = {
    inputs: [], events: [], calls: [], activities: { placing: false, pinned: false, quiet: false, bed: false, laser: false, focus: { state: 'idle', minutesLeft: 0, presets: [25, 50], custom: 40 } },
    focus: { state: 'idle', minutesLeft: 0 }, listener: null, bondListener: null, parts: {},
    input(ev) { this.inputs.push(ev); return true; },
    part(k) { return this.parts[k] || null; },
    onFocus(fn) { this.listener = fn; },
    pollFocus() { this.calls.push('poll'); },
    startFocus(m) { this.calls.push(['start', m]); }, endFocus() { this.calls.push('end'); },
    beginPin() { this.calls.push('pin'); },
    finish() { this.calls.push('finish'); if (this.parts.play) this.parts.play.emit({ 'a+b': 70 }); },
  };
  b.parts.play = { onBonds(fn) { b.bondListener = fn; }, emit(x) { b.bondListener?.(x); }, forgetPending() { b.calls.push('forgetBonds'); } };
  b.parts.laser = { toggle() { b.calls.push('laser'); } };
  b.parts.bed = { beginPlace() { b.calls.push('beginPlace'); return true; }, cancelPlace() { b.calls.push('cancelPlace'); }, takeSave: force => (force ? { on: true, x: 300 } : null) };
  b.parts.diary = { enabled: true, dirty: false, today: () => '2026-12-15', snapshot: () => ({ '2026-12-15': { molly: { sleep: 60 } } }), markSaved() {}, load() {} };
  return b;
}

function rig(over = {}) {
  const T = fakeTimers();
  const loops = createLoops({ setInterval: T.setInterval, clearInterval: T.clearInterval });
  const brain = fakeBrain();
  let settings = { dayPresence: true, diary: true, paused: false, bonds: {}, bed: { on: false, x: null }, ...over.settings };
  const handlers = {}, shown = [], shortcuts = new Map(), tray = { n: 0 };
  const state = { idle: false, presenting: false };
  const ipcMain = { handle: (ch, fn) => { (handlers[ch] ||= []).push(fn); } };
  const changes = [];
  const pmHandlers = {};
  const powerMonitor = { on: (ev, fn) => { (pmHandlers[ev] ||= []).push(fn); }, fire: ev => { for (const fn of pmHandlers[ev] || []) fn(); } };
  const change = over.change || (async patch => { changes.push(patch); settings = { ...settings, ...patch }; });
  class FakeNotification {
    static isSupported() { return true; }
    constructor(o) { this.o = o; }
    show() { shown.push(this.o); }
  }
  const d = {
    brain, loops, getSettings: () => settings, change, nowMs: over.nowMs || (() => 1800000000000), userData: over.userData || 'C:/nowhere-diary-test',
    ipcMain, fromApp: e => e.app === true,
    globalShortcut: { register: (k, fn) => { shortcuts.set(k, fn); return true; }, unregister: k => shortcuts.delete(k) },
    powerMonitor, Notification: FakeNotification, systemIdle: () => 5, pointer: () => ({ x: 1, y: 1 }),
    idle: () => state.idle, presenting: () => state.presenting, rebuildTray: () => { tray.n++; }, log: () => {},
  };
  const b = attachBehaviours(d);
  return { T, loops, brain, b, powerMonitor, handlers, shown, shortcuts, tray, state, changes, setSettings: s => { settings = { ...settings, ...s }; }, settings: () => settings };
}

test('wiring: diary handler registered once and refuses a non-app sender', async () => {
  const r = rig();
  assert.equal(r.handlers['diary:get'].length, 1, 'one handler');
  const [h] = r.handlers['diary:get'];
  assert.equal(await h({ app: false }), null, 'an overlay (or anything else) gets null');
  const ok = await h({ app: true });
  assert.equal(ok.enabled, true);
  assert.equal(ok.today, '2026-12-15');
  r.b.start();
  assert.equal(r.handlers['diary:get'].length, 1, 'start() does not register it again');
});

test('mainwiring: presence sampler runs only when dayPresence is on and stops on pause', () => {
  const r = rig();
  r.b.start();
  r.loops.startAll();
  assert.ok(r.loops.has('presence'), 'on: the 1 Hz entry is in the registry');
  r.T.advance(3000);
  const readings = () => r.brain.inputs.filter(e => e.type === 'presence');
  assert.equal(readings().length, 3, 'one a second');
  assert.equal(readings()[0].idleSeconds, 5, 'the idle time comes from the system call given to main');
  r.setSettings({ paused: true });
  r.T.advance(3000);
  assert.equal(readings().length, 3, 'paused: nothing sent');
  r.setSettings({ paused: false });
  r.state.idle = true;   // hidden, presenting or every cat gone
  r.T.advance(2000);
  assert.equal(readings().length, 3, 'away: nothing sent');
  r.state.idle = false;
  r.T.advance(1000);
  assert.equal(readings().length, 4);
  r.loops.stopAll();   // lock, sleep or the governor
  r.T.advance(5000);
  assert.equal(readings().length, 4, 'the registry stops it with the other loops');
  r.loops.startAll();
  r.setSettings({ dayPresence: false });
  r.b.settingsChanged({ dayPresence: true });
  assert.equal(r.loops.has('presence'), false, 'off: the entry is removed');
  r.T.advance(5000);
  assert.equal(readings().length, 4);
  r.setSettings({ dayPresence: true });
  r.b.settingsChanged({ dayPresence: false });
  assert.equal(r.loops.has('presence'), true, 'on again');
});

test('mainwiring: bond saver flushes on quit, after the parts finish; a failed save keeps the pair', async () => {
  const r = rig();
  r.b.start();
  r.brain.bondListener({ 'a+b': 40 });
  assert.equal(r.changes.length, 0, 'waits for a quiet period');
  await r.b.beforeQuit();
  assert.deepEqual(r.brain.calls.slice(0, 1), ['finish'], 'the parts finish first');
  assert.deepEqual(r.changes.filter(c => c.bonds).map(c => c.bonds), [{ 'a+b': 70 }], 'finish re-emitted the newest bonds, written once');
  assert.deepEqual(r.changes.at(-1), { bed: { on: true, x: 300 } }, 'the bed is saved with force');
  assert.equal(r.b.bondSaver.pending, false);
  // a failed write is put back, not lost
  let fail = true;
  const f = rig({ change: async patch => { if (fail && patch.bonds) throw new Error('disk'); } });
  f.b.start();
  f.brain.bondListener({ 'a+b': 10 });
  await f.b.bondSaver.flush();
  assert.equal(f.b.bondSaver.pending, true, 'queued again');
  fail = false;
  await f.b.bondSaver.flush();
  assert.equal(f.b.bondSaver.pending, false);
});

test('mainwiring: a restore drops friendships still waiting, so they cannot overwrite the restored ones', async () => {
  const r = rig();
  r.b.start();
  r.brain.bondListener({ 'a+b': 40 });
  assert.equal(r.b.bondSaver.pending, true);
  r.b.resetBonds();
  assert.ok(r.brain.calls.includes('forgetBonds'), 'the part forgets its own unsaved values too');
  assert.equal(r.b.bondSaver.pending, false);
  await r.b.bondSaver.flush();
  assert.equal(r.changes.filter(c => c.bonds).length, 0);
});

test('mainwiring: every bond write carries bondsAt, the moment it was written (L45)', async () => {
  const r = rig({ nowMs: () => 1800000123456 });
  r.b.start();
  r.brain.bondListener({ 'a+b': 40 });
  await r.b.bondSaver.flush();
  assert.deepEqual(r.changes.find(c => c.bonds), { bonds: { 'a+b': 40 }, bondsAt: 1800000123456 });
});

test('mainwiring: quit never throws or hangs when a part fails', async () => {
  const r = rig({ change: async () => { throw new Error('x'); } });
  r.brain.finish = () => { throw new Error('part'); };
  r.b.start();
  await r.b.beforeQuit();
});

test('mainwiring: the diary switch deletes on off, and the minute loop is in the registry', () => {
  const r = rig();
  const wipes = [];
  r.b.keeper.changed = () => wipes.push('changed');
  r.b.start();
  assert.ok(r.loops.has('diary'));
  assert.equal(r.loops.has('bedsave'), false, 'the bed is off: no 500 ms save poll');
  r.b.settingsChanged({ diary: true });
  assert.deepEqual(wipes, [], 'no change, no call');
  r.setSettings({ diary: false });
  r.b.settingsChanged({ diary: true });
  assert.deepEqual(wipes, ['changed']);
});

test('mainwiring: focus clicks reach brain.startFocus and endFocus; the tooltip follows the brain', () => {
  const r = rig();
  const a = r.b.trayActions();
  a.startFocus(25); a.endFocus();
  assert.deepEqual(r.brain.calls, [['start', 25], 'end']);
  assert.equal(r.tray.n, 2, 'the tray is rebuilt after each');
  assert.equal(r.b.tooltip(), 'DesktopPet');
  assert.equal(r.b.tooltip([{ name: 'Molly', state: 'sleep' }]), 'DesktopPet: Molly napping', 'the cats are named');
  assert.equal(r.b.tooltip([]), 'DesktopPet');
  r.brain.activities.focus = { state: 'focus', minutesLeft: 12, presets: [25, 50], custom: 40 };
  assert.equal(r.b.tooltip(), 'Focus: 12 min left');
  assert.equal(r.b.tooltip([{ name: 'Molly', state: 'sleep' }]), 'Focus: 12 min left', 'a running session wins');
  r.brain.activities.focus = { state: 'break', minutesLeft: 3 };
  assert.equal(r.b.tooltip(), 'DesktopPet');
  assert.ok(r.b.trayActions().placingBed === false);
});

test('mainwiring: the idle path polls the focus timer', () => {
  const r = rig();
  r.b.step();
  assert.deepEqual(r.brain.calls, ['poll']);
  const src = readFileSync(fileURLToPath(new URL('../src/main/main.js', import.meta.url)), 'utf8');
  const idleBranch = src.slice(src.indexOf('if (wiring.idle()) {   // paused, presenting'), src.indexOf('const frame = brain.tick();'));
  assert.ok(idleBranch.includes('behaviours.step()') && idleBranch.includes('refreshTrayIfChanged()'), 'main polls and refreshes the tray before the idle early return');
});

test('mainwiring: the break message is silent, waits out a presentation once, and only while the break runs', () => {
  const r = rig();
  r.brain.focus = { state: 'break', minutesLeft: 5 };
  r.brain.listener({ type: 'focusEnd', cue: true, breakMinutes: 5 });
  assert.equal(r.shown.length, 1);
  assert.deepEqual(r.shown[0], { title: 'Break time', body: 'You can rest for 5 minutes.', silent: true });
  // during a presentation: not shown, retried once when it ends, with the minutes that are left
  const q = rig();
  q.state.presenting = true;
  q.brain.focus = { state: 'break', minutesLeft: 5 };
  q.brain.listener({ type: 'focusEnd', cue: false, breakMinutes: 5 });
  assert.equal(q.shown.length, 0, 'never over a presentation');
  q.b.step();
  assert.equal(q.shown.length, 0, 'still presenting');
  q.state.presenting = false;
  q.brain.focus = { state: 'break', minutesLeft: 2 };
  q.b.step();
  assert.equal(q.shown.length, 1);
  assert.equal(q.shown[0].body, 'You can rest for 2 minutes.');
  assert.equal(q.shown[0].silent, true);
  q.b.step();
  assert.equal(q.shown.length, 1, 'once');
  // the break ended while presenting: nothing to show
  const e = rig();
  e.state.presenting = true;
  e.brain.listener({ type: 'focusEnd', cue: false, breakMinutes: 5 });
  e.state.presenting = false;
  e.brain.focus = { state: 'idle', minutesLeft: 0 };
  e.b.step();
  assert.equal(e.shown.length, 0, 'the break is over');
  const g = rig();
  g.state.presenting = true;
  g.brain.listener({ type: 'focusEnd', cue: false, breakMinutes: 5 });
  g.brain.listener({ type: 'breakEnd' });
  g.state.presenting = false;
  g.brain.focus = { state: 'break', minutesLeft: 4 };
  g.b.step();
  assert.equal(g.shown.length, 0, 'a break that ended is forgotten');
  // no presentation: shown at once and never retried
  const n = rig();
  n.brain.listener({ type: 'focusEnd', breakMinutes: 5 });
  n.b.step();
  assert.equal(n.shown.length, 1);
});

test('mainwiring: laser toggle, bed placing and Esc', () => {
  const r = rig();
  const a = r.b.trayActions();
  a.toggleLaser();
  assert.deepEqual(r.brain.calls, ['laser']);
  r.brain.calls.length = 0;
  a.placeBed();
  assert.deepEqual(r.brain.inputs.at(-1), { type: 'cancelPin' }, 'a perch placement ends first');
  assert.deepEqual(r.brain.calls, ['beginPlace']);
  r.brain.calls.length = 0;
  a.beginPin();
  assert.deepEqual(r.brain.calls, ['cancelPlace', 'pin'], 'arming a perch cancels a bed placement first');
  // Esc is registered only while the bed is being placed
  assert.equal(r.shortcuts.has('Escape'), false);
  r.brain.activities.bed = true;
  r.b.activityChanged();
  assert.equal(r.shortcuts.has('Escape'), true);
  r.brain.calls.length = 0;
  r.shortcuts.get('Escape')();
  assert.deepEqual(r.brain.calls, ['cancelPlace']);
  r.brain.activities.bed = false;
  r.b.activityChanged();
  assert.equal(r.shortcuts.has('Escape'), false, 'released as soon as placing ends');
});

test('mainwiring: main.js is wired through the new module (source pins)', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/main/main.js', import.meta.url)), 'utf8');
  for (const needle of [
    "behaviourwiring.mjs", 'behaviours.start()', 'behaviours.settingsChanged(prev)', 'behaviours.trayActions()', 'behaviours.tooltip(',
    'behaviours.resetBonds()', 'powerMonitor.getSystemIdleTime()', "app.on('before-quit'",
  ]) assert.ok(src.includes(needle), needle);
  assert.ok(!/getSystemIdleTime/.test(readFileSync(fileURLToPath(new URL('../src/preload.cjs', import.meta.url)), 'utf8')), 'the idle time never reaches a renderer');
  const pre = readFileSync(fileURLToPath(new URL('../src/preload.cjs', import.meta.url)), 'utf8');
  assert.ok(pre.includes("getDiary: () => invoke('diary:get')"));
  const preview = readFileSync(fileURLToPath(new URL('../tools/app-preview.html', import.meta.url)), 'utf8');
  assert.ok(preview.includes('getDiary'), 'the preview stubs the new preload call');
});

test('mainwiring: main.js sets the tray tooltip in one place, only when the text changed, at most every 2 s (C6)', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/main/main.js', import.meta.url)), 'utf8');
  assert.equal((src.match(/setToolTip\(/g) || []).length, 1, 'one setToolTip call');
  assert.ok(/function applyTip[\s\S]*?lastTip/.test(src), 'it compares with the last text');
  assert.ok(/behaviours\.tooltip\([^)]+\)/.test(src), 'the cats are passed in');
  assert.ok(/function refreshTip[\s\S]*?2000/.test(src), 'refreshed at most once per 2 s');
});

test('wiring: the 500 ms bed-save loop exists only while the bed is on or being placed', () => {
  const r = rig();
  r.b.start();
  assert.equal(r.loops.has('bedsave'), false, 'off at start-up');
  r.brain.activities.bed = true;                 // "Place the cat bed..." armed
  r.b.activityChanged();
  assert.equal(r.loops.has('bedsave'), true, 'placing');
  r.brain.activities.bed = false;                // cancelled
  r.b.activityChanged();
  assert.equal(r.loops.has('bedsave'), false);
  r.setSettings({ bed: { on: true, x: 100 } });  // the switch on
  r.b.settingsChanged({ bed: { on: false, x: null } });
  assert.equal(r.loops.has('bedsave'), true);
  r.setSettings({ bed: { on: false, x: 100 } });
  r.b.settingsChanged({ bed: { on: true, x: 100 } });
  assert.equal(r.loops.has('bedsave'), false, 'the switch off removes it');
  const on = rig({ settings: { bed: { on: true, x: 5 } } });
  on.b.start();
  assert.equal(on.loops.has('bedsave'), true, 'a saved bed polls from the start');
  r.b.step();
  assert.equal(r.loops.has('bedsave'), false);
});

test('endPlacing: ends a bed placement and frees Escape at once, with no brain tick in between', () => {
  const r = rig();
  r.brain.parts.bed.cancelPlace = () => { r.brain.calls.push('cancelPlace'); r.brain.activities.bed = false; };
  r.brain.activities.bed = true;
  r.b.activityChanged();
  assert.equal(r.shortcuts.has('Escape'), true);
  r.brain.calls.length = 0;
  r.b.endPlacing();
  assert.deepEqual(r.brain.calls, ['cancelPlace']);
  assert.equal(r.shortcuts.has('Escape'), false, 'Escape is free synchronously');
  r.b.activityChanged();   // the next tray sync finds nothing to undo
  assert.equal(r.shortcuts.has('Escape'), false);
});

test('endPlacing: does nothing when no bed is being placed, and never throws', () => {
  const r = rig();
  const log = [];
  const reg = r.shortcuts.set.bind(r.shortcuts);
  r.shortcuts.set = (...a) => { log.push('set'); return reg(...a); };
  r.shortcuts.delete = () => { log.push('delete'); return true; };
  r.b.endPlacing();
  assert.deepEqual(log, []);
  assert.deepEqual(r.brain.calls, []);
  r.brain.activities.bed = true;
  r.brain.parts.bed.cancelPlace = () => { throw new Error('x'); };
  assert.doesNotThrow(() => r.b.endPlacing());
});

test('mainwiring: a session end flushes bonds, diary and bed once, from the OS shutdown event or endSession()', async () => {
  const r = rig();
  r.b.start();
  r.brain.bondListener({ 'a+b': 40 });
  await r.b.endSession();
  assert.deepEqual(r.changes.filter(c => c.bonds).map(c => c.bonds), [{ 'a+b': 70 }]);
  assert.deepEqual(r.changes.at(-1), { bed: { on: true, x: 300 } });
  const r2 = rig(); r2.b.start();
  r2.powerMonitor.fire('shutdown');          // Linux and macOS
  await new Promise(res => setImmediate(res));
  assert.deepEqual(r2.changes.at(-1), { bed: { on: true, x: 300 } });
});
test('mainwiring: endSession never throws and the Windows session-end is wired in main.js', async () => {
  const r = rig({ change: async () => { throw new Error('disk'); } });
  r.b.start(); await r.b.endSession();
  const src = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.ok(/on\('session-end'/.test(src) && src.includes('behaviours.endSession()') && /powerMonitor,\s*\n?.*attachBehaviours|attachBehaviours\(\{[^}]*powerMonitor/s.test(src));
});
test('mainwiring: a session end followed by before-quit finishes the brain and writes everything exactly once', async () => {
  const r = rig();
  r.b.start();
  r.brain.bondListener({ 'a+b': 40 });
  const first = r.b.endSession();
  assert.equal(r.b.ended, true);
  await first; await r.b.beforeQuit(); await r.b.endSession();
  assert.equal(r.brain.calls.filter(c => c === 'finish').length, 1);
  assert.equal(r.changes.filter(c => c.bonds).length, 1);
  assert.equal(r.changes.filter(c => c.bed).length, 1);
});
test('mainwiring (main-2): after a cancelled OS shutdown, a quit 31 s later flushes again; a quit right after the session end does not', async () => {
  let now = 1800000000000;
  const r = rig({ nowMs: () => now });
  r.b.start();
  r.powerMonitor.fire('shutdown');               // Shut Down chosen, then cancelled in another app
  await new Promise(res => setImmediate(res));
  assert.equal(r.b.ended, true, 'right after the flush the session counts as ended');
  now += 5000; r.brain.bondListener({ 'a+b': 40 });
  await r.b.beforeQuit();                        // a quit seconds later joins the same flush
  assert.equal(r.brain.calls.filter(c => c === 'finish').length, 1, 'a quit soon after is not flushed twice');
  now += 31000;
  assert.equal(r.b.ended, false, 'the session did not end: the flush is spent');
  r.brain.bondListener({ 'c+d': 10 });
  const before = r.changes.filter(c => c.bonds).length;
  await r.b.beforeQuit();
  assert.equal(r.brain.calls.filter(c => c === 'finish').length, 2, 'finish ran again');
  assert.equal(r.changes.filter(c => c.bonds).length, before + 1, 'the late friendship change was written');
});
test('mainwiring (main-2): a flush releases Esc, so a bed placement is not left holding it', async () => {
  const r = rig();
  r.b.start();
  r.brain.activities.bed = true; r.b.activityChanged();
  assert.ok(r.shortcuts.has('Escape'));
  await r.b.endSession();
  assert.ok(!r.shortcuts.has('Escape'));
  r.brain.activities.bed = false; r.brain.activities.bed = true;
  r.b.activityChanged();
  assert.ok(r.shortcuts.has('Escape'), 'Esc registers again (escOn was cleared)');
});
