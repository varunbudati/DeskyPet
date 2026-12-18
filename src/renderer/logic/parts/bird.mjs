// The bird visitor, as a part. Every 20-40 minutes (10-20 Playful, 40-70 Calm) a small bird flies in from a screen edge, lands on a window
// top or the bottom of a screen where a cat is out, hops and pecks for 14-24 s and flies off. Awake cats on that screen freeze (a loaf,
// eyes wide), a cat on the bird's own surface then creeps up on it; the bird always leaves before a pounce (a cat within two body widths
// sends it off), so nobody ever catches it. A cat on another window only stares.
//
// The cats' side is the engagement kind `birdwatch` (priority 2, transient, max 45 s, released standing): `valid` ends it the moment the bird
// is not perched on her screen any more, so when the bird goes she stands within a tick. She keeps the states she already has (loaf while
// frozen, walk while creeping); the frame's face (wide eyes, a chattering jaw) comes from `decorate`.
// The bird is not a cat: it lives here, its frame key is `frame.bird = { x, y, pose, flip, gy, display, owner } | null` (`owner`: the origin
// { x, y } of the display whose overlay draws it, so two overlays never both draw it near a seam; null: the old margin rule), and nothing
// ever hit-tests it. A perch is never chosen within the pointer's range, and none at all (retry in 30 s) is better than a clashing one.
//
// It never spawns or stays while paused, away, calm (quiet or focus), the laser is on, the setting is off or no cat is out on its screen;
// its window closing, moving more than 3 px or being covered sends it off; it ignores cats in play, bed, idlesleep, steered or held.
// The visit timer counts the brain's own clock while a visit is allowed (so it stands still while paused) and has its own random stream.
import { walkStep, followAttachment } from '../attach.mjs';
import { catScale } from '../settings.mjs';
import {
  visitDelay, visitAllowed, pickPerch, createBird, stepBird, leave, birdSpot, birdPose, perchMoved,
  FLEE_RANGE, NOTICE_RANGE, CURSOR_RANGE,
} from '../bird.mjs';

const WALK_SPEED = 20;          // px/s per unit of pixel scale (the brain's own)
const CREEP_SPEED = 0.5;        // of the walking speed
const NOTICES = new Set(['stand', 'sit', 'loaf']);   // a cat in one of these (or a plain walk) looks up at a bird
const CHECK_EVERY = 0.4;        // s between a perched bird's checks for cats that notice it
const NOTICE_CHANCE = 0.6;      // per check, per cat (times her personality's `bird`)
const LOSE_INTEREST = 14;       // s a cat watches at most
const TAIL = 1.5;               // s the brain keeps its moving rate after the bird has gone (the last frame clears the overlay)
const MAX_GAP = 30;             // s of brain time one tick may count towards the visit timer (a sleep or a stall is not waiting)
const RETRY = 30;               // s before another try when no perch could be found

const ACTIVE = Object.freeze({ bird: true }), IDLE = Object.freeze({ bird: false });

export function create(api) {
  let r = null;
  const rng = () => (r ??= api.random('bird'))();
  let bird = null;              // the visit in progress (null: no work at all)
  let displays = [];            // the last world input's displays (their bounds: where it flies in from and off to)
  let cursor = null;            // the last pointer sample
  let wait = null;              // s of allowed time left until the next visit (null: not drawn yet)
  let lastT = null;             // brain time at the last tick
  let endedAt = -1e9;           // brain time the last bird was removed or flew off
  let no = 0;                   // visit counter: a cat watches a given visit once
  let checkAt = 0;
  const watch = new Map();      // cat id -> { phase: 'freeze'|'creep', t0, len, until, chatter, creeps }
  const seen = new Map();       // cat id -> the visit she has already watched

  const present = c => !c.gone && !c.exit && !c.enter;
  const display = c => api.displayOf(c);
  const settings = () => api.settings();
  const laserOn = () => !!api.part?.('laser')?.on;   // the laser SESSION (a dot on screen), not 'some cat is chasing': a session with every cat bored or out of range still keeps the bird away
  const asleep = c => c.state === 'sleep' || c.state === 'cuddle' || c.eng?.kind === 'bed' || c.eng?.kind === 'idlesleep';

  // Cats that are out and could see a bird now (the strict test: on her feet, not held or steered, the screen not covered, not away).
  function outCats(world) {
    let n = 0;
    for (const c of api.cats.values()) if (present(c) && api.engage.eligible(c)) { const d = display(c); if (d != null && !world.blocked.has(d)) n++; }
    return n;
  }
  const outDisplays = world => {
    const set = new Set();
    for (const c of api.cats.values()) if (present(c) && api.engage.eligible(c)) { const d = display(c); if (d != null && !world.blocked.has(d)) set.add(d); }
    return set;
  };
  const allowed = world => !!world && visitAllowed({ settings: settings(), calm: api.calm(), laser: laserOn(), world, outCats: outCats(world) });

  const onBirdSurface = c => !!bird && c.surface.type === bird.perch.type && c.surface.id === bird.perch.id;
  const hw = c => api.halfWidth(c);

  /* ---------- the visit ---------- */

  function start(t, opts = {}) {
    const world = api.world();
    if (bird || !world || !allowed(world)) return false;
    const displaysWith = outDisplays(world);
    let near = null;
    const avoid = [];
    for (const c of api.cats.values()) {
      if (!present(c) || c.surface.type === 'air' || asleep(c) || !displaysWith.has(display(c))) continue;
      avoid.push({ surface: api.view(c).surface, x: c.x, range: FLEE_RANGE * hw(c) * 1.25 });
    }
    if (opts.nearCat) {
      const c = typeof opts.nearCat === 'string' ? api.cats.get(opts.nearCat) : [...api.cats.values()].find(k => present(k) && api.engage.eligible(k) && displaysWith.has(display(k)));
      if (c && present(c) && c.surface.type !== 'air' && displaysWith.has(display(c))) near = { x: c.x, surface: api.view(c).surface, gap: FLEE_RANGE * hw(c) * 1.3 };
    }
    const perch = pickPerch(world, rng, { near, displays: displaysWith, avoid, cursor });
    if (!perch) return false;
    const b = createBird(world, perch, rng, api.now(), displays);
    if (!b) return false;
    b.no = ++no;
    bird = b;
    checkAt = t + 0.4;
    return true;
  }

  const remove = () => { if (bird) { bird = null; endedAt = api.now(); } };

  // Why must the bird go now? null: it may stay.
  function leaveReason(world) {
    const s = settings();
    if (s.birds === false) return 'off';
    if (s.paused) return 'paused';
    if (api.calm()) return 'calm';
    if (laserOn()) return 'laser';
    if (perchMoved(bird, world)) return 'moved';
    let anyone = false;
    for (const c of api.cats.values()) if (present(c) && display(c) === bird.display) { anyone = true; break; }
    if (!anyone) return 'nocat';
    if (bird.phase === 'perch' && cursor && Math.hypot(cursor.x - bird.x, cursor.y - bird.y) < CURSOR_RANGE) return 'cursor';
    return null;
  }

  // A perched bird goes when a waking cat gets close (nobody is ever allowed to pounce).
  function scared() {
    for (const c of api.cats.values()) {
      if (!present(c) || asleep(c) || display(c) !== bird.display && c.state !== 'held') continue;
      if (c.surface.type === 'air' && c.state !== 'held' && c.state !== 'jump') continue;
      if (Math.hypot(c.x - bird.x, c.y - bird.y) < FLEE_RANGE * hw(c)) return true;
    }
    return false;
  }

  /* ---------- the cats ---------- */

  const watchable = (c, world) => {
    if (!bird || bird.phase !== 'perch' || c.surface.type === 'air') return false;
    const d = display(c);
    return d != null && d === bird.display && !world.blocked.has(d) && Math.hypot(c.x - bird.x, c.y - bird.y) <= NOTICE_RANGE;
  };
  function notices(c, world) {
    if (c.eng || seen.get(c.id) === bird.no || !watchable(c, world) || !present(c)) return false;   // anyone engaged (play, bed, idlesleep...) minds her own business
    if (!(NOTICES.has(c.state) || (c.state === 'walk' && !c.data.next))) return false;
    return api.engage.canStart(c, 'birdwatch');
  }
  function startWatch(c, t) {
    seen.set(c.id, bird.no);
    api.engage.start(c, 'birdwatch');
    c.facing = bird.x >= c.x ? 1 : -1;
    api.set(c, 'loaf', 45);
    watch.set(c.id, { phase: 'freeze', t0: t, len: 0.8 + rng() * 1.0, until: t + LOSE_INTEREST, chatter: rng() < 0.5 });
  }
  const end = c => { if (c.eng?.kind === 'birdwatch') api.engage.interrupt(c, 'done'); };
  const mayCreep = c => onBirdSurface(c) && !api.reduced() && !api.modsOf(c).flees;

  const gapTo = (c, o) => Math.max(hw(c), hw(o)) * 1.2 * (api.modsOf(c).gap ?? 1);
  // May she be at x? Not through (or onto) another cat on her surface.
  function clear(c, x) {
    for (const o of api.cats.values()) {
      if (o === c || !present(o) || o.state === 'held' || o.surface.type === 'air') continue;
      if (o.surface.type !== c.surface.type || o.surface.id !== c.surface.id) continue;
      const g = gapTo(c, o);
      if (Math.abs(x - o.x) < g && Math.abs(x - o.x) < Math.abs(c.x - o.x)) return false;
    }
    return true;
  }

  function creep(c, w, t, dt) {
    const world = api.world(), win = c.surface.type === 'ledge' ? world.wins.get(c.surface.id) : null;
    const goal = api.spaced(c, bird.x);
    const step = WALK_SPEED * catScale(api.settings().size, api.sizeOf(c)) * CREEP_SPEED * (api.modsOf(c).speed ?? 1) * dt;
    const res = walkStep({ ...c, halfWidth: hw(c) }, world, win ? goal - win.left : goal, step);
    if (res.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); return; }
    if (!clear(c, res.x)) { toFreeze(c, w, t, 1.5 + rng() * 2); return; }
    if (Math.abs(res.x - c.x) > 0.01) c.facing = res.x > c.x ? 1 : -1;
    c.x = res.x; c.y = res.y;
    if (c.surface.type === 'ledge') c.surface.offset = res.offset;
    if (res.arrived || t - w.t0 >= w.len) toFreeze(c, w, t, 0.6 + rng() * 0.9);
  }
  function toFreeze(c, w, t, len) {
    w.phase = 'freeze'; w.t0 = t; w.len = len;
    api.set(c, 'loaf', 45);
  }

  return {
    kinds: ['birdwatch'],

    // The engagement is only worth keeping while the bird sits on her screen (and, to creep, on her surface).
    valid(c, world) {
      const w = watch.get(c.id);
      if (!w || !bird || bird.phase !== 'perch') return false;
      const d = display(c);
      return d != null && d === bird.display && !world.blocked.has(d) && (w.phase === 'freeze' || onBirdSurface(c));
    },

    onBreak(c) { watch.delete(c.id); },

    // A cat who is engaged with the bird: she keeps her place (the window under her may move), then freezes, creeps or loses interest.
    update(c, t, dt) {
      const w = watch.get(c.id), world = api.world();
      if (!w || !bird || bird.phase !== 'perch') { end(c); return true; }
      const f = followAttachment({ ...c, halfWidth: hw(c) }, world);
      if (f.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); return true; }
      if (w.phase === 'freeze') {
        c.x = f.x; c.y = f.y;
        c.facing = bird.x >= c.x ? 1 : -1;
        if (t - w.t0 >= w.len) {
          if (!watchable(c, world) || t >= w.until) end(c);
          else if (mayCreep(c)) { w.phase = 'creep'; w.t0 = t; w.len = 0.9 + rng() * 0.9; api.set(c, 'walk', 45, { target: bird.x }); }
          else { w.t0 = t; w.len = 1.5 + rng() * 2; }
        }
      } else if (!mayCreep(c) || t >= w.until) { if (t >= w.until) end(c); else toFreeze(c, w, t, 1 + rng()); }
      else creep(c, w, t, dt);
      return true;
    },

    // Wide eyes while she watches (some chatter, a quick jaw); a twitching tail. Photo and 3D just stare.
    decorate(c, out) {
      if (c.eng?.kind !== 'birdwatch') return;
      const w = watch.get(c.id), tt = out.t;
      out.face = w?.phase === 'freeze' && w.chatter && api.now() - w.t0 > 0.5 && (tt % 0.36) < 0.18 ? 'chatter' : 'wide';
      out.twitch = (tt % 0.8) < 0.3;
    },

    tick(t) {
      const world = api.world();
      const gap = lastT == null ? 0 : Math.min(MAX_GAP, Math.max(0, t - lastT));
      lastT = t;
      if (!bird) {
        // The wait runs down only while a visit would be allowed (so it stands still while paused, away or calm).
        if (!world || !allowed(world)) return;
        if (wait == null) wait = visitDelay(settings().activity, rng);
        wait -= gap;
        if (wait <= 0) { wait = null; if (!start(t)) wait = RETRY; }
        return;
      }
      if (!world) { remove(); return; }
      if (bird.phase !== 'out') {
        const why = leaveReason(world);
        if (why) leave(bird, t, rng, why);
        else if (bird.phase === 'perch' && scared()) leave(bird, t, rng, 'cat');
      }
      if (!stepBird(bird, world, t, rng)) { remove(); return; }
      if (bird.phase === 'perch' && t >= checkAt) {
        checkAt = t + CHECK_EVERY;
        for (const c of api.cats.values()) if (notices(c, world) && rng() < Math.min(1, NOTICE_CHANCE * (api.modsOf(c).bird ?? 1))) startWatch(c, t);
      }
    },

    // Away, pause, calm and a lost world end the visit at once (no flight): the next frame has no bird.
    breakAll() { remove(); },

    // The setting turned off mid-visit: it flies off (the tick sees the setting too; this is just faster).
    settings(s) { if (bird && s.birds === false && bird.phase !== 'out') leave(bird, api.now(), rng, 'off'); },

    world(input) { displays = input?.displays || []; },

    cursor(x, y) { cursor = { x, y }; return false; },

    // The brain keeps its 50 ms rate while the bird is visible and a moment after it is gone.
    moving: t => !!bird || t - endedAt < TAIL,
    activities: () => (bird ? ACTIVE : IDLE),

    frame(t) {
      if (!bird) return null;
      const d = displays.find(k => bird.x >= k.bounds.x && bird.x < k.bounds.x + k.bounds.width && bird.y >= k.bounds.y && bird.y < k.bounds.y + k.bounds.height) || displays.find(k => k.id === bird.display);
      return { bird: { x: bird.x, y: bird.y, pose: birdPose(bird, t), flip: bird.facing < 0, gy: bird.gy, display: bird.display, owner: d ? { x: d.bounds.x, y: d.bounds.y } : null } };
    },

    /* ---------- for the simulator, the tray and the tests ---------- */
    // Send a visit now (the simulator's ?bird=, tests). `nearCat: true | id` lands it on a cat's own surface, away from her. False when not allowed.
    call(opts = {}) { return start(api.now(), opts); },
    // A copy of the visit's state, or null.
    get bird() { return bird && { phase: bird.phase, anim: bird.anim, act: bird.act, x: bird.x, y: bird.y, display: bird.display, perch: bird.perch, why: bird.why, facing: bird.facing, no: bird.no }; },
    // Seconds of allowed time until the next visit (null: not counting).
    get nextIn() { return wait; },
  };
}
