// What main says about why the cats are off the desktop (the "away" snapshot:
// { reasons: { pause, hide, presenting, locked, suspended }, paused, hideUntil,
// backLabel, presenting, override, frozen, presentingSupported }). One shared
// copy for every page: main sends it on every change and every status tick,
// so a countdown stays live. Pure apart from the api it is given.

export const isOut = a => !!a && !a.paused && !!a.reasons?.hide;
// Presenting and not yet overridden with SHOW THEM ANYWAY (and not already hidden or paused).
export const isStepped = a => !!a && !a.paused && !a.reasons?.hide && !!a.reasons?.presenting && !a.override;

export function createAwayStore(api) {
  let snap = null, heard = false, started = false;
  const subs = new Set();
  const take = s => { snap = s && typeof s === 'object' ? s : null; for (const f of [...subs]) f(snap); };
  function start() {
    if (started) return;
    started = true;
    // An event that arrives first is newer than the answer to the first question.
    api.getAway?.().then(s => { if (!heard) take(s); }, err => console.error(err));
    api.onAway?.(s => { heard = true; take(s); });
  }
  return {
    get now() { return snap; },
    // cb(snapshot) now (when there is one) and on every change; returns the way to stop listening.
    subscribe(cb) { start(); subs.add(cb); if (snap) cb(snap); return () => subs.delete(cb); },
  };
}

// One store for the whole window: preload has no way to remove an onAway listener, so pages share this
// one (per api object) instead of each page adding its own.
const shared = new WeakMap();
export function sharedAwayStore(api) {
  if (!shared.has(api)) shared.set(api, createAwayStore(api));
  return shared.get(api);
}
