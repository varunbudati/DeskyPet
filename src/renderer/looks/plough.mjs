// The snow plough, drawn in code (no files). A small orange truck on a 24 x 14 pixel grid, facing right, with a steel blade and a mound of snow in front of it
// that grows as it drives. The Pixel look draws crisp squares (paintPixelPlough); Photo and 3D draw the same parts as a soft vector picture
// (paintSmoothPlough). `flip` mirrors it (it drives left); `beacon` is the roof light's lit half; `mound` 0.25..1 is how much snow the blade carries.
// Both are pure functions of their arguments (no randomness, so a redraw looks the same). The snow colours are those of looks/snow.mjs (copied, not imported).
export const PLOUGH_W = 24, PLOUGH_H = 14;
const SNOW = '#f8fbff', BANK_BACK = '#d3e1f2', BANK_MID = '#ecf3fc';
const ORANGE = '#e08a1e', ORANGE_DARK = '#a85f0d', GLASS = '#2b3340', GLINT = '#8fb4d9', TYRE = '#30343c', HUB = '#c9ced6';
const STEEL = '#9aa5b1', STEEL_LIGHT = '#cfd6dd', LAMP_ON = '#ffd23f', LAMP_OFF = '#8a6a12';
const MOUND_COLS = 8, MOUND_X = 16;

// Column heights of the mound (in pixels), tallest at the blade, down to a drift's tail.
const moundCols = mound => Math.max(2, Math.min(MOUND_COLS, Math.round(MOUND_COLS * mound)));
const moundHeight = (i, n) => Math.max(1, Math.round(7 * Math.pow(1 - i / (n + 1), 0.9)));

export function paintPixelPlough(g, beacon, mound, px, flip = false) {
  const rect = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect((flip ? PLOUGH_W - x - w : x) * px, y * px, w * px, h * px); };
  // the truck
  rect(0, 5, 14, 4, ORANGE); rect(0, 9, 14, 1, ORANGE_DARK); rect(9, 4, 5, 1, ORANGE); rect(0, 7, 14, 1, ORANGE_DARK);   // body, underline, hood, stripe
  rect(1, 1, 7, 4, ORANGE); rect(1, 1, 7, 1, ORANGE_DARK);                                                              // cab and its roof edge
  rect(2, 2, 5, 2, GLASS); rect(2, 2, 1, 1, GLINT);                                                                      // window and glint
  rect(3, 0, 2, 1, beacon ? LAMP_ON : LAMP_OFF); rect(3, 1, 2, 1, beacon ? '#fff2a8' : ORANGE_DARK);                    // the roof beacon
  rect(13, 5, 1, 1, '#fff2a8');                                                                                          // headlight
  rect(8, 2, 1, 2, '#6b717a'); rect(8, 1, 1, 1, '#8b919a');                                                              // exhaust pipe
  for (const wx of [2, 8]) { rect(wx, 10, 4, 4, TYRE); rect(wx + 1, 11, 2, 2, HUB); rect(wx + 1, 10, 2, 1, '#4a4f58'); }   // the two wheels
  // the blade: slanted steel at the front
  rect(14, 4, 2, 7, STEEL); rect(15, 5, 1, 6, STEEL_LIGHT); rect(14, 3, 1, 1, STEEL);
  // the snow in front of it
  const n = moundCols(mound);
  for (let i = 0; i < n; i++) {
    const h = moundHeight(i, n), x = MOUND_X + i, y = PLOUGH_H - h;
    rect(x, y, 1, h, SNOW);
    rect(x, PLOUGH_H - 1, 1, 1, BANK_BACK);
    rect(x, y, 1, 1, i % 2 ? BANK_MID : '#ffffff');
  }
}

export function paintSmoothPlough(g, beacon, mound, scale, flip = false) {
  const s = scale;
  g.save();
  if (flip) { g.translate(PLOUGH_W * s, 0); g.scale(-1, 1); }
  const poly = (pts, fill) => { g.beginPath(); g.moveTo(pts[0][0] * s, pts[0][1] * s); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] * s, pts[i][1] * s); g.closePath(); g.fillStyle = fill; g.fill(); };
  const disc = (cx, cy, r, fill) => { g.beginPath(); g.arc(cx * s, cy * s, r * s, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); };
  g.fillStyle = 'rgba(40,50,70,0.18)'; g.beginPath(); g.ellipse(11 * s, 13.6 * s, 11 * s, 0.9 * s, 0, 0, Math.PI * 2); g.fill();   // the ground shadow
  poly([[0, 9.6], [0, 5.6], [0.6, 5], [9, 5], [9.6, 4.2], [13.2, 4.2], [14, 5], [14, 9.6]], ORANGE);                               // body and hood
  poly([[0, 9], [14, 9], [14, 9.6], [0, 9.6]], ORANGE_DARK);
  poly([[1, 5], [1.4, 1.4], [2, 0.9], [7, 0.9], [7.8, 1.6], [8, 5]], ORANGE);                                                      // cab
  poly([[2, 4], [2.3, 2], [6.7, 2], [7, 4]], GLASS); poly([[2.3, 2], [3.6, 2], [2.8, 3.4], [2.1, 3.4]], GLINT);
  disc(4, 0.9, 0.9, beacon ? LAMP_ON : LAMP_OFF);
  if (beacon) { g.fillStyle = 'rgba(255,230,120,0.28)'; g.beginPath(); g.arc(4 * s, 0.9 * s, 1.9 * s, 0, Math.PI * 2); g.fill(); }
  disc(13.4, 5.5, 0.5, '#fff2a8');
  for (const wx of [4, 10]) { disc(wx, 11.8, 2.2, TYRE); disc(wx, 11.8, 1.0, HUB); }
  poly([[14, 3.4], [16.4, 4.2], [16.4, 10.6], [14, 10.6]], STEEL); poly([[15.6, 4.6], [16.4, 4.2], [16.4, 10.6], [15.6, 10.6]], STEEL_LIGHT);
  // the mound: a rounded heap of snow whose length grows with `mound`
  const len = (MOUND_COLS * mound), top = 6.6, base = PLOUGH_H - 0.4;
  g.beginPath(); g.moveTo(16.4 * s, base * s); g.lineTo(16.4 * s, top * s);
  g.quadraticCurveTo((16.4 + len * 0.45) * s, (top - 0.4) * s, (16.4 + len) * s, base * s); g.closePath(); g.fillStyle = SNOW; g.fill();
  g.beginPath(); g.moveTo(16.4 * s, base * s); g.quadraticCurveTo((16.4 + len * 0.5) * s, (base - 1.4) * s, (16.4 + len) * s, base * s); g.closePath(); g.fillStyle = BANK_BACK; g.fill();
  g.restore();
}
