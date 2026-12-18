import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, initialWelcome, welcomeEvent, next, back, skip, trayHint, restCopy, treatCopy, treatRefusal } from '../src/renderer/logic/welcome.mjs';

test('the welcome steps finish only on their own cat events', () => {
  let s = initialWelcome();
  assert.deepEqual(s.done, [false, false, false]);
  s = welcomeEvent(s, 'drop');
  assert.deepEqual(s.done, [false, false, false], 'a drop does not finish meeting the cats');
  s = welcomeEvent(s, 'pet');
  assert.deepEqual(s.done, [true, false, false]);
  s = next(s);
  assert.equal(s.step, 1);
  assert.equal(welcomeEvent(s, 'pet'), s, 'petting does not finish picking one up');
  assert.equal(welcomeEvent(s, 'grab'), s, 'a grab alone is not a drop');
  s = welcomeEvent(s, 'drop');
  assert.deepEqual(s.done, [true, true, false]);
  assert.equal(welcomeEvent(s, 'drop'), s, 'finishing twice changes nothing');
  assert.deepEqual(welcomeEvent(initialWelcome(), 'treat').done, [true, false, false], 'the treat finishes step 1 too');
});

test('next, back, skip and finishing: closed is null until done or skipped', () => {
  let s = initialWelcome();
  assert.equal(s.closed, null);
  assert.equal(back(s).step, 0);
  s = next(next(s));
  assert.equal(s.step, STEPS.length - 1);
  assert.equal(s.closed, null);
  assert.equal(back(s).step, 1);
  const done = next(s);
  assert.equal(done.closed, 'done');
  assert.equal(done.step, STEPS.length - 1);
  const skipped = skip(initialWelcome());
  assert.equal(skipped.closed, 'skipped');
  assert.equal(next(skipped), skipped);
  assert.equal(back(skipped), skipped);
  assert.equal(welcomeEvent(skipped, 'pet'), skipped);
  assert.equal(skip(done), done);
});

test('there is no "seen" flag: the welcome is not a setting', async () => {
  const mod = await import('../src/renderer/logic/welcome.mjs');
  assert.equal(mod.seen, undefined);
});

test('the tray pointer is worded for each system', () => {
  assert.match(trayHint('win32'), /bottom right.*clock/i);
  assert.match(trayHint('win32'), /click the cat icon to open this window; right-click it for the menu/i);
  assert.match(trayHint('darwin'), /menu bar/i);
  assert.match(trayHint('linux'), /system tray/i);
  assert.equal(trayHint(undefined), trayHint('win32'));
});

test('an unexpected treat failure is not "a treat is out"', () => {
  assert.match(treatRefusal('error'), /can't/i);
  assert.notEqual(treatRefusal('error'), treatRefusal('out'));
});

test('every reason the treat can be refused is put in words, held first', () => {
  assert.equal(treatRefusal('held'), 'Put her down first, then try again.');
  for (const why of ['paused', 'away', 'calm', 'laser', 'nocats', 'out']) {
    const t = treatRefusal(why);
    assert.ok(t.length > 10 && /\.$/.test(t) && !t.includes('\n'), why);
  }
  assert.ok(new Set(['paused', 'away', 'calm', 'laser', 'nocats', 'held', 'out'].map(treatRefusal)).size === 7, 'each reason has its own sentence');
  assert.match(treatRefusal('something new'), /can't/i, 'an unknown reason still gets a sentence');
  assert.match(treatRefusal(undefined), /can't/i);
});

test('the treat copy names the spot that fits each system (the floor of the screen, above the taskbar or Dock)', () => {
  assert.match(treatCopy('win32').hint, /taskbar/);
  assert.match(treatCopy('win32').look, /taskbar/);
  assert.match(treatCopy('darwin').hint, /Dock/);
  assert.doesNotMatch(treatCopy('darwin').hint + treatCopy('darwin').look, /taskbar/i);
  assert.match(treatCopy('linux').hint, /bottom of your screen/);
  assert.doesNotMatch(treatCopy('linux').hint + treatCopy('linux').look, /taskbar|Dock/i);
  assert.deepEqual(treatCopy(undefined), treatCopy('win32'));
  for (const p of ['win32', 'darwin', 'linux']) assert.match(treatCopy(p).look, /here they come/);
});

test('welcome step 3 body matches the tray behaviour per platform (1.11.1)', () => {
  assert.match(restCopy('win32'), /click the cat icon.*open this window.*right-click the icon/i);
  for (const p of ['darwin', 'linux']) { assert.match(restCopy(p), /click the icon to show it/); assert.doesNotMatch(restCopy(p), /right-click/); }
});
