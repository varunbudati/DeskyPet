// Overlay extras: things a behaviour draws that are not a cat (the bed, the bird, the laser dot, the focus ring).
// Each lives in extras/<name>.mjs and exports { create(ctx) -> { draw(frame, view), dispose() } }; list its name in
// EXTRA_NAMES. They draw after the cats, from the brain's frame keys (frame.bird, frame.laser, frame.bed, frame.focus).
// There is NO hit hook: an extra never takes a click. Nothing but a cat sprite (and the toy) is ever hit-tested, which is
// the structural guarantee that the bed, bird and laser dot cannot catch clicks.
export const EXTRA_NAMES = Object.freeze(['bird', 'bed', 'ring', 'laser', 'treat', 'plough', 'star', 'santa', 'catfact']);   // each feature task appends its own (T9: bird, T5: bed, T8: the focus ring, T7: laser, 2.0.0 surprises: plough, star, santa, catfact)

// Loads every listed extra and returns { draw(frame, view), drawIn(frame, origin, settings, dpr), dispose() }. `load(name, n)` is injectable
// for tests (n is 0 on the first try, 1 on the retry). A module that fails to load (or whose create() throws) is tried once more after `retryMs`; a second failure is
// reported once through `onFail(name)`. The retry asks for a different URL (?retry=1): Chromium's module map keeps a failed fetch, parse or
// evaluation error for the life of the document, so importing the same URL again would fail at once without fetching. (The app:// handler
// and the check servers ignore the query.) A module that throws while drawing is dropped (the cats keep working).
export function createExtras(ctx, names = EXTRA_NAMES, load = (name, n) => (n ? import(`./${name}.mjs?retry=${n}`) : import(`./${name}.mjs`)), opts = {}) {
  const { retryMs = 2000, setTimer = setTimeout, clearTimer = clearTimeout, onFail = () => {} } = opts;
  const live = [];
  const pending = new Set();   // retry timers
  const view = { origin: null, settings: null, dpr: 1 };   // one object for drawIn, never reallocated
  let disposed = false;
  function attempt(name, again) {
    Promise.resolve().then(() => load(name, again ? 0 : 1)).then(m => {
      if (disposed || typeof m?.create !== 'function') return;
      const x = m.create(ctx);
      if (x) live.push({ name, x });
    }).catch(() => {
      if (disposed) return;
      if (again) {
        const h = setTimer(() => { pending.delete(h); if (!disposed) attempt(name, false); }, retryMs);
        pending.add(h);
      } else { try { onFail(name); } catch { /* reporting must not throw */ } }
    });
  }
  for (const name of names) attempt(name, true);
  return {
    get count() { return live.length; },
    draw(frame, view) {
      for (let i = 0; i < live.length; i++) {   // in load order
        try { live[i].x.draw?.(frame, view); } catch { try { live[i].x.dispose?.(); } catch { /* gone */ } live.splice(i--, 1); }
      }
    },
    // The overlay's per-frame call: nothing is touched while no extra is loaded, and one view object serves every extra.
    drawIn(frame, origin, settings, dpr) {
      if (live.length === 0) return;
      view.origin = origin; view.settings = settings; view.dpr = dpr;
      this.draw(frame, view);
    },
    dispose() {
      disposed = true;
      for (const h of pending) { try { clearTimer(h); } catch { /* gone */ } }
      pending.clear();
      for (const e of live.splice(0)) { try { e.x.dispose?.(); } catch { /* gone */ } }
    },
  };
}
