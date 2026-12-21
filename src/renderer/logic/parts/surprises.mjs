// Rare surprises, as a part: a snow plough that clears a deep drift (now and then only a window top, with a small plough), and a shooting
// star at night. Santa's sleigh and the cat facts (later tasks) share the same slot and gate but keep their own clocks.
//
// When: a surprise may start only while it is ALLOWED (the Surprises switch on, not paused, hidden or away, not quiet or in a focus
// session, not Reduce motion, the PC not idle, a screen that is not covered, at least one cat out) and its own condition holds (the
// plough: it is snow season and the floor drift holds at least 12 of 16 steps; the star: it is night by the Day-and-presence clock).
// The wait (logic/surprises.mjs) counts only seconds that are allowed AND ready, at most 30 s a tick; no timer is ever created: the
// part's tick is a countdown, it returns at once while the switch is off, and `moving()` is false and `frame()` is null while idle.
// An event is removed within one tick of any gate closing (and at once by breakAll), and every cat it engaged is released finite.
//
// The cats' side is the engagement kind `surprise` (level 1, transient, 60 s): one free cat near the plough's starting end may trot after
// it (two body widths behind, released when it ends); awake cats on the star's screen look up for 3 to 5 s (wide eyes). A cat that is
// merely standing in the plough's way is not touched: she keeps her place, and her snow lift steps down with the drift. Nothing here is
// ever hit-tested; the frame keys are `frame.plough = { x, y, dir, mini, mound, display, owner }` and `frame.star = { x, y, ang, alpha,
// display, owner }` (`owner`: the origin { x, y } of the display whose overlay draws it), both absent unless an event runs.
//
// Seams: `api.offer('surprise')` is the shared slot { allowed, claim, release, holder, register } (see logic/surprises.mjs `createSlot`); the plough
// thins the snow only through the snow pile's own `offer` (it can only lower). `surprise: true` asks the brain for the Graphics-set rate.
import { walkStep, followAttachment } from '../attach.mjs';
import { catScale } from '../settings.mjs';
import { pileStep } from '../snowpile.mjs';
import { surprisesAllowed, createScheduler, createSlot, MAX_DT } from '../surprises.mjs';
import { PLOUGH_DEEP_STEP, MINI_SHARE, pickRun, ploughX, ploughProgress, ploughDepth, followTarget, runStillValid } from '../plough.mjs';
import { STAR_SECONDS, LOOK_SECONDS, starPath, starAt, starAlpha } from '../star.mjs';

const WALK_SPEED = 20;          // px/s per unit of pixel scale (the brain's own)
const TROT = 1.8;               // of the walking speed: the greet trot (parts/presence.mjs)
const FOLLOW_RANGE = 500;       // px from the plough's starting end within which a cat may follow
const FOLLOW_CHANCE = 0.5;
const LOOK_CHANCE = 0.8;
const TAIL = 0.6;               // s the brain keeps its moving rate after an event (the last frame clears the overlay)
const STARTERS = new Set(['stand', 'sit', 'loaf']);   // a cat in one of these (or a plain walk) may take part

export function create(api) {
  let r = null;
  const rng = () => (r ??= api.random('surprises'))();
  const sched = createScheduler(rng);
  const slot = createSlot();
  const ready = new Set();       // reused: the kinds whose own condition holds
  const roles = new Map();       // cat id -> { role: 'follow' } | { role: 'look', until }
  let event = null;              // { kind, t0, display, run?, y?, depth0?, path?, endAt }
  let displays = [];             // the last world input's displays
  let lastT = null, endedAt = -1e9;
  let demanding = false;         // true only inside surpriseNow(): a registered kind's claim then skips the 300 s gap (a person asked)

  const present = c => !c.gone && !c.exit && !c.enter;
  const settings = () => api.settings();
  const hw = c => api.halfWidth(c);
  const pile = () => api.offer('snowwatch');

  // Cats that are out, on a screen that is not covered, whether or not they are engaged (a follower or a looker never ends her own event).
  function outCats(world) {
    let n = 0;
    for (const c of api.cats.values()) if (present(c)) { const d = api.displayOf(c); if (d != null && !world.blocked.has(d)) n++; }
    return n;
  }
  const outDisplays = world => {
    const set = new Set();
    for (const c of api.cats.values()) if (present(c)) { const d = api.displayOf(c); if (d != null && !world.blocked.has(d)) set.add(d); }
    return set;
  };
  // The one gate: used to start an event and to keep it going. It does not test the slot.
  const allowedNow = world => !!world && surprisesAllowed({ settings: settings(), calm: api.calm(), reduced: api.reduced(), awayPc: !!api.part('idlesleep')?.awayPc, world, outCats: outCats(world) });

  // "Surprise me": the kinds a person may start right now. Later surprises (Santa's sleigh, a cat fact) register theirs through `offer.register`.
  const registry = new Map();   // kind -> { can(): boolean, start(): boolean }
  const offer = Object.freeze({
    allowed: () => allowedNow(api.world()),
    claim: (kind, t) => slot.claim(kind, t, demanding),
    release: (kind, t) => slot.release(kind, t),
    holder: () => slot.holder(),
    // register(kind, { can, start }): `can()` says whether the surprise could run now (its own condition: December for Santa; the common gate and the free slot are
    // checked here, not by `can`); `start()` starts it (it claims the slot itself, with `offer.claim`) and returns whether it did. A kind registers once.
    register(kind, impl) {
      if (typeof kind !== 'string' || !kind || kind === 'plough' || kind === 'star' || registry.has(kind)) throw new Error(`the surprise "${kind}" is already registered`);
      if (typeof impl?.can !== 'function' || typeof impl?.start !== 'function') throw new Error(`the surprise "${kind}" needs can() and start()`);
      registry.set(kind, impl);
    },
  });

  const ownerOf = d => { const k = displays.find(o => o.id === d); return k ? { x: k.bounds.x, y: k.bounds.y } : null; };
  const takesPart = c => present(c) && !c.eng && (STARTERS.has(c.state) || (c.state === 'walk' && !c.data.next)) && api.engage.canStart(c, 'surprise');
  const onRunSurface = (c, run) => (run.kind === 'floor' ? c.surface.type === 'floor' : c.surface.type === 'ledge') && c.surface.id === run.id;
  const chance = (p, opts) => (opts.roll != null ? opts.roll >= 1 : rng() < p);   // `roll` 1 / 0 is the test seam: every chance passes / fails

  /* ---------- starting ---------- */

  // The inputs pickRun needs, from the pile as it lies (every step 16 when `force`). Null without a snow pile part or out of snow season.
  function ploughInputs(world, force) {
    const o = pile();
    if (!o || !api.snowSeason()) return null;
    const winSteps = new Map();
    for (const l of world.ledges) winSteps.set(l.id, force ? 16 : pileStep(o.windowDepth(l.id)));
    return { o, displays: outDisplays(world), floorStep: force ? 16 : pileStep(o.floorDepth()), winSteps };
  }
  // Could a plough run now (on the floor, or as a small one on a deep window top)? A dry run: it draws nothing from the random stream.
  function ploughPossible(world) {
    const inp = ploughInputs(world, false);
    return !!inp && !!(pickRun(world, () => 0, { ...inp, mini: false }) || pickRun(world, () => 0, { ...inp, mini: true }));
  }

  function beginPlough(t, opts) {
    const world = api.world(), force = !!opts.force;
    const inp = ploughInputs(world, force);
    if (!inp) return false;
    const { o } = inp;
    const mini = opts.mini ?? rng() < MINI_SHARE;
    const run = pickRun(world, rng, { displays: inp.displays, floorStep: inp.floorStep, winSteps: inp.winSteps, mini });
    if (!run) return false;
    if (!slot.claim('plough', t, force || !!opts.demand)) return false;
    event = { kind: 'plough', t0: t, display: run.display, run, y: run.y, depth0: run.kind === 'floor' ? o.floorDepth() : o.windowDepth(run.id), endAt: (run.x1 - run.x0) / run.speed };
    // One free cat near the starting end may trot after it.
    const startX = run.dir > 0 ? run.x0 : run.x1;
    let best = null;
    for (const c of api.cats.values()) {
      if (!takesPart(c) || !onRunSurface(c, run) || Math.abs(c.x - startX) > FOLLOW_RANGE) continue;
      if (!best || Math.abs(c.x - startX) < Math.abs(best.x - startX)) best = c;
    }
    if (best && chance(FOLLOW_CHANCE, opts)) {
      api.engage.start(best, 'surprise', { max: event.endAt + 4 });
      api.set(best, 'walk', event.endAt + 4, {});
      best.facing = run.dir;
      roles.set(best.id, { role: 'follow' });
    }
    return true;
  }

  function beginStar(t, opts) {
    const world = api.world();
    if (!opts.force && !api.part('idlesleep')?.night) return false;
    const ds = [...outDisplays(world)].sort((a, b) => a - b);
    if (!ds.length) return false;
    const display = ds[Math.min(ds.length - 1, Math.floor(rng() * ds.length))];
    const bounds = displays.find(o => o.id === display)?.bounds;
    if (!bounds) return false;
    if (!slot.claim('star', t, !!opts.force || !!opts.demand)) return false;
    const path = starPath(bounds, rng);
    event = { kind: 'star', t0: t, display, path, endAt: STAR_SECONDS };
    for (const c of api.cats.values()) {
      if (api.displayOf(c) !== display || !takesPart(c) || !chance(LOOK_CHANCE, opts)) continue;
      const look = LOOK_SECONDS[0] + rng() * (LOOK_SECONDS[1] - LOOK_SECONDS[0]);
      api.engage.start(c, 'surprise', { max: look + 2 });
      api.set(c, 'sit', look, {});
      c.facing = starAt(path, 0.5).x >= c.x ? 1 : -1;
      roles.set(c.id, { role: 'look', until: t + look });
      event.endAt = Math.max(event.endAt, look);
    }
    return true;
  }

  // A scheduled start (the countdown) has no opts; Surprise me, a demand or a force is on demand and must not disturb the natural wait.
  function begin(kind, t, opts = {}) {
    const prior = sched.left(kind);
    const ok = kind === 'plough' ? beginPlough(t, opts) : kind === 'star' ? beginStar(t, opts) : false;
    if (ok && event) { event.onDemand = !!(opts.force || opts.demand); event.prior = prior; }
    return ok;
  }

  // `cut`: a gate closed it (not its own end). Cut before half-way it counts as not having happened: a scheduled event is tried again after
  // 60 s of allowed, ready time (never inside the slot's 300 s gap), an on-demand one leaves the natural wait as it was. Half-way is measured
  // on the streak for the star (the cats looking up keep the event open longer).
  function stop(cut = false) {
    const e = event;
    if (!e) return;
    event = null; endedAt = api.now();
    for (const id of [...roles.keys()]) { const c = api.cats.get(id); if (c?.eng?.kind === 'surprise') api.engage.interrupt(c, 'done'); }
    roles.clear();
    const span = e.kind === 'star' ? Math.min(STAR_SECONDS, e.endAt) : e.endAt;
    if (cut && (api.now() - e.t0) / span < 0.5) { if (e.onDemand) sched.keep(e.kind, e.prior); else sched.done(e.kind, true); } else sched.done(e.kind);
    slot.release(e.kind, api.now());
  }

  /* ---------- the cats ---------- */

  function follow(c, t, dt, role) {
    const world = api.world(), run = event.run, win = c.surface.type === 'ledge' ? world.wins.get(c.surface.id) : null;
    const goal = followTarget(run, ploughX(run, t - event.t0), 2 * hw(c));
    const step = WALK_SPEED * catScale(settings().size, api.sizeOf(c)) * TROT * (api.modsOf(c).speed ?? 1) * dt;
    const res = walkStep({ ...c, halfWidth: hw(c) }, world, win ? goal - win.left : goal, step);
    if (res.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); return; }
    const moved = Math.abs(res.x - c.x) > 0.01;
    c.x = res.x; c.y = res.y;
    if (c.surface.type === 'ledge') c.surface.offset = res.offset;
    c.facing = run.dir;
    if (moved && c.state !== 'walk') api.set(c, 'walk', event.endAt + 4, {});
    else if (!moved && c.state === 'walk') api.set(c, 'stand', event.endAt + 4, {});
  }

  return {
    kinds: ['surprise'],
    surprise: true,   // asks the brain for the Graphics-set surprise rate (surpriseFps) while only such parts are moving

    // The tray key: what the Play > Surprise me item depends on (who holds the slot, else whether the gate is open), so the menu is rebuilt when a surprise
    // starts or ends and when the gate opens or closes (cats back in, the PC no longer idle). Two cat loops, read once per brain step.
    activities() { return { surprise: slot.holder() ?? (allowedNow(api.world()) ? 'open' : 'shut') }; },

    valid(c) { return !!event && roles.has(c.id); },
    onBreak(c) { roles.delete(c.id); },

    update(c, t, dt) {
      const role = roles.get(c.id);
      if (!event || !role) { if (c.eng?.kind === 'surprise') api.engage.interrupt(c, 'done'); return true; }
      if (role.role === 'follow') { follow(c, t, dt, role); return true; }
      const f = followAttachment({ ...c, halfWidth: hw(c) }, api.world());   // she keeps her place (the window under her may move)
      if (f.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); return true; }
      c.x = f.x; c.y = f.y;
      if (t >= role.until) api.engage.interrupt(c, 'done');
      return true;
    },

    // Wide eyes while she looks up at the star.
    decorate(c, out) { if (c.eng?.kind === 'surprise' && roles.get(c.id)?.role === 'look') out.face = 'wide'; },

    tick(t) {
      const dt = lastT == null ? 0 : Math.min(MAX_DT, Math.max(0, t - lastT));
      lastT = t;
      if (!event) {
        if (settings().surprises === false) return;          // switched off: not even a countdown
        const world = api.world();
        if (!world || !allowedNow(world)) return;            // the wait counts only while a surprise would be allowed
        ready.clear();
        const o = pile();
        if (o && api.snowSeason() && pileStep(o.floorDepth()) >= PLOUGH_DEEP_STEP) ready.add('plough');
        if (api.part('idlesleep')?.night) ready.add('star');
        const kind = sched.step(dt, ready, slot.holder() !== null);
        if (kind && !begin(kind, t)) sched.done(kind, true);
        return;
      }
      const world = api.world();
      if (!world || !allowedNow(world)) { stop(true); return; }
      if (event.kind === 'plough') {
        const run = event.run, o = pile();
        if (!api.snowSeason() || !runStillValid(run, world)) { stop(true); return; }
        if (run.kind === 'window') { const l = world.ledges.find(k => k.id === run.id); if (l) event.y = l.y; }
        const p = ploughProgress(run, t - event.t0);
        if (o) { if (run.kind === 'floor') o.lowerFloor(ploughDepth(event.depth0, p)); else o.lowerWindow(run.id, ploughDepth(event.depth0, p)); }
        if (p >= 1) stop();
      } else if (world.blocked.has(event.display)) stop(true);
      else if (t - event.t0 >= event.endAt) stop();
    },

    // Away, pause, quiet and a lost world end the event at once: the next frame has none.
    breakAll() { stop(true); },
    settings(s) { if (s.surprises === false) stop(true); },
    world(input) { displays = input?.displays || []; },

    moving: t => !!event || t - endedAt < TAIL,

    frame(t) {
      if (!event) return null;
      const el = t - event.t0;
      if (event.kind === 'plough') {
        const run = event.run;
        return { plough: { x: ploughX(run, el), y: event.y, dir: run.dir, mini: run.mini, mound: 0.25 + 0.75 * ploughProgress(run, el), display: event.display, owner: ownerOf(event.display) } };
      }
      const u = el / STAR_SECONDS;
      if (u >= 1) return null;   // the streak is over; the lookers are still looking up
      const s = starAt(event.path, Math.max(0, u));
      return { star: { x: s.x, y: s.y, ang: s.ang, alpha: starAlpha(Math.max(0, u)), display: event.display, owner: ownerOf(event.display) } };
    },

    offer,

    /* ---------- for the simulator, the tray and the tests ---------- */
    // Start one now: false when a gate is closed, one is running, or the kind cannot run. `force` skips the schedule, the depth and the night test
    // (never a gate, never the snow season); `mini` picks a window top for the plough; `roll` 1 or 0 makes every cat's chance pass or fail.
    call(kind, opts = {}) {
      if (event) return false;
      const world = api.world();
      if (!world || !allowedNow(world)) return false;
      return begin(kind, api.now(), opts);
    },
    // "Surprise me": the kinds that could start now (the common gate, nothing running, the slot free, and each kind's own condition: the plough only with snow
    // piled, the star any time), and starting one of them at random. The scheduler's 300 s gap does not hold it back: a person asked.
    choices() {
      const world = api.world();
      if (event || slot.holder() !== null || !world || !allowedNow(world)) return [];
      const out = [];
      if (ploughPossible(world)) out.push('plough');
      out.push('star');
      for (const [kind, impl] of registry) { let ok = false; try { ok = !!impl.can(); } catch { ok = false; } if (ok) out.push(kind); }
      return out;
    },
    surpriseNow() {
      const list = this.choices();
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      const t = api.now();
      for (const kind of list) {
        let ok = false;
        try {
          if (kind === 'plough') { const inp = ploughInputs(api.world(), false); ok = beginPlough(t, { demand: true, mini: inp && inp.floorStep >= PLOUGH_DEEP_STEP ? undefined : true }); }
          else if (kind === 'star') ok = beginStar(t, { force: true });
          else { demanding = true; try { ok = !!registry.get(kind).start(); } finally { demanding = false; } }
        } catch { ok = false; }
        if (ok) return kind;
      }
      return null;
    },
    get event() { return event && { kind: event.kind, t0: event.t0, run: event.run, path: event.path }; },
    get roles() { return [...roles.keys()]; },
    get nextIn() { return { plough: sched.left('plough'), star: sched.left('star') }; },
  };
}
