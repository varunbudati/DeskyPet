// The focus ring: a small ring that empties over the sleeping cats while a focus session runs. An overlay extra (see extras/index.mjs):
// it reads frame.focus = { frac, minutes, paused, rings: [{ x, y, display }] } (one ring per screen with sleepers, global x/y just above
// them) and draws the rings that fall on this overlay's screen. It never takes a click (pointer-events none; nothing here is hit-tested).
const SIZE = 26;
const MARGIN = 320;   // the overlay's own margin: a ring this far outside the display is still drawn (cats straddle the seam)

const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

// The rings (global coordinates) that are on a screen at `origin` of size w x h, ignoring anything that is not a number.
export function visibleRings(rings, origin, w, h) {
  if (!Array.isArray(rings)) return [];
  return rings.filter(g => g && Number.isFinite(g.x) && Number.isFinite(g.y)
    && g.x - origin.x > -MARGIN && g.x - origin.x < w + MARGIN && g.y - origin.y > -MARGIN && g.y - origin.y < h + MARGIN);
}

// The conic gradient of a ring with `frac` of the time left (1 = full, 0 = gone).
export const ringGradient = frac => `conic-gradient(#b9c8ff ${Math.round(clamp01(frac) * 360)}deg, #ffffff2e 0)`;

export function create({ stage, setStyle }) {
  const els = [];   // one element per ring on this screen, reused
  const el = () => {
    const d = document.createElement('div');
    d.className = 'focus-ring';
    d.setAttribute('aria-hidden', 'true');
    Object.assign(d.style, { position: 'absolute', left: '0', top: '0', width: SIZE + 'px', height: SIZE + 'px', borderRadius: '50%', pointerEvents: 'none', zIndex: '2',
      willChange: 'transform', display: 'none', filter: 'drop-shadow(0 1px 2px #0006)',
      webkitMask: 'radial-gradient(circle, transparent 8px, #000 9px)', mask: 'radial-gradient(circle, transparent 8px, #000 9px)' });
    stage.append(d);
    return d;
  };
  const hideFrom = n => { for (let i = n; i < els.length; i++) setStyle(els[i], 'display', 'none'); };

  return {
    draw(frame, { origin }) {
      const f = frame.focus;
      if (!f) return hideFrom(0);
      const here = visibleRings(f.rings, origin, innerWidth, innerHeight);
      here.forEach((g, i) => {
        const d = (els[i] ??= el());
        setStyle(d, 'display', '');
        setStyle(d, 'transform', `translate(${Math.round(g.x - origin.x - SIZE / 2)}px,${Math.round(g.y - origin.y - SIZE / 2)}px)`);
        setStyle(d, 'background', ringGradient(f.frac));
        setStyle(d, 'opacity', f.paused ? '0.4' : '0.95');
      });
      hideFrom(here.length);
    },
    dispose() { for (const d of els.splice(0)) d.remove(); },
  };
}
