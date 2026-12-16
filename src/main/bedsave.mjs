// Saving the cat bed's place. The brain's bed part knows where the bed is (a drop, or the window it sits on being dragged); the main
// process saves `settings.bed = { on, x }` through its usual `change(patch)`. Pure apart from the injected `change`, so it is tested without
// Electron. The wiring runs `poll()` on a 500 ms loop in the loops registry and `poll({ force: true })` before quitting.
//
//   const { createBedSaver } = await import('./bedsave.mjs');          // main.js is CommonJS
//   const bedSaver = createBedSaver({ brain, settings: () => settings, change });
//   loops.add('bedsave', () => bedSaver.poll(), 500);
//   app.on('will-quit', () => bedSaver.poll({ force: true }));

// The patch to save now, or null: the part's pending { on, x } (it offers one once the bed has stayed put for a moment, or at once
// with `force`) unless the saved settings already say the same.
export function takeBedSave(brain, settings, { force = false } = {}) {
  const part = brain?.part?.('bed');
  const s = part?.takeSave?.(force);
  if (!s) return null;
  const cur = settings?.bed || {};
  if (cur.on === s.on && cur.x === s.x) return null;
  return { bed: { on: s.on, x: s.x } };
}

// `change(patch)` may be async and may throw: one poll never overlaps another, and a failed save is offered again (the part's x is kept).
export function createBedSaver({ brain, settings, change, warn = () => {} }) {
  let busy = false, retry = null;
  return {
    async poll(opts) {
      if (busy) return false;
      busy = true;
      try {
        const patch = takeBedSave(brain, settings(), opts) || retry;   // the part's newest x wins over a failed older one
        retry = null;
        if (!patch) return false;
        try { await change(patch); } catch (e) { retry = patch; warn(`bed save failed: ${e?.message || e}`); return false; }
        return true;
      } finally { busy = false; }
    },
  };
}
