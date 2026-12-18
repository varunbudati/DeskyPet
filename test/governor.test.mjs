import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createGovernor, NORMAL, SAVER } = require('../src/main/governor.js');
const { createAway } = require('../src/main/away.js');

// A stand-in for Electron's powerMonitor: remembers listeners, lets a test fire events and set the idle state.
function fakeMonitor(onBattery = false) {
  const on = {};
  return {
    idle: 'locked',
    on: (ev, fn) => { (on[ev] ||= []).push(fn); },
    isOnBatteryPower: () => onBattery,
    getSystemIdleState(th) { this.asked = th; return this.idle; },
    fire: ev => (on[ev] || []).forEach(f => f()),
    listeners: () => Object.keys(on),
  };
}
function rig(onBattery) {
  const pm = fakeMonitor(onBattery), calls = [];
  let t = 100;
  const away = createAway({ now: () => 0, setTimer: () => 1, clearTimer: () => {} });
  const g = createGovernor({ powerMonitor: pm, away, clock: () => t, setLimits: l => calls.push(['limits', l]) });
  return { pm, calls, g, away, at: s => { t = s; } };
}
// Fake interval timer for the watchdog.
function fakeInterval() {
  const list = [];
  return { list, setInterval: (fn, ms) => { list.push({ fn, ms, on: true }); return list.length - 1; }, clearInterval: i => { if (list[i]) list[i].on = false; } };
}

test('governor: no powerMonitor events other than the six real ones are subscribed', () => {
  assert.deepEqual(rig().pm.listeners().sort(), ['lock-screen', 'on-ac', 'on-battery', 'resume', 'suspend', 'unlock-screen']);
});

test('governor: lock then suspend then unlock stays frozen until resume (and the reverse)', () => {
  let r = rig();
  r.pm.fire('lock-screen'); r.pm.fire('suspend'); r.pm.fire('unlock-screen');
  assert.equal(r.away.frozen, true); assert.equal(r.g.asleep, true);
  r.pm.fire('resume');
  assert.equal(r.away.frozen, false); assert.equal(r.g.asleep, false);
  r = rig();
  r.pm.fire('suspend'); r.pm.fire('lock-screen'); r.pm.fire('resume');   // woke up to the lock screen
  assert.equal(r.away.frozen, true);
  r.pm.fire('unlock-screen');
  assert.equal(r.away.frozen, false);
});

test('governor: freeze and wake hooks fire once per transition', () => {
  const pm = fakeMonitor(), away = createAway({ now: () => 0, setTimer: () => 1, clearTimer: () => {} }), ev = [];
  createGovernor({ powerMonitor: pm, away, onFreeze: () => ev.push('freeze'), onWake: () => ev.push('wake') });
  pm.fire('lock-screen'); pm.fire('suspend'); pm.fire('unlock-screen'); pm.fire('resume');
  assert.deepEqual(ev, ['freeze', 'wake']);
});

test('governor: watchdog wakes when locked flag is stuck and idle state is active; does nothing when locked, idle or unknown', () => {
  for (const state of ['locked', 'idle', 'unknown']) {
    const { pm, g, away } = rig(); const f = fakeInterval();
    g.startWatchdog({ setInterval: f.setInterval, clearInterval: f.clearInterval });
    pm.fire('lock-screen'); pm.idle = state; f.list[0].fn();
    assert.equal(away.frozen, true, state);
  }
  const { pm, g, away } = rig(); const f = fakeInterval();
  const stop = g.startWatchdog({ setInterval: f.setInterval, clearInterval: f.clearInterval });
  assert.equal(f.list[0].ms, 30000);
  pm.fire('lock-screen'); pm.fire('suspend'); pm.idle = 'active'; f.list[0].fn();
  assert.equal(pm.asked, 60);
  assert.equal(away.frozen, false); assert.equal(g.asleep, false);
  stop(); assert.equal(f.list[0].on, false);
});

test('governor: watchdog does nothing when not frozen, and survives a throwing idle read', () => {
  const { pm, g, away } = rig(); const f = fakeInterval();
  g.startWatchdog({ setInterval: f.setInterval, clearInterval: f.clearInterval });
  pm.idle = 'active'; pm.getSystemIdleState = () => { throw new Error('x'); };
  pm.fire('lock-screen');
  assert.doesNotThrow(() => f.list[0].fn());
  assert.equal(away.frozen, true);
});

test('governor: battery -> SAVER limits, plug in -> NORMAL; limits changed while frozen apply on waking', () => {
  const { pm, calls, g } = rig();
  assert.deepEqual(g.limits(), NORMAL);
  pm.fire('on-battery');
  assert.deepEqual(calls.pop(), ['limits', SAVER]);
  assert.equal(g.saver, true);
  assert.equal(NORMAL.saver, false); assert.equal(SAVER.saver, true); assert.equal(g.limits().saver, true);
  assert.equal(SAVER.cap3d, 12); assert.equal(SAVER.movingMs, 100); assert.equal(SAVER.restMs, 250);
  pm.fire('on-ac');
  assert.deepEqual(calls.pop(), ['limits', NORMAL]);
  pm.fire('lock-screen'); pm.fire('on-battery'); calls.length = 0;
  pm.fire('unlock-screen');
  assert.deepEqual(calls, [['limits', SAVER]]);
});

test('governor: starting on battery, and a power source that cannot be read', () => {
  assert.equal(rig(true).g.saver, true);
  const pm = { on() {}, isOnBatteryPower() { throw new Error('no'); } };
  const away = createAway({ now: () => 0, setTimer: () => 1, clearTimer: () => {} });
  assert.equal(createGovernor({ powerMonitor: pm, away }).saver, false);
});

test('governor: frozen() time is excluded from the clock (10 simulated minutes locked)', () => {
  const { pm, g, at } = rig();
  at(110); pm.fire('lock-screen');
  at(150); assert.equal(g.frozen(), 40);   // still asleep: the brain clock reads real - frozen = 110
  at(710); pm.fire('unlock-screen');
  assert.equal(g.frozen(), 600);
  at(720); assert.equal(g.frozen(), 600);
  assert.equal(710 - g.frozen(), 110);
});

test('governor: a wake from outside (tray click, watchdog) also closes the frozen interval', () => {
  const { pm, g, away, at } = rig();
  at(10); pm.fire('lock-screen');
  at(70); away.wake('interaction');
  assert.equal(g.frozen(), 60);
  at(90); assert.equal(g.frozen(), 60);
});
