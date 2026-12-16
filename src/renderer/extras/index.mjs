// Overlay extras: things a behaviour draws that are not a cat (the bed, the bird, the laser dot, the focus ring).
// Each lives in extras/<name>.mjs and exports { create(ctx) -> { draw(frame, view), dispose() } }; list its name in
// EXTRA_NAMES. They draw after the cats, from the brain's frame keys (frame.bird, frame.laser, frame.bed, frame.focus).
// There is NO hit hook: an extra never takes a click. Nothing but a cat sprite (and the toy) is ever hit-tested, which is
// the structural guarantee that the bed, bird and laser dot cannot catch clicks.
export const EXTRA_NAMES = Object.freeze(['bird', 'bed', 'ring', 'laser', 'treat']);   // each feature task appends its own (T9: bird, T5: bed, T8: the focus ring, T7: laser)

// Loads every listed extra once and returns { draw(frame, view), dispose() }. `load(name)` is injectable for tests.
// A module that fails to load or throws while drawing is dropped (the cats keep working).
export function createExtras(ctx, names = EXTRA_NAMES, load = name => import(`./${name}.mjs`)) {
  const live = [];
  let disposed = false;
  for (const name of names) {
    Promise.resolve().then(() => load(name)).then(m => {
      if (disposed || typeof m?.create !== 'function') return;
      const x = m.create(ctx);
      if (x) live.push({ name, x });
    }).catch(() => { /* a missing extra is not an error */ });
  }
  return {
    get count() { return live.length; },
    draw(frame, view) {
      for (let i = 0; i < live.length; i++) {   // in load order
        try { live[i].x.draw?.(frame, view); } catch { try { live[i].x.dispose?.(); } catch { /* gone */ } live.splice(i--, 1); }
      }
    },
    dispose() {
      disposed = true;
      for (const e of live.splice(0)) { try { e.x.dispose?.(); } catch { /* gone */ } }
    },
  };
}
