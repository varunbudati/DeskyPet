// The main-process wiring (src/main/wiring.js) with fake timers and fake electron objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { normalizeSettings, motionReduced } from '../src/renderer/logic/settings.mjs';
const require = createRequire(import.meta.url);
const { createWiring, HIDE_KEY } = require('../src/main/wiring.js');
const { createSteering, HOTKEY } = require('../src/main/steer.js');

// Fake timers: nothing runs until the test advances the clock.
function fakeTimers(start = 1_000_000) {
  let t = start, id = 0;
  const items = new Map();   // id -> { at, fn, every }
  const add = (fn, ms, every) => { items.set(++id, { at: t + ms, fn, every: every ? ms : 0 }); return id; };
  return {
    setTimeout: (fn, ms) => add(fn, ms, false), clearTimeout: h => items.delete(h),
    setInterval: (fn, ms) => add(fn, ms, true), clearInterval: h => items.delete(h),
    now: () => t, clock: () => t / 1000,
    count: () => items.size,
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [k, it] of items) if (it.at <= end && (!next || it.at < next[1].at)) next = [k, it];
        if (!next) break;
        const [k, it] = next;
        t = it.at;
        if (it.every) it.at += it.every; else items.delete(k);
        it.fn();
      }
      t = end;
    },
  };
}

function fakeMonitor() {
  const on = {};
  return {
    idle: 'locked',
    on: (ev, fn) => { (on[ev] ||= []).push(fn); },
    battery: false,
    isOnBatteryPower() { return this.battery; },
    getSystemIdleState() { return this.idle; },
    fire: ev => (on[ev] || []).forEach(f => f()),
  };
}

function fakeShortcuts({ taken = [], throwing = [] } = {}) {
  const reg = new Map(), order = [];
  return {
    reg, order,
    register(acc, fn) {
      order.push(['register', acc]);
      if (throwing.includes(acc)) throw new Error('invalid accelerator');
      if (taken.includes(acc)) return false;
      reg.set(acc, fn); return true;
    },
    unregister(acc) { order.push(['unregister', acc]); reg.delete(acc); },
  };
}

function fakeBrain() {
  return {
    away: false, steering: null, awayCalls: [], limits: [], motion: [],
    setAway(on, o = {}) { this.awayCalls.push([!!on, !!o.instant]); this.wanted = !!on; if (!on) this.away = false; },
    setGovernor(l) { this.limits.push(l); },
    setReduceMotion(b) { this.motion.push(b); },
    steer(id) { if (this.wanted) return; this.steering = id; },
    steerInput() {},
  };
}

// Builds the wiring the way main.js does, around fakes. `cfg.settings` is the saved settings object.
function rig(cfg = {}) {
  const T = fakeTimers();
  const pm = fakeMonitor();
  const gs = cfg.shortcuts || fakeShortcuts();
  const brain = fakeBrain();
  const logs = [], calls = { refresh: 0, world: 0, tray: 0, status: 0, steps: 0, away: [], quit: [] };
  let settings = cfg.settings || normalizeSettings(undefined);
  let wiring;
  const change = cfg.change || (async patch => {
    const base = settings;   // read at call time, like main's change()
    if (cfg.slow) await new Promise(res => setImmediate(res));
    settings = normalizeSettings({ ...base, ...wiring.withPause(patch) });
    wiring.away.setPaused(!!settings.paused);
    wiring.syncDnd();
    wiring.applyAway(false);
  });
  const tracker = cfg.tracker || { notificationState: () => cfg.state ?? 5 };
  const steering = createSteering({ globalShortcut: gs, tracker: {}, brain, hotkey: { accelerator: HOTKEY, onPress: () => {} }, setInterval: T.setInterval, clearInterval: T.clearInterval });
  wiring = createWiring({
    powerMonitor: pm, globalShortcut: gs, onQuit: fn => { calls.quit.push(fn); gs.order.push(['onQuit']); },
    getBrain: () => brain, getSteering: () => steering, getSettings: () => settings, change, tracker,
    refreshWindows: () => { calls.refresh++; }, refreshWorld: () => { calls.world++; },
    broadcastAway: s => calls.away.push(s), sendStatus: () => { calls.status++; }, rebuildTray: () => { calls.tray++; },
    brainStep: () => { calls.steps++; return 50; },
    motion: { osPrefersReduced: () => cfg.osReduced ?? false, motionReduced },
    log: (...a) => logs.push(a.join(' ')), timers: T, platform: cfg.platform || 'win32',
  });
  const fns = { pump: () => {}, pollCursor: () => {}, checkCompositing: () => {}, keepOnTop: () => {}, debugDump: () => {} };
  wiring.init();
  wiring.addLoops(fns);
  if (cfg.hotkey !== false) wiring.registerHotkey();
  if (cfg.lockBeforeBegin) pm.fire('lock-screen');
  wiring.begin();
  return { T, pm, gs, brain, steering, wiring, logs, calls, change, settings: () => settings };
}

const ACTIVE_LOOPS = r => r.T.count();   // intervals + pending timeouts, watchdog included

test('wiring: lock -> every loop and the status timer stop; unlock -> they start once', () => {
  const r = rig();
  r.wiring.setStatus(true);
  r.T.advance(1000);
  const running = ACTIVE_LOOPS(r);
  assert.ok(running >= 8, `pump, cursor, compositing, ontop, debug, dnd, status, brain, watchdog: ${running}`);
  const stepsBefore = r.calls.steps;
  r.pm.fire('lock-screen');
  assert.equal(ACTIVE_LOOPS(r), 1, 'only the watchdog is left');
  r.T.advance(10_000);
  assert.equal(r.calls.steps, stepsBefore, 'the brain loop does not run while locked');
  assert.equal(r.calls.status, 1);
  r.pm.fire('unlock-screen');
  assert.equal(ACTIVE_LOOPS(r), running, 'the same timers again, none doubled');
  r.pm.fire('unlock-screen');
  assert.equal(ACTIVE_LOOPS(r), running);
  assert.ok(r.calls.world >= 1, 'windows read again on wake');
});

test('wiring: resume without unlock stays stopped; watchdog wakes a stuck lock', () => {
  const r = rig();
  r.pm.fire('lock-screen');
  r.pm.fire('suspend');
  r.pm.fire('resume');
  assert.equal(r.wiring.away.frozen, true, 'still locked');
  assert.equal(ACTIVE_LOOPS(r), 1);
  r.pm.idle = 'locked';
  r.T.advance(60_000);
  assert.equal(ACTIVE_LOOPS(r), 1, 'a real lock stays frozen');
  r.pm.idle = 'active';
  r.T.advance(30_000);
  assert.equal(r.wiring.away.frozen, false);
  assert.ok(ACTIVE_LOOPS(r) > 1, 'loops running again');
});

test('wiring: brain clock leaves frozen time out; battery limits and pause are applied', () => {
  const r = rig();
  const t0 = r.wiring.brainNow();
  r.pm.fire('lock-screen');
  r.T.advance(600_000);
  r.pm.fire('unlock-screen');
  assert.ok(Math.abs(r.wiring.brainNow() - t0) < 1, 'ten minutes locked did not move the brain clock');
  assert.equal(r.brain.limits.length >= 1, true, 'limits handed to the brain at start');
});

test('wiring: pause + hide + unpause order (hide cleared, cats return)', async () => {
  const r = rig();
  r.wiring.hideFor('forever');
  assert.deepEqual(r.brain.awayCalls.at(-1), [true, false]);
  await r.change({ paused: true });   // the tray's Pause checkbox
  assert.equal(r.wiring.away.snapshot().paused, true);
  assert.equal(r.wiring.away.snapshot().reasons.hide, true, 'pausing leaves the hide alone');
  await r.change({ paused: false });
  assert.equal(r.wiring.away.snapshot().reasons.hide, false, 'unpausing clears the hide');
  assert.equal(r.settings().paused, false);
  assert.deepEqual(r.brain.awayCalls.at(-1), [false, false], 'the cats are told to return');
});

test('wiring: presenting ends while hidden -> windows stay hidden', () => {
  const r = rig();
  r.wiring.hideFor('forever');
  r.brain.away = true;   // the brain says every cat has gone
  assert.equal(r.wiring.idle(), true);
  r.wiring.away.setPresenting(true);
  assert.deepEqual(r.brain.awayCalls.at(-1), [true, false], 'a hide in effect keeps it a walk, not instant');
  r.wiring.away.setPresenting(false);
  assert.equal(r.wiring.idle(), true, 'still hidden');
  assert.equal(r.wiring.away.snapshot().reasons.hide, true);
  // and a plain hide only hides the windows once the brain says every cat is gone
  r.brain.away = false;
  assert.equal(r.wiring.idle(), false);
});

test('wiring: presenting alone is instant and the windows go at once', () => {
  const r = rig();
  r.wiring.away.setPresenting(true);
  assert.deepEqual(r.brain.awayCalls.at(-1), [true, true]);
  assert.equal(r.wiring.idle(), true);
  r.wiring.away.showAnyway();
  assert.equal(r.wiring.idle(), false, 'Show them anyway');
});

test('wiring: hotkey registration failure/throw does not stop start-up, tray shows no hotkey text', () => {
  const taken = rig({ shortcuts: fakeShortcuts({ taken: [HIDE_KEY] }) });
  assert.equal(taken.wiring.hotkeyLabel, null);
  assert.equal(taken.logs.filter(l => l.includes(HIDE_KEY)).length, 1, 'logged once');
  assert.equal(taken.wiring.started, true);
  const bad = rig({ shortcuts: fakeShortcuts({ throwing: [HIDE_KEY] }) });
  assert.equal(bad.wiring.hotkeyLabel, null);
  assert.equal(bad.wiring.started, true, 'start-up went on');
  const ok = rig();
  assert.equal(ok.wiring.hotkeyLabel, 'Ctrl+Alt+H');
  const order = ok.gs.order.filter(([k, a]) => k === 'onQuit' || a === HIDE_KEY).map(x => x[0]);
  assert.deepEqual(order, ['onQuit', 'register'], 'the will-quit handler is registered before the hotkey');
  ok.calls.quit[0]();
  assert.equal(ok.gs.reg.has(HIDE_KEY), false, 'released on quit');
});

test('wiring: the hotkey toggles hide and brings the cats back', async () => {
  const r = rig();
  const press = r.gs.reg.get(HIDE_KEY);
  press();
  assert.equal(r.wiring.away.snapshot().reasons.hide, true);
  assert.equal(r.wiring.away.snapshot().hideUntil, null, 'until brought back');
  press();
  assert.equal(r.wiring.away.snapshot().reasons.hide, false);
  // pressed while presenting: the hide survives the end of the presentation
  r.wiring.away.setPresenting(true);
  press();
  r.wiring.away.setPresenting(false);
  assert.equal(r.wiring.away.snapshot().reasons.hide, true);
});

test('wiring: a rejected change() from the hotkey is caught', async () => {
  let unhandled = 0;
  const onU = () => { unhandled++; };
  process.on('unhandledRejection', onU);
  try {
    const r = rig({ settings: normalizeSettings({ paused: true }), change: async () => { throw new Error('disk full'); } });
    const press = r.gs.reg.get(HIDE_KEY);
    press();   // paused: bring them back, which has to save paused=false
    await new Promise(res => setImmediate(res));
    await new Promise(res => setImmediate(res));
    assert.equal(unhandled, 0);
    assert.ok(r.logs.some(l => l.includes('disk full')), r.logs.join('|'));
    await assert.doesNotReject(() => r.wiring.toggleHide());
    await assert.doesNotReject(() => r.wiring.hideFor('15m'));
    await assert.doesNotReject(() => r.wiring.comeBack());
  } finally { process.off('unhandledRejection', onU); }
});

test('wiring: steering active + hide/presenting/lock -> steering.setPaused(true) called, K hotkey released; back -> re-registered', () => {
  for (const [name, on, off] of [
    ['hide', r => r.wiring.hideFor('forever'), r => r.wiring.comeBack()],
    ['presenting', r => r.wiring.away.setPresenting(true), r => r.wiring.away.setPresenting(false)],
    ['lock', r => r.pm.fire('lock-screen'), r => r.pm.fire('unlock-screen')],
  ]) {
    const r = rig();
    assert.ok(r.gs.reg.has(HOTKEY), `${name}: the K hotkey is registered at start`);
    r.steering.start('molly');
    assert.equal(r.brain.steering, 'molly');
    assert.ok(r.gs.reg.has('Left'), `${name}: steering keys held`);
    on(r);
    assert.equal(r.gs.reg.has(HOTKEY), false, `${name}: K hotkey released`);
    assert.equal(r.gs.reg.has('Left'), false, `${name}: steering keys released`);
    assert.equal(r.steering.active, false);
    off(r);
    assert.ok(r.gs.reg.has(HOTKEY), `${name}: K hotkey registered again`);
  }
});

test('wiring: "Show them anyway" re-allows steering (it keys on stopsSteering)', () => {
  const r = rig();
  r.wiring.away.setPresenting(true);
  assert.equal(r.gs.reg.has(HOTKEY), false);
  r.wiring.away.showAnyway();
  assert.ok(r.gs.reg.has(HOTKEY));
  assert.equal(r.wiring.awayState().stopsSteering, false);
  assert.equal(r.wiring.awayState().brainAway, false);
});

test('wiring: restart restores pause only (hide/presenting/locked not restored)', () => {
  const saved = normalizeSettings({ paused: true, hiddenUntil: Date.now() + 3_600_000 });
  assert.equal('hiddenUntil' in saved, false);
  const r = rig({ settings: saved });
  const s = r.wiring.away.snapshot();
  assert.deepEqual(s.reasons, { pause: true, hide: false, presenting: false, locked: false, suspended: false });
  const fresh = rig({ settings: normalizeSettings({ paused: false }) });
  assert.equal(fresh.wiring.away.snapshot().paused, false);
});

test('wiring: presentingSupported only when the tracker has notificationState; tray state carries stopsSteering/brainAway', () => {
  assert.equal(rig().wiring.presentingSupported, true);
  const none = rig({ tracker: {} });
  assert.equal(none.wiring.presentingSupported, false);
  assert.equal(none.wiring.away.snapshot().presentingSupported, false);
  assert.equal(none.wiring.loops.has('dnd'), false, 'no poll without the state');
  const st = rig().wiring.awayState();
  assert.equal(typeof st.stopsSteering, 'boolean');
  assert.equal(typeof st.brainAway, 'boolean');
});

test('wiring: the presentation poll leaves after 2 polls in a row', () => {
  let state = 5;
  const r = rig({ tracker: { notificationState: () => state } });
  assert.equal(r.wiring.loops.has('dnd'), true);
  state = 4;
  r.T.advance(2000);
  assert.equal(r.wiring.away.snapshot().presenting, false, 'one poll is not enough');
  r.T.advance(2000);
  assert.equal(r.wiring.away.snapshot().presenting, true);
  assert.deepEqual(r.brain.awayCalls.at(-1), [true, true]);
  state = 5;
  r.T.advance(4000);
  assert.equal(r.wiring.away.snapshot().presenting, false);
});

test('wiring: a presentation running at start is applied at once; switching the setting off removes the poll and returns the cats', async () => {
  const r = rig({ tracker: { notificationState: () => 4 } });
  assert.equal(r.wiring.away.snapshot().presenting, true, 'resample at start, no 2-poll hold');
  assert.deepEqual(r.brain.awayCalls.at(-1), [true, true]);
  await r.change({ hideInPresentations: false });
  assert.equal(r.wiring.loops.has('dnd'), false);
  assert.equal(r.wiring.away.snapshot().presenting, false);
  assert.deepEqual(r.brain.awayCalls.at(-1), [false, false]);
  await r.change({ hideInPresentations: true });
  assert.equal(r.wiring.loops.has('dnd'), true);
  assert.equal(r.wiring.away.snapshot().presenting, true);
});

test('wiring: status tick checks the hide expiry and tells the app window', () => {
  const r = rig();
  r.wiring.setStatus(true);
  r.wiring.hideFor('15m');
  const sent = r.calls.away.length;
  r.T.advance(1000);
  assert.ok(r.calls.away.length > sent, 'an away event every tick');
  assert.equal(r.calls.status > 0, true);
  r.wiring.setStatus(false);
  assert.equal(r.wiring.loops.has('status'), false);
});

test('wiring: a hide ends by itself at its time and the cats are told to return', () => {
  const r = rig();
  r.wiring.hideFor('15m');
  assert.deepEqual(r.brain.awayCalls.at(-1), [true, false]);
  r.T.advance(15 * 60_000 + 10);
  assert.equal(r.wiring.away.snapshot().reasons.hide, false);
  assert.deepEqual(r.brain.awayCalls.at(-1), [false, false]);
});

test('wiring: reduce motion follows the setting and the system', () => {
  const r = rig({ osReduced: true });
  assert.equal(r.brain.motion.at(-1), true, 'auto + the system asks for less motion');
  const off = rig({ osReduced: true, settings: normalizeSettings({ reduceMotion: 'off' }) });
  assert.equal(off.brain.motion.at(-1), false);
});

test('wiring: a change() started while "Bring the cats back" is saving does not re-pause', async () => {
  const r = rig({ settings: normalizeSettings({ paused: true }), slow: true });
  const back = r.wiring.comeBack();
  const other = r.change({ size: 'L' });   // starts before the unpause is saved
  await Promise.all([back, other]);
  assert.equal(r.settings().paused, false);
  assert.equal(r.wiring.away.snapshot().paused, false);
});

test('wiring: unrelated settings changes do not repeat setAway or re-register the K hotkey', async () => {
  const r = rig();
  r.wiring.hideFor('forever');
  const calls = r.brain.awayCalls.length;
  await r.change({ size: 'L' });
  await r.change({ look: 'photo' });
  assert.equal(r.brain.awayCalls.length, calls);
  // another app holds Ctrl+Alt+K: no retry on every change while it stays unavailable
  const t = rig({ shortcuts: fakeShortcuts({ taken: [HOTKEY] }) });
  const tries = () => t.gs.order.filter(([k, a]) => k === 'register' && a === HOTKEY).length;
  const n = tries();
  await t.change({ size: 'L' }); await t.change({ size: 'S' });
  assert.equal(tries(), n);
  t.wiring.hideFor('forever'); t.wiring.comeBack();
  assert.equal(tries(), n + 1, 'tried again when steering is allowed again');
});

test('wiring: shutdown stops the loops and the watchdog', () => {
  const r = rig();
  assert.ok(r.T.count() > 1);
  r.wiring.shutdown();
  assert.equal(r.T.count(), 0);
});

test('wiring: setting off, a presentation app in front at unlock -> the cats stay out (nothing to clear presenting)', async () => {
  let state = 5;
  const r = rig({ tracker: { notificationState: () => state } });
  await r.change({ hideInPresentations: false });
  state = 3;                                   // a full-screen D3D game or a presentation in front
  r.T.advance(10_000);
  r.pm.fire('lock-screen');
  r.pm.fire('unlock-screen');
  assert.equal(r.wiring.away.snapshot().presenting, false, 'the setting is off: never presenting');
  assert.equal(r.wiring.away.brainAway, false);
  assert.equal(r.wiring.loops.has('dnd'), false);
  r.pm.fire('suspend'); r.pm.fire('resume');
  r.T.advance(120_000);                        // the watchdog path
  assert.equal(r.wiring.away.snapshot().presenting, false);
  // switching it on afterwards reads the real state
  await r.change({ hideInPresentations: true });
  assert.equal(r.wiring.away.snapshot().presenting, true);
});

test('wiring: a lock that arrives before begin() keeps the loops stopped', () => {
  const r = rig({ lockBeforeBegin: true });
  assert.equal(r.wiring.away.frozen, true);
  assert.equal(r.wiring.loops.running, false);
  r.pm.fire('unlock-screen');
  assert.equal(r.wiring.loops.running, true);
});

test('wiring: the tray\'s "back in N min" is rebuilt as the minutes pass while hidden', () => {
  const r = rig();
  const labels = [];
  r.wiring.hideFor('15m');
  const t0 = r.calls.tray;
  assert.match(r.wiring.away.snapshot().backLabel, /back in 15 min/);
  r.T.advance(3 * 60_000 + 1000);
  assert.ok(r.calls.tray > t0, 'rebuilt when the label changed');
  assert.match(r.wiring.away.snapshot().backLabel, /back in 1[12] min/);
  // and not rebuilt on every second while the label stands still
  const t1 = r.calls.tray;
  r.T.advance(10_000);
  assert.ok(r.calls.tray - t1 <= 1, `no per-second rebuilds: ${r.calls.tray - t1}`);
  void labels;
});

test('tray template: the back label follows the clock', () => {
  const r = rig();
  r.wiring.hideFor('15m');
  const a = r.wiring.awayState().backLabel;
  r.T.advance(5 * 60_000);
  assert.notEqual(r.wiring.awayState().backLabel, a);
});

test('wiring: off macOS an unplug is noticed within one 60 s poll; no duplicate timer after lock/unlock', () => {
  const r = rig({ platform: 'win32' });
  assert.equal(r.wiring.loops.has('power'), true);
  const n = r.T.count();
  r.pm.battery = true;
  r.T.advance(61_000);
  assert.equal(r.wiring.governor.saver, true);
  assert.equal(r.brain.limits.at(-1).movingMs, 100);
  r.pm.fire('lock-screen'); r.pm.fire('unlock-screen');
  assert.equal(r.T.count(), n, 'same timers, none doubled');
  r.pm.battery = false;
  r.T.advance(61_000);
  assert.equal(r.wiring.governor.saver, false);
});

test('wiring: no power poll while frozen; a change while locked applies on unlock', () => {
  const r = rig({ platform: 'linux' });
  r.pm.fire('lock-screen');
  r.pm.battery = true;
  r.T.advance(120_000);
  assert.equal(r.wiring.governor.saver, false, 'not polled while frozen');
  r.pm.fire('unlock-screen');
  r.T.advance(61_000);
  assert.equal(r.wiring.governor.saver, true);
});

test('wiring: macOS uses the events only (no power poll)', () => {
  const r = rig({ platform: 'darwin' });
  assert.equal(r.wiring.loops.has('power'), false);
  r.pm.battery = true;
  r.T.advance(120_000);
  assert.equal(r.wiring.governor.saver, false);
  r.pm.fire('on-battery');
  assert.equal(r.wiring.governor.saver, true);
});
