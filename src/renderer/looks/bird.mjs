// The bird visitor's pixel sparrow: 13 x 10, four frames (stand, peck, flap A, flap B). The Pixel look draws it crisp at the cats'
// pixel scale. Photo and 3D draw the smoother bird in code instead (looks/bird-smooth.mjs), unless SMOOTH_BIRD is off: then they
// show this sprite scaled with a soft edge (the fallback if the drawn bird is not liked).
export const W = 13, H = 10;
export const SMOOTH_BIRD = true;
const COLORS = { o: '#3a2b26', b: '#a9744b', d: '#6e4630', c: '#eadfc4', y: '#eaa23a', e: '#16110f', l: '#c98a3f' };

export const FRAMES = {
  stand: [
    '.............',
    '......ooo....',
    '.....obbbo...',
    '.....obbebyy.',
    '..o..obbbbo..',
    '.odo.obcccco.',
    '.oddobbbccco.',
    '..oddbbbcco..',
    '...oddbbbo...',
    '.....l..l....',
  ],
  peck: [
    '.............',
    '.............',
    '.............',
    '..o..........',
    '.odo....ooo..',
    '.oddobbbobbo.',
    '..oddbbbbebyy',
    '...oddbcccbby',
    '....oddbbbo..',
    '.....l..l....',
  ],
  flapA: [
    '.............',
    '.d.........d.',
    '.dd.......dd.',
    '..dd.ooo.dd..',
    '...ddobbbdd..',
    '....dobebyy..',
    '.....obccco..',
    '......occo...',
    '.......oo....',
    '.............',
  ],
  flapB: [
    '.............',
    '.............',
    '......ooo....',
    '.....obbebyy.',
    '...oobbbbbo..',
    '..dobbbccco..',
    '.dddobbccco..',
    '.dd..obbo....',
    '.d....oo.....',
    '.............',
  ],
};
export const FRAME_NAMES = Object.freeze(Object.keys(FRAMES));

// Paint one frame into a 2D context: whole pixels of `px` device pixels, facing right, or mirrored with `flip`.
export function paintPixelBird(c, name, px, flip = false) {
  const rows = FRAMES[name] || FRAMES.stand;
  c.imageSmoothingEnabled = false;
  rows.forEach((row, y) => {
    for (let x = 0; x < W; x++) {
      const ch = row[flip ? W - 1 - x : x];
      if (ch && ch !== '.' && COLORS[ch]) { c.fillStyle = COLORS[ch]; c.fillRect(x * px, y * px, px, px); }
    }
  });
}
