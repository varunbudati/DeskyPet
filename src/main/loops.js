// Every timer that polls or redraws, in one registry, so they can all be stopped while the screen is locked
// or the PC sleeps and started again afterwards. Pure: the timer functions are injected.
//   add(name, fn, ms)        an interval loop (pump, cursor, compositing, always-on-top, DND poll, status, debug dump)
//   addCustom(name, {start, stop})   a loop that re-arms itself (the brain's setTimeout chain)
// A loop added while the loops are stopped waits for startAll(); one added while running starts at once.
'use strict';

function createLoops({ setInterval: setI = setInterval, clearInterval: clearI = clearInterval, onError = e => console.error('[DesktopPet]', e) } = {}) {
  const items = new Map();   // name -> { kind, fn, ms, start, stop, handle, on }
  let running = false;

  const guard = fn => () => { try { return fn(); } catch (e) { try { onError(e); } catch { /* ignore */ } } };

  function begin(it) {
    if (it.on) return;
    it.on = true;
    if (it.kind === 'interval') it.handle = setI(guard(it.fn), it.ms);
    else guard(it.start)();
  }
  function end(it) {
    if (!it.on) return;
    it.on = false;
    if (it.kind === 'interval') { clearI(it.handle); it.handle = null; }
    else guard(it.stop)();
  }
  function put(name, it) {
    const old = items.get(name);
    if (old) end(old);
    items.set(name, it);
    if (running) begin(it);
  }

  return {
    add: (name, fn, ms) => put(name, { kind: 'interval', fn, ms, handle: null, on: false }),
    addCustom: (name, { start, stop }) => put(name, { kind: 'custom', start, stop, on: false }),
    remove(name) { const it = items.get(name); if (it) { end(it); items.delete(name); } },
    has: name => items.has(name),
    startAll() { running = true; for (const it of items.values()) begin(it); },
    stopAll() { running = false; for (const it of items.values()) end(it); },
    get running() { return running; },
  };
}

module.exports = { createLoops };
