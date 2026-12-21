import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';
import { metrics } from '../src/renderer/logic/metrics.mjs';
import { invariants } from '../src/renderer/logic/engage.mjs';
import { create as createCatfacts } from '../src/renderer/logic/parts/catfacts.mjs';
import { create as createSurprises } from '../src/renderer/logic/parts/surprises.mjs';
import { create as createFocus } from '../src/renderer/logic/parts/focus.mjs';
import { FACTS, FACT_LIMITS, FACT_GAP, FACT_SHOW, FACT_FADE, FACT_RETRY, MAX_GAP, wrapCount, factDelay, createFactBag, bubbleMetrics, bubbleHeight, placeBubble } from '../src/renderer/logic/catfacts.mjs';

test('catfacts: the list is 60-100 distinct, short, plain facts that fit the bubble', () => {
  assert.ok(FACTS.length >= FACT_LIMITS.min && FACTS.length <= FACT_LIMITS.max);
  assert.ok(Object.isFrozen(FACTS));
  assert.equal(new Set(FACTS.map(f => f.toLowerCase())).size, FACTS.length, 'no duplicates');
  for (const f of FACTS) {
    assert.equal(typeof f, 'string');
    assert.equal(f, f.trim()); assert.ok(!/\s{2}/.test(f), f);
    assert.ok(f.length >= 20 && f.length <= FACT_LIMITS.maxChars, `${f.length}: ${f}`);
    assert.ok(/[.!]$/.test(f), 'a sentence: ' + f);
    assert.ok(wrapCount(f, FACT_LIMITS.lineChars) <= FACT_LIMITS.maxLines, 'four lines at most: ' + f);
    assert.ok(!/[\u0000-\u001f<>]/.test(f), 'plain text: ' + f);
  }
});

test('catfacts: no medical, feeding or training advice, no absolutes', () => {
  const advice = /\b(vet|vets|veterinar\w*|medic\w*|medicine|dose|dosage|diagnos\w*|treat(ment)?|cure\w*|disease\w*|illness|sick|toxic|poison\w*|feed\w*|diet|food|milk|chocolate|should|must|ought|need to|never|always|guarantee\w*)\b/i;
  for (const f of FACTS) assert.ok(!advice.test(f), 'advice or absolute: ' + f);
});

test('catfacts: wrapCount wraps greedily by word', () => {
  assert.equal(wrapCount('', 26), 1);
  assert.equal(wrapCount('one two three', 26), 1);
  assert.equal(wrapCount('aaaaaaaaaaaaaaaaaaaaaaaaaa bbb', 26), 2);       // 26 + 1 + 3 > 26
  assert.equal(wrapCount('a '.repeat(13).trim(), 26), 1);                  // exactly 25 chars
  assert.equal(wrapCount('x'.repeat(60), 26), 1);                           // one long word is one line
});

test('catfacts: the wait is 1-2 hours of allowed time', () => {
  assert.deepEqual([...FACT_GAP], [3600, 7200]);
  assert.equal(factDelay(() => 0), 3600);
  assert.equal(factDelay(() => 0.5), 5400);
  assert.ok(factDelay(() => 0.999999) < 7200 + 1e-6);
  assert.deepEqual([FACT_SHOW, FACT_FADE, FACT_RETRY, MAX_GAP], [8, 0.3, 60, 30]);
});

test('catfacts: the bag deals every fact once per pass and never repeats across a pass boundary', () => {
  let a = 1; const rng = () => ((a = (a * 16807) % 2147483647) / 2147483647);
  const bag = createFactBag(rng, 7);
  const seq = Array.from({ length: 7 * 40 }, () => bag.next());
  for (let p = 0; p < 40; p++) assert.deepEqual([...seq.slice(p * 7, p * 7 + 7)].sort(), [0, 1, 2, 3, 4, 5, 6], 'pass ' + p);
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], 'repeat at ' + i);
  const one = createFactBag(rng, 1);
  assert.deepEqual([one.next(), one.next(), one.next()], [0, 0, 0]);
});

test('catfacts: bubble metrics per size, a fixed width, an unknown size is M', () => {
  assert.deepEqual(bubbleMetrics('S'), { font: 12, line: 16, pad: 7, border: 2, tail: 7, width: 205, maxHeight: 89, gap: 4 });
  assert.deepEqual(bubbleMetrics('M'), { font: 14, line: 19, pad: 8, border: 2, tail: 7, width: 238, maxHeight: 103, gap: 4 });
  assert.deepEqual(bubbleMetrics('L'), { font: 16, line: 21, pad: 9, border: 2, tail: 7, width: 272, maxHeight: 113, gap: 4 });
  assert.deepEqual(bubbleMetrics('XL'), bubbleMetrics('M'));
});

const rectOf = (p, m) => ({ l: p.left, r: p.left + m.width, t: p.bottom - m.maxHeight, b: p.bottom });
test('catfacts: placeBubble sits above the head, centred, and stays inside every work area', () => {
  const m = bubbleMetrics('M');
  const areas = { bottom: { x: 0, y: 0, width: 1920, height: 1040 }, top: { x: 0, y: 40, width: 1920, height: 1040 }, left: { x: 48, y: 0, width: 1872, height: 1080 }, right: { x: 0, y: 0, width: 1872, height: 1080 } };
  for (const [name, area] of Object.entries(areas)) {
    for (const x of [area.x + 2, area.x + 100, 900, area.x + area.width - 100, area.x + area.width - 2]) {
      const headTop = area.y + area.height - 60;
      const p = placeBubble({ x, headTop, width: m.width, height: m.maxHeight, area, gap: m.gap });
      assert.ok(p, `${name} x=${x}`);
      const r = rectOf(p, m);
      assert.ok(r.l >= area.x + 4 && r.r <= area.x + area.width - 4 && r.t >= area.y + 4 && r.b <= area.y + area.height - 4, `${name} x=${x} inside`);
      assert.ok(p.bottom <= headTop - m.gap + 1e-9, 'above her head');
      assert.ok(p.tailX >= 12 && p.tailX <= m.width - 12, 'the tail stays on the bubble');
    }
  }
  const mid = placeBubble({ x: 900, headTop: 500, width: 238, height: 103, area: areas.bottom, gap: 4 });
  assert.deepEqual(mid, { left: 781, bottom: 496, tailX: 119 });
});

test('catfacts: placeBubble refuses when there is no room above the head', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.equal(placeBubble({ x: 900, headTop: 100, width: 238, height: 103, area, gap: 4 }), null);   // 100 - 4 - 103 < 4
  assert.notEqual(placeBubble({ x: 900, headTop: 111, width: 238, height: 103, area, gap: 4 }), null); // 111 - 4 - 103 = 4
  assert.equal(placeBubble({ x: 900, headTop: 500, width: 2000, height: 103, area, gap: 4 }), null);   // wider than the area
  assert.equal(placeBubble({ x: NaN, headTop: 500, width: 238, height: 103, area, gap: 4 }), null);
});

/* ---------- the part ---------- */
const starters = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1440 } };
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function park(brain, id, display, x) {
  const c = brain.cats.get(id), f = brain.world.floors.find(f => f.id === display);
  Object.assign(c, { x, y: f.y, surface: { type: 'floor', id: f.id }, state: 'sit', dur: 9999, t0: 0, data: {}, eng: null });
  return c;
}
// `api.offer('surprise')` is published by the real surprises part; one extra factory captures the api so a test can hold the slot.
function rig({ settings = {}, seed = 7, displays = [A, B], windows = [], withPart = true } = {}) {
  let clock = 100, api = null;
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1), partRandom: seeded(seed + 2), cats: starters,
    partFactories: withPart ? [createFocus, createSurprises, a => { api = a; return null; }, createCatfacts] : [] });
  brain.setSettings({ activity: 'normal', surprises: true, ...settings });
  brain.setWorld({ windows, displays });
  let frame = null;
  const run = (s, step = 0.05, each) => { for (let t = 0; t < s - 1e-9; t += step) { clock += step; frame = brain.tick(); if (each) each(frame); } return frame; };
  const r = { brain, api: () => api, run, part: () => brain.part('catfact'), now: () => clock, frame: () => frame };
  for (const [id, x] of [['ciggy', 300], ['molly', 600]]) park(brain, id, 1, x);
  return r;
}
const M = bubbleMetrics('M');

test('catfact: call() shows one fact above a free cat, inside the work area, and engages nobody', () => {
  const r = rig();
  assert.equal(r.part().call(), true);
  const f = r.run(0.1).fact;
  assert.ok(f);
  assert.equal(f.text, FACTS[r.part().fact.index]);
  assert.deepEqual(f.owner, { x: 0, y: 0 });
  assert.equal(f.display, 1); assert.equal(f.leaving, false);
  const c = r.brain.cats.get(r.part().fact.id);
  const st = r.brain.settings, top = metrics(st.look, c.def, c.state, st.size, c.pick, 1).anchorY;   // the sprite frame's top: her ears and any hat are inside it
  assert.ok(f.bottom <= c.y - top - M.gap, `above the top of her sprite (${f.bottom} vs ${c.y - top})`);
  assert.ok(top >= 40 * 2, 'the frame is the full 45 rows, not the 34-row body height');
  assert.ok(f.left >= A.work.x + 4 && f.left + M.width <= A.work.x + A.work.width - 4 && f.bottom - M.maxHeight >= 4);
  for (const k of r.brain.cats.values()) assert.equal(k.eng, null);
  assert.deepEqual(invariants(r.brain.cats, {}), []);
});

test('catfact: shows 8 s, fades 0.3 s, then the slot is free for the next', () => {
  const r = rig();
  r.part().call();
  assert.equal(r.run(7.9).fact.leaving, false);
  assert.equal(r.run(0.2).fact.leaving, true);
  const f = r.run(0.4);
  assert.ok(!('fact' in f)); assert.equal(r.part().fact, null);
  assert.equal(r.api().offer('surprise').holder(), null);
  r.run(301);
  assert.equal(r.part().call(), true);
});

test('catfact: three consecutive facts are three distinct texts', () => {
  const r = rig(), seen = new Set();
  for (let i = 0; i < 3; i++) { assert.equal(r.part().call(), true, 'call ' + i); seen.add(r.part().fact.text); r.run(9); r.run(301, 1); }
  assert.equal(seen.size, 3);
});

const CONDITIONS = {
  surprisesOff: r => r.brain.setSettings({ ...r.brain.settings, surprises: false }),
  paused: r => r.brain.setSettings({ ...r.brain.settings, paused: true }),
  quiet: r => r.brain.toggleQuiet(),
  focus: r => r.brain.startFocus(25),
  reduce: r => r.brain.setReduceMotion(true),
  away: r => r.brain.setAway(true, { instant: true }),
  covered: r => r.brain.setWorld({ windows: [], displays: [{ ...A, covered: true }, B] }),
};
test('catfact: with a gate closed no fact starts, none shows, and the wait stands still', () => {
  const cases = { ...CONDITIONS,
    held: r => { for (const c of r.brain.cats.values()) c.state = 'held'; },
    asleep: r => { for (const c of r.brain.cats.values()) Object.assign(c, { state: 'sleep', dur: 9999, data: {} }); },
    slotTaken: r => { r.api().offer('surprise').claim('santa', r.now()); } };
  for (const [name, apply] of Object.entries(cases)) {
    const r = rig();
    r.run(1);
    const before = r.part().nextIn;
    assert.ok(before > 3500, 'a wait is running');
    apply(r);
    assert.equal(r.part().call(), false, name);
    let shown = false;
    r.run(10, 0.5, f => { if ('fact' in f) shown = true; });
    assert.equal(shown, false, name);
    if (['held', 'asleep', 'slotTaken'].includes(name)) continue;   // these leave the gate open: the wait still counts down
    const n0 = r.part().nextIn;
    r.run(600, 1);
    assert.equal(r.part().nextIn, n0, name + ': the wait stands still');
  }
  const r = rig(); r.api().offer('surprise').claim('santa', r.now());
  assert.equal(r.part().call(), false);
  r.api().offer('surprise').release('santa', r.now()); r.run(300.5, 0.5);
  assert.equal(r.part().call(), true);
});

test('catfact: each condition that closes while a fact shows removes it within a tick and frees the slot', () => {
  const cases = { ...CONDITIONS,
    asleep: r => Object.assign(r.brain.cats.get(r.part().fact.id), { state: 'sleep', dur: 9999, data: {} }),
    held: r => { r.brain.cats.get(r.part().fact.id).state = 'held'; },
    engaged: r => { r.brain.cats.get(r.part().fact.id).eng = { kind: 'bed', t0: 0, partner: null, max: Infinity }; } };
  for (const [name, apply] of Object.entries(cases)) {
    const r = rig();
    assert.equal(r.part().call(), true, name);
    r.run(1);
    apply(r);
    const f = r.run(0.3);
    assert.ok(!('fact' in f), name);
    assert.equal(r.part().fact, null, name);
    assert.equal(r.api().offer('surprise').holder(), null, name);
  }
});

test('catfact: only an awake, free cat speaks', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = rig({ seed });
    Object.assign(r.brain.cats.get('molly'), { state: 'sleep', dur: 9999, data: {} });
    assert.equal(r.part().call(), true);
    assert.equal(r.part().fact.id, 'ciggy');
  }
  const r = rig();
  Object.assign(r.brain.cats.get('molly'), { state: 'sleep', dur: 9999, data: {} });
  assert.equal(r.part().call({ id: 'molly' }), false);
  r.brain.cats.get('ciggy').eng = { kind: 'idlesleep', t0: 0, partner: null, max: Infinity };
  assert.equal(r.part().call({ id: 'ciggy' }), false);
});

test('catfact: a cat with no room above her is refused and the scheduled attempt retries in 60 s', () => {
  const r = rig({ windows: [{ id: 11, left: 300, top: 60, right: 900, bottom: 400 }] });
  const c = r.brain.cats.get('ciggy'), mo = r.brain.cats.get('molly');
  Object.assign(mo, { state: 'sleep', dur: 9999, data: {} });
  Object.assign(c, { x: 500, y: 60, surface: { type: 'ledge', id: 11, offset: 200 }, state: 'sit', dur: 9999, data: {}, eng: null });
  assert.equal(r.part().call({ id: 'ciggy' }), false);
  assert.equal(r.part().call(), false);
  r.run(1);
  const wait = r.part().nextIn;
  r.run(wait + 1, 1);
  assert.ok(r.part().nextIn > 55 && r.part().nextIn <= 60, 'retry in 60: ' + r.part().nextIn);
});

test('catfact: the room check uses the real height of the chosen fact (R3)', () => {
  const r = rig();
  const c = r.brain.cats.get('ciggy'), st = r.brain.settings;
  Object.assign(r.brain.cats.get('molly'), { state: 'sleep', dur: 9999, data: {} });
  const top = metrics(st.look, c.def, c.state, st.size, c.pick, 1).anchorY;
  c.y = A.work.y + 100 + top;   // her frame top is 100 DIP below the top of the work area: room for 2 lines and the spare line, not for 4
  assert.equal(wrapCount(FACTS[18], FACT_LIMITS.lineChars), 2);
  assert.equal(wrapCount(FACTS[0], FACT_LIMITS.lineChars), 4);
  assert.equal(r.part().call({ id: 'ciggy', index: 0 }), false, 'four lines do not fit');
  assert.equal(r.part().call({ id: 'ciggy', index: 18 }), true, 'two lines fit');
  const f = r.run(0.1).fact;
  assert.ok(f && f.text === FACTS[18]);
  assert.ok(f.bottom - bubbleHeight('M', FACTS[18], true) >= A.work.y + 4);
});

test('catfact: the bubble text is clipped to four lines (T10-m2)', async () => {
  const { renderBubble } = await import('../src/renderer/extras/catfact.mjs');
  const el = { style: {}, children: [{ style: {}, textContent: '' }, { style: {} }] };
  renderBubble(el, { text: 'x', look: 'smooth', size: 'M' });
  assert.equal(el.children[0].style.maxHeight, 4 * bubbleMetrics('M').line + 'px');
  assert.equal(el.children[0].style.overflow, 'hidden');
  assert.equal(el.style.overflow, undefined, 'the root is not clipped, so the tail shows');
});

test('catfact: the bubble follows her, clamps at the edge and stays within 120 px of her', () => {
  const r = rig();
  r.part().call({ id: 'ciggy' });
  const c = r.brain.cats.get('ciggy'), a = r.run(0.1).fact;
  c.x += 200;
  const b = r.run(0.05).fact;
  assert.ok(Math.abs(b.left - a.left - 200) <= 1);
  assert.equal(b.x, c.x);
  assert.ok(Math.hypot(b.x - c.x, b.bottom - c.y) <= 45 * 3 + M.gap + 1);   // her frame top (45 rows at size M) plus the gap
  c.x = A.work.x + 5;
  assert.equal(r.run(0.05).fact.left, A.work.x + 4);
});

test('catfact: the wait is drawn on the first allowed tick, stands still while paused, and a refusal retries in 60 s', () => {
  const r = rig();
  assert.equal(r.part().nextIn, null);
  r.run(1, 1);
  assert.ok(r.part().nextIn >= 3570 && r.part().nextIn <= 7200);
  let at = null;
  r.run(7300, 1, f => { if (at === null && 'fact' in f) at = r.now(); });
  assert.ok(at !== null && at - 100 >= 3570 && at - 100 <= 7260, 'first fact at ' + (at - 100));
  const r2 = rig();
  r2.run(1, 1);
  r2.part().call(); r2.run(9, 1); // a fact now and then
  const w = r2.part().nextIn;
  r2.brain.setSettings({ ...r2.brain.settings, paused: true });
  r2.run(3 * 3600, 30);
  assert.equal(r2.part().nextIn, w);
  const r3 = rig();
  r3.run(1, 1);
  for (const c of r3.brain.cats.values()) Object.assign(c, { state: 'sleep', dur: 9999, data: {} });
  r3.run(r3.part().nextIn + 1, 1);
  assert.ok(r3.part().nextIn > 50 && r3.part().nextIn <= 60);
});

test('catfact: no moving or activities hook, nothing in the frame between facts', () => {
  const r = rig();
  assert.equal(r.part().moving, undefined); assert.equal(r.part().activities, undefined);
  const base = rig({ withPart: false });
  const rates = []; r.run(5, 0.05, f => rates.push(f.rate));
  const rates0 = []; base.run(5, 0.05, f => rates0.push(f.rate));
  assert.deepEqual(rates, rates0);
  let shown = 0;
  r.run(600, 1, f => { if ('fact' in f) shown++; });
  assert.equal(shown, 0);
});

test('catfact: Surprise me shows a fact right after another surprise ended (the 300 s gap does not hold it back)', () => {
  const r = rig(); r.run(1, 1);
  const o = r.api().offer('surprise'); assert.equal(o.claim('star', r.now()), true); o.release('star', r.now()); r.run(10, 1);
  assert.equal(o.claim('catfact', r.now()), false, 'a plain claim inside the gap is refused (the scheduled fact waits)');
  assert.deepEqual(r.brain.part('surprise').choices().filter(k => k === 'catfact'), ['catfact']);
  let got = false;
  for (let i = 0; i < 8 && !got; i++) { const q = rig({ seed: 20 + i }); q.run(1, 1); const oq = q.api().offer('surprise'); oq.claim('star', q.now()); oq.release('star', q.now()); q.run(10, 1); if (q.brain.part('surprise').surpriseNow() === 'catfact') { got = true; assert.ok(q.part().fact); } }
  assert.ok(got, 'a fact shows on demand inside the gap');
});

test("catfact: it joins the tray's Surprise me through register(), and start() shows one fact without resetting the schedule", () => {
  const r2 = rig();
  r2.run(1, 1);
  const w2 = r2.part().nextIn;
  assert.deepEqual(r2.brain.part('surprise').choices().filter(k => k === 'catfact'), ['catfact']);
  assert.equal(r2.brain.part('surprise').surpriseNow(), 'catfact');
  assert.ok(r2.part().fact, 'a fact shows at once');
  assert.equal(r2.part().nextIn, w2, 'the scheduled wait is untouched');
  assert.deepEqual(r2.brain.part('surprise').choices(), [], 'one at a time');
  r2.run(9, 1);
  assert.equal(r2.part().fact, null, 'it ended after its 8 s');
  let at = null;
  r2.run(w2 + 2, 1, f => { if (at === null && 'fact' in f) at = r2.now(); });
  assert.ok(at !== null, 'the scheduled fact still comes');
});

test('catfact: the part and the logic are pure (no DOM, timers, fetch or Math.random)', () => {
  for (const f of ['../src/renderer/logic/parts/catfacts.mjs', '../src/renderer/logic/catfacts.mjs']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/document|window\.|canvas|setTimeout|setInterval|requestAnimationFrame|fetch|Math\.random/.test(src), f);
  }
});

/* ---------- the extra ---------- */
import { create as createExtra, renderBubble, COLOURS } from '../src/renderer/extras/catfact.mjs';

const lum = hex => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function withDom(fn) {
  const keep = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  const mk = () => ({ style: {}, children: [], attrs: {}, className: '', textContent: '', append(...n) { this.children.push(...n); }, remove() { this.removed = true; }, setAttribute(k, v) { this.attrs[k] = v; } });
  globalThis.document = { createElement: mk };
  globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
  try {
    const nodes = [];
    const x = createExtra({ stage: { append: (...n) => nodes.push(...n) }, setStyle: (n, p, v) => { n.style[p] = v; } });
    return fn(x, nodes[0]);
  } finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }
}
const FACT = { text: 'Cats & dogs <b>x</b>.', left: 500, bottom: 700, tailX: 100, x: 600, display: 1, owner: { x: 0, y: 0 }, leaving: false };
const VIEW = { origin: { x: 0, y: 0 }, settings: { look: 'pixel', size: 'M' }, dpr: 1 };

test('catfact extra: hidden without a fact, shown with one as plain text at the right place', () => withDom((x, el) => {
  x.draw({}, VIEW);
  assert.equal(el.style.display, 'none');
  x.draw({ fact: FACT }, VIEW);
  assert.equal(el.style.display, '');
  assert.ok(el.style.transform.includes('translate(500px,700px)') && el.style.transform.includes('translateY(-100%)'));
  assert.equal(el.style.width, '238px');
  assert.equal(el.children[0].textContent, FACT.text);
}));

test('catfact extra: only the owner display draws it', () => withDom((x, el) => {
  x.draw({ fact: { ...FACT, owner: { x: 1920, y: 0 } } }, VIEW);
  assert.equal(el.style.display, 'none');
  x.draw({ fact: { ...FACT, owner: { x: 1920, y: 0 } } }, { ...VIEW, origin: { x: 1920, y: 0 } });
  assert.equal(el.style.display, ''); assert.ok(el.style.transform.includes('translate(-1420px,700px)'));
  x.draw({ fact: { ...FACT, owner: null } }, VIEW);
  assert.equal(el.style.display, 'none');
}));

test('catfact extra: leaving fades, and it never takes a click', () => withDom((x, el) => {
  x.draw({ fact: { ...FACT, leaving: true } }, VIEW); assert.equal(el.style.opacity, '0');
  x.draw({ fact: FACT }, VIEW); assert.equal(el.style.opacity, '1');
  assert.equal(el.style.pointerEvents, 'none'); assert.equal(el.attrs['aria-hidden'], 'true'); assert.equal(el.style.zIndex, '4');
  for (const k of el.children) assert.equal(k.style.pointerEvents, 'none');
  const src = readFileSync(new URL('../src/renderer/extras/catfact.mjs', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.ok(!/\bhit\b|addEventListener|onclick|innerHTML/.test(src));
}));

test('catfact extra: the look sets shape, font and shadow; the colours are opaque and read on white and black', () => {
  const mk = () => ({ style: {}, children: [{ style: {} }, { style: {} }], attrs: {} });
  const px = mk(); renderBubble(px, { text: 'x.', look: 'pixel', size: 'M' });
  assert.equal(px.style.borderRadius, '0px'); assert.ok(/monospace/.test(px.style.fontFamily)); assert.ok(px.style.boxShadow.startsWith('3px 3px 0'));
  for (const look of ['photo', '3d']) {
    const e = mk(); renderBubble(e, { text: 'x.', look, size: 'M' });
    assert.equal(e.style.borderRadius, '12px'); assert.ok(/Segoe UI/.test(e.style.fontFamily)); assert.ok(!e.style.boxShadow.startsWith('3px 3px 0'));
  }
  for (const [s, f] of [['S', '12px'], ['M', '14px'], ['L', '16px']]) { const e = mk(); renderBubble(e, { text: 'x.', look: 'pixel', size: s }); assert.equal(e.style.fontSize, f); }
  assert.equal(px.style.border, '2px solid #25202b'); assert.equal(px.style.backgroundColor, '#fffdf4');
  assert.ok(!/rgba|transparent/.test(px.style.backgroundColor));
  assert.ok(contrast(COLOURS.ink, COLOURS.bg) >= 7);
  assert.ok(contrast(COLOURS.ink, '#ffffff') >= 3, 'the border shows on a white window');
  assert.ok(contrast(COLOURS.bg, '#000000') >= 3, 'the fill shows on a black one');
});

test('catfact: the registered can() and start() refuse when they must', () => {
  let impl = null, api = null;
  let clock = 100;
  const spy = a => createCatfacts({ ...a, offer: k => { const o = a.offer(k); return k === 'surprise' && o ? { ...o, register: (n, i) => { impl = i; return o.register(n, i); } } : o; } });
  const brain = createBrain({ now: () => clock, random: seeded(7), pickRandom: seeded(8), partRandom: seeded(9), cats: starters, partFactories: [createFocus, createSurprises, a => { api = a; return null; }, spy] });
  brain.setSettings({ activity: 'normal', surprises: true });
  brain.setWorld({ windows: [], displays: [A, B] });
  for (const [id, x] of [['ciggy', 300], ['molly', 600]]) park(brain, id, 1, x);
  const run = s => { for (let t = 0; t < s; t += 0.5) { clock += 0.5; brain.tick(); } };
  run(1);
  assert.ok(impl, 'registered on the first tick');
  assert.equal(impl.can(), true);
  // nobody can speak: all asleep, then none out
  const cats = [...brain.cats.values()], keep = cats.map(c => ({ state: c.state, gone: c.gone }));
  for (const c of cats) Object.assign(c, { state: 'sleep', dur: 9999, data: {} });
  assert.equal(impl.can(), false, 'all asleep');
  assert.equal(impl.start(), false);
  cats.forEach((c, i) => Object.assign(c, { state: keep[i].state, dur: 9999, data: {} }));
  for (const c of cats) c.gone = true;
  assert.equal(impl.can(), false, 'none out');
  for (const c of cats) c.gone = false;
  assert.equal(impl.can(), true);
  // Reduce motion
  brain.setReduceMotion(true);
  assert.equal(impl.can(), false, 'Reduce motion');
  assert.equal(impl.start(), false);
  brain.setReduceMotion(false);
  // the slot taken by another surprise
  assert.equal(api.offer('surprise').claim('santa', clock), true);
  assert.equal(impl.start(), false, 'slot taken');
  assert.equal(brain.part('catfact').fact, null);
  api.offer('surprise').release('santa', clock);
  run(301);
  // a fact already showing
  assert.equal(impl.start(), true);
  assert.equal(impl.can(), false, 'a fact is showing');
  assert.equal(impl.start(), false);
});

test('catfact: the room reserved above the cat holds one spare line, never more than four (M1)', () => {
  const m = bubbleMetrics('M');
  assert.equal(bubbleHeight('M', FACTS[18], true) - bubbleHeight('M', FACTS[18]), m.line, 'two lines estimated, three reserved');
  assert.equal(bubbleHeight('M', FACTS[0], true), bubbleHeight('M', FACTS[0]), 'four lines stay four (the clip)');
  assert.equal(bubbleHeight('M', FACTS[0], true), m.maxHeight);
});
