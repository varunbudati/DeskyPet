// The cats' brain: state, decisions and physics for any list of cats across
// every display. No DOM: the main process runs it and sends each frame to the
// per-display overlays, which only draw. Coordinates are global DIPs.
import { computeWorld, surfaceUnder, clampToFloor, floorById, floorAt } from './surfaces.mjs';
import { chooseAction, wantsCuddle, spanOf, ledgesAbove, ledgeAboveAt, surfaceBelowAt, climbOption, planRoam, floorBeside, HOP_DX, HOP_DY, IDENTITY, combineModsList } from './behavior.mjs';
import { attachTo, followAttachment, walkStep } from './attach.mjs';
import { normalizeSettings, isShown, catSize, catScale } from './settings.mjs';
import { MAX_SHOWN, DEFAULT_TRAITS } from './catdef.mjs';
import { metrics, resolvePose, poseList } from './metrics.mjs';
import { findPairs } from './pairing.mjs';
import { winterActive, surfacesEqual } from './snow.mjs';
import { createFallClock } from './snowfall.mjs';
import { surpriseFps } from './graphics.mjs';
import { cushionPosition, cushionSpot, rollMouse, TOY } from './props.mjs';
import * as E from './engage.mjs';
import { PART_FACTORIES, MOD_SOURCES } from './parts/index.mjs';

const GRAVITY = 2400;          // px/s²
const WALK_SPEED = 20;         // px/s per unit of pixel scale
const CLIMB_SPEED = 95;        // px/s
const FLOAT_LIFE = 1.5;        // s
const RESTING = new Set(['sit', 'loaf', 'sleep', 'stand', 'cuddle', 'pet']);
const CALM = new Set(['sit', 'loaf', 'sleep']);
const AIRBORNE = new Set(['jump', 'fall', 'climb', 'held']);
const STEER_IDLE = 60;         // s without a key or any pointer movement ends steering
const STEER_MOUSE = 40;        // px the pointer must move from where it was at the last key to take over
const STEER_REPLAN = 0.25;     // s between mouse-mode plans
const STEER_BUFFER = 0.3;      // s a press made while she was busy stays valid
const POUNCE = 60;             // px of a pounce
const SCAMPER = 2.2;           // leaving: walking speed multiplier
const STROLL = 1.3;            // coming back: walking speed multiplier
const EXIT_GAP = 0.7;          // s between one cat leaving (or returning) and the next

// `now` is the brain's own clock (main freezes it while the PC is locked or asleep); `wall` is the clock for
// things that must end on time anyway (Settle down), by default the same as `now`.
// `partRandom` feeds the behaviour parts' own random streams (api.random(kind)), so the main `random` sequence of a cat who
// takes part in nothing new is untouched. `fallRandom` is the falling-snow clock's own random (never the three above, so seeded runs are unchanged);
// `snowing` (tests, the simulator) replaces the value api.snowing() returns, not frame.snow.fall. `partFactories` / `modSources` default to the registry (logic/parts/index.mjs); tests pass their own.
export function createBrain({ now = () => performance.now() / 1000, wall = now, random = Math.random, pickRandom = Math.random, partRandom = Math.random, fallRandom = Math.random, snowing = null,
  cats: defs = [], today = () => new Date(), partFactories = PART_FACTORIES, modSources: extraMods = MOD_SOURCES } = {}) {
  let catDefs = defs;
  let settings = normalizeSettings(undefined);
  let gov = { restMs: 250, movingMs: 50, cap3d: 60, saver: false };   // the energy governor's limits (main sets them; never saved)
  let reduced = false;   // reduce motion (main decides from the setting and the OS): calm, no screen-to-screen walks, no pointer chasing
  let awayWanted = false;   // main's away model: the cats are off the desktop (hidden, or a presentation); they walk out, and stroll back when this clears
  let world = null;
  let input = { windows: [], displays: [] };
  let cursor = null;
  let held = null;
  let steered = null, steer = null;   // the steered cat's id; her input state { mode, down, lastInput, cursorAtKey, nextPlan }
  let toy = null, tossCount = 0, tossSeen = 0, pin = null, placing = false, quietUntil = 0;
  let quietFocus = false;   // the calm is a focus session (parts/focus.mjs): the cats gather at their screen's left edge and sleep side by side
  let breakPlay = false;    // the focus session's break: the cats are Playful for a while (the saved activity is never touched)
  const batted = new Set();
  let floatKey = 0;
  let last = now();
  const cats = new Map();
  const floaties = [];
  let pairCounts = {};           // pairKey -> how many cuddle pictures the pair has
  const pairPick = new Map();    // pairKey -> the picture shown (kept after the cuddle, to avoid it next time)
  let activePairs = new Set();   // pair keys cuddling on the last tick
  const pairPool = [];           // this tick's pairs, reused

  const rand = (a, b) => a + random() * (b - a);

  /* ---------- engagements and parts (see engage.mjs and parts/index.mjs) ---------- */

  // The parts' hooks, grouped by name (filled once, at the end of createBrain; empty = no part, no cost).
  const hooks = { decide: [], update: [], tick: [], cursor: [], input: [], world: [], settings: [], frame: [], decorate: [], moving: [], activities: [], finish: [], breakAll: [], steer: [] };
  const ownerOf = new Map();     // engagement kind -> the part that owns it
  const modSources = [];         // (cat) -> partial mods | null
  const speedOf = c => (modSources.length ? modsFor(c).speed : 1);
  const modsScratch = [];        // modsFor's list, reused every call: combineModsList keeps nothing of it, and no source asks for another cat's mods
  function modsFor(c) {
    if (!modSources.length) return IDENTITY;
    modsScratch.length = 0;
    for (const src of modSources) { const m = src(c); if (m) modsScratch.push(m); }
    return modsScratch.length ? combineModsList(modsScratch) : IDENTITY;
  }
  // The context engage.mjs asks about, one object refreshed in place (no allocation per tick).
  const eng = {
    now: 0, calm: false, reduced: false, cursorPlay: true, steered: null, held: null, awayWanted: false, paused: false,
    world: null, cats, sameSurface: (a, b) => sameSurface(a, b),
    blocked: id => !!world && world.blocked.has(id),
    displayOf: c => (world ? displayOf(c) : null),
    cat: id => cats.get(id),
    isShown: c => isShown(settings, c.id),   // a cat the settings hid leaves `cats` in the same call; this covers a reference held across it (L22)
    settle(c, mode) {   // how a released cat carries on: she stands (and decides next tick) or rests a few seconds
      if (mode === 'stand') return set(c, 'stand', 0);
      if (mode === 'rest') set(c, random() < 0.5 ? 'sit' : 'loaf', rand(2, 4));
    },
    onBreak: (c, kind, reason) => { const own = ownerOf.get(kind); if (own?.onBreak) own.onBreak(c, reason); },
    valid(c) {
      const k = c.eng.kind;
      if (k === 'cuddle') return c.state === 'cuddle' ? true : 'done';   // ended by itself: forgotten, her partner (if still at it) is released
      if (k === 'toy') return c.state === 'bat' ? true : 'done';
      const own = ownerOf.get(k);
      return own?.valid ? own.valid(c, world, eng) : true;
    },
  };
  function engCtx() {
    eng.now = now(); eng.calm = !!quietUntil; eng.reduced = reduced; eng.cursorPlay = !!settings.cursorPlay;
    eng.steered = steered; eng.held = held; eng.awayWanted = awayWanted; eng.paused = !!settings.paused; eng.world = world;
    return eng;
  }
  // `settle`: false when the caller sets every cat's state itself right after (quiet's settle()), so nothing is set twice.
  function breakAll(reason, settle = true) {
    const ctx = engCtx();
    ctx.noSettle = !settle;
    try { E.breakAll(cats, reason, ctx); } finally { ctx.noSettle = false; }
    for (const p of hooks.breakAll) p.breakAll(reason);
  }
  // Is it snow season? Asked of the calendar (`today`, injectable) once a minute, not every tick.
  // The snow surfaces go into a frame only when they change (a revision number), and again every SNOW_RESEND seconds
  // so an overlay that opened late catches up; the frame is structured-cloned to every overlay, so this is worth it.
  let snowSent, snowRev = 0, snowSentAt = -1e9;   // snowSent: what the last revision said (undefined: nothing sent yet; null: no snow)
  const SNOW_RESEND = 5;
  const fall = createFallClock({ random: fallRandom });   // falling snow: when and how hard; `level` is 0 none, 1 light, 2 heavy, as of the last tick
  let level = 0;
  let winterAt = -1e9, winter = false;
  const snowSeason = t => {
    if (settings.snow === 'off') return false;
    if (t - winterAt > 60) { winterAt = t; winter = winterActive(today(), settings.snow); }
    return winter;
  };
  const sizeOf = c => catSize(settings, c?.id);   // the cat's own size factor on top of the global one
  // c: a cat or her definition (both carry the id); none = the usual size (props such as the cushion do not scale per cat).
  const halfWidth = c => 18 * catScale(settings.size, sizeOf(c));
  const cushionHalf = () => halfWidth() * 2;
  const metricsOf = (c, pose) => metrics(settings.look, c.def, pose, settings.size, c.pick, sizeOf(c));
  // Sniffing shows the stand photos (and so their heights).
  const poseOf = state => state === 'sniff' ? 'stand' : state;
  // Which of a state's photos she shows this time: random, but never the one she showed
  // the last time she was in this state. Drawn from pickRandom so `random`'s sequence is untouched.
  function choosePick(c, state) {
    const n = c.def.photos ? poseList(c.def.photos, poseOf(state)).length : 1;
    if (n <= 1) return 0;
    const last = c.lastPick?.[state];
    if (!(last >= 0 && last < n)) return Math.min(n - 1, Math.floor(pickRandom() * n));
    const i = Math.min(n - 2, Math.floor(pickRandom() * (n - 1)));
    return i >= last ? i + 1 : i;
  }
  // Merged traits per cat definition, built once (a new definition object means a new entry).
  const traitCache = new WeakMap();
  const traitsOf = c => {
    let t = traitCache.get(c.def);
    if (!t) { t = { ...DEFAULT_TRAITS, ...c.def.traits }; traitCache.set(c.def, t); }
    return t;
  };
  let shownOrder = [];   // ids of the cats that are out, in definition order (the live order)

  /* ---------- world ---------- */

  function rebuildWorld() {
    const all = input.displays;
    const chosen = settings.display != null && all.some(d => d.id === settings.display)
      ? all.filter(d => d.id === settings.display) : all;
    if (!chosen.length) { world = null; return; }
    world = computeWorld(input.windows, chosen);
    world.blocked = new Set(chosen.filter(d => d.covered).map(d => d.id));
  }

  // Which display a cat is on (to freeze her while a fullscreen app covers it).
  function displayOf(c) {
    if (c.surface.type === 'floor') return c.surface.id;
    if (c.surface.type === 'ledge') return world.ledges.find(l => l.id === c.surface.id && c.x >= l.x0 && c.x <= l.x1)?.display ?? null;
    return null;
  }

  /* ---------- cats ---------- */

  // Start x for spawn slot i of n: evenly spread across the first open floor.
  function spawnX(i, n, def) {
    const open = world.floors.filter(f => !world.blocked.has(f.id));
    const f = open[0] || world.floors[0];
    const x = f.x0 + (f.x1 - f.x0) * (i + 1) / (n + 1) + rand(-80, 80);
    return { floor: f, x: clampToFloor(f, x, halfWidth(def)) };
  }

  // The cats that should be out: shown ones in definition order, at most MAX_SHOWN.
  function syncShown() {
    if (!world) return;
    const wanted = catDefs.filter(d => isShown(settings, d.id)).slice(0, MAX_SHOWN);
    const ids = new Set(wanted.map(d => d.id));
    shownOrder = wanted.map(d => d.id);
    for (const id of [...cats.keys()]) {
      if (ids.has(id)) continue;
      const out = cats.get(id);
      if (out.eng) E.interrupt(out, 'removed', engCtx());   // her partner is released finite, her bed place freed
      cats.delete(id);
      if (held === id) held = null;
      if (steered === id) steered = steer = null;
    }
    wanted.forEach((def, i) => {
      const live = cats.get(def.id);
      if (live) { live.def = def; return; }
      const { floor, x } = spawnX(i, wanted.length, def);
      cats.set(def.id, {
        id: def.id, def, x, y: floor.y, surface: { type: 'floor', id: floor.id }, facing: random() < 0.5 ? 1 : -1,
        state: 'stand', t0: now(), dur: 0.5, data: {}, seed: rand(0, 10), nextZ: 0, gone: awayWanted,   // created while away is wanted (a presentation at launch): never seen
      });
    });
  }

  // The nearest other cat: one on the same surface if there is one, else the
  // nearest overall (the only one, with two cats).
  const sameSurface = (a, b) => a.surface.type !== 'air' && a.surface.type === b.surface.type && a.surface.id === b.surface.id;
  function otherCat(c) {
    let best, bestD = Infinity, bestSame = false;
    for (const o of cats.values()) {
      if (o === c || o.gone || o.exit || o.enter) continue;
      const same = sameSurface(c, o), d = Math.abs(o.x - c.x);
      if (same !== bestSame ? same : d < bestD) { best = o; bestD = d; bestSame = same; }
    }
    return best;
  }
  const view = c => ({
    id: c.id, traits: traitsOf(c), x: c.x, y: c.y, halfWidth: halfWidth(c),
    surface: c.surface.type === 'ledge' ? { type: 'ledge', id: c.surface.id, y: c.y }
      : { type: 'floor', id: c.surface.id, y: (floorById(world, c.surface.id) || {}).y ?? c.y },
  });

  // Re-entering the state she is already in is the same behaviour continuing: she keeps her photo.
  function set(c, state, dur = 0, data = {}, pick = c.state === state && c.pick !== undefined ? c.pick : choosePick(c, state)) {
    c.state = state; c.t0 = now(); c.dur = dur; c.data = data; c.pick = pick;
    (c.lastPick ??= {})[state] = pick;
  }

  function land(c, x, y, surface) {
    if (surface.type === 'floor') {
      const f = floorById(world, surface.id) || floorAt(world, x, y);
      c.x = clampToFloor(f, x, halfWidth(c)); c.y = f.y;
      c.surface = { type: 'floor', id: f.id };
    } else {
      c.x = x; c.y = y;
      c.surface = attachTo(world, surface, x);
    }
    // A hop ends in a brief stand: always her first stand photo (no random flash), and not remembered.
    const had = c.lastPick && 'stand' in c.lastPick, prev = c.lastPick?.stand;
    set(c, 'stand', 0.35, {}, 0);
    if (had) c.lastPick.stand = prev; else delete c.lastPick.stand;
  }

  function startFall(c, vy = 0, pick = choosePick(c, 'fall')) { c.surface = { type: 'air' }; set(c, 'fall', 0, { vy }, pick); }

  // Keep the cats at least half a body apart on the same surface.
  function spaced(c, tx, surface = view(c).surface) {
    const o = otherCat(c);
    if (!o || o.state === 'held' || o.surface.type === 'air') return tx;
    const os = view(o).surface;
    const gap = Math.max(halfWidth(c), halfWidth(o)) * 1.2 * modsFor(c).gap;   // the photo look sizes the combined cuddle picture by the larger of the two (overlay.mjs): one rule
    if (os.type !== surface.type || os.id !== surface.id || Math.abs(tx - o.x) >= gap) return tx;
    return tx + (tx < o.x ? -gap : gap);
  }

  function walkTo(c, tx, next = null) {
    const span = spanOf(view(c), world), hw = halfWidth(c);
    tx = Math.min(Math.max(tx, span.x0 + hw), span.x1 - hw);
    if (Math.abs(tx - c.x) < 2) return arrive(c, next);
    c.facing = tx > c.x ? 1 : -1;
    // On a window the target is kept relative to it, so it moves with the window.
    const w = c.surface.type === 'ledge' ? world.wins.get(c.surface.id) : null;
    set(c, 'walk', 0, { target: w ? tx - w.left : tx, next });
  }

  function arrive(c, next) {
    if (next?.then === 'toy') return set(c, 'stand', 0.3);
    if (next?.then === 'watch') return set(c, 'stand', 1.4);
    if (next?.then === 'sniff') {
      c.facing = next.facing;
      return set(c, 'sniff', 1.6);
    }
    if (next?.then === 'climb') return startClimb(c, next.plan);
    if (next?.then === 'cuddle') return startCuddle(c, next.partner);
    if (next?.then === 'roam') { const p = next.plan; return jumpTo(c, p.tx, p.ty, p.surface, p.method); }
    decide(c);
  }

  function jumpTo(c, tx, ty, surface, kind) {
    const dist = Math.hypot(tx - c.x, ty - c.y);
    const dur = kind === 'leap' ? 0.6 + dist / 1800 : 0.4 + dist / 1500;
    const arc = 30 + Math.max(0, c.y - ty) * 0.35 + (kind === 'leap' ? 50 : 0);
    const w = surface.type === 'ledge' ? world.wins.get(surface.id) : null;
    c.facing = tx >= c.x ? 1 : -1;
    c.surface = { type: 'air' };
    set(c, 'jump', dur, { x0: c.x, y0: c.y, tx, ty, arc, surface, offset: w ? tx - w.left : null });
  }

  function startClimb(c, plan) {
    const w = world.wins.get(plan.ledgeId);
    if (!w) return c.id === steered ? set(c, 'stand', 0) : decide(c);   // steering's decide() is steerTick: don't loop back into it
    const side = plan.via.side;
    c.facing = side === 'left' ? 1 : -1;
    c.x = side === 'left' ? w.left : w.right;
    c.surface = { type: 'air' };
    set(c, 'climb', 0, { id: plan.ledgeId, side, offset: plan.tx - w.left });
  }

  function startCuddle(c, partnerId) {
    const o = cats.get(partnerId);
    const near = o && !o.gone && !o.exit && !o.enter && o.id !== steered && CALM.has(o.state) && Math.abs(o.x - c.x) < Math.max(halfWidth(c), halfWidth(o)) * 3 && Math.abs(o.y - c.y) < 4;
    if (!near || !E.canStart(c, 'cuddle', engCtx(), o)) return decide(c);
    const dur = rand(10, 20);
    c.facing = o.x > c.x ? 1 : -1;
    o.facing = -c.facing;
    set(c, 'cuddle', dur, { partner: o.id });
    set(o, 'cuddle', dur, { partner: c.id });
    E.start(c, 'cuddle', { partner: o.id, now: now() });
    E.start(o, 'cuddle', { partner: c.id, now: now() });
  }

  // Where a cat sleeps in a focus session: the first free place from the left edge of her floor, a body and a bit apart (null: she is there).
  // Cats already asleep at the edge, and cats on their way to a place, hold theirs; a place the span cannot hold is clamped like any walk.
  function focusSpot(c) {
    const f = floorById(world, c.surface.id), hw = halfWidth(c), gap = hw * 2.1, span = spanOf(view(c), world);
    const taken = [];
    for (const o of cats.values()) {
      if (o === c || o.gone || o.surface.type !== 'floor' || o.surface.id !== f.id) continue;
      if (o.state === 'sleep') taken.push(o.x);
      else if (o.state === 'walk' && o.data.next?.then === 'focus') taken.push(o.data.target);
    }
    let tx = clampToFloor(f, f.x0 + hw, hw);
    for (let k = 0; k < 16; k++) {
      tx = clampToFloor(f, f.x0 + hw + k * gap, hw);
      if (!taken.some(x => Math.abs(x - tx) < gap * 0.8)) break;
    }
    tx = spaced(c, tx);
    tx = Math.min(Math.max(tx, span.x0 + hw), span.x1 - hw);   // as walkTo clamps it, so "already there" means the same thing in both
    return Math.abs(tx - c.x) < 2 ? null : tx;
  }

  function decide(c) {
    if (c.id === steered) return steerTick(c, now());   // unforced: a standing cat is decided every tick, the mouse plan stays throttled
    if (quietUntil || (pin && now() >= (c.nextPerch ?? 0))) {
      const spot = cushionPosition(world, pin, cushionHalf());
      if (spot) {
        const side = shownOrder.indexOf(c.id) % 2 === 0 ? 1 : -1;   // cats alternate sides of the cushion, by place in the live order
        const tx = spot.x + side * halfWidth(c) * 0.65;
        if (c.surface.type !== 'ledge' || c.surface.id !== pin.id || Math.abs(c.x - tx) > 3)
          return jumpTo(c, tx, spot.y, spot.surface, 'hop');
        c.facing = -side;
        c.nextPerch = now() + 60;
        return set(c, 'sleep', quietUntil ? Infinity : rand(9, 16), { onCushion: true });
      }
      if (quietUntil && quietFocus && c.surface.type === 'floor') {
        // A focus session: a floor cat walks to the left edge of her screen and sleeps there beside the others (a cat on a window sleeps where she is, below).
        const tx = focusSpot(c);
        if (tx !== null) return walkTo(c, tx, { then: 'focus' });
        c.facing = 1;
        return set(c, 'sleep', Infinity, { settled: true });
      }
      if (quietUntil) {
        const ledge = world.ledges.find(l => l.display === displayOf(c) && l.x1-l.x0 >= 2 * halfWidth(c));
        if (c.surface.type === 'floor' && ledge) {
          const x = clampToFloor(ledge, c.x, halfWidth(c));
          return jumpTo(c, x, ledge.y, { type: 'ledge', id: ledge.id, y: ledge.y }, 'hop');
        }
        return set(c, 'sleep', Infinity);
      }
    }
    for (const p of hooks.decide) if (p.decide(c)) return;
    const o = otherCat(c);
    const mods = modsFor(c);
    if (o && o.id !== steered && CALM.has(o.state) && random() < 0.3 * mods.cuddle && wantsCuddle(view(c), view(o), random)) {
      const side = c.x < o.x ? -1 : 1;
      return walkTo(c, o.x + side * Math.max(halfWidth(c), halfWidth(o)) * 1.6, { then: 'cuddle', partner: o.id });
    }
    const a = chooseAction(view(c), world, random, reduced ? 'reduced' : (breakPlay ? 'playful' : settings.activity), mods);
    if (a.type === 'sleep' || a.type === 'loaf') for (const p of hooks.decide) if (p.napped?.(c, a)) return;   // a part may take her nap somewhere (the bed)
    if (a.type === 'inspectEdge') return walkTo(c, a.tx, { then: 'sniff', facing: a.facing });
    if (a.type === 'walk') return walkTo(c, spaced(c, a.tx));
    if (a.type === 'ascend') {
      const p = a.plan, surface = { type: 'ledge', id: p.ledgeId, y: p.ty };
      if (p.method === 'climb') return walkTo(c, p.via.standX, { then: 'climb', plan: p });
      return jumpTo(c, spaced(c, p.tx, surface), p.ty, surface, p.method);
    }
    if (a.type === 'roam') return walkTo(c, a.plan.edgeX, { then: 'roam', plan: a.plan });
    if (a.type === 'descend') return jumpTo(c, spaced(c, a.tx, a.surface), a.ty, a.surface, 'hop');
    set(c, a.type, a.dur);
  }

  /* ---------- steering ---------- */

  // She can take a steering move now: on a surface, not held, and her screen isn't covered.
  const steerFree = c => !AIRBORNE.has(c.state) && !(world && world.blocked.has(displayOf(c)));
  const stopSteering = () => {
    const c = steered && cats.get(steered);
    steered = steer = null;
    if (!c || AIRBORNE.has(c.state)) return;
    if (c.state === 'walk') set(c, 'stand', 0);
    // A rest she was told to hold gets a normal length, counted from now, and then her own life resumes.
    else if (c.dur === Infinity) c.dur = now() - c.t0 + (c.state === 'sleep' ? rand(20, 40) : rand(5, 15));
  };
  // Her screen is covered by a fullscreen app: input there is not input (it must not hold the keys captured).
  const steerBlocked = c => !!world && world.blocked.has(displayOf(c));
  const ownSurface = c => view(c).surface;

  // Walk without arriving: at the target she just stands (arrive() would decide again, and steering decides every tick).
  function steerWalk(c, tx, run = false) {
    const span = spanOf(view(c), world), hw = halfWidth(c);
    tx = Math.min(Math.max(tx, span.x0 + hw), span.x1 - hw);
    if (Math.abs(tx - c.x) < 2) { if (c.state === 'walk') set(c, 'stand', 0); return; }
    const w = c.surface.type === 'ledge' ? world.wins.get(c.surface.id) : null;
    const target = w ? tx - w.left : tx;
    c.facing = tx > c.x ? 1 : -1;
    if (c.state === 'walk' && !c.data.next && c.data.run === run && Math.abs(c.data.target - target) < 0.5) return;
    set(c, 'walk', 0, { target, next: null, run });
  }

  // Up: climb when beside a window side, else jump onto the ledge over x (or the given one), else a hop in place.
  function steerUp(c, x, only = null) {
    const v = view(c), hw = halfWidth(c);
    for (const l of ledgesAbove(v, world)) {
      if (only && l.id !== only.id) continue;
      const o = climbOption(v, world, l);
      if (o && Math.abs(o.via.standX - c.x) <= 2 * hw) return startClimb(c, { ledgeId: l.id, tx: o.tx, ty: l.y, via: o.via });
    }
    const l = only || ledgeAboveAt(v, world, x);
    if (!l) return jumpTo(c, c.x, c.y, ownSurface(c), 'hop');
    const tx = Math.min(Math.max(x, l.x0 + hw), Math.max(l.x0 + hw, l.x1 - hw));
    const method = Math.abs(tx - c.x) <= HOP_DX && c.y - l.y <= HOP_DY ? 'hop' : 'leap';
    jumpTo(c, tx, l.y, { type: 'ledge', id: l.id, y: l.y }, method);
  }

  function steerPress(c, key) {
    if (!steerFree(c)) return;
    const hw = halfWidth(c);
    if (key === 'up') steerUp(c, c.x);
    else if (key === 'down') {
      const d = surfaceBelowAt(view(c), world, c.x);
      if (d) jumpTo(c, d.tx, d.ty, d.surface, 'hop');
    } else if (key === 'space') {
      const span = spanOf(view(c), world);
      const tx = Math.min(Math.max(c.x + c.facing * POUNCE, span.x0 + hw), Math.max(span.x0 + hw, span.x1 - hw));
      jumpTo(c, tx, c.y, ownSurface(c), 'hop');
    } else if (key === 's' || key === 'l' || key === 'z') set(c, { s: 'sit', l: 'loaf', z: 'sleep' }[key], Infinity);
  }

  // Each tick for the steered cat when she is free (also her decide()).
  function steerTick(c, t) {
    const s = steer;
    if (!s || !world || !steerFree(c)) return;
    // A press that landed while she was busy (airborne, held, frozen) still counts for a moment.
    if (s.buf) {
      const b = s.buf; s.buf = null;
      if (t - b.t <= STEER_BUFFER) { steerPress(c, b.key); if (!steerFree(c)) return; }
    }
    const v = view(c), hw = halfWidth(c);
    if (s.mode === 'key') {
      const dir = (s.down.has('right') ? 1 : 0) - (s.down.has('left') ? 1 : 0);
      if (dir) {
        const span = spanOf(v, world);
        c.facing = dir;
        const edge = dir > 0 ? span.x1 - hw : span.x0 + hw;
        const to = Math.abs(c.x - edge) <= 2 && floorBeside(v, world, dir);
        const plan = to && planRoam(v, world, random, to);
        if (plan) return jumpTo(c, plan.tx, plan.ty, plan.surface, plan.method);   // at the edge facing another screen: cross
        steerWalk(c, edge, s.down.has('shift'));
      } else if (c.state === 'walk') set(c, 'stand', 0);
      return;
    }
    if (!cursor || t < s.nextPlan) return;
    s.nextPlan = t + STEER_REPLAN;
    const { x: px, y: py } = cursor, span = spanOf(v, world);
    const L = ledgeAboveAt(v, world, px);
    if (L && py < L.y + 20) return steerUp(c, px, L);
    if (c.surface.type === 'ledge' && py > c.y + 40) {
      const d = surfaceBelowAt(v, world, Math.min(Math.max(px, span.x0 + hw), Math.max(span.x0 + hw, span.x1 - hw)));
      if (d) return jumpTo(c, d.tx, d.ty, d.surface, 'hop');
    }
    // The pointer is on another unblocked screen: down to the floor if needed, then to the edge and across.
    const pf = floorAt(world, px, py);
    if (pf && pf.id !== displayOf(c) && !world.blocked.has(pf.id)) {
      if (c.surface.type === 'ledge') {
        const d = surfaceBelowAt(v, world, Math.min(Math.max(c.x, span.x0 + hw), Math.max(span.x0 + hw, span.x1 - hw)));
        if (d) return jumpTo(c, d.tx, d.ty, d.surface, 'hop');
      } else {
        const plan = planRoam(v, world, random, pf);
        if (plan) {
          if (Math.abs(plan.edgeX - c.x) <= 6) return jumpTo(c, plan.tx, plan.ty, plan.surface, plan.method);
          return steerWalk(c, plan.edgeX);
        }
      }
    }
    const tx = Math.min(Math.max(px, span.x0 + hw), Math.max(span.x0 + hw, span.x1 - hw));
    if (Math.abs(tx - c.x) <= 6) { if (c.state === 'walk') set(c, 'stand', 0); return; }
    steerWalk(c, tx);
  }

  function floaty(c, ch, color, delay = 0) {
    const h = metricsOf(c, c.state === 'held' ? 'held' : poseOf(c.state)).height;
    floaties.push({ key: ++floatKey, ch, color, x: c.x + rand(-22, 18), y: c.y - h - 10, t0: now() + delay, fast: ch !== 'z' });
  }

  function petCat(c) {
    if (AIRBORNE.has(c.state)) return;
    if (c.eng) E.interrupt(c, 'pet', engCtx());   // petting beats everything but the user's other hand; her partner is released
    // Cats sometimes roll over for pets; how often and for how long is part of the cat (a filmed loop lasts longer).
    const { rollChance, rollSeconds } = traitsOf(c);
    if (random() < rollChance) set(c, 'bellyroll', rollSeconds);
    else set(c, 'pet', 2.4);
    for (let i = 0; i < 3; i++) floaty(c, '❤', '#ff5c8a', i * 0.26);
  }

  function release(c) {
    // The cat hung from her scruff at the cursor; she falls from where her feet are.
    // The fall photo is chosen first: her feet sit at its anchor, which depends on which one it is.
    const pick = choosePick(c, 'fall');
    c.y += metrics(settings.look, c.def, 'fall', settings.size, pick, sizeOf(c)).anchorY - metricsOf(c, 'held').anchorY;
    startFall(c, 0, pick);
  }

  /* ---------- per-tick update ---------- */

  /* ---------- away: leave by the nearest free screen edge, return the same way ---------- */

  const awayFloor = c => (c.surface.type === 'floor' && floorById(world, c.surface.id)) || floorAt(world, c.x, c.y);
  // The screen's own edges (the floor stops short of them for a taskbar), to walk out past and in from.
  function screenEdges(f) {
    const b = input.displays.find(d => d.id === f.id)?.bounds;
    return b ? { x0: b.x, x1: b.x + b.width } : { x0: f.x0, x1: f.x1 };
  }
  // An edge with another screen right beside it only leads onto that screen, so free (outer) edges win; the nearest of those.
  function exitDir(c, f) {
    const e = screenEdges(f);
    const free = d => !input.displays.some(g => g.id !== f.id && Math.abs(d > 0 ? g.bounds.x - e.x1 : g.bounds.x + g.bounds.width - e.x0) < 8);
    const near = c.x < (e.x0 + e.x1) / 2 ? -1 : 1;
    return free(near) || !free(-near) ? near : -near;
  }
  const slot = () => { let n = 0; for (const o of cats.values()) if (o.exit && !o.exit.go) n++; return n; };

  // At once, with no walk: out of sight, remembering the edge she would have used (she strolls in from it).
  function vanish(c) {
    const f = world && awayFloor(c);
    if (f) { c.exitDir = exitDir(c, f); c.exitFloor = f.id; }
    delete c.exit; delete c.enter;
    c.gone = true;
    set(c, 'stand', 0, {}, 0);
  }

  function beginExit(c) {
    const f = awayFloor(c);
    if (!f || world.blocked.has(f.id)) { c.gone = true; return; }
    c.surface = { type: 'floor', id: f.id }; c.y = f.y; c.x = clampToFloor(f, c.x, halfWidth(c));
    set(c, 'stand', 0, {}, 0);
    c.exit = { t: now() + 0.15 + slot() * EXIT_GAP, dir: exitDir(c, f), floor: f.id, go: false };
  }

  function exitStep(c, t, dt) {
    const x = c.exit, f = floorById(world, x.floor);
    if (!f) { c.gone = true; delete c.exit; return; }
    if (!x.go) {
      if (t < x.t) return;
      x.go = true; c.facing = x.dir; set(c, 'walk', 0, {});
    }
    c.x += x.dir * WALK_SPEED * catScale(settings.size, sizeOf(c)) * SCAMPER * dt; c.y = f.y;
    const e = screenEdges(f);
    if (x.dir < 0 ? c.x < e.x0 - halfWidth(c) * 1.6 : c.x > e.x1 + halfWidth(c) * 1.6) {
      c.gone = true; c.exitDir = x.dir; c.exitFloor = x.floor; delete c.exit; set(c, 'stand', 0, {}, 0);
    }
  }

  // She waits out of sight for her turn, then strolls in from the edge she left by.
  function beginEnter(c) {
    let f = c.exitFloor != null ? floorById(world, c.exitFloor) : null;
    if (!f || world.blocked.has(f.id)) f = world.floors.find(g => !world.blocked.has(g.id)) || world.floors[0];
    const side = c.exitDir ?? (random() < 0.5 ? -1 : 1);
    let n = 0; for (const o of cats.values()) if (o.enter) n++;
    const room = (f.x1 - f.x0) * 0.5 - halfWidth(c) * 2;
    const tx = clampToFloor(f, side < 0 ? f.x0 + halfWidth(c) * 3 + rand(0, room * 0.4) : f.x1 - halfWidth(c) * 3 - rand(0, room * 0.4), halfWidth(c));
    c.gone = true; delete c.exit;
    c.enter = { t: now() + 0.2 + n * EXIT_GAP, side, floor: f.id, tx };
  }

  function enterStep(c, t, dt) {
    const e = c.enter, f = floorById(world, e.floor);
    if (!f) { delete c.enter; c.gone = false; set(c, 'stand', 0.5); return; }
    if (c.gone) {
      if (t < e.t) return;
      c.gone = false; c.surface = { type: 'floor', id: f.id }; c.y = f.y; c.facing = -e.side;
      const edge = screenEdges(f);
      c.x = e.side < 0 ? edge.x0 - halfWidth(c) * 1.6 : edge.x1 + halfWidth(c) * 1.6;
      set(c, 'walk', 0, {});
    }
    const step = WALK_SPEED * catScale(settings.size, sizeOf(c)) * STROLL * dt, dir = Math.sign(e.tx - c.x) || 1;
    c.facing = dir; c.x += dir * Math.min(step, Math.abs(e.tx - c.x)); c.y = f.y;
    if (Math.abs(e.tx - c.x) < 0.5) { delete c.enter; set(c, 'stand', 0.7); }
  }

  // Runs ahead of the normal behaviour; true when it has dealt with the cat this tick.
  function awayUpdate(c, t, dt) {
    if (c.exit && c.state === 'held') delete c.exit;     // picked up on her way out: she tries again after landing
    if (c.gone && !c.enter && !awayWanted) beginEnter(c);
    if (c.enter && awayWanted) { const was = c.gone; delete c.enter; if (was) return true; }   // sent away again: out of sight stays out, one on screen leaves
    if (c.enter) { enterStep(c, t, dt); return true; }
    if (c.gone) return true;
    if (awayWanted && !c.exit && !AIRBORNE.has(c.state)) {
      if (c.surface.type === 'ledge') {   // up on a window: hop down to her screen's floor first (the exit is along the floor)
        const f = floorById(world, displayOf(c)) || world.floors.find(g => !world.blocked.has(g.id)) || world.floors[0];
        if (!f) { c.gone = true; return true; }
        jumpTo(c, clampToFloor(f, c.x, halfWidth(c)), f.y, { type: 'floor', id: f.id }, 'hop');
        return true;
      }
      beginExit(c);
      if (c.gone) return true;
    }
    if (c.exit && !awayWanted) {
      if (c.exit.go) {   // already on her way out: she turns round and strolls back in
        const x = c.exit, f = floorById(world, x.floor);
        delete c.exit;
        if (!f) { set(c, 'stand', 0.3, {}, 0); return true; }
        c.enter = { t: 0, side: x.dir, floor: f.id, tx: clampToFloor(f, c.x - x.dir * halfWidth(c) * 3, halfWidth(c)) };
        return true;
      }
      delete c.exit; set(c, 'stand', 0.3, {}, 0); return true;   // changed her mind before setting off
    }
    if (c.exit) { exitStep(c, t, dt); return true; }
    return false;
  }

  function update(c, t, dt) {
    const el = t - c.t0;
    if (awayUpdate(c, t, dt)) return;
    if (c.eng && ownerOf.size) { const own = ownerOf.get(c.eng.kind); if (own?.update && own.update(c, t, dt)) return; }
    switch (c.state) {
      case 'walk': {
        const r = walkStep({ ...c, halfWidth: halfWidth(c) }, world, c.data.target, WALK_SPEED * catScale(settings.size, sizeOf(c)) * speedOf(c) * dt * (c.data.run ? 2 : 1));
        if (r.fall) { startFall(c); break; }
        if (Math.abs(r.x - c.x) > 0.01) c.facing = r.x > c.x ? 1 : -1;
        c.x = r.x; c.y = r.y;
        if (c.surface.type === 'ledge') c.surface.offset = r.offset;
        if (r.arrived) arrive(c, c.data.next);
        break;
      }
      case 'jump': {
        const d = c.data, u = Math.min(1, el / c.dur);
        let { tx, ty } = d;
        if (d.surface.type === 'ledge') {
          const w = world.wins.get(d.surface.id);
          if (w) { tx = w.left + d.offset; ty = w.top; }
        }
        c.x = d.x0 + (tx - d.x0) * u;
        c.y = d.y0 + (ty - d.y0) * u - Math.sin(Math.PI * u) * d.arc;
        if (u >= 1) {
          if (d.surface.type === 'floor') land(c, tx, ty, d.surface);
          else if (world.ledges.some(l => l.id === d.surface.id && tx >= l.x0 && tx <= l.x1)) land(c, tx, ty, d.surface);
          else startFall(c);
        }
        break;
      }
      case 'fall': {
        c.data.vy += GRAVITY * dt;
        const ny = c.y + c.data.vy * dt;
        const below = surfaceUnder(world, c.x, c.y);
        if (ny >= below.y) land(c, c.x, below.y, below);
        else c.y = ny;
        break;
      }
      case 'climb': {
        const d = c.data, w = world.wins.get(d.id);
        if (!w) { startFall(c); break; }
        c.x = d.side === 'left' ? w.left : w.right;
        c.y -= CLIMB_SPEED * dt;
        if (c.y <= w.top + metricsOf(c, 'climb').height * 0.5) {
          jumpTo(c, w.left + d.offset, w.top, { type: 'ledge', id: d.id, y: w.top }, 'hop');
          c.data.arc = 18;
        }
        break;
      }
      case 'held':
        if (cursor) { c.x = cursor.x; c.y = cursor.y; }
        break;
      default: {
        // Resting cats are re-checked every tick: a window can stop moving
        // with nothing left under her, or her screen can go away.
        const r = followAttachment({ ...c, halfWidth: halfWidth(c) }, world);
        if (r.fall) { startFall(c); break; }
        c.x = r.x; c.y = r.y;
        if (el >= c.dur) {
          const e = c.eng;
          if (c.state === 'pet' || c.state === 'bellyroll') set(c, 'sit', rand(2, 4));
          else if (c.state === 'sleep') set(c, 'stretch', 1.5);
          else decide(c);
          // L18: a cuddle that ends by its own timer leaves no engagement behind (cleared AFTER the transition, so no hook loses her)
          if (e && c.eng === e && (e.kind === 'cuddle' || e.kind === 'nap-beside') && c.state !== 'cuddle') c.eng = null;
        }
      }
    }
    if ((c.state === 'sleep' || c.state === 'cuddle') && t > c.nextZ) { c.nextZ = t + 1.6; floaty(c, 'z', '#ffffff'); }
  }

  function followAll() {
    for (const c of cats.values()) {
      if (AIRBORNE.has(c.state) || c.gone || c.exit || c.enter) continue;
      const r = followAttachment({ ...c, halfWidth: halfWidth(c) }, world);
      if (r.fall) startFall(c);
      else { c.x = r.x; c.y = r.y; }
    }
  }

  // In the photo look a resting cat may be playing a filmed loop; tick at least as fast as it plays.
  function loopRate() {
    if (settings.look !== 'photo') return Infinity;
    let fps = 0;
    for (const c of cats.values()) {
      if (!c.def.photos) continue;
      const p = resolvePose(c.def.photos, poseOf(c.state), c.pick);
      if (p.frames?.length) fps = Math.max(fps, p.fps || 12);
    }
    return fps ? Math.floor(1000 / fps) : Infinity;
  }

  /* ---------- public API ---------- */

  // keepEngaged: a cat who still has an engagement (a bed or idlesleep sleeper, the only kinds calm leaves) is left as she is.
  function settle(keepEngaged = false) {
    for (const c of cats.values()) {
      c.nextPerch = 0;
      if (!AIRBORNE.has(c.state) && !(keepEngaged && c.eng)) set(c, 'stand', 0);
    }
  }

  // Calm mode: quiet time (until a wall-clock time) or a focus session (until its part ends it: Infinity). Every transient engagement ends.
  function beginQuiet(until, focus = false) {
    quietUntil = until; quietFocus = focus;
    breakAll('calm', false);         // bed and idlesleep sleepers stay
    if (held === TOY) held = null;
    toy = null; settle(true);
  }

  function endQuiet() {
    quietUntil = 0; quietFocus = false;
    for (const c of cats.values()) {
      c.nextPerch = now() + 60;
      if (c.state === 'sleep' && c.id !== steered && !c.eng) set(c, 'stretch', 1.5);   // a bed or idlesleep sleeper keeps sleeping: that part wakes her
    }
  }

  function playWithToy(t, dt) {
    if (held === TOY || !toy) return;
    if (!rollMouse(toy, world, dt)) { toy = null; return; }
    if (quietUntil || held || t < toy.nextPlay || Math.abs(toy.vx) > 190) return;
    const floor = floorById(world, toy.floor);
    const ctx = engCtx(), candidates = [...cats.values()].filter(c => !c.gone && !c.enter && !c.exit && !batted.has(c.id) && c.id !== steered && displayOf(c) === toy.floor && !ctx.paused && !ctx.awayWanted &&   // nobody bats while paused or away (engage rule 7)
      (!c.eng || (E.PRIORITY[c.eng.kind] <= 2 && c.eng.kind !== 'bed')) &&   // a toss breaks idlesleep and anything at level 2 or below, for the batter only
      (['stand','sit','loaf'].includes(c.state) || (c.state === 'walk' && !c.data.next) || c.eng?.kind === 'idlesleep'));
    candidates.sort((a,b) => Math.hypot(a.x-toy.x,a.y-toy.y) - Math.hypot(b.x-toy.x,b.y-toy.y));
    const c = candidates[0];
    if (!c) return;
    if (c.eng) { E.interrupt(c, 'toy', engCtx()); set(c, 'stand', 0); }   // the toy decides her state from here
    const tx = clampToFloor(floor, toy.x, halfWidth(c));
    if (c.surface.type !== 'floor') {
      jumpTo(c, tx, floor.y, { type: 'floor', id: floor.id }, 'hop');
    } else if (Math.abs(c.x-tx) > halfWidth(c)) {
      walkTo(c, tx, { then: 'toy' });
    } else if (toy.y >= floor.y - halfWidth(c)) {
      const other = otherCat(c);
      c.facing = other && Math.abs(other.x-c.x)>halfWidth(c) ? Math.sign(other.x-c.x) : c.facing;
      set(c, 'bat', 0.45);
      E.start(c, 'toy', { now: t });
      batted.add(c.id);
      toy.vx = c.facing * 820;
      toy.vy = -145;
    }
    toy.nextPlay = t + 0.4;
  }

  // What a part gets: thin closures, no brain internals. Its own seeded random streams (per kind) are derived from partRandom.
  const streams = new Map();
  const partStream = kind => {
    let st = streams.get(kind);
    if (!st) {
      let a = Math.floor(partRandom() * 4294967296) >>> 0;
      st = () => {   // mulberry32
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      streams.set(kind, st);
    }
    return st;
  };
  // api.part(kind): one frozen, cached view per kind with only the flags other parts may read (L137).
  const flagViews = new Map();
  function flagsOf(kind) {
    const have = flagViews.get(kind);
    if (have) return have;
    if (!ownerOf.get(kind)) return null;
    const view = Object.freeze({
      get on() { return !!ownerOf.get(kind)?.on; }, get out() { return !!ownerOf.get(kind)?.out; }, get sleepy() { return !!ownerOf.get(kind)?.sleepy; },
      get night() { return !!ownerOf.get(kind)?.night; }, get awayPc() { return !!ownerOf.get(kind)?.awayPc; },
    });
    flagViews.set(kind, view);
    return view;
  }
  const api = {
    now, rand, random: partStream, cats, view, set, walkTo, jumpTo, land, startFall, spaced, halfWidth, sizeOf, floaty,
    displayOf: c => (world ? displayOf(c) : null), world: () => world, settings: () => settings, calm: () => !!quietUntil, wall,
    // The calm engine, for the focus part: begin a focus session's calm / end it (the cats wake with a stretch) / the break's Playful.
    quiet: { begin: () => beginQuiet(Infinity, true), end: () => endQuiet(), playful: on => { breakPlay = !!on; } },
    reduced: () => reduced, snowing: () => (snowing ? snowing() : level), snowSeason: () => snowSeason(now()), steeredId: () => steered, modsOf: modsFor, part: kind => flagsOf(kind),   // part(kind): flags of another part (`on`, `out`, `sleepy`, `night`, `awayPc`), read lazily; never the part itself
    // offer(kind): the explicit command seam: the frozen `offer` object the part that owns `kind` publishes (snowpile's lowering, the surprises' slot), or null. Flags stay read-only; this is the one way a part may ask another to do something.
    offer: kind => ownerOf.get(kind)?.offer ?? null,
    today: () => today(),   // the injectable calendar (a Date), for a part that depends on the date (Santa's sleigh)
    // The toy is core state. windowplay may only ask whether a toy was just tossed (once, while it still lies at rest), take it off the
    // floor when it lands on a window top, and put a fresh one back to fall; it never holds the live object.
    toy: {
      put: t => {
        if (!t || !['x', 'y', 'vx', 'vy', 'nextPlay'].every(k => Number.isFinite(t[k])) || t.floor == null) return;
        toy = { x: t.x, y: t.y, vx: t.vx, vy: t.vy, floor: t.floor, nextPlay: t.nextPlay };
      },
      take: () => { toy = null; },
      tossed: () => {
        if (tossSeen === tossCount) return null;
        tossSeen = tossCount;
        return toy && !toy.vx && !toy.vy ? { x: toy.x, floor: toy.floor } : null;
      },
    },
    engage: {
      PRIORITY: E.PRIORITY, CLASS: E.CLASS, MAX: E.MAX,
      eligible: c => E.eligible(c, engCtx()),
      canStart: (c, kind, partner = null) => E.canStart(c, kind, engCtx(), partner),
      start: (c, kind, o = {}) => E.start(c, kind, { now: now(), ...o }),
      interrupt: (c, reason) => E.interrupt(c, reason, engCtx()),
      finish: c => E.finish(c, engCtx()),
      breakAll,
    },
  };
  for (const make of partFactories) {
    const p = make(api);
    if (!p) continue;
    for (const k of [...(p.kind ? [p.kind] : []), ...(p.kinds || [])]) ownerOf.set(k, p);
    for (const name of Object.keys(hooks)) {
      if (name === 'update' || typeof p[name] !== 'function') continue;
      if (name === 'decide' && p.decideFirst) hooks.decide.splice(hooks.decide.filter(q => q.decideFirst).length, 0, p);   // decideFirst parts run first, in registry order among themselves
      else hooks[name].push(p);
    }
    if (typeof p.update === 'function') hooks.update.push(p);
    if (typeof p.mods === 'function') modSources.push(c => p.mods(c));
  }
  for (const src of extraMods || []) modSources.push(c => src(c, api));

  return {
    cats,
    get world() { return world; },
    get settings() { return settings; },
    get activities() {
      const a = { placing, pinned: !!pin, quiet: !!quietUntil };
      for (const p of hooks.activities) Object.assign(a, p.activities());   // the parts' tray keys (laser, focus, bed, bird)
      return a;
    },
    // Before quit: parts flush what they keep (diary naps, bonds).
    finish() { for (const p of hooks.finish) p.finish(); },
    // End every transient engagement now (durable ones suspend). Away, pause and quiet call it themselves.
    breakAll(reason = 'away') { breakAll(reason); },
    part(kind) { return ownerOf.get(kind) || null; },   // the part that owns an engagement kind (the app wires its saver to it: friends = 'play')
    beginPin() { placing = !placing; },
    previewPin() { return world && cushionSpot(world, cursor, cushionHalf()); },
    confirmPin() {
      const candidate = this.previewPin();
      if (!placing || !candidate) return false;
      pin = candidate; placing = false; settle();
      return true;
    },
    removePin() { pin = null; placing = false; },
    toggleQuiet() {
      const fp = ownerOf.get('focus');
      if (quietUntil) { if (!fp?.stop()) endQuiet(); return; }   // a focus session ends as a plain stretch; plain quiet time just ends
      fp?.stop();                                                // quiet time cuts a focus break short
      beginQuiet(wall() + 25 * 60);   // wall time: a locked PC freezes the brain's clock, not the lunch break
    },
    // Focus sessions (logic/focus.mjs, parts/focus.mjs): "Focus for..." 25 / 50 / N minutes. The timer runs on the wall clock; the calm above is its engine.
    startFocus(minutes) { ownerOf.get('focus')?.start(minutes ?? settings.focusMinutes); },
    endFocus() { ownerOf.get('focus')?.stop(); },
    pollFocus() { ownerOf.get('focus')?.poll(); },   // the app calls it while the cats are away and tick() is not running
    onFocus(fn) { ownerOf.get('focus')?.listen(fn); },
    get focus() { return ownerOf.get('focus')?.info() ?? { state: 'idle', paused: false, remaining: 0, total: 0, minutesLeft: 0, presets: [25, 50], custom: settings.focusMinutes, activity: null }; },
    // Put a treat out for the cats (parts/treat.mjs): { ok: true } or { ok: false, why } (see the part). No treat part: refused as 'out'.
    giveTreat() { return ownerOf.get('treat')?.give() ?? { ok: false, why: 'out' }; },
    // "Surprise me" (tray, Play): the surprises that could start right now, and start one of them (its kind, or null). No surprises part: none.
    surpriseChoices() { return ownerOf.get('surprise')?.choices() ?? []; },
    surpriseNow() { return ownerOf.get('surprise')?.surpriseNow() ?? null; },
    tossToy() {
      if (!world || quietUntil || held || awayWanted) return;
      const near = [...cats.values()].filter(c => !c.gone && !c.enter && !c.exit && !['sleep','cuddle','held'].includes(c.state) &&
        !world.blocked.has(displayOf(c))).sort((a,b) => cursor ?
          Math.hypot(a.x-cursor.x,a.y-cursor.y) - Math.hypot(b.x-cursor.x,b.y-cursor.y) : 0)[0];
      const f = near ? floorAt(world, near.x, near.y) : world.floors.find(f => !world.blocked.has(f.id));
      if (!f || world.blocked.has(f.id)) return;
      batted.clear();
      toy = { x: clampToFloor(f, near ? near.x + near.facing*80 : (f.x0+f.x1)/2, 12),
        y: f.y-90, vx: 0, vy: 0, floor: f.id, nextPlay: now()+0.35 };
      tossCount++;
    },

    // How many cuddle pictures each pair has ({ [pairKey]: n }); an unknown pair has one.
    setPairs(counts) { pairCounts = counts && typeof counts === 'object' ? counts : {}; },

    // Replace the cat definitions; cats still out keep their state, new ones are spawned, gone ones leave.
    setCats(next) {
      catDefs = Array.isArray(next) ? next : [];
      if (world) { syncShown(); followAll(); }
    },

    // Main's away model (hide, presentation): true sends every cat off by the nearest free screen edge,
    // or, with { instant: true } (a presentation), makes them vanish at once; false brings them strolling back in.
    // Steering ends. Cats created while it is on start gone (see syncShown).
    setAway(on, { instant = false } = {}) {
      on = !!on;
      awayWanted = on;
      if (!on) return;
      placing = false;   // the overlays would otherwise keep catching every click once the cats are back
      if (steered) stopSteering();
      if (held === TOY) held = null;
      toy = null;
      // Nobody is left cuddling, petted or batting at a cat that is about to leave.
      for (const c of cats.values()) if (!c.gone && ['cuddle', 'pet', 'bellyroll', 'bat'].includes(c.state)) set(c, 'stand', 0, {}, 0);
      breakAll('away');   // transient engagements end at once, their extras (clip, bird, laser) vanish; durable ones suspend
      if (instant && world) {
        if (held) held = null;
        for (const c of cats.values()) if (!c.gone) vanish(c);
      }
    },
    // True once every cat has gone out of sight (the app can stop drawing and ticking).
    get away() { if (!awayWanted) return false; for (const c of cats.values()) if (!c.gone || c.enter) return false; return true; },

    // The energy governor's limits (main sets them; never saved). Defaults are the normal rates.
    setGovernor(g = {}) {
      gov = { restMs: g.restMs > 0 ? g.restMs : 250, movingMs: g.movingMs > 0 ? g.movingMs : 50, cap3d: g.cap3d > 0 ? g.cap3d : 60, saver: !!g.saver };
    },

    // Reduce motion (main decides from the setting and the OS): the 'reduced' activity, no chasing the pointer. Steering is the user's own.
    setReduceMotion(on) { reduced = !!on; },
    // Falling snow. snowLevel(): 0 none, 1 light, 2 heavy, as of the last tick (0 before any tick, out of season, Off, Reduce motion,
    // on battery, no cat out). letItSnow(): a heavy fall for HEAVY_SECONDS of brain time; false (nothing changed) out of season or Off.
    snowLevel() { return level; },
    snowSeason() { return snowSeason(now()); },
    letItSnow() { if (!snowSeason(now()) || settings.fallingSnow === 'off') return false; fall.letItSnow(now()); return true; },

    // Main always sends whole settings, so `cats` (when given) replaces the
    // per-cat entries outright: a cat main forgot (removed) is forgotten here too.
    setSettings(raw) {
      const prev = settings;
      settings = normalizeSettings({ ...settings, ...raw });
      if (settings.paused && steered) stopSteering();
      const had = !!world;
      rebuildWorld();
      if (world) { syncShown(); followAll(); } else if (had) breakAll('world');   // the screens went: nothing resumes stale   // no screen to be on: nothing resumes stale
      if (settings.paused) breakAll('paused');
      for (const p of hooks.settings) p.settings(settings, prev);
    },

    // windows: global DIP rects, top of the z-order first; displays: [{ id, bounds, work, covered }]
    setWorld(next) {
      input = { windows: next.windows || [], displays: next.displays || [] };
      if (pin && !input.windows.some(w => w.id === pin.id)) pin = null;
      const had = !!world;
      rebuildWorld();
      if (world) { syncShown(); followAll(); } else if (had) breakAll('world');
      for (const p of hooks.world) p.world(input);
    },

    setCursor(x, y) {
      const moved = cursor && (cursor.x !== x || cursor.y !== y);
      cursor = { x, y };
      const sc = steer && cats.get(steered);
      if (steer && !(sc && steerBlocked(sc))) {
        // Any actual pointer movement counts as input and renews the idle timer, in both modes.
        // The pointer takes over from the keys once it has moved away from where it was at the last key.
        if (steer.mode === 'key' && !steer.cursorAtKey) steer.cursorAtKey = { x, y };   // the first point ever known: a reference, not a movement
        else if (steer.mode === 'key' && Math.hypot(x - steer.cursorAtKey.x, y - steer.cursorAtKey.y) > STEER_MOUSE) {
          steer.mode = 'mouse'; steer.nextPlan = 0; steer.lastInput = now();
        } else if (moved) steer.lastInput = now();
      }
      if (held === TOY && world && toy) {
        const f = floorAt(world, x, y);
        if (!world.blocked.has(f.id)) Object.assign(toy, { x: clampToFloor(f,x,0), y: Math.min(y,f.y-7), floor: f.id });
      }
      let claimed = false; for (const p of hooks.cursor) claimed = p.cursor(x, y, !!moved) || claimed; if (claimed) return;   // every part sees the move; any claim skips core cursor play
      if (!moved || !world || held || placing || quietUntil || awayWanted || reduced || settings.paused || !settings.cursorPlay) return;
      const t = now();
      for (const c of cats.values()) {
        if (c.gone || c.enter || c.exit || c.eng || c.id === steered || !['sit', 'loaf', 'stand'].includes(c.state) || t < (c.nextCursorPlay ?? 0)) continue;
        const display = input.displays.find(d => d.id === displayOf(c));
        if (!display || display.covered) continue;
        const b = display.bounds;
        if (x < b.x || x >= b.x + b.width || y < b.y || y >= b.y + b.height) continue;
        const dx = x - c.x, height = metricsOf(c, poseOf(c.state)).height;
        if (Math.abs(dx) > 220 * modsFor(c).cursor || y < c.y - height - 40 || y > c.y + 8) continue;
        const span = spanOf(view(c), world);
        if (x < span.x0 || x > span.x1 || span.x1 - span.x0 < 2 * halfWidth(c)) continue;
        c.nextCursorPlay = t + 8;
        c.facing = dx >= 0 ? 1 : -1;
        const gap = halfWidth(c) * 1.8;
        if (Math.abs(dx) > gap + 8) walkTo(c, x - c.facing * gap, { then: 'watch' });
      }
    },

    input(ev) {
      for (const p of hooks.input) if (p.input(ev)) return true;
      // A click from an overlay while placing the perch; its own position beats the polled cursor.
      if (ev.type === 'pin') {
        if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) cursor = { x: ev.x, y: ev.y };
        return this.confirmPin();
      }
      if (ev.type === 'cancelPin') { placing = false; return; }
      if (ev.id === TOY && ev.type === 'grab' && toy && !held) {
        held = TOY; toy.vx = 0; toy.vy = 0; batted.clear(); return;
      }
      if (ev.type === 'release' && held === TOY) { held = null; return; }
      const c = ev.id ? cats.get(ev.id) : (held ? cats.get(held) : null);
      if (ev.type === 'pet' && c) petCat(c);
      else if (ev.type === 'grab' && c && !held) {
        if (c.eng) E.interrupt(c, 'held', engCtx());   // her partner is released finite
        held = c.id; c.surface = { type: 'air' }; set(c, 'held');
        if (cursor) { c.x = cursor.x; c.y = cursor.y; }
      } else if (ev.type === 'release' && held) {
        const hc = cats.get(held); held = null;
        if (hc) { if (ev.x != null) { hc.x = ev.x; hc.y = ev.y; } release(hc); }
      }
    },

    get held() { return held; },

    get steering() { return steered; },

    // Steer one shown cat (or stop with null). Ignored while paused or for a cat that isn't out.
    steer(id) {
      if (id == null) return stopSteering();
      const c = cats.get(id);
      if (!c || !world || settings.paused || awayWanted || c.gone || c.exit || c.enter) return;
      if (steered && steered !== id) stopSteering();
      // Any engagement ends, and her partner is released finite (a cuddle ends for both: they decide afresh).
      if (c.eng) E.interrupt(c, 'steer', engCtx());
      if (c.state === 'cuddle') {
        const o = cats.get(c.data.partner);
        if (o && o.state === 'cuddle') set(o, 'stand', 0);
      }
      if (!AIRBORNE.has(c.state)) set(c, 'stand', 0);   // a held cat stays held; an airborne one finishes her move
      steered = id;
      steer = { mode: 'key', down: new Set(), lastInput: now(), cursorAtKey: cursor && { ...cursor }, nextPlan: 0 };
      for (const p of hooks.steer) p.steer(id);   // a part that must end when steering starts (the laser) says so here
    },

    // Held keys and newly pressed ones (see the plan); any key counts as input and switches to keys.
    steerInput({ down = [], pressed = [] } = {}) {
      if (!steer || awayWanted) return;
      steer.down = new Set(down);
      const c = cats.get(steered);
      if (c && (down.length || pressed.length) && !steerBlocked(c)) {
        steer.mode = 'key'; steer.lastInput = now(); steer.cursorAtKey = cursor && { ...cursor };
      }
      if (pressed.includes('esc')) return stopSteering();
      if (!c) return;
      for (const k of pressed) {
        if (steerFree(c)) steerPress(c, k);
        else if (k !== 'esc' && k !== 'left' && k !== 'right' && k !== 'shift') steer.buf = { key: k, t: now() };
      }
    },

    tick() {
      const t = now(), dt = Math.min(0.1, Math.max(0, t - last));
      last = t;
      if (quietUntil && wall() >= quietUntil) endQuiet();
      if (ownerOf.size) ownerOf.get('focus')?.poll();
      if (steer && t - steer.lastInput >= STEER_IDLE) stopSteering();   // runs even while her screen is covered
      if (world) {
        E.sweep(cats, engCtx());   // every exit rule of every engagement, in one place
        if (hooks.tick.length) for (const p of hooks.tick) p.tick(t, dt);
        playWithToy(t, dt);
        for (const c of [...cats.values()]) {
          if (awayWanted && !c.gone && c.state !== 'held' && world.blocked.has(displayOf(c))) { c.gone = true; delete c.exit; }   // behind a fullscreen app: just gone
          const d = displayOf(c);
          if (d != null && world.blocked.has(d) && c.state !== 'held') continue;   // waiting behind a fullscreen app
          if (c.id === steered) steerTick(c, t);
          update(c, t, dt);
        }
      }
      for (let i = floaties.length - 1; i >= 0; i--) if ((t - floaties[i].t0) / FLOAT_LIFE >= 1) floaties.splice(i, 1);

      // The y of the surface a cat's shadow falls on (null: no shadow). Standing cats: her own feet. A jump: the
      // ground slides from where she left to where she lands, so her height above it is the arc. A fall: the
      // surface under her. Held, climbing and returning cats: none (a cat waiting to leave or walking out keeps hers until she is gone) (a gone cat is not in the frame at all).
      const groundOf = c => {
        if (c.state === 'held' || c.state === 'climb' || c.enter || !world) return null;
        if (c.state === 'fall') return surfaceUnder(world, c.x, c.y)?.y ?? null;
        if (c.state === 'jump') {
          const d = c.data, u = c.dur > 0 ? Math.max(0, Math.min(1, (t - c.t0) / c.dur)) : 1;   // dur 0 would be NaN
          let ty = d.ty;
          if (d.surface.type === 'ledge') { const w = world.wins.get(d.surface.id); if (w) ty = w.top; }
          const gy = d.y0 + (ty - d.y0) * u;
          return Number.isFinite(gy) ? gy : null;
        }
        return c.y;
      };
      const frameCats = [...cats.values()].filter(c => !c.gone).map(c => {
        const tt = t + c.seed;
        const face = ['pet','bellyroll'].includes(c.state) ? 'happy' : c.state === 'fall' ? 'wide' : (tt % 4.1) < 0.14 ? 'blink' : 'open';
        const out = {
          id: c.id, name: c.def.name, hasPhotos: !!c.def.photos, x: c.x, y: c.y, gy: groundOf(c), state: c.state, pose: poseOf(c.state), pick: c.pick, face, t: tt, since: c.t0 + c.seed,
          leaving: !!(c.exit || c.enter), facing: c.facing, partner: c.data.partner ?? null, onCushion: !!c.data.onCushion, twitch: (tt % 6.7) < 0.2,
        };
        if (hooks.decorate.length) for (const p of hooks.decorate) p.decorate(c, out);   // clip / tilt / lift, only while a part has her engaged
        return out;
      });
      // Winter only, and only while a cat is out: the floors and window tops the overlay lays snow on.
      const snowWanted = !!(world && frameCats.length && snowSeason(t));
      level = snowWanted ? fall.level(t, { mode: settings.fallingSnow, season: true, calm: reduced || gov.saver }) : 0;
      let snowField;
      if (snowSent === undefined || (snowWanted ? (!surfacesEqual(snowSent, world) || snowSent.fall !== level) : snowSent !== null)) {
        snowRev++; snowSent = snowWanted ? { floors: world.floors, ledges: world.ledges, covers: world.covers, fall: level } : null; snowField = snowSent; snowSentAt = t;
      } else if (t - snowSentAt > SNOW_RESEND) { snowField = snowSent; snowSentAt = t; }
      // One cuddle picture per pair, chosen here so every display draws the same one: a new one,
      // never the last, each time a pair starts cuddling, kept while it stays together.
      const cushion = world && cushionPosition(world, placing ? this.previewPin() : pin, cushionHalf());
      const np = findPairs(frameCats, cushion, placing, pairPool, (a, b) => a.hasPhotos && b.hasPhotos);
      const pairPicks = {}, nowActive = new Set();
      for (let k = 0; k < np; k++) {
        const key = pairPool[k].key, n = pairCounts[key] > 1 ? Math.floor(pairCounts[key]) : 1;
        nowActive.add(key);
        if (!activePairs.has(key)) {
          const last = pairPick.get(key);
          let pick = 0;
          if (n > 1) {
            if (last >= 0 && last < n) { const i = Math.min(n - 2, Math.floor(pickRandom() * (n - 1))); pick = i >= last ? i + 1 : i; }
            else pick = Math.min(n - 1, Math.floor(pickRandom() * n));
          }
          pairPick.set(key, pick);
        }
        pairPicks[key] = pairPick.get(key);
      }
      activePairs = nowActive;
      // Placing counts as moving so the cushion preview keeps up with the pointer.
      const movingCore = held || placing || steered || (toy && (toy.vx || toy.vy)) || floaties.some(f => f.fast) || [...cats.values()].some(c => !RESTING.has(c.state))
        // 3D only: a cat that has just changed state is still cross-fading and turning, which needs frames
        || (settings.look === '3d' && [...cats.values()].some(c => t - c.t0 < 0.3))
        || (hooks.moving.length > 0 && hooks.moving.some(p => !p.surprise && p.moving(t)));
      // A moving surprise (a part with `surprise: true`) is its own frame source: the tick runs at the Graphics level's rate
      // while only surprises move, never faster than the battery governor allows.
      const movingSurprise = hooks.moving.length > 0 && hooks.moving.some(p => p.surprise && p.moving(t));
      const moving = movingCore || movingSurprise;
      const surpriseMs = Math.max(gov.saver ? gov.movingMs : 0, Math.round(1000 / surpriseFps(settings.graphics)));
      const frame = {
        cats: frameCats,
        toy: toy && { x: toy.x, y: toy.y },
        cushion,
        placing,
        pairPicks,
        floaties: floaties.map(f => ({ key: f.key, ch: f.ch, color: f.color, x: f.x, y: f.y, u: (t - f.t0) / FLOAT_LIFE })),
        held,
        steered,
        // The snow surfaces: an object or null when they change (and every few seconds), otherwise undefined: keep the last one.
        snow: snowField,
        snowRev,
        // With look '3d' the brain runs at the 3D rate even while the overlay still shows pixel (model loading, no WebGL); accepted.
        rate: Math.min(held ? 16 : moving ? Math.min(movingCore ? Math.min(settings.look === '3d' ? Math.round(1000 / Math.min(settings.fps3d || 30, gov.cap3d)) : gov.movingMs, steered ? 33 : Infinity) : Infinity, movingSurprise ? surpriseMs : Infinity) : gov.restMs, loopRate()),
      };
      // Part-owned frame keys (bird, laser, bed, focus): absent unless a part is active.
      // A part may add only keys the core frame does not have (L25), plus the ones it declares in `frameOverrides` (windowplay's toy on a window).
      if (hooks.frame.length) for (const p of hooks.frame) { const extra = p.frame(t, frameCats); if (extra) for (const k of Object.keys(extra)) if (!(k in frame) || p.frameOverrides?.includes(k)) frame[k] = extra[k]; }
      return frame;
    },
  };
}
