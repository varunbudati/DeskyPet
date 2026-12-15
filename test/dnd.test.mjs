import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { QUNS, AWAY_STATES, wantsAway, createDndWatcher } = require('../src/main/dnd.js');
const { loadNotificationState } = require('../src/main/track/win32-notify.js');

function rig(hold) {
  const changes = [];
  let reading = QUNS.ACCEPTS_NOTIFICATIONS;
  const w = createDndWatcher({ read: () => reading, onChange: a => changes.push(a), hold });
  return { w, changes, set: v => { reading = v; } };
}

test('dnd: only PRESENTATION_MODE and D3D full screen count; BUSY, QUIET_TIME, APP, unknown numbers do not', () => {
  assert.deepEqual([...AWAY_STATES].sort(), [3, 4]);
  for (const s of [QUNS.PRESENTATION_MODE, QUNS.RUNNING_D3D_FULL_SCREEN]) assert.equal(wantsAway(s), true);
  for (const s of [QUNS.BUSY, QUNS.QUIET_TIME, QUNS.APP, QUNS.ACCEPTS_NOTIFICATIONS, QUNS.NOT_PRESENT, null, undefined, 99, '4']) assert.equal(wantsAway(s), false);
});

test('dnd: leave/return after 2 polls in a row, a single blip never flaps, unreadable (null/throw) changes nothing', () => {
  const { w, changes, set } = rig();
  set(QUNS.PRESENTATION_MODE);
  assert.equal(w.poll(), false);
  assert.equal(w.poll(), true);
  assert.deepEqual(changes, [true]);
  w.poll(); w.poll();
  assert.deepEqual(changes, [true]);
  set(QUNS.ACCEPTS_NOTIFICATIONS);
  assert.equal(w.poll(), true);
  assert.equal(w.poll(), false);
  assert.deepEqual(changes, [true, false]);
  // blips
  set(QUNS.PRESENTATION_MODE); w.poll();
  set(QUNS.ACCEPTS_NOTIFICATIONS); w.poll();
  set(QUNS.RUNNING_D3D_FULL_SCREEN); w.poll();
  set(QUNS.ACCEPTS_NOTIFICATIONS); w.poll();
  assert.deepEqual(changes, [true, false]);
  set(QUNS.PRESENTATION_MODE); w.poll(); w.poll();
  set(QUNS.ACCEPTS_NOTIFICATIONS); w.poll();
  set(QUNS.PRESENTATION_MODE); w.poll(); w.poll(); w.poll();
  assert.deepEqual(changes, [true, false, true]);
  // unreadable
  set(null); for (let i = 0; i < 5; i++) w.poll();
  assert.deepEqual(changes, [true, false, true]);
  const bad = createDndWatcher({ read: () => { throw new Error('x'); }, onChange: () => assert.fail('no change') });
  bad.poll(); bad.poll(); assert.equal(bad.away, false);
});

test('dnd: QUIET_TIME and BUSY never send the cats away', () => {
  const { w, changes, set } = rig();
  for (const s of [QUNS.QUIET_TIME, QUNS.BUSY, QUNS.APP]) { set(s); for (let i = 0; i < 4; i++) w.poll(); }
  assert.deepEqual(changes, []);
});

test('dnd: reset() and resample() (apply the current reading at once, no hold)', () => {
  const { w, changes, set } = rig();
  set(QUNS.PRESENTATION_MODE); w.poll(); w.poll();
  w.reset();
  assert.deepEqual(changes, [true, false]);
  assert.equal(w.away, false);
  w.reset(); assert.deepEqual(changes, [true, false]);
  set(QUNS.PRESENTATION_MODE); w.poll();
  assert.equal(w.away, false);               // reset cleared the half-counted streak
  // resample applies at once
  assert.equal(w.resample(), true);
  assert.deepEqual(changes, [true, false, true]);
  assert.equal(w.resample(), true);          // no repeat
  set(QUNS.ACCEPTS_NOTIFICATIONS);
  assert.equal(w.resample(), false);
  assert.deepEqual(changes, [true, false, true, false]);
  // unreadable resample changes nothing; resample clears a half-counted streak
  set(QUNS.PRESENTATION_MODE); w.resample();
  set(null); assert.equal(w.resample(), true);
  set(QUNS.ACCEPTS_NOTIFICATIONS); w.poll();
  assert.equal(w.away, true);                // one poll is not enough
});

test('win32-notify: a koffi whose load() throws -> null', () => {
  assert.equal(loadNotificationState({ load() { throw new Error('no shell32'); } }), null);
});

test('win32-notify: a koffi whose func() throws -> null', () => {
  assert.equal(loadNotificationState({ load: () => ({ func() { throw new Error('no symbol'); } }) }), null);
});

test('win32-notify: a good fake returns a function that maps HRESULT!=0 to null', () => {
  let hr = 0, value = 4;
  const koffi = { load: () => ({ func: () => (out) => { out[0] = value; return hr; } }) };
  const fn = loadNotificationState(koffi);
  assert.equal(typeof fn, 'function');
  assert.equal(fn(), 4);
  value = 3; assert.equal(fn(), 3);
  hr = -2147467259; assert.equal(fn(), null);
  const thrower = loadNotificationState({ load: () => ({ func: () => () => { throw new Error('x'); } }) });
  assert.equal(thrower(), null);
});

test('dnd: a throwing onChange never escapes poll/resample/reset and is reported through warn', () => {
  const warned = [];
  let reading = QUNS.PRESENTATION_MODE;
  const w = createDndWatcher({ read: () => reading, onChange: () => { throw new Error('listener'); }, warn: (...a) => warned.push(a) });
  w.poll();
  assert.doesNotThrow(() => w.poll());
  assert.equal(w.away, true);
  assert.equal(warned.length, 1);
  reading = QUNS.ACCEPTS_NOTIFICATIONS;
  assert.doesNotThrow(() => w.resample());
  assert.equal(w.away, false);
  w.resample(); reading = QUNS.PRESENTATION_MODE; w.resample();
  assert.doesNotThrow(() => w.reset());
  assert.equal(warned.length, 4);
  // without warn it still does not throw
  const q = createDndWatcher({ read: () => 4, onChange: () => { throw new Error('x'); } });
  q.poll(); assert.doesNotThrow(() => q.poll());
});
