// Which cats form a cuddling pair this frame: two cats side by side on the
// placed cushion, or two in cuddle with each other as partners. No DOM: the
// brain (which picks each pair's picture) and the overlays (which draw it)
// both use this, so they always agree on who is paired.
import { pairKey } from './catdef.mjs';

const inPair = (out, id, n) => {
  for (let k = 0; k < n; k++) if (out[k].a.id === id || out[k].b.id === id) return true;
  return false;
};

// Fills `out` with entries { a, b, key } (reused between calls, so nothing is
// allocated per frame) and returns how many. A cat is in at most one pair.
// `accept(a, b, key)` may refuse a pair (the overlay's own conditions).
export function findPairs(list, cushion, placing, out, accept) {
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.state !== 'cuddle' && !a.onCushion) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (b.state !== 'cuddle' && !b.onCushion) continue;
      const together = (a.onCushion && b.onCushion && cushion && !placing &&
        Math.abs(a.y - b.y) < 3 && Math.abs(a.x - b.x) < cushion.width) ||
        (a.state === 'cuddle' && b.state === 'cuddle' && a.partner === b.id && b.partner === a.id);
      if (!together || inPair(out, a.id, n) || inPair(out, b.id, n)) continue;
      const key = pairKey(a.id, b.id);
      if (accept && !accept(a, b, key)) continue;
      const e = out[n] || (out[n] = { a: null, b: null, key: '' });
      e.a = a; e.b = b; e.key = key; n++;
      break;
    }
  }
  return n;
}
