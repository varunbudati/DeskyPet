// The cat bed, as a part. An optional round bed the owner places on the floor or a window top (tray: "Place the cat bed...", settings.bed =
// { on, x }). A cat that has decided to nap (sleep or loaf) uses it 85 % of the time when she can reach it: she walks (or hops) to her place,
// circles once (a few steps to the middle and back) and curls up; a second cat takes the other place, and two curled up count as a cuddling
// pair (the Real photos look shows the combined cuddle picture). Nothing about the bed is ever hit-tested or clickable: it is drawn by an
// overlay extra from `frame.bed` and moved only by placing (the perch's own flow: armed from the tray, the overlays catch the one click).
//
// The cats' side is the engagement kind `bed` (durable, level 1): it starts when she has curled up and ends when her nap does, the bed goes, or
// a higher thing wakes her. Walking in is not an engagement (a jump would end it): the part remembers her in `going` and carries her on when
// the brain asks it to decide for her (the `decide` hook; the brain's one extra line for this task is the `napped` call after chooseAction).
// Quiet or focus does not move a sleeper out of the bed; a pinned perch beats the bed for calm sleepers (the brain's own perch branch).
//
// The bed drops to the floor (at its last x) when its window has been missing 1.5 s, and takes the window up again if the same id returns
// within 5 s; a bed that is not reachable (window top covered, half off the screen, display blocked) is neither drawn nor a target.
import { BED_PREF, JOIN, BED_RAISE, GRACE, REATTACH, TWEEN, bedHalf, bedSpot, bedPosition, bedPlan, bedLift } from '../bed.mjs';

const SETTLE = 0.6;     // s a moved bed must stay put before its x is offered to be saved (a window drag ends)
const MAX_GOING = 30;   // s a cat is allowed to take getting into the bed
export const PLACE_MAX_S = 90;   // s a placing may stay armed with no click
const GOING_STATES = new Set(['walk', 'jump', 'stand']);
const CURLED = new Set(['sleep', 'loaf', 'cuddle']);
const PROBE = { id: ':probe', state: 'stand', surface: { type: 'floor', id: -1 } };   // a cat that is always out: eligible() only says no while away or paused
const ACTIVE = Object.freeze({ bed: true }), IDLE = Object.freeze({ bed: false });

export function create(api) {
  let r = null;
  const rng = () => (r ??= api.random('bed'))();
  const bed = { on: false, x: null, win: null };   // win: { id, offset }
  let placing = false, placedAt = 0, cursor = null;
  let dirty = false, movedAt = -1e9, liveX = null;   // the x to save (takeSave)
  let pendingOn = false;     // a drop turned the bed on and the save has not come back yet: a settings change in between must not turn it off
  let missingSince = null, lastPos = null, ghost = null;
  const going = new Map();   // cat id -> { slot, type, phase, steps, t0 }  on her way in
  const occ = new Map();     // cat id -> { slot, type }                      curled up in it
  const lifted = new Map();  // cat id -> { tw: null | { t0, from } }         drawn a little higher while she is in or near it

  const half = () => bedHalf(api.halfWidth());
  const position = () => { const w = api.world(); return w && bed.on ? bedPosition(w, bed, half()) : null; };
  const halted = () => !api.engage.eligible(PROBE);   // away or paused: the bed is not shown and nothing starts
  const rateOf = c => api.halfWidth(c) / 18;
  const surfaceOf = c => api.view(c).surface;

  function taken(except) {
    const s = new Set();
    for (const [id, o] of occ) if (id !== except) s.add(o.slot);
    for (const [id, g] of going) if (id !== except) s.add(g.slot);
    return s;
  }
  const planFor = (c, pos) => bedPlan(pos, { x: c.x, y: c.y, surface: surfaceOf(c), display: api.displayOf(c) }, taken(c.id), api.halfWidth(c), api.modsOf(c).reach ?? 1);

  /* ---------- the lift (a cat in the bed sits a little higher, behind its front rim) ---------- */

  const mark = c => { if (!lifted.has(c.id)) lifted.set(c.id, { tw: null, last: 0 }); };
  // Her height now (in logical pixels of her own scale, 0..BED_RAISE) so she can be eased down when the bed goes from under her.
  function liftNow(c, pos) {
    if (!pos || c.surface.type !== pos.surface.type || c.surface.id !== pos.surface.id) return 0;
    return bedLift(pos, c.x) * BED_RAISE;
  }
  function tween(c) {
    const L = lifted.get(c.id);
    const from = L?.tw ? 0 : Math.max(L?.last ?? 0, liftNow(c, lastPos));   // `last`: her lift in the frame before (she may already be falling)
    if (from > 0.01) lifted.set(c.id, { tw: { t0: api.now(), from }, last: 0 });
    else lifted.delete(c.id);
  }

  /* ---------- the bed's place ---------- */

  function release(c, reason) { if (c.eng?.kind === 'bed') api.engage.interrupt(c, reason); occ.delete(c.id); }
  function releaseAll(reason) {
    for (const id of [...occ.keys()]) { const c = api.cats.get(id); if (c) release(c, reason); else occ.delete(id); }
    going.clear();
  }
  const touch = t => { dirty = true; movedAt = t; };

  function dropToFloor(t) {
    ghost = { id: bed.win.id, offset: bed.win.offset, x: liveX, until: missingSince + REATTACH };
    bed.x = liveX; bed.win = null; missingSince = null;
    touch(t);
    releaseAll('world');
  }

  function sync(t) {
    const world = api.world();
    if (!world || !bed.on) return;
    if (bed.win) {
      const w = world.wins.get(bed.win.id);
      if (w) {
        missingSince = null;
        const x = w.left + bed.win.offset;
        if (x !== liveX) { liveX = x; touch(t); }
      } else {
        missingSince ??= t;
        if (t - missingSince >= GRACE) dropToFloor(t);
      }
      return;
    }
    if (ghost) {
      if (t > ghost.until) ghost = null;
      else if (bed.x === ghost.x && world.wins.has(ghost.id)) {
        const cand = { on: true, x: bed.x, win: { id: ghost.id, offset: ghost.offset } };
        const pos = bedPosition(world, cand, half());
        if (pos && pos.reachable) { bed.win = cand.win; liveX = pos.x; ghost = null; releaseAll('world'); touch(t); }
      }
    }
    if (!Number.isFinite(bed.x)) {   // saved nowhere yet: the floor, 70 % along the first open screen
      const f = world.floors.find(g => !world.blocked.has(g.id)) || world.floors[0];
      if (f) { bed.x = f.x0 + (f.x1 - f.x0) * 0.7; liveX = bed.x; touch(t); }
    } else liveX = position()?.x ?? bed.x;
  }

  function place(spot, t) {
    releaseAll('world');
    if (!bed.on) pendingOn = true;
    bed.on = true; bed.x = spot.x; bed.win = spot.win; liveX = spot.x; ghost = null; missingSince = null;
    touch(t);
  }
  function turnOff() {
    releaseAll('world');
    bed.on = false; bed.win = null; ghost = null; missingSince = null; dirty = false; pendingOn = false; lastPos = null;
    placing = false;   // the switch is the owner's last word: an armed placing would turn the bed back on at the next click
  }

  /* ---------- the cats ---------- */

  function fail(c) { going.delete(c.id); return false; }

  // Carry a cat on her way in one step further: walk to her place, circle once, curl up. True when she was given something to do.
  function advance(c, g) {
    const pos = position();
    if (!pos || !pos.reachable || c.eng || !api.engage.canStart(c, 'bed')) return fail(c);
    const plan = planFor(c, pos);
    if (!plan) return fail(c);
    g.slot = plan.slot;
    const hw = api.halfWidth(c), side = g.slot === 0 ? -1 : 1;
    if (plan.method === 'walk') {
      // Another part may have taken her somewhere else in between (its decide() comes first): she is only past a step when she stands where it ends.
      const off = Math.abs(c.x - plan.tx);
      if (g.phase === 0 || (g.phase !== 2 && off > 4) || off > 4 + hw * 0.7) g.phase = 0;
      if (g.phase === 0) { if (off > 3) { api.walkTo(c, plan.tx); return true; } g.phase = 1; }
      if (g.phase === 1) { g.phase = 2; api.walkTo(c, plan.tx - side * hw * 0.6); return true; }   // her one circle: toward the middle ...
      if (g.phase === 2) { g.phase = 3; api.walkTo(c, plan.tx); return true; }                       // ... and back
      return off <= 6 ? curl(c, g, side) : (g.phase = 0, api.walkTo(c, plan.tx), true);
    }
    if (++g.steps > 4) return fail(c);
    if (plan.method === 'approach') api.walkTo(c, plan.ax);
    else api.jumpTo(c, plan.tx, pos.y, pos.surface, plan.method);
    return true;
  }

  function curl(c, g, side) {
    going.delete(c.id);
    if (!api.engage.canStart(c, 'bed')) return false;
    api.engage.start(c, 'bed');
    occ.set(c.id, { slot: g.slot, type: g.type });
    mark(c);
    c.facing = -side;
    const dur = g.type === 'sleep' ? 16 + rng() * 16 : 10 + rng() * 8;
    api.set(c, g.type, dur, { onBed: true });
    return true;
  }

  // She sets off for the bed (when she can reach it and a place is free).
  function goTo(c, type, chance) {
    const pos = position();
    if (!pos || !pos.reachable || c.eng || c.id === api.steeredId() || !api.engage.canStart(c, 'bed')) return false;
    if (rng() >= chance) return false;
    const plan = planFor(c, pos);
    if (!plan) return false;
    const g = { slot: plan.slot, type, phase: 0, steps: 0, t0: api.now() };
    going.set(c.id, g);
    mark(c);
    if (advance(c, g)) return true;
    going.delete(c.id);
    return false;
  }

  // She has left the bed (or is leaving it): a nap that ended, a state that is not a nap any more.
  function leave(c) {
    const o = occ.get(c.id);
    if (!o) return;
    const stretching = c.state === 'stretch';
    occ.delete(c.id);
    if (c.eng?.kind === 'bed') api.engage.finish(c);   // she stands (and decides) unless she is away; the lift stays until she walks out
    if (stretching) api.set(c, 'stretch', 1.5);
  }

  // Two curled up together: the frame shows them cuddling (the Real photos look then draws the combined cuddle picture).
  function partnerOf(c) {
    if (occ.size !== 2 || !occ.has(c.id) || api.settings().look !== 'photo') return null;
    for (const id of occ.keys()) {
      if (id === c.id) continue;
      const o = api.cats.get(id);
      if (o && CURLED.has(o.state) && CURLED.has(c.state) && o.surface.type === c.surface.type && o.surface.id === c.surface.id) return id;
    }
    return null;
  }

  return {
    kind: 'bed',

    // The cat is about to sleep or loaf (the brain's `napped` line, after chooseAction): the bed, 85 % of the time, if she can reach it.
    napped(c, a) {
      if (!bed.on || placing || (a.type !== 'sleep' && a.type !== 'loaf')) return false;
      return goTo(c, a.type, BED_PREF);
    },

    // Deciding: a cat on her way in goes on; one that has finished her nap leaves it; one that sees the other curled up may join her.
    decide(c) {
      const g = going.get(c.id);
      if (g) return advance(c, g);
      if (occ.has(c.id)) { leave(c); return false; }
      if (!bed.on || placing || !occ.size) return false;
      return goTo(c, 'sleep', JOIN);
    },

    // A cat curled up in the bed: the brain's resting branch does the rest; she is only checked here (her engagement may be orphaned).
    update(c) {
      if (!occ.has(c.id)) { api.engage.interrupt(c, 'world'); return true; }
      return false;
    },

    // Her place holds while the bed is there and she stands on the same surface. A host window that is missing for a moment keeps her.
    valid(c) {
      if (!occ.has(c.id) || !bed.on) return false;
      if (bed.win && missingSince != null) return true;
      const pos = position();
      return !!pos && c.surface.type === pos.surface.type && c.surface.id === pos.surface.id;
    },

    onBreak(c) { if (occ.delete(c.id)) tween(c); },

    tick(t) {
      if (!bed.on && !placing && !occ.size && !going.size && !lifted.size) return;
      sync(t);
      if (placing && (halted() || api.steeredId())) placing = false;   // steering takes Esc and the clicks
      if (placing && t - placedAt > PLACE_MAX_S) placing = false;      // nobody clicked: it ends by itself (no toast; the tray item arms it again)
      for (const id of [...lifted.keys()]) if (!api.cats.has(id)) lifted.delete(id);   // a cat hidden or deleted while she slept here: her stand-up tween has no cat to finish on
      const calm = api.calm();
      for (const [id, o] of occ) {
        const c = api.cats.get(id);
        if (!c || c.eng?.kind !== 'bed') { occ.delete(id); continue; }
        if (c.gone || c.exit || c.enter) { release(c, 'gone'); continue; }
        if (!CURLED.has(c.state) && !(calm && c.state === 'stand')) leave(c);   // her nap is over (or something else took her)
        else if (calm && !o.calmed && CURLED.has(c.state)) { o.calmed = true; c.dur = Infinity; }   // quiet or focus: she sleeps on for the whole session (every occupant is marked, one whose nap was endless already too: L124)
        else if (!calm && o.calmed) {   // it ended: a sleeper gets the core's own wake-up (a stretch) next tick; a loaf is let go here and stretches at once, not into a decision
          o.calmed = false;
          if (c.state === 'loaf') { leave(c); if (!c.eng && (c.state === 'stand' || c.state === 'walk') && c.id !== api.steeredId()) api.set(c, 'stretch', 1.5); }   // leave() stood her (and decided)
          else if (c.dur === Infinity) c.dur = api.now() - c.t0 + 0.2;
        }
      }
      for (const [id, g] of going) {
        const c = api.cats.get(id), pos = position();
        if (!c || c.eng || calm || id === api.steeredId() || !GOING_STATES.has(c.state) || !pos || !pos.reachable || t - g.t0 > MAX_GOING) going.delete(id);
      }
    },

    // Away, pause, calm and a lost world: nobody walks in any more and placing ends (curled up sleepers stay: the engagement is durable).
    breakAll() { placing = false; going.clear(); },

    settings(s) {
      if (s.paused) placing = false;
      const b = s.bed;
      if (b.on && pendingOn) pendingOn = false;
      if (b.on !== bed.on) {
        if (b.on) { bed.on = true; bed.x = b.x; bed.win = null; dirty = false; liveX = b.x; }
        else if (!pendingOn) turnOff();
      } else if (b.on && b.x != null && !bed.win && !dirty) bed.x = b.x;   // not while a drop is waiting to be saved: it would put the bed back
    },

    cursor(x, y) { cursor = { x, y }; return placing; },

    // Placing (the perch's flow): a click picks the spot, a right click cancels, a cat grab ends placing first and then goes ahead.
    input(ev) {
      if (!placing) return false;
      if (ev.type === 'pin') {
        const world = api.world();
        const at = Number.isFinite(ev.x) && Number.isFinite(ev.y) ? { x: ev.x, y: ev.y } : cursor;
        const spot = world && at && bedSpot(world, at, half());
        if (spot) { place(spot, api.now()); placing = false; }
        return true;
      }
      if (ev.type === 'cancelPin') { placing = false; return true; }
      if (ev.type === 'grab') placing = false;
      return false;
    },

    moving(t) {
      if (placing || going.size) return true;
      for (const L of lifted.values()) if (L.tw) return true;
      return false;
    },
    activities: () => (placing ? ACTIVE : IDLE),

    // frame.bed = { x, y, width, display, surface: { type, id }, pos: { x, y, width, onWindow }, reachable, lip, preview? } | null.
    // While placing the frame says so too (the overlays then catch the click) and shows the spot under the pointer.
    frameOverrides: ['placing'],   // while a bed is being placed the overlays must catch the click: the part turns the core `placing` on (L25)
    frame() {
      if (!bed.on && !placing) return null;
      if (halted()) return null;
      const world = api.world();
      let pos = position(), reachable = !!pos?.reachable;
      if (pos) lastPos = pos;
      else if (bed.on && bed.win && missingSince != null && lastPos) { pos = lastPos; reachable = false; }   // a window gone a moment: the bed waits where it was
      let out = null;
      if (placing) {
        const spot = world && cursor && bedSpot(world, cursor, half());
        if (spot) {
          const f = bedPosition(world, { on: true, x: spot.x, win: spot.win }, half());
          if (f) out = { x: f.x, y: f.y, width: f.width, display: f.display, surface: { type: f.surface.type, id: f.surface.id }, pos: { x: f.x, y: f.y, width: f.width, onWindow: f.onWindow }, reachable: !!f.reachable, lip: false, preview: true };
        }
        return { bed: out, placing: true };
      }
      if (pos) out = { x: pos.x, y: pos.y, width: pos.width, display: pos.display, surface: { type: pos.surface.type, id: pos.surface.id }, pos: { x: pos.x, y: pos.y, width: pos.width, onWindow: pos.onWindow }, reachable, lip: occ.size > 0 };
      return { bed: out };
    },

    // Lift (and the cuddling pair) for the cats in or near the bed; nothing at all for anyone else.
    decorate(c, out) {
      if (!lifted.size) return;
      const L = lifted.get(c.id);
      if (!L) return;
      let lift = 0;
      if (L.tw) {
        const u = (api.now() - L.tw.t0) / TWEEN;
        if (u >= 1) lifted.delete(c.id); else lift = L.tw.from * (1 - u);
      } else {
        lift = liftNow(c, lastPos);
        L.last = lift;
        if (lift <= 0 && !occ.has(c.id) && !going.has(c.id)) lifted.delete(c.id);
      }
      if (lift > 0.01) out.lift = Math.round(lift * rateOf(c) * 100) / 100;   // px (logical pixels times her scale)
      const p = partnerOf(c);
      if (p) { out.state = 'cuddle'; out.pose = 'cuddle'; out.partner = p; }
    },

    // The bed's x to save, when it moved and has stayed put for a moment (or `force`: quitting): { on, x } | null.
    takeSave(force = false) {
      if (!dirty) return null;
      if (!force && api.now() - movedAt < SETTLE) return null;
      const x = Number.isFinite(liveX) ? liveX : bed.x;
      if (!Number.isFinite(x)) return null;
      dirty = false;
      return { on: bed.on, x: Math.round(x) };   // pendingOn stays until the settings come back on
    },

    /* ---------- placing, for the tray, the simulator and the tests ---------- */
    // Arm placing ("Place the cat bed..."): false when paused or away. Call cancelPlace() on Esc.
    beginPlace() {
      if (halted() || !api.world() || api.steeredId()) return false;
      placing = true; placedAt = api.now();
      return true;
    },
    cancelPlace() { placing = false; },
    get placing() { return placing; },
    // Put the bed down at a point now (the simulator's ?bed=, tests): the same drop a click makes.
    placeAt(x, y) {
      const world = api.world();
      const spot = world && bedSpot(world, { x, y }, half());
      if (!spot) return false;
      place(spot, api.now());
      return true;
    },
    // The live state, for the tests and the simulator.
    get state() { return { on: bed.on, x: bed.x, win: bed.win && { ...bed.win }, missing: missingSince != null, occupants: [...occ.keys()], going: [...going.keys()] }; },
  };
}
