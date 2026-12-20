// Window play (1.9.0): the cats play with your windows, gently. Nothing here moves, closes or covers a window.
//   ambush   a cat on a floor lies in wait at the side edge of a window that reaches that floor, half behind it (the overlay
//            clips her at the edge: frame.cats[i].clip = { x, side }, the HIDDEN side), and pounces on the cursor when it
//            passes close on the open side. Engagement `ambush` (she shows her loaf; the engagement owns the clip).
//   startle  a window she sits on is dragged fast: wide eyes, a hop and a shake, once per drag. Engagement `startle`.
//   knock    a toy tossed to a cat on a window top lies on that top; she walks round it and bats it off the edge, then goes
//            down after it with the ordinary toy play. The toy is core brain state: the part takes it (api.toy) while it lies
//            on a window and hands it back to fall the moment its window moves, closes or is covered.
// Every exit (the window closes, moves more than 3 px, is covered, no longer reaches the floor, the screen is blocked, the
// display unplugs, away, pause, quiet, steering...) is the engagement's `valid` / the engage sweep, once per tick, so a clip is
// never left behind: the sweep ends her and the same frame has no clip. The window's own edge is what the clip follows.
// Random draws come from the part's own stream (api.random('windowplay')), so a cat who never takes part in any of this is
// draw-for-draw the cat she was.
import { floorById, clampToFloor } from '../surfaces.mjs';
import { metrics } from '../metrics.mjs';
import { TOY } from '../props.mjs';
import * as W from '../windowplay.mjs';
import { bodyBox } from '../laser.mjs';

const AWAKE = new Set(['stand', 'sit', 'loaf']);
const STARTLEABLE = new Set(['stand', 'sit', 'loaf', 'walk', 'sleep', 'stretch', 'sniff']);
const PENDING_FOR = 45;   // s a walk to a hiding place may take before it is forgotten

export const create = api => {
  const rng = api.random('windowplay');
  const between = (a, b) => a + rng() * (b - a);
  const lie = new Map();        // cat id -> { spot, pounce, lastEdge, movedAt, alertAt } while she lies in wait (the last two: when the edge moved, when the pointer was near)
  const pending = new Map();    // cat id -> { spot, until } while she walks to her hiding place
  const cool = new Map();       // cat id -> not before (the same cat does not lie in wait again at once)
  const ride = W.createRideTracker();
  let displays = [];
  let winToy = null;            // { id, x, y, display, left0, top0, nextPlay }: the toy lying on a window top
  let pounceAt = -1e9;

  const off = () => api.settings().windowPlay === false;   // the Window play switch (Settings > Behaviours, tray > More > Behaviours)
  const blocked = id => !!api.world()?.blocked?.has(id);
  const present = c => c && !c.gone && !c.exit && !c.enter;
  const taken = except => {
    const keys = new Set(), t = api.now();
    for (const [id, l] of lie) if (id !== except) keys.add(l.spot.key);
    for (const [id, p] of pending) if (id !== except && p.until > t) keys.add(p.spot.key);
    return keys;
  };

  /* ---------- lying in wait ---------- */

  // The spots she could take now: reaching her floor, with open floor beside them, not another cat's edge, and not on top of
  // another cat (the ordinary walk's spacing rule).
  function spotsFor(c, at = c) {
    const world = api.world();
    if (!world) return [];
    const used = taken(c.id);
    const cat = { x: at.x, surface: c.surface, halfWidth: api.halfWidth(c) };
    return W.ambushSpots(cat, world, blocked).filter(s => !used.has(s.key) && api.spaced(c, s.tx) === s.tx);
  }

  function begin(c, spot) {
    const world = api.world();
    if (!world || !present(c) || !W.spotValid(spot, c.surface.id, world, blocked) || !api.engage.canStart(c, 'ambush')) return false;
    if (c.eng) api.engage.interrupt(c, 'ambush');   // she was in a lower engagement (a cuddle, a nap beside a friend): end it first, so no partner is left pointing at her
    api.engage.start(c, 'ambush');
    c.facing = spot.facing;
    api.set(c, 'loaf', between(...W.LIE));
    const w = world.wins.get(spot.id);
    lie.set(c.id, { spot, pounce: null, lastEdge: spot.side === 'left' ? w.left : w.right, movedAt: -1e9, alertAt: -1e9 });
    return true;
  }

  function decide(c) {
    if (off()) { pending.delete(c.id); return false; }
    const p = pending.get(c.id);
    if (p) {   // she has walked to her hiding place (or something else made her decide): lie down only if she is there
      pending.delete(c.id);
      if (api.now() <= p.until && Math.abs(c.x - p.spot.tx) < 8 && !taken(c.id).has(p.spot.key)) return begin(c, p.spot);
      return false;
    }
    if (c.eng || !api.world() || c.surface.type !== 'floor' || api.now() < (cool.get(c.id) ?? 0)) return false;
    if (!api.engage.canStart(c, 'ambush')) return false;   // quiet, reduce motion, cursor play off, steering, away, blocked...
    const chance = W.CHANCE[api.reduced() ? 'calm' : api.settings().activity] ?? W.CHANCE.normal;
    if (rng() >= chance) return false;
    const spots = spotsFor(c);
    if (!spots.length) return false;
    const spot = spots[Math.floor(rng() * spots.length)];
    pending.set(c.id, { spot, until: api.now() + PENDING_FOR });
    api.walkTo(c, spot.tx, { then: 'ambush' });   // arrive() ends in decide(), which comes back here
    return true;
  }

  const heightOf = c => { const s = api.settings(); return metrics(s.look, c.def, 'loaf', s.size, c.pick, api.sizeOf(c)).height; };
  const cursorDisplay = (x, y) => displays.find(d => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height);

  function pounce(c, x) {
    const world = api.world(), l = lie.get(c.id), f = floorById(world, c.surface.id);
    if (!l || !f) return false;
    // She lands short of the pointer by her own half-width and 16 px (the laser's body box), so the next click there cannot land on her.
    const st = api.settings(), stop = bodyBox(st.look, c.def, st.size, api.sizeOf(c)).half + 16;
    const reach = Math.max(0, Math.min(W.pounceReach(x, c.x), Math.abs(x - c.x) - stop));
    const limit = x - c.facing * stop;   // the nearest she may stand to the pointer
    const tx = api.spaced(c, clampToFloor(f, c.x + c.facing * reach, api.halfWidth(c)));   // the walk's own spacing rule: she does not land on a cat standing in her way
    if (c.facing * (tx - limit) > 0) return false;   // that spacing would push her past the stop line toward the pointer: no pounce, she keeps lying in wait
    l.pounce = { t0: api.now(), x0: c.x, tx: clampToFloor(f, tx, api.halfWidth(c)) };
    api.set(c, 'stand', W.POUNCE_SECONDS);   // the engagement stays: it owns the clip until she is out
    pounceAt = api.now();
    return true;
  }

  function cursor(x, y, moved) {
    if (!lie.size) return false;
    const s = api.settings(), t = api.now();
    const d = cursorDisplay(x, y);   // one lookup per poll
    if (d) for (const [id, l] of lie) {   // a pointer close to a lying cat keeps the brain tick awake (it draws the leap), moved or not
      const c = api.cats.get(id);
      if (c && api.displayOf(c) === d.id && W.cursorNear({ x, y }, c, heightOf(c))) l.alertAt = t;
    }
    if (!moved) return false;
    if (s.cursorPlay === false || s.paused || api.calm() || api.reduced() || t - pounceAt < W.POUNCE_GAP) return false;
    if (!d || d.covered) return false;   // the cursor is on her screen (and the screen is not given over to a full-screen app)
    for (const [id, l] of lie) {
      const c = api.cats.get(id);
      if (!c || l.pounce || !c.eng || c.eng.kind !== 'ambush' || api.displayOf(c) !== d.id) continue;
      if (W.pounceReady({ x, y }, c, heightOf(c), t - c.eng.t0) && pounce(c, x)) return true;   // one leap per move: the first cat there
    }
    return false;
  }

  /* ---------- riding a dragged window ---------- */

  function startleOn(winId) {
    if (off()) return;
    for (const c of api.cats.values()) {
      if (!present(c) || c.surface.type !== 'ledge' || c.surface.id !== winId || c.eng || !STARTLEABLE.has(c.state)) continue;
      if (!api.engage.canStart(c, 'startle')) continue;   // quiet or focus, steered, held, blocked screen, airborne, away
      api.engage.start(c, 'startle');
      api.set(c, 'stand', W.STARTLE_SECONDS);
    }
  }

  /* ---------- the toy on a window top ---------- */

  function handBack(t, delay = 0.35) {
    const w = winToy;
    winToy = null;
    const world = api.world();
    if (!w || !world || world.blocked.has(w.display) || !floorById(world, w.display)) return;
    api.toy.put({ x: w.x, y: w.y, vx: 0, vy: 0, floor: w.display, nextPlay: t + delay });   // the core toy falls from here, and the usual toy play takes over
  }

  // A toy that has just been tossed (api.toy.tossed(): once, still at rest) to a cat on a window top lies on that top instead.
  function tryLand(toy, t) {
    const world = api.world();
    if (off() || !world || api.calm()) return;
    for (const c of api.cats.values()) {
      if (!present(c) || c.eng || c.surface.type !== 'ledge' || api.displayOf(c) !== toy.floor) continue;
      if (Math.abs(c.x + c.facing * 80 - toy.x) > 1.5) continue;   // tossToy puts it 80 px in front of the nearest cat
      const piece = world.ledges.find(l => l.id === c.surface.id && c.x >= l.x0 && c.x <= l.x1 && !world.blocked.has(l.display));
      const w = piece && world.wins.get(piece.id);
      const x = piece && W.toyLanding(piece, c.x, api.halfWidth(c));
      if (x == null || !w) return;
      winToy = { id: piece.id, x, y: piece.y - 7, display: piece.display, left0: w.left, top0: w.top, nextPlay: t + 0.8 };
      api.toy.take();
      return;
    }
  }

  function toyTick(t) {
    const toy = api.toy.tossed();
    if (toy) {
      winToy = null;   // a new toss replaces any toy lying on a window, as it replaces the one on the floor
      tryLand(toy, t);
    }
    if (!winToy) return;
    if (off()) return handBack(t, 0.1);   // the switch was turned off with a toy on a window: it falls
    const world = api.world(), w = winToy, win = world.wins.get(w.id);
    const piece = win && world.ledges.find(l => l.id === w.id && w.x >= l.x0 && w.x <= l.x1 && !world.blocked.has(l.display));
    if (!win || !piece || Math.abs(win.left - w.left0) >= W.EDGE_MOVED || Math.abs(win.top - w.top0) >= W.EDGE_MOVED) return handBack(t, 0.1);   // closed, moved or covered: it falls
    if (api.calm() || t < w.nextPlay) return;
    let best = null, bestD = Infinity;
    for (const c of api.cats.values()) {
      if (!present(c) || c.eng || c.surface.type !== 'ledge' || c.surface.id !== w.id) continue;
      if (!(AWAKE.has(c.state) || (c.state === 'walk' && !c.data.next)) || !api.engage.canStart(c, 'toy')) continue;
      const d = Math.abs(c.x - w.x);
      if (d < bestD) { best = c; bestD = d; }
    }
    if (!best) return;
    const plan = W.knockPlan(piece, w.x, api.halfWidth(best));
    if (Math.abs(best.x - plan.stand) > 6) api.walkTo(best, plan.stand, { then: 'toy' });
    else {
      best.facing = plan.dir;
      api.set(best, 'bat', 0.45);
      api.engage.start(best, 'toy');
      winToy = null;
      api.toy.put({ x: w.x, y: w.y, vx: plan.speed, vy: -120, floor: w.display, nextPlay: t + 0.4 });
    }
    w.nextPlay = t + 0.4;
  }

  /* ---------- the hooks ---------- */

  return {
    kinds: ['ambush', 'startle'],

    decide,
    cursor,

    update(c, t) {
      const e = c.eng;
      if (e.kind === 'startle') {
        if (t - e.t0 < W.STARTLE_SECONDS) return false;   // the default branch keeps her on her window
        api.engage.finish(c);
        if (c.state === 'stand') api.set(c, 'sit', between(2, 4));
        return true;
      }
      const l = lie.get(c.id);
      if (!l) return false;
      if (l.pounce) {
        const u = Math.min(1, (t - l.pounce.t0) / W.POUNCE_SECONDS), f = floorById(api.world(), c.surface.id);
        c.x = l.pounce.x0 + (l.pounce.tx - l.pounce.x0) * u;
        if (f) c.y = f.y;
        if (u >= 1) api.engage.interrupt(c, 'pounced');
        return true;
      }
      if (t - c.t0 >= c.dur) { api.engage.interrupt(c, 'timeout'); return true; }
      return false;
    },

    valid(c, world, ctx) {
      if (off()) return false;   // the switch: lying cats and startles end in one sweep
      if (c.eng.kind === 'startle') return true;
      const l = lie.get(c.id);
      if (!l || ctx.reduced || ctx.cursorPlay === false) return false;   // reduce motion or cursor play turned off: nothing to wait for
      return W.spotValid(l.spot, c.surface.id, world, ctx.blocked);
    },

    onBreak(c, reason) {
      if (c.eng?.kind !== 'ambush') return;
      lie.delete(c.id);
      cool.set(c.id, api.now() + (reason === 'pounced' || reason === 'timeout' ? between(...W.AFTER) : 20));
    },

    breakAll(reason) {
      pending.clear();
      if (winToy && reason !== 'paused') winToy = null;   // away, quiet, no screens: the toy goes, as the one on the floor does
    },

    world(next) {
      displays = next.displays || [];
      const world = api.world(), t = api.now();
      const ids = ride.sample(next.windows || [], t);
      if (!world) return;
      for (const l of lie.values()) {   // the window under a lying cat moved (any amount): the clip follows its edge at the moving rate for a while
        const w = world.wins.get(l.spot.id), edge = w && (l.spot.side === 'left' ? w.left : w.right);
        if (edge != null && edge !== l.lastEdge) { l.lastEdge = edge; l.movedAt = t; }
      }
      for (const id of ids) startleOn(id);
    },

    tick(t) {
      for (const map of [lie, pending, cool]) for (const id of map.keys()) if (!api.cats.has(id)) map.delete(id);
      for (const [id, l] of lie) if (api.cats.get(id)?.eng?.kind !== 'ambush') lie.delete(id);   // M4: she lost her ambush by a path that skipped onBreak
      toyTick(t);
    },

    input(ev) {
      if (winToy && ev.type === 'grab' && ev.id === TOY) handBack(api.now(), 0.35);   // the core toy takes the grab from here
      return false;
    },

    decorate(c, out) {
      const e = c.eng;
      if (!e) return;
      const hw = api.halfWidth(c);
      if (e.kind === 'ambush') {
        const l = lie.get(c.id), w = l && api.world()?.wins.get(l.spot.id);
        if (w) out.clip = { x: l.spot.side === 'left' ? w.left : w.right, side: W.hiddenSide(l.spot.side) };
        if (l?.pounce) {
          out.lift = hw * 0.85 * Math.sin(Math.PI * Math.min(1, (api.now() - l.pounce.t0) / W.POUNCE_SECONDS));
          out.face = 'wide';
        }
      } else if (e.kind === 'startle') {
        const el = api.now() - e.t0;
        out.lift = hw * 0.85 * W.hopOf(el);
        out.tilt = W.shakeOf(el);   // never together with a clip: one engagement per cat
        out.face = 'wide';
      }
    },

    frameOverrides: ['toy'],   // the one core frame key a part may replace: a toy lying on a window top is drawn from here (L25)
    frame() { return winToy ? { toy: { x: winToy.x, y: winToy.y } } : null; },

    moving(t) {
      // A cat lying in wait needs the moving rate only while the window under her moves (the clip follows its edge; for 1.5 s after), while
      // the pointer is near enough to start a pounce (the brain tick draws the leap; 1.5 s after) and during the pounce. Otherwise it rests.
      for (const l of lie.values()) if (l.pounce || t - l.movedAt < 1.5 || t - l.alertAt < 1.5) return true;
      for (const c of api.cats.values()) if (c.eng && (c.eng.kind === 'startle' || lie.get(c.id)?.pounce)) return true;
      return false;
    },

    /* ---------- for the simulator and the tests ---------- */
    get toyOnWindow() { return winToy ? { ...winToy } : null; },
    lying: id => (lie.has(id) ? { ...lie.get(id).spot, pounce: !!lie.get(id).pounce } : null),
    spotsFor: id => { const c = api.cats.get(id); return c ? spotsFor(c) : []; },
    // Send a cat to lie in wait at `which` = { id: window id, side } (the simulator and tests; she decides to herself too).
    // `instant`: she is put at the spot and lies down at once.
    ambushAt(id, which, { instant = false } = {}) {
      const c = api.cats.get(id), world = api.world();
      if (!c || !world || !present(c) || c.surface.type !== 'floor') return false;
      const side = world.sides.find(s => s.id === which.id && s.side === which.side);
      if (!side) return false;
      const spot = spotsFor(c, instant ? { x: side.x } : c).find(s => s.id === which.id && s.side === which.side);
      if (!spot || !api.engage.canStart(c, 'ambush')) return false;
      if (instant) {
        c.x = spot.tx; c.y = floorById(world, c.surface.id).y;
        return begin(c, spot);
      }
      pending.set(c.id, { spot, until: api.now() + PENDING_FOR });
      api.walkTo(c, spot.tx, { then: 'ambush' });
      return true;
    },
  };
};
