// The shooting star's pure rules: a short streak through the top of one screen. No DOM, no clock.
export const STAR_SECONDS = 1.8;                   // s the streak lasts
export const LOOK_SECONDS = Object.freeze([3, 5]); // s the cats look up (the part draws one per cat)

// bounds: { x, y, width, height } of the screen. A path { x0, y0, x1, y1 }: across 35 to 50 percent of the width, in the top 28 percent of the height.
export function starPath(bounds, rng) {
  const ltr = rng() < 0.5;
  const fx = ltr ? 0.08 + 0.2 * rng() : 0.7 + 0.22 * rng();   // starting x, as a share of the width
  const dx = (0.35 + 0.15 * rng()) * (ltr ? 1 : -1);
  const fy = 0.06 + 0.12 * rng();
  const dy = Math.min(0.08 + 0.08 * rng(), 0.28 - fy);
  return { x0: bounds.x + fx * bounds.width, y0: bounds.y + fy * bounds.height, x1: bounds.x + (fx + dx) * bounds.width, y1: bounds.y + (fy + dy) * bounds.height };
}
// u 0..1 along the streak: the head's place and the direction it travels (radians).
export function starAt(path, u) {
  return { x: path.x0 + (path.x1 - path.x0) * u, y: path.y0 + (path.y1 - path.y0) * u, ang: Math.atan2(path.y1 - path.y0, path.x1 - path.x0) };
}
// Fades in over the first 15 percent and out over the last 15.
export const starAlpha = u => Math.max(0, Math.min(1, u / 0.15, (1 - u) / 0.15));
