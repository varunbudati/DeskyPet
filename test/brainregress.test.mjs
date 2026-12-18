// "No behaviour change": the brain of 1.9.0 with no behaviour part installed makes exactly the frames the 1.8.0 brain made.
// The golden hashes were produced by running this very scenario on the 1.8.0 brain (main 9b7c195); the scenario drives every
// existing interaction (cuddles, petting, grabbing, steering, the toy, cursor play, quiet, away, a window moving) over three
// minutes of virtual time on two screens with three cats. Deliberately `partFactories: []`: later behaviour parts change what a
// default brain does, but never what the core does, and this is the core.
// (A cat paused or grabbed in the middle of a cuddle is released by the new engagement rules, so those two events are not part of
// the scenario; test/engage.test.mjs pins them.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';

const base = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const third = { ...base[0], id: 'pumpkin', name: 'Pumpkin' };
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1040 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, work: { x: 1968, y: 0, width: 2512, height: 1400 } };

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scenario(seed) {
  let clock = 100;
  const brain = createBrain({ now: () => clock, random: seeded(seed), pickRandom: seeded(seed + 1000), cats: [...base, third], today: () => new Date('2026-12-15T10:00:00Z'), partFactories: [] });
  brain.setSettings({ activity: 'playful' });
  const wins = [{ id: 1, left: 300, top: 600, right: 900, bottom: 1040 }, { id: 2, left: 2200, top: 700, right: 3000, bottom: 1400 }];
  brain.setWorld({ windows: wins, displays: [A, B] });
  const ids = ['molly', 'ciggy', 'pumpkin'];
  const rnd = seeded(seed * 31 + 3);
  const schedule = new Map();
  for (let k = 0; k < 40; k++) {
    const s = 3 + rnd() * 170, kind = Math.floor(rnd() * 11), id = ids[Math.floor(rnd() * 3)];
    const x = rnd() * 4000, y = 300 + rnd() * 700;
    if (kind === 9 || kind === 10) continue;   // pause: see the header
    const f = [
      () => brain.tossToy(), () => brain.input({ type: 'pet', id }), () => { brain.setCursor(x, y); brain.input({ type: 'grab', id }); },
      () => brain.input({ type: 'release' }), () => brain.steer(id), () => brain.steer(null), () => brain.toggleQuiet(),
      () => brain.setAway(true), () => brain.setAway(false),
    ][kind];
    if (!schedule.has(Math.round(s * 20))) schedule.set(Math.round(s * 20), f);
  }
  const h = createHash('sha256');
  const seen = { cuddle: 0, bat: 0, pet: 0, steered: 0, leaving: 0, held: 0, walk: 0, jump: 0, sleep: 0 };
  for (let i = 0; i < 20 * 60 * 3; i++) {
    clock += 0.05;
    if (i % 7 === 0) brain.setCursor(300 + (i * 13) % 3500, 500 + (i * 29) % 450);
    schedule.get(i)?.();
    if (i % 400 === 0) brain.setWorld({ windows: wins.map(w => ({ ...w, left: w.left + (i % 800 ? 12 : 0), right: w.right + (i % 800 ? 12 : 0) })), displays: [A, B] });
    const f = brain.tick();
    h.update(JSON.stringify(f, (k, v) => (k === 'snow' && v ? { floors: v.floors, ledges: v.ledges, covers: v.covers } : v)));   // 1.11.0: frame.snow also carries `fall`, which 1.8.0 had no notion of
    if (f.steered) seen.steered++;
    if (f.held) seen.held++;
    for (const c of f.cats) {
      if (c.state === 'cuddle') seen.cuddle++;
      else if (c.state === 'bat') seen.bat++;
      else if (c.state === 'pet' || c.state === 'bellyroll') seen.pet++;
      else if (seen[c.state] !== undefined) seen[c.state]++;
      if (c.leaving) seen.leaving++;
    }
  }
  return { hash: h.digest('hex').slice(0, 16), seen };
}

// From the 1.8.0 brain, run on x64. On arm64 (Apple Silicon) Math.sin and its kin can differ from x64 in the last bit, and
// a frame is hashed at full precision, so there the hashes are not compared; the runs still have to exercise everything.
const EXACT = process.arch === 'x64';
const GOLDEN = {
  1: '8aed803cc247b6e4', 2: 'd64cc4dc945a39a2', 3: '72c4db0cdc7151cf', 4: 'c996bb159a179454', 5: '3046f1f9680b886f', 6: '600e800f3128fdbb',
  7: 'a6a06a9685905492', 8: 'a7ab86c9a58cd1f7', 9: '3d18adb063fc4673', 10: '6ba38e211be3079c', 11: '4a0fcffb7e1de243', 12: '9a9d8af835c82c66',
};

test('brain: with no behaviour part, twelve seeded three-minute runs make the frames 1.8.0 made (cuddle, pet, toy, steer, hold, away, quiet, windows)', t => {
  if (!EXACT) t.diagnostic(`frame hashes not compared on ${process.arch}: the golden values come from x64`);
  const total = {};
  for (const [seed, want] of Object.entries(GOLDEN)) {
    const { hash, seen } = scenario(+seed);
    if (EXACT) assert.equal(hash, want, `seed ${seed}`);
    for (const k of Object.keys(seen)) total[k] = (total[k] || 0) + seen[k];
  }
  // the runs really exercised what they claim to
  for (const k of ['cuddle', 'bat', 'pet', 'steered', 'leaving', 'held', 'walk', 'jump', 'sleep']) assert.ok(total[k] > 0, `${k} happened in the runs`);
});
