// Santa's sleigh, drawn: an overlay extra (see extras/index.mjs). It reads frame.santa = { x, y, flip, gallop, phase, display, owner } and moves two
// canvases with CSS only: `santa-back` (z-index 0, behind every cat sprite: the sleigh, Santa, the reindeer) and `santa-front` (z-index 2, the bed's front
// rail over her paws), so the rider sits IN the sleigh. The art is redrawn only when its key (look, scale, device ratio, gallop frame, direction) changes, one drawImage of a cached canvas per layer (no repaint, no canvas realloc),
// the gallop six times a second whatever the frame rate. No shadow (the sleigh is in the air; her own is off while she rides). Both canvases are
// pointer-events none, so the pointer never meets them. Drawn only on the display its `owner` names.
import { SIZE } from '../logic/settings.mjs';
import { SLEIGH_K } from '../logic/santa.mjs';
import { W, H, AX, AY, pixelSleigh, clearPixelSleighCache } from '../looks/santa.mjs';
import { smoothSleigh, clearSmoothSleighCache } from '../looks/santa-smooth.mjs';

// A cat's body is about 36 sleigh-sheet cells wide at the cat's own cell size, and the seat is 21 cells, so the sheet is drawn K times the cat's cell: the seat
// then holds her with Santa behind and the reindeer ahead in plain view (seen in headless screenshots at size M in all three looks).
const K = SLEIGH_K;
const MARGIN = 700;   // DIP: a sleigh further than this outside the overlay is not drawn (it flies in from outside the screen)

// The sleigh sheet's cell in DIP for a look, a size entry (settings.mjs SIZE) and a device ratio: the size's cell times SLEIGH_K; Pixel rounds to whole device pixels.
export function sleighCell(look, size, dpr = 1) {
  const crisp = look === 'pixel', base = crisp ? size.scale : size.photo * 3;
  return crisp ? Math.max(1, Math.round(base * K * dpr)) / dpr : base * K;
}

export function create({ stage, setStyle }) {
  const make = cls => {
    const cv = document.createElement('canvas');
    cv.className = cls;
    cv.style.position = 'absolute'; cv.style.left = '0'; cv.style.top = '0';
    cv.style.pointerEvents = 'none'; cv.style.willChange = 'transform'; cv.style.display = 'none';
    cv.setAttribute('aria-hidden', 'true');
    return cv;
  };
  const back = make('santa-back'), front = make('santa-front');
  back.style.zIndex = '0'; front.style.zIndex = '2';   // the cat sprites are 1 (overlay.css): the sleigh behind her, the rail in front
  stage.append(back, front);
  const layers = [['back', back, back.getContext('2d')], ['front', front, front.getContext('2d')]];
  let key = '';
  const hide = () => { setStyle(back, 'display', 'none'); setStyle(front, 'display', 'none'); };
  // No sleigh any more: give the art back (the cached canvases and the two visible ones), so a few flights a year do not hold megabytes until the app
  // restarts. Runs every frame without a sleigh, so it is a single comparison once there is nothing to free; the next flight repaints (at most four paints).
  let holding = false;
  const free = () => {
    if (!holding) return;
    holding = false; key = '';
    clearPixelSleighCache(); clearSmoothSleighCache();
    for (const cv of [back, front]) { cv.width = 0; cv.height = 0; }
  };

  return {
    draw(frame, { origin, settings, dpr = 1 }) {
      const s = frame.santa;
      if (!s) { hide(); free(); return; }
      const x = s.x - origin.x, y = s.y - origin.y;
      if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return hide();
      if (s.owner && (s.owner.x !== origin.x || s.owner.y !== origin.y)) return hide();   // another display's overlay draws it
      const look = settings.look, size = SIZE[settings.size] || SIZE.M, crisp = look === 'pixel';
      const scale = sleighCell(look, size, dpr);   // Pixel: whole device pixels a cell
      const k = `${look}|${scale}|${dpr}|${s.gallop}|${s.flip}`;
      if (k !== key) {
        key = k; holding = true;
        for (const [name, cv, g] of layers) {
          if (crisp) {
            const px = Math.max(1, Math.round(scale * dpr));
            const src = pixelSleigh(name, s.gallop, px, s.flip);
            if (cv.width !== src.width || cv.height !== src.height) { cv.width = src.width; cv.height = src.height; } else g.clearRect(0, 0, cv.width, cv.height);
            g.drawImage(src, 0, 0);
            cv.style.imageRendering = 'pixelated';
          } else {
            const src = smoothSleigh(name, s.gallop, scale, dpr, s.flip);
            if (cv.width !== src.width || cv.height !== src.height) { cv.width = src.width; cv.height = src.height; } else g.clearRect(0, 0, cv.width, cv.height);
            g.drawImage(src, 0, 0);
            cv.style.imageRendering = 'auto';
          }
          cv.style.width = W * scale + 'px'; cv.style.height = H * scale + 'px';
        }
      }
      // Her feet are in the middle of the deck row; the seat point (x, y) is where they stand.
      const left = Math.round(x - (s.flip ? W - AX : AX) * scale), top = Math.round(y - (AY + 0.5) * scale);
      for (const cv of [back, front]) { setStyle(cv, 'display', ''); setStyle(cv, 'transform', `translate(${left}px,${top}px)`); }
    },
    dispose() { back.remove(); front.remove(); },
  };
}
