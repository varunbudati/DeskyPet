// Falling snow (pure; no DOM). When it snows and how hard (the fall clock, owned by the brain), how many flakes
// there are, where a flake lands, where a flake is at a given time, and when the overlay must stop drawing.
// looks/snowfall.mjs draws.
import { driftHeight, DUST_HEIGHT } from './snow.mjs';
import { GRAPHICS, GRAPHICS_FPS } from './graphics.mjs';

export const FALL_FPS = 8;                 // flakes are redrawn this often, on their own timer (frames arrive at 4/s at rest)
export const LIGHT_FALL_FPS = 6;           // the Pixel look's light fall is redrawn this often (flakes are placed by time, so their speed is unchanged)
export const HEAVY_SECONDS = 120;          // "Let it snow": a heavy fall for this long, in brain time
export const SHOWER_SECONDS = [60, 120];   // one shower lasts this long
export const SHOWER_GAP = [1800, 3600];    // from the end of a shower to the start of the next
export const SHOWER_FIRST = [180, 600];    // from the moment Showers starts to the first shower
export const DEADMAN_S = 8;                // an overlay that has had no frame for this long stops drawing
export const GAP_S = 60;                   // a gap between two clock calls longer than this is paused time (lock, sleep, pause)
export const MELT_S = 0.8;                 // a flake fades out over this long once it has landed

const lerp = ([a, b], r) => a + (b - a) * r;

// The fall clock. level(t, ctx) -> 0 none | 1 light | 2 heavy. `t` is brain time in seconds.
export function createFallClock({ random = Math.random } = {}) {
  let heavyUntil = -Infinity, next = null, showerUntil = null, last = null;
  return {
    level(t, { mode, season, calm } = {}) {
      // Paused, locked or slept time does not count towards a shower: when a long gap swallowed the moment a shower was
      // due to start, the wait is pushed by the gap, so nothing starts the instant the PC wakes; a shower that ended in
      // the gap leaves its whole pause still to come, counted from now.
      const gapped = last != null && t - last > GAP_S;
      if (gapped && next != null && next <= t) next += t - last;
      last = t;
      if (!season || mode === 'off') { next = null; showerUntil = null; return 0; }
      if (calm) return 0;                              // a calm period does not reschedule
      if (t < heavyUntil) return 2;
      if (mode !== 'showers') return 1;
      if (next == null && showerUntil == null) next = t + lerp(SHOWER_FIRST, random());
      for (let guard = 0; guard < 8; guard++) {
        if (showerUntil != null) {
          if (t < showerUntil) return 1;
          next = (gapped ? t : showerUntil) + lerp(SHOWER_GAP, random());
          showerUntil = null;
        }
        if (next != null && t >= next) { showerUntil = next + lerp(SHOWER_SECONDS, random()); next = null; }
        else return 0;
      }
      return 0;
    },
    letItSnow(t) { heavyUntil = t + HEAVY_SECONDS; return heavyUntil; },
  };
}

// Flakes on a display `width` DIP wide: 10 per 1000 (light) or 28 per 1000 (heavy), at least 6, and never more than a 1600 DIP
// screen has (16 and 45): the CPU gate measured that screen, so a wider screen or a second one costs no more per screen.
export const FLAKE_WIDTH_CAP = 1600;
export const flakeCount = (level, width) => (level ? Math.max(6, Math.round({ 1: 10, 2: 28 }[level] * Math.min(width, FLAKE_WIDTH_CAP) / 1000)) : 0);

// The y a flake at global x melts at: inside the drift (half its height), or the dusting on a window top (half its height).
// A surface lying within `minY` of the screen top (a maximized window) is passed over. null: nothing under it.
// `top` and `bottom` are the flake's own display (global y): a surface of a screen above or below it is not its ground.
export function landingY(snow, x, scale, minY = 40, top = 0, bottom = Infinity) {
  if (!snow) return null;
  let best = null;
  const covers = snow.covers || [];
  for (const f of snow.floors || []) {
    if (x < f.x0 || x > f.x1 || f.y < top + minY || f.y > bottom) continue;
    const covered = covers.some(c => c.floor === f.id && x >= c.x0 && x <= c.x1);
    const y = f.y - (covered ? DUST_HEIGHT : driftHeight(scale)) / 2;
    if (best == null || y < best) best = y;
  }
  for (const l of snow.ledges || []) {
    if (x < l.x0 || x > l.x1 || l.y < top + minY || l.y > bottom) continue;
    const y = l.y - DUST_HEIGHT / 2;
    if (best == null || y < best) best = y;
  }
  return best;
}

// A deterministic hash of (i, k) in [0, 1): no Math.random, so every overlay shows the same sky.
function h01(i, k) {
  let n = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  n ^= n >>> 15;
  return (n >>> 0) / 4294967296;
}

// A number from a display's origin: 0 for the main screen's (0, 0), so its snow is what it was.
export const displaySalt = (ox, oy) => (Math.imul(Math.round(ox), 73856093) ^ Math.imul(Math.round(oy), 19349663)) >>> 4;

// Flake `i` at time `t`, written into `out`: { x, y, a, melting, size } in global DIPs (`geom`: w, h = the display,
// ox, oy = its origin, landing(globalX) -> y | null; the display's origin salts the hash, so two screens of one width show different snow). It falls from just above the display, sways, melts where it lands, and starts again.
export function flakeAt(i, t, geom, out) {
  const { w, h, ox, oy } = geom;
  i += displaySalt(ox, oy);
  const bx = ox + h01(i, 0) * w;
  const speed = 40 + h01(i, 1) * 50;
  const amp = 3 + h01(i, 2) * 6, rate = 0.4 + h01(i, 3) * 0.6;
  const size = h01(i, 4) < 0.35 ? 1 : 0;
  const land = geom.landing(bx);
  const L = Math.min(land == null ? oy + h : land, oy + h);
  const top = oy - 8;
  const fall = Math.max(0.1, (L - top) / speed);
  const cycle = fall + MELT_S;
  let tau = (t + h01(i, 5) * cycle) % cycle;
  if (tau < 0) tau += cycle;
  const sway = Math.sin(t * rate + h01(i, 6) * 6.2832) * amp;
  out.x = Math.min(ox + w, Math.max(ox, bx + sway));
  out.size = size;
  if (tau > fall) {
    out.y = L; out.melting = true; out.a = Math.max(0, 1 - (tau - fall) / MELT_S);
  } else {
    out.y = Math.min(L, top + tau * speed); out.melting = false; out.a = 1;
  }
  return out;
}

// How a fall is drawn: the Pixel look's light fall (level 1) is fill-only; a heavy fall keeps its outline; the Photo and 3D
// looks (round flakes) keep theirs. The rate follows the Graphics level: Light is today's (LIGHT_FALL_FPS for the Pixel look's
// light fall, FALL_FPS otherwise), Balanced and Smooth are GRAPHICS_FPS. An unknown level is Light. The outline never depends
// on the level (the setting changes smoothness, not how the snow looks).
// Shared, frozen styles built once: draw() asks on every redraw, so nothing is allocated per frame.
const STYLES = {};
for (const g of GRAPHICS) {
  const rate = g === 'light' ? null : GRAPHICS_FPS[g];
  STYLES[g] = { light: Object.freeze({ fps: rate ?? LIGHT_FALL_FPS, outline: false }), full: Object.freeze({ fps: rate ?? FALL_FPS, outline: true }) };
}
export const fallStyle = (level, look, graphics = 'light') => {
  const st = STYLES[GRAPHICS.includes(graphics) ? graphics : 'light'];
  return look === 'pixel' && level === 1 ? st.light : st.full;
};

// The geometry of one flake's sprite in DIP: `kind`, the image size and the anchor (the pixel of the image that sits on the
// flake's own point: the top-left of the square, the centre of the round flake).
export function flakeSprite(look, big, scale, outline) {
  if (flakeShape(look) === 'square') {
    const s = scale * (1 + big), pad = outline ? 1 : 0;
    return { kind: 'square', w: s + 2 * pad, h: s + 2 * pad, ax: pad, ay: pad };
  }
  const r = 1.1 + 1.4 * big, w = Math.ceil(2 * (r + 0.5));
  return { kind: 'round', w, h: w, ax: w / 2, ay: w / 2 };
}

export const flakeShape = look => (look === 'pixel' ? 'square' : 'round');

// Should the overlay still be drawing flakes? Not when it has had no frame for DEADMAN_S, or the page is hidden.
export const fallAlive = (lastFrameAt, now, hidden) => !hidden && now - lastFrameAt < DEADMAN_S;
