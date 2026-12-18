import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { createSteering, HOTKEY, SHORTCUTS } = createRequire(import.meta.url)('../src/main/steer.js');

// Fakes: a global-shortcut registry, a manual clock and timers, a brain recorder.
function rig({ keys = () => new Set(), steering = null, taken = [], forceRepeat = false, env = {} } = {}) {
  const reg = new Map(), log = [], ctl = { nowFails: false };
  let t = 0, tid = 0; const timers = new Map();
  const g = {
    register: (acc, cb) => { if (taken.includes(acc)) return false; reg.set(acc, cb); return true; },
    unregister: acc => { reg.delete(acc); log.push('un:' + acc); },
    unregisterAll: () => assert.fail('must never unregisterAll'),
  };
  const brain = {
    steering, calls: [], inputs: [],
    steer(id) { this.calls.push(id); this.steering = id; },
    steerInput(o) { this.inputs.push({ down: [...o.down].sort(), pressed: [...o.pressed].sort() }); },
  };
  const tracker = { keysDown: () => keys() };
  const errors = [];
  const s = createSteering({
    globalShortcut: g, tracker, brain, forceRepeat, env,
    now: () => { if (ctl.nowFails) throw new Error('clock'); return t; }, setInterval: (fn, ms) => { timers.set(++tid, { fn, ms }); return tid; }, clearInterval: id => timers.delete(id),
    hotkey: { accelerator: HOTKEY, onPress: () => log.push('hotkey') }, warn: m => errors.push(m),
  });
  const tick = (ms = 33) => { t += ms; for (const x of [...timers.values()]) x.fn(); };
  return { s, reg, brain, timers, tick, errors, log, ctl, at: v => { t = v; } };
}

test('start registers the 18 steering shortcuts, steers, and polls every 33 ms', () => {
  const r = rig();
  r.s.start('molly');
  assert.deepEqual(r.brain.calls, ['molly']);
  assert.equal(r.reg.size, 18);
  for (const a of ['Left', 'Right', 'Up', 'Down', 'Space', 'S', 'L', 'Z', 'Escape']) { assert.ok(r.reg.has(a), a); assert.ok(r.reg.has('Shift+' + a), 'Shift+' + a); }
  assert.deepEqual([...r.timers.values()].map(x => x.ms), [33]);
  assert.equal(r.s.active, true);
});

test('a keysDown sequence becomes steerInput calls, with press edges from the shortcuts', () => {
  const seq = [new Set(['right']), new Set(['right', 'shift']), new Set()];
  let i = 0;
  const r = rig({ keys: () => seq[Math.min(i++, seq.length - 1)] });
  r.s.start('molly');
  r.reg.get('Right')();
  r.tick();
  r.reg.get('Shift+Right')(); r.reg.get('Up')();
  r.tick(); r.tick();
  assert.deepEqual(r.brain.inputs, [
    { down: ['right'], pressed: ['right'] },
    { down: ['right', 'shift'], pressed: ['up'] },
    { down: [], pressed: [] },
  ]);
});

test('repeats of a held key are not new presses; a fresh press after release is', () => {
  const seq = [new Set(['up']), new Set(['up']), new Set(), new Set(['up'])];
  let i = 0;
  const r = rig({ keys: () => seq[Math.min(i++, seq.length - 1)] });
  r.s.start('molly');
  r.reg.get('Up')(); r.tick();
  r.reg.get('Up')(); r.tick();   // OS auto-repeat while still down
  r.tick();
  r.reg.get('Up')(); r.tick();
  assert.deepEqual(r.brain.inputs.map(x => x.pressed), [['up'], [], [], ['up']]);
});

test('stop steers null, unregisters exactly the same 18, and clears the interval', () => {
  const r = rig();
  r.s.start('molly');
  r.s.stop();
  assert.equal(r.brain.calls.at(-1), null);
  assert.equal(r.reg.size, 0);
  assert.equal(r.log.filter(x => x.startsWith('un:')).length, 18);
  assert.equal(r.timers.size, 0);
  assert.equal(r.s.active, false);
  r.s.stop();   // idempotent
  assert.equal(r.log.filter(x => x.startsWith('un:')).length, 18);
});

test('only the shortcuts that registered are unregistered (one taken by another app)', () => {
  const r = rig({ taken: ['Space'] });
  r.s.start('molly');
  assert.equal(r.reg.size, 17);
  r.s.stop();
  assert.ok(!r.log.includes('un:Space'));
  assert.equal(r.log.filter(x => x.startsWith('un:')).length, 17);
});

test('when the brain ends steering (60 s idle), the next poll unregisters everything', () => {
  const r = rig();
  r.s.start('molly');
  r.brain.steering = null;   // the brain's timeout
  r.tick();
  assert.equal(r.reg.size, 0);
  assert.equal(r.timers.size, 0);
  assert.equal(r.s.active, false);
});

test('steering a different cat while steering keeps one set of shortcuts', () => {
  const r = rig();
  r.s.start('a'); r.s.start('b');
  assert.deepEqual(r.brain.calls, ['a', 'b']);
  assert.equal(r.reg.size, 18);
  assert.equal(r.timers.size, 1);
});

test('without key state the auto-repeat rule applies: 700 ms after the first press, then 150 ms after each repeat', () => {
  const r = rig({ keys: () => null });
  r.s.start('molly');
  r.at(1000); r.reg.get('Left')(); r.tick(0);
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['left'], pressed: ['left'] });
  r.tick(600);   // 600 ms after the first press: still held
  assert.deepEqual(r.brain.inputs.at(-1).down, ['left']);
  r.tick(150);   // 750 ms: no repeat arrived, released
  assert.deepEqual(r.brain.inputs.at(-1).down, []);
  // A held key: first press, a repeat at 500 ms, then 150 ms of grace after it.
  r.at(5000); r.reg.get('Right')(); r.tick(0);
  r.at(5500); r.reg.get('Right')(); r.tick(0);
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['right'], pressed: [] }, 'a repeat is not a new press');
  r.tick(100); assert.deepEqual(r.brain.inputs.at(-1).down, ['right']);
  r.tick(100); assert.deepEqual(r.brain.inputs.at(-1).down, [], '150 ms after the last repeat');
});

test('the repeat rule can be forced even where key state is readable; Shift+arrow also holds shift', () => {
  const r = rig({ keys: () => new Set(['left', 'up', 'esc']), forceRepeat: true });
  r.s.start('molly');
  r.at(0); r.reg.get('Shift+Left')(); r.tick(0);
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['left', 'shift'], pressed: ['left'] });
});

test('toggleNearest: starts the shown cat nearest the cursor, stops if steering, nothing with no cat', () => {
  const r = rig();
  r.s.toggleNearest({ x: 100, y: 100 }, []);
  assert.equal(r.s.active, false);
  assert.deepEqual(r.brain.calls, []);
  r.s.toggleNearest({ x: 100, y: 100 }, [{ id: 'far', x: 900, y: 100 }, { id: 'near', x: 120, y: 90 }]);
  assert.deepEqual(r.brain.calls, ['near']);
  assert.equal(r.s.active, true);
  r.s.toggleNearest({ x: 0, y: 0 }, [{ id: 'near', x: 1, y: 1 }]);
  assert.equal(r.s.active, false);
  assert.equal(r.brain.calls.at(-1), null);
});

test('the start hotkey is registered only while not paused; pausing stops steering', () => {
  const r = rig();
  r.s.setPaused(false);
  assert.ok(r.reg.has(HOTKEY));
  r.s.start('molly');
  r.s.setPaused(true);
  assert.equal(r.s.active, false);
  assert.equal(r.reg.size, 0, 'the 18 and the hotkey are gone');
  r.s.setPaused(false);
  assert.deepEqual([...r.reg.keys()], [HOTKEY]);
  r.s.setPaused(false);   // no double registration
  assert.equal(r.reg.size, 1);
  r.reg.get(HOTKEY)();
  assert.ok(r.log.includes('hotkey'));
});

test('a hotkey another app holds is logged once, not thrown', () => {
  const r = rig({ taken: [HOTKEY] });
  r.s.setPaused(false); r.s.setPaused(true); r.s.setPaused(false);
  assert.equal(r.errors.length, 1);
  assert.equal(r.reg.size, 0);
});

test('SHORTCUTS has the 18 accelerators, each Shift variant adding shift', () => {
  assert.equal(Object.keys(SHORTCUTS).length, 18);
  for (const [a, n] of Object.entries(SHORTCUTS)) if (!a.startsWith('Shift+')) assert.deepEqual(SHORTCUTS['Shift+' + a], [...n, 'shift']);
});

test('a key the key state never shows down: auto-repeats are one press, then the session reads by repeats', () => {
  const r = rig({ keys: () => new Set() });
  r.s.start('molly');
  r.at(0);
  const fire = () => { r.reg.get('Up')(); r.tick(0); };
  fire();                       // first press
  for (let i = 0; i < 10; i++) { r.tick(33); r.reg.get('Up')(); r.tick(0); }   // OS repeats
  assert.ok(r.brain.inputs.filter(x => x.pressed.includes('up')).length <= 2, 'at most the two unseen presses that trigger the switch');
});

test('auto-detect: one unseen press is not enough, two switch to the repeat rule once, and walking works by repeats', () => {
  const r = rig({ keys: () => new Set() });
  r.s.start('molly');
  r.at(0);
  for (let i = 0; i < 12; i++) { r.reg.get('Left')(); r.tick(33); }
  assert.deepEqual(r.brain.inputs.at(-1).down, ['left']);
  assert.equal(r.errors.length, 1, 'logged once');
  r.tick(200);
  assert.deepEqual(r.brain.inputs.at(-1).down, [], 'released after repeats stop');
});

test('a key the key state does show is not mistaken for hidden', () => {
  const r = rig({ keys: () => new Set(['left']) });
  r.s.start('molly');
  r.reg.get('Left')();
  for (let i = 0; i < 10; i++) r.tick(33);
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.brain.inputs.at(-1).down, ['left']);
});

test('DP_STEER_REPEAT=1 uses the repeat rule from the start', () => {
  const r = rig({ keys: () => new Set(['left']), env: { DP_STEER_REPEAT: '1' } });
  r.s.start('molly');
  r.tick();
  assert.deepEqual(r.brain.inputs.at(-1).down, [], 'key state ignored');
  r.at(1000); r.reg.get('Right')(); r.tick(0);
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['right'], pressed: ['right'] });
});

test('a keysDown that throws falls back to the repeat rule instead of throwing every poll', () => {
  const r = rig({ keys: () => { throw new Error('boom'); } });
  r.s.start('molly');
  r.at(0); r.reg.get('Left')();
  assert.doesNotThrow(() => { r.tick(33); r.tick(33); });
  assert.deepEqual(r.brain.inputs.at(-1).down, ['left']);
  assert.equal(r.errors.length, 1);
});

// ---- final-review fixes ----
test('every steering key is also taken with Shift held, and does what it does without Shift (plus shift)', () => {
  const r = rig({ keys: () => null });
  r.s.start('molly');
  r.at(0); r.reg.get('Shift+Escape')(); r.tick(0);
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['esc', 'shift'], pressed: ['esc'] });
  r.reg.get('Shift+S')(); r.tick(0);
  assert.deepEqual(r.brain.inputs.at(-1).pressed, ['s']);
});

test('a throwing poll logs once, stops, and unregisters everything', () => {
  const r = rig();
  r.s.start('molly');
  r.brain.steerInput = () => { throw new Error('boom'); };
  assert.doesNotThrow(() => r.tick());
  assert.equal(r.reg.size, 0);
  assert.equal(r.timers.size, 0);
  assert.equal(r.errors.length, 1);
});

test('an error in a steering-key callback ends steering, frees every steering key, keeps the hotkey, logs once', () => {
  const r = rig();
  r.s.setPaused(false);
  r.s.start('molly');
  const cb = r.reg.get('Left');
  r.ctl.nowFails = true;
  assert.doesNotThrow(() => cb());
  assert.equal(r.s.active, false);
  assert.equal(r.brain.steering, null);
  assert.equal(r.timers.size, 0);
  assert.equal(r.log.filter(x => x.startsWith('un:')).length, 18);
  assert.deepEqual([...r.reg.keys()], [HOTKEY]);
  assert.equal(r.errors.length, 1);
  assert.doesNotThrow(() => cb());   // a stale second call
  assert.equal(r.errors.length, 1);
  assert.deepEqual([...r.reg.keys()], [HOTKEY]);
});

test('a throwing shortcut callback or start hotkey does not escape', () => {
  const r = rig();
  r.s.setPaused(false);
  r.s.start('molly');
  r.brain.steer = () => {};
  const orig = r.brain.steerInput;
  r.brain.steerInput = () => { throw new Error('x'); };
  assert.doesNotThrow(() => r.reg.get('Left')());
  assert.doesNotThrow(() => r.reg.get(HOTKEY)());   // the rig's hotkey itself is fine
  r.brain.steerInput = orig;
  const t = rig();
  const s2 = createSteering({ globalShortcut: { register: (a, cb) => { t.reg.set(a, cb); return true; }, unregister() {} }, tracker: {}, brain: t.brain, hotkey: { accelerator: HOTKEY, onPress: () => { throw new Error('h'); } }, warn: m => t.errors.push(m) });
  s2.setPaused(false);
  assert.doesNotThrow(() => t.reg.get(HOTKEY)());
  assert.equal(t.errors.length, 1);
});

test('start with a registration that throws leaves nothing registered', () => {
  const reg = new Set(); let n = 0;
  const g = { register: a => { if (++n === 5) throw new Error('nope'); reg.add(a); return true; }, unregister: a => reg.delete(a) };
  const brain = { steering: null, steer(id) { this.steering = id; }, steerInput() {} };
  const s = createSteering({ globalShortcut: g, tracker: { keysDown: () => new Set() }, brain, setInterval: () => 1, clearInterval() {}, warn() {} });
  assert.doesNotThrow(() => s.start('molly'));
  assert.equal(reg.size, 0);
  assert.equal(s.active, false);
});

test('a key counts as held only if a steering shortcut fired during the hold (Ctrl+Left meant for another app)', () => {
  const r = rig({ keys: () => new Set(['left', 'shift']) });
  r.s.start('molly');
  r.tick(); r.tick();
  assert.deepEqual(r.brain.inputs.at(-1).down, [], 'no shortcut fired: not steering input');
  r.reg.get('Left')(); r.tick();
  assert.deepEqual(r.brain.inputs.at(-1).down, ['left']);
});

test('the fired flag clears when a poll sees the key up, so a new hold needs a new shortcut', () => {
  let held = true;
  const r = rig({ keys: () => new Set(held ? ['left'] : []) });
  r.s.start('molly');
  r.reg.get('Left')(); r.tick();
  held = false; r.tick();
  held = true; r.tick();
  assert.deepEqual(r.brain.inputs.at(-1).down, [], 'held again with no shortcut');
});

test('the first shortcut callback of a hold is a press edge even if a poll already saw the key down', () => {
  const r = rig({ keys: () => new Set(['up']) });
  r.s.start('molly');
  r.tick();   // key down seen, callback not yet delivered
  r.reg.get('Up')(); r.tick();
  assert.deepEqual(r.brain.inputs.at(-1).pressed, ['up']);
  r.reg.get('Up')(); r.tick();   // OS repeat
  assert.deepEqual(r.brain.inputs.at(-1).pressed, []);
});

test('stopping and starting again carries no key state over: an unpolled press, a held flag or a repeat from the last session are gone', () => {
  const r = rig({ keys: () => new Set(['right']) });   // the key stays physically down across the stop
  r.s.start('molly');
  r.reg.get('Right')(); r.tick();
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['right'], pressed: ['right'] });
  r.reg.get('Up')(); r.reg.get('Right')();   // presses fired but not yet polled when steering stops
  r.s.stop();
  assert.equal(r.reg.size, 0);
  r.s.start('molly');
  r.tick();
  assert.deepEqual(r.brain.inputs.at(-1), { down: [], pressed: [] }, 'nothing carried over: no stale edge, and the still-down key needs a new shortcut press');
  r.reg.get('Right')(); r.tick();
  assert.deepEqual(r.brain.inputs.at(-1), { down: ['right'], pressed: ['right'] }, 'a new press is a press edge again (the old repeat record is gone)');
  // the same by the repeat rule (no key state): the old session's repeat record must not make the first new press look like a repeat
  const q = rig({ forceRepeat: true });
  q.s.start('molly');
  q.reg.get('Up')(); q.tick(10);
  q.s.stop(); q.s.start('molly');
  q.reg.get('Up')(); q.tick(10);
  assert.deepEqual(q.brain.inputs.at(-1).pressed, ['up'], 'a press right after a restart is a fresh press, not a repeat of the last session\'s');
});

test('uses performance.now by default (monotonic)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/main/steer.js', import.meta.url), 'utf8');
  assert.match(src, /perf_hooks/);
  assert.doesNotMatch(src, /now = Date\.now/);
});

// An Electron-like registry: a second register of an accelerator this app already holds returns false, one unregister frees it.
function electronRig({ beforeStart } = {}) {
  const held = new Map(), ticks = [], brain = { steering: null, steer(id) { this.steering = id; }, steerInput(o) { if (o.pressed.includes('esc')) this.steering = null; } };
  const g = {
    register: (acc, cb) => { if (held.has(acc)) return false; held.set(acc, cb); return true; },
    unregister: acc => { held.delete(acc); },
    unregisterAll: () => assert.fail('must never unregisterAll'),
  };
  const errors = [];
  const s = createSteering({ globalShortcut: g, tracker: { keysDown: () => new Set() }, brain, setInterval: fn => { ticks.push(fn); return 1; }, clearInterval: () => {}, warn: m => errors.push(m), beforeStart });
  return { s, held, brain, errors, ticks };
}

test('beforeStart frees an Escape another part holds, so steering owns Escape and Esc stops steering', () => {
  const ownerCb = () => assert.fail('the other holder must not get the key');
  let r;
  r = electronRig({ beforeStart: () => { r.held.delete('Escape'); } });
  r.held.set('Escape', ownerCb);   // the bed placement holds Escape
  r.s.start('molly');
  assert.equal(r.brain.steering, 'molly');
  assert.ok(r.held.has('Escape') && r.held.get('Escape') !== ownerCb, 'steering registered Escape itself');
  assert.equal(r.held.size, 18);
  assert.equal(r.s.active, true);
  r.held.get('Escape')();   // press Esc: steering's own callback records the press
  r.ticks[0]();             // the next poll hands it to the brain, which ends steering on esc as the real brain does
  assert.equal(r.brain.steering, null);
  assert.equal(r.s.active, false, 'Esc stops steering');
  assert.equal(r.held.size, 0, 'every steering key, Escape included, is unregistered');
});

test('beforeStart runs before the brain steers and before any key registers', () => {
  const order = [];
  const r = electronRig({ beforeStart: () => order.push('before') });
  const steer = r.brain.steer.bind(r.brain); r.brain.steer = id => { order.push('steer'); steer(id); };
  const reg = r.held.set.bind(r.held); r.held.set = (k, v) => { if (!order.includes('reg')) order.push('reg'); return reg(k, v); };
  r.s.start('molly');
  assert.deepEqual(order, ['before', 'steer', 'reg']);
});

test('a beforeStart that throws is reported and steering still starts with all its keys', () => {
  const r = electronRig({ beforeStart: () => { throw new Error('boom'); } });
  r.s.start('molly');
  assert.equal(r.brain.steering, 'molly');
  assert.equal(r.s.active, true);
  assert.equal(r.held.size, 18);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /beforeStart failed: boom/);
});

test('without beforeStart, an Escape held elsewhere is not taken (the bug this hook fixes)', () => {
  const r = electronRig();
  r.held.set('Escape', () => {});
  r.s.start('molly');
  assert.equal(r.held.size, 18);
  r.s.stop();
  assert.equal(r.held.has('Escape'), true, 'steering never held Escape, so stop leaves the other holder alone');
});
