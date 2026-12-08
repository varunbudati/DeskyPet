import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsSync, applyPatch } from '../src/renderer/app/sync.mjs';

// A fake main: settings:set and settings:get calls wait until the test answers them.
function rig(start = { look: 'pixel', size: 'M', cats: {} }) {
  const main = { settings: start, calls: [] };
  const shown = [];
  const errors = [];
  let current = start;
  const pending = [];
  const later = fn => new Promise((resolve, reject) => pending.push({ fn, resolve, reject }));
  const sync = settingsSync({
    get: () => current,
    show: s => { current = s; shown.push(s); },
    save: patch => { main.calls.push(['save', patch]); return later(() => { main.settings = applyPatch(main.settings, patch); return main.settings; }); },
    load: () => { main.calls.push(['load']); return later(() => main.settings); },
    failed: (err, what) => errors.push([what, err.message]),
  });
  const tick = () => new Promise(r => setTimeout(r, 0));
  // Answer the oldest waiting call (or make it fail).
  const answer = async (fail) => {
    const p = pending.shift();
    if (fail) p.reject(new Error(fail)); else p.resolve(p.fn());
    await tick();
  };
  return { main, sync, shown, errors, answer, now: () => current, pending, tick };
}

test('applyPatch: a patch\'s cats replace whole entries and keep the others', () => {
  const s = { look: 'pixel', cats: { a: { shown: false, collar: '#111111' }, b: { shown: true } } };
  assert.deepEqual(applyPatch(s, { look: 'photo', cats: { a: { shown: true } } }),
    { look: 'photo', cats: { a: { shown: true }, b: { shown: true } } });
  assert.deepEqual(applyPatch(s, { size: 'L' }).cats, s.cats);
});

test('settings sync: a change shows at once, then main\'s answer is taken', async () => {
  const r = rig();
  const done = r.sync.change({ look: 'photo' });
  assert.equal(r.now().look, 'photo');            // before main answers
  assert.equal(r.sync.waiting, 1);
  await r.answer();
  assert.equal(await done, true);
  assert.equal(r.now(), r.main.settings);         // main's copy, not our guess
  assert.equal(r.sync.waiting, 0);
});

test('settings sync: an older answer does not undo a newer change still on its way', async () => {
  const r = rig();
  r.sync.change({ look: 'photo' });
  r.sync.change({ look: 'pixel' });
  assert.equal(r.now().look, 'pixel');
  await r.answer();                               // main answers the first: look photo
  assert.equal(r.main.settings.look, 'photo');
  assert.equal(r.now().look, 'pixel', 'the first answer must not flip the look back');
  await r.answer();
  assert.equal(r.now().look, 'pixel');
  assert.equal(r.now(), r.main.settings);
});

test('settings sync: settings main sends while a change is out wait for its answer', async () => {
  const r = rig();
  r.sync.change({ size: 'L' });
  r.sync.heard({ look: 'pixel', size: 'M', cats: {} });   // main's echo of an older state
  assert.equal(r.now().size, 'L');
  await r.answer();
  r.sync.heard({ ...r.main.settings, look: 'photo' });     // the tray, after our change
  assert.equal(r.now().look, 'photo');
  assert.equal(r.now().size, 'L');
});

test('settings sync: a refused change asks main again instead of restoring the old copy', async () => {
  const r = rig();
  const done = r.sync.change({ look: 'photo' });
  r.main.settings = { ...r.main.settings, size: 'S' };     // the tray changed something meanwhile
  await r.answer('disk full');
  assert.deepEqual(r.errors, [['save', 'disk full']]);
  assert.deepEqual(r.main.calls.map(c => c[0]), ['save', 'load']);
  assert.equal(r.now().look, 'photo', 'still showing the change until main answers the reload');
  await r.answer();
  assert.equal(await done, false);
  assert.equal(r.now(), r.main.settings);
  assert.equal(r.now().size, 'S');                          // the old copy had M
  assert.equal(r.now().look, 'pixel');
});

test('settings sync: a reload answer is dropped if a newer change went out meanwhile', async () => {
  const r = rig();
  r.sync.change({ look: 'photo' });
  await r.answer('nope');                         // the reload is now waiting
  r.sync.change({ size: 'L' });                   // a newer change goes out first
  await r.answer();                               // the reload's answer: older than the change
  assert.equal(r.now().size, 'L');
  await r.answer();
  assert.equal(r.now().size, 'L');
  assert.equal(r.now(), r.main.settings);
});

test('settings sync: a failed reload is reported and leaves the settings alone', async () => {
  const r = rig();
  r.sync.change({ look: 'photo' });
  await r.answer('nope');
  await r.answer('gone');
  assert.deepEqual(r.errors, [['save', 'nope'], ['load', 'gone']]);
  assert.equal(r.now().look, 'photo');
});
