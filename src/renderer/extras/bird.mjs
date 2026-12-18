// The bird visitor, drawn: an overlay extra (see extras/index.mjs). It reads frame.bird = { x, y, pose, flip, gy, display } and draws one
// small canvas above the windows and the cats (z-index 2): the crisp 13 x 10 pixel sparrow in the Pixel look, the drawn smoother bird in
// Real photos and 3D (a flat sprite with a soft ground shadow there; no model). It never takes a click: the canvas has pointer-events none and
// nothing here is ever hit-tested (the overlay's hit test only knows cat sprites and the toy).
import { SIZE } from '../logic/settings.mjs';
import { shadowGeometry } from '../logic/shadow.mjs';
import { W, H, SMOOTH_BIRD, paintPixelBird } from '../looks/bird.mjs';
import { smoothBird } from '../looks/bird-smooth.mjs';

const MARGIN = 320;   // the overlay's own margin: a bird this far outside the display is still drawn (it flies in from outside)

export function create({ stage, setStyle }) {
  const cv = document.createElement('canvas');
  cv.className = 'bird';
  cv.style.position = 'absolute'; cv.style.left = '0'; cv.style.top = '0'; cv.style.zIndex = '2';
  cv.style.pointerEvents = 'none'; cv.style.willChange = 'transform'; cv.style.display = 'none';
  cv.setAttribute('aria-hidden', 'true');
  const shadow = document.createElement('div');
  shadow.className = 'shadow photo bird-shadow';
  shadow.style.display = 'none';
  stage.append(shadow, cv);
  const ctx2d = cv.getContext('2d');
  const geo = { w: 0, h: 0, opacity: 0, cell: 0 };
  let key = '', shadowLook = 'photo';

  const hide = () => { setStyle(cv, 'display', 'none'); setStyle(shadow, 'display', 'none'); };

  return {
    draw(frame, { origin, settings, dpr = 1 }) {
      const b = frame.bird;
      if (!b) return hide();
      const x = b.x - origin.x, y = b.y - origin.y;
      if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return hide();
      if (b.owner && (b.owner.x !== origin.x || b.owner.y !== origin.y)) return hide();   // another display's overlay draws it (near a seam both would)
      const look = settings.look, size = SIZE[settings.size] || SIZE.M;
      const crisp = look === 'pixel';
      const scale = crisp ? size.scale : size.photo * 3;
      const smooth = !crisp && SMOOTH_BIRD;
      const k = `${b.pose}|${b.flip}|${look}|${scale}|${dpr}|${smooth}`;
      if (k !== key) {
        key = k;
        if (smooth) {
          const src = smoothBird(b.pose, scale, dpr, b.flip);
          if (cv.width !== src.width || cv.height !== src.height) { cv.width = src.width; cv.height = src.height; } else ctx2d.clearRect(0, 0, cv.width, cv.height);
          ctx2d.drawImage(src, 0, 0);
          cv.style.imageRendering = 'auto';
        } else {
          const px = Math.max(1, Math.round(scale * dpr));
          cv.width = W * px; cv.height = H * px;
          paintPixelBird(ctx2d, b.pose, px, b.flip);
          cv.style.imageRendering = crisp ? 'pixelated' : 'auto';
        }
        cv.style.width = W * scale + 'px'; cv.style.height = H * scale + 'px';
        cv.style.filter = crisp || smooth ? '' : 'drop-shadow(0 2px 2px rgba(0,0,0,.28))';
      }
      const w = W * scale, h = H * scale;
      setStyle(cv, 'display', '');
      setStyle(cv, 'transform', `translate(${Math.round(x - w / 2)}px,${Math.round(y - h)}px)`);
      // The soft ground shadow (Photo and 3D; the Pixel look has none, as its sparrow is a sticker on the desktop).
      if (!crisp && settings.shadows !== false && shadowGeometry(geo, look, 'stand', b.y, b.gy, w, h)) {
        if (shadowLook !== look) { shadowLook = look; shadow.className = 'shadow bird-shadow ' + look; }
        setStyle(shadow, 'display', '');
        setStyle(shadow, 'width', geo.w + 'px'); setStyle(shadow, 'height', geo.h + 'px'); setStyle(shadow, 'opacity', String(geo.opacity));
        setStyle(shadow, 'transform', `translate(${Math.round(x - geo.w / 2)}px,${Math.round(b.gy - origin.y - geo.h / 2)}px)`);
      } else setStyle(shadow, 'display', 'none');
    },
    dispose() { cv.remove(); shadow.remove(); },
  };
}
