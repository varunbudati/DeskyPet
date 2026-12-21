// Cat facts, as a part. About once every 1-2 hours of allowed time one free, awake cat gets a small speech bubble above her head with one
// fun cat fact for 8 s (drawn by extras/catfact.mjs from `frame.fact`). It owns no engagement: the bubble decorates a free cat and ends on
// its own the moment she stops being a valid speaker. It never starts or stays while the Surprises switch is off, with Reduce motion, in
// quiet time or a focus session, paused or away (the shared gate, api.offer('surprise'), plus its own reads of reduced and calm), and it
// holds the shared one-at-a-time slot while it shows. It has no `moving` hook, so it never raises the brain's rate; no timer is created.
// The wait counts only allowed brain time (like the bird's). The facts are the bundled list (logic/catfacts.mjs); nothing is fetched.
// Frame key (absent unless a fact shows): `fact = { text, left, bottom, tailX, x, display, owner, leaving }`, global coordinates; `owner`
// is the origin of the display whose overlay draws it. It also registers in the tray's "Surprise me" (Play menu) through the slot's `register`.
import { metrics } from '../metrics.mjs';
import { FACTS, FACT_SHOW, FACT_FADE, FACT_RETRY, MAX_GAP, factDelay, createFactBag, bubbleMetrics, bubbleHeight, placeBubble } from '../catfacts.mjs';

const SPEAKS = new Set(['stand', 'sit', 'loaf', 'walk']);

export function create(api) {
  // Its own small stream, seeded from the brain clock at first use. It deliberately does not draw from the brain's part-stream factory
  // (api.random): that factory hands each part a seed in order of first use, so a part that asks on the very first tick would shift every
  // other part's stream (and the seeds the other tests were tuned on).
  let a = null;
  const rng = () => {
    a ??= (Math.floor(api.now() * 1000) ^ 0x9e3779b9) >>> 0;
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let bag = null;
  let wait = null, lastT = null, show = null, displays = [], registered = false;

  const gate = {   // the whole of the seam to the Surprises framework, in one place
    allowed: () => !!api.offer('surprise')?.allowed() && !api.reduced() && !api.calm(),
    claim: t => !!api.offer('surprise')?.claim('catfact', t),
    release: t => { api.offer('surprise')?.release('catfact', t); },
  };

  const speaker = c => {
    if (!c || c.gone || c.exit || c.enter || c.eng || !SPEAKS.has(c.state) || !api.engage.eligible(c)) return false;
    const d = api.displayOf(c), w = api.world();
    return d != null && !!w && !w.blocked.has(d);
  };
  // `text` is the fact to be shown; without one the check uses the shortest bubble (one line), for picking who could speak at all.
  function place(c, text) {
    const d = api.displayOf(c), disp = displays.find(k => k.id === d);
    if (!disp) return null;
    const s = api.settings(), m = bubbleMetrics(s.size);
    const headTop = c.y - metrics(s.look, c.def, c.state, s.size, c.pick, api.sizeOf(c)).anchorY;   // the top of her sprite frame (ears, Santa hat inside it), not the shorter body height
    const p = placeBubble({ x: c.x, headTop, width: m.width, height: bubbleHeight(s.size, text, true), area: disp.work, gap: m.gap });
    return p && { ...p, display: d, owner: { x: disp.bounds.x, y: disp.bounds.y } };
  }
  const candidates = () => [...api.cats.values()].filter(c => speaker(c) && place(c));

  function end() {
    if (!show) return;
    show = null;
    gate.release(api.now());
  }

  function start(opts = {}) {
    if (show || !api.world() || !gate.allowed()) return false;
    let c;
    if (opts.id) { c = api.cats.get(opts.id); if (!c || !speaker(c) || !place(c)) return false; }
    else {
      const list = candidates();
      if (!list.length) return false;
      c = list[Math.floor(rng() * list.length) % list.length];
    }
    bag ??= createFactBag(rng, FACTS.length);
    const index = opts.index ?? bag.next();
    if (!place(c, FACTS[index])) return false;   // the room above her must hold this fact's real height, not the 4-line maximum
    const t = api.now();
    if (!gate.claim(t)) return false;
    show = { id: c.id, index, text: FACTS[index], until: t + FACT_SHOW, leaving: false };
    return true;
  }

  // Joins the tray's Play > Surprise me (once). `can` is this part's own condition; the common gate and the free slot are the framework's.
  function register() {
    const slot = api.offer('surprise');
    if (registered || !slot?.register) return;
    registered = true;
    slot.register('catfact', { can: () => !show && !!api.world() && !api.reduced() && !api.calm() && candidates().length > 0, start: () => start() });
  }

  return {
    kind: 'catfact',

    tick(t) {
      register();
      const gap = lastT == null ? 0 : Math.min(MAX_GAP, Math.max(0, t - lastT));
      lastT = t;
      if (show) {
        const c = api.cats.get(show.id);
        if (!gate.allowed() || !speaker(c) || !place(c, show.text)) { end(); return; }
        show.leaving = t >= show.until;
        if (t >= show.until + FACT_FADE) end();
        return;
      }
      if (!api.world() || !gate.allowed()) return;   // the wait stands still while a gate is closed
      wait ??= factDelay(rng);
      wait -= gap;
      if (wait <= 0) { wait = null; if (!start()) wait = FACT_RETRY; }
    },

    breakAll() { end(); },
    settings(s) { if (s.surprises === false) end(); },
    world(input) { displays = input?.displays || []; },

    frame() {
      if (!show) return null;
      const c = api.cats.get(show.id), p = c && place(c, show.text);
      if (!p) return null;
      return { fact: { text: show.text, left: p.left, bottom: p.bottom, tailX: p.tailX, x: c.x, display: p.display, owner: p.owner, leaving: show.leaving } };
    },

    /* ---------- for the simulator, the tray and the tests ---------- */
    call(opts) { return start(opts || {}); },
    get fact() { return show && { text: show.text, index: show.index, id: show.id, until: show.until, leaving: show.leaving }; },
    get nextIn() { return wait; },
  };
}
