// Personalities: named bundles of tendencies on the brain's existing choices. Pure data, so the app can show them
// without the brain. `balanced` is empty: a cat with it behaves exactly as before (and costs nothing per tick).
//
// A profile is a frozen partial `mods` object (see the mods seam in behavior.mjs: weights, speed, rest, cuddle, cursor,
// play, laser, bird, gap, inspect, stroll, cursorWait, flees, perchHigh, inspects) plus two chances that the personality
// part (logic/parts/personality.mjs) rolls from its own random stream:
//   burstChance  the chance a walk is a run (zoomies: the walk's own x2 run, so about 2.2x her usual speed)
//   followChance the chance, when she decides what to do, to trot over to the other cat when she is on the same surface but not close
import { PERSONALITIES, DEFAULT_PERSONALITY } from './catdef.mjs';

export { PERSONALITIES, DEFAULT_PERSONALITY };

const BALANCED = Object.freeze({});
const make = o => Object.freeze({ ...o, weights: o.weights ? Object.freeze({ ...o.weights }) : undefined });

// Numbers are guesses to be tuned by eye. Every multiplier stays positive.
export const PROFILES = Object.freeze({
  balanced: BALANCED,
  lazy: make({ weights: { walk: 0.5, sit: 1.2, loaf: 1.8, sleep: 2.5, ascend: 0.6, descend: 0.8, roam: 0.4 },
    rest: 1.5, stroll: 260, speed: 0.65, cuddle: 1.2, cursor: 0.6, play: 0.5, laser: 0.5, bird: 0.8 }),
  zoomies: make({ weights: { walk: 1.8, sit: 0.5, loaf: 0.4, sleep: 0.4, ascend: 1.8, descend: 1.6, roam: 1.8 },
    rest: 0.6, speed: 1.1, burstChance: 0.55, cuddle: 0.8, cursor: 1.4, play: 2, laser: 1.4, bird: 1.2 }),
  // gap: the spacing is 1.2 half-widths from the other cat; shy keeps 3, clingy 1 (so 2.5 and 0.83 times that).
  shy: make({ weights: { walk: 0.9, sit: 1.3, loaf: 1.2, ascend: 1.8, descend: 0.6, roam: 0.6 },
    cuddle: 0.3, gap: 2.5, cursor: 1.2, flees: true, cursorWait: 20, perchHigh: true, play: 0.3, laser: 0.6, bird: 1.2 }),
  clingy: make({ weights: { roam: 0.6 }, cuddle: 2.2, followChance: 0.35, cursor: 2, gap: 1 / 1.2, play: 1.5, laser: 1, bird: 1 }),
  curious: make({ weights: { walk: 1.2, sleep: 0.6, ascend: 1.4, roam: 2 }, cursor: 1.2, inspect: 1.6, inspects: true,
    play: 1, laser: 1.2, bird: 1.5 }),
});

// Any name that is not one of the six (including 'constructor', 'toString', '__proto__') is balanced.
export const profileOf = name => (typeof name === 'string' && Object.hasOwn(PROFILES, name) ? PROFILES[name] : BALANCED);
// What the mods seam gets: null for balanced (nothing to combine), else the frozen profile.
export const modsOfPersonality = name => { const p = profileOf(name); return p === BALANCED ? null : p; };

export const PERSONALITY_INFO = Object.freeze({
  balanced: 'A bit of everything.',
  lazy: 'Naps a lot, short slow walks.',
  zoomies: 'Bursts of running, jumps and roams more.',
  shy: 'Keeps her distance from the cursor and the other cat, perches high.',
  clingy: 'Follows the other cat and the cursor, cuddles often.',
  curious: 'Inspects ledges, explores other screens.',
});
