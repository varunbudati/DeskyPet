// The cat bed, pixel and photo looks (the 3D one is in model.mjs). The bed is drawn
// once, not every frame: a 68x26 logical-pixel picture, seen from a little above and
// in front, whose bottom edge sits on the floor line. Two canvases show it: the back
// (everything) behind the cats, and the front (the same picture, only rows CUT and
// below, the near lip of the rim) in front of them, so a cat in the bed has her feet
// inside it. Cats in the bed are drawn BED_RAISE logical pixels higher (logic/bed.mjs).
import { BED_LOGICAL } from '../logic/bed.mjs';
// There is no hit test for the bed: it is never grabbed, clicked or hovered (it is only placed from the tray).

export const BW = BED_LOGICAL, BH = 26;
export const CUT = 17;   // the front canvas shows only the rows from here down

const OUTLINE = '#261a12';
// pixel: wall, rim top (lit), rim top shade, hollow, hollow back edge, stitch
const PX = { wall: '#a9483f', wallShade: '#8c3a37', rim: '#df7c63', rimLit: '#f0a083', hollow: '#6c2f2e', hollowBack: '#843c39', stitch: '#f3bba3' };

// A filled ellipse on whole pixels: every pixel whose centre is inside.
function disc(g, cx, cy, rx, ry, color) {
  g.fillStyle = color;
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    const dy = (y + 0.5 - cy) / ry;
    if (Math.abs(dy) > 1) continue;
    const half = rx * Math.sqrt(1 - dy * dy);
    const x0 = Math.round(cx - half), x1 = Math.round(cx + half);
    if (x1 > x0) g.fillRect(x0, y, x1 - x0, 1);
  }
}
const outlined = (g, cx, cy, rx, ry, color) => { disc(g, cx, cy, rx + 1, ry + 1, OUTLINE); disc(g, cx, cy, rx, ry, color); };

function pixelBed(g) {
  const cx = BW / 2;
  // the side wall, with a darker lower band
  outlined(g, cx, 18, 33, 8, PX.wall);
  disc(g, cx, 20.5, 32, 5.5, PX.wallShade);
  // the rim: a lit ring, lighter toward the back
  outlined(g, cx, 12, 33, 8, PX.rim);
  disc(g, cx, 11, 31, 6.5, PX.rimLit);
  disc(g, cx, 12.5, 30, 7, PX.rim);
  // the hollow, darker where the back rim shades it
  outlined(g, cx, 12, 24, 5, PX.hollowBack);
  disc(g, cx, 13, 23, 4, PX.hollow);
  // stitching along the rim, every few pixels
  g.fillStyle = PX.stitch;
  for (let a = 0.1; a < Math.PI * 2; a += 0.22) {
    const x = Math.round(cx + Math.cos(a) * 28), y = Math.round(12 + Math.sin(a) * 6.8);
    if (Math.sin(a) > -0.2) g.fillRect(x, y, 1, 1);
  }
}

// A soft drawn cushion for the photo look: gradients, a blurred contact shadow, a stitched seam.
function photoBed(g, s) {
  g.save();
  g.scale(s, s);
  const cx = BW / 2;
  const ell = (cy, rx, ry) => { g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); };
  // contact shadow (drawn only in the back canvas' part that no cat covers: below the wall)
  g.save(); g.filter = `blur(${1.6 * s}px)`; g.fillStyle = 'rgba(30,18,16,.30)'; ell(22.8, 32, 3); g.fill(); g.restore();
  // side wall
  let gr = g.createLinearGradient(0, 11, 0, 26);
  gr.addColorStop(0, '#cf9288'); gr.addColorStop(0.55, '#b87a72'); gr.addColorStop(1, '#8f5852');
  g.fillStyle = gr; ell(18, 33, 8); g.fill();
  // rim top
  gr = g.createLinearGradient(0, 4, 0, 20);
  gr.addColorStop(0, '#f6dccf'); gr.addColorStop(0.5, '#ebbfb0'); gr.addColorStop(1, '#d99d90');
  g.fillStyle = gr; ell(12, 33, 8); g.fill();
  g.strokeStyle = 'rgba(120,70,62,.45)'; g.lineWidth = 0.5; ell(12, 33, 8); g.stroke();
  // seam
  g.save(); g.setLineDash([1.6, 1.4]); g.strokeStyle = 'rgba(150,92,82,.55)'; g.lineWidth = 0.55; ell(12.4, 28.5, 6.6); g.stroke(); g.restore();
  // hollow: darker at the back, softer toward the front
  const hr = g.createRadialGradient(cx, 9.5, 2, cx, 12, 25);
  hr.addColorStop(0, '#b9857c'); hr.addColorStop(0.7, '#a26e66'); hr.addColorStop(1, '#8c5a54');
  g.fillStyle = hr; ell(12, 24, 5); g.fill();
  g.strokeStyle = 'rgba(90,50,46,.5)'; g.lineWidth = 0.6; ell(12, 24, 5); g.stroke();
  // a soft light over the back-left of the rim
  const hi = g.createRadialGradient(cx - 14, 6, 0, cx - 14, 6, 16);
  hi.addColorStop(0, 'rgba(255,255,255,.35)'); hi.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hi; ell(12, 33, 8); g.fill();
  g.restore();
}

let logical;   // scratch canvas for the pixel look (BW x BH logical pixels)
export function createBedSprite() {
  const mk = z => {
    const c = Object.assign(document.createElement('canvas'), { className: 'bed' });
    Object.assign(c.style, { position: 'absolute', left: '0', top: '0', zIndex: z, pointerEvents: 'none', willChange: 'transform', display: 'none' });
    c.setAttribute('aria-hidden', 'true');
    return c;
  };
  const back = mk('0'), front = mk('2');
  return { back, front, key: '', look: 'pixel', scale: 3, left: 0, top: 0 };
}

// Paint the bed's picture into `sprite.back` and copy it to `sprite.front`; a no-op when nothing changed.
// For '3d', `paint3d(canvas, scale, dpr)` (model.mjs's drawBed) does the painting.
export function drawBed(sprite, look, scale, dpr, paint3d, salt = 0) {
  const key = `${look}|${scale}|${dpr}|${salt}`;   // salt: the 3D model's generation (a lost GPU context makes a new bed object, so it is painted again)
  if (key === sprite.key) return false;
  sprite.key = key; sprite.look = look; sprite.scale = scale;
  sprite.back.dataset.look = look;   // for the simulator's scenario
  const w = BW * scale * dpr, h = BH * scale * dpr;
  for (const c of [sprite.back, sprite.front]) {
    c.width = w; c.height = h;
    c.style.width = BW * scale + 'px'; c.style.height = BH * scale + 'px';
    c.style.imageRendering = look === 'pixel' ? 'pixelated' : 'auto';
  }
  sprite.front.style.clipPath = `inset(${CUT * scale}px 0 0 0)`;
  const g = sprite.back.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  if (look === 'pixel') {
    if (!logical) { logical = document.createElement('canvas'); logical.width = BW; logical.height = BH; }
    const lg = logical.getContext('2d');
    lg.clearRect(0, 0, BW, BH);
    pixelBed(lg);
    g.imageSmoothingEnabled = false;
    g.drawImage(logical, 0, 0, w, h);
  } else if (look === 'photo') photoBed(g, scale * dpr);
  else paint3d(sprite.back, scale, dpr);
  const f = sprite.front.getContext('2d');
  f.setTransform(1, 0, 0, 1, 0, 0);
  f.clearRect(0, 0, w, h);
  f.drawImage(sprite.back, 0, 0);
  return true;
}
