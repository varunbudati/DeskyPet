// Falling snow, the third winter layer: flakes on one canvas per overlay, behind the cats, never taking a click. The canvas
// and its timer exist only while it is snowing (level above 0); out of season, Off, paused, hidden and away nothing exists.
// The flakes are redrawn by their own timer at the Graphics level's rate (fallStyle: Light 8, or 6 for the Pixel look's light fall; Balanced 15; Smooth 24), not per frame and not by
// requestAnimationFrame; each flake is one drawImage of a pre-rendered sprite. Stops: the brain says level 0 (a shower ends, Reduce motion, on battery: the flakes freeze and
// fade out over FADE_MS) or sends no surfaces / the overlay's dead-man (no frame for 8 s, or the page hidden): removed at once.
import { context } from './snow.mjs';
import { fallStyle, flakeCount, landingY, flakeAt, flakeShape, flakeSprite, fallAlive } from '../logic/snowfall.mjs';

const FADE_MS = 1200;
const FILL = '#ffffff', OUTLINE = 'rgba(86,114,158,.55)';
// The Pixel look's light flake has no outline, so its fill must read on a white window and on a dark desktop alone: a pale
// sky blue (contrast about 1.6 on white, about 10 on a near-black desktop), where white would vanish on a light window.
const LIGHT_FILL = '#b4cfee';

export function createFall(stage) {
  let canvas = null, timer = null, fadeTimer = null;
  let level = 0, count = 0, fps = 0, surfaces = null, origin = { x: 0, y: 0 }, scale = 3, look = 'pixel', graphics = 'light', lastFrameAt = 0, frames = 0;
  const list = [], out = {}, sprites = new Map();   // list: the last drawn flakes (objects reused); out: scratch
  const now = () => performance.now() / 1000;

  function make() {
    const c = document.createElement('canvas');
    c.className = 'snow-fall';
    c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:0';
    // above the drift and the prints (snow-layer canvases), below every cat
    let before = stage.firstChild;
    while (before && before.classList && before.classList.contains('snow-layer')) before = before.nextSibling;
    stage.insertBefore(c, before);
    return c;
  }
  function clearFade() { if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; } }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function hardStop() {
    stopTimer(); clearFade();
    canvas?.remove(); canvas = null; count = 0; list.length = 0; sprites.clear(); frames = 0;
  }
  // The shower is over but the surfaces are still held: freeze what is drawn and let it fade.
  function softStop() {
    if (!canvas || fadeTimer) return;
    stopTimer();
    canvas.style.transition = `opacity ${FADE_MS}ms linear`;
    canvas.style.opacity = '0';
    fadeTimer = setTimeout(hardStop, FADE_MS + 50);
  }
  function start() {
    if (!canvas) canvas = make();
    if (fadeTimer) { clearFade(); canvas.style.transition = ''; canvas.style.opacity = '1'; }
    const want = fallStyle(level, look, graphics).fps;
    if (timer && want !== fps) stopTimer();   // the level or the look changed the rate
    if (!timer) { fps = want; timer = setInterval(draw, 1000 / fps); draw(); }
  }

  // One pre-rendered image per flake size (small, big), cached per look, scale, pixel ratio and outline (at most a few small
  // canvases, dropped with the flake canvas). Built from flakeSprite()'s geometry.
  function spriteSet(outline) {
    const dpr = window.devicePixelRatio || 1, key = `${look}|${scale}|${dpr}|${outline}`;
    let set = sprites.get(key);
    if (set) return set;
    set = [0, 1].map(big => {
      const m = flakeSprite(look, big, scale, outline), c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil(m.w * dpr)); c.height = Math.max(1, Math.ceil(m.h * dpr));
      const g = c.getContext('2d'); g.setTransform(c.width / m.w, 0, 0, c.height / m.h, 0, 0);   // the drawing fills the device-pixel canvas exactly, so the flake keeps its true size and anchor at 125% and 150% (it is still drawn at its CSS size under the dpr transform)
      if (m.kind === 'square') {
        const s = m.w - 2 * m.ax;
        if (outline) { g.fillStyle = OUTLINE; g.fillRect(0, 0, m.w, m.h); }
        g.fillStyle = outline ? FILL : LIGHT_FILL; g.fillRect(m.ax, m.ay, s, s);
      } else {
        g.beginPath(); g.arc(m.ax, m.ay, 1.1 + 1.4 * big, 0, 6.2832);
        g.fillStyle = FILL; g.fill(); g.strokeStyle = OUTLINE; g.lineWidth = 0.8; g.stroke();
      }
      return { img: c, m };
    });
    sprites.set(key, set);
    return set;
  }

  function draw() {
    if (!canvas) { stopTimer(); return; }
    if (!fallAlive(lastFrameAt, now(), document.hidden) || level === 0) { hardStop(); return; }
    const { g } = context(canvas);
    g.clearRect(0, 0, innerWidth, innerHeight);
    const n = flakeCount(level, innerWidth), t = performance.now() / 1000;
    // Only this display's own surfaces are its ground (a screen above or below has its own floor).
    const geom = { w: innerWidth, h: innerHeight, ox: origin.x, oy: origin.y, landing: x => landingY(surfaces, x, scale, 40, origin.y, origin.y + innerHeight) };
    const square = flakeShape(look) === 'square', set = spriteSet(fallStyle(level, look, graphics).outline);
    let alpha = -1;
    for (let i = 0; i < n; i++) {
      flakeAt(i, t, geom, out);
      const rec = list[i] || (list[i] = { x: 0, y: 0, a: 0, melting: false });
      rec.x = out.x; rec.y = out.y; rec.a = out.a; rec.melting = out.melting;
      if (out.a <= 0) continue;
      const sp = set[out.size], x = out.x - origin.x, y = out.y - origin.y;
      const dx = square ? Math.round(x / scale) * scale : x, dy = square ? Math.round(y / scale) * scale : y;
      if (out.a !== alpha) { g.globalAlpha = out.a; alpha = out.a; }
      g.drawImage(sp.img, dx - sp.m.ax, dy - sp.m.ay, sp.m.w, sp.m.h);
    }
    g.globalAlpha = 1;
    list.length = n; count = n; frames++;
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) hardStop(); });

  return {
    // Called with every frame (after snow.update): `held` is the last surfaces sent (an object with `fall`, or null).
    update(frame, o, size, lk, held, gfx = 'light') {
      lastFrameAt = now(); origin = o; scale = size.scale; look = lk; graphics = gfx; surfaces = held || null;
      const want = held?.fall ?? 0;
      if (!held) { level = 0; hardStop(); return; }
      if (want > 0 && !document.hidden) { level = want; start(); }
      else { level = 0; softStop(); }
    },
    resize(o) { if (o) origin = o; if (canvas && timer) draw(); },
    dispose() { hardStop(); },
    get level() { return level; },
    get count() { return count; },
    get fps() { return timer ? fps : 0; },
    get frames() { return frames; },
    get canvas() { return canvas; },
    flakes() { return list; },
  };
}
