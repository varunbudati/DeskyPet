// Snow that piles up, windows that shed it, cats that notice it (1.11.0). The pile is a depth 0..1 for the floor (one shared depth for every
// display) and one per window; it grows while it snows (api.snowing(): 1 light, 2 heavy), melts when it does not, and is quantized to
// PILE_STEPS visible steps (logic/snowpile.mjs) so the overlay redraws only when a step changes. Moving a window 6 DIP or more knocks its
// snow off (a puff when it held at least PUFF_MIN_STEP steps). A cat on the snow stands higher by half the extra depth (`snowLift`, never the
// bed's `lift`; a cat curled in the bed gets none: the bed already positions her).
// Frame keys, all part-owned and absent until it has snowed: `pile: { f, w: { [windowId]: step } }` with `pileRev` (sent on change and every
// 5 s while any depth is non-zero, so an overlay that opened late catches up; the all-zero state once), `puffs: [{ n, x0, x1, y, step }]`
// for one frame, and each frame cat's `snowLift`. Nothing here runs while it is not snowing and nothing lies on the ground.
// The cats' side is the engagement kind `snowwatch` (level 1, transient, 25 s): now and then a free cat on a floor or window top sits and
// watches the flakes for 6 to 14 s, wide-eyed, and sometimes bats at one. One watcher at a time; it ends the moment the snow stops.
import { followAttachment } from '../attach.mjs';
import { SIZE } from '../settings.mjs';
import { pileAdvance, pileStep, driftExtra, dustExtra, pileLift, shedWindows, PILE_STEPS } from '../snowpile.mjs';

const MAX_DT = 1;               // s of the pile's clock one tick may count (a pause, lock or sleep is not snowfall)
const RESEND = 5;               // s between resends of a non-zero pile
const PUFF_MIN_STEP = 2;        // a window holding fewer steps (1/8 of the cap) sheds without a puff
const CHECK_EVERY = 8;          // s between looks for a cat who notices the flakes
const NOTICE_CHANCE = 0.2;      // per look, per cat
const WATCH = [6, 14];          // s she watches
const BAT_CHANCE = 0.4;         // of a watch that includes a bat at a flake
const BAT_AT = [3, 8];          // s into the watch
const COOLDOWN = [180, 420];    // s after a watch ends before the next look (All winter snows for months: one watch every 3 to 7 min, about 3 to 5% of the time)
const BAT = 0.45;               // s of the existing bat state
const NOTICES = new Set(['stand', 'sit', 'loaf']);
const AIR = new Set(['jump', 'fall', 'climb', 'held']);

export function create(api) {
  // Its own stream, never the brain's (random, pickRandom, partRandom): a seeded run draws exactly the same numbers whether or not it snows (as D1's fall clock).
  let seedA = 0x51a0f1e5;
  const rng = () => {   // mulberry32
    seedA = (seedA + 0x6d2b79f5) >>> 0;
    let t = seedA;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = ([a, b]) => a + rng() * (b - a);

  let floor = 0;                           // depth 0..1
  const wins = new Map();                  // window id -> depth 0..1 (only windows with a ledge)
  const anchor = new Map();                // window id -> { left, top } as of its last report (shedWindows)
  const spot = new Map();                  // window id -> { x0, x1, y }: where its snow lay at the last tick (a puff appears there)
  let steps = { f: 0, w: new Map() };      // the quantized depths (what is drawn and what lifts the cats)
  let sig = '', sentSig = '', sentAt = -1e9, rev = 0, dirty = false;
  let puffN = 0, puffs = [], lastOut = null;
  let lastT = null, checkAt = 0, wasLevel = 0;
  let watcher = null;                      // { id, until, bat, batted } of the one cat who watches

  const present = c => !c.gone && !c.exit && !c.enter;
  const anyPile = () => floor > 0 || wins.size > 0;   // wins holds only windows with snow on them (or, while it snows, a fresh 0 that is about to grow)

  function quantize() {
    const w = new Map();
    for (const [id, p] of wins) { const s = pileStep(p); if (s > 0) w.set(id, s); }
    steps = { f: pileStep(floor), w };
    let s = String(steps.f);
    for (const [id, v] of w) s += `|${id}:${v}`;
    sig = s;
  }

  function clearAll() { floor = 0; wins.clear(); steps = { f: 0, w: new Map() }; sig = ''; }

  /* ---------- the pile ---------- */

  function pileTick(t, level, dt) {
    const world = api.world();
    floor = pileAdvance(floor, level, dt);
    const ledge = new Map();               // id -> its snow stretch
    for (const l of world.ledges) { const s = ledge.get(l.id); if (s) { s.x0 = Math.min(s.x0, l.x0); s.x1 = Math.max(s.x1, l.x1); } else ledge.set(l.id, { x0: l.x0, x1: l.x1, y: l.y }); }
    for (const id of [...wins.keys()]) if (!ledge.has(id)) wins.delete(id);           // its ledge is gone (closed, covered): it forgets silently
    if (level > 0) for (const id of ledge.keys()) if (!wins.has(id)) wins.set(id, 0);
    for (const [id, p] of wins) { const n = pileAdvance(p, level, dt); if (n > 0 || level > 0) wins.set(id, n); else wins.delete(id); }   // a melted window is dropped, so the part goes idle
    // A window that moved knocks its snow off: a puff where it lay (at the last tick), none for a mere dusting or under Reduce motion.
    const { moved } = shedWindows(anchor, world.wins);
    for (const id of moved) {
      const p = wins.get(id);
      if (p === undefined) continue;
      const step = pileStep(p), old = spot.get(id);
      if (step >= PUFF_MIN_STEP && old && !api.reduced()) puffs.push({ n: ++puffN, x0: old.x0, x1: old.x1, y: old.y, step });
      wins.delete(id);
    }
    spot.clear();
    for (const [id, s] of ledge) spot.set(id, s);
    quantize();
  }

  /* ---------- the cats ---------- */

  function notice(t, level) {
    if (watcher || t < checkAt) return;
    checkAt = t + CHECK_EVERY;
    for (const c of api.cats.values()) {
      if (c.eng || !present(c) || (c.surface.type !== 'floor' && c.surface.type !== 'ledge')) continue;
      if (!(NOTICES.has(c.state) || (c.state === 'walk' && !c.data.next))) continue;
      if (!api.engage.canStart(c, 'snowwatch') || rng() >= NOTICE_CHANCE) continue;
      if (!api.engage.start(c, 'snowwatch')) continue;
      api.set(c, 'sit', 25);
      watcher = { id: c.id, until: t + between(WATCH), bat: rng() < BAT_CHANCE ? t + between(BAT_AT) : null, batted: false };
      return;
    }
  }
  const end = c => { if (c.eng?.kind === 'snowwatch') api.engage.interrupt(c, 'done'); };

  return {
    kinds: ['snowwatch'],

    // She watches only while it snows.
    valid() { return api.snowing() > 0; },
    onBreak(c) { if (watcher?.id === c.id) { watcher = null; checkAt = api.now() + between(COOLDOWN); } },

    // She keeps her place (the window under her may move), watches, now and then bats at a flake, then the engagement ends.
    update(c, t) {
      if (!watcher || watcher.id !== c.id) { end(c); return true; }
      const f = followAttachment({ ...c, halfWidth: api.halfWidth(c) }, api.world());
      if (f.fall) { api.startFall(c); api.engage.interrupt(c, 'world'); return true; }
      c.x = f.x; c.y = f.y;
      if (c.state === 'bat') { if (t - c.t0 >= BAT) end(c); return true; }
      if (watcher.bat != null && !watcher.batted && t >= watcher.bat) { watcher.batted = true; api.set(c, 'bat', BAT); return true; }
      if (t >= watcher.until) end(c);
      return true;
    },

    // Wide eyes and a twitching tail while she watches.
    decorate(c, out) {
      if (c.eng?.kind === 'snowwatch') { out.face = 'wide'; out.twitch = (out.t % 0.8) < 0.3; }
      if (!anyPile() || (c.surface?.type !== 'floor' && c.surface?.type !== 'ledge') || AIR.has(c.state) || c.eng?.kind === 'bed') return;
      let extra = 0;
      if (c.surface.type === 'floor') { const s = steps.f; if (s > 0) extra = driftExtra(s, SIZE[api.settings().size]?.scale ?? 3); }
      else { const s = steps.w.get(c.surface.id) || 0; if (s > 0) extra = dustExtra(s); }
      // The bed's decorate ran first: a cat walking into or out of the bed already stands on its `lift`, so the snow adds only what is more than that
      // (the total is the larger of the two, not the sum: she does not drop or jump a few DIP when she curls up or stands).
      const lift = pileLift(extra) - (out.lift || 0);
      if (lift > 0) out.snowLift = lift;
    },

    tick(t) {
      const dt = lastT == null ? 0 : Math.min(MAX_DT, Math.max(0, t - lastT));
      lastT = t;
      const level = api.snowing();
      if (level > 0 && !wasLevel) checkAt = Math.min(checkAt, t + CHECK_EVERY);   // a shower or Let it snow starts: the first reaction stays quick
      wasLevel = level;
      if (!level && !anyPile()) { if (anchor.size) { anchor.clear(); spot.clear(); } return; }
      // Out of season (Snow in winter Off, or the season ended) nothing lies on the ground: the overlay has dropped the drift, so the cats stop standing on it.
      if (!api.snowSeason()) { if (anyPile() || anchor.size) { clearAll(); anchor.clear(); spot.clear(); puffs = []; } }
      else if (api.world()) pileTick(t, level, dt);
      if (level > 0) notice(t, level);
    },

    breakAll() { watcher = null; },

    // The one seam another part may use (api.offer('snowwatch'), the surprises' plough): read the depths and LOWER them (never raise); the next tick shows
    // the new step. These are the only writes another part may make to the pile.
    offer: Object.freeze({
      floorDepth: () => floor,
      windowDepth: id => wins.get(id) ?? 0,
      lowerFloor(d) { if (d < floor) { floor = Math.max(0, d); quantize(); } },
      lowerWindow(id, d) { const p = wins.get(id); if (p !== undefined && d < p) { wins.set(id, Math.max(0, d)); quantize(); } },
    }),

    frame(t) {
      const zero = steps.f === 0 && steps.w.size === 0;
      if (!puffs.length && !dirty && sig === sentSig && (zero || t - sentAt < RESEND)) return null;   // nothing to say: no allocation out of season
      const out = {};
      let any = false;
      if (sig !== sentSig || dirty) {
        if (!(zero && sentSig === '' && !dirty)) {   // never sent anything and nothing is lying: stay silent
          rev++; sentSig = sig; sentAt = t; dirty = false;
          out.pile = { f: steps.f, w: Object.fromEntries(steps.w) }; out.pileRev = rev; any = true;
          lastOut = out.pile;
        } else sentSig = sig;
      } else if (!zero && t - sentAt >= RESEND) {
        sentAt = t; out.pile = lastOut; out.pileRev = rev; any = true;
      }
      if (puffs.length) { out.puffs = puffs; puffs = []; any = true; }
      return any ? out : null;
    },

    /* ---------- for the tests and the simulator ---------- */
    get idle() { return !anyPile() && !anchor.size; },   // true once everything has melted and the part holds nothing
    get pile() { return { f: steps.f, w: Object.fromEntries(steps.w) }; },
    // Set the depths directly (0..1); the next tick sends them. `w` is { [windowId]: depth }.
    seed({ f = 0, w = {} } = {}) {
      floor = f; wins.clear();
      for (const [id, p] of Object.entries(w)) wins.set(Number.isNaN(+id) ? id : +id, p);
      quantize(); dirty = true;
    },
  };
}
