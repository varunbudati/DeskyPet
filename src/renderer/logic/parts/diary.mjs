// The cats' diary (1.9.0): counts what each cat did, per local day (logic/diary.mjs holds the numbers, diarytext.mjs the words).
// Counted from here by watching the cats once per brain tick (no brain edits, no clock times kept):
//   naps      the time between two ticks, added only to a cat who is asleep in BOTH of them and is "eligible" (shown, present, not
//             steered, not held, not airborne, display not covered, not away, not paused). Never now() - t0, so pause, hide, away,
//             lock and a covered display add nothing. A nap while the PC sat idle (idlesleep) is a nap and is counted.
//   windows   landing on a window's top edge, except after the user carried or steered her
//   pets      the click that starts a pet or a belly roll
//   cuddles   each time a cat starts a cuddle (the core cuddle, a nap beside a friend, an idle cuddle), with the partner's id
//   plays     a play-fight, a bat at the toy, a walk to watch the cursor: at most once a minute per cat
//   wander    walking distance, in screen widths (her own display's floor)
// A steered cat counts nothing (eligible() is false), and nothing counts while the diary switch is off (settings.diary).
// For the app (main process): brain.part('diary') is this object (kind 'diary' is only the handle; no cat is ever engaged with it):
//   snapshot() -> { 'YYYY-MM-DD': { catId: counts } }   dirty, markSaved()   load(days)   enabled   today()
// finish() adds the last moments of sleep before quit.
import { createDiary } from '../diary.mjs';

const STEP_CAP = 1;       // s: a gap between ticks longer than this (paused, hidden, presenting, locked: the loop does not tick) adds nothing
const PLAY_GAP = 60;      // s: one play counts per cat per minute (a wiggling cursor must not inflate "Played")
const JUMP_MAX = 400;     // px: a larger move in one tick is not walking

export const create = (api, { clock = () => new Date() } = {}) => {
  const diary = createDiary({ now: clock, enabled: api.settings().diary !== false });
  const track = new Map();     // cat id -> what I saw of her last tick
  let lastT = null;

  const wasOn = () => diary.enabled;
  const floorWidth = c => {
    const w = api.world(), d = api.displayOf(c), f = w && d != null ? w.floors.find(x => x.id === d) : null;
    return f && f.x1 > f.x0 ? f.x1 - f.x0 : 1920;
  };
  const whereOf = c => (c.data?.onCushion ? 'cushion' : c.surface.type === 'ledge' ? 'window' : 'floor');
  const trackOf = c => {
    let tr = track.get(c.id);
    if (!tr) track.set(c.id, tr = { state: c.state, surf: null, taint: false, eng: null, asleep: false, walkX: null, watch: false, playAt: -1e9 });
    return tr;
  };

  function play(c, tr, t) {
    if (t - tr.playAt < PLAY_GAP) return;
    tr.playAt = t;
    diary.add(c.id, 'plays');
  }

  function look(c, t, step) {
    const tr = trackOf(c), prev = tr.state;
    tr.state = c.state;
    const held = c.state === 'held' || api.steeredId() === c.id;
    if (held) tr.taint = true;
    if (!api.engage.eligible(c)) { tr.asleep = false; tr.walkX = null; tr.eng = c.eng; tr.watch = false; return; }

    // landing on a window (not after she was carried or steered up there)
    const surf = `${c.surface.type}:${c.surface.id ?? ''}`;
    if (surf !== tr.surf) {
      if (tr.surf !== null && c.surface.type === 'ledge' && !tr.taint) diary.add(c.id, 'windows');
      tr.surf = surf;
    }
    tr.taint = false;

    // a nap: both this tick and the last one she was asleep and eligible
    if (c.state === 'sleep') {
      if (tr.asleep && step > 0) diary.addSleep(c.id, step / 60, whereOf(c));
      tr.asleep = true;
    } else tr.asleep = false;

    // a wander: both ticks walking on her own
    if (c.state === 'walk' && !c.eng) {
      if (tr.walkX !== null) { const dx = Math.abs(c.x - tr.walkX); if (dx < JUMP_MAX) diary.addWalk(c.id, dx / floorWidth(c)); }
      tr.walkX = c.x;
    } else tr.walkX = null;

    if ((c.state === 'pet' || c.state === 'bellyroll') && prev !== 'pet' && prev !== 'bellyroll' && !c.data?.treat) diary.add(c.id, 'pets');
    if (c.state === 'cuddle' && prev !== 'cuddle' && typeof c.data?.partner === 'string') diary.addCuddle(c.id, c.data.partner);

    // play: a play-fight, a bat at the toy, or the walk to watch the cursor
    if (c.eng?.kind === 'play' && tr.eng !== c.eng) play(c, tr, t);
    if (c.state === 'bat' && prev !== 'bat') play(c, tr, t);
    const watching = c.state === 'walk' && c.data?.next?.then === 'watch';
    if (watching && !tr.watch) play(c, tr, t);
    tr.watch = watching;
    tr.eng = c.eng;
  }

  return {
    kind: 'diary',

    tick(t) {
      const step = lastT === null ? 0 : (t - lastT > STEP_CAP ? 0 : Math.max(0, t - lastT));
      lastT = t;
      if (!wasOn()) { if (track.size) track.clear(); return; }
      for (const c of api.cats.values()) look(c, t, step);
      if (track.size > api.cats.size) for (const id of track.keys()) if (!api.cats.has(id)) track.delete(id);
    },

    settings(s) {
      const on = s.diary !== false;
      if (on !== diary.enabled) { diary.setEnabled(on); track.clear(); }
    },

    // Before quit: the sleep since the last tick still counts.
    finish() {
      if (!diary.enabled || lastT === null) return;
      const gap = api.now() - lastT, step = gap > STEP_CAP ? 0 : Math.max(0, gap);
      for (const c of api.cats.values()) {
        const tr = track.get(c.id);
        if (step > 0 && tr?.asleep && c.state === 'sleep' && api.engage.eligible(c)) diary.addSleep(c.id, step / 60, whereOf(c));
      }
      lastT = api.now();
    },

    /* ---------- for the app and the tests ---------- */
    get enabled() { return diary.enabled; },
    get dirty() { return diary.dirty; },
    markSaved() { diary.markSaved(); },
    today() { return diary.today(); },
    snapshot() { return diary.snapshot(); },
    load(days) { diary.load(days); },
  };
};
