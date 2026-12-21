// Pure helpers for choosing a display and converting window rectangles.
'use strict';

function pickDisplay(displays, savedId, primaryId) {
  return displays.find(d => d.id === savedId)
    || displays.find(d => d.id === primaryId)
    || displays[0];
}

// Physical-pixel window rect -> DIPs local to `display`. `screenToDipRect`
// is Electron's screen.screenToDipRect (injected so this stays testable).
function toLocalDip(rectPhys, display, screenToDipRect) {
  const r = screenToDipRect({ x: rectPhys.left, y: rectPhys.top, width: rectPhys.right - rectPhys.left, height: rectPhys.bottom - rectPhys.top });
  const left = Math.round(r.x - display.bounds.x), top = Math.round(r.y - display.bounds.y);
  return { left, top, right: left + Math.round(r.width), bottom: top + Math.round(r.height) };
}

// A display's rectangle in physical pixels. On X11 Electron gives its pixel
// origin (nativeOrigin); elsewhere the DIP origin is scaled.
function pixelBounds(d) {
  const s = d.scaleFactor || 1;
  const o = d.nativeOrigin || { x: Math.round(d.bounds.x * s), y: Math.round(d.bounds.y * s) };
  return { x: o.x, y: o.y, width: Math.round(d.bounds.width * s), height: Math.round(d.bounds.height * s) };
}

// The display holding the centre of `rect`, else the nearest one. `boundsOf`
// gives a display's rectangle in the same units as `rect`. A centre on the
// seam between two displays belongs to the right or lower one.
function displayFor(rect, displays, boundsOf) {
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
  const inside = displays.find(d => {
    const b = boundsOf(d);
    return cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height;
  });
  if (inside) return inside;
  let best = null, bestDist = Infinity;
  for (const d of displays) {
    const b = boundsOf(d);
    const dx = Math.max(b.x - cx, 0, cx - (b.x + b.width)), dy = Math.max(b.y - cy, 0, cy - (b.y + b.height));
    if (dx * dx + dy * dy < bestDist) { best = d; bestDist = dx * dx + dy * dy; }
  }
  return best;
}

// Physical-pixel rect <-> global DIP rect, scaled by the display the rect is
// on. Windows has Electron's screenToDipRect and dipToScreenRect for this;
// these do the same from `screen.getAllDisplays()` on other systems.
function physToDip(r, displays) {
  const d = displayFor(r, displays, pixelBounds);
  if (!d) return { ...r };
  const p = pixelBounds(d), s = d.scaleFactor || 1;
  return { x: d.bounds.x + (r.x - p.x) / s, y: d.bounds.y + (r.y - p.y) / s, width: r.width / s, height: r.height / s };
}

function dipToPhys(r, displays) {
  const d = displayFor(r, displays, x => x.bounds);
  if (!d) return { ...r };
  const p = pixelBounds(d), s = d.scaleFactor || 1;
  return { x: p.x + (r.x - d.bounds.x) * s, y: p.y + (r.y - d.bounds.y) * s, width: r.width * s, height: r.height * s };
}

// A foreground window covering the whole display (video, game) hides the cats.
function isFullscreen(fg, disp) {
  if (!fg) return false;
  return fg.left <= disp.x && fg.top <= disp.y &&
    fg.right >= disp.x + disp.width && fg.bottom >= disp.y + disp.height;
}

// Hide the cats when the foreground window is fullscreen, or when the topmost
// window on their display is (a video there while you work on the other screen).
// `windowsPhys` is in z-order, top first.
function displayIsCovered(windowsPhys, fg, disp) {
  if (isFullscreen(fg, disp)) return true;
  const top = windowsPhys.find(r => r.right > disp.x && r.left < disp.x + disp.width && r.bottom > disp.y && r.top < disp.y + disp.height);
  return isFullscreen(top || null, disp);
}

// What to register for "Start with Windows". The portable build runs from a
// temp folder that is deleted on exit, so it must register the portable exe.
function loginItemOptions({ enabled, isPackaged, execPath, appPath, portableFile }) {
  return { openAtLogin: enabled, path: portableFile || execPath, args: isPackaged ? [] : [appPath] };
}

// Does anything in this frame need drawing on a screen with these bounds?
// The margin matches the overlay's: a cat near the seam is drawn on both screens.
const FRAME_MARGIN = 320;
const SANTA_MARGIN = 520;   // the sleigh is drawn up to ~470 DIP ahead of and ~245 DIP behind its seat point (logic/santa.mjs OFF_MARGIN): no frame may be skipped while any of it is on screen
function frameTouches(frame, b, margin = FRAME_MARGIN) {
  const near = (x, y, m = margin) => x > b.x - m && x < b.x + b.width + m && y > b.y - m && y < b.y + b.height + m;
  return frame.cats.some(c => near(c.x, c.y)) ||
    (!!frame.toy && near(frame.toy.x, frame.toy.y)) ||
    (!!frame.cushion && near(frame.cushion.x, frame.cushion.y)) ||
    // 1.9.0: the bird and the laser dot count where they are; the bed keeps an overlay alive and drawn even with no cat on that
    // display; a focus ring sits just above its sleepers (its display is the one its x and y are on).
    (!!frame.bird && near(frame.bird.x, frame.bird.y)) ||
    (!!frame.laser && near(frame.laser.x, frame.laser.y)) ||
    (!!frame.treat && near(frame.treat.x, frame.treat.y)) ||   // 1.10.0: the biscuit counts where it lies
    (!!frame.plough && near(frame.plough.x, frame.plough.y)) ||   // 2.0.0 surprises: the snow plough and the shooting star count where they are,
    (!!frame.star && near(frame.star.x, frame.star.y)) ||         // so a screen with no cat on it still draws them
    (!!frame.santa && near(frame.santa.x, frame.santa.y, SANTA_MARGIN)) ||      // Santa's sleigh too: it flies on empty when the rider is grabbed away, and must clear the screen it was on
    (!!frame.bed && near(frame.bed.x, frame.bed.y)) ||
    (Array.isArray(frame.focus?.rings) && frame.focus.rings.some(g => near(g.x, g.y))) ||
    frame.floaties.some(f => near(f.x, f.y));
}

// Does this frame carry snow news that every visible screen needs, with or without a cat on it? The surfaces (an object, or null for their end),
// the pile depths (they are resent every few seconds, so a screen that was covered or just created catches up) and a puff (the window it fell off
// can be on a screen with no cat).
function frameCarriesSnow(frame) {
  return frame.snow !== undefined || frame.pile !== undefined || (Array.isArray(frame.puffs) && frame.puffs.length > 0);
}

function displayLabel(d, primaryId) {
  const w = Math.round(d.size.width * d.scaleFactor), h = Math.round(d.size.height * d.scaleFactor);
  return `${d.label || 'Display'} · ${w}×${h}${d.id === primaryId ? ' (main)' : ''}`;
}

module.exports = { SANTA_MARGIN, pickDisplay, toLocalDip, pixelBounds, physToDip, dipToPhys, isFullscreen, displayIsCovered, loginItemOptions, frameTouches, frameCarriesSnow, displayLabel };
