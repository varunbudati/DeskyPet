// The Graphics option (pure): how smoothly falling snow and the little surprises move. Light costs the least CPU.
export const GRAPHICS = ['light', 'balanced', 'smooth'];
// Frames a second of every animation that is not the 3D cats (falling snow).
export const GRAPHICS_FPS = Object.freeze({ light: 8, balanced: 15, smooth: 24 });
// The default level. Set from tools/measure-fall.mjs --graphics, see docs. The default is Light, from the Wave 4 measurement (see docs/ARCHITECTURE.md, CPU).
export const GRAPHICS_DEFAULT = 'light';
// The rate of a moving surprise (a sleigh crossing a screen needs more pictures a second than a falling flake). No surprise
// creates a timer: the brain's tick is their frame source and the brain runs it at this rate (see brain.mjs).
export const SURPRISE_FPS = Object.freeze({ light: 15, balanced: 24, smooth: 30 });
export const surpriseFps = graphics => (GRAPHICS.includes(graphics) ? SURPRISE_FPS[graphics] : SURPRISE_FPS[GRAPHICS_DEFAULT]);
