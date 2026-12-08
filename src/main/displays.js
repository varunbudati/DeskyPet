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
function frameTouches(frame, b, margin = FRAME_MARGIN) {
  const near = (x, y) => x > b.x - margin && x < b.x + b.width + margin && y > b.y - margin && y < b.y + b.height + margin;
  return frame.cats.some(c => near(c.x, c.y)) ||
    (!!frame.toy && near(frame.toy.x, frame.toy.y)) ||
    (!!frame.cushion && near(frame.cushion.x, frame.cushion.y)) ||
    frame.floaties.some(f => near(f.x, f.y));
}

function displayLabel(d, primaryId) {
  const w = Math.round(d.size.width * d.scaleFactor), h = Math.round(d.size.height * d.scaleFactor);
  return `${d.label || 'Display'} · ${w}×${h}${d.id === primaryId ? ' (main)' : ''}`;
}

module.exports = { pickDisplay, toLocalDip, isFullscreen, displayIsCovered, loginItemOptions, frameTouches, displayLabel };
