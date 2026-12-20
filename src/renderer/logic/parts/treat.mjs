// The treat (1.10.0), as a part. "Give them a treat" (tray, or the welcome's button through IPC) drops a biscuit on the floor of the screen
// with the most cats out; the cats on that screen come, sniff it, and once one has sniffed for a moment and the others have got there it is
// eaten (it shrinks away in 1.4 s), the cats that reached it are happy with hearts, and everybody decides again. It is eaten once.
//
// Each cat that comes holds the engagement `treat` (level 3 with greet and laser, transient, 40 s, interruptible). Like the laser it invites
// the cats that are awake and free: cats curled in the bed, curled up while you were away (idlesleep), cuddling or asleep stay asleep; a
// steered or held cat is neither invited nor waited for; a cat on a window hops down to the floor first (a hop is airborne, so that is not
// an engagement: she is invited again once she has landed), but not under reduced motion. Only the screen the treat is on is invited.
//
// It ends (a 'gone' event, the cats released finite) on anything the core's breakAll ends (pause, hide, presentation, calm, no screen), on
// a blocked or unplugged display, on a laser session (defensive: a laser start is refused while it is out), with nobody left on screen, or 45 s after it landed if nobody ate it. Its y follows
// the floor every tick (the taskbar can move). It is not counted in the diary and never runs with the laser (the tray disables each while the
// other is on). `listen(fn)` callbacks get { type: 'eaten' } or { type: 'gone' }.
import { floorById, clampToFloor } from '../surfaces.mjs';

const DROP = 0.35;          // s it takes to fall onto the floor
const DROP_FROM = 150;      // px above the floor it starts
const EAT = 1.4;            // s it takes to shrink away once a cat has started on it
const LIFE = 45;            // s after landing: nobody ate it, it goes
const SNIFF_MIN = 1.0;      // s the first cat sniffs before it is eaten
const WAIT_MAX = 6;         // s the others are waited for after that (a cat that is stuck must not keep it from being eaten)
const SNIFF_FOR = 3;        // s per sniff (finite; she sniffs again while it is there)
const MAX_RETRIES = 3;      // walks to her place that can be cut short before she just sniffs where she is
const NOTICES = new Set(['stand', 'sit', 'loaf', 'stretch']);   // a cat in one of these (or a plain walk) is invited; a petted cat finishes her pet first
const IGNORES = new Set(['bed', 'idlesleep', 'cuddle', 'nap-beside']);                     // asleep or cuddling: not interrupted by it

export const create = api => {
  let r = null;
  const rng = () => (r ??= api.random('treat'))();
  let tr = null;                 // { fl, x, born, landT, eatenAt, side } while a biscuit is out
  const listeners = new Set();
  const recs = new Map();        // cat id -> { slot, k, sniffSince, tries }
  const hopping = new Map();     // cat id -> time she was sent down from a window
  let busy = false;              // inside decide(): a walk that ends at once must not decide into itself

  const present = c => !c.gone && !c.exit && !c.enter;
  const emit = type => { for (const fn of [...listeners]) { try { fn({ type }); } catch { /* a listener must not break the brain */ } } };
  const floor = () => { const w = api.world(); return tr && w ? floorById(w, tr.fl) : null; };

  /* ---------- giving ---------- */

  // Why a treat cannot be put out now (null: it can).
  function unavailable() {
    if (tr) return 'out';
    if (api.settings().paused) return 'paused';
    const w = api.world();
    if (!w || !api.engage.eligible({ id: ':probe', state: 'stand', surface: { type: 'floor', id: -1 } })) return 'away';   // hidden or presenting
    if (api.calm()) return 'calm';
    if (api.part('laser')?.on) return 'laser';
    let any = false, out = false;
    for (const c of api.cats.values()) {
      if (c.state === 'held') return 'held';
      if (present(c)) { out = true; if (api.displayOf(c) != null && !w.blocked.has(api.displayOf(c))) any = true; }
    }
    if (!out) return 'nocats';
    return any ? null : 'away';
  }

  // The display with the most cats out (the first one on a tie), among those no fullscreen app covers.
  function busiestFloor(w) {
    const count = new Map();
    for (const c of api.cats.values()) {
      if (!present(c)) continue;
      const d = api.displayOf(c);
      if (d != null && !w.blocked.has(d)) count.set(d, (count.get(d) || 0) + 1);
    }
    let best = null, n = 0;
    for (const f of w.floors) if ((count.get(f.id) || 0) > n) { best = f; n = count.get(f.id); }
    return best;
  }

  function give() {
    const why = unavailable();
    if (why) return { ok: false, why };
    const w = api.world(), f = busiestFloor(w);
    if (!f) return { ok: false, why: 'away' };
    const t = api.now(), mid = (f.x0 + f.x1) / 2, span = (f.x1 - f.x0) * 0.18;   // inside the middle 20 %
    tr = { fl: f.id, x: mid + (rng() - 0.5) * span, born: t, landT: t + DROP, eatenAt: null, side: 0 };
    recs.clear(); hopping.clear();
    return { ok: true };
  }

  /* ---------- the ending ---------- */

  function releaseAll(reason) {
    for (const c of api.cats.values()) if (c.eng?.kind === 'treat') api.engage.interrupt(c, reason);
    recs.clear(); hopping.clear();
  }

  function end() {   // not eaten: the cats carry on with their day
    if (!tr) return;
    releaseAll('gone');
    tr = null;
    emit('gone');
  }

  function eaten() {
    const reached = [];
    for (const c of api.cats.values()) if (c.eng?.kind === 'treat' && present(c) && c.state === 'sniff') reached.push(c);
    releaseAll('eaten');   // everybody is released finite first; the ones who got there are then made happy
    for (const c of reached) {
      if (!present(c) || c.state === 'held') continue;
      api.set(c, 'pet', 2.4, { treat: true });   // the happy face (tagged: the diary does not count a treat as a pet); she sits a moment after it and decides again
      for (let i = 0; i < 3; i++) api.floaty(c, '❤', '#ff5c8a', i * 0.26);
    }
    tr = null;
    emit('eaten');
  }

  /* ---------- the cats ---------- */

  // A place beside it: either side in turn, each pair a body-width further out.
  function slotFor(c, f) {
    const hw = api.halfWidth(c);
    if (tr.side === 0) tr.side = c.x < tr.x ? -1 : 1;
    const taken = new Set();   // the places the OTHER cats holding it now stand on (a released cat's old record does not count)
    for (const [id, q] of recs) if (id !== c.id && api.cats.get(id)?.eng?.kind === 'treat') taken.add(q.k);
    let k = 0;
    while (taken.has(k)) k++;
    const out = hw * (1.5 + 1.4 * Math.floor(k / 2));
    const side = k % 2 === 0 ? tr.side : -tr.side;
    return { k, x: clampToFloor(f, tr.x + side * out, hw) };
  }

  function invite(c, f, t) {
    if (c.eng?.kind === 'treat' || !present(c) || api.displayOf(c) !== tr.fl) return;
    if (c.id === api.steeredId() || c.state === 'held') return;
    if (c.eng && IGNORES.has(c.eng.kind)) return;
    if (c.state === 'sleep' || c.state === 'cuddle') return;
    if (!(NOTICES.has(c.state) || (c.state === 'walk' && !c.data?.next))) return;
    if (!api.engage.canStart(c, 'treat')) return;
    if (c.surface.type === 'ledge') {   // down to the floor first; she is invited once she has landed
      if (api.reduced() || hopping.has(c.id)) return;
      if (c.eng) api.engage.interrupt(c, 'treat');
      hopping.set(c.id, t);
      api.jumpTo(c, clampToFloor(f, c.x, api.halfWidth(c)), f.y, { type: 'floor', id: f.id }, 'hop');
      return;
    }
    if (c.surface.type !== 'floor' || c.surface.id !== f.id) return;
    if (c.eng) api.engage.interrupt(c, 'treat');   // a play fight or an ambush gives way; her partner is released finite
    api.engage.start(c, 'treat');
    hopping.delete(c.id);
    const { k, x: slot } = slotFor(c, f);
    recs.set(c.id, { slot, k, sniffSince: null, tries: 0 });
    api.walkTo(c, slot, { then: 'treat' });
  }

  /* ---------- the hooks ---------- */

  return {
    kind: 'treat',

    // She has arrived (or her sniff has run out): sniff again while the biscuit is there.
    decide(c) {
      if (c.eng?.kind !== 'treat') return false;
      const q = recs.get(c.id);
      if (!tr || !q || busy) return false;
      busy = true;
      try {
        if (Math.abs(c.x - q.slot) > 8 && q.tries < MAX_RETRIES && c.surface.type === 'floor') {   // a walk that was cut short: on her way again
          q.tries++;
          api.walkTo(c, q.slot, { then: 'treat' });
          return true;
        }
        c.facing = tr.x >= c.x ? 1 : -1;
        if (q.sniffSince == null) q.sniffSince = api.now();
        api.set(c, 'sniff', SNIFF_FOR, { treat: true });
        return true;
      } finally { busy = false; }
    },

    tick(t) {
      if (!tr) { if (recs.size || hopping.size) { recs.clear(); hopping.clear(); } return; }
      const w = api.world(), f = floor();
      let someone = false;
      for (const c of api.cats.values()) if (present(c)) { someone = true; break; }
      if (!w || !f || w.blocked.has(f.id) || !someone || api.calm() || api.settings().paused || api.part('laser')?.on) return end();
      if (tr.eatenAt == null && t - tr.landT >= LIFE) return end();
      if (t < tr.landT) return;   // still falling
      if (tr.eatenAt != null) { if (t - tr.eatenAt >= EAT) eaten(); return; }
      for (const c of api.cats.values()) invite(c, f, t);
      // The first cat to have sniffed for a moment starts eating it, once every cat that can come has got there (or after WAIT_MAX).
      let waited = -1, coming = false;
      for (const c of api.cats.values()) {
        if (c.eng?.kind !== 'treat' || !present(c)) continue;
        const q = recs.get(c.id);
        if (c.state === 'sniff' && q?.sniffSince != null) waited = Math.max(waited, t - q.sniffSince);
        else coming = true;
      }
      for (const [id, since] of hopping) {
        const c = api.cats.get(id);
        if (!c || !present(c) || c.state === 'held' || id === api.steeredId() || c.eng?.kind === 'treat' || t - since > WAIT_MAX) hopping.delete(id);
        else coming = true;
      }
      if (waited >= SNIFF_MIN && (!coming || waited >= WAIT_MAX)) tr.eatenAt = t;
    },

    // A cat engaged with the biscuit stays only while she is on its screen.
    valid(c) { return !!tr && api.displayOf(c) === tr.fl; },

    // Away, pause, calm, no screen: the core has already ended every engagement; the biscuit goes with them.
    breakAll() { end(); },

    finish() { if (tr) end(); },

    // { treat: { x, y, display, bite } } while it is out, else { treat: null }. y is the floor's, now.
    frame(t = api.now()) {
      if (!tr) return { treat: null };
      const f = floor();
      if (!f) return { treat: null };
      const u = Math.min(1, Math.max(0, (t - tr.born) / DROP));
      const y = f.y - DROP_FROM * (1 - u * u);
      const x = Math.min(Math.max(tr.x, f.x0 + 20), f.x1 - 20);
      return { treat: { x, y, display: tr.fl, bite: tr.eatenAt == null ? 0 : Math.min(1, (t - tr.eatenAt) / EAT) } };
    },

    // The brain keeps its fast rate while it falls and while it is eaten (it rests the rest of the time: the cats' own states say the rest).
    moving(t) { return !!tr && (t < tr.landT + 0.05 || tr.eatenAt != null); },

    activities() { return { treat: !!tr }; },

    /* ---------- for the tray, the simulator and the tests ---------- */
    give,
    unavailable,
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get out() { return !!tr; },
  };
};
