// Personalities, the part: the tendencies that need more than a multiplier on a choice. The multipliers themselves (action
// weights, speed, rest, cuddle, cursor reach, gap...) are the `mods` hook: the brain combines them into every decision, so
// there is no per-tick work for them. Here:
//   tick       a zoomies cat's walk is sometimes a run (the walk's own x2 run flag)
//   decide     a clingy cat sometimes trots over to the other cat
//   cursor     a shy cat backs away from the cursor (and, because she sets her own cooldown, the core cursor play skips her)
// Every roll comes from this part's own random stream (api.random('personality')), so a balanced cat, and every cat in a
// brain without this part, draws exactly what it always did.
import { profileOf, modsOfPersonality } from '../personality.mjs';
import { spanOf } from '../behavior.mjs';
import { metrics } from '../metrics.mjs';

const FLEE = 260;           // how far she backs away (px), then clamped to her stretch
const FOLLOW_GAP = 4;       // she only follows when the other cat is farther than this many half-widths
const COOLDOWN = 8;         // the brain's own wait between cursor reactions, for a profile that sets none

export function create(api) {
  const rand = api.random('personality');
  const profile = c => profileOf(c.def?.traits?.personality);
  const sleepy = () => !!api.part?.('idlesleep')?.sleepy;   // night or away: the night weights decide what she does, not her character
  const sleepyOf = new WeakMap();   // a profile -> the same profile without its action weights (a frozen partial: combineMods memoises it)
  const withoutWeights = p => { let q = sleepyOf.get(p); if (!q) sleepyOf.set(p, q = Object.freeze({ ...p, weights: undefined })); return q; };
  const sameSurface = (a, b) => a.surface.type !== 'air' && a.surface.type === b.surface.type && a.surface.id === b.surface.id;

  return {
    mods: c => { const m = modsOfPersonality(c.def?.traits?.personality); return m && sleepy() ? withoutWeights(m) : m; },

    tick() {
      const steered = api.steeredId();
      for (const c of api.cats.values()) {
        if (c.state !== 'walk' || c.eng || c.id === steered || c.gone || c.exit || c.enter || !c.data || c.data.burst !== undefined) continue;   // an engaged cat (a play stalk, a bird creep, a greet trot) keeps her own pace
        const chance = profile(c).burstChance;
        if (!chance || sleepy() || api.reduced()) continue;   // reduce motion: no bursts of running
        c.data.burst = rand() < chance;
        if (c.data.burst) c.data.run = true;
      }
    },

    decide(c) {
      const chance = profile(c).followChance;
      if (!chance || api.reduced() || api.calm() || sleepy()) return false;
      const steered = api.steeredId();
      const hw = api.halfWidth(c);
      let o = null, best = Infinity;
      for (const x of api.cats.values()) {
        if (x === c || x.gone || x.exit || x.enter || x.eng || x.id === steered || x.state === 'held' || !sameSurface(c, x)) continue;
        const d = Math.abs(x.x - c.x);
        if (d < best) { best = d; o = x; }
      }
      if (!o || best <= hw * FOLLOW_GAP || rand() >= chance) return false;
      api.walkTo(c, o.x + (c.x < o.x ? -1 : 1) * hw * 2.2);
      return true;
    },

    // A shy cat who notices the cursor (the same radius that the brain uses: 220 x her cursor multiplier) backs away from it.
    // Cornered, where the step away would not move her, she does nothing at all: she is not re-decided every few seconds.
    cursor(x, y, moved) {
      const world = api.world(), s = api.settings();
      if (!moved || !world || api.calm() || api.reduced() || s.paused || !s.cursorPlay) return false;
      const t = api.now();
      for (const c of api.cats.values()) if (c.state === 'held') return false;
      for (const c of api.cats.values()) {
        if (!profile(c).flees || c.gone || c.enter || c.exit || c.eng || c.id === api.steeredId()) continue;
        if (!['sit', 'loaf', 'stand'].includes(c.state) || t < (c.nextCursorPlay ?? 0)) continue;
        const display = api.displayOf(c);
        if (display == null || world.blocked.has(display)) continue;
        const dx = x - c.x, height = metrics(s.look, c.def, c.state, s.size, c.pick, api.sizeOf(c)).height;
        const mods = api.modsOf(c);
        if (Math.abs(dx) > 220 * mods.cursor || y < c.y - height - 40 || y > c.y + 8) continue;
        const hw = api.halfWidth(c), span = spanOf(api.view(c), world);
        if (x < span.x0 || x > span.x1 || span.x1 - span.x0 < 2 * hw) continue;
        c.nextCursorPlay = t + (mods.cursorWait || COOLDOWN);
        const tx = Math.min(Math.max(c.x - Math.sign(dx || 1) * FLEE, span.x0 + hw), span.x1 - hw);
        if (Math.abs(tx - c.x) >= 2 && Math.sign(tx - c.x) !== Math.sign(dx || 1)) api.walkTo(c, tx);   // only ever away from the cursor
      }
      return false;
    },
  };
}
