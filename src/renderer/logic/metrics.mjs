// Sprite sizes and anchor points, shared by the looks (which draw) and the
// brain (which needs heights and anchors without a DOM).
import { SIZE, catScale } from './settings.mjs';

// Pixel look: where (in logical px of the 64x48 frame) the cat's position
// sits in each pose: feet centre, the wall contact when climbing, the scruff when held.
const PIXEL_ANCHORS = { climb: [47, 45], held: [32, 3] };
export const pixelAnchor = pose => PIXEL_ANCHORS[pose] || [32, 45];
export const PIXEL_HEIGHT = 34;   // visible cat height in logical px

// The pose names a state may show: its own list, else the sit list, else the
// first pose. A state holds a list (normalised cats) or a single name.
export function poseList(photos, state) {
  // Normalised cats hold a list of existing names: hand it back as it is (no copy on per-frame paths).
  const v = photos.states?.[state];
  if (Array.isArray(v) && v.length && v.every(n => photos.poses[n])) return v;
  const known = v => [].concat(v ?? []).filter(n => photos.poses[n]);
  const own = known(photos.states?.[state]);
  if (own.length) return own;
  const sit = known(photos.states?.sit);
  return sit.length ? sit : [Object.keys(photos.poses)[0]];
}

// The photo pose for a state: entry `pick` of its list (wrapping round).
export function resolvePose(photos, state, pick = 0) {
  const list = poseList(photos, state);
  const n = Math.trunc(pick);
  const i = Number.isFinite(n) ? ((n % list.length) + list.length) % list.length : 0;
  const name = list[i];
  return { name, ...photos.poses[name] };
}

// { height, anchorY } in DIPs for a cat in a pose, in the given look and size.
// A cat without photos is drawn from its pixel design in every look.
// `factor` is the cat's own size on top of the global one (1 when unset).
export function metrics(look, cat, pose, size, pick = 0, factor = 1) {
  const s = SIZE[size] || SIZE.M;
  if (look === 'photo' && cat?.photos) {
    const h = resolvePose(cat.photos, pose, pick).h * s.photo * factor;
    return { height: h, anchorY: pose === 'held' ? h * 0.12 : h };
  }
  const sc = catScale(size, factor);
  return { height: PIXEL_HEIGHT * sc, anchorY: pixelAnchor(pose)[1] * sc };
}

// The URL of one of a cat's pictures: `file` resolved against her folder,
// plus her revision when she has one (catstore gives each loaded cat one), so
// a picture redone under the same name is a new URL and never comes from cache.
export function photoUrl(cat, file) {
  const u = new URL(file, cat.baseUrl);
  if (cat.rev) u.searchParams.set('r', cat.rev);
  return u.href;
}

// The photo to show for a pose at time t: a still pose has one file; an
// animated pose (a walk cycle cut from a video) loops through its frames
// from the moment the state began.
export function frameFile(pose, t, since) {
  const frames = pose.frames;
  if (!frames || !frames.length) return pose.file;
  const i = Math.floor(Math.max(0, t - since) * (pose.fps || 12) + 1e-6);
  return frames[i % frames.length];
}
