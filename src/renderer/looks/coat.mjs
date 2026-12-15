// Coat colours for the 3D look, read from a cat's pixel design. Pure: no DOM,
// no three.js. Every colour is [r, g, b] with each channel a float 0-1 in sRGB
// (as written in the design's hex). The caller converts to linear for three.

/** @param {string} h '#rrggbb'  @returns {[number, number, number]} sRGB floats 0-1 */
export function hexToRgb(h) {
  const n = parseInt(String(h).replace('#', ''), 16) || 0;
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

const WHITE = '#f6f1e7', NEAR_WHITE = 300; // same as pixel.mjs
const rgbOrNull = (h) => (h ? hexToRgb(h) : null);

/**
 * @param {object} design a cat's `pixel` design (see logic/catdef.mjs)
 * @param {string|null} [collarOverride] hex colour; same rule as pixel.mjs styleFor:
 *   `collarOverride || design.collar`, so an empty/absent override keeps the design's collar
 *   (which may be null: no collar).
 * @returns {{key: string, pattern: string, stripes: boolean,
 *   coat: number[], stripe: number[], light: number[], patches: number[]|null,
 *   whiteChest: boolean, whiteSocks: boolean, faceLight: boolean,
 *   eyes: number[], nose: number[], earIn: number[],
 *   muzzle: number[]|null, paw: number[], bib: number[]|null, mottled: boolean, points: boolean,
 *   collar: number[]|null, tag: number[]|null, fluffy: boolean}} colours are sRGB floats 0-1
 *   Everything is the EFFECTIVE coat, mirroring pixel.mjs styleFor: white is chestSocks for tuxedo, none for
 *   tortie/pointed, else design.white; patches only for calico/tortie; muzzle is null for pointed, white for
 *   tuxedo, else light; mottled = tortie; points = pointed;
 *   stripes only when not solid; paw is the coat colour for pointed, else white with socks, else light;
 *   bib is white with a chest, else null for solid, else light.
 */
export function coatOf(design, collarOverride) {
  const d = design;
  const collarHex = collarOverride || d.collar || null;
  const p = d.pattern;
  const white = p === 'tuxedo' ? 'chestSocks' : p === 'tortie' || p === 'pointed' ? 'none' : d.white;
  const i255 = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const [wr, wg, wb] = i255(WHITE), [lr, lg, lb] = i255(d.light);
  const nearWhite = (wr - lr) ** 2 + (wg - lg) ** 2 + (wb - lb) ** 2 <= NEAR_WHITE; // integer 0-255, as pixel.mjs
  const white0 = nearWhite ? hexToRgb(d.light) : hexToRgb(WHITE);
  const chest = white === 'chest' || white === 'chestSocks', socks = white === 'socks' || white === 'chestSocks';
  const coat = {
    pattern: d.pattern,
    stripes: !!d.stripes && p !== 'solid',
    coat: hexToRgb(d.coat),
    stripe: hexToRgb(d.stripe),
    light: hexToRgb(d.light),
    patches: p === 'calico' || p === 'tortie' ? rgbOrNull(d.patches) : null,
    whiteChest: chest,
    whiteSocks: socks,
    // pixel.mjs gives every pattern a light muzzle except 'pointed', whose
    // muzzle is null (the face is the dark mask colour on a light body).
    faceLight: p !== 'pointed',
    muzzle: p === 'pointed' ? null : p === 'tuxedo' ? white0 : hexToRgb(d.light),
    mottled: p === 'tortie',
    points: p === 'pointed',
    paw: p === 'pointed' ? hexToRgb(d.coat) : socks ? white0 : hexToRgb(d.light),
    bib: chest ? white0 : p === 'solid' ? null : hexToRgb(d.light),
    eyes: hexToRgb(d.eyes),
    nose: hexToRgb(d.nose),
    earIn: hexToRgb(d.earIn),
    collar: rgbOrNull(collarHex),
    tag: collarHex ? hexToRgb(d.tag) : null,
    fluffy: d.fur === 'fluffy',
  };
  return { key: JSON.stringify(coat), ...coat };
}
