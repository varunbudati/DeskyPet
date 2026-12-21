// Santa's sleigh, as a part (Dec 20-26, the Santa hat's days). Once or twice a day a sleigh with two reindeer swoops in over one free cat
// on a floor, she hops in, rides across near the top of the screen and hops down where it ends; the sleigh flies on and away.
//
// She is never airborne in the brain's eyes: engage.mjs `why()` ends any engagement the moment her state is jump/fall/held or her surface is air,
// so her real state is `sit` on her own floor for the whole ride; this part's `update` sets her x to the sleigh's, and the frame's `lift` / `pose`
// draw her up in the sleigh (the bed lifts her the same way), the hops being a frame-only jump pose. The Santa hat therefore needs nothing special.
// The cats' side is the engagement kind `sleighride` (level 3, transient, 60 s, never cut short by a start, released standing).
//
// When: the part's own day plan (logic/santa.mjs `createDayPlan`) counts allowed time only (the shared gate `api.offer('surprise').allowed()`
// and a free slot), once or twice a day. Outside Dec 20-26 the tick is a clock read (cached for a minute) and a comparison. The flight is
// removed within one tick of the gate closing, at once by breakAll, and a rider whose engagement ends in the air falls from where she is drawn.
// A click (pet) on the rider is ignored and she keeps riding; a grab takes her out and she is held; a steer or a thrown toy takes her out and she falls from where
// she is drawn (the gate-close fall). Either way the sleigh flies on empty and leaves, and ends at once if its display is unplugged.
// Frame key (absent unless a flight runs): `frame.santa = { x, y, flip, gallop, phase, display, owner }` (x, y: the sleigh's seat point on the
// deck; `owner`: the origin { x, y } of the display whose overlay draws it). No timer, no sound, no network, no setting key of its own.
import { accessoryFor } from '../accessories.mjs';
import { santaDay, pickRider, planFlight, sleighAt, riderAt, gallopFrame, createDayPlan } from '../santa.mjs';

const STARTERS = new Set(['stand', 'sit', 'loaf']);   // a cat in one of these may be asked
const OUT = new Set(['held', 'pet', 'removed', 'done']);   // she leaves the sleigh and just stands (picked up, hopped down, hidden): it flies on without her. A steer or a toy is not here: she falls from where she is drawn. 'pet' is defensive: input() swallows a pet on the rider, so it is not reached
const HAND = new Set(['steer', 'toy']);   // the user's other hands: she falls, the flight goes on
const NO_FALL = new Set(['away', 'paused', 'blocked', 'gone']);   // the flight ends, but she is unseen or frozen: she just stands on her floor
const TAIL = 1.5;                  // s the brain keeps its moving rate after the sleigh is gone (the last frame clears the overlay)
const DAY_CHECK = 60;              // s of brain time between looks at the calendar
const LAND_BELOW = 8;              // DIP: a rider drawn lower than this above her floor just stands; higher falls

export function create(api) {
  let r = null;
  const rng = () => (r ??= api.random('santa'))();
  const plan = createDayPlan(rng);
  let flight = null;               // { plan, catId, display } while a flight lasts
  let displays = [];               // the last world input's displays
  let lastT = null, endedAt = -1e9, dayAt = -1e9, onDay = false, dayKey = '';

  const present = c => !c.gone && !c.exit && !c.enter;
  const slot = () => api.offer('surprise');
  const hw = c => api.halfWidth(c);
  const ownerOf = d => { const k = displays.find(o => o.id === d); return k ? { x: k.bounds.x, y: k.bounds.y } : null; };
  const riderCat = () => (flight?.catId != null ? api.cats.get(flight.catId) : null);

  // One flight. `onDemand` (Play > Surprise me) takes any December day; the day plan and call() take only the hat's days. A cat opts: `cat` restricts the rider.
  function begin(t, { cat = null, onDemand = false } = {}) {
    const o = slot(), world = api.world();
    if (!o || flight || !world) return false;
    const date = api.today();
    if (onDemand ? date.getMonth() !== 11 : !santaDay(date)) return false;
    if (!o.allowed()) return false;
    const cands = [];
    for (const c of api.cats.values()) {
      if (cat && c.id !== cat) continue;
      if (!present(c) || c.eng || c.surface.type !== 'floor' || !STARTERS.has(c.state) || !api.engage.canStart(c, 'sleighride')) continue;
      const d = api.displayOf(c), f = world.floors.find(k => k.id === c.surface.id);
      if (d == null || !f || world.blocked.has(d) || world.blocked.has(f.id) || !displays.some(k => k.id === d)) continue;
      cands.push({ id: c.id, hatted: accessoryFor(api.settings(), c.id, date)?.item === 'santa' });
    }
    const pick = pickRider(cands, rng);
    if (!pick) return false;
    const c = api.cats.get(pick.id), d = api.displayOf(c), f = world.floors.find(k => k.id === c.surface.id), bounds = displays.find(k => k.id === d).bounds;
    const p = planFlight({ bounds, floor: f, catX: c.x, hw: hw(c), t0: t });
    if (!p) return false;
    if (!o.claim('santa', t)) return false;
    flight = { plan: p, catId: c.id, display: d };
    api.engage.start(c, 'sleighride', { max: p.until - t + 8 });
    api.set(c, 'sit', p.until - t + 8, {});
    c.facing = p.dir;
    return true;
  }

  // The flight is over or must go: no sleigh, the slot is free.
  function remove() {
    if (!flight) return;
    flight = null; endedAt = api.now();
    slot()?.release('santa', api.now());
  }
  // A gate closed or the world changed: the rider (if any) falls from where she is drawn, the sleigh vanishes.
  function abort() {
    const c = riderCat();
    if (c?.eng?.kind === 'sleighride') api.engage.interrupt(c, 'world');
    remove();
  }

  // "Surprise me" (parts/surprises.mjs): any December day, nothing flying. The framework checks the common gate and the free slot.
  const reg = slot()?.register;
  if (reg) slot().register('santa', { can: () => !flight && api.today().getMonth() === 11, start: () => begin(api.now(), { onDemand: true }) });

  return {
    kinds: ['sleighride'],
    surprise: true,   // the brain ticks at the Graphics level's surprise rate while only such parts are moving

    valid(c, world) {
      if (!flight || flight.catId !== c.id) return false;
      const f = world.floors.find(k => k.id === flight.plan.floor.id);
      return !!f && !world.blocked.has(f.id) && Math.abs(f.y - flight.plan.floor.y) <= 2 && Math.abs(f.x0 - flight.plan.floor.x0) <= 2 && Math.abs(f.x1 - flight.plan.floor.x1) <= 2 && c.surface.type === 'floor' && c.surface.id === f.id;
    },

    // A click on the rider changes nothing (a drag still grabs her out): the sleigh is no place for a pet on the floor.
    input(ev) { return ev?.type === 'pet' && flight?.catId != null && ev.id === flight.catId; },

    // Her engagement ended. A grab only takes her out (she is held); anything else, a steer or a toy included, ends her ride and, drawn above her floor, she falls.
    onBreak(c, reason) {
      if (!flight || flight.catId !== c.id) return;
      flight.catId = null;
      if (OUT.has(reason)) return;
      const lift = riderAt(flight.plan, api.now()).lift;
      if (lift > LAND_BELOW && !NO_FALL.has(reason)) { const b = displays.find(o => o.id === flight.display)?.bounds; c.y = Math.max(b ? b.y : -Infinity, c.y - lift); api.startFall(c); }   // from where she is drawn, but never above the screen (a display that shrank under her)
      if (!HAND.has(reason)) remove();   // a steer or a toy takes only her out: the sleigh flies on empty
    },

    update(c, t) {
      if (!flight || flight.catId !== c.id) { if (c.eng?.kind === 'sleighride') api.engage.interrupt(c, 'done'); return true; }
      const p = flight.plan, s = riderAt(p, t);
      c.x = s.x; c.y = p.floor.y;
      if (s.phase === 'down') {
        api.land(c, p.dropX, p.floor.y, { type: 'floor', id: p.floor.id });
        c.facing = p.dir;
        api.engage.interrupt(c, 'done');
      }
      return true;
    },

    // She is drawn up in the sleigh (lift), her hops are the jump pose for half a second, no shadow on the ground below, no snow lift.
    decorate(c, out) {
      if (!flight || flight.catId !== c.id) return;
      const s = riderAt(flight.plan, api.now()), hop = s.phase === 'hopin' || s.phase === 'hopout';
      out.lift = s.lift;
      out.pose = hop ? 'jump' : 'sit';
      if (hop) out.pick = 0;
      out.gy = null;
      delete out.snowLift;
      out.facing = flight.plan.dir;
      if (s.phase === 'wait') out.face = 'wide';
    },

    tick(t) {
      const gap = lastT == null ? 0 : Math.min(30, Math.max(0, t - lastT));
      lastT = t;
      if (flight) {
        const o = slot(), world = api.world();
        if (!o || !world || !o.allowed() || world.blocked.has(flight.display) || !displays.some(k => k.id === flight.display)) { abort(); return; }
        if (sleighAt(flight.plan, t).done) { const c = riderCat(); if (c?.eng?.kind === 'sleighride') api.engage.interrupt(c, 'done'); remove(); }
        return;
      }
      if (t - dayAt >= DAY_CHECK) {
        dayAt = t;
        const d = api.today();
        onDay = santaDay(d); dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      }
      if (!onDay) return;
      const o = slot();
      if (!o) return;
      if (plan.step(gap, dayKey, o.allowed() && o.holder() === null)) { if (begin(t)) plan.started(); else plan.retry(); }
    },

    // Away, pause, quiet and a lost world end the flight at once: the next frame has no sleigh.
    breakAll() { remove(); },
    settings(s) { if (flight && s.surprises === false) abort(); },
    world(input) { displays = input?.displays || []; },

    moving: t => !!flight || t - endedAt < TAIL,

    frame(t) {
      if (!flight) return null;
      const s = sleighAt(flight.plan, t);
      return { santa: { x: s.x, y: s.y, flip: flight.plan.dir < 0, gallop: gallopFrame(t), phase: s.phase, display: flight.display, owner: ownerOf(flight.display) } };
    },

    /* ---------- for the simulator and the tests ---------- */
    // Start a flight now (the Santa-hat days only): false when a gate is closed, one is flying or nobody can ride. `opts.cat` picks the rider.
    call(opts = {}) { return begin(api.now(), opts); },
    get santa() { if (!flight) return null; const s = sleighAt(flight.plan, api.now()); return { phase: s.phase, x: s.x, y: s.y, rider: flight.catId, display: flight.display }; },
    get nextIn() { return plan.left(); },
  };
}
