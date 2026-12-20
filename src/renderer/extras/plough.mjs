// The snow plough, drawn: an overlay extra (see extras/index.mjs). It reads frame.plough = { x, y, dir, mini, mound, display, owner } and draws one
// small canvas that stands on the surface it drives along (y), UNDER the cats (z-index 0, above the snow layer, which is earlier in the stage), so
// a cat standing in its way is never covered by it. A small plough (along a window top) is drawn at MINI_SCALE of the size. It faces the way it drives
// (dir -1 mirrors the picture), its roof light blinks twice a second from its own x (no timer), and the picture is repainted only when something
// it shows changes (the mound grows in quarters). Like every extra it takes no click (pointer-events none, no hit hook) and is drawn only on the
// screen its `owner` names (another screen's overlay gets the same frame).
import { SIZE } from '../logic/settings.mjs';
import { MINI_SCALE } from '../logic/plough.mjs';
import { PLOUGH_W as W, PLOUGH_H as H, paintPixelPlough, paintSmoothPlough } from '../looks/plough.mjs';

const MARGIN = 320;   // px: a plough this far outside the screen is still drawn (it drives in from the edge)

export function create({ stage, setStyle }) {
  const cv = document.createElement('canvas');
  cv.className = 'plough';
  cv.style.position = 'absolute'; cv.style.left = '0'; cv.style.top = '0'; cv.style.zIndex = '0';
  cv.style.pointerEvents = 'none'; cv.style.willChange = 'transform'; cv.style.display = 'none';
  cv.setAttribute('aria-hidden', 'true');
  stage.append(cv);
  const g = cv.getContext('2d');
  let key = '', w = 0, h = 0;
  const hide = () => setStyle(cv, 'display', 'none');

  return {
    draw(frame, { origin, settings, dpr = 1 }) {
      const p = frame.plough;
      if (!p) return hide();
      const x = p.x - origin.x, y = p.y - origin.y;
      if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return hide();
      if (p.owner && (p.owner.x !== origin.x || p.owner.y !== origin.y)) return hide();   // another display's overlay draws it
      const look = settings.look, size = SIZE[settings.size] || SIZE.M, crisp = look === 'pixel';
      const scale = (crisp ? size.scale : size.photo * 3) * (p.mini ? MINI_SCALE : 1);
      const beacon = Math.floor(Math.abs(p.x) / 40) % 2 === 0, mound = Math.round((p.mound ?? 1) * 4) / 4, flip = p.dir < 0;
      const k = `${look}|${scale}|${dpr}|${flip}|${beacon}|${mound}`;
      if (k !== key) {
        key = k;
        if (crisp) {
          const px = Math.max(1, Math.round(scale * dpr));
          cv.width = W * px; cv.height = H * px;
          paintPixelPlough(g, beacon, mound, px, flip);
          w = W * px / dpr; h = H * px / dpr;
          cv.style.imageRendering = 'pixelated';
        } else {
          cv.width = Math.round(W * scale * dpr); cv.height = Math.round(H * scale * dpr);
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          paintSmoothPlough(g, beacon, mound, scale, flip);
          w = W * scale; h = H * scale;
          cv.style.imageRendering = 'auto';
        }
        cv.style.width = w + 'px'; cv.style.height = h + 'px';
      }
      setStyle(cv, 'display', '');
      setStyle(cv, 'transform', `translate(${Math.round(x - w / 2)}px,${Math.round(y - h)}px)`);
    },
    dispose() { cv.remove(); },
  };
}
