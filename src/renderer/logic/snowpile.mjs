// How deep the snow lies (pure: no clock, no DOM). The depth is a number 0..1 that grows while it snows and melts when it does not,
// shown in PILE_STEPS visible steps so a redraw happens only when a step changes. parts/snowpile.mjs owns the state.

export const PILE_STEPS = 16;
export const GROW_PER_S = Object.freeze([0, 1 / 900, 1 / 300]);   // by level: none, light (15 min to full), heavy (5 min)
export const MELT_PER_S = 1 / 300;                                  // 5 min from full to nothing
export const DRIFT_EXTRA_AT_M = 8;                                  // DIP the floor drift gains at full depth at size M (18 + 8 = the 26 cap)
export const DUST_EXTRA = 4;                                        // DIP a window's dusting gains at full depth (3 + 4 = the 7 cap)
export const LIFT_SHARE = 0.5;                                      // a cat on the snow is raised by this share of the extra depth
export const SHED_MIN = 6;                                          // DIP a window must move since its last report to shed its snow

const round1 = v => Math.round(v * 10) / 10;
const clampStep = s => Math.max(0, Math.min(PILE_STEPS, s));

export function pileAdvance(p, level, dt) {
  const d = level > 0 ? (GROW_PER_S[level] ?? GROW_PER_S[2]) * dt : -MELT_PER_S * dt;
  return Math.max(0, Math.min(1, p + d));
}
export const pileStep = p => Math.round(p * PILE_STEPS);
export const driftExtra = (step, scale) => round1(DRIFT_EXTRA_AT_M * (scale / 3) * clampStep(step) / PILE_STEPS);
export const dustExtra = step => round1(DUST_EXTRA * clampStep(step) / PILE_STEPS);
export const pileLift = extra => round1(extra * LIFT_SHARE);

// Which windows moved (6 DIP or more since the last report) and which are gone. `anchor` (id -> { left, top }) is changed in place:
// it follows a window only when it is reported, gains new windows (no report) and loses closed ones.
export function shedWindows(anchor, wins, min = SHED_MIN) {
  const moved = [], gone = [];
  for (const [id, w] of wins) {
    const a = anchor.get(id);
    if (!a) { anchor.set(id, { left: w.left, top: w.top }); continue; }
    if (Math.abs(w.left - a.left) >= min || Math.abs(w.top - a.top) >= min) { moved.push(id); a.left = w.left; a.top = w.top; }
  }
  for (const id of [...anchor.keys()]) if (!wins.has(id)) { gone.push(id); anchor.delete(id); }
  return { moved, gone };
}
