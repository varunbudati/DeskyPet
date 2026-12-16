// The cat bed, drawn: an overlay extra (see extras/index.mjs). It reads frame.bed = { x, y, width, display, surface, pos, reachable, lip, preview? }
// and moves two canvases that were painted once per look and size (the whole bed behind the cats, z-index 0, and just its near rim in front of
// them, z-index 2, so a cat in the bed sits behind the lip). A bed that is not reachable (its window covered, half off the screen, the display
// blocked) is not drawn at all. The bed never takes a click: the canvases have pointer-events none and nothing here is hit-tested (the overlay's
// hit test only knows cat sprites and the toy). Nothing is written per frame while it stands still (setStyle caches).
import { SIZE } from '../logic/settings.mjs';
import { BW, BH, createBedSprite, drawBed } from '../looks/bed.mjs';

const MARGIN = 320;   // the overlay's own margin

export function create({ stage, setStyle }) {
  const sprite = createBedSprite();
  stage.append(sprite.back, sprite.front);
  let model = null, loading = false;   // looks/model.mjs, imported only once the look is 3D (it is the same module instance the overlay uses)
  let broken = -1;                     // the model generation at which the 3D bed failed to paint: pixel until it changes
  const els = [sprite.back, sprite.front];
  const hide = () => { for (const el of els) setStyle(el, 'display', 'none'); };

  function lookFor(settings) {
    if (settings.look === 'photo') return 'photo';
    if (settings.look !== '3d') return 'pixel';
    if (!model && !loading) { loading = true; import('../looks/model.mjs').then(m => { model = m; }).catch(() => { loading = false; broken = Infinity; }); }
    return model && model.ready() && model.supported() && broken !== (model.bedGeneration()) ? '3d' : 'pixel';
  }

  return {
    draw(frame, { origin, settings, dpr = 1 }) {
      const b = frame.bed;
      if (!b || !b.reachable) return hide();
      const x = b.x - origin.x, y = b.y - origin.y;
      if (!(x > -MARGIN && y > -MARGIN && x < innerWidth + MARGIN && y < innerHeight + MARGIN)) return hide();
      const sz = SIZE[settings.size] || SIZE.M;
      const look = lookFor(settings);
      if (look === '3d') {
        const gen = model.bedGeneration();
        try { drawBed(sprite, '3d', sz.scale, dpr, (canvas, s, d) => model.drawBed(canvas, s, d), gen); }
        catch { broken = gen; drawBed(sprite, 'pixel', sz.scale, dpr); }
      } else drawBed(sprite, look, sz.scale, dpr);
      const left = Math.round(x - BW * sz.scale / 2), top = Math.round(y - BH * sz.scale);
      for (const el of els) { setStyle(el, 'display', ''); setStyle(el, 'transform', `translate(${left}px, ${top}px)`); }
      setStyle(sprite.back, 'opacity', b.preview ? '0.55' : '1');
      setStyle(sprite.front, 'display', b.lip && !b.preview ? '' : 'none');
    },
    dispose() { sprite.back.remove(); sprite.front.remove(); },
  };
}
