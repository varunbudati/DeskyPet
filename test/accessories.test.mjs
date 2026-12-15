import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACCESSORIES, normalizeAccessory, seasonalItem, accessoryFor, spec } from '../src/renderer/logic/accessories.mjs';
import { DEFAULTS, normalizeSettings } from '../src/renderer/logic/settings.mjs';
import { accessoryPatch } from '../src/renderer/app/status.mjs';
import { POSES, headOf, HAT_HIDDEN, LW, LH } from '../src/renderer/looks/pixel.mjs';

const day = (m, d) => new Date(2026, m - 1, d, 12);   // local noon

/* ---------- settings normalisation ---------- */

test('a cat\'s hat setting is kept when known; unknown or old values fall back to Auto (absent)', () => {
  const s = normalizeSettings({ cats: { molly: { accessory: 'santa' }, ciggy: { accessory: 'none' }, a: { accessory: 'crown' }, b: { accessory: 7 }, c: {}, d: { accessory: 'bow' }, e: { accessory: 'party' } } });
  assert.equal(s.cats.molly.accessory, 'santa');
  assert.equal(s.cats.ciggy.accessory, 'none');
  for (const id of 'abcde') assert.deepEqual(s.cats[id], {}, id);
});

test('the hat sits beside the collar and shown, and is carried by a patch', () => {
  const s = normalizeSettings({ cats: { molly: { collar: '#AA0000', shown: false, accessory: 'santa' } } });
  assert.deepEqual(s.cats.molly, { shown: false, collar: '#aa0000', accessory: 'santa' });
  assert.deepEqual(accessoryPatch(s, 'molly', 'none').cats.molly, { shown: false, collar: '#aa0000', accessory: 'none' });
  assert.deepEqual(accessoryPatch(s, 'molly', null).cats.molly, { shown: false, collar: '#aa0000' });   // back to Auto
});

test('seasonal hats default on; only a boolean changes it', () => {
  assert.equal(DEFAULTS.seasonal, true);
  assert.equal(normalizeSettings(undefined).seasonal, true);
  assert.equal(normalizeSettings({ seasonal: false }).seasonal, false);
  assert.equal(normalizeSettings({ seasonal: 'no' }).seasonal, true);
});

test('normalizeAccessory accepts exactly santa and none', () => {
  assert.deepEqual(ACCESSORIES, ['santa']);
  for (const a of ['santa', 'none']) assert.equal(normalizeAccessory(a), a);
  for (const bad of ['', 'SANTA', 'bow', 'party', 'glasses', 'bandana', null, undefined, {}, ['santa']]) assert.equal(normalizeAccessory(bad), undefined);
});

/* ---------- date -> seasonal hat (local time) ---------- */

test('the Santa hat is worn Dec 20 to 26 and not the days either side', () => {
  assert.equal(seasonalItem(day(12, 19)), null);
  for (const d of [20, 21, 24, 25, 26]) assert.equal(seasonalItem(day(12, d)).item, 'santa', `Dec ${d}`);
  assert.equal(seasonalItem(day(12, 27)), null);
});

test('no other date has a seasonal item', () => {
  for (const [m, d] of [[10, 31], [12, 15], [12, 31], [1, 1], [7, 4], [3, 3]]) assert.equal(seasonalItem(day(m, d)), null, `${m}/${d}`);
});

test('the same item is one shared object', () => {
  assert.equal(spec('santa'), spec('santa'));
  assert.equal(seasonalItem(day(12, 24)), spec('santa'));
});

test('accessoryFor: her own pick wins, none means bare, else the season (if seasonal hats are on)', () => {
  const xmas = day(12, 24), plain = day(3, 3);
  const s = normalizeSettings({ cats: { molly: { accessory: 'santa' }, ciggy: { accessory: 'none' }, pip: {} } });
  assert.equal(accessoryFor(s, 'molly', xmas).item, 'santa');
  assert.equal(accessoryFor(s, 'molly', plain).item, 'santa');   // a pick shows on any day
  assert.equal(accessoryFor(s, 'ciggy', xmas), null);
  assert.equal(accessoryFor(s, 'pip', xmas).item, 'santa');
  assert.equal(accessoryFor(s, 'unknown', xmas).item, 'santa');   // a cat with no entry at all
  assert.equal(accessoryFor(s, 'pip', plain), null);
  const off = normalizeSettings({ seasonal: false, cats: { molly: { accessory: 'santa' } } });
  assert.equal(accessoryFor(off, 'pip', xmas), null);
  assert.equal(accessoryFor(off, 'molly', xmas).item, 'santa');   // a pick still shows with seasonal off
  assert.equal(accessoryFor(undefined, 'x', plain), null);
});

/* ---------- the date changing while the app runs ---------- */
// The overlay asks accessoryFor each frame with the clock's current local time, so the hat comes
// and goes exactly when these instants cross. (Months are 0-based in Date.)

const at = (y, mo, d, h, mi, s) => new Date(y, mo - 1, d, h, mi, s);
const worn = (settings, when) => accessoryFor(settings, 'pip', when)?.item ?? null;

test('Dec 19 to Dec 20: the hat appears at midnight, not before', () => {
  const s = normalizeSettings({});
  assert.equal(worn(s, at(2026, 12, 19, 23, 59, 59)), null);
  assert.equal(worn(s, at(2026, 12, 20, 0, 0, 0)), 'santa');
});

test('Dec 26 to Dec 27: the hat stays to the last second of the 26th, then goes', () => {
  const s = normalizeSettings({});
  assert.equal(worn(s, at(2026, 12, 26, 23, 59, 59)), 'santa');
  assert.equal(worn(s, at(2026, 12, 27, 0, 0, 0)), null);
});

test('Dec 31 to Jan 1: no hat across the new year', () => {
  const s = normalizeSettings({});
  assert.equal(worn(s, at(2026, 12, 31, 23, 59, 59)), null);
  assert.equal(worn(s, at(2027, 1, 1, 0, 0, 0)), null);
});

test('a pick survives the date flipping; Auto follows it', () => {
  const picked = normalizeSettings({ cats: { pip: { accessory: 'santa' }, bare: { accessory: 'none' } } });
  const flips = [at(2026, 12, 19, 23, 59, 59), at(2026, 12, 20, 0, 0, 0), at(2026, 12, 27, 0, 0, 0)];
  assert.deepEqual(flips.map(t => accessoryFor(picked, 'pip', t).item), ['santa', 'santa', 'santa']);
  assert.deepEqual(flips.map(t => accessoryFor(picked, 'bare', t)), [null, null, null]);
  assert.deepEqual(flips.map(t => accessoryFor(picked, 'auto', t)?.item ?? null), [null, 'santa', null]);
});

test('the date is local, not UTC: a late-evening local time on Dec 26 still has the hat', () => {
  // 23:30 local on Dec 26 may already be Dec 27 in UTC (or still Dec 26 elsewhere); only local fields count.
  const t = at(2026, 12, 26, 23, 30, 0);
  assert.equal(seasonalItem(t).item, 'santa');
  assert.equal(seasonalItem(new Date(t.getTime() + 31 * 60 * 1000)), null);
});

test('the hat is not drawn in the poses where the head is at the top edge of the frame', () => {
  assert.deepEqual([...HAT_HIDDEN].sort(), ['climb', 'held']);
  for (const p of HAT_HIDDEN) assert.ok(POSES.includes(p));
});

/* ---------- pixel anchor per pose ---------- */

test('every pose has a head in the frame, with its crown above its centre', () => {
  for (const pose of POSES) for (const t of [0, .3, .7, 1.4]) {
    const h = headOf(pose, t);
    assert.ok(h.x > 8 && h.x < LW - 8, `${pose} x ${h.x}`);
    assert.ok(h.y > 0 && h.y < LH, `${pose} y ${h.y}`);
    assert.ok(h.top < h.y && h.y - h.top <= 8, `${pose} top`);
  }
});

test('the anchor follows the head: lower when she lies down, shifted when she sits, bobs while she walks', () => {
  assert.deepEqual([headOf('stand').x, headOf('stand').y], [45, 18]);
  assert.equal(headOf('stand').top, 10);
  assert.equal(headOf('sit').x, 40);
  assert.ok(headOf('loaf').y > headOf('stand').y);
  assert.ok(headOf('sleep').y > headOf('loaf').y);
  assert.equal(headOf('sleep').sleep, true);
  assert.equal(headOf('sleep').top, headOf('sleep').y - 7);   // a sleeping head's crown is a pixel lower
  assert.equal(headOf('held').x, 32);
  assert.ok(headOf('climb').y < headOf('stand').y);
  const ys = new Set([0, 1 / 8, 2 / 8, 3 / 8].map(t => headOf('walk', t + .001).y));
  assert.equal(ys.size, 2, 'walk bobs the head by one pixel');
});

/* ---------- the 3D wear path (no WebGL needed: meshes and materials are plain objects) ---------- */

import * as THREE from '../src/renderer/vendor/three/three.module.js';
import { wear } from '../src/renderer/looks/model.mjs';

test('wear: Auto -> None -> Santa builds and frees the hat once each; the same item changes nothing', () => {
  const head = new THREE.Object3D();
  const inst = { head, skeletons: new Set(), accKey: '', accGroup: null };
  const disposed = [];
  const santa = spec('santa');
  wear(inst, null);
  assert.equal(inst.accGroup, null);
  wear(inst, santa);
  const first = inst.accGroup, parts = [];
  assert.ok(first && head.children.includes(first));
  first.traverse(o => { if (o.isMesh) for (const x of [o.geometry, o.material]) { parts.push(x); const d = x.dispose.bind(x); x.dispose = () => { disposed.push(x); d(); }; } });
  for (let i = 0; i < 5; i++) wear(inst, santa);   // e.g. a collar-colour drag: the same item each frame
  assert.equal(inst.accGroup, first, 'the hat object was replaced');
  assert.equal(disposed.length, 0, 'something was freed while the hat stayed');
  wear(inst, null);
  assert.equal(inst.accGroup, null);
  assert.equal(head.children.length, 0);
  assert.equal(disposed.length, parts.length, 'every geometry and material is freed once');
  assert.deepEqual(new Set(disposed), new Set(parts));
  wear(inst, null);
  assert.equal(disposed.length, parts.length, 'freed again');
  wear(inst, santa);
  assert.notEqual(inst.accGroup, first);
  assert.equal(head.children.length, 1);
});
