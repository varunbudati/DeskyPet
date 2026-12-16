// The laser dot, drawn: an overlay extra (see extras/index.mjs). It reads frame.laser = { x, y, display } (the brain's copy of the pointer,
// at the brain's rate) and draws one small red dot above the windows and the cats (z-index 4).
// It is never hit-tested and takes no click: the element has pointer-events none, and nothing here is in the overlay's hit path (which only
// knows cat sprites and the toy), so the dot cannot catch a click meant for an app.
//
// The dot must not trail the pointer. The main process sends every overlay the polled pointer (the 'cursor' feed, display-local px, every 33 ms
// whenever it changes, { x: -1, y: -1 } when it is on another screen), much faster than the brain's frame (50 ms moving, 250 ms resting). The
// extra moves the dot from that feed the moment it arrives, and the frame only says whether the dot is on and where it is when the feed has
// nothing for this screen. So the dot sits on the pointer at the overlay's own rate whatever the brain's rate or the governor's limits.
const SIZE = 18;
const MARGIN = 40;   // px: a dot this far outside the screen is still drawn (it straddles the seam between two screens)

export function create({ stage, api, setStyle }) {
  const dot = document.createElement('div');
  dot.className = 'laser-dot';
  dot.setAttribute('aria-hidden', 'true');
  Object.assign(dot.style, {
    position: 'absolute', left: '0', top: '0', width: SIZE + 'px', height: SIZE + 'px', borderRadius: '50%', pointerEvents: 'none', zIndex: '4',
    background: 'radial-gradient(circle, #fff 0 2px, #ff2d2d 3px, #e00000 6px, rgba(255,0,0,.35) 8.5px, transparent 9px)',
    boxShadow: '0 0 10px 4px rgba(255,40,40,.45)', willChange: 'transform', display: 'none',
  });
  stage.append(dot);
  let on = false;        // the last frame had a dot
  let live = null;       // the pointer on this screen as the main process last sent it (null: not on this screen)
  let fallback = null;   // the frame's own place for it, in this screen's px

  const place = (x, y) => {
    if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return setStyle(dot, 'display', 'none');
    setStyle(dot, 'display', '');
    setStyle(dot, 'transform', `translate(${Math.round(x - SIZE / 2)}px,${Math.round(y - SIZE / 2)}px)`);
  };
  const show = () => { const p = live || fallback; if (on && p) place(p.x, p.y); };

  api?.onCursor?.(p => { live = p && p.x >= 0 ? { x: p.x, y: p.y } : null; show(); });

  return {
    draw(frame, { origin }) {
      const l = frame.laser;
      on = !!l;
      if (!l) { fallback = null; return setStyle(dot, 'display', 'none'); }
      fallback = { x: l.x - origin.x, y: l.y - origin.y };
      show();
    },
    dispose() { dot.remove(); },
  };
}
