// The shooting star, drawn in code. The picture is a horizontal strip with the bright head at its RIGHT end and a fading tail to the left; the
// extra rotates it to the direction of travel. Pixel look: a 55 x 3 grid of crisp squares (paintPixelStar, `px` device pixels a square,
// so the strip is STAR_TAIL wide at 4 px a square). Photo and 3D: a smooth tapered streak with a soft glow and a small four-point sparkle (paintSmoothStar).
export const STAR_TAIL = 220;       // width of the strip at 4 px a square (CSS px)
export const STAR_H = 12;           // its height (3 squares)
const COLS = 55, ROWS = 3;

export function paintPixelStar(g, px) {
  const sq = (x, y, c, a = 1) => { g.globalAlpha = a; g.fillStyle = c; g.fillRect(x * px, y * px, px, px); };
  // the tail: 20 steps back from the head along the middle row, fading, with a thinner second row near the head
  for (let i = 20; i >= 1; i--) {
    const x = COLS - 1 - Math.round(i * 2.5), a = Math.max(0.05, 0.9 * (1 - i / 21));
    sq(x, 1, '#dfe9ff', a);
    if (i <= 8 && i % 2 === 0) { sq(x + 1, 0, '#c9d8ff', a * 0.6); sq(x + 1, 2, '#c9d8ff', a * 0.6); }
  }
  // the head: a bright square with a dim cross
  sq(COLS - 2, 1, '#fff6c8', 0.9); sq(COLS - 1, 0, '#ffffff', 0.55); sq(COLS - 1, 2, '#ffffff', 0.55);
  sq(COLS - 1, 1, '#fffbe6', 1);
  g.globalAlpha = 1;
}

export function paintSmoothStar(g, scale) {
  const s = scale, w = STAR_TAIL * s, h = STAR_H * s, cy = h / 2;
  const grad = g.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0)'); grad.addColorStop(0.66, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0.95)');
  g.fillStyle = grad;
  g.beginPath(); g.moveTo(0, cy); g.lineTo(w - 3 * s, cy - 1.6 * s); g.lineTo(w - 3 * s, cy + 1.6 * s); g.closePath(); g.fill();
  const glow = g.createRadialGradient(w - 3 * s, cy, 0, w - 3 * s, cy, 5 * s);
  glow.addColorStop(0, 'rgba(255,251,230,0.9)'); glow.addColorStop(1, 'rgba(255,251,230,0)');
  g.fillStyle = glow; g.beginPath(); g.arc(w - 3 * s, cy, 5 * s, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff';   // the four-point sparkle
  g.beginPath(); g.moveTo(w - 3 * s, cy - 3.6 * s); g.lineTo(w - 2.3 * s, cy); g.lineTo(w - 3 * s, cy + 3.6 * s); g.lineTo(w - 3.7 * s, cy); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(w - 6.4 * s, cy); g.lineTo(w - 3 * s, cy - 0.7 * s); g.lineTo(w, cy); g.lineTo(w - 3 * s, cy + 0.7 * s); g.closePath(); g.fill();
}
