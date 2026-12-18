// The laser pointer (1.9.0), as a part. Switched on from the tray only (no hotkey): a red dot follows the polled pointer, and cats on the
// pointer's display within 700 px notice (a crouch with a wiggle), run or pounce to it, bat at it, jump up to a window top the dot sits
// on or come down for a dot on the floor; a dot high above them with no window there: they gather under it and gaze. They lose interest
// when the dot has stood still for 8 s (they settle; moving it wakes them), and a session ends by itself after 2 minutes.
//
// The session is part state (`activities().laser` is its one authoritative flag; the tray checkbox follows it). Each chasing cat holds the
// engagement `laser` (priority 3, transient, max 150 s, released with a short rest). A hop up or down is airborne, so the engagement
// ends at take-off and a landed cat takes it up again from `decide` (no new crouch within 4 s). Everything that ends a session is one of:
// the core's breakAll (pause, away, hide, calm start, no screen), steering starting (the `steer` hook), no cat left on screen, the 2
// minute cap, or `stop()`. A treat that is out refuses a start (and the treat's own tick would end the biscuit otherwise).
//
// Clicks: the cats stop `half-width + 16 px` short of the dot (logic/laser.mjs bodyBox, the widest picture she can be showing), so a
// click the user makes at the pointer never lands on a cat. The dot is an overlay extra (extras/laser.mjs) and is never hit-tested.
// Reduce motion: the dot shows, nobody chases. Shy cats (modsOf(c).flees) watch from where they are. Her `laser` multiplier is the
// chance she notices each check (below 1) and the speed of her crouch. Sleeping, cuddling, bed and idlesleep cats ignore it; a cat in a
// play fight or lying in wait is taken out of it (the core's priority rule), her partner released finite. Cats that are not engaged (still
// pointer, shy gazers, muted for 4 s, play, ambush, airborne) can stand under a parked pointer, as for any click on a cat (by design: she
// can always be petted).
import { spanOf, climbOption, planRoam } from '../behavior.mjs';
import { surfaceUnder, floorById, clampToFloor } from '../surfaces.mjs';
import * as L from '../laser.mjs';

const NOTICES = new Set(['stand', 'sit', 'loaf']);   // a cat in one of these (or a plain walk) notices the dot
const IGNORES = new Set(['bed', 'idlesleep', 'cuddle', 'nap-beside']);   // asleep or cuddling: not interrupted by it

const PROBE = { id: ':probe', state: 'stand', surface: { type: 'floor', id: -1 } };   // a cat that is always out: eligible() then only says no while away or paused

export const create = api => {
  let r = null;
  const rng = () => (r ??= api.random('laser'))();
  let sess = null;               // { t0, x, y, display, moveX, moveY, lastMove } while the dot is on
  let pos = null;                // the last pointer sample { x, y } (null: the tracker has never given one)
  let displays = [];             // the last world input's displays (to tell which one the pointer is on)
  let endedAt = -1e9;            // brain time the last session ended (the redraw tail)
  let busy = false;              // inside step(): a walk that ends at once must not decide into step again
  const recs = new Map();        // cat id -> { next, lastT, hops, tx, pounce, crouchUntil, last }

  const present = c => !c.gone && !c.exit && !c.enter;
  const rec = c => { let q = recs.get(c.id); if (!q) recs.set(c.id, q = { next: 0, lastT: -1e9, hops: 0, tx: null, pounce: null, crouchUntil: 0, last: '' }); return q; };
  const live = t => !!sess && t - sess.lastMove < L.BORED;
  const box = c => { const s = api.settings(); return L.bodyBox(s.look, c.def, s.size, api.sizeOf(c)); };
  const displayAt = (x, y) => displays.find(d => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height)?.id ?? null;

  /* ---------- the session ---------- */

  // Why the dot cannot be switched on now (null: it can). The tray item is disabled for any of these; 'pointer' is the one its label names.
  function unavailable() {
    if (!pos) return 'pointer';          // the brain has never been given the pointer (no tracker): "Laser pointer (needs the pointer)"
    if (api.settings().paused) return 'paused';
    if (api.steeredId() != null) return 'steering';
    if (api.calm()) return 'calm';
    if (api.part('treat')?.out) return 'treat';   // the biscuit and the dot never run together (the tray disables each while the other is on)
    if (!api.engage.eligible(PROBE)) return 'away';   // hidden or presenting: the cats are leaving, whatever a held cat on screen might make of it
    for (const c of api.cats.values()) if (present(c)) return null;
    return 'away';                       // nobody is out
  }
  const available = () => unavailable() === null;

  function start() {
    if (sess || !available()) return false;
    const t = api.now();
    sess = { t0: t, x: pos.x, y: pos.y, display: displayAt(pos.x, pos.y), moveX: pos.x, moveY: pos.y, lastMove: t };
    recs.clear();
    return true;
  }

  function stop() {
    if (!sess) return false;
    sess = null; endedAt = api.now();
    for (const c of api.cats.values()) if (c.eng?.kind === 'laser') api.engage.interrupt(c, 'session');   // each settles for a few seconds
    recs.clear();
    return true;
  }

  /* ---------- one cat ---------- */

  // The surface the dot is on for this cat, when she is on the dot's screen and in range (else null).
  function targetOf(c) {
    const world = api.world();
    const tg = L.targetFor(world, sess.x, sess.y, api.halfWidth(c), box(c).half + L.GAP + api.halfWidth(c));   // a window top with no room to stand clear of the pointer on is not a target
    if (!tg || api.displayOf(c) !== tg.display || Math.abs(c.x - sess.x) > L.RANGE) return null;
    return tg;
  }

  const face = c => { c.facing = sess.x >= c.x ? 1 : -1; };
  const gaze = c => { face(c); api.set(c, 'stand', 0.6); rec(c).last = 'gaze'; return true; };

  // Other cats' places on the surface she would stand on (where they are, where they are going).
  function takenOn(c, tg) {
    const out = [];
    for (const o of api.cats.values()) {
      if (o === c || !present(o) || o.eng?.kind !== 'laser') continue;
      if (o.surface.type === tg.surface.type && o.surface.id === tg.surface.id) { out.push(o.x); const q = recs.get(o.id); if (q?.tx != null) out.push(q.tx); }
    }
    return out;
  }

  function placeOn(c, tg, span) {
    return L.standX({ dotX: sess.x, dotY: sess.y, x: c.x, span, hw: api.halfWidth(c), surfaceY: tg.y, box: box(c), gap: api.halfWidth(c) * 1.2, taken: takenOn(c, tg) });
  }

  // Take off for another surface: the engagement ends (she is airborne), `decide` takes it up again when she lands.
  function leave(c, jump) {
    const q = rec(c);
    q.hops++; q.lastT = api.now(); q.tx = null;
    api.engage.interrupt(c, 'jump');
    jump();
    return true;
  }

  // Where a hop onto `under` (a surfaceUnder result) near x lands, a place on it; null when there is none.
  function landOn(under, x, hw) {
    const world = api.world();
    if (under.type === 'floor') return clampToFloor(floorById(world, under.id), x, hw);
    const l = world.ledges.find(o => o.id === under.id && x >= o.x0 && x <= o.x1);
    return l ? Math.min(Math.max(x, l.x0 + hw), Math.max(l.x0 + hw, l.x1 - hw)) : null;
  }

  // Is what a hop would land on (a surfaceUnder result) on a screen a full-screen app covers?
  const blockedUnder = (world, under) => !!world.blocked?.has(under.type === 'floor' ? under.id : world.ledges.find(l => l.id === under.id)?.display);

  function cross(c, tg) {
    const world = api.world(), q = rec(c), hw = api.halfWidth(c);
    if (q.hops >= L.MAX_HOPS) return gaze(c);
    const v = api.view(c);
    if (tg.y < c.y - 30) {   // up onto a window top the dot sits on
      const ledge = world.ledges.find(l => l.id === tg.surface.id && sess.x >= l.x0 && sess.x <= l.x1);
      if (!ledge) return gaze(c);
      const landX = placeOn(c, tg, { x0: ledge.x0, x1: ledge.x1 }) ?? Math.min(Math.max(sess.x, ledge.x0 + hw), ledge.x1 - hw);
      const climb = climbOption(v, world, ledge);
      const plan = L.crossPlan({ cat: c, tgY: tg.y, landX, climb });
      if (!plan) return gaze(c);
      const surface = { type: 'ledge', id: ledge.id, y: ledge.y };
      if (plan.method === 'climb') { api.engage.interrupt(c, 'climb'); q.hops++; api.walkTo(c, climb.via.standX, { then: 'climb', plan: { ledgeId: ledge.id, tx: climb.tx, ty: ledge.y, via: climb.via } }); return true; }
      return leave(c, () => api.jumpTo(c, landX, ledge.y, surface, plan.method));
    }
    // Down (or across) to what lies under her, one hop at a time: the floor, or a lower window top the dot sits on.
    const span = { x0: tg.x0, x1: tg.x1 };
    const want = placeOn(c, tg, span) ?? sess.x;
    const x = L.downX(c, want);
    const under = surfaceUnder(world, x, c.y + 1);
    if (blockedUnder(world, under)) return gaze(c);
    const landX = landOn(under, x, hw);
    if (landX == null) return gaze(c);
    return leave(c, () => api.jumpTo(c, landX, under.y, under, 'hop'));
  }

  // One step of her reaction to the dot, from her place on a surface. True: she has been given something to do.
  function step(c, t, dash = false) {
    const tg = targetOf(c);
    if (!tg) { api.engage.interrupt(c, 'range'); return true; }
    const q = rec(c);
    if (busy) return gaze(c);
    busy = true;
    try {
      if (api.modsOf(c).flees === true) return gaze(c);   // a shy cat watches
      const here = c.surface.type === tg.surface.type && c.surface.id === tg.surface.id;
      if (!here) return cross(c, tg);
      const world = api.world(), span = spanOf(api.view(c), world), hw = api.halfWidth(c);
      const to = placeOn(c, tg, span);
      q.tx = to;
      if (to == null && L.atBody(sess.y, tg.y, box(c)) && Math.abs(c.x - sess.x) < box(c).half + L.GAP) {
        // no clear place beside the pointer on her side or the other: she never stays under it. The nearest clear x on her surface, else
        // off the surface (down from a window top, across to another screen); she is out of the chase for a few seconds.
        const stopD = box(c).half + L.GAP, lo = span.x0 + hw, hi = span.x1 - hw;
        q.mute = t + 4;
        api.engage.interrupt(c, 'nospace');
        const held = takenOn(c, tg), heldGap = hw * 1.2 * 0.9;   // the places other chasing cats hold are not clear
        const cands = [lo, hi, sess.x - stopD, sess.x + stopD].map(x => Math.min(hi, Math.max(lo, x)))
          .filter(x => Math.abs(x - sess.x) >= stopD - 1 && !held.some(o => Math.abs(o - x) < heldGap))
          .sort((a, b) => Math.abs(a - c.x) - Math.abs(b - c.x));
        const sameSide = cands.find(x => (x >= sess.x) === (c.x >= sess.x));   // a dash never crosses the dot
        const clear = dash ? (sameSide ?? cands[0]) : cands[0];   // no same-side place: she walks across instead of dashing
        if (clear != null) {
          // She walks (running) there: the engagement is already interrupted, and only an engaged cat's update hook plays a skitter.
          if (Math.abs(clear - c.x) > 6) { api.walkTo(c, clear); if (c.state === 'walk') c.data.run = true; }
          return true;
        }
        if (c.surface.type === 'ledge') {   // a window top too short for her to stand clear on: she hops down beside it
          const x = L.downX(c, sess.x + (c.x >= sess.x ? 1 : -1) * (stopD + hw));
          const under = surfaceUnder(world, x, c.y + 1), landX = blockedUnder(world, under) ? null : landOn(under, x, hw);
          if (landX != null) return leave(c, () => api.jumpTo(c, landX, under.y, under, 'hop'));
        } else {   // a floor with no room beside the pointer (a very narrow screen): to another screen if there is one
          const plan = planRoam(api.view(c), world, rng, null, 1);
          if (plan) { q.hops++; return api.walkTo(c, plan.edgeX, { then: 'roam', plan }), true; }
        }
        return true;
      }
      if (to != null && Math.abs(to - c.x) > 6) {
        const gap = Math.abs(to - c.x);
        c.facing = to >= c.x ? 1 : -1;
        if (dash && Math.sign(to - c.x) !== Math.sign(sess.x - c.x)) {   // the pointer came down on her: she skitters clear at once
          q.pounce = { t0: t, x0: c.x, tx: to, dur: L.SKITTER_SECONDS };
          api.set(c, 'stand', L.SKITTER_SECONDS);
          q.last = 'skitter';
        } else if (gap <= L.POUNCE_MAX && L.reachable(sess.y, tg.y) && Math.sign(to - c.x) === Math.sign(sess.x - c.x)) {   // a pounce goes towards the pointer, never back from it
          q.pounce = { t0: t, x0: c.x, tx: to, dur: L.POUNCE_SECONDS };
          api.set(c, 'stand', L.POUNCE_SECONDS);
          q.last = 'pounce';
        } else {
          api.walkTo(c, to, { then: 'laser' });
          if (c.state === 'walk' && (Math.abs(sess.x - c.x) > L.RUN_FROM + hw || Math.abs(sess.x - c.x) < Math.abs(sess.x - to))) c.data.run = true;   // far away, or backing off from a pointer that came onto her
          q.last = 'run';
        }
        return true;
      }
      // there: bat when she can reach it, else watch
      face(c);
      if (L.reachable(sess.y, tg.y) && q.last !== 'bat') { api.set(c, 'bat', 0.45); q.last = 'bat'; }
      else { api.set(c, 'stand', q.last === 'bat' ? 0.5 : 0.6); q.last = 'gaze'; }
      return true;
    } finally { busy = false; }
  }

  // Take the cat into the chase (a crouch first, unless she chased a moment ago). False: she is not for it (asleep, busy, out of range,
  // another display, or she does not care this time).
  function engageCat(c, t, quick = false) {
    if (!sess || t < (recs.get(c.id)?.mute ?? 0) || !present(c) || api.reduced() || api.calm() || !live(t)) return false;
    if (c.eng && (IGNORES.has(c.eng.kind) || c.eng.kind === 'laser')) return c.eng.kind === 'laser';
    if (c.state === 'sleep' || c.state === 'cuddle' || !targetOf(c)) return false;
    if (!api.engage.canStart(c, 'laser')) return false;
    const m = api.modsOf(c).laser ?? 1;
    if (m < 1 && rng() >= m) return false;
    if (c.eng) api.engage.interrupt(c, 'laser');   // a play fight or an ambush gives way; her partner is released finite
    api.engage.start(c, 'laser');
    const q = rec(c);
    q.pounce = null;   // a leftover from an earlier chase never replays
    if (!quick && t - q.lastT > L.REGARD) {
      const dur = L.CROUCH / Math.min(1.4, Math.max(0.5, m));
      face(c); api.set(c, 'loaf', dur);
      q.crouchUntil = t + dur; q.last = 'crouch';
    } else step(c, t, quick);
    q.lastT = t;
    return true;
  }

  /* ---------- the hooks ---------- */

  return {
    kind: 'laser',

    decide(c) {
      if (!sess) return false;
      const t = api.now();
      if (c.eng?.kind === 'laser') {
        if (!live(t)) { api.engage.interrupt(c, 'bored'); return true; }   // she settles; the dot moving wakes her again
        rec(c).lastT = t;
        return step(c, t);
      }
      return engageCat(c, t);
    },

    update(c, t) {
      const q = recs.get(c.id), p = q?.pounce;
      if (!p) return false;
      const world = api.world(), u = Math.min(1, (t - p.t0) / p.dur);
      c.x = p.x0 + (p.tx - p.x0) * u;
      if (c.surface.type === 'ledge') { const w = world.wins.get(c.surface.id); if (w) { c.y = w.top; c.surface.offset = c.x - w.left; } }
      else { const f = floorById(world, c.surface.id); if (f) c.y = f.y; }
      if (u >= 1) q.pounce = null;
      return true;
    },

    tick(t) {
      if (!sess) { if (recs.size) recs.clear(); return; }
      const world = api.world();
      let someone = false;
      for (const c of api.cats.values()) if (present(c)) { someone = true; break; }
      if (!world || !someone || t - sess.t0 >= L.SESSION) { stop(); return; }
      if (!live(t)) {   // the dot has stood still: they lose interest (moving it brings them back)
        for (const c of api.cats.values()) if (c.eng?.kind === 'laser') api.engage.interrupt(c, 'bored');
        return;
      }
      if (api.reduced()) return;   // the dot shows, nobody chases
      for (const c of api.cats.values()) {
        const q = rec(c);
        if (t < q.next) continue;
        q.next = t + L.CHECK;
        if (c.eng?.kind === 'laser') {
          if (!targetOf(c)) { api.engage.interrupt(c, 'range'); continue; }
          // A walker re-plans to where the dot is now; a cat in a long rest is woken to it.
          if ((c.state === 'walk' && c.data?.next?.then === 'laser') || (NOTICES.has(c.state) && c.dur - (t - c.t0) > 1)) step(c, t);
          continue;
        }
        if (NOTICES.has(c.state) || (c.state === 'walk' && !c.data?.next)) engageCat(c, t);
      }
    },

    cursor(x, y) {
      pos = { x, y };
      if (!sess) return false;
      sess.x = x; sess.y = y; sess.display = displayAt(x, y);
      const t = api.now();
      if (Math.hypot(x - sess.moveX, y - sess.moveY) > L.STILL) { sess.moveX = x; sess.moveY = y; sess.lastMove = t; }
      // A pointer that comes down on a cat's picture clears her at once (no waiting for her state to end): a click now must not land on her.
      if (api.world() && !api.reduced() && live(t)) {
        for (const c of api.cats.values()) {
          if (!present(c) || c.surface.type === 'air' || c.state === 'sleep' || c.state === 'cuddle' || (c.eng && c.eng.kind !== 'laser')) continue;
          const b = box(c);
          if (Math.abs(c.x - x) >= b.half + L.GAP || y < c.y - b.top - 6 || y > c.y + 16) continue;
          if (c.eng?.kind === 'laser') { rec(c).pounce = null; step(c, t, true); } else engageCat(c, t, true);
        }
      }
      return false;
    },

    world(next) { displays = next.displays || []; if (sess) sess.display = displayAt(sess.x, sess.y); },

    valid() { return !!sess && !api.reduced(); },

    onBreak(c) {
      const q = recs.get(c.id);
      if (q) { q.pounce = null; q.tx = null; q.crouchUntil = 0; q.lastT = api.now(); }
    },

    // Away, pause, calm, no screen: the core has ended every engagement; the session goes with them.
    breakAll() { stop(); },

    // Steering starts (brain.steer(id) with an id): the session ends in the same call.
    steer() { stop(); },

    decorate(c, out) {
      if (c.eng?.kind !== 'laser') return;
      const q = recs.get(c.id), t = api.now();
      if (!q) return;
      if (q.crouchUntil > t) out.tilt = Math.sin(t * 38) * 2.2;
      if (q.pounce) out.lift = api.halfWidth(c) * 0.7 * Math.sin(Math.PI * Math.min(1, (t - q.pounce.t0) / q.pounce.dur));
    },

    // frame.laser = { x, y, display }: the pointer's own place (the overlay draws the dot from its own cursor feed at its frame rate,
    // this is the fallback and tells the wiring which display the dot is on). Absent when off.
    frame() { return sess ? { laser: { x: sess.x, y: sess.y, display: sess.display } } : null; },

    // The brain keeps the 50 ms rate while the dot moves and 1.5 s after (and 1.5 s after the session, so the last frame clears the dot).
    moving(t) {
      if (sess && t - sess.lastMove < L.TAIL) return true;
      if (!sess) return t - endedAt < L.TAIL;
      for (const q of recs.values()) if (q.pounce || q.crouchUntil > t) return true;
      return false;
    },

    // `laser` is the session flag (what the tray checkbox shows, authoritative); `laserAvailable` is false while the item must be disabled and
    // `laserWhy` says why ('pointer' | 'paused' | 'steering' | 'calm' | 'treat' | 'away', else null): the tray label names 'pointer'.
    activities() {
      if (sess) return { laser: true, laserAvailable: true, laserWhy: null };
      const why = unavailable();
      return { laser: false, laserAvailable: why === null, laserWhy: why };
    },

    finish() { stop(); },

    /* ---------- for the tray, the simulator and the tests ---------- */
    start,
    stop,
    toggle() { return sess ? !stop() : start(); },
    available,
    unavailable,
    get on() { return !!sess; },
    get dot() { return sess ? { x: sess.x, y: sess.y, display: sess.display } : null; },
    get lastMove() { return sess ? sess.lastMove : null; },
  };
};
