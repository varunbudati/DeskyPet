// Saving friendships without churn: the friends part reports a bond change now and then (a cuddle, a play-fight); a write to
// settings.json is a heavy thing (it broadcasts to every window), so the saver waits until things are quiet and writes once.
// `save(bonds)` is the app's own change({ bonds }); `read()` returns the latest settings' bonds AT WRITE TIME (never a copy taken
// earlier), so a save never undoes a change someone else made in between: the pending pairs are merged over what is there now.
export function createBondSaver({ save, read = null, delayMs = 20000, maxWaitMs = delayMs * 3, setTimer = setTimeout, clearTimer = clearTimeout, clock = Date.now, onError = null } = {}) {
  let pending = null;      // the newest bonds the part reported, not written yet
  let timer = null, firstAt = 0;
  let chain = Promise.resolve();

  const fail = err => { try { onError ? onError(err) : console.warn('[DesktopPet] could not save friendships', err); } catch { /* the logger failed too */ } };
  function write() {
    if (timer != null) { clearTimer(timer); timer = null; }
    if (!pending) return chain;
    const mine = pending;
    pending = null;
    chain = chain.then(async () => {
      let latest = null;
      try { latest = read ? read() : null; } catch { latest = null; }
      const merged = latest && typeof latest === 'object' && !Array.isArray(latest) ? { ...latest, ...mine } : { ...mine };
      await save(merged);
    }).catch(fail);
    return chain;
  }
  return {
    // A bond changed: (re)start the quiet period. A steady trickle cannot postpone the write for ever (maxWaitMs from the first change).
    set(bonds) {
      if (!bonds || typeof bonds !== 'object') return;
      const t = clock();
      if (!pending) firstAt = t;
      pending = bonds;
      if (timer != null) clearTimer(timer);
      const wait = Math.max(0, Math.min(delayMs, firstAt + maxWaitMs - t));
      timer = setTimer(write, wait);
      timer?.unref?.();
    },
    // Quit (or anything that must not lose it): write what is pending now. Resolves when every write so far is done.
    flush: write,
    get pending() { return pending !== null; },
    dispose() { if (timer != null) clearTimer(timer); timer = null; pending = null; },
  };
}
