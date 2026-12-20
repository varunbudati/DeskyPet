// The shooting star, drawn: an overlay extra (see extras/index.mjs). It reads frame.star = { x, y, ang, alpha, display, owner } and moves one canvas
// (a bright head at its right end, a fading tail) with CSS only: translate and rotate to the direction of travel, opacity from `alpha`. The streak is
// painted once per look, size and pixel ratio, never per frame. Above everything (z-index 2), no click (pointer-events none, no hit hook), drawn only
// on the screen its `owner` names.
import { STAR_TAIL, STAR_H, paintPixelStar, paintSmoothStar } from '../looks/star.mjs';

const MARGIN = 320;

export function create({ stage, setStyle }) {
  const cv = document.createElement('canvas');
  cv.className = 'star';
  cv.style.position = 'absolute'; cv.style.left = '0'; cv.style.top = '0'; cv.style.zIndex = '2';
  cv.style.pointerEvents = 'none'; cv.style.willChange = 'transform, opacity'; cv.style.display = 'none';
  cv.style.transformOrigin = '100% 50%';   // the head: the streak turns about it
  cv.setAttribute('aria-hidden', 'true');
  stage.append(cv);
  const g = cv.getContext('2d');
  let key = '';
  const hide = () => setStyle(cv, 'display', 'none');

  return {
    draw(frame, { origin, settings, dpr = 1 }) {
      const s = frame.star;
      if (!s) return hide();
      const x = s.x - origin.x, y = s.y - origin.y;
      if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return hide();
      if (s.owner && (s.owner.x !== origin.x || s.owner.y !== origin.y)) return hide();
      const crisp = settings.look === 'pixel';
      const k = `${crisp}|${dpr}`;
      if (k !== key) {
        key = k;
        if (crisp) {
          const px = Math.max(1, Math.round(4 * dpr));   // 4 CSS px a square
          cv.width = Math.round(STAR_TAIL / 4) * px; cv.height = 3 * px;
          paintPixelStar(g, px);
          cv.style.imageRendering = 'pixelated';
        } else {
          cv.width = Math.round(STAR_TAIL * dpr); cv.height = Math.round(STAR_H * dpr);
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          paintSmoothStar(g, 1);
          cv.style.imageRendering = 'auto';
        }
        cv.style.width = STAR_TAIL + 'px'; cv.style.height = STAR_H + 'px';
      }
      setStyle(cv, 'display', '');
      setStyle(cv, 'opacity', s.alpha.toFixed(2));
      setStyle(cv, 'transform', `translate(${(x - STAR_TAIL).toFixed(1)}px,${(y - STAR_H / 2).toFixed(1)}px) rotate(${s.ang.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}rad)`);
    },
    dispose() { cv.remove(); },
  };
}
