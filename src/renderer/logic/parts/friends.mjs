// Cat friends: a slow friendship per pair of cats, two-cat play-fights, and napping beside a sleeper.
//
// Bonds grow when a pair cuddle, nap together or finish a play-fight, and fade 2 points a day (friendship.mjs). A pair with a
// bond start play-fights more often and settle next to each other. Everything runs through the engagement core (engage.mjs):
//   play        stalk (9 s at most) -> pounce -> wrestle (tumble side by side) -> chase -> both settle. Both cats carry
//               eng.kind 'play' with each other as partner; the safety ceiling is MAX.play (25 s). Every way out (pet, grab, steer,
//               toy, a window gone, partner removed, either display blocked, quiet, away, pause) is the generic sweep/interrupt,
//               which releases BOTH cats finite; this file only ends a play by interrupt(a, 'done').
//   nap-beside  a visit to a cat who is asleep: the core cuddle (state 'cuddle') made longer (2 to 8 s longer than the cuddle it grew from, 12 to 28 s; the kind's ceiling is 30).
// Play: the deciding cat's play multiplier is the one used (the other cat's is ignored on purpose: it keeps the random stream the same).
// Its own random stream (api.random('friends')): the main one is untouched. `settings.friendship === false` ends both and starts none.
//
// For the app's wiring (main process): brain.part('play') is this object; onBonds(fn) is called with the saved map ({ 'a+b': 0..100 })
// each time a bond changes (feed it to createBondSaver in main/bonds.mjs); finish() reports the latest once more before quit.
import { walkStep, followAttachment } from '../attach.mjs';
import { pairKey } from '../catdef.mjs';
import { CUDDLE_RANGE, spanOf } from '../behavior.mjs';
import * as F from '../friendship.mjs';

const WALK_SPEED = 20;          // px/s per unit of pixel scale (the brain's own)
const PLAY_RANGE = 380;         // px: how far apart two cats may be and still play (grows with the bond)
const PLAY_COOLDOWN = 90;       // s between a pair's play-fights (shorter for close friends)
const STALK_MAX = 9;            // s: a stalk that has not arrived by then is dropped
const CHASE_SPEED = 3;          // times the walking speed
const BOND_GAP = 30;            // s: another gain for the same pair does not count sooner
const DIRTY_S = 120;            // s a pair's value stays "mine" after I changed it (until the saved file has caught up)
const AWAKE = new Set(['stand', 'sit', 'loaf']);
const CALMS = new Set(['sit', 'loaf', 'sleep']);

export function create(api) {
  let r = null;
  const rng = () => (r ??= api.random('friends'))();
  const live = new Map();       // pairKey -> { v, at }
  const dirty = new Map();      // pairKey -> { t: brain time of my last change, sent: the value last emitted for it, ok: the saved map has caught up }
  const bondAt = new Map();     // pairKey -> brain time before which another gain does not count
  const playAt = new Map();     // pairKey -> brain time before which the pair does not start another play-fight
  const grownAt = new Map();    // pairKey -> eng.t0 of the cuddle/nap that already counted
  const eps = new Map();        // cat id -> her play episode (both cats of a pair share one)
  const intent = new Map();     // visitor id -> { partner, sleeping, until }: she set off to settle beside that cat
  const listeners = new Set();

  const on = () => api.settings().friendship !== false;
  const levelOf = (a, b) => (on() ? F.bondLevel(live.get(pairKey(a.id, b.id)), api.now()) : 0);
  const same = (a, b) => a.surface.type !== 'air' && a.surface.type === b.surface.type && a.surface.id === b.surface.id;
  const present = c => !c.gone && !c.exit && !c.enter;
  const saved = () => F.toSaved(live, api.now());
  const emit = () => { if (listeners.size) { const s = saved(); for (const [key, d] of dirty) if (!d.ok) d.sent = s[key] ?? null; for (const fn of listeners) { try { fn(s); } catch { /* a listener failing must not stop a cat */ } } } };

  function befriend(a, b, amount) {
    if (!on()) return;
    const key = pairKey(a.id ?? a, b.id ?? b), t = api.now();
    if (t < (bondAt.get(key) ?? 0)) return;
    bondAt.set(key, t + BOND_GAP);
    live.set(key, F.grow(live.get(key), amount, t));
    dirty.set(key, { t, sent: null, ok: false });
    emit();
  }

  // A pair stays mine until the saved map has caught up with what I last emitted for it (L47: a failed save is retried by the
  // saver, so the pair must not be dropped) and for at least DIRTY_S after my change (the saved file lags by the saver's quiet period).
  const keepMine = (key, t) => { const d = dirty.get(key); return !!d && (!d.ok || t - d.t < DIRTY_S); };

  // Saved bonds arrive with every settings change: take what I do not have or what changed outside (a restore, a prune), but keep
  // my own value for a pair I changed lately.
  function adopt(map) {
    const t = api.now();
    const src = map && typeof map === 'object' ? map : {};
    for (const [key, d] of dirty) {
      if (d.ok) continue;
      if (d.sent == null ? !(key in src) : (typeof src[key] === 'number' && Math.abs(src[key] - d.sent) < 0.011)) d.ok = true;
    }
    for (const [key, val] of Object.entries(src)) {
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      const mine = live.get(key);
      if (mine && keepMine(key, t)) continue;
      if (mine && Math.abs(F.bondValue(mine, t) - val) < 0.011) continue;
      live.set(key, { v: val, at: t });
    }
    for (const key of [...live.keys()]) if (!(key in src) && !keepMine(key, t)) live.delete(key);
  }

  /* ---------- play-fights ---------- */

  const setX = (c, x) => {
    c.x = x;
    if (c.surface.type === 'ledge') { const w = api.world()?.wins.get(c.surface.id); if (w) c.surface.offset = x - w.left; }
  };
  const done = ep => { if (ep.a.eng?.kind === 'play') api.engage.interrupt(ep.a, 'done'); else if (ep.b.eng?.kind === 'play') api.engage.interrupt(ep.b, 'done'); };

  // One walking step of c toward global x; null when the surface is gone from under her (she falls and the play ends).
  function step(ep, c, x, mult, dt) {
    const world = api.world();
    const w = c.surface.type === 'ledge' ? world.wins.get(c.surface.id) : null;
    const scale = api.halfWidth(c) / 18;
    const res = walkStep({ ...c, halfWidth: api.halfWidth(c) }, world, w ? x - w.left : x, WALK_SPEED * scale * mult * (api.modsOf(c).speed ?? 1) * dt);
    if (res.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); return null; }
    if (Math.abs(res.x - c.x) > 0.01) c.facing = res.x > c.x ? 1 : -1;
    c.x = res.x; c.y = res.y;
    if (c.surface.type === 'ledge') c.surface.offset = res.offset;
    return res;
  }

  function startPlay(a, b) {
    if (!api.engage.canStart(a, 'play', b)) return false;
    for (const c of [a, b]) if (c.eng) api.engage.interrupt(c, 'play');   // a lower engagement (a cuddle, a bed place) ends first: nobody is left pointing at a cat who has moved on
    const t = api.now(), ep = { a, b, phase: 'stalk', t0: t, dir: 1, len: 0 };
    api.engage.start(a, 'play', { partner: b.id }); api.engage.start(b, 'play', { partner: a.id });
    eps.set(a.id, ep); eps.set(b.id, ep);
    playAt.set(pairKey(a.id, b.id), t + PLAY_COOLDOWN * (1 - 0.5 * levelOf(a, b)));
    b.facing = a.x > b.x ? 1 : -1;
    api.set(b, 'sit', STALK_MAX + 3);
    a.facing = b.x > a.x ? 1 : -1;
    api.set(a, 'walk', 0, {});
    return true;
  }

  function updatePlay(c, t, dt) {
    const ep = eps.get(c.id);
    if (!ep) return false;
    const { a, b } = ep;
    if (c !== a) {   // the partner is carried by the leader's turn; her own turn only keeps her on her window
      const f = followAttachment({ ...c, halfWidth: api.halfWidth(c) }, api.world());
      if (f.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); } else { c.x = f.x; c.y = f.y; }
      return true;
    }
    const fb = followAttachment({ ...b, halfWidth: api.halfWidth(b) }, api.world());
    if (fb.fall) { api.startFall(b); api.engage.interrupt(b, 'world'); return true; }
    if (ep.phase !== 'chase') { b.x = fb.x; b.y = fb.y; }
    const hw = api.halfWidth(a), el = t - ep.t0, span = spanOf(api.view(a), api.world());
    if (ep.phase === 'stalk') {
      const side = a.x < b.x ? -1 : 1, goal = b.x + side * hw * 2.2;
      const need = Math.abs(goal - a.x), left = Math.max(1.5, STALK_MAX - 2 - el);
      const res = step(ep, a, goal, Math.min(3, Math.max(0.8, need / (WALK_SPEED * (hw / 18) * left))), dt);
      if (!res) return true;
      a.facing = -side;
      if (res.arrived) { ep.phase = 'pounce'; ep.t0 = t; api.set(a, 'bat', 0.5); a.facing = -side; }
      else if (el > STALK_MAX) done(ep);
    } else if (ep.phase === 'pounce') {
      if (el >= 0.5) {
        ep.phase = 'wrestle'; ep.t0 = t; ep.len = 2.5 + rng();
        api.set(a, 'bellyroll', ep.len + 1); api.set(b, 'bellyroll', ep.len + 1);
        setX(a, b.x + (a.x < b.x ? -1 : 1) * hw * 0.9);
      }
    } else if (ep.phase === 'wrestle') {
      const want = Math.floor(el / 0.7) % 2 ? 'bat' : 'bellyroll';   // a tumbles between rolling and batting, side by side
      if (a.state !== want) api.set(a, want, ep.len + 1 - el);
      if (el >= ep.len) {
        ep.phase = 'chase'; ep.t0 = t; ep.len = 3.5 + 1.5 * rng();
        ep.dir = a.x < b.x ? 1 : -1;   // b runs the way with more room; a starts on the other side of her
        if (ep.dir > 0 ? span.x1 - b.x < 6 * hw : b.x - span.x0 < 6 * hw) { ep.dir = -ep.dir; const ax = a.x; setX(a, b.x); setX(b, ax); }
        api.set(a, 'walk', 0, {}); api.set(b, 'walk', 0, {});
        a.facing = b.facing = ep.dir;
      }
    } else if (ep.phase === 'chase') {
      const edge = ep.dir > 0 ? span.x1 - hw : span.x0 + hw;
      const rb = step(ep, b, edge, CHASE_SPEED, dt);
      if (!rb) return true;
      const ra = step(ep, a, b.x - ep.dir * hw * 2.3, CHASE_SPEED * 1.1, dt);
      if (!ra) return true;
      a.facing = b.facing = ep.dir;
      if (el >= ep.len || rb.arrived) { befriend(a, b, 4); a.facing = ep.dir; b.facing = -ep.dir; done(ep); }
    }
    return true;
  }

  // Would she like to play with o now? The roll scales with the bond, the activity setting and her personality's `play`.
  function wantsPlay(c, o, lvl) {
    if (!AWAKE.has(o.state) || !AWAKE.has(c.state) || Math.abs(o.y - c.y) > 4) return false;
    if (Math.abs(o.x - c.x) > PLAY_RANGE * (1 + lvl)) return false;
    if (!api.engage.canStart(c, 'play', o)) return false;
    const span = spanOf(api.view(c), api.world());
    if (span.x1 - span.x0 < 8 * api.halfWidth(c)) return false;
    if (api.now() < (playAt.get(pairKey(c.id, o.id)) ?? 0)) return false;
    const act = api.settings().activity, mood = act === 'playful' ? 1.5 : act === 'calm' ? 0.4 : 1;
    return rng() < (0.10 + 0.25 * lvl) * mood * (api.modsOf(c).play ?? 1);
  }

  // The side of the sleeper to settle on: her usual side, unless another cat is already there.
  function napSpot(c, o) {
    const hw = Math.max(api.halfWidth(c), api.halfWidth(o));
    let side = c.x < o.x ? -1 : 1;
    const taken = s => { const x = o.x + s * hw * 1.6; for (const k of api.cats.values()) if (k !== c && k !== o && present(k) && same(k, o) && Math.abs(k.x - x) < hw * 1.5) return true; return false; };
    if (taken(side) && !taken(-side)) side = -side;
    return api.spaced(c, o.x + side * hw * 1.6);
  }

  function decide(c) {
    if (!on() || c.eng || api.calm() || !api.world() || c.surface.type === 'air' || !api.engage.eligible(c)) return false;
    for (const o of api.cats.values()) {
      if (o === c || !present(o) || !same(c, o) || o.id === api.steeredId() || o.state === 'held') continue;
      const lvl = levelOf(c, o);
      if (!o.eng && wantsPlay(c, o, lvl)) return startPlay(c, o);
      if (lvl > 0 && !o.eng && CALMS.has(o.state) && Math.abs(o.x - c.x) < CUDDLE_RANGE * (1 + 2 * lvl) &&
          rng() < lvl * 0.3 + (o.state === 'sleep' ? 0.15 * lvl : 0)) {
        intent.set(c.id, { partner: o.id, sleeping: o.state === 'sleep', until: api.now() + 40 });
        api.walkTo(c, napSpot(c, o), { then: 'cuddle', partner: o.id });
        return true;
      }
    }
    return false;
  }

  const endAll = reason => { for (const c of api.cats.values()) if (c.eng && (c.eng.kind === 'play' || c.eng.kind === 'nap-beside')) api.engage.interrupt(c, reason); };

  return {
    kinds: ['play', 'nap-beside'],

    decide,

    update(c, t, dt) { return c.eng.kind === 'play' ? updatePlay(c, t, dt) : false; },

    valid(c) {
      if (c.eng.kind === 'play') return eps.has(c.id);
      return c.state === 'cuddle' ? true : 'done';   // a nap that ended by itself (her state ran out): forgotten
    },

    onBreak(c) {
      const ep = eps.get(c.id);
      if (ep) { eps.delete(ep.a.id); eps.delete(ep.b.id); }
      intent.delete(c.id);
    },

    tick(t) {
      if (!on()) { endAll('world'); intent.clear(); return; }
      for (const [id, i] of intent) if (t > i.until) intent.delete(id);
      for (const c of api.cats.values()) {
        const e = c.eng;
        if (!e || e.partner == null || (e.kind !== 'cuddle' && e.kind !== 'nap-beside')) continue;
        const o = api.cats.get(e.partner);
        if (!o) continue;
        // A visit to a sleeper that has just become a cuddle: it is a nap beside her, and lasts longer.
        const i = intent.get(c.id) || intent.get(o.id);
        if (e.kind === 'cuddle' && i && i.sleeping && (i.partner === o.id || i.partner === c.id) && o.eng?.kind === 'cuddle') {
          api.engage.start(c, 'nap-beside', { partner: o.id, now: e.t0 }); api.engage.start(o, 'nap-beside', { partner: c.id, now: e.t0 });
          const dur = c.dur + 2 + 6 * rng();
          c.dur = o.dur = dur;
          intent.delete(c.id); intent.delete(o.id);
        }
        if (c.id < o.id) {
          const key = pairKey(c.id, o.id);
          if (grownAt.get(key) !== c.eng.t0) { grownAt.set(key, c.eng.t0); befriend(c, o, 3); }
        }
      }
    },

    settings(s) {
      if (s.friendship === false) { endAll('world'); intent.clear(); }
      adopt(s.bonds);
    },

    finish() { emit(); },

    /* ---------- for the app, the simulator and the tests ---------- */
    // A restore or a reset replaced the settings: whatever the part had not saved is no longer wanted.
    forgetPending() { dirty.clear(); },
    onBonds(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    bonds: saved,                                             // { 'a+b': 0..100 } as settings.json holds it, faded to now
    friendship: (idA, idB) => F.bondValue(live.get(pairKey(idA, idB)), api.now()),   // 0..100 right now
    episode: id => { const e = eps.get(id); return e ? { phase: e.phase, leader: e.a.id, partner: e.b.id, dir: e.dir } : null; },
    get playing() { return eps.size > 0; },
    // Set off a play-fight between two cats now (the simulator and tests; the cats start them themselves too).
    playTogether(idA, idB) {
      const a = api.cats.get(idA), b = api.cats.get(idB);
      if (!on() || !api.world() || !a || !b || a === b || !same(a, b) || !AWAKE.has(a.state) || !AWAKE.has(b.state)) return false;
      return startPlay(a, b);
    },
    // Let `visitor` settle beside `sleeper`, who falls asleep where she is, as she would by herself; true when she sets off.
    napTogether(sleeperId, visitorId) {
      const s = api.cats.get(sleeperId), v = api.cats.get(visitorId);
      if (!on() || !api.world() || !s || !v || s === v || !same(s, v) || !api.engage.eligible(s) || !api.engage.eligible(v) || s.eng || v.eng) return false;
      api.set(s, 'sleep', 90);
      intent.set(v.id, { partner: s.id, sleeping: true, until: api.now() + 40 });
      api.walkTo(v, napSpot(v, s), { then: 'cuddle', partner: s.id });
      return true;
    },
  };
}
