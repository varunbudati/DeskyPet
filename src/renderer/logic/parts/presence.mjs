// Day and presence (1.9.0): the cats notice the time and notice you. One setting, `dayPresence`.
//   night (23-06)   weights and rests through `mods(c)`: sleepier, strongest in Calm, all multipliers positive (logic/presence.mjs)
//   morning         one stretch a day, 06:00 to 11:00 only, once per DATE and never for an older date: the date is
//                   handed to the saveMorning callback of the presence event, so a restart or a clock change does not repeat it
//   you left        after 6/10/15 min (Calm/Normal/Playful) without input the cats curl up (engagement `idlesleep`, durable:
//                   weights only + the curl-up; anything higher wakes her). With two cats on one surface one sleeps and the other
//                   walks over and cuddles against her
//   a long lock     a screen lock or sleep longer than that threshold counts as having been away: the same return follows (event `gapSeconds`)
//   you came back   the cats wake with a short stretch; if you came back with the POINTER, the first pointer move within 20 s is
//                   greeted by a cat on that display who trots over and sits (engagement `greet`). A keyboard return only wakes them.
// The part never reads a clock: the main process feeds it `brain.input({ type: 'presence', hour, date, idleSeconds, saveMorning })`
// once a second (src/main/presence.mjs). Without that input nothing here ever starts, so a brain without main (tests, the pixel
// snapshots) is untouched.
import * as P from '../presence.mjs';
import { combineMods } from '../behavior.mjs';

const RESTING = new Set(['sit', 'loaf', 'sleep', 'stand']);
const GREETABLE = new Set(['sit', 'loaf', 'stand', 'stretch', 'sleep', 'walk']);
const TAKEN_OVER = new Set(['sit', 'loaf', 'stretch', 'pet', 'bat', 'bellyroll', 'sniff']);   // her state was set by someone else: the curl-up is over

export const create = api => {
  const S = {
    hour: null, date: '', night: false, away: false, awayStarted: false, idle: 0,
    doneDate: '', save: null, morningDue: false, greetUntil: 0, lastMoveT: -1e9, displays: [],
  };
  const snug = new Map();       // idlesleep cat id -> the sleeper she is walking over to
  const greeting = new Map();   // greeting cat id -> 'walk' | 'sit'
  const on = () => api.settings().dayPresence !== false;
  const cats = () => api.cats.values();
  const curled = c => c.state === 'sleep' || c.state === 'cuddle';

  /* ---------- the curl-up ---------- */

  const sameSpot = (a, b) => a.surface.type === b.surface.type && a.surface.id === b.surface.id && api.displayOf(a) === api.displayOf(b);
  // A cat of the same surface who is already asleep from idling: the one the next cat cuddles against.
  const sleeperFor = c => { for (const o of cats()) if (o !== c && o.eng?.kind === 'idlesleep' && o.state === 'sleep' && o.id !== api.steeredId() && sameSpot(c, o)) return o; return null; };
  const gap = (a, b) => Math.max(api.halfWidth(a), api.halfWidth(b)) * 1.6;

  function begin(c) {
    if (!api.engage.canStart(c, 'idlesleep')) return false;
    const o = sleeperFor(c);
    api.engage.start(c, 'idlesleep');
    if (!o) { api.set(c, 'sleep', Infinity, { away: true }); return true; }
    snug.set(c.id, o.id);
    api.walkTo(c, o.x + (c.x < o.x ? -1 : 1) * gap(c, o), { then: 'idlesnug' });   // arrive() ends in decide(), which comes back to settleIdle()
    return true;
  }
  function settleIdle(c) {
    const o = api.cats.get(snug.get(c.id));
    snug.delete(c.id);
    if (o && o.eng?.kind === 'idlesleep' && o.state === 'sleep' && sameSpot(c, o) && Math.abs(o.x - c.x) < gap(c, o) * 2 && Math.abs(o.y - c.y) < 4) {
      c.facing = o.x > c.x ? 1 : -1; o.facing = -c.facing;
      api.set(c, 'cuddle', Infinity, { partner: o.id });
      api.set(o, 'cuddle', Infinity, { partner: c.id });
    } else api.set(c, 'sleep', Infinity, { away: true });
  }
  function wake(c, stretch) {
    const was = curled(c);
    snug.delete(c.id);
    delete c.wantStretch;
    api.engage.interrupt(c, 'wake');   // finish() stands her (never a steered, held or airborne cat)
    if (stretch && was && c.state === 'stand' && c.id !== api.steeredId()) api.set(c, 'stretch', P.WAKE_STRETCH);
  }
  const wakeAll = stretch => { for (const c of [...cats()]) if (c.eng?.kind === 'idlesleep') wake(c, stretch); };

  /* ---------- the input from main ---------- */

  function reset() { S.idle = 0; S.away = false; S.awayStarted = false; S.greetUntil = 0; }

  // The latest date a stretch was done for (this run, or a saved one): a stretch is for a later date only.
  const doneDate = () => { const l = api.settings().lastMorning || ''; return S.doneDate > l ? S.doneDate : l; };

  function hourIn(hour, date) {
    S.hour = hour; S.date = date;
    S.night = P.isNight(hour);
    if (S.night) S.morningDue = false;
    else S.morningDue = P.morningDue({ hour, date, doneDate: doneDate() }) || (S.morningDue && P.inMorning(hour));   // a deferred stretch is dropped when the morning is over
  }

  function idleIn(idle) {
    S.idle = idle;
    const nowAway = idle >= P.awayAfter(api.settings().activity);
    if (nowAway && !S.away) { S.away = true; S.awayStarted = true; }
    else if (!nowAway && S.away) {
      S.away = false; S.awayStarted = false;
      wakeAll(true);
      // Only a return made with the pointer can be greeted; a keyboard return just wakes the cats.
      S.greetUntil = api.now() - S.lastMoveT <= P.POINTER_RETURN ? api.now() + P.GREET_WINDOW : 0;
    }
  }

  function input(ev) {
    if (ev?.type !== 'presence') return false;
    const s = api.settings();
    if (s.dayPresence === false || s.paused) return true;   // off or paused: the reading is ignored (nothing frozen can wake or greet later)
    if (typeof ev.saveMorning === 'function') S.save = ev.saveMorning;
    if (Number.isFinite(ev.hour)) hourIn(ev.hour, typeof ev.date === 'string' ? ev.date : '');
    // The screen was locked (or the PC slept) for longer than the away threshold: the samples stopped, so the idle time never got that
    // high. Count it as having been away: the cats curl up now and the reading that follows is the return (wake stretch; a pointer
    // return can be greeted, a keyboard one only wakes them), exactly as for a return after sitting idle.
    const gap = P.cleanSeconds(ev.gapSeconds);
    if (gap >= P.awayAfter(api.settings().activity) && !S.away) {
      S.away = true; S.awayStarted = false;
      for (const c of [...cats()]) if (!c.eng && (RESTING.has(c.state) || c.state === 'stretch')) begin(c);
    }
    idleIn(P.cleanSeconds(ev.idleSeconds));
    return true;
  }

  /* ---------- the morning ---------- */

  function fireMorning() {
    if (!P.inMorning(S.hour) || !S.date || S.date <= doneDate()) { S.morningDue = false; return; }
    if (api.calm()) return;   // quiet or focus: she keeps sleeping, the stretch waits (it is dropped if the day turns to night)
    S.morningDue = false;
    S.doneDate = S.date;
    try { S.save?.(S.date); } catch { /* the save is main's: a failure must not stop the stretch */ }
    for (const c of cats()) {
      if (c.id === api.steeredId() || c.eng?.kind === 'idlesleep') continue;
      if (api.engage.eligible(c) && !c.eng && RESTING.has(c.state)) api.set(c, 'stretch', P.MORNING_STRETCH, { morning: true });
      else c.wantStretch = api.now() + 60;   // busy, out of sight or in the air: the stretch comes at her next decision
    }
  }

  /* ---------- the greeting ---------- */

  function greetAt(x, y) {
    S.greetUntil = 0;   // one attempt per return, whatever the outcome
    if (api.part?.('laser')?.on) return false;   // a laser session is on (the dot is the cats' business): no greeting, whether or not a cat is chasing
    const d = S.displays.find(o => x >= o.bounds.x && x < o.bounds.x + o.bounds.width && y >= o.bounds.y && y < o.bounds.y + o.bounds.height);
    if (!d || d.covered) return false;
    let best = null, bestD = Infinity;
    for (const c of cats()) {
      if (c.eng || api.displayOf(c) !== d.id || !GREETABLE.has(c.state) || (c.state === 'walk' && c.data?.next)) continue;
      if (api.modsOf(c).flees === true) continue;   // a shy cat is not walked towards the cursor
      if (!api.engage.canStart(c, 'greet')) continue;   // cursorPlay off, reduce motion, quiet, steered, held, airborne, away, blocked
      const dist = Math.abs(c.x - x) + Math.abs(c.y - y) * 0.5;
      if (dist < bestD) { best = c; bestD = dist; }
    }
    if (!best) return false;
    api.engage.start(best, 'greet');
    best.nextCursorPlay = api.now() + 8;
    best.facing = x >= best.x ? 1 : -1;
    const stand = api.halfWidth(best) * 1.8;
    if (Math.abs(x - best.x) > stand + 8) { greeting.set(best.id, 'walk'); api.walkTo(best, x - best.facing * stand, { then: 'greet' }); }
    else { greeting.set(best.id, 'sit'); api.set(best, 'sit', P.GREET_SIT); }
    return true;
  }

  /* ---------- mods: night, away and the trot, all through the seam ---------- */

  const modCache = new Map();
  function mods(c) {
    if (!on()) return null;
    const trot = c.eng?.kind === 'greet' && c.state === 'walk';
    if (!S.night && !S.away && !trot) return null;
    const activity = api.reduced() ? 'reduced' : api.settings().activity;
    const key = `${S.night ? 'n' : ''}${S.away ? 'a' : ''}${trot ? 't' : ''}${P.strengthOf(activity)}`;
    let m = modCache.get(key);
    if (!m) {
      const parts = [];
      if (S.night) parts.push(P.nightMods(activity));
      if (S.away) parts.push({ weights: P.IDLE });
      if (trot) parts.push({ speed: P.GREET_SPEED });   // the combined speed is speed * hurry, through mods only
      m = Object.freeze(combineMods(...parts));
      modCache.set(key, m);
    }
    return m;
  }

  return {
    kinds: ['idlesleep', 'greet'],

    // Night, or you are away from the PC: the cats are sleepy. Read by the personality part (through api.part), whose weights and follow/burst rolls yield to it.
    get sleepy() { return on() && (S.night || S.away); },
    // For the surprises (through api.part): is it night by the day-and-presence clock, and has the PC been idle long enough to count as away. Both false with the setting off.
    get night() { return on() && S.night; },
    get awayPc() { return on() && S.away; },

    input,
    mods,

    world(next) { S.displays = next?.displays || []; },

    cursor(x, y, moved) {
      if (moved) S.lastMoveT = api.now();
      if (!moved || !S.greetUntil) return false;
      if (api.now() > S.greetUntil) { S.greetUntil = 0; return false; }
      return greetAt(x, y);
    },

    tick() {
      if (S.awayStarted) {
        S.awayStarted = false;
        if (S.away) for (const c of [...cats()]) if (!c.eng && (RESTING.has(c.state) || c.state === 'stretch')) begin(c);
      } else if (!S.away) {
        for (const c of cats()) if (c.eng?.kind === 'idlesleep') { wakeAll(false); break; }   // nothing keeps a cat curled up once you are back (setting flips, pause)
      }
      if (S.morningDue) fireMorning();
      if (S.greetUntil && api.now() > S.greetUntil) S.greetUntil = 0;
    },

    decide(c) {
      const k = c.eng?.kind;
      if (k === 'idlesleep') { settleIdle(c); return true; }
      if (k === 'greet') {
        if (greeting.get(c.id) === 'walk' && c.state === 'walk') {   // arrived at the cursor: sit and look at it
          greeting.set(c.id, 'sit');
          api.set(c, 'sit', P.GREET_SIT);
        } else { greeting.delete(c.id); api.engage.finish(c); }
        return true;
      }
      if (c.wantStretch) {
        const ok = c.wantStretch > api.now() && !api.calm();
        delete c.wantStretch;
        if (ok) { api.set(c, 'stretch', P.MORNING_STRETCH, { morning: true }); return true; }
      }
      if (S.away && !c.eng && on() && begin(c)) return true;
      return false;
    },

    valid(c) {
      if (c.eng.kind === 'idlesleep') {
        if (c.state === 'cuddle') { const o = api.cats.get(c.data.partner); return !!o && o.state === 'cuddle' && o.eng?.kind === 'idlesleep'; }
        return TAKEN_OVER.has(c.state) ? 'done' : true;
      }
      if (c.eng.kind === 'greet') return c.state === 'walk' || c.state === 'sit' ? true : 'done';
      return true;
    },

    onBreak(c) { snug.delete(c.id); greeting.delete(c.id); },

    // Away, pause, quiet and "the screens went" end a greeting that has not happened yet.
    breakAll() { S.greetUntil = 0; greeting.clear(); },

    // Pause and the setting toggle start from a clean slate: no stale idle time, no "back" and no greeting after them (I3).
    settings(s, prev) {
      const was = prev.dayPresence !== false, is = s.dayPresence !== false;
      if (was && !is) { wakeAll(true); reset(); S.night = false; S.morningDue = false; return; }
      if (!was && is) { reset(); return; }
      if (!!s.paused !== !!prev.paused) { reset(); if (s.paused) wakeAll(false); }
    },
  };
};
