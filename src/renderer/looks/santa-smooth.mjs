// Santa's sleigh for the Photo and 3D looks: drawn in code with Canvas 2D paths and gradients (no picture file), on the same 72 x 24 grid as the
// pixel sheet (looks/santa.mjs), so it sits at the same place and size: her feet at (AX, AY). Two layers (back, front) and two gallop frames,
// each drawn once per (layer, gallop, scale, device ratio, mirroring) into an offscreen canvas that is kept; the overlay only blits it.
import { W, H } from './santa.mjs';

const OUTLINE = '#3a1d1d', RED_HI = '#dc4a40', RED_LO = '#a6241f', GOLD_HI = '#f1cc6e', GOLD_LO = '#c98f2c', FUR_HI = '#a06c46', FUR_LO = '#6e4630';
const ANTLER = '#cdb88a', NOSE = '#e4382f', COAT = '#b3201c', WHITE = '#f4f1ea', SKIN = '#e9c7a0', REIN = '#2a2220';

function grad(c, x0, y0, x1, y1, a, b) { const g = c.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; }
function ellipse(c, cx, cy, rx, ry, rot = 0) { c.beginPath(); c.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2); }

function deer(c, x, gallop, lead) {
  c.strokeStyle = FUR_LO; c.lineWidth = 0.7; c.lineCap = 'round';
  const legs = gallop ? [[6, 17, 7.5, 18.4], [1, 17, 0.5, 19], [7, 17, 5.5, 18.6], [2, 17, 3.2, 18.8]] : [[6.5, 16.6, 9.2, 18.2], [1, 16.6, -1.2, 19], [7, 16.6, 8.2, 19], [2, 16.6, 0.6, 18.2]];
  for (const [a, b, e, f] of legs) { c.beginPath(); c.moveTo(x + a, b); c.lineTo(x + e, f); c.stroke(); }
  c.strokeStyle = ANTLER; c.lineWidth = 0.45;
  c.beginPath(); c.moveTo(x + 8.6, 9.2); c.lineTo(x + 8.2, 6.2); c.moveTo(x + 8.2, 7.4); c.lineTo(x + 6.8, 5.8); c.moveTo(x + 8.4, 6.6); c.lineTo(x + 9.8, 5.6); c.stroke();
  ellipse(c, x + 4, 14.2, 4.3, 2.7, 0); c.fillStyle = grad(c, 0, 11.5, 0, 16.8, FUR_HI, FUR_LO); c.fill(); c.strokeStyle = OUTLINE; c.lineWidth = 0.28; c.stroke();
  c.beginPath(); c.moveTo(x + 6.4, 13); c.lineTo(x + 8.4, 9.4); c.lineTo(x + 9.6, 10.2); c.lineTo(x + 8.4, 14); c.closePath(); c.fillStyle = FUR_HI; c.fill();
  ellipse(c, x + 9.8, 10.5, 1.7, 1.2, 0.3); c.fillStyle = FUR_HI; c.fill(); c.strokeStyle = OUTLINE; c.lineWidth = 0.25; c.stroke();
  ellipse(c, x + 11.2, 11.0, 0.55, 0.5); c.fillStyle = lead ? NOSE : OUTLINE; c.fill();
  ellipse(c, x + 10.1, 10.1, 0.22, 0.22); c.fillStyle = REIN; c.fill();
}

// Draw one layer into a context sized (W * px) x (H * px). `flip` mirrors it.
export function drawSmoothSleigh(c, layer, gallop, px, flip = false) {
  c.save();
  if (flip) { c.translate(W * px, 0); c.scale(-1, 1); }
  c.scale(px, px);
  c.lineJoin = 'round'; c.lineCap = 'round';
  if (layer === 'back') {
    // the sleigh bed, a curled runner
    c.beginPath(); c.moveTo(0.2, 17.2); c.lineTo(40.4, 17.2); c.lineTo(39.4, 21.4); c.quadraticCurveTo(20, 22.3, 1.4, 21.4); c.closePath();
    c.fillStyle = grad(c, 0, 17, 0, 22, RED_HI, RED_LO); c.fill(); c.strokeStyle = OUTLINE; c.lineWidth = 0.3; c.stroke();
    c.strokeStyle = grad(c, 0, 22, 0, 23, GOLD_HI, GOLD_LO); c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(0.4, 22.4); c.lineTo(41, 22.4); c.quadraticCurveTo(46, 22.2, 45.4, 18.8); c.stroke();
    c.strokeStyle = GOLD_HI; c.lineWidth = 0.55; c.beginPath(); c.moveTo(0.4, 17.3); c.lineTo(40.3, 17.3); c.stroke();
    c.beginPath(); c.moveTo(0.4, 17.2); c.quadraticCurveTo(-0.6, 12, 1.4, 10.6); c.lineTo(1.8, 17.2); c.fillStyle = RED_LO; c.fill();   // the seat's back
    // the sack and Santa
    ellipse(c, 4.4, 14.2, 2.6, 2.8); c.fillStyle = grad(c, 0, 11.4, 0, 17, FUR_HI, FUR_LO); c.fill(); c.strokeStyle = OUTLINE; c.lineWidth = 0.28; c.stroke();
    ellipse(c, 9.6, 13.8, 3.2, 3.4); c.fillStyle = grad(c, 0, 10.4, 0, 17, RED_HI, COAT); c.fill(); c.stroke();
    c.fillStyle = REIN; c.fillRect(6.5, 13.7, 6.2, 0.7);
    ellipse(c, 9.6, 7.4, 1.8, 1.7); c.fillStyle = SKIN; c.fill(); c.stroke();
    c.beginPath(); c.moveTo(7.8, 8); c.quadraticCurveTo(9.6, 11.4, 11.4, 8); c.quadraticCurveTo(9.6, 8.8, 7.8, 8); c.fillStyle = WHITE; c.fill();
    c.beginPath(); c.moveTo(7.7, 6.6); c.quadraticCurveTo(9.6, 2.6, 11.6, 6.6); c.closePath(); c.fillStyle = RED_HI; c.fill(); c.stroke();
    ellipse(c, 12.4, 4.6, 0.7, 0.7); c.fillStyle = WHITE; c.fill();
    c.fillStyle = REIN; c.fillRect(8.8, 7, 0.4, 0.4); c.fillRect(10.2, 7, 0.4, 0.4);
    // the reins and the two reindeer
    c.strokeStyle = REIN; c.lineWidth = 0.25;
    c.beginPath(); c.moveTo(40.8, 15.4); c.quadraticCurveTo(43, 15.8, 46.6, 14.6); c.moveTo(54, 14.2); c.lineTo(58.4, 14.2); c.stroke();
    deer(c, 46, gallop, false); deer(c, 58, gallop, true);
  } else {
    // the front rail over her paws
    c.strokeStyle = grad(c, 0, 16.4, 0, 17.6, GOLD_HI, GOLD_LO); c.lineWidth = 0.9;
    c.beginPath(); c.moveTo(4, 17.1); c.lineTo(36.4, 17.1); c.stroke();
    c.beginPath(); c.moveTo(4.4, 17.1); c.quadraticCurveTo(3.6, 15.2, 5.2, 15.2); c.moveTo(36, 17.1); c.quadraticCurveTo(36.8, 15.2, 35.2, 15.2); c.stroke();
  }
  c.restore();
}

const cache = new Map();
// Free every cached canvas (the sleigh is gone; the next flight repaints at most four).
export function clearSmoothSleighCache() { cache.clear(); }
// A canvas with one layer drawn at `scale` CSS px a cell and `dpr` device pixels a CSS px, cached by its key.
export function smoothSleigh(layer, gallop, scale, dpr, flip) {
  const key = `${layer}|${gallop ? 1 : 0}|${scale}|${dpr}|${flip ? 1 : 0}`;
  let cv = cache.get(key);
  if (!cv) {
    if (cache.size > 24) cache.clear();
    const px = scale * dpr;
    cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(W * px)); cv.height = Math.max(1, Math.round(H * px));
    drawSmoothSleigh(cv.getContext('2d'), layer, gallop ? 1 : 0, px, !!flip);
    cache.set(key, cv);
  }
  return cv;
}
