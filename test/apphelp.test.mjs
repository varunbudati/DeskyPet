import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { RESET_DETAIL, resetDetail, savedMessage, restoredMessage } from '../src/renderer/app/helptext.mjs';
import { createAwayStore, isOut, isStepped } from '../src/renderer/app/away.mjs';
import { statusLine } from '../src/renderer/app/status.mjs';

const require = createRequire(import.meta.url);

test('help text: the in-page reset question is the exact text main exports', () => {
  assert.equal(RESET_DETAIL, require('../src/main/help.js').RESET_DETAIL);
});

test('help text: export message names cats and files left out', () => {
  assert.equal(savedMessage({ cats: 2, skipped: 0, leftOut: ['x'] }), 'Saved 2 cats; 1 cat left out because it has a problem.');
  assert.equal(savedMessage({ cats: 1, skipped: 3, leftOut: ['a', 'b'] }), 'Saved 1 cat; 2 cats left out because they have problems; 3 files left out.');
  assert.equal(savedMessage({ cats: 4, skipped: 1, leftOut: [] }), 'Saved 4 cats; 1 file left out.');
  assert.equal(restoredMessage({ cats: 1 }), 'Restored your settings and 1 cat.');
});

test('away store: an event beats the first answer, listeners get the latest, unsubscribe works', async () => {
  let push, resolve;
  const api = { getAway: () => new Promise(r => { resolve = r; }), onAway: f => { push = f; } };
  const store = createAwayStore(api), seen = [];
  const stop = store.subscribe(a => seen.push(a.backLabel));
  push({ backLabel: 'new' });
  resolve({ backLabel: 'old' });
  await Promise.resolve();
  assert.deepEqual(seen, ['new']);
  stop(); push({ backLabel: 'later' });
  assert.deepEqual(seen, ['new']);
  assert.equal(store.now.backLabel, 'later');
});

test('away helpers and status line: hidden and presenting say out of the way, pause wins', () => {
  const hide = { reasons: { hide: true }, paused: false }, pres = { reasons: { presenting: true }, paused: false, override: false };
  assert.ok(isOut(hide) && !isStepped(hide) && isStepped(pres) && !isStepped({ ...pres, override: true }));
  const view = { settings: { cats: {}, paused: false }, cats: [{ id: 'a' }], status: { a: { state: 'walk', screen: 1 } }, screens: 1 };
  assert.equal(statusLine({ ...view, away: hide }, 'a'), 'out of the way');
  assert.equal(statusLine({ ...view, away: pres }, 'a'), 'out of the way');
  assert.equal(statusLine({ ...view, away: { ...pres, override: true } }, 'a'), 'wandering');
  assert.equal(statusLine({ ...view, settings: { cats: {}, paused: true }, away: hide }, 'a'), 'paused');
});

test('away store: shared per api, so page switches add one onAway listener in total', async () => {
  const { sharedAwayStore } = await import('../src/renderer/app/away.mjs');
  let listeners = 0;
  const api = { getAway: async () => ({}), onAway: () => { listeners++; } };
  const a = sharedAwayStore(api), b = sharedAwayStore(api);
  assert.equal(a, b);
  for (let i = 0; i < 12; i++) a.subscribe(() => {})();
  assert.equal(listeners, 1);
});

test('reset text: says it unpauses the cats, and names the login item by platform on both sides', () => {
  const m = require('../src/main/help.js');
  assert.match(RESET_DETAIL, /paused/);
  assert.equal(resetDetail('Start at login'), m.resetDetail('Start at login'));
  assert.match(resetDetail('Start at login'), /Start at login/);
  assert.doesNotMatch(resetDetail('Start at login'), /Windows/);
  assert.match(m.restoreDetail(2, 'Start at login'), /Start at login/);
  assert.doesNotMatch(m.restoreDetail(2, 'Start at login'), /Windows/);
});
