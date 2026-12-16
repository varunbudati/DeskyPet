import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createExtras, EXTRA_NAMES } from '../src/renderer/extras/index.mjs';
import { mountBehaviours, BEHAVIOUR_SWITCHES, FOCUS_FIELD, boxVisible, rowValue, rowPatch, readyRows } from '../src/renderer/app/behaviours.mjs';
import { PART_FACTORIES, PART_NAMES, MOD_SOURCES } from '../src/renderer/logic/parts/index.mjs';
import { readFileSync } from 'node:fs';

const tick = () => new Promise(r => setTimeout(r, 0));

test('extras: the bird, the bed, the focus ring and the laser dot are installed, and there is no hit hook at all', () => {
  assert.deepEqual([...EXTRA_NAMES], ['bird', 'bed', 'ring', 'laser', 'treat']);   // a feature task appends its name when it adds its extras/<name>.mjs
  const x = createExtras({}, []);
  x.draw({}, {}); x.dispose();
  const src = readFileSync(new URL('../src/renderer/extras/index.mjs', import.meta.url), 'utf8');
  assert.ok(!/\.hit\b|hitTest/.test(src.replace(/\/\/.*$/gm, '')), 'no hit path in the extras seam');
});

test('extras: loads a named module, draws after cats, drops one that throws, disposes', async () => {
  const log = [];
  const mods = {
    good: { create: () => ({ draw: (f, v) => log.push(['good', f.n, v.k]), dispose: () => log.push('good-dispose') }) },
    bad: { create: () => ({ draw: () => { throw new Error('boom'); }, dispose: () => log.push('bad-dispose') }) },
    empty: {},
  };
  const x = createExtras({}, ['good', 'bad', 'empty', 'missing'], n => (mods[n] ? Promise.resolve(mods[n]) : Promise.reject(new Error('no'))));
  await tick(); await tick();
  assert.equal(x.count, 2);
  x.draw({ n: 1 }, { k: 'v' });
  assert.equal(x.count, 1, 'the throwing extra is dropped');
  x.draw({ n: 2 }, { k: 'v' });
  assert.deepEqual(log, [['good', 1, 'v'], 'bad-dispose', ['good', 2, 'v']]);
  x.dispose();
  assert.ok(log.includes('good-dispose'));
});

test('parts: the registry names ten parts; the stubs are absent, installed parts are real', () => {
  assert.deepEqual([...PART_NAMES], ['friends', 'personality', 'presence', 'windowplay', 'bed', 'diary', 'laser', 'focus', 'bird', 'treat']);
  assert.equal(PART_FACTORIES.length, 10);
  const installed = new Set(['presence', 'friends', 'personality', 'bird', 'diary', 'windowplay', 'bed', 'focus', 'laser', 'treat']);   // a feature task adds its part's name here when it replaces its stub
  PART_FACTORIES.forEach((f, i) => {
    if (PART_NAMES[i] === 'personality') assert.deepEqual(Object.keys(f({ random: () => () => 0.5 })).sort(), ['cursor', 'decide', 'mods', 'tick']);
    else if (!installed.has(PART_NAMES[i])) assert.equal(f({}), null, PART_NAMES[i]);
  });
  assert.deepEqual(MOD_SOURCES, []);
});

test('behaviours box: a data list; hidden until a row is ready; bed row writes on and keeps x', () => {
  assert.deepEqual(BEHAVIOUR_SWITCHES.map(r => r.key), ['friendship', 'dayPresence', 'birds', 'diary', 'bed']);
  for (const r of BEHAVIOUR_SWITCHES) { assert.ok(r.label && r.hint, r.key); assert.equal(typeof r.ready, 'boolean', r.key); }   // each feature task flips its own row (day and presence is ready)
  assert.equal(FOCUS_FIELD.ready, true);   // focus-companion
  const none = BEHAVIOUR_SWITCHES.map(r => ({ ...r, ready: false })), noFocus = { ...FOCUS_FIELD, ready: false };
  assert.equal(boxVisible(none, noFocus), false);
  assert.equal(mountBehaviours({}, { rows: none, focus: noFocus }), null, 'nothing is built while nothing is installed');
  const bed = BEHAVIOUR_SWITCHES.find(r => r.key === 'bed');
  assert.equal(rowValue(bed, { bed: { on: true, x: 5 } }), true);
  assert.deepEqual(rowPatch(bed, { bed: { on: false, x: 640 } }, true), { bed: { on: true, x: 640 } });
  const diary = BEHAVIOUR_SWITCHES.find(r => r.key === 'diary');
  assert.deepEqual(rowPatch(diary, {}, false), { diary: false });
  assert.equal(rowValue(diary, { diary: true }), true);
  const rows = BEHAVIOUR_SWITCHES.map(r => ({ ...r, ready: r.key === 'birds' }));
  assert.deepEqual(readyRows(rows).map(r => r.key), ['birds']);
  assert.equal(boxVisible(rows), true);
  assert.equal(boxVisible(BEHAVIOUR_SWITCHES, { ...FOCUS_FIELD, ready: true }), true);
});

test('cat page and settings page carry the new mount points, as one line each', () => {
  const cat = readFileSync(new URL('../src/renderer/app/pages/cat.mjs', import.meta.url), 'utf8');
  for (const m of ['friend-line', 'personality-box', 'diary-box']) assert.ok(cat.includes(`./${m}.mjs`), m);
  const settings = readFileSync(new URL('../src/renderer/app/pages/settings.mjs', import.meta.url), 'utf8');
  assert.ok(settings.includes('mountBehaviours(app)'));
  for (const m of ['friend-line', 'diary-box']) {
    const src = readFileSync(new URL(`../src/renderer/app/pages/${m}.mjs`, import.meta.url), 'utf8');
    assert.ok(/export function mount\(\{/.test(src), m + ' is installed (friends, diary), not the no-op');
  }
});
