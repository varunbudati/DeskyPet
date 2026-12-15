import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACCESSORIES, ACCESSORY_NAMES, DEFAULT_BANDANA, normalizeAccessory, seasonalItem, accessoryFor, spec } from '../src/renderer/logic/accessories.mjs';
import { DEFAULTS, normalizeSettings } from '../src/renderer/logic/settings.mjs';
import { accessoryPatch } from '../src/renderer/app/status.mjs';
import { POSES, headOf, HAT_HIDDEN, hiddenIn, LW, LH } from '../src/renderer/looks/pixel.mjs';

const day = (m, d) => new Date(2026, m - 1, d, 12);   // local noon

/* ---------- settings normalisation ---------- */

test('a cat\'s hat setting is kept when known; unknown or old values fall back to Auto (absent)', () => {
  const s = normalizeSettings({ cats: { molly: { accessory: 'santa' }, ciggy: { accessory: 'none' }, a: { accessory: 'crown' }, b: { accessory: 7 }, c: {}, d: { accessory: 'pumpkin' }, e: { accessory: 'Bow' }, f: { accessory: 'bow' }, g: { accessory: 'glasses' } } });
  assert.equal(s.cats.molly.accessory, 'santa');
  assert.equal(s.cats.ciggy.accessory, 'none');
  for (const id of 'abcde') assert.deepEqual(s.cats[id], {}, id);
  assert.equal(s.cats.f.accessory, 'bow');
  assert.equal(s.cats.g.accessory, 'glasses');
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

test('normalizeAccessory keeps the five items and none, and drops anything else', () => {
  assert.deepEqual(ACCESSORIES, ['santa', 'party', 'bow', 'bandana', 'glasses']);
  for (const a of ACCESSORIES) assert.ok(ACCESSORY_NAMES[a], a);
  for (const a of [...ACCESSORIES, 'none']) assert.equal(normalizeAccessory(a), a);
  for (const bad of ['', 'SANTA', 'crown', 'pumpkin', null, undefined, {}, ['santa']]) assert.equal(normalizeAccessory(bad), undefined);
});

/* ---------- date -> seasonal hat (local time) ---------- */

test('the Santa hat is worn Dec 20 to 26 and not the days either side', () => {
  assert.equal(seasonalItem(day(12, 19)), null);
  for (const d of [20, 21, 24, 25, 26]) assert.equal(seasonalItem(day(12, d)).item, 'santa', `Dec ${d}`);
  assert.equal(seasonalItem(day(12, 27)), null);
});

test('the party hat is worn on Dec 31 only', () => {
  assert.equal(seasonalItem(day(12, 30)), null);
  assert.equal(seasonalItem(day(12, 31)).item, 'party');
  assert.equal(seasonalItem(day(1, 1)), null);
});

test('no other date has a seasonal item (no Halloween bandana)', () => {
  for (const [m, d] of [[10, 25], [10, 28], [10, 31], [11, 1], [12, 15], [1, 1], [7, 4], [3, 3]]) assert.equal(seasonalItem(day(m, d)), null, `${m}/${d}`);
});

test('spec: one frozen object per (item, colour), keyed item or item:colour', () => {
  assert.equal(spec('santa'), spec('santa'));
  assert.equal(seasonalItem(day(12, 24)), spec('santa'));
  assert.equal(seasonalItem(day(12, 31)), spec('party'));
  assert.notEqual(spec('bandana', '#112233'), spec('bandana'));
  assert.equal(spec('bandana', '#112233'), spec('bandana', '#112233'));
  assert.equal(spec('bandana').key, 'bandana');
  assert.equal(spec('bandana', '#112233').key, 'bandana:#112233');
  assert.ok(Object.isFrozen(spec('bow')));
  assert.match(DEFAULT_BANDANA, /^#[0-9a-f]{6}$/);
});

test('accessoryFor: every item can be picked on any day', () => {
  for (const a of ACCESSORIES) {
    const s = normalizeSettings({ cats: { pip: { accessory: a } } });
    assert.equal(accessoryFor(s, 'pip', day(6, 15)).item, a);
  }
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

test('Dec 30 to Jan 1: the party hat comes at midnight on the 31st and goes at the new year', () => {
  const s = normalizeSettings({});
  assert.equal(worn(s, at(2026, 12, 30, 23, 59, 59)), null);
  assert.equal(worn(s, at(2026, 12, 31, 0, 0, 0)), 'party');
  assert.equal(worn(s, at(2026, 12, 31, 23, 59, 59)), 'party');
  assert.equal(worn(s, at(2027, 1, 1, 0, 0, 0)), null);
});

test('seasonal off: no party hat on Dec 31 either, but a pick still shows', () => {
  const off = normalizeSettings({ seasonal: false, cats: { a: { accessory: 'bow' } } });
  assert.equal(worn(off, at(2026, 12, 31, 12, 0, 0)), null);
  assert.equal(accessoryFor(off, 'a', at(2026, 12, 31, 12, 0, 0)).item, 'bow');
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

test('the hats are not drawn in the poses where the head is at the top edge of the frame', () => {
  assert.deepEqual([...HAT_HIDDEN].sort(), ['climb', 'held']);
  for (const p of HAT_HIDDEN) assert.ok(POSES.includes(p));
  for (const item of ['santa', 'party']) for (const p of POSES) assert.equal(hiddenIn(item, p), HAT_HIDDEN.has(p), `${item} ${p}`);
});

test('hiddenIn only names real poses and items', () => {
  for (const item of ACCESSORIES) for (const p of POSES) assert.equal(typeof hiddenIn(item, p), 'boolean');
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
import { wear, buildAccessory, hiddenIn3d, extraFor } from '../src/renderer/looks/model.mjs';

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

test('wear: the key is the item alone, except the bandana, which also has its colour', () => {
  for (const item of ACCESSORIES) {
    const head = new THREE.Object3D(), inst = { head, skeletons: new Set(), accKey: '', accGroup: null };
    wear(inst, spec(item), '#112233');
    const first = inst.accGroup;
    assert.ok(first, item);
    wear(inst, spec(item), '#112233');
    assert.equal(inst.accGroup, first, `${item} rebuilt for the same colour`);
    wear(inst, spec(item), '#445566');   // a collar-colour change
    if (item === 'bandana') assert.notEqual(inst.accGroup, first, 'the bandana did not follow the collar');
    else assert.equal(inst.accGroup, first, `${item} rebuilt on a collar change`);
  }
});

test('wear: every item frees all its geometry and materials when taken off or replaced', () => {
  for (const item of ACCESSORIES) {
    const head = new THREE.Object3D(), inst = { head, skeletons: new Set(), accKey: '', accGroup: null };
    wear(inst, spec(item), '#112233');
    const parts = new Set(), freed = [];
    let meshes = 0;
    inst.accGroup.traverse(o => { if (o.isMesh) { meshes++; for (const x of [o.geometry, o.material]) { parts.add(x); const d = x.dispose.bind(x); x.dispose = () => { freed.push(x); d(); }; } } });
    assert.ok(meshes >= 1, item);
    wear(inst, null);
    assert.equal(head.children.length, 0, item);
    assert.deepEqual(new Set(freed), parts, `${item}: something was not freed`);
    assert.equal(freed.length, parts.size, `${item}: freed twice`);
  }
});

test('buildAccessory: each item is at least one mesh; an unknown item is an empty group', () => {
  for (const item of ACCESSORIES) { let n = 0; buildAccessory(item, '#123456').traverse(o => { if (o.isMesh) n++; }); assert.ok(n >= 1, item); }
  let n = 0; buildAccessory('nope').traverse(o => { if (o.isMesh) n++; }); assert.equal(n, 0);
});

test('3D look: only the scruff-carried pose drops the hats; the other items stay', () => {
  for (const item of ['santa', 'party']) { assert.equal(hiddenIn3d(item, 'held'), true, item); for (const p of POSES.filter(q => q !== 'held')) assert.equal(hiddenIn3d(item, p), false, `${item} ${p}`); }
  for (const item of ['bow', 'bandana', 'glasses']) for (const p of POSES) assert.equal(hiddenIn3d(item, p), false, `${item} ${p}`);
});

test('3D look: extraFor returns the same object every call (no per-frame allocation)', () => {
  for (const p of POSES) for (const item of [null, ...ACCESSORIES]) { const a = item && spec(item); assert.equal(extraFor(p, a), extraFor(p, a), `${item} ${p}`); }
});

test('3D look: a bare cat keeps her exact frame; a worn item adds rows only where it needs them', () => {
  for (const p of POSES) assert.deepEqual(extraFor(p, null), extraFor(p, undefined), p);
  assert.deepEqual(extraFor('stand', null), { up: 0, down: 0 });
  assert.deepEqual(extraFor('climb', null), { up: 8, down: 0 });
  assert.deepEqual(extraFor('held', null), { up: 0, down: 5 });
  for (const p of ['fall', 'pet']) assert.ok(extraFor(p, spec('santa')).up > 0, `santa ${p}`);
  for (const p of ['bellyroll', 'stretch']) assert.ok(extraFor(p, spec('santa')).down > 0, `santa ${p}`);
  assert.ok(extraFor('pet', spec('party')).up > 0);
  assert.deepEqual(extraFor('pet', spec('glasses')), { up: 0, down: 0 });
  assert.deepEqual(extraFor('climb', spec('bow')), { up: 8, down: 0 });
  for (const p of POSES) for (const item of ACCESSORIES) { const b = extraFor(p, null), w = extraFor(p, spec(item)); assert.ok(w.up >= b.up && w.down >= b.down, `${item} ${p} shrank the frame`); }
});
