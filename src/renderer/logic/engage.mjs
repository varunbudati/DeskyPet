// Engagement: what a cat is doing besides ordinary life (decide() and the state machine).
// Pure: no clock reads (`now` is passed in), no brain internals. The brain builds a small `ctx`
// each time it asks, and calls canStart / start / interrupt / finish / sweep. Every behaviour
// ("part", see logic/parts/) starts its engagement through here and ends through here, so the
// exits (window closed, partner gone, display blocked, pause, away, steering, quiet...) are
// enforced in ONE place, once per tick (sweep), and no part can leave a cat in an Infinity state.
//
// A cat has at most one engagement: `c.eng = null | { kind, t0, partner: id|null, max: seconds }`.
//
// THE TABLE. The rows below are the source of truth: PRIORITY, CLASS and MAX (further down) must say exactly this, and
// test/interplay.test.mjs reads these lines and compares them (a kind added in code and not here, or the other way, fails).
// level = priority (a start needs a HIGHER level than the cat's current engagement; equal never interrupts), class = what away / pause /
// a blocked display do (transient ends, durable suspends and resumes untouched), max = the ceiling in seconds (older = 'timeout').
//
// | level | kind       | class     | max | owner part | what it is
// | 1 | idlesleep  | durable   | inf | presence   | you left the PC: curled up, weights only; anything higher wakes her
// | 1 | bed        | durable   | inf | bed        | curled in the cat bed: asleep, ignores bird / laser / ambush
// | 1 | cuddle     | transient | 30  | core       | the existing cuddle (a kind, so partner loss is generic)
// | 1 | nap-beside | transient | 30  | friends    | a nap beside a sleeper
// | 1 | snowwatch  | transient | 25  | snowpile   | she sits and watches the falling flakes, now and then bats at one
// | 1 | surprise   | transient | 60  | surprises  | a free cat trots after the snow plough, or looks up at a shooting star
// | 2 | play       | transient | 25  | friends    | two cats: stalk, tumble, chase (partner required)
// | 2 | ambush     | transient | 40  | windowplay | clipped, lying in wait at a window side
// | 2 | startle    | transient | 2   | windowplay | ride reaction (0.9 s); never cut short by a start
// | 2 | birdwatch  | transient | 45  | bird       | freeze, creep
// | 3 | greet      | transient | 12  | presence   | trot to the cursor, sit
// | 3 | laser      | transient | 150 | laser      | crouch, chase, bat (session cap 120 s)
// | 3 | treat      | transient | 40  | treat      | walk to the biscuit, sniff, eat (one eaten, 45 s on the floor)
// | 3 | sleighride | transient | 60  | santa      | she rides Santa's sleigh across the screen (Dec 20-26): real state sit on her floor, drawn lifted; ends hopped down
// | 4 | toy        | transient | 3   | core       | the existing bat
//
//   level 5  calm mode (quiet / focus): a global flag `ctx.calm`, not a per-cat kind; starting it ends every transient engagement
//            ('calm') except bed and idlesleep (already asleep: they stay). The pinned perch beats the bed for calm sleepers.
//   level 6  the user: held, pet, steer: always win (interrupt reasons 'held', 'pet', 'steer')
//   level 7  away, paused, blocked display, removed cat, world gone: always win
//
// Start rule: a kind may start on a cat when she is eligible() and her current engagement (if any) has a LOWER priority and is
// interruptible (start() itself also refuses to lower a cat's level). Two-cat kinds need both cats to pass, on one surface and one display. Reduce motion blocks play, ambush, greet
// and the laser chase; cursorPlay off blocks ambush and greet. Calm blocks every start.
//
// What each exit does, in one place (sweep, once per tick; every part only supplies `valid` and `onBreak`):
//   partner removed / hidden / airborne / held / steered / blocked / other kind   both cats released finite ('partner')
//   window closed, dragged, covered, no longer reaches the floor, bird gone      the part's `valid` is false: 'world' (she stands; clip cleared)
//   display unplugged / blocked                                                 transient: 'blocked' on the first sweep; durable: stay
//   pause / hide / away                                                         transient: 'paused' / 'away' (extras vanish); durable suspend
//   steer / hold / pet                                                          'steer' / 'held' / 'pet': hers ends, her partner is released finite
//   quiet or focus starts                                                       'calm': all but bed and idlesleep
//   older than MAX                                                              'timeout'
// Interrupt reasons: 'steer' 'held' 'pet' 'toy' (the caller sets the cat's state) and 'calm' 'away' 'paused' 'blocked' 'world'
// 'timeout' 'partner' 'removed' 'gone' (finish() settles the cat: always a finite state, never Infinity).
// A rider whose engagement ends in the air ('calm' 'away' 'paused' 'world' 'blocked') falls from where she is drawn (the santa part's onBreak).
//
// Seams between parts (X): a part reads another part's flags (`on`, `out`, `sleepy`; never the part) through `api.part(kind)` (the laser SESSION flag is
// `api.part('laser').on`: a session with no chaser still keeps a bird away and silences a greeting).

export const PRIORITY = Object.freeze({
  idlesleep: 1, bed: 1, cuddle: 1, 'nap-beside': 1, snowwatch: 1, surprise: 1,
  play: 2, ambush: 2, startle: 2, birdwatch: 2,
  greet: 3, laser: 3, treat: 3, sleighride: 3,
  toy: 4,
});
export const CLASS = Object.freeze({
  idlesleep: 'durable', bed: 'durable',
  cuddle: 'transient', 'nap-beside': 'transient', play: 'transient', ambush: 'transient', startle: 'transient',
  birdwatch: 'transient', greet: 'transient', laser: 'transient', treat: 'transient', sleighride: 'transient', toy: 'transient', snowwatch: 'transient', surprise: 'transient',
});
// The longest an engagement may last, in seconds (the ceiling: older ones are interrupted 'timeout').
export const MAX = Object.freeze({
  idlesleep: Infinity, bed: Infinity, cuddle: 30, 'nap-beside': 30, play: 25, ambush: 40, startle: 2,
  birdwatch: 45, greet: 12, laser: 150, treat: 40, sleighride: 60, toy: 3, snowwatch: 25, surprise: 60,
});
// Levels of the non-kind things, for the docs and tests.
export const LEVEL = Object.freeze({ calm: 5, user: 6, away: 7 });
// A startle (0.9 s) is never cut short by a start; interrupt() still ends it.
export const INTERRUPTIBLE = Object.freeze({
  idlesleep: true, bed: true, cuddle: true, 'nap-beside': true, play: true, ambush: true, startle: false, sleighride: false,
  birdwatch: true, greet: true, laser: true, treat: true, toy: true, snowwatch: true, surprise: true,
});
export const KINDS = Object.freeze(Object.keys(PRIORITY));
// Kinds that need a second cat (both must pass canStart, same surface, same display, neither steered).
export const TWO_CAT = Object.freeze(new Set(['cuddle', 'nap-beside', 'play']));
// Kinds reduce motion refuses to start (the laser dot may still show; the bird may still land; the treat is not here: cats walk to it, only a cat on a window stays up;
// snowwatch is: she would stay, but the flakes do not fall under reduced motion; surprise is too: no event runs under Reduce motion anyway, this is the one place
// the engine says so, so a later surprise that forgets the gate is still refused for the cats; sleighride is the same: Santa's flight never runs under Reduce motion).
export const REDUCED_BLOCKED = Object.freeze(new Set(['play', 'ambush', 'greet', 'laser', 'startle', 'snowwatch', 'surprise', 'sleighride']));
// Kinds that wait for / answer the cursor: refused when settings.cursorPlay is off.
export const CURSOR_KINDS = Object.freeze(new Set(['ambush', 'greet']));
// Durable kinds that are asleep already: quiet and focus do not move them.
export const CALM_KEEPS = Object.freeze(new Set(['bed', 'idlesleep']));
// Reasons where the caller sets the cat's own state (steering stands her, a grab holds her...).
export const SELF_HANDLED = Object.freeze(new Set(['steer', 'held', 'pet', 'toy', 'removed']));
// How finish() lets a cat go: 'stand' (stands, decides next tick), 'rest' (sits or loafs 2-4 s, then decides), 'none'.
export const RELEASE = Object.freeze({
  cuddle: 'stand', 'nap-beside': 'stand', ambush: 'stand', startle: 'stand', birdwatch: 'stand', bed: 'stand', idlesleep: 'stand', sleighride: 'stand', toy: 'none',
});
export const releaseOf = kind => RELEASE[kind] || 'rest';

const AIRBORNE = new Set(['jump', 'fall', 'climb', 'held']);
const away = c => !!(c.gone || c.exit || c.enter);

// Can this cat be given an engagement at all right now?
export function eligible(c, ctx) {
  if (!c || c.hidden || ctx.isShown?.(c) === false) return false;
  if (away(c)) return false;
  if (ctx.awayWanted || ctx.paused) return false;
  if (c.id === ctx.steered) return false;
  if (c.id === ctx.held || c.state === 'held') return false;
  if (c.surface?.type === 'air' || AIRBORNE.has(c.state)) return false;
  const d = ctx.displayOf ? ctx.displayOf(c) : null;
  if (d != null && ctx.blocked?.(d)) return false;
  return true;
}

const fits = (c, kind, ctx) => eligible(c, ctx) && (!c.eng || (PRIORITY[kind] > PRIORITY[c.eng.kind] && INTERRUPTIBLE[c.eng.kind] !== false));
const sameSurfaceOf = (ctx, a, b) => ctx.sameSurface ? ctx.sameSurface(a, b)
  : a.surface?.type !== 'air' && a.surface?.type === b.surface?.type && a.surface?.id === b.surface?.id;

// May `kind` start on `c` now? Two-cat kinds also need `partner` (the other cat).
export function canStart(c, kind, ctx, partner = null) {
  if (!Object.hasOwn(PRIORITY, kind)) return false;
  if (ctx.calm) return false;
  if (ctx.reduced && REDUCED_BLOCKED.has(kind)) return false;
  if (ctx.cursorPlay === false && CURSOR_KINDS.has(kind)) return false;
  if (!fits(c, kind, ctx)) return false;
  if (TWO_CAT.has(kind)) {
    if (!partner || partner === c || partner.id === c.id || !fits(partner, kind, ctx) || !sameSurfaceOf(ctx, c, partner)) return false;
    if (ctx.displayOf && ctx.displayOf(c) !== ctx.displayOf(partner)) return false;
  }
  return true;
}

// Give `c` the engagement. The caller has interrupted whatever she had (one engagement per cat), and starts
// the partner's side too for two-cat kinds (`partner` is the other cat's id or the cat). `max` (seconds, finite and above 0)
// overrides the kind's own MAX. It refuses (returns null, leaves `c.eng` alone) to LOWER her level: equal and higher replace.
export function start(c, kind, { partner = null, now = 0, max } = {}) {
  if (c.eng && PRIORITY[c.eng.kind] > PRIORITY[kind]) return null;
  c.eng = { kind, t0: now, partner: partner == null ? null : (partner.id ?? partner), max: Number.isFinite(max) && max > 0 ? max : (MAX[kind] ?? Infinity) };
  return c.eng;
}

const lookup = (ctx, id) => (ctx.cat ? ctx.cat(id) : ctx.cats?.get?.(id));

// Called bare (no ctx) it only clears: every caller in the app goes through `api.engage.finish`, which always passes the settle-capable ctx.
// Clear the engagement and let her go with a finite state (unless she is airborne, held or away: she lands and decides as usual).
export function finish(c, ctx) {
  const e = c.eng;
  c.eng = null;
  if (!e || !ctx?.settle) return e;
  if (ctx.noSettle || AIRBORNE.has(c.state) || c.surface?.type === 'air' || c.exit || c.enter || c.id === ctx.steered || c.id === ctx.held) return e;   // noSettle: the caller sets every state itself, at once; the user's hand decides her state
  // A cat who is out of sight (gone: behind a covered screen, or away) is only made finite: she stands, unseen, until she comes back (she may still be in the sleep an idle curl-up gave her).
  const mode = c.gone ? 'stand' : releaseOf(e.kind);
  if (mode !== 'none') ctx.settle(c, mode, e.kind);
  return e;
}

// End `c`'s engagement for `reason`; her partner (if the pair is intact) is released finite too.
// Returns { id, kind, reason } or null when she had none.
export function interrupt(c, reason, ctx) {
  const e = c.eng;
  if (!e) return null;
  ctx.onBreak?.(c, e.kind, reason);
  if (c.eng === e) {   // the part's onBreak may have finished her already
    if (SELF_HANDLED.has(reason)) c.eng = null; else finish(c, ctx);
  }
  const p = e.partner != null ? lookup(ctx, e.partner) : null;
  if (p && p.eng && p.eng.partner === c.id) {
    const pe = p.eng;
    ctx.onBreak?.(p, pe.kind, 'partner');
    if (p.eng === pe) finish(p, ctx);
  }
  return { id: c.id, kind: e.kind, reason };
}

// Why this engagement must end now (null: it stands). 'done' means it ended by itself (the state ran out): just forget it.
function why(c, ctx) {
  const e = c.eng;
  const v = ctx.valid ? ctx.valid(c, ctx) : true;
  if (v === 'done') return 'done';
  const durable = CLASS[e.kind] === 'durable';
  const gone = away(c);
  // Durable engagements (bed, idlesleep) suspend while the cats are away, paused or behind a blocked display, and resume untouched.
  if (durable && (gone || ctx.awayWanted || ctx.paused)) return null;
  if (gone) return ctx.awayWanted ? 'away' : 'gone';
  if (ctx.paused) return 'paused';
  if (ctx.awayWanted) return 'away';
  if (ctx.calm && !CALM_KEEPS.has(e.kind)) return 'calm';
  if (c.id === ctx.steered) return 'steer';
  if (c.id === ctx.held || c.state === 'held') return 'held';
  const d = ctx.displayOf ? ctx.displayOf(c) : null;
  if (d != null && ctx.blocked?.(d)) return durable ? null : 'blocked';
  if (v === false) return 'world';
  if (AIRBORNE.has(c.state) || c.surface?.type === 'air') return 'world';   // a window dragged from under her: she falls like anyone
  if (ctx.now - e.t0 > e.max) return 'timeout';
  if (e.partner != null) {
    const p = lookup(ctx, e.partner);
    const pe = p?.eng;
    if (!p || away(p) || !pe || pe.partner !== c.id || pe.kind !== e.kind || p.id === ctx.steered || p.id === ctx.held || p.state === 'held'
      || p.surface?.type === 'air' || AIRBORNE.has(p.state)) return 'partner';
    const pd = ctx.displayOf ? ctx.displayOf(p) : null;
    if (pd != null && ctx.blocked?.(pd)) return 'partner';
  }
  return null;
}

const NONE = Object.freeze([]);

// Once per brain tick, before the cats move: end every engagement that no longer holds. Returns the list of
// { id, kind, reason } it ended (a shared empty array when none).
export function sweep(cats, ctx) {
  let out = NONE;
  for (const c of (cats.values ? cats.values() : cats)) {
    if (!c.eng) continue;
    const reason = why(c, ctx);
    if (!reason) continue;
    if (reason === 'done') {   // it ended by itself (her state moved on): forget it, but her partner (if the pair is intact) is released finite too, not left pointing at her until the next sweep
      const e = c.eng, p = e.partner != null ? lookup(ctx, e.partner) : null;
      c.eng = null;
      if (p?.eng && p.eng.partner === c.id && (ctx.valid ? ctx.valid(p, ctx) : true) !== 'done') {   // (a partner whose own engagement ended too, as a cuddle's two halves do together, is just forgotten on her turn)
        const pe = p.eng; ctx.onBreak?.(p, pe.kind, 'partner'); if (p.eng === pe) finish(p, ctx); }
      continue;
    }
    const r = interrupt(c, reason, ctx);
    if (r) { if (out === NONE) out = []; out.push(r); }
  }
  return out;
}

// End every transient engagement now (away, pause, calm starting): durable ones suspend and stay.
export function breakAll(cats, reason, ctx) {
  let out = NONE;
  for (const c of (cats.values ? cats.values() : cats)) {
    if (!c.eng || CLASS[c.eng.kind] === 'durable') continue;
    const r = interrupt(c, reason, ctx);
    if (r) { if (out === NONE) out = []; out.push(r); }
  }
  return out;
}

// The invariants every tick must leave (asserted by the interplay fuzz test). Returns the violations, [] when fine.
export function invariants(cats, ctx = {}) {
  const bad = [];
  const list = [...(cats.values ? cats.values() : cats)];
  for (const c of list) {
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) bad.push(`${c.id}: x/y not finite`);
    const e = c.eng;
    if (e && !Object.hasOwn(PRIORITY, e.kind)) bad.push(`${c.id}: unknown kind ${e.kind}`);
    const free = !ctx.calm && c.state !== 'held' && c.id !== ctx.steered;
    if (free && c.dur === Infinity && !(e && CALM_KEEPS.has(e.kind))) bad.push(`${c.id}: Infinity state without bed/idlesleep`);
    if (e?.partner != null) {
      const p = list.find(o => o.id === e.partner);
      if (!p || !p.eng || p.eng.partner !== c.id) bad.push(`${c.id}: partner ${e.partner} not symmetric`);
    }
  }
  return bad;
}
