// Santa's sleigh in the Pixel look: a 72 x 24 grid, two layers (the sleigh and its reindeer behind her, the bed's front rail over her paws)
// and two gallop frames for the reindeer. Drawn facing right; `flip` mirrors it. The sheet is built from a few rectangles at load (no picture file).
// Anchor: (AX, AY) is the cell where her feet are, the middle of the deck row; the seat above the deck (columns AX-10 to AX+10, every row above AY) is empty
// in both layers, so a cat of any size drawn between them sits IN the sleigh, not on top of it.
export const W = 72, H = 24, AX = 24, AY = 17;
export const LAYERS = Object.freeze(['back', 'front']);
const COLORS = { o: '#3a1d1d', r: '#c9302c', g: '#e2b04a', b: '#8a5a3a', d: '#5e3b27', t: '#cdb88a', n: '#e4382f', w: '#f4f1ea', s: '#b3201c', k: '#2a2220' };

function grid() {
  const g = Array.from({ length: H }, () => Array(W).fill('.'));
  const put = (x, y, ch) => { if (x >= 0 && x < W && y >= 0 && y < H) g[y][x] = ch; };
  const rect = (x0, y0, x1, y1, ch) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) put(x, y, ch); };
  return { put, rect, rows: () => Object.freeze(g.map(r => r.join(''))) };
}

// One reindeer with its rump at column `x`, the lead one with the red nose. Its legs differ between the two gallop frames.
function deer(d, x, gallop, lead) {
  d.rect(x, 12, x + 7, 15, 'b'); d.rect(x, 16, x + 7, 16, 'd');                      // body and belly shade
  d.rect(x - 1, 12, x - 1, 13, 'd');                                                 // tail
  d.rect(x + 7, 9, x + 9, 12, 'b'); d.rect(x + 9, 10, x + 11, 12, 'b');              // neck and head
  d.put(x + 10, 10, 'k'); d.put(x + 11, lead ? 11 : 12, lead ? 'n' : 'o');           // eye, nose
  d.put(x + 8, 8, 't'); d.put(x + 8, 7, 't'); d.put(x + 7, 6, 't'); d.put(x + 9, 6, 't'); d.put(x + 10, 7, 't');   // antlers
  const legs = gallop
    ? [[x + 6, 17], [x + 7, 18], [x + 8, 17], [x + 1, 17], [x, 18], [x + 1, 19]]      // tucked
    : [[x + 7, 17], [x + 8, 18], [x + 9, 18], [x + 1, 17], [x, 18], [x - 1, 19]];     // stretched
  for (const [lx, ly] of legs) d.put(lx, ly, 'd');
}

function build(layer, gallop) {
  const d = grid();
  if (layer === 'back') {
    // the sleigh: gold deck line, red bed, outlined, a curled runner
    d.rect(0, 17, 40, 17, 'g'); d.put(0, 17, 'o'); d.put(40, 17, 'o');
    d.rect(0, 18, 40, 20, 'r'); d.put(0, 18, 'o'); d.put(0, 19, 'o'); d.put(0, 20, 'o'); d.put(40, 18, 'o'); d.put(40, 19, 'o'); d.put(40, 20, 'o');
    d.rect(1, 21, 39, 21, 'o');
    d.rect(0, 22, 44, 22, 'g'); d.rect(41, 21, 44, 21, 'g'); d.put(44, 20, 'g'); d.put(45, 19, 'g');
    d.rect(0, 11, 1, 16, 'r'); d.put(0, 10, 'o');                                    // the back of the seat
    // Santa and his sack (columns 2 to 12, clear of her seat)
    d.rect(2, 12, 6, 16, 'b'); d.rect(2, 11, 6, 11, 'd');                            // the sack, tied
    d.rect(7, 10, 12, 16, 's'); d.rect(7, 14, 12, 14, 'k');                          // coat and belt
    d.rect(8, 8, 11, 9, 'w'); d.rect(8, 6, 11, 7, 't'); d.put(9, 6, 'k'); d.put(11, 6, 'k'); // beard, face, eyes
    d.rect(8, 4, 11, 5, 'r'); d.put(12, 5, 'w'); d.put(12, 4, 'w'); d.put(12, 3, 'w'); d.rect(7, 5, 7, 5, 'w');   // hat, brim and pompom
    // the rein, then the two reindeer
    d.rect(41, 15, 44, 15, 'k');
    deer(d, 46, gallop, false); deer(d, 58, gallop, true);
    d.rect(54, 14, 57, 14, 'k');
  } else {
    // the front rail: it covers her paws, and nothing above the deck where she sits
    d.rect(4, 17, 36, 17, 'g');
    d.rect(4, 15, 5, 16, 'g'); d.rect(35, 15, 36, 16, 'g');
  }
  return d.rows();
}

export const FRAMES = Object.freeze({
  back: Object.freeze([build('back', 0), build('back', 1)]),
  front: Object.freeze([build('front', 0), build('front', 1)]),
});

// Paint one layer at `px` canvas pixels a cell (the canvas is W * px by H * px). `flip` mirrors it.
export function paintPixelSleigh(ctx, layer, gallop, px, flip = false) {
  const rows = FRAMES[layer][gallop ? 1 : 0];
  ctx.imageSmoothingEnabled = false;
  rows.forEach((row, y) => {
    for (let x = 0; x < W; x++) {
      const ch = row[flip ? W - 1 - x : x];
      if (ch !== '.' && COLORS[ch]) { ctx.fillStyle = COLORS[ch]; ctx.fillRect(x * px, y * px, px, px); }
    }
  });
}

const pixelCache = new Map();
// Free every cached canvas (the sleigh is gone; the next flight repaints at most four).
export function clearPixelSleighCache() { pixelCache.clear(); }
// A canvas (W * px by H * px) holding one layer painted by paintPixelSleigh, cached by its key, so a gallop change is one drawImage, not a repaint.
export function pixelSleigh(layer, gallop, px, flip = false) {
  const key = `${layer}|${gallop ? 1 : 0}|${px}|${flip ? 1 : 0}`;
  let cv = pixelCache.get(key);
  if (!cv) {
    if (pixelCache.size > 24) pixelCache.clear();
    cv = document.createElement('canvas');
    cv.width = W * px; cv.height = H * px;
    paintPixelSleigh(cv.getContext('2d'), layer, gallop, px, !!flip);
    pixelCache.set(key, cv);
  }
  return cv;
}
