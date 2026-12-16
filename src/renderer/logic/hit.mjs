// Hit testing arithmetic that does not touch the DOM: which part of a drawn cat is clickable.
// A cat may be clipped (frame.cats[i].clip = { x, side }): `x` is a global x (a window's edge), `side` the side of it
// that is hidden ('left': everything left of x, 'right': everything right of x). The hidden part must catch NO clicks
// (not a pet, not a grab, not a window-edge resize), so the overlay asks clipVisible() before it asks the picture.
// Nothing but a cat sprite (and the toy) is ever hit-tested: there is no hit path for the bed, bird or laser dot.

// The clip's boundary in the sprite's own screen coordinates (0 = the sprite's left edge on screen, unflipped by CSS).
export const clipBoundary = (clip, originX, spriteLeft) => clip.x - originX - spriteLeft;

// Is the point at screen-local lx (0..width, measured from the sprite's left on screen) on the visible side?
export function clipVisible(lx, boundary, side) {
  if (side === 'left') return lx >= boundary;
  if (side === 'right') return lx <= boundary;
  return true;
}

// The CSS clip-path insets { left, right } in px in the element's own (pre-mirror) coordinates: a mirrored sprite
// (scaleX(-1)) shows its element's left edge on the screen's right, so the two swap. Values are clamped to 0..width.
export function clipInsets(width, boundary, side, flip) {
  const b = Math.min(width, Math.max(0, boundary));
  let screenLeft = 0, screenRight = 0;       // px hidden on the screen's left / right of the sprite
  if (side === 'left') screenLeft = b; else if (side === 'right') screenRight = width - b;
  return flip ? { left: screenRight, right: screenLeft } : { left: screenLeft, right: screenRight };
}

// Hit a sprite at global-origin-relative (x, y). `sprite`: { left, top, width, height|cssHeight, flip, hitTest(lx, ly), clip?, hidden? }.
// `lx` handed to hitTest is in the element's own coordinates (mirrored when flipped), as before.
export function spriteHit(sprite, x, y, originX = 0) {
  if (!sprite || sprite.hidden || sprite.left === undefined) return false;
  let lx = x - sprite.left;
  const ly = y - sprite.top;
  if (lx < 0 || ly < 0 || lx >= sprite.width || ly >= (sprite.cssHeight || sprite.height)) return false;
  if (sprite.clip && !clipVisible(lx, clipBoundary(sprite.clip, originX, sprite.left), sprite.clip.side)) return false;
  if (sprite.flip) lx = sprite.width - lx;
  return sprite.hitTest(lx, ly);
}
