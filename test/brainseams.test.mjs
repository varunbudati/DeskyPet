import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
const { activityKey, finishBrain } = createRequire(import.meta.url)('../src/main/brainseams.js');

test('activityKey: unchanged by a quiet brain, changes when a part activity flips (laser ended by hide) and when the cats change', () => {
  let laser = true, bird = false;
  const part = () => ({ activities: () => ({ laser, bird }) });
  const brain = createBrain({ now: () => 100, cats: [], partFactories: [part] });
  const k0 = activityKey(brain);
  assert.equal(activityKey(brain), k0);
  laser = false;
  assert.notEqual(activityKey(brain), k0);
  const k1 = activityKey(brain);
  bird = true;
  assert.notEqual(activityKey(brain), k1);
  const plain = createBrain({ now: () => 100, cats: [], partFactories: [] });
  assert.equal(activityKey(plain), 'false|false|false|null|', 'with no part it is the old key');
  assert.equal(activityKey({ activities: { placing: true, pinned: false, quiet: true }, steering: 'molly', cats: new Map([['a', 1], ['b', 2]]) }), 'true|false|true|molly|a,b');
});

test('finishBrain: calls the brain\'s finish, tolerates a part that throws and a brain without one', () => {
  const calls = [];
  finishBrain({ finish: () => calls.push('finish') });
  assert.deepEqual(calls, ['finish']);
  const warns = [];
  finishBrain({ finish: () => { throw new Error('boom'); } }, m => warns.push(m));
  assert.match(warns[0], /boom/);
  finishBrain({}); finishBrain(null);
  const real = createBrain({ now: () => 1, cats: [], partFactories: [() => ({ finish: () => calls.push('part') })] });
  finishBrain(real);
  assert.deepEqual(calls, ['finish', 'part']);
});

test('main.js reaches both seams: the tray key helper and finish() before wiring.shutdown on will-quit', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/main/main.js', import.meta.url)), 'utf8');
  assert.ok(src.includes('keyOf(brain)'));
  // Quit: before-quit waits for behaviours.beforeQuit() (brain.finish, then the friendships, diary and bed are written); will-quit
  // finishes the brain itself only if that flush did not run, and always stops the loops.
  assert.match(src, /app\.on\('before-quit'[\s\S]*behaviours\.beforeQuit\(\)/);
  assert.match(src, /app\.on\('will-quit', \(\) => \{ if \(!quitFlushed\) finishBrain\(brain[^;]*; wiring\.shutdown\(\); \}\)/);
});

test('main.js prunes bonds where the cat list becomes known (hideNewCatsPastMax: start-up, RELOAD CATS, restore), writing only on a change', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/main/main.js', import.meta.url)), 'utf8');
  const live = text => text.replace(/\/\/[^\n]*/g, '');   // the source without line comments
  const wired = text => /bondsPrunePatch\(settings, catList\.cats, catList\.problems\);\s*if \(bonds\) await change\(bonds\);/.test(live(text));
  assert.ok(wired(src));
  assert.equal(wired(src.replace(/^(\s*)(const bonds = settingsLogic\.bondsPrunePatch)/m, '$1// $2')), false, 'commenting the call out fails the check');
  assert.equal(wired(src.replace('if (bonds) await change(bonds);', '')), false, 'dropping the write fails it too');
});
