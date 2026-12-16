// Pixel-art look. Each cat is drawn procedurally at 64x48 logical pixels:
// shapes are filled per body-part layer, snapped to the cat's palette,
// thresholded and outlined, then the layers are stacked. That reads as
// hand-made pixel art but can animate any pose. What is drawn comes from the
// cat's design (the normalised `pixel` object of its cat.json).

export const LW = 64, LH = 48;
const OUTLINE = '#261a12', WHITE = '#f6f1e7', PUPIL = '#1b1710', HL = '#fffbe8';
const FUR = ['base', 'stripe', 'light', 'white', 'orange'];
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const OC = hex(OUTLINE);

import { pixelAnchor as anchorOf, PIXEL_HEIGHT } from '../logic/metrics.mjs';
import { DEFAULT_BANDANA } from '../logic/accessories.mjs';
export { anchorOf };

const styleCache = new Map();
// Designs are replaced, never edited in place, so the hot path (draw() every
// frame) finds its style by object identity and only builds the string key
// for a design it has not seen.
const styleByDesign = new WeakMap();
const NEAR_WHITE = 300; // squared RGB distance: light this close to WHITE is used for the white patches
function styleFor(design, collarOverride) {
  const co = collarOverride || '';
  const byCollar = styleByDesign.get(design);
  const fast = byCollar?.get(co);
  if (fast) return fast;
  const key = JSON.stringify(design) + co;
  let style = styleCache.get(key);
  if (!style) {
    const d = design, p = d.pattern, collar = collarOverride || d.collar;
    const white = p === 'tuxedo' ? 'chestSocks' : p === 'tortie' || p === 'pointed' ? 'none' : d.white;
    // A near-white light fur is the white: no second, almost identical palette entry for pixels to snap between.
    const [wr, wg2, wb] = hex(WHITE), [lr, lg2, lb] = hex(d.light);
    const white0 = (wr - lr) ** 2 + (wg2 - lg2) ** 2 + (wb - lb) ** 2 <= NEAR_WHITE ? d.light : WHITE;
    // Snapping keeps the first of equally near palette colours, so the order
    // below is load-bearing: it reproduces Molly's and Ciggy's original tables.
    const cols = [['base', d.coat], ['stripe', d.stripe], ['light', d.light]];
    if (white !== 'none' && white0 === WHITE) cols.push(['white', WHITE]);
    if (d.patches && (p === 'calico' || p === 'tortie')) cols.push(['orange', d.patches]); // other patterns ignore patches
    cols.push(['eye', d.eyes], ['pupil', PUPIL], ['nose', d.nose], ['earIn', d.earIn]);
    if (collar) cols.push(['collar', collar], ['tag', d.tag]);
    cols.push(['hl', HL]);
    const st = Object.fromEntries(cols);
    // Drawing rules. Tabby and calico (the starters) use only stripes, patches and white.
    st.striped = d.stripes && p !== 'solid';
    st.chest = white === 'chest' || white === 'chestSocks';
    st.socks = white === 'socks' || white === 'chestSocks';
    st.white = white0;
    st.bigMuzzle = st.chest;
    st.mottled = p === 'tortie';
    st.points = p === 'pointed'; // light body; coat on ears, face mask, paws and tail
    st.fill = st.points ? d.light : d.coat;
    st.paw = st.points ? d.coat : st.socks ? white0 : d.light;
    st.bib = st.chest ? white0 : p === 'solid' ? null : d.light; // solid: one coat colour plus the muzzle
    st.muzzle = st.points ? null : p === 'tuxedo' ? white0 : d.light;
    st.short = d.fur === 'short';
    // Fur colours and their shades are snap targets for any pixel; detail
    // colours only match pixels painted with them exactly.
    const pal = [];
    const add = (c, detail) => { const [r, g, b] = hex(c); pal.push([r, g, b, detail]); if (!detail) pal.push([r * .74 | 0, g * .74 | 0, b * .74 | 0, false]); };
    add(OUTLINE, false);
    for (const [name, c] of cols) add(c, !FUR.includes(name));
    if (styleCache.size >= 64) styleCache.clear(); // a designer dragging colour pickers makes many
    style = { key, st, pal };
    styleCache.set(key, style);
  }
  if (!byCollar) styleByDesign.set(design, new Map([[co, style]]));
  else byCollar.set(co, style);
  return style;
}

let wk, wg, lo, lg, FINAL;
function initBuffers() {
  if (wk) return;
  wk = document.createElement('canvas'); wk.width = LW; wk.height = LH;
  wg = wk.getContext('2d', { willReadFrequently: true });
  lo = document.createElement('canvas'); lo.width = LW; lo.height = LH;
  lg = lo.getContext('2d');
  FINAL = new ImageData(LW, LH);
}

function E(g, x, y, rx, ry, c, rot = 0) { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, Math.max(.1, rx), Math.max(.1, ry), rot, 0, Math.PI * 2); g.fill(); }
function P(g, pts, c) { g.fillStyle = c; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) g.lineTo(p[0], p[1]); g.closePath(); g.fill(); }
function L(g, x1, y1, x2, y2, w, c) { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
function px(g, x, y, c, w = 1, h = 1) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); }
function qp(T, s) { const u = 1 - s; return [u * u * T.x1 + 2 * u * s * T.cx + s * s * T.x2, u * u * T.y1 + 2 * u * s * T.cy + s * s * T.y2]; }
function qn(T, s) { const dx = 2 * (1 - s) * (T.cx - T.x1) + 2 * s * (T.x2 - T.cx), dy = 2 * (1 - s) * (T.cy - T.y1) + 2 * s * (T.y2 - T.cy); const m = Math.hypot(dx, dy) || 1; return [-dy / m, dx / m]; }

function renderLayer(pal, sil, pat, det, opt = {}) {
  wg.setTransform(1, 0, 0, 1, 0, 0); wg.globalCompositeOperation = 'source-over'; wg.clearRect(0, 0, LW, LH);
  sil(wg);
  if (pat) { wg.globalCompositeOperation = 'source-atop'; pat(wg); wg.setTransform(1, 0, 0, 1, 0, 0); }
  if (opt.shade) { wg.globalCompositeOperation = 'source-atop'; wg.fillStyle = 'rgba(25,12,0,.27)'; wg.fillRect(0, 0, LW, LH); }
  wg.globalCompositeOperation = 'source-over';
  if (det) det(wg);
  const d = wg.getImageData(0, 0, LW, LH).data, F = FINAL.data;
  const solid = new Uint8Array(LW * LH);
  for (let i = 0; i < LW * LH; i++) if (d[i * 4 + 3] >= 110) solid[i] = 1;
  for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) {
    const i = y * LW + x; if (solid[i]) continue;
    if (opt.noOutlineAbove !== undefined && y < opt.noOutlineAbove) continue;
    if ((x > 0 && solid[i - 1]) || (x < LW - 1 && solid[i + 1]) || (y > 0 && solid[i - LW]) || (y < LH - 1 && solid[i + LW])) { F[i * 4] = OC[0]; F[i * 4 + 1] = OC[1]; F[i * 4 + 2] = OC[2]; F[i * 4 + 3] = 255; }
  }
  for (let i = 0; i < LW * LH; i++) if (solid[i]) {
    const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
    let best = 0, bd = 1e9;
    for (let k = 0; k < pal.length; k++) { const p = pal[k]; const dd = (p[0] - r) ** 2 + (p[1] - gg) ** 2 + (p[2] - b) ** 2; if (p[3] && dd > 300) continue; if (dd < bd) { bd = dd; best = k; } }
    const p = pal[best]; F[i * 4] = p[0]; F[i * 4 + 1] = p[1]; F[i * 4 + 2] = p[2]; F[i * 4 + 3] = 255;
  }
}

/* ---------- pose geometry (always drawn facing right) ---------- */
function standGeo(G, pose, st8, t) {
  const f = pose === 'walk' ? st8 % 8 : 0, p = f / 8 * Math.PI * 2;
  const bob = pose === 'walk' && (f % 4 === 1 || f % 4 === 2) ? -1 : 0;
  const sw = k => pose === 'walk' ? 3 * Math.sin(p + k) : 0;
  const lift = k => pose === 'walk' ? Math.max(0, Math.cos(p + k)) * 1.6 : 0;
  const leg = (x, k, w, front) => {
    if (pose === 'jump') return { x1: x, y1: 33, x2: x + (front ? 3.5 : -3.5), y2: 41.5, w };
    if (pose === 'fall') return { x1: x, y1: 33, x2: x + (front ? 5 : -5), y2: 39.5, w };
    return { x1: x, y1: 33 + bob, x2: x + sw(k), y2: 42.5 - lift(k), w };
  };
  G.body = { x: 29, y: 30 + bob, rx: 13, ry: 7.6, rot: 0 };
  G.chest = { x: 38, y: 28 + bob, rx: 6.5, ry: 7.5 };
  G.head = { x: 45, y: 18 + bob, r: 8.5 };
  G.far = [leg(41, Math.PI, 3.6, true), leg(20, 0, 3.6, false)];
  G.near = [leg(37, 0, 4, true), leg(24, Math.PI, 4, false)];
  G.thigh = { x: 24, y: 32 + bob, rx: 5, ry: 5.5 };
  const sway = Math.round(Math.sin(st8 / 8 * Math.PI * .8) * 1.5);
  G.tail = pose === 'fall'
    ? { x1: 17, y1: 27, cx: 9, cy: 20, x2: 12, y2: 9, w: 5 }
    : { x1: 17, y1: 27 + bob, cx: 6.5, cy: 25, x2: 10 + sway, y2: 12 + bob, w: 5 };
  G.order = ['far', 'tail', 'body', 'near', 'head'];
  G.rings = [38.5, 41]; G.socks = 41; G.noOutlineAbove = 36 + bob;
}

function poseGeo(pose, t) {
  const st8 = Math.floor(t * 8);
  const G = { far: [], near: [], tuck: [] };
  if (pose === 'walk' || pose === 'stand' || pose === 'jump' || pose === 'fall') {
    standGeo(G, pose, st8, t);
  } else if (pose === 'stretch' || pose === 'bat') {
    standGeo(G, 'stand', st8, t);
    const reach = (1 + Math.sin(t * 5)) / 2;
    G.near[0].x2 += 7 + 5 * reach;
    if (pose === 'stretch') {
      G.body.rot = .23; G.head.y += 8; G.chest.y += 5;
      G.far[0].x2 += 8; G.near[1].x2 -= 3;
    } else G.near[0].y2 -= 6;
  } else if (pose === 'bellyroll') {
    const wiggle = Math.sin(t * 6);
    G.body = { x: 28, y: 37, rx: 16, ry: 8, rot: -.08 };
    G.chest = { x: 34, y: 35, rx: 10, ry: 7 };
    G.head = { x: 45, y: 35, r: 8 };
    G.tuck = [{ x: 35, y: 30+wiggle, rx: 3, ry: 3 }, { x: 40, y: 31-wiggle, rx: 3, ry: 3 }];
    G.tail = { x1: 18, y1: 40, cx: 9, cy: 46, x2: 6, y2: 39+wiggle, w: 4 };
    G.order = ['tail', 'body', 'head', 'tuck'];
  } else if (pose === 'sit' || pose === 'pet') {
    const flick = Math.round(Math.sin(t * 2.2) * 1.2);
    G.haunch = { x: 26, y: 36.5, rx: 9.5, ry: 8.5 };
    G.body = { x: 32, y: 30, rx: 7, ry: 10.5, rot: .42 };
    G.chest = { x: 37, y: 28, rx: 6, ry: 7.5 };
    G.head = { x: 40, y: 15.5, r: 8.5 };
    G.far = [{ x1: 41.5, y1: 31, x2: 41.8, y2: 42.5, w: 3.6 }];
    G.near = [{ x1: 38, y1: 31, x2: 38, y2: 42.5, w: 4 }];
    G.backPaw = { x: 31.5, y: 44, rx: 3.6, ry: 1.5 };
    G.tail = { x1: 18, y1: 41, cx: 14, cy: 46.8, x2: 31 + flick, y2: 45, w: 4.5 };
    G.order = ['far', 'body', 'near', 'tail', 'head'];
    G.rings = [37, 40]; G.socks = 41; G.noOutlineAbove = 33;
  } else if (pose === 'loaf') {
    const br = .45 * Math.sin(t * 2.2);
    G.body = { x: 29, y: 37.6 - br * .5, rx: 14, ry: 7.4 + br, rot: 0 };
    G.chest = { x: 39, y: 36, rx: 7, ry: 8 };
    G.head = { x: 44, y: 26.5, r: 8.5 };
    G.tuck = [{ x: 40, y: 44, rx: 2.8, ry: 1.3 }, { x: 45, y: 44, rx: 2.8, ry: 1.3 }];
    G.tail = { x1: 16, y1: 41, cx: 16.5, cy: 46.5, x2: 31, y2: 45, w: 4 };
    G.order = ['body', 'tail', 'tuck', 'head'];
  } else if (pose === 'sleep' || pose === 'cuddle') {
    const br = .55 * Math.sin(t * 1.6);
    G.body = { x: 30, y: 38.3 - br * .5, rx: 14.5, ry: 7 + br, rot: 0 };
    G.head = { x: 41, y: 36.5, r: 7.6, sleep: true };
    G.tuck = [{ x: 48, y: 43.5, rx: 3, ry: 1.5 }];
    G.tail = { x1: 16.5, y1: 41, cx: 24, cy: 48.5, x2: 47, y2: 44.8, w: 5 };
    G.order = ['body', 'head', 'tuck', 'tail'];
  } else if (pose === 'climb') {
    // Body upright against a wall on her right; paws alternate as she climbs.
    const f = Math.floor(t * 6) % 2;
    G.body = { x: 38, y: 29, rx: 7, ry: 11.5, rot: 0 };
    G.head = { x: 38, y: 13, r: 8 };
    G.thigh = { x: 38, y: 37, rx: 5, ry: 6 };
    G.far = [{ x1: 42, y1: 23, x2: 46, y2: f ? 13 : 17, w: 3.4 }, { x1: 41, y1: 36, x2: 46, y2: f ? 39 : 36, w: 3.6 }];
    G.near = [{ x1: 41, y1: 22, x2: 45.5, y2: f ? 17 : 12.5, w: 3.8 }, { x1: 40, y1: 37, x2: 45, y2: f ? 36 : 40, w: 4 }];
    G.tail = { x1: 34, y1: 38, cx: 28, cy: 42, x2: 29, y2: 46, w: 4.5 };
    G.order = ['far', 'tail', 'body', 'near', 'head'];
    G.rings = [27, 33]; G.socks = 99; G.noOutlineAbove = 0; G.noPaws = true;
  } else if (pose === 'held') {
    // Dangling from the scruff, legs hanging down.
    const sway = Math.round(Math.sin(t * 3) * 1);
    G.head = { x: 32, y: 11, r: 8.5 };
    G.body = { x: 32 + sway * .5, y: 27, rx: 7.5, ry: 11, rot: 0 };
    G.far = [{ x1: 28.5, y1: 30, x2: 28 + sway, y2: 40, w: 3.4 }, { x1: 29.5, y1: 36, x2: 29 + sway, y2: 44.5, w: 3.6 }];
    G.near = [{ x1: 35.5, y1: 30, x2: 36 + sway, y2: 40, w: 3.8 }, { x1: 34.5, y1: 36, x2: 35 + sway, y2: 44.5, w: 4 }];
    G.tail = { x1: 30, y1: 37, cx: 24, cy: 41, x2: 22 + sway, y2: 46, w: 4.2 };
    G.order = ['tail', 'far', 'body', 'near', 'head'];
    G.rings = [37, 41]; G.socks = 41; G.noOutlineAbove = 34; G.noPaws = true;
  }
  return G;
}


/* ---------- accessories ---------- */
// Where a head is, per pose and moment: { x, y, r, sleep, top } in logical px, `top` being the
// crown of the skull between the ears. Accessories hang off this, so they follow every pose.
// (The sprite is drawn facing right and mirrored by the overlay, so it is right-facing here.)
const headInfo = H => ({ x: H.x, y: H.y, r: H.r, sleep: !!H.sleep, top: H.y - (H.sleep ? 7 : 8) });
export function headOf(pose, t = 0) { return headInfo(poseGeo(pose, t).head); }
const ACC_COLOURS = { red: '#c8283a', white: '#f6f1e7', pink: '#e8588c', darkPink: '#b03a6a', yellow: '#ffd84a', blue: '#5ec8e8', glass: '#2a2018' };
const accPal = cols => { const pal = []; for (const c of [OUTLINE, ...cols]) { const [r, g, b] = hex(c); pal.push([r, g, b, false], [r * .74 | 0, g * .74 | 0, b * .74 | 0, false]); } return pal; };
const HAT_PAL = accPal([ACC_COLOURS.red, ACC_COLOURS.white]), PARTY_PAL = accPal([ACC_COLOURS.pink, ACC_COLOURS.yellow, ACC_COLOURS.blue]), BOW_PAL = accPal([ACC_COLOURS.pink, ACC_COLOURS.darkPink]);
// Poses where the head is at the top edge of the frame (carried by the scruff, climbing): a hat
// would not fit above it and would be cut off, so she goes bare while she is in them.
export const HAT_HIDDEN = new Set(['held', 'climb']);
// Per item, the poses it is left off in. The hats need room above the head; the bow, bandana and
// glasses sit on the head or neck, so they stay unless the bounds test (test/accessories + the
// acc-bounds scenario) shows them cut off in a pose.
const NO_POSES = new Set();
const HIDDEN_IN = { santa: HAT_HIDDEN, party: HAT_HIDDEN, bow: new Set(['held']), bandana: NO_POSES, glasses: NO_POSES };
export const hiddenIn = (item, pose) => !!HIDDEN_IN[item]?.has(pose);

function accessoryLayer(acc, H, st) {
  const { x, y, top } = H, C = ACC_COLOURS, up = v => Math.max(2.5, v), upBall = v => Math.max(4, v);   // keep every piece, outline included, off the frame's top row
  if (acc.item === 'santa') {
    // a floppy cone falling behind her head, a white band and a pompom
    const t = H.sleep ? 2 : 0;   // a sleeping cat's hat droops lower
    renderLayer(HAT_PAL, g => {
      P(g, [[x - 7, top + 1.5], [x + 6, top + 1], [x + 3.5, top - 4.5], [x - 2, top - 7.5 + t], [x - 9, top - 6 + t], [x - 13, top - 1 + t], [x - 10.5, top + t], [x - 7.5, top - 3]].map(([a, b]) => [a, up(b)]), C.red);
      E(g, x - .5, top + 1.2, 7.4, 2, C.white);
      E(g, x - 13, upBall(top - 1 + t), 2.3, 2.3, C.white);
    });
  } else if (acc.item === 'party') {
    renderLayer(PARTY_PAL, g => {
      const tip = Math.max(top - 9.5, 4.2);   // a short head-top (sit, pet) gets a shorter cone, not a cut-off one
      P(g, [[x - 3.5, top + 1.5], [x + 4.5, top + 1.5], [x + 1, tip]], C.pink);
      E(g, x + 1, tip, 1.7, 1.7, C.yellow);
    }, g => { for (const d of [0, 4]) L(g, x - 5, top + 1 - d, x + 7, top - 3 - d, 1.3, d ? C.yellow : C.blue); });
  } else if (acc.item === 'bow') {
    const bx = x + 4, by = top + .5;
    renderLayer(BOW_PAL, g => {
      P(g, [[bx, by], [bx - 5, by - 3], [bx - 5, by + 3]], C.pink);
      P(g, [[bx, by], [bx + 5, by - 3], [bx + 5, by + 3]], C.pink);
      E(g, bx, by, 1.7, 1.7, C.darkPink);
    });
  } else if (acc.item === 'bandana') {
    const col = acc.colour || st.collar || DEFAULT_BANDANA, pal = accPal([col, C.white]);
    // hangs from the neck; a low head (asleep, rolling) gets a shorter point rather than one cut off by the frame's bottom
    const tip = Math.min(y + 13.6, LH - 3.5), ny = Math.min(y + 6.6, tip - 3.5);
    renderLayer(pal, g => P(g, [[x - 6.5, ny], [x + 7, ny], [x + .5, tip]], col), g => { px(g, x - 1, ny + 1.5, C.white); px(g, x + 2, ny + 1.5, C.white); if (tip - ny > 5) px(g, x + .5, ny + 3.5, C.white); });
  } else if (acc.item === 'glasses') {
    // round frames around the eyes, plotted straight into the frame (no outline: it would fill the lens)
    const F = FINAL.data, [gr, gg, gb] = hex(C.glass);
    const dot = (i, j) => { if (i >= 0 && j >= 0 && i < LW && j < LH) { const k = (j * LW + i) * 4; F[k] = gr; F[k + 1] = gg; F[k + 2] = gb; F[k + 3] = 255; } };
    const ring = (cx, cy) => { for (let j = Math.floor(cy - 4); j <= Math.ceil(cy + 4); j++) for (let i = Math.floor(cx - 4); i <= Math.ceil(cx + 4); i++) {
      const d = Math.hypot(i + .5 - cx, j + .5 - cy);
      if (d >= 2.4 && d < 3.5) dot(i, j);
    } };
    const eyes = H.sleep ? [[x - 4, y - 1], [x + 2.5, y - 1]] : [[x - 4, y - 1.5], [x + 3, y - 1.5]];
    for (const [ex, ey] of eyes) ring(Math.round(ex) + 1.5, Math.round(ey) + 1.5);
    const bx = Math.round(eyes[0][0]) + 5, by = Math.round(eyes[0][1]) + 1;
    for (let i = bx; i < Math.round(eyes[1][0]) - 1; i++) dot(i, by);
  }
}

/* ---------- body-part painters ---------- */
function legSil(g, l, c, paws) { L(g, l.x1, l.y1, l.x2, l.y2, l.w, c); if (paws) E(g, l.x2 + .8, l.y2 + 1.3, l.w * .62, 1.5, c); }
function legPat(g, G, st, legs) {
  if (st.points) for (const l of legs) { L(g, l.x1 + (l.x2 - l.x1) * .45, l.y1 + (l.y2 - l.y1) * .45, l.x2, l.y2, l.w + 1, st.base); E(g, l.x2 + .8, l.y2 + 1.3, l.w * .62 + 1, 2.5, st.base); }
  if (st.socks) { if (st.striped && G.rings) L(g, 0, G.rings[0], LW, G.rings[0], 1.1, st.stripe); g.fillStyle = st.white; g.fillRect(0, G.socks, LW, LH); }
  else if (st.striped && G.rings) for (const y of G.rings) L(g, 0, y, LW, y, 1.1, st.stripe);
}
function stripes(g, B, st, n = 5, gap = 4) {
  g.save(); g.translate(B.x, B.y); g.rotate(B.rot || 0);
  const along = B.rx >= B.ry;
  for (let i = 0; i < n; i++) {
    const k = (i - (n - 1) / 2) * gap;
    if (along) L(g, k + 1.5, -B.ry - 1, k - 1, B.ry * .45, 1.5, st.stripe);
    else L(g, -B.rx - 1, k - 1, B.rx * .45, k + 1, 1.5, st.stripe);
  }
  g.restore();
}
function swirl(g, x, y, rx, ry, st) { g.strokeStyle = st.stripe; g.lineWidth = 1.2; g.beginPath(); g.ellipse(x, y, rx, ry, 0, Math.PI * 1.05, Math.PI * 1.95); g.stroke(); }
// Tortie mottling: fixed blobs placed relative to a body part, so they move with the pose.
const MOTTLE = [[-.62, -.38, 2.6, 2], [-.12, .2, 2.2, 1.8], [.32, -.5, 2.4, 1.9], [.66, .12, 2, 1.7], [-.42, .62, 1.8, 1.4], [.08, -.82, 1.6, 1.3]];
function mottle(g, B, c, n = MOTTLE.length) {
  g.save(); g.translate(B.x, B.y); g.rotate(B.rot || 0);
  for (const [u, v, a, b] of MOTTLE.slice(0, n)) E(g, u * B.rx, v * B.ry, a, b, c);
  g.restore();
}

function headSil(g, H, c) {
  const { x, y, r } = H;
  E(g, x, y, r + .5, r - .3, c);
  const ears = H.sleep
    ? [[[-7, -2.5], [-7.5, -9.5], [-2, -6.5]], [[1, -6.8], [5.5, -9.8], [7.5, -2.5]]]
    : [[[-7.5, -3], [-6.5, -11.5], [-1.2, -7.5]], [[1.2, -7.5], [6.5, -11.5], [8, -3]]];
  if (H.twitch) ears[1] = ears[1].map(([a, b]) => [a + .8, b + 1.2]);
  for (const e of ears) P(g, e.map(([a, b]) => [x + a, y + b]), c);
  if (!H.sleep && !H.short) { P(g, [[x - 8.6, y], [x - 10.3, y + 4.2], [x - 6, y + 3.6]], c); P(g, [[x + 8.6, y], [x + 10.3, y + 4.2], [x + 6, y + 3.6]], c); }
  H.ears = ears;
}
function headPat(g, H, st) {
  const { x, y } = H, fx = 1;
  if (st.orange) E(g, x - 4.2 + fx, y - 1.5, 4.3, 4.8, st.orange);
  if (st.mottled && st.orange) mottle(g, { x: x + 1, y: y - 1, rx: H.r * .9, ry: H.r * .8 }, st.orange, 4);
  if (st.points) {
    for (const e of H.ears) P(g, e.map(([a, b]) => [x + a, y + b]), st.base);
    if (H.sleep) E(g, x + .8, y + 1.6, 6, 4.4, st.base); else E(g, x + 1, y + 1.4, 6.2, 4.8, st.base);
  }
  if (st.striped) {
    if (!H.sleep) for (const dx of [-2, .5, 3]) L(g, x + dx + fx, y - 8.3, x + dx + fx, y - 5.2, 1.1, st.stripe);
    else for (const dx of [-1.5, 1, 3.5]) L(g, x + dx, y - 7.5, x + dx + .5, y - 4.8, 1.1, st.stripe);
    L(g, x - 8.8, y + .8, x - 6.2, y + 1.6, 1, st.stripe); L(g, x + 8.8, y + .8, x + 6.4, y + 1.6, 1, st.stripe);
  }
  if (!st.muzzle) return;
  if (H.sleep) E(g, x + 2, y + 4, 4.4, 2.8, st.muzzle);
  else E(g, x + .5 + fx * .5, y + 3.8, st.bigMuzzle ? 4.6 : 4, st.bigMuzzle ? 3.3 : 2.7, st.muzzle);
}
function eye(g, ex, ey, st, face) {
  ex = Math.round(ex); ey = Math.round(ey);
  if (face === 'open') { px(g, ex, ey, st.eye, 3, 3); px(g, ex + 1, ey, st.pupil, 1, 3); px(g, ex, ey, st.hl); }
  else if (face === 'wide' || face === 'chatter') { px(g, ex, ey, st.eye, 3, 3); px(g, ex + 1, ey + 1, st.pupil); px(g, ex, ey, st.hl); }
  else if (face === 'happy') { px(g, ex, ey + 1, OUTLINE); px(g, ex + 1, ey, OUTLINE); px(g, ex + 2, ey + 1, OUTLINE); }
  else if (face === 'sleep') { px(g, ex, ey + 1, OUTLINE); px(g, ex + 1, ey + 2, OUTLINE); px(g, ex + 2, ey + 1, OUTLINE); }
  else px(g, ex, ey + 1, OUTLINE, 3, 1);
}
function headDet(g, H, st, face) {
  const { x, y } = H, fx = 1;
  for (const e of H.ears) {
    const cx = (e[0][0] + e[1][0] + e[2][0]) / 3, cy = (e[0][1] + e[1][1] + e[2][1]) / 3;
    P(g, e.map(([a, b]) => [x + cx + (a - cx) * .45, y + cy + (b - cy) * .45 + .9]), st.earIn);
  }
  if (H.sleep) { eye(g, x - 4, y - 1, st, 'sleep'); eye(g, x + 2.5, y - 1, st, 'sleep'); px(g, x + 1.5, y + 2, st.nose, 2, 1); return; }
  eye(g, x - 5 + fx, y - 1.5, st, face); eye(g, x + 2 + fx, y - 1.5, st, face);
  const nx = Math.round(x + fx - 1), ny = Math.round(y + 2);
  px(g, nx, ny, st.nose, 2, 1);
  px(g, nx - 1, ny + 1, st.stripe); px(g, nx + 2, ny + 1, st.stripe); px(g, nx, ny + 2, st.stripe, 2, 1);
  if (face === 'chatter') px(g, nx - 1, ny + 2, OUTLINE, 4, 2);   // the bird chatter: jaw open (quick, visual only)
  if (st.collar) { L(g, x - 5.5, y + 7.4, x + 6, y + 7.4, 2, st.collar); px(g, Math.round(x + fx - 1), Math.round(y + 8), st.tag, 2, 2); }
}

function drawLayer(name, G, st, pal, face) {
  const paws = !G.noPaws;
  if (name === 'far' && G.far.length) {
    renderLayer(pal, g => G.far.forEach(l => legSil(g, l, st.fill, paws)), g => legPat(g, G, st, G.far), null, { shade: true });
  } else if (name === 'near') {
    renderLayer(pal,
      g => { if (G.thigh) E(g, G.thigh.x, G.thigh.y, G.thigh.rx, G.thigh.ry, st.fill); G.near.forEach(l => legSil(g, l, st.fill, paws)); if (G.backPaw) { const b = G.backPaw; E(g, b.x, b.y, b.rx, b.ry, st.fill); } },
      g => { legPat(g, G, st, G.near); if (G.backPaw) { const b = G.backPaw; E(g, b.x, b.y, b.rx, b.ry, st.paw); } },
      null, { noOutlineAbove: G.noOutlineAbove });
  } else if (name === 'body') {
    renderLayer(pal,
      g => { if (G.haunch) E(g, G.haunch.x, G.haunch.y, G.haunch.rx, G.haunch.ry, st.fill); const B = G.body; E(g, B.x, B.y, B.rx, B.ry, st.fill, B.rot); if (G.chest) E(g, G.chest.x, G.chest.y, G.chest.rx, G.chest.ry, st.fill); },
      g => {
        const B = G.body;
        if (st.orange) { E(g, B.x - 3, B.y - B.ry * .55, 5.5, 3, st.orange, B.rot); E(g, B.x + 6, B.y - 1.5, 3, 2.4, st.orange); }
        if (st.mottled && st.orange) { mottle(g, B, st.orange); if (G.haunch) mottle(g, G.haunch, st.orange, 3); }
        if (st.striped) stripes(g, B, st);
        if (G.haunch) { if (st.striped) swirl(g, G.haunch.x, G.haunch.y, G.haunch.rx * .5, G.haunch.ry * .5, st); if (st.orange) E(g, G.haunch.x - 4, G.haunch.y - 4, 2.6, 2, st.orange); }
        if (!st.bib) return;
        g.save(); g.translate(B.x, B.y); g.rotate(B.rot || 0);
        if (B.rx >= B.ry) E(g, st.chest ? 2 : 1, B.ry * .85, B.rx * (st.chest ? .82 : .7), B.ry * (st.chest ? .5 : .32), st.bib);
        else E(g, B.rx * .75, B.ry * .2, B.rx * .42, B.ry * .6, st.bib);
        g.restore();
        if (G.chest) { const C = G.chest; if (st.chest) E(g, C.x + 1.5, C.y + 1, C.rx * .95, C.ry * .95, st.bib); else E(g, C.x + 2.6, C.y + 2, C.rx * .5, C.ry * .62, st.bib); }
      }, null);
  } else if (name === 'tail') {
    const T = G.tail;
    renderLayer(pal,
      g => { g.strokeStyle = st.base; g.lineWidth = T.w; g.lineCap = 'round'; g.beginPath(); g.moveTo(T.x1, T.y1); g.quadraticCurveTo(T.cx, T.cy, T.x2, T.y2); g.stroke(); },
      g => {
        if (st.orange) { const [a, b] = qp(T, .14); E(g, a, b, 2.4, 2.4, st.orange); }
        if (st.mottled && st.orange) for (const [s, k] of [[.36, .4], [.58, -.4], [.86, .3]]) { const [a, b] = qp(T, s), [nx, ny] = qn(T, s); E(g, a + nx * T.w * k, b + ny * T.w * k, T.w * .4, T.w * .5, st.orange); }
        if (st.striped) {
          for (const s of [.24, .44, .63, .8]) { const [a, b] = qp(T, s), [nx, ny] = qn(T, s); L(g, a - nx * T.w, b - ny * T.w, a + nx * T.w, b + ny * T.w, 1.3, st.stripe); }
          E(g, T.x2, T.y2, T.w * .5, T.w * .5, st.stripe);
        }
      }, null);
  } else if (name === 'tuck' && G.tuck.length) {
    renderLayer(pal, g => G.tuck.forEach(p => E(g, p.x, p.y, p.rx, p.ry, st.fill)), g => G.tuck.forEach(p => E(g, p.x, p.y, p.rx + 1, p.ry + 1, st.paw)), null);
  } else if (name === 'head') {
    const H = G.head;
    renderLayer(pal, g => headSil(g, H, st.fill), g => headPat(g, H, st), g => headDet(g, H, st, face));
  }
}

// Render one frame of a cat into FINAL (logical 64x48).
function renderFrame(style, pose, t, face, twitch, acc = null) {
  initBuffers();
  const { st, pal } = style;
  const G = poseGeo(pose, t);
  if (twitch) G.head.twitch = true;
  if (st.short) { G.head.short = true; G.tail.w *= .8; } // short fur: no cheek tufts, slimmer tail
  FINAL.data.fill(0);
  for (const name of G.order) drawLayer(name, G, st, pal, face);
  if (acc && !hiddenIn(acc.item, pose)) accessoryLayer(acc, headInfo(G.head), st);
}

/* ---------- look interface ---------- */
export const POSES = ['walk', 'stand', 'sit', 'loaf', 'sleep', 'jump', 'climb', 'fall', 'held', 'pet', 'cuddle', 'bellyroll', 'stretch', 'bat'];

export function createSprite(catId) {
  const el = document.createElement('canvas');
  el.className = 'sprite pixel';
  const sprite = {
    id: catId, el, ctx: el.getContext('2d'), key: '', scale: 3, dpr: 1, pose: 'stand',
    alpha: new Uint8Array(LW * LH),
    get width() { return LW * this.scale; },
    get height() { return PIXEL_HEIGHT * this.scale; },
    get cssHeight() { return LH * this.scale; },
    anchor() { const [ax, ay] = anchorOf(this.pose); return [ax * this.scale, ay * this.scale]; },
    hitTest(lx, ly) {
      const x = Math.floor(lx / this.scale), y = Math.floor(ly / this.scale);
      return x >= 0 && y >= 0 && x < LW && y < LH && this.alpha[y * LW + x] === 1;
    },
  };
  return sprite;
}

// Resting poses only breathe and blink, so they animate at 4 fps; moving ones at 8.
const SLOW = new Set(['sit', 'loaf', 'sleep', 'cuddle', 'stand', 'pet']);
const quantise = (pose, t) => { const fps = SLOW.has(pose) ? 4 : 8; return Math.floor(t * fps) / fps; };

export function draw(sprite, { design, pose, face = 'open', t, scale = 3, dpr = 1, collarOverride, twitch = false, accessory = null }) {
  const style = styleFor(design, collarOverride);
  const tq = quantise(pose, t);
  const key = `${style.key}|${pose}|${face}|${tq}|${scale}|${dpr}|${twitch}|${accessory ? accessory.key : ''}`;
  sprite.pose = pose;
  if (key === sprite.key) return false;
  sprite.key = key;
  if (sprite.scale !== scale || sprite.dpr !== dpr || !sprite.el.width) {
    sprite.scale = scale; sprite.dpr = dpr;
    sprite.el.width = LW * scale * dpr; sprite.el.height = LH * scale * dpr;
    sprite.el.style.width = LW * scale + 'px'; sprite.el.style.height = LH * scale + 'px';
  }
  renderFrame(style, pose, tq, face, twitch, accessory);
  const F = FINAL.data;
  for (let i = 0; i < LW * LH; i++) sprite.alpha[i] = F[i * 4 + 3] ? 1 : 0;
  lg.putImageData(FINAL, 0, 0);
  const c = sprite.ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, sprite.el.width, sprite.el.height);
  c.imageSmoothingEnabled = false;
  c.drawImage(lo, 0, 0, sprite.el.width, sprite.el.height);
  return true;
}

// The app window's live preview: one frame of a design, scaled (whole pixels
// when it fits) and centred in a canvas the caller sized. Call it every frame;
// it only repaints when the frame changes.
const previewKeys = new WeakMap();
export function renderDesignPreview(canvas, design, pose, t, accessory = null) {
  const style = styleFor(design);
  const tq = quantise(pose, t);
  const key = `${style.key}|${pose}|${tq}|${canvas.width}|${canvas.height}|${accessory ? accessory.key : ''}`;
  if (previewKeys.get(canvas) === key) return false;
  previewKeys.set(canvas, key);
  renderFrame(style, pose, tq, 'open', false, accessory);
  lg.putImageData(FINAL, 0, 0);
  const fit = Math.min(canvas.width / LW, canvas.height / LH), s = fit >= 1 ? Math.floor(fit) : fit;
  const c = canvas.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.imageSmoothingEnabled = false;
  c.drawImage(lo, Math.round((canvas.width - LW * s) / 2), Math.round((canvas.height - LH * s) / 2), LW * s, LH * s);
  return true;
}
