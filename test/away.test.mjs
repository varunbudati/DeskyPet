import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createAway } = createRequire(import.meta.url)('../src/main/away.js');

// Fakes: a manual wall clock and a timer table that fires by time when the clock is moved.
function rig(start = new Date(2026, 11, 15, 12, 0, 0).getTime(), opts = {}) {
  let t = start, id = 0;
  const timers = new Map(), changes = [];
  const a = createAway({
    now: () => t,
    setTimer: (fn, ms) => { timers.set(++id, { fn, at: t + ms, ms }); return id; },
    clearTimer: h => timers.delete(h),
    onChange: (snap, which) => changes.push({ snap, which }),
    ...opts,
  });
  const advance = ms => {
    t += ms;
    for (const [h, x] of [...timers]) if (x.at <= t && timers.has(h)) { timers.delete(h); x.fn(); }
  };
  const jump = ms => { t += ms; };     // the clock moves while no timer can run (locked, asleep)
  return { a, timers, changes, advance, jump, now: () => t, set: v => { t = v; } };
}
const MIN = 60000, HOUR = 3600000;

test('away: one reason ending never cancels another', () => {
  let r = rig();
  r.a.hideFor('forever'); r.a.setPresenting(true);
  r.a.setPresenting(false);
  assert.equal(r.a.snapshot().reasons.hide, true);
  assert.equal(r.a.brainAway, true);

  r = rig();
  r.a.hideFor('15m'); r.a.setPresenting(true);
  r.advance(15 * MIN);
  const s = r.a.snapshot();
  assert.equal(s.reasons.hide, false);
  assert.equal(s.reasons.presenting, true);
  assert.equal(r.a.brainAway, true);
  assert.equal(r.a.instant, true);

  r = rig();
  r.a.setLocked(true); r.a.setSuspended(true);
  r.a.setSuspended(false);
  assert.equal(r.a.frozen, true);
  r.a.setLocked(false);
  assert.equal(r.a.frozen, false);
  // resume while locked stays frozen until unlock
  r.a.setLocked(true); r.a.setSuspended(true); r.a.setSuspended(false);
  assert.equal(r.a.frozen, true);
  r.a.setLocked(false);
  assert.equal(r.a.frozen, false);
  // set is idempotent
  const n = r.changes.length;
  r.a.setLocked(false); r.a.setPresenting(false); r.a.setPaused(false);
  assert.equal(r.changes.length, n);
});

test('away: unpause clears a hide; comeBack clears pause and hide, not presenting/frozen', () => {
  let r = rig();
  r.a.setPaused(true); r.a.hideFor('1h');
  assert.equal(r.a.snapshot().reasons.hide, true);
  r.a.setPaused(true);                       // still paused: no clear
  assert.equal(r.a.snapshot().reasons.hide, true);
  r.a.setPaused(false);
  assert.equal(r.a.snapshot().reasons.hide, false);
  assert.equal(r.timers.size, 0);

  r = rig();
  r.a.setPaused(true); r.a.hideFor('forever'); r.a.setPresenting(true); r.a.setLocked(true); r.a.setSuspended(true);
  r.a.comeBack();
  const s = r.a.snapshot();
  assert.equal(s.paused, false);
  assert.deepEqual(s.reasons, { pause: false, hide: false, presenting: true, locked: true, suspended: true });
});

test('away: hotkey toggle while presenting sets hide and it survives the end of the presentation', () => {
  const r = rig();
  r.a.setPresenting(true);
  // the hotkey: not paused and not hidden -> hide until brought back
  const s0 = r.a.snapshot();
  if (!s0.paused && !s0.reasons.hide) r.a.hideFor('forever');
  assert.equal(r.a.snapshot().reasons.hide, true);
  r.a.setPresenting(false);
  assert.equal(r.a.snapshot().reasons.hide, true);
  assert.equal(r.a.brainAway, true);
  assert.equal(r.a.instant, false);
  // pressed again: hidden -> bring back
  r.a.comeBack();
  assert.equal(r.a.brainAway, false);
});

test('away: showAnyway lasts only until the presentation ends', () => {
  const r = rig();
  r.a.showAnyway();                          // not presenting: nothing to override
  assert.equal(r.a.snapshot().override, false);
  r.a.setPresenting(true);
  assert.equal(r.a.brainAway, true);
  assert.equal(r.a.windowsHidden(), true);
  r.a.showAnyway();
  assert.equal(r.a.snapshot().override, true);
  assert.equal(r.a.brainAway, false);
  assert.equal(r.a.windowsHidden(), false);
  r.a.setPresenting(false);
  assert.equal(r.a.snapshot().override, false);
  r.a.setPresenting(true);                   // next presentation: away again
  assert.equal(r.a.brainAway, true);
  assert.equal(r.a.snapshot().override, false);
});

test('away: hide expiry fires once at the wall-clock time (fake timers); "tomorrow" is the next 7 am (at 02:00 it is 07:00 that day; at 07:00:30 it is tomorrow\'s)', () => {
  let r = rig();
  r.a.hideFor('15m');
  assert.equal(r.timers.size, 1);
  assert.equal([...r.timers.values()][0].ms, 15 * MIN);
  assert.equal(r.a.snapshot().hideUntil, r.now() + 15 * MIN);
  r.advance(14 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, true);
  const n = r.changes.length;
  r.advance(1 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, false);
  assert.equal(r.changes.length, n + 1);
  assert.equal(r.timers.size, 0);
  r.advance(HOUR);
  assert.equal(r.changes.length, n + 1);     // fired once

  r = rig(new Date(2026, 11, 15, 2, 0, 0).getTime());
  r.a.hideFor('tomorrow');
  assert.equal(r.a.snapshot().hideUntil, new Date(2026, 11, 15, 7, 0, 0).getTime());
  r = rig(new Date(2026, 11, 15, 7, 0, 30).getTime());
  r.a.hideFor('tomorrow');
  assert.equal(r.a.snapshot().hideUntil, new Date(2026, 11, 16, 7, 0, 0).getTime());
  r = rig(new Date(2026, 11, 15, 22, 0, 0).getTime());
  r.a.hideFor('tomorrow');
  assert.equal(r.a.snapshot().hideUntil, new Date(2026, 11, 16, 7, 0, 0).getTime());

  // a delay longer than a timer can hold is clamped to one timer of 2^31-1 ms; the hide ends at its wall time
  r = rig(); r.a.hideFor('forever');
  assert.equal(r.timers.size, 0);
  r = rig(new Date(2026, 11, 15, 8, 0, 0).getTime());
  r.a.hideFor('tomorrow');
  assert.ok([...r.timers.values()][0].ms <= 2 ** 31 - 1);
});

test('away: freezing clears the expiry timer; check() on wake ends a hide that expired while frozen; a hide that has not expired re-arms', () => {
  let r = rig();
  r.a.hideFor('15m');
  r.a.setLocked(true);
  assert.equal(r.timers.size, 0);
  r.jump(20 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, true);   // nothing ran while frozen
  r.a.setLocked(false);                              // wake: check() ends it
  assert.equal(r.a.snapshot().reasons.hide, false);
  assert.equal(r.timers.size, 0);

  r = rig();
  r.a.hideFor('1h');
  r.a.setSuspended(true);
  assert.equal(r.timers.size, 0);
  r.jump(10 * MIN);
  r.a.setSuspended(false);
  assert.equal(r.a.snapshot().reasons.hide, true);
  assert.equal(r.timers.size, 1);
  assert.equal([...r.timers.values()][0].ms, 50 * MIN);
  r.advance(50 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, false);

  // a hide set while frozen arms nothing until wake; explicit check() works too
  r = rig();
  r.a.setLocked(true); r.a.hideFor('15m');
  assert.equal(r.timers.size, 0);
  r.jump(16 * MIN);
  r.a.check();                                       // still frozen: stays
  assert.equal(r.a.snapshot().reasons.hide, true);
  r.a.setLocked(false);
  assert.equal(r.a.snapshot().reasons.hide, false);
});

test("away: wake('watchdog'|'interaction') clears locked and suspended, nothing else", () => {
  for (const why of ['watchdog', 'interaction']) {
    const r = rig();
    r.a.setPaused(true); r.a.hideFor('forever'); r.a.setPresenting(true); r.a.setLocked(true); r.a.setSuspended(true);
    r.a.wake(why);
    const s = r.a.snapshot();
    assert.equal(s.frozen, false);
    assert.deepEqual(s.reasons, { pause: true, hide: true, presenting: true, locked: false, suspended: false });
  }
  const r = rig();
  r.a.hideFor('15m'); r.a.setLocked(true); r.jump(20 * MIN);
  r.a.wake('watchdog');                              // wake also runs check()
  assert.equal(r.a.snapshot().reasons.hide, false);
  const n = r.changes.length;
  r.a.wake('interaction');                           // nothing to clear: no change
  assert.equal(r.changes.length, n);
});

test('away: hide is never in a settings object; old hiddenUntil is ignored', () => {
  const r = rig();
  r.a.hideFor('forever');
  const s = r.a.snapshot();
  assert.equal('hide' in s, false);                  // reasons.hide only, live state
  assert.equal(JSON.stringify(s).includes('hiddenUntil'), false);
  // a settings object from an old version carries hiddenUntil; the model takes no input from it
  const old = { paused: true, hiddenUntil: Date.now() + HOUR };
  const r2 = rig(undefined, { ...old });
  r2.a.setPaused(!!old.paused);
  const s2 = r2.a.snapshot();
  assert.equal(s2.reasons.hide, false);
  assert.equal(s2.hideUntil, null);
});

test('away: backLabel wording', () => {
  let r = rig();
  assert.equal(r.a.snapshot().backLabel, null);
  r.a.hideFor('15m');
  assert.equal(r.a.snapshot().backLabel, 'back in 15 min');
  r.advance(MIN + 1);
  assert.equal(r.a.snapshot().backLabel, 'back in 14 min');
  r = rig();
  r.a.hideFor('1h'); r.advance(HOUR - 30 * 1000);
  assert.equal(r.a.snapshot().backLabel, 'back in 1 min');
  r = rig(new Date(2026, 11, 15, 22, 0, 0).getTime());
  r.a.hideFor('tomorrow');
  assert.equal(r.a.snapshot().backLabel, 'back tomorrow morning');
  r = rig(new Date(2026, 11, 15, 20, 0, 0).getTime());
  r.a.hideFor('tomorrow');                           // the 'tomorrow' choice, ends on another day
  assert.equal(r.a.snapshot().backLabel, 'back tomorrow morning');
  r = rig();
  r.a.hideFor('forever');
  assert.equal(r.a.snapshot().backLabel, 'until you bring them back');
  // hours: a long same-day wait reads in hours
  r = rig(new Date(2026, 11, 15, 2, 0, 0).getTime());
  r.a.hideFor('tomorrow');
  assert.equal(r.a.snapshot().backLabel, 'back in 5 h');
  // short hides keep minutes/hours wording across midnight
  r = rig(new Date(2026, 11, 15, 23, 50, 0).getTime());
  r.a.hideFor('15m');
  assert.equal(r.a.snapshot().backLabel, 'back in 15 min');
  r = rig(new Date(2026, 11, 15, 23, 30, 0).getTime());
  r.a.hideFor('1h');
  assert.equal(r.a.snapshot().backLabel, 'back in 60 min');
});

test('away: stopsSteering true for every reason', () => {
  const setters = {
    pause: a => a.setPaused(true), hide: a => a.hideFor('forever'), presenting: a => a.setPresenting(true),
    locked: a => a.setLocked(true), suspended: a => a.setSuspended(true),
  };
  assert.equal(rig().a.stopsSteering, false);
  for (const [name, f] of Object.entries(setters)) {
    const r = rig(); f(r.a);
    assert.equal(r.a.stopsSteering, true, name);
  }
});

test('away: onChange fires once per real change with the reason that changed', () => {
  const r = rig();
  r.a.setPresenting(true); r.a.setPresenting(true);
  assert.equal(r.changes.length, 1);
  assert.equal(r.changes[0].which, 'presenting');
  assert.equal(r.changes[0].snap.reasons.presenting, true);
  r.a.hideFor('forever'); r.a.hideFor('forever');
  assert.equal(r.changes.length, 2);
  assert.equal(r.changes[1].which, 'hide');
});

test('away: windowsHidden and presentingSupported', () => {
  let r = rig();
  r.a.hideFor('forever');
  assert.equal(r.a.windowsHidden(), false);          // brain has not finished walking off yet
  assert.equal(r.a.windowsHidden(true), true);
  r.a.comeBack();
  r.a.setPaused(true);
  assert.equal(r.a.windowsHidden(), true);
  assert.equal(r.a.snapshot().presentingSupported, true);
  r = rig(undefined, { presentingSupported: false });
  assert.equal(r.a.snapshot().presentingSupported, false);
});

test('away: unlock after a hide expired while locked is one onChange with no hide', () => {
  const r = rig();
  r.a.hideFor('15m'); r.a.setLocked(true);
  r.jump(20 * MIN);
  const n = r.changes.length;
  r.a.setLocked(false);
  assert.equal(r.changes.length, n + 1);
  assert.equal(r.changes[n].snap.reasons.hide, false);
  assert.equal(r.changes[n].snap.frozen, false);
  r.a.hideFor('15m'); r.a.setSuspended(true); r.jump(20 * MIN);
  const m = r.changes.length;
  r.a.wake('interaction');
  assert.equal(r.changes.length, m + 1);
  assert.equal(r.changes[m].snap.reasons.hide, false);
});

test('away: check() after the clock jumps forward ends the hide once; backwards re-arms with the time left', () => {
  let r = rig();
  r.a.hideFor('15m');
  r.jump(HOUR);
  const n = r.changes.length;
  r.a.check(); r.a.check();
  assert.equal(r.a.snapshot().reasons.hide, false);
  assert.equal(r.changes.length, n + 1);
  assert.equal(r.timers.size, 0);

  r = rig();
  r.a.hideFor('15m');
  r.jump(-10 * MIN);
  r.a.check();
  assert.equal(r.timers.size, 1);
  assert.equal([...r.timers.values()][0].ms, 25 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, true);
});

test('away: a second hideFor replaces the first', () => {
  const r = rig();
  r.a.hideFor('15m'); r.a.hideFor('1h');
  assert.equal(r.timers.size, 1);
  assert.equal([...r.timers.values()][0].ms, HOUR);
  r.advance(15 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, true);
  r.advance(45 * MIN);
  assert.equal(r.a.snapshot().reasons.hide, false);
});
