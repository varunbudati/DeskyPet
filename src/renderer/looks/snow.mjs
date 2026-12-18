// The winter layer: a drift along the floors, a thin dusting on window tops, and paw prints. The drift and the dusting deepen as it snows
// (frame.pile, in PILE_STEPS steps: the whole ground is redrawn only when a step changes) and a window that shed its snow puffs it away. All of it lies under the
// cats, on two canvases that never take a click. The drift is drawn once per change of the surfaces (a dragged window
// redraws only its own strip); the prints are redrawn at most 3 times a second, and only while there are any. The canvases
// exist only while it is snowing (a full-window canvas is memory out of season).
import { stepTrack, snowSurfaceY, printAlpha, addPrints, expirePrints, fadeChanged, diffSurfaces, floorSegments, driftHeight, dustHeight, printGap } from '../logic/snow.mjs';
import { PILE_STEPS } from '../logic/snowpile.mjs';

const FADE_MS = 330;
const SNOW = '#f8fbff', BANK_BACK = '#d3e1f2', BANK_MID = '#ecf3fc';
const SHADE = 'rgba(96,126,172,', EDGE = 'rgba(86,114,158,';

function layer(stage) {
  const c = document.createElement('canvas');
  c.className = 'snow-layer';
  c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:0';
  stage.insertBefore(c, stage.firstChild);
  return c;
}
// The canvas at the window's size in device pixels, drawn in DIPs. Returns its context and whether it was just resized (blank).
export function context(c) {
  const dpr = window.devicePixelRatio || 1, w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  let resized = false;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = innerWidth + 'px'; c.style.height = innerHeight + 'px'; resized = true; }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, resized };
}

// A gentle, repeatable bump (0.5..1) along x; no randomness, so a redraw looks the same. `p` shifts it per layer.
const bump = (x, p) => 0.86 + 0.09 * Math.sin(x * 0.019 + p) + 0.05 * Math.sin(x * 0.061 + p * 2.3);

// One bank of snow: the top edge `h * bump` above the base line y, tapering to nothing at both ends. Filled, with a soft
// cool shade towards its foot (so it has volume) and a bright crest line.
function bank(g, x0, x1, y, h, fill, phase, crest, shade) {
  if (x1 <= x0 || h < 0.5) return;
  const step = 4, edge = Math.max(8, h * 1.6);
  const top = x => y - Math.max(0.5, h * bump(x, phase) * Math.min(1, (x - x0) / edge, (x1 - x) / edge));
  g.beginPath();
  g.moveTo(x0, y + 1);
  for (let x = x0; x < x1; x += step) g.lineTo(x, top(x));
  g.lineTo(x1, top(x1)); g.lineTo(x1, y + 1);
  g.closePath();
  g.fillStyle = fill; g.fill();
  if (shade) {
    const grad = g.createLinearGradient(0, y - h, 0, y);
    grad.addColorStop(0, SHADE + '0)'); grad.addColorStop(1, SHADE + shade + ')');
    g.fillStyle = grad; g.fill();
  }
  if (crest) {
    g.beginPath();
    for (let x = x0; x < x1; x += step) { const v = top(x); if (x === x0) g.moveTo(x, v); else g.lineTo(x, v); }
    g.lineWidth = 1; g.strokeStyle = crest; g.stroke();
  }
}

// The drift on a floor: a bluish back bank, a lighter one in front of it, and the flat front the cats walk on. `scale` is the global size scale.
function drift(g, x0, x1, y, scale, step) {
  const H = driftHeight(scale, step);
  bank(g, x0, x1, y, H, BANK_BACK, 0.4, EDGE + '0.75)', '0.7');
  bank(g, x0 + 6, x1 - 6, y, H * 0.68, BANK_MID, 2.1, 'rgba(255,255,255,1)', '0.45');
  bank(g, x0 + 10, x1 - 10, y, H * 0.3, SNOW, 4.2, 'rgba(255,255,255,1)', '0.25');
  g.fillStyle = SHADE + '0.55)'; g.fillRect(x0 + 8, y - 0.6, Math.max(0, x1 - x0 - 16), 1.4);   // where the snow meets the taskbar
}

// A thin dusting on a window top: it lies just above the window's edge, with a cool line along its crest so it does not vanish against a near-white title bar.
function dusting(g, x0, x1, y, step) {
  bank(g, x0, x1, y + 0.5, dustHeight(step), SNOW, 1.1, EDGE + '0.7)', null);
}

// A puff of snow knocked off a window: a few specks that rise, drift sideways and fade once (the CSS animation costs nothing between puffs).
const PUFF_MAX = 24, PUFF_MS = 600;
const NO_PILE = Object.freeze({ f: 0, w: Object.freeze({}) });   // shared, so a frame with no snow allocates nothing

export function createSnow(stage) {
  let paws = null, ground = null;
  let pile = NO_PILE, pileSeen = -1, lastPuff = 0, puffsAlive = 0;   // pile: the depth steps of the floor and of each window
  // The drift canvas exists while there is snow here. The print canvas (a second full-window canvas the compositor has to
  // blend) exists only while there are prints: it is made on the first stamp and let go when the last one fades.
  const ensure = () => { if (!ground) ground = layer(stage); };
  const pawLayer = () => { if (!paws) { paws = layer(stage); stage.insertBefore(paws, ground.nextSibling); } return paws; };   // just above the drift
  const releasePaws = () => { paws?.remove(); paws = null; };
  const release = () => { ground?.remove(); ground = null; releasePaws(); };
  const prints = [], tracks = new Map();
  const fresh = [], steps = [];   // reused every frame
  let origin = { x: 0, y: 0 }, snow = null, held = null, rev = -1, scale = 3, timer = null;   // snow: what is drawn; held: the last surfaces sent
  // Does any of the surfaces lie across this display (the overlay window)?
  const onDisplay = sn => sn.floors.some(f => f.x1 >= origin.x && f.x0 <= origin.x + innerWidth) || sn.ledges.some(l => l.x1 >= origin.x && l.x0 <= origin.x + innerWidth);
  const now = () => performance.now() / 1000;

  // Draw the drift: all of it, or only inside `rects` (global DIPs) when a window moved.
  function drawGround(rects) {
    if (!snow || !ground) return;
    const { g, resized } = context(ground);
    const all = !rects || resized;
    const ox = origin.x, oy = origin.y;
    const onScreen = (x0, x1) => x1 >= ox && x0 <= ox + innerWidth;   // each overlay draws only the surfaces on its own display
    g.save();
    if (all) g.clearRect(0, 0, innerWidth, innerHeight);
    else {
      g.beginPath();
      for (const r of rects) { g.clearRect(r.x0 - ox, r.y0 - oy, r.x1 - r.x0, r.y1 - r.y0); g.rect(r.x0 - ox, r.y0 - oy, r.x1 - r.x0, r.y1 - r.y0); }
      g.clip();
    }
    const hit = (x0, x1, y0, y1) => onScreen(x0, x1) && (all || rects.some(r => x1 >= r.x0 && x0 <= r.x1 && y1 >= r.y0 && y0 <= r.y1));
    const reach = driftHeight(scale, PILE_STEPS), dreach = dustHeight(PILE_STEPS);
    for (const f of snow.floors) {
      if (!hit(f.x0, f.x1, f.y - reach - 2, f.y + 2)) continue;
      // Open floor gets the whole drift; where a window reaches down to the floor (a maximized one) only a dusting, so status bars and input rows stay readable.
      for (const s of floorSegments(f, snow.covers)) { if (s.full) drift(g, s.x0 - ox, s.x1 - ox, f.y - oy, scale, pile.f); else dusting(g, s.x0 - ox, s.x1 - ox, f.y - oy, pile.f); }
    }
    for (const l of snow.ledges) if (hit(l.x0, l.x1, l.y - dreach - 2, l.y + 2)) dusting(g, l.x0 - ox, l.x1 - ox, l.y - oy, pile.w[l.id] || 0);
    g.restore();
  }

  // The puff of a window that shed its snow: specks at random places along its old top, at most PUFF_MAX alive. Round for the photo and 3D looks, 3 DIP squares for the pixel look.
  function puff(p, size) {
    const ox = origin.x, oy = origin.y;
    if (p.x1 < ox || p.x0 > ox + innerWidth || p.y < oy || p.y > oy + innerHeight) return;   // this display's own windows only
    const n = Math.min(Math.round(3 + p.step / 2), PUFF_MAX - puffsAlive);
    for (let i = 0; i < n; i++) {
      const el = document.createElement('div');
      el.className = 'snow-puff';
      el.setAttribute('aria-hidden', 'true');
      const d = size.round ? 4 + Math.random() * 3 : 3;
      el.style.cssText = `position:absolute;left:${(p.x0 + Math.random() * (p.x1 - p.x0) - ox).toFixed(1)}px;top:${(p.y - oy - 2).toFixed(1)}px;width:${d}px;height:${d}px;background:#f8fbff;pointer-events:none;z-index:0;${size.round ? 'border-radius:50%;' : ''}`;
      stage.appendChild(el);
      puffsAlive++;
      const rise = 14 + Math.random() * 12, side = (Math.random() * 2 - 1) * 12;
      let gone = false;
      const done = () => { if (gone) return; gone = true; el.remove(); puffsAlive--; };
      setTimeout(done, PUFF_MS + 150);   // never rely on the animation's own end (a window that is not painting does not finish it)
      if (typeof el.animate !== 'function') { done(); continue; }
      el.animate([{ transform: 'translate(0,0)', opacity: 0.9 }, { transform: `translate(${side.toFixed(1)}px,${(-rise).toFixed(1)}px)`, opacity: 0 }], { duration: PUFF_MS, easing: 'ease-out' }).onfinish = done;
    }
  }

  // One print, at its own opacity (remembered in p.a so the fade timer can tell when it changes).
  function stamp(g, p, a) {
    p.a = a;
    if (a <= 0) return;
    const u = p.u, x = p.x - origin.x, y = p.y - origin.y - 2.1 * u + p.side * 0.5 * u;
    g.fillStyle = `rgba(70,92,132,${(0.88 * a).toFixed(3)})`;
    g.beginPath(); g.ellipse(x, y, 1.5 * u, 0.95 * u, 0, 0, 6.2832); g.fill();
    for (let k = -1; k <= 1; k++) { g.beginPath(); g.arc(x + k * 1.4 * u, y - 1.15 * u + Math.abs(k) * 0.3 * u, 0.55 * u, 0, 6.2832); g.fill(); }
  }
  // Redraw every print (a fade step changed, one expired, the origin moved or the canvas was resized).
  function drawPrints() {
    if (!paws) return;
    if (!prints.length) { releasePaws(); return; }
    const { g } = context(paws), t = now();
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of prints) stamp(g, p, printAlpha(t - p.born));
  }

  // The fade timer: redraws only when some print changed step or expired, so a still scene costs a comparison per tick.
  function tickFade() {
    const t = now(), gone = expirePrints(prints, t), faded = fadeChanged(prints, t);
    if (gone || faded) drawPrints();
    if (!prints.length) { stopFade(); releasePaws(); }
  }
  function startFade() { if (!timer) timer = setInterval(tickFade, FADE_MS); }
  function stopFade() { if (timer) { clearInterval(timer); timer = null; } }

  return {
    prints, tracks,
    get layers() { return ground ? (paws ? [ground, paws] : [ground]) : []; },
    get surfaces() { return held; },
    get pile() { return pile; },
    // Called with every frame. The brain sends the surfaces (frame.snow: an object, or null for no snow) only when they change,
    // with a revision (frame.snowRev); undefined means "the same as before", and the last one is kept here.
    // `size` is { scale: the global pixel scale, scaleOf(id): that cat's own scale }.
    update(frame, o, size) {
      let changed = false;
      if (frame.snow !== undefined && frame.snowRev !== rev) { rev = frame.snowRev; held = frame.snow; changed = true; }
      const originChanged = o.x !== origin.x || o.y !== origin.y;
      origin = o;
      if (!held) {
        if (snow) { snow = null; prints.length = 0; tracks.clear(); stopFade(); release(); }
        if (pileSeen !== -1) { pile = NO_PILE; pileSeen = -1; }   // the next pile frame (resent every few seconds) is applied afresh
        return;
      }
      // The depth of the drift: sent on each change and every few seconds with a revision; a new revision redraws the whole ground once.
      let deeper = false;
      if (frame.pile !== undefined && frame.pileRev !== pileSeen) { pileSeen = frame.pileRev; pile = frame.pile; deeper = true; }
      if (frame.puffs !== undefined) for (const p of frame.puffs) if (p.n > lastPuff) { lastPuff = p.n; puff(p, size); }
      if (changed || originChanged || scale !== size.scale || !snow) {
        const wasScale = scale;
        scale = size.scale;
        const diff = !snow || originChanged || wasScale !== scale || deeper ? { full: true } : diffSurfaces(snow, held, driftHeight(scale, PILE_STEPS));
        snow = held;
        // An overlay whose display has no snow surfaces (another screen's floor, say) keeps no canvases at all.
        const here = onDisplay(snow);
        if (!here) { if (ground) { prints.length = 0; stopFade(); release(); } }
        else { const fresh = !ground; ensure(); if (fresh || diff.full) drawGround(null); else if (diff.rects.length) drawGround(diff.rects); }
      } else if (deeper && ground) drawGround(null);
      if (!ground) return;
      let added = 0;
      for (const c of frame.cats) {
        let tr = tracks.get(c.id);
        if (!tr) tracks.set(c.id, tr = { x: null, side: 1 });
        if (c.state !== 'walk' || c.gy == null || c.leaving) { tr.x = null; continue; }   // standing, or leaving/arriving: no prints
        const sc = size.scaleOf(c.id), gap = printGap(sc);
        if (tr.x != null && Math.abs(c.x - tr.x) < gap) continue;           // has not walked a print gap yet: nothing to do
        const y = snowSurfaceY(snow, c.x, c.y);
        if (y == null) { tr.x = null; continue; }
        for (const p of stepTrack(tr, c.x, gap, steps)) { fresh.push({ id: c.id, x: p.x, y: y - (c.snowLift || 0), side: p.side, u: Math.max(1, sc / 2) }); added++; }
      }
      if (added) {
        addPrints(prints, fresh, now());
        fresh.length = 0;
        // Only the new prints are stamped (they are fully dark); the fade timer redraws the rest when a step changes.
        const { g } = context(pawLayer());
        for (let i = prints.length - added; i < prints.length; i++) stamp(g, prints[i], 1);
        startFade();
      }
    },
    // The window changed size or this overlay moved to another place on the desktop: blank canvases and old offsets are redrawn at once.
    resize(o) { if (o) origin = o; if (snow && ground) { drawGround(null); drawPrints(); } },
    dispose() { stopFade(); release(); },
  };
}
