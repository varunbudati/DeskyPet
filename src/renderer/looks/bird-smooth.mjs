// The smoother bird for the Photo and 3D looks: a sparrow drawn in code (Canvas 2D paths and gradients, no picture file),
// four frames (stand, peck, flap A, flap B) on the same 13 x 10 grid as the pixel sparrow, so it sits at the same place and size.
// Each frame is drawn once per size into an offscreen canvas and kept (cached per frame, scale, device ratio and mirroring), then
// the overlay only blits it. 3D shows it as the same flat sprite with a soft shadow (no model). `flip` mirrors it (it is drawn facing right).
// Switch it off (the scaled pixel sprite instead) with SMOOTH_BIRD in looks/bird.mjs.
import { W, H } from './bird.mjs';

const OUTLINE = '#3a2b26', BODY_HI = '#bd8a5b', BODY_LO = '#8c5a38', WING_HI = '#7a4e33', WING_LO = '#563422', BELLY_HI = '#f4ecd6', BELLY_LO = '#d9cba9';
const BEAK = '#eaa23a', EYE = '#16110f', LEG = '#c98a3f';

// Where each frame puts the parts, on the 13 x 10 grid. `lean` tilts body, head and tail about the feet (radians, forward = down).
const POSES = {
  stand: { lean: 0, wing: 'fold', legs: true },
  peck: { lean: 0.42, wing: 'fold', legs: true, dx: -0.8 },
  flapA: { lean: -0.12, wing: 'up', legs: false, dy: -0.8 },
  flapB: { lean: 0.1, wing: 'down', legs: false, dy: -1.2 },
};
export const SMOOTH_FRAMES = Object.freeze(Object.keys(POSES));

function ellipse(c, cx, cy, rx, ry, rot = 0) { c.beginPath(); c.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2); }
function poly(c, pts) { c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]); c.closePath(); }
function grad(c, x0, y0, x1, y1, a, b) { const g = c.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; }

// Draw one frame into a context sized (W * px) x (H * px). `flip` mirrors it.
export function drawSmoothBird(c, name, px, flip = false) {
  const P = POSES[name] || POSES.stand;
  c.save();
  if (flip) { c.translate(W * px, 0); c.scale(-1, 1); }
  c.scale(px, px);
  c.lineJoin = 'round'; c.lineCap = 'round';
  const dx = P.dx || 0, dy = P.dy || 0;   // positions below are for the upright bird; the group transform leans and shifts them

  // legs: two thin lines to little feet, drawn upright (the lean is about them)
  if (P.legs) {
    c.strokeStyle = LEG; c.lineWidth = 0.42;
    for (const x of [5.4, 7.0]) { c.beginPath(); c.moveTo(x, 8.2); c.lineTo(x, 9.55); c.lineTo(x + 0.55, 9.55); c.stroke(); }
  }

  c.save();
  c.translate(6.2 + dx, 8.4 + dy); c.rotate(P.lean); c.translate(-6.2, -8.4);   // the body group, tilted about the feet

  // far wing (behind the body), only in flight
  if (P.wing !== 'fold') wing(c, P.wing, true);

  // tail: a short fan behind the body
  poly(c, [[3.4, 5.6], [0.7, 6.5], [0.5, 7.5], [1.4, 7.9], [3.9, 7.0]]);
  c.fillStyle = grad(c, 0.5, 6, 3.5, 7.5, WING_HI, WING_LO); c.fill();
  c.strokeStyle = OUTLINE; c.lineWidth = 0.28; c.stroke();

  // body
  ellipse(c, 6.3, 6.1, 3.55, 2.55, -0.1);
  c.fillStyle = grad(c, 6, 3.6, 6.8, 8.6, BODY_HI, BODY_LO); c.fill();
  c.strokeStyle = OUTLINE; c.lineWidth = 0.3; c.stroke();
  // belly
  ellipse(c, 7.3, 6.9, 2.35, 1.45, -0.18);
  c.fillStyle = grad(c, 7.3, 5.6, 7.3, 8.4, BELLY_HI, BELLY_LO); c.fill();

  // head
  c.beginPath(); c.arc(9.0, 3.7, 1.85, 0, Math.PI * 2);
  c.fillStyle = grad(c, 8, 1.8, 9.8, 5.6, BODY_HI, BODY_LO); c.fill();
  c.strokeStyle = OUTLINE; c.lineWidth = 0.3; c.stroke();
  // cheek patch
  ellipse(c, 9.0, 4.35, 1.05, 0.7, 0.1); c.fillStyle = BELLY_HI; c.fill();
  // beak
  poly(c, [[10.5, 3.2], [12.1, 3.95], [10.5, 4.5]]);
  c.fillStyle = BEAK; c.fill(); c.strokeStyle = OUTLINE; c.lineWidth = 0.2; c.stroke();
  // eye with a glint
  c.beginPath(); c.arc(9.55, 3.35, 0.42, 0, Math.PI * 2); c.fillStyle = EYE; c.fill();
  c.beginPath(); c.arc(9.7, 3.2, 0.14, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill();

  // near wing
  if (P.wing === 'fold') {
    ellipse(c, 5.4, 5.7, 2.45, 1.35, 0.18);
    c.fillStyle = grad(c, 4, 4.4, 6, 7, WING_HI, WING_LO); c.fill();
    c.strokeStyle = OUTLINE; c.lineWidth = 0.26; c.stroke();
    c.strokeStyle = 'rgba(234,223,196,.55)'; c.lineWidth = 0.22;   // a pale wing bar
    c.beginPath(); c.moveTo(4.3, 5.1); c.quadraticCurveTo(5.2, 4.6, 6.3, 5.0); c.stroke();
  } else wing(c, P.wing, false);

  c.restore();
  c.restore();
}

// A raised or lowered wing: a leaf from the shoulder out and back. `far` is the wing behind the body (smaller, darker).
function wing(c, kind, far) {
  const k = far ? 0.8 : 1, up = kind === 'up';
  const sx = far ? 6.9 : 5.9, sy = 5.0;                 // the shoulder
  const tx = (far ? 4.4 : 2.6), ty = up ? (far ? 1.3 : 0.9) : (far ? 8.3 : 9.0);   // the tip, up-back or down-back
  c.beginPath();
  c.moveTo(sx, sy);
  c.quadraticCurveTo(sx - 0.6 * k, up ? 2.4 : 7.2, tx, ty);
  c.quadraticCurveTo(up ? 6.2 : 6.0, up ? 3.3 : 6.9, sx + 1.4, sy + 0.6);
  c.closePath();
  c.fillStyle = far ? grad(c, tx, ty, sx, sy, WING_LO, WING_HI) : grad(c, tx, ty, sx, sy, WING_HI, BODY_LO);
  c.fill();
  c.strokeStyle = OUTLINE; c.lineWidth = 0.26; c.stroke();
}

/* ---------- the cache ---------- */
const cache = new Map();
const CACHE_MAX = 48;
const defaultMake = (w, h) => (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));

// The canvas holding frame `name` at `scale` (grid cells in CSS px) and device ratio `dpr`, drawn once and kept.
export function smoothBird(name, scale, dpr = 1, flip = false, make = defaultMake) {
  const px = Math.max(0.5, scale * dpr), key = `${name}|${px.toFixed(3)}|${flip}`;
  let cv = cache.get(key);
  if (cv) return cv;
  cv = make(Math.max(1, Math.round(W * px)), Math.max(1, Math.round(H * px)));
  drawSmoothBird(cv.getContext('2d'), name, px, flip);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, cv);
  return cv;
}
export const clearSmoothCache = () => cache.clear();
