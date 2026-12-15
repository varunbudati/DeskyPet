// The soft ground shadow under a cat. Pure geometry: how wide and how dark, from how far above her
// surface she is. The overlay draws it (one element per cat) and the brain supplies the surface's y.
//   look    'pixel' | 'photo' | '3d'
//   state   the cat's state ('held' and 'climb' have no shadow: nothing under her, or a wall)
//   y, gy   her feet and the y of the surface the shadow falls on (gy null: none)
//   bodyW   width of her sprite (it already follows her size: catScale / the photo factor); bodyH her height,
//           the distance over which the shadow fades out
//   strength  0..1 multiplier on the opacity (the Photo look's cut-outs may carry their own drop shadow)
// Writes { w, h, opacity, cell } into `out` (no allocation per frame) and returns false when there is no shadow.
// `cell` is the dither cell in screen pixels (pixel look only, else 0).
export const BASE_OPACITY = { pixel: 0.42, photo: 0.34, '3d': 0.32 };
export const WIDTH_FRACTION = { pixel: 0.5, photo: 0.52, '3d': 0.5 };   // of the sprite width, standing on the ground
export const FLATNESS = 0.2;      // ellipse height / width
export const FADE_BODIES = 1.1;   // at this many body heights above the surface the shadow is gone
export const MIN_SCALE = 0.55;    // its width at that height, as a fraction of the grounded width
export const NO_SHADOW_STATES = new Set(['held', 'climb']);

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

// One pixel-art pixel in screen pixels (the pixel sprite is 64 wide), never under 2. The overlay does not
// recompute it: the dither cell comes out of shadowGeometry.
export const pixelStep = bodyW => Math.max(2, Math.round(bodyW / 64));

export function shadowGeometry(out, look, state, y, gy, bodyW, bodyH, strength = 1) {
  if (NO_SHADOW_STATES.has(state) || gy == null) return false;
  // Every input must be a real, finite number: a NaN would otherwise slip past the comparisons below and become "NaNpx".
  if (!Number.isFinite(gy) || !Number.isFinite(y) || !Number.isFinite(strength) || !(strength > 0)) return false;
  if (!Number.isFinite(bodyW) || !Number.isFinite(bodyH) || !(bodyW > 0) || !(bodyH > 0)) return false;
  const height = Math.max(0, gy - y);                // above her surface; below it counts as standing
  const k = clamp01(1 - height / (FADE_BODIES * bodyH));   // 1 on the surface, 0 when far
  if (k < 0.04) return false;
  const base = (BASE_OPACITY[look] ?? BASE_OPACITY.pixel) * Math.min(1, strength);
  let w = bodyW * (WIDTH_FRACTION[look] ?? WIDTH_FRACTION.pixel) * (MIN_SCALE + (1 - MIN_SCALE) * k);
  let opacity = base * k * k;
  let cell = 0;
  if (look === 'pixel') {
    // Pixel art has no soft edges: widths move in whole 2-pixel steps and the dither has three strengths.
    const step = pixelStep(bodyW);
    cell = step * 2;
    w = Math.max(cell, Math.round(w / cell) * cell);
    opacity = base * (k > 0.66 ? 1 : k > 0.33 ? 0.62 : 0.34);
  }
  out.w = w; out.h = Math.max(2, w * FLATNESS); out.opacity = Math.round(opacity * 100) / 100; out.cell = cell;
  return true;
}
