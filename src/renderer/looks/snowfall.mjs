// Falling snow, the third winter layer: flakes on one canvas per overlay, behind the cats, never taking a click. The canvas
// and its timer exist only while it is snowing (level above 0); out of season, Off, paused, hidden and away nothing exists.
// The flakes are redrawn by their own timer at FALL_FPS, or LIGHT_FALL_FPS for the Pixel look's light fall (frames arrive at 4 a second at rest), not per frame and not by
// requestAnimationFrame. Stops: the brain says level 0 (a shower ends, Reduce motion, on battery: the flakes freeze and
// fade out over FADE_MS) or sends no surfaces / the overlay's dead-man (no frame for 8 s, or the page hidden): removed at once.
import { context } from './snow.mjs';
import { fallStyle, flakeCount, landingY, flakeAt, flakeShape, fallAlive } from '../logic/snowfall.mjs';

const FADE_MS = 1200;
const FILL = '#ffffff', OUTLINE = 'rgba(86,114,158,.55)';
// The Pixel look's light flake has no outline, so its fill must read on a white window and on a dark desktop alone: a pale
// sky blue (contrast about 1.7 on white, about 10 on a near-black desktop), where white would vanish on a light window.
const LIGHT_FILL = '#b4cfee';

export function createFall(stage) {
  let canvas = null, timer = null, fadeTimer = null;
  let level = 0, count = 0, fps = 0, surfaces = null, origin = { x: 0, y: 0 }, scale = 3, look = 'pixel', lastFrameAt = 0;
  const list = [], out = {};   // list: the last drawn flakes (objects reused); out: scratch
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
    canvas?.remove(); canvas = null; count = 0; list.length = 0;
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
    const want = fallStyle(level, look).fps;
    if (timer && want !== fps) stopTimer();   // the level or the look changed the rate
    if (!timer) { fps = want; timer = setInterval(draw, 1000 / fps); draw(); }
  }

  // The pixel look's flakes, batched: the opaque ones are one outline path and one fill path (a canvas call per flake is what
  // costs); the few melting ones, each at its own alpha, are drawn one by one.
  function squares(g, n, outline) {
    const fill = outline ? FILL : LIGHT_FILL;
    g.globalAlpha = 1;
    if (outline) {
      g.beginPath();
      for (let i = 0; i < n; i++) { const r = list[i]; if (r.a >= 1) g.rect(r.px - 1, r.py - 1, r.s + 2, r.s + 2); }
      g.fillStyle = OUTLINE; g.fill();
    }
    g.beginPath();
    for (let i = 0; i < n; i++) { const r = list[i]; if (r.a >= 1) g.rect(r.px, r.py, r.s, r.s); }
    g.fillStyle = fill; g.fill();
    for (let i = 0; i < n; i++) {
      const r = list[i];
      if (r.a <= 0 || r.a >= 1) continue;
      g.globalAlpha = r.a;
      if (outline) { g.fillStyle = OUTLINE; g.fillRect(r.px - 1, r.py - 1, r.s + 2, r.s + 2); }
      g.fillStyle = fill; g.fillRect(r.px, r.py, r.s, r.s);
    }
  }

  function draw() {
    if (!canvas) { stopTimer(); return; }
    if (!fallAlive(lastFrameAt, now(), document.hidden) || level === 0) { hardStop(); return; }
    const { g } = context(canvas);
    g.clearRect(0, 0, innerWidth, innerHeight);
    const n = flakeCount(level, innerWidth), t = performance.now() / 1000;
    // Only this display's own surfaces are its ground (a screen above or below has its own floor).
    const geom = { w: innerWidth, h: innerHeight, ox: origin.x, oy: origin.y, landing: x => landingY(surfaces, x, scale, 40, origin.y, origin.y + innerHeight) };
    const square = flakeShape(look) === 'square';
    g.strokeStyle = OUTLINE; g.lineWidth = 0.8;
    for (let i = 0; i < n; i++) {
      flakeAt(i, t, geom, out);
      const rec = list[i] || (list[i] = { x: 0, y: 0, a: 0, melting: false, px: 0, py: 0, s: 0 });
      rec.x = out.x; rec.y = out.y; rec.a = out.a; rec.melting = out.melting;
      if (out.a <= 0) continue;
      const x = out.x - origin.x, y = out.y - origin.y;
      if (square) { rec.s = scale * (1 + out.size); rec.px = Math.round(x / scale) * scale; rec.py = Math.round(y / scale) * scale; continue; }
      g.globalAlpha = out.a;
      g.beginPath(); g.arc(x, y, 1.1 + 1.4 * out.size, 0, 6.2832);
      g.fillStyle = FILL; g.fill(); g.stroke();
    }
    if (square) squares(g, n, fallStyle(level, look).outline);
    g.globalAlpha = 1;
    list.length = n; count = n;
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) hardStop(); });

  return {
    // Called with every frame (after snow.update): `held` is the last surfaces sent (an object with `fall`, or null).
    update(frame, o, size, lk, held) {
      lastFrameAt = now(); origin = o; scale = size.scale; look = lk; surfaces = held || null;
      const want = held?.fall ?? 0;
      if (!held) { level = 0; hardStop(); return; }
      if (want > 0 && !document.hidden) { level = want; start(); }
      else { level = 0; softStop(); }
    },
    resize(o) { if (o) origin = o; if (canvas && timer) draw(); },
    dispose() { hardStop(); },
    get level() { return level; },
    get count() { return count; },
    get canvas() { return canvas; },
    flakes() { return list; },
  };
}
