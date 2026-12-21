// A scripted, repeatable scene for tools/sim.html (?stage=clean&show=hero|looks), used to record the README media.
// It does not change how the cats think: it puts them in the same states the brain would (walk, jump, climb, cuddle, pet)
// at fixed times, so every recording shows the same thing. Not part of the app.
//
// The 1.9.0 brain gives a cat an engagement (`c.eng`: a cuddle, a nap, a bed...) and a part may start one on a cat that looks idle.
// So the director quietens the parts that would start one by themselves (friends, birds, cursor play), clears `c.eng` before it sets
// a state directly, and starts the cuddle the way the brain does (engage.start on both cats). Petting goes through the brain's own input.
//
//   window.__showcase.ready()    resolves once the look (3D model, photos) is drawn
//   window.__showcase.prepare()  puts both cats at the start spot, sitting; the last frame of a scene is that same picture, so a GIF loops cleanly
//   window.__showcase.start()    runs the scene (returns at once; `done` turns true when it ends)
//   window.__showcase.marks      [{ name, t }] seconds since start() for each beat, so clips can be cut from a recording
//
// The scenes assume the clean stage in tools/sim.html: hero at a 1000x560 window, looks at 520x300, size M.
import * as E from '../src/renderer/logic/engage.mjs';

// Where the two cats start. The looks scene starts them 220 apart (a pixel cat at size M is about 110 px across in a cuddle, so 140 apart left
// under 30 px); one table for all three looks so the README row stays comparable. The hero is unchanged.
export function startSpots(scene) {
  return scene === 'looks' ? { molly: 150, ciggy: 370 } : { molly: 330, ciggy: 445 };
}
// First and last column holding a pixel whose alpha is above `alpha` (RGBA, row-major), or null for an empty picture.
export function opaqueSpan(rgba, w, h, alpha = 40) {
  let x0 = -1, x1 = -1;
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      if (rgba[(y * w + x) * 4 + 3] > alpha) { if (x0 < 0) x0 = x; x1 = x; break; }
    }
  }
  return x0 < 0 ? null : { x0, x1 };
}
// Where an image's opaque columns `span` (in image columns, of `w`) land on the page, for an element whose box is at `left` and `width` wide.
// `mirrored` is the overlay's own flip (sprite.flip, set by place() for every look: CSS scaleX(-1)), which reverses the columns inside the box.
export function screenSpan(span, w, left, width, mirrored) {
  if (!span) return null;
  const { x0, x1 } = mirrored ? { x0: w - 1 - span.x1, x1: w - 1 - span.x0 } : span;
  return { x0: left + x0 * width / w, x1: left + (x1 + 1) * width / w - 1 };
}
// Clear pixels between two spans (either order); negative when they overlap.
export function spanGap(a, b) {
  const [l, r] = a.x0 <= b.x0 ? [a, b] : [b, a];
  return r.x0 - l.x1 - 1;
}

// What a gap list holds where the gap cannot be measured (3D draws both cats on one canvas; a combined cuddle picture is one image): a mark, not null.
// null still means a sprite that could not be read this moment.
export const NOT_CHECKED = 'not checked';
// The first measured gap (a number) under `min`; null and the not-checked mark are skipped.
export const tooClose = (gaps, min) => (gaps || []).find(g => typeof g === 'number' && g < min);

// `opts.overlay` may be a getter: the overlay module loads after the director is made, so it is read when needed.
export function createDirector(opts) {
  const { brain, fake, displays, scene, look } = opts;
  const nowS = () => performance.now() / 1000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (test, ms = 15000) => { const end = performance.now() + ms; while (!test()) { if (performance.now() > end) throw new Error('showcase: timed out'); await sleep(8); } };
  const floorY = displays[0].work.y + displays[0].work.height;
  const win = id => fake.find(f => f.id === id);
  const M = () => brain.cats.get('molly'), C = () => brain.cats.get('ciggy');
  const out = { marks: [], gaps: [], done: false, error: null };
  let t0 = 0;
  const mark = name => out.marks.push({ name, t: +(nowS() - t0).toFixed(2) });

  // Take a cat over: whatever the brain had her doing ends, and her partner (if any) is let go finite.
  const take = c => {
    if (!c.eng) return;
    const partner = c.eng.partner != null ? brain.cats.get(c.eng.partner) : null;
    c.eng = null;
    if (partner?.eng?.partner === c.id) { partner.eng = null; if (partner.state === 'cuddle') Object.assign(partner, { state: 'stand', pick: 0, dur: 0.1, t0: nowS(), data: {} }); }
  };
  // Put a cat in a resting state for as long as the scene needs (the brain only decides again when `dur` runs out).
  const rest = (c, state, { facing = c.facing, secs = 999, pick = 0 } = {}) => { take(c); return Object.assign(c, { state, pick, dur: secs, t0: nowS(), data: {}, facing }); };
  const place = (c, x, surface = { type: 'floor', id: 1 }, y = floorY) => { take(c); return Object.assign(c, { x, y, surface }); };

  // Walk to x on the surface she is on; she rests the moment she gets there, so the brain never picks something else.
  async function walk(c, tx, then = { state: 'sit' }) {
    take(c);
    const w = c.surface.type === 'ledge' ? win(c.surface.id) : null;
    Object.assign(c, { state: 'walk', pick: 0, dur: 0, t0: nowS(), facing: tx > c.x ? 1 : -1, data: { target: w ? tx - w.left : tx, next: null } });
    await until(() => Math.abs(c.x - tx) < 5 || c.state !== 'walk');
    rest(c, then.state, { facing: then.facing ?? c.facing });
  }
  // A hop (the brain's own 'jump' state) to x on the floor (winId null) or on top of a window.
  async function hop(c, tx, winId = null, facing) {
    take(c);
    const w = winId == null ? null : win(winId);
    const ty = w ? w.top : floorY;
    const surface = w ? { type: 'ledge', id: w.id, y: w.top } : { type: 'floor', id: 1 };
    const dist = Math.hypot(tx - c.x, ty - c.y);
    c.facing = tx >= c.x ? 1 : -1;
    const x0 = c.x, y0 = c.y;
    c.surface = { type: 'air' };
    Object.assign(c, { state: 'jump', pick: 0, dur: 0.4 + dist / 1500, t0: nowS(), data: { x0, y0, tx, ty, arc: 30 + Math.max(0, y0 - ty) * 0.35, surface, offset: w ? tx - w.left : null } });
    await until(() => c.state === 'stand');          // landed
    rest(c, 'sit', { facing: facing ?? c.facing });
  }
  async function climb(c, winId, topX, facing) {
    take(c);
    const w = win(winId);
    c.surface = { type: 'air' };
    Object.assign(c, { state: 'climb', pick: 0, dur: 0, t0: nowS(), x: w.left, facing: 1, data: { id: w.id, side: 'left', offset: topX - w.left } });
    await until(() => c.state === 'jump');           // reached the top edge, hopping over it
    await until(() => c.state === 'stand');
    rest(c, 'sit', { facing });
  }
  // A cuddle as the brain starts one: both cats get the state and an engagement of kind 'cuddle' naming the other.
  async function cuddle(a, b, secs) {
    take(a); take(b);
    const t = nowS();
    a.facing = b.x > a.x ? 1 : -1; b.facing = -a.facing;
    Object.assign(a, { state: 'cuddle', pick: 0, dur: secs + 2, t0: t, data: { partner: b.id } });
    Object.assign(b, { state: 'cuddle', pick: 0, dur: secs + 2, t0: t, data: { partner: a.id } });
    E.start(a, 'cuddle', { partner: b.id, now: t });
    E.start(b, 'cuddle', { partner: a.id, now: t });
    await sleep(secs * 1000);
  }
  async function pet(c, secs = 2.5) {
    brain.input({ type: 'pet', id: c.id });          // hearts, and a pet or a belly roll as the brain decides (it ends any engagement of hers itself)
    await sleep(secs * 1000);
  }

  // The clear horizontal space (page px) between the two cats' drawn sprites right now: each cat's sprite canvas or picture, read for its
  // visible columns. null when it cannot be told (a hidden sprite; a picture not loaded); NOT_CHECKED for 3D (one canvas for both) and a combined cuddle picture.
  const spriteSpan = id => {
    const sp0 = opts.overlay?.sprites?.get(id);
    const el = sp0?.img || sp0?.el;                  // the pixel look's sprite is a canvas; the photo look's is a div around an img
    if (!el || !el.isConnected || !sp0.el.isConnected) return null;
    const r = el.getBoundingClientRect(), w = el.width || el.naturalWidth, h = el.height || el.naturalHeight;
    if (!w || !h || !r.width || (sp0.img && !el.complete) || getComputedStyle(sp0.el).display === 'none') return null;
    let data;
    try {
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(el, 0, 0, w, h);
      data = cx.getImageData(0, 0, w, h).data;
    } catch { return null; }
    return screenSpan(opaqueSpan(data, w, h), w, r.left, r.width, !!sp0.flip);
  };
  const gap = () => {
    if (look === '3d') return NOT_CHECKED;
    const a = spriteSpan('molly'), b = spriteSpan('ciggy');
    if (!a || !b) return null;
    if (opts.overlay?.cuddleSprites && [...opts.overlay.cuddleSprites.values()].some(cs => cs.el.style.display !== 'none')) return NOT_CHECKED;
    return +spanGap(a, b).toFixed(1);
  };
  const noteGap = () => { out.gaps.push(gap()); };

  // Start spot: close together, facing each other. The scene ends here too.
  const start = startSpots(scene);
  const back = () => { rest(M(), 'sit', { facing: 1 }); rest(C(), 'sit', { facing: -1 }); };

  const scenes = {
    // About 14 s: walk on the taskbar, hop onto a window, climb, come down, cuddle, be petted.
    async hero() {
      const molly = async () => {
        await sleep(800);
        mark('hop'); await hop(M(), 300, 11, -1);   // up onto the Notes window
        await sleep(1300);
        mark('window-walk'); await walk(M(), 200, { state: 'sit', facing: -1 });   // a stroll along its top
        await sleep(700);
        mark('hop-down'); await hop(M(), start.molly, null, 1);
      };
      const ciggy = async () => {
        await sleep(600);
        mark('walk'); await walk(C(), 575, { state: 'stand', facing: 1 });          // along the taskbar
        mark('climb'); await climb(C(), 12, 680, -1);   // up the side of the Browser window
        await sleep(1300);
        mark('hop-down-2'); await hop(C(), start.ciggy, null, -1);
      };
      await Promise.all([molly(), ciggy()]);
      mark('cuddle');
      // (the hero scene is recorded in 3D only, where the gap is NOT_CHECKED. The looks scenes read the gap 1.1 s into their cuddle and again after back(); a later read inside the cuddle is not taken.)
      await cuddle(M(), C(), 3.2);
      back();
      await sleep(250);
      mark('pet'); await pet(C(), 2.5);
      back();
      await sleep(1000);
    },
    // About 9 s, small: petted, a short walk, a cuddle. Made for the three looks side by side.
    async looks() {
      await sleep(400);
      mark('pet'); await pet(M(), 2.4); back();
      await sleep(300);
      mark('walk'); await walk(M(), 120, { state: 'sit', facing: 1 });
      await sleep(300);
      await walk(M(), start.molly, { state: 'sit', facing: 1 });
      mark('cuddle'); await cuddle(M(), C(), 1.1); noteGap(); await sleep(1100);
      back();
      await sleep(900);
      noteGap();
    },
  };

  return {
    marks: out.marks,
    gaps: out.gaps,
    gap,
    get done() { return out.done; },
    get error() { return out.error; },
    async ready() {
      await until(() => opts.overlay?.sprites?.size >= 2 && [...document.images].every(i => i.complete), 30000);   // both cats drawn, their photos loaded
      if (look === '3d') await until(() => opts.overlay?.model3d === 'ready', 30000);
      await sleep(1200);
      return true;
    },
    async prepare() {
      out.marks.length = 0; out.gaps.length = 0; out.done = false; out.error = null;
      // Nothing the scene does not ask for: no friends playing or napping, no bird, no cat answering the cursor.
      brain.setSettings({ friendship: false, birds: false, cursorPlay: false });
      for (const c of brain.cats.values()) take(c);
      place(M(), start.molly); place(C(), start.ciggy); back();
      await sleep(900);                              // the 3D cross-fade and photos settle
      noteGap();
      return true;
    },
    start() {
      t0 = nowS();
      scenes[scene]().then(() => { out.done = true; }, e => { out.error = String(e); out.done = true; });
      return true;
    },
  };
}
