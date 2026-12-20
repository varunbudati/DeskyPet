// The parts registry. Each behaviour of 1.9.0 is a part: logic/parts/<name>.mjs exporting
// `create(api) -> hooks | null`. createBrain builds them in this order (hook order = registry order).
// Personalities are data (logic/personality.mjs); their part (parts/personality.mjs) hands the data to the mods seam through its
// `mods(c)` hook and adds the few tendencies that need hooks (bursts, following, a shy cat backing away).
import * as friends from './friends.mjs';
import * as personality from './personality.mjs';
import * as presence from './presence.mjs';
import * as windowplay from './windowplay.mjs';
import * as bed from './bed.mjs';
import * as diary from './diary.mjs';
import * as laser from './laser.mjs';
import * as focus from './focus.mjs';
import * as bird from './bird.mjs';
import * as treat from './treat.mjs';
import * as snowpile from './snowpile.mjs';
import * as surprises from './surprises.mjs';
import * as santa from './santa.mjs';
import * as catfacts from './catfacts.mjs';

export const PART_NAMES = Object.freeze(['friends', 'personality', 'presence', 'windowplay', 'bed', 'diary', 'laser', 'focus', 'bird', 'treat', 'snowpile', 'surprises', 'santa', 'catfacts']);
export const PART_FACTORIES = Object.freeze([friends, personality, presence, windowplay, bed, diary, laser, focus, bird, treat, snowpile, surprises, santa, catfacts].map(m => m.create));

// Tendencies that come from data, not a part: functions (cat, api) -> partial mods | null (see combineMods in behavior.mjs).
// Personalities do not need it (their part gives a `mods(cat)` hook); it stays for a source that is not a part.
export const MOD_SOURCES = [];

// The hooks a part may define (all optional; the brain calls them only when present):
//   kind | kinds           the engagement kinds this part owns
//   decide(c) -> bool      before the cuddle roll in decide(); true = she has been given something to do. `decideFirst: true` on the part runs it before the other parts' decide (focus: the cue cat)
//   update(c, t, dt) -> bool   for a cat whose c.eng.kind this part owns, right after awayUpdate; true = dealt with
//   tick(t, dt)            once per brain tick, after the engagement sweep, before the cats move
//   valid(c, world, ctx)   false ends her engagement 'world' (window moved, uncovered, bed unreachable...)
//   onBreak(c, reason)     an engagement of this part's kind ended (the engagement is still on c; finish() is done after)
//   breakAll(reason)       away / pause / quiet began: drop any session state that is not a per-cat engagement (bird, laser dot)
//   cursor(x, y, moved) -> bool   a pointer sample (true = handled, core cursor play skipped)
//   input(ev) -> bool      before the core input handling (bed placing)
//   world(next)            the world input changed;  settings(s, prev)  settings changed
//   frame(t, frameCats) -> fields   merged into the frame (part-owned keys only: bird, laser, bed, focus; a key the core frame already has is ignored unless the part lists it in `frameOverrides`: windowplay's `toy`, bed's `placing`)
//   decorate(c, out)       adds clip / tilt / lift to a cat's frame entry (only while engaged)
//   moving(t) -> bool      keeps the 50 ms rate (a part that also declares surprise: true gets the Graphics surprise rate, surpriseFps, instead);
//                          activities() -> object (tray keys laser, focus, bed, bird, treat, surprise)
//   mods(c) -> partial mods   tendencies (see behavior.mjs combineMods);  finish()  before quit
