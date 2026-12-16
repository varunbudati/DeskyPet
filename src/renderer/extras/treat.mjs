// The treat, drawn: an overlay extra (see extras/index.mjs). It reads frame.treat = { x, y, display, bite } and draws one small biscuit
// standing on the floor (y is the floor's), above the windows and below the cats' hearts (z-index 3). `bite` runs 0 (untouched) to 1 (gone):
// it shrinks away as it is eaten. Like every extra it is never hit-tested and takes no click (pointer-events none, no hit hook).
// It is only drawn on the screen it is on: another screen's overlay gets the same frame, and its x lies outside this screen.
const W = 28;
const H = 14;
const MARGIN = 40;   // px: a biscuit this far outside the screen is still drawn (it straddles the seam)

export function create({ stage, setStyle }) {
  const el = document.createElement('div');
  el.className = 'treat';
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'absolute', left: '0', top: '0', width: W + 'px', height: H + 'px', pointerEvents: 'none', zIndex: '3',
    boxSizing: 'border-box', border: '1px solid #8a5424', borderRadius: '60% 40% 45% 55% / 60% 60% 40% 40%',
    background: 'radial-gradient(circle at 30% 35%, #5a3414 0 1.5px, transparent 2px), radial-gradient(circle at 66% 55%, #5a3414 0 1.5px, transparent 2px), linear-gradient(#f3b46a, #d98a3c)',
    boxShadow: '0 2px 2px rgba(48,37,44,.3)', transformOrigin: '50% 100%', willChange: 'transform', display: 'none',
  });
  stage.append(el);
  return {
    draw(frame, { origin }) {
      const t = frame.treat;
      if (!t) return setStyle(el, 'display', 'none');
      const x = t.x - origin.x, y = t.y - origin.y;
      if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return setStyle(el, 'display', 'none');
      setStyle(el, 'display', '');
      setStyle(el, 'transform', `translate(${Math.round(x - W / 2)}px,${Math.round(y - H)}px) scale(${Math.max(0.05, 1 - (t.bite || 0)).toFixed(2)})`);
    },
    dispose() { el.remove(); },
  };
}
