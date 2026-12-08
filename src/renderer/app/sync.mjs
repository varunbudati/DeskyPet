// Keeping the window's copy of the settings in step with main's. Pure (no
// DOM, no IPC of its own), so node tests load it too.
//
// A change made here shows at once (so a quick second click sees the first)
// and goes to main, which answers with every setting as it saved them. Each
// change is numbered: an answer is taken only if no newer change has been sent
// since, because that one's answer is newer still. Settings main sends on its
// own (the tray, or main echoing our change) wait while a change of ours is
// out, for the same reason. When main refuses a change, the window asks main
// for its settings again rather than put back the copy it had before, which a
// change from the tray may have made stale.

// The settings with a patch applied the way main applies one (a patch's
// cats replace whole entries).
export const applyPatch = (settings, patch) =>
  ({ ...settings, ...patch, cats: { ...settings?.cats, ...(patch.cats || {}) } });

// get(): the settings shown now. show(s): show these settings. save(patch)
// and load(): main's settings:set and settings:get. failed(err, what): what
// is 'save' or 'load'; tell the user.
export function settingsSync({ get, show, save, load, failed }) {
  let sent = 0;      // changes sent so far (the newest one's number)
  let out = 0;       // changes still waiting for main's answer

  async function reload() {
    const mine = sent;
    try {
      const s = await load();
      if (mine === sent) show(s);
    } catch (err) { failed(err, 'load'); }
  }

  return {
    async change(patch) {
      const mine = ++sent;
      out++;
      show(applyPatch(get(), patch));
      let ok = false;
      try {
        const saved = await save(patch);
        ok = true;
        if (mine === sent) show(saved);
      } catch (err) {
        failed(err, 'save');
      } finally {
        out--;
      }
      if (!ok) await reload();
      return ok;
    },
    // Settings main sent without being asked.
    heard(s) { if (!out) show(s); },
    get waiting() { return out; },
  };
}
