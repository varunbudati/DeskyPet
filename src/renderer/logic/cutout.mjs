// The pure parts of the in-app cut-out editor: a soft brush on an alpha mask,
// "magic edges" (snapping a rough mask to the colour edges around it), a trim,
// and crop-to-content. No DOM, no ML: plain arrays, so node tests can run it.
//
// An image is { width, height, data } with data = RGBA bytes (a canvas'
// ImageData fits). A mask is a Uint8Array(width * height): 0 = background,
// 255 = cat, in between = soft edge.

export function newMask(width, height) { return new Uint8Array(width * height); }

// One round dab of the soft brush at (cx, cy), radius r, `softness` 0..1 (the
// share of the radius over which it fades out). paint raises the mask where
// the dab covers it, erase lowers it.
// `lock` (optional, the same size) remembers what the person said is NOT cat:
// erasing marks it, painting clears it. MAGIC EDGES treats those pixels as sure background.
export function stamp(mask, width, height, cx, cy, r, { erase = false, softness = 0.35, lock = null } = {}) {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(width - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(height - 1, Math.ceil(cy + r));
  const solid = r * (1 - softness);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r) continue;
      const a = d <= solid ? 1 : 1 - (d - solid) / (r - solid || 1);
      const i = y * width + x;
      mask[i] = erase ? Math.round(mask[i] * (1 - a)) : Math.max(mask[i], Math.round(255 * a));
      if (lock && a > 0.5) lock[i] = erase ? 1 : 0;
    }
  }
}

// A stroke from (x0, y0) to (x1, y1): dabs no more than a third of the radius apart.
export function stampLine(mask, width, height, x0, y0, x1, y1, r, opts) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, r / 3)));
  for (let i = 0; i <= n; i++) stamp(mask, width, height, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, r, opts);
}

// Two-pass chamfer distance (3-4 weights, in pixels) from the pixels where
// `isSeed(i)` holds, with the index of the nearest seed carried along.
function chamfer(width, height, isSeed) {
  const n = width * height, INF = 1e9;
  const dist = new Float32Array(n).fill(INF), src = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (isSeed(i)) { dist[i] = 0; src[i] = i; }
  const relax = (i, j, w) => { if (dist[j] + w < dist[i]) { dist[i] = dist[j] + w; src[i] = src[j]; } };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x > 0) relax(i, i - 1, 1);
    if (y > 0) {
      relax(i, i - width, 1);
      if (x > 0) relax(i, i - width - 1, 1.4142);
      if (x < width - 1) relax(i, i - width + 1, 1.4142);
    }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x < width - 1) relax(i, i + 1, 1);
    if (y < height - 1) {
      relax(i, i + width, 1);
      if (x < width - 1) relax(i, i + width + 1, 1.4142);
      if (x > 0) relax(i, i + width - 1, 1.4142);
    }
  }
  return { dist, src };
}

// The image with a 5x5-ish box blur applied twice, as three channels (colours
// of seeds are read from it, so fur texture does not decide an edge).
function blurred(img) {
  const { width: w, height: h, data } = img;
  let a = new Float32Array(w * h * 3), b = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { a[3 * i] = data[4 * i]; a[3 * i + 1] = data[4 * i + 1]; a[3 * i + 2] = data[4 * i + 2]; }
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0, k = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; s += a[3 * (yy * w + xx) + c]; k++; }
        }
        b[3 * (y * w + x) + c] = s / k;
      }
    }
    [a, b] = [b, a];
  }
  return a;
}

const smoothstep = (lo, hi, t) => { const u = Math.min(1, Math.max(0, (t - lo) / (hi - lo))); return u * u * (3 - 2 * u); };

// A few representative colours of a set of pixels (k-means on RGB, a handful
// of rounds, started from evenly spaced brightness quantiles). Clusters with
// under 3% of the pixels are left out (a stray bit of the other side).
function palette(col, indices, k = 6) {
  if (!indices.length) return [];
  const step = Math.max(1, Math.floor(indices.length / 4000)), pts = [];
  for (let j = 0; j < indices.length; j += step) { const p = indices[j] * 3; pts.push([col[p], col[p + 1], col[p + 2]]); }
  pts.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  k = Math.min(k, pts.length);
  let cs = Array.from({ length: k }, (_, c) => pts[Math.floor((c + 0.5) * pts.length / k)].slice());
  let count = new Array(k).fill(0);
  for (let round = 0; round < 8; round++) {
    const sum = cs.map(() => [0, 0, 0]); count = new Array(k).fill(0);
    for (const q of pts) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) { const d = (q[0] - cs[c][0]) ** 2 + (q[1] - cs[c][1]) ** 2 + (q[2] - cs[c][2]) ** 2; if (d < bd) { bd = d; best = c; } }
      sum[best][0] += q[0]; sum[best][1] += q[1]; sum[best][2] += q[2]; count[best]++;
    }
    cs = cs.map((c, i) => (count[i] ? sum[i].map(v => v / count[i]) : c));
  }
  const keep = cs.filter((_, i) => count[i] >= pts.length * 0.03);
  return keep.length ? keep : cs;
}

// The nearest palette colour: [distance, index].
function nearest(pal, r, g, b) {
  let best = 0, bd = Infinity;
  for (let c = 0; c < pal.length; c++) { const d = (r - pal[c][0]) ** 2 + (g - pal[c][1]) ** 2 + (b - pal[c][2]) ** 2; if (d < bd) { bd = d; best = c; } }
  return [Math.sqrt(bd), best];
}

// Magic edges, without any model of cats: the paint says "cat" (and ERASE,
// through `lock`, says "not cat"). The colours of what is painted and of what
// is far from the paint (or locked) become two small palettes; every pixel in
// between is judged by which palette its colour is nearer to, and a pixel only
// counts as cat when it is joined to the paint through other cat-coloured
// pixels. Works both for a thin scribble (it grows out to the edge, up to
// `reach` px away) and for a loose outline (the edge moves in or out by up to
// about `reach / 4` px). Where the two palettes look alike (a white cat on a
// white wall) the painted shape is trusted more, so the result never gets
// worse than what the person painted. Edges are then softened by a pixel and
// specks are dropped. Returns a new mask.
export function refineMask(img, mask, { reach = 60, lock = null } = {}) {
  const { width: w, height: h } = img;
  const n = w * h;
  const band = Math.max(4, reach / 4);
  const core = i => mask[i] >= 128;
  let anyCore = false, anyOut = false;
  for (let i = 0; i < n; i++) { if (core(i)) anyCore = true; else anyOut = true; }
  if (!anyCore || !anyOut) return Uint8Array.from(mask);
  const inD = chamfer(w, h, i => !core(i)).dist;   // inside the paint: distance to its edge
  const outD = chamfer(w, h, i => core(i)).dist;   // outside it: distance to the paint
  let maxOut = 0;
  for (let i = 0; i < n; i++) if (!core(i) && outD[i] < 1e8 && outD[i] > maxOut) maxOut = outD[i];
  const sd = i => (core(i) ? inD[i] : -outD[i]);   // signed distance to the painted edge
  const locked = i => !!lock && lock[i] === 1 && !core(i);
  const farOut = Math.min(reach, Math.max(1, maxOut * 0.7));   // beyond this from the paint: background
  const sureBg = i => locked(i) || (!core(i) && outD[i] > farOut);
  let maxIn = 0;
  for (let i = 0; i < n; i++) if (core(i) && inD[i] > maxIn) maxIn = inD[i];
  const deep = Math.min(band, Math.max(1, maxIn - 1));   // a thin stroke has no pixel `band` deep
  const sureFg = i => core(i) && inD[i] > deep && !locked(i);
  const col = blurred(img);
  const fgIdx = [], farIdx = [], lockIdx = [];
  for (let i = 0; i < n; i++) { if (sureFg(i)) fgIdx.push(i); else if (locked(i)) lockIdx.push(i); else if (sureBg(i)) farIdx.push(i); }
  if (!fgIdx.length || !(farIdx.length || lockIdx.length)) return Uint8Array.from(mask);
  const palF0 = palette(col, fgIdx);
  // Erased pixels teach the background palette too, unless their colour is the cat's own
  // (then they are only kept out below, never used to judge other pixels).
  const bgIdx = farIdx.concat(lockIdx.filter(i => nearest(palF0, col[3 * i], col[3 * i + 1], col[3 * i + 2])[0] > 40));
  if (!bgIdx.length) return Uint8Array.from(mask);
  const palB = palette(col, bgIdx);
  let keep = new Uint8Array(n), soft = new Float32Array(n);
  let palF = palF0, region = fgIdx;
  // Like GrabCut in miniature: judge, keep what is joined to the paint, learn the cat's colours
  // from everything kept (so a dark flank next to a light one is learnt), and judge again.
  for (let round = 0; round < 3; round++) {
    const want = new Uint8Array(n);
    soft = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (sureFg(i)) { want[i] = 1; soft[i] = 1; continue; }
      if (sureBg(i)) continue;
      const p = i * 3;
      const [dF, fi] = nearest(palF, col[p], col[p + 1], col[p + 2]);
      const [dB, bi] = nearest(palB, col[p], col[p + 1], col[p + 2]);
      const contrast = Math.min(1, Math.hypot(palF[fi][0] - palB[bi][0], palF[fi][1] - palB[bi][1], palF[fi][2] - palB[bi][2]) / 90);
      const byColour = dB / (dF + dB + 1e-6);
      const byShape = Math.min(1, Math.max(0, 0.5 + sd(i) / (2 * band)));
      const t = contrast * byColour + (1 - contrast) * byShape;
      soft[i] = smoothstep(0.4, 0.6, t);
      want[i] = t >= 0.5 ? 1 : 0;
    }
    // keep only what is joined to the sure cat through cat-coloured pixels
    keep = new Uint8Array(n);
    const stack = [];
    for (const i of fgIdx) { keep[i] = 1; stack.push(i); }
    while (stack.length) {
      const i = stack.pop(), x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < n && !keep[j] && want[j]) { keep[j] = 1; stack.push(j); }
      }
    }
    if (round < 2) {
      region = [];
      for (let i = 0; i < n; i++) if (keep[i] && soft[i] > 0.99) region.push(i);
      palF = palette(col, region);
    }
  }
  // painted pixels that lost to the colours but sit in a cat-coloured surrounding are kept by the flood already;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = keep[i] ? Math.max(Math.round(255 * soft[i]), 128) : 0;
  return dropSpecks(softenEdge(out, w, h), w, h);
}

// A 3x3 average, only where the mask is neither fully in nor fully out.
function softenEdge(mask, w, h) {
  const out = Uint8Array.from(mask);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (mask[i] === 0 || mask[i] === 255) {
      // only touch pixels that have a different neighbour
      if (mask[i - 1] === mask[i] && mask[i + 1] === mask[i] && mask[i - w] === mask[i] && mask[i + w] === mask[i]) continue;
    }
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += mask[i + dy * w + dx];
    out[i] = Math.round(s / 9);
  }
  return out;
}

// Keep the connected pieces (alpha >= 50%) that are at least `share` of the
// biggest one (a tail apart from the body stays; dust goes), and fill small
// holes (background pixels cut off from the border that are tiny).
export function dropSpecks(mask, w, h, share = 0.02) {
  const n = w * h, label = new Int32Array(n), sizes = [0];
  const stack = [];
  const solid = i => mask[i] >= 128;
  for (let s = 0; s < n; s++) {
    if (!solid(s) || label[s]) continue;
    const id = sizes.length; sizes.push(0); label[s] = id; stack.push(s);
    while (stack.length) {
      const i = stack.pop(); sizes[id]++;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < n && !label[j] && solid(j)) { label[j] = id; stack.push(j); }
      }
    }
  }
  const biggest = Math.max(0, ...sizes);
  const out = Uint8Array.from(mask);
  for (let i = 0; i < n; i++) if (solid(i) && sizes[label[i]] < biggest * share) out[i] = 0;
  // holes: background regions that do not touch the border and are small
  const seen = new Uint8Array(n), limit = Math.max(16, biggest * 0.004);
  for (let s = 0; s < n; s++) {
    if (seen[s] || out[s] >= 128) continue;
    const region = []; let touches = false;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop(); region.push(i);
      const x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !seen[j] && out[j] < 128) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!touches && region.length <= limit) for (const i of region) out[i] = 255;
  }
  return out;
}

// Pull the edge in by `px` pixels (0 to 4), to lose a halo of background colour.
export function trimMask(mask, w, h, px) {
  let cur = Uint8Array.from(mask);
  for (let k = 0; k < Math.min(4, Math.max(0, Math.round(px))); k++) {
    const next = Uint8Array.from(cur);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let m = cur[i];
      if (x > 0) m = Math.min(m, cur[i - 1]); else m = 0;
      if (x < w - 1) m = Math.min(m, cur[i + 1]); else m = 0;
      if (y > 0) m = Math.min(m, cur[i - w]); else m = 0;
      if (y < h - 1) m = Math.min(m, cur[i + w]); else m = 0;
      next[i] = m;
    }
    cur = next;
  }
  return cur;
}

// The smallest box holding every pixel with alpha above `threshold`, plus
// `pad` pixels (kept inside the image): { x, y, w, h }, or null when the mask is empty.
export function contentBox(mask, w, h, { pad = 2, threshold = 8 } = {}) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (mask[y * w + x] > threshold) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// The cut-out: the photo's colours with the mask as alpha, cropped to the
// content. Returns { width, height, data } or null for an empty mask.
export function cutOut(img, mask, opts) {
  const box = contentBox(mask, img.width, img.height, opts);
  if (!box) return null;
  const data = new Uint8ClampedArray(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const s = (box.y + y) * img.width + box.x + x, d = y * box.w + x;
    data[4 * d] = img.data[4 * s]; data[4 * d + 1] = img.data[4 * s + 1]; data[4 * d + 2] = img.data[4 * s + 2];
    data[4 * d + 3] = Math.round(mask[s] * img.data[4 * s + 3] / 255);
  }
  return { width: box.w, height: box.h, data, box };
}
