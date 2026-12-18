'use strict';
// What the overlay's pet:input messages are allowed to say, and what the
// welcome page is told about them. Pure: main.js does the I/O.

const TYPES = new Set(['pet', 'grab', 'release', 'pin', 'cancelPin']);
const num = v => (Number.isFinite(v) ? v : undefined);

function cleanPetInput(ev) {
  if (!ev || typeof ev !== 'object' || typeof ev.type !== 'string' || !TYPES.has(ev.type)) return null;
  return { type: ev.type, id: typeof ev.id === 'string' ? ev.id : undefined, x: num(ev.x), y: num(ev.y) };
}

// 'pet' needs a string id; 'drop' needs a cat that was held when the release came.
function welcomeTellFor(ev, wasHeld) {
  if (!ev) return null;
  if (ev.type === 'pet' && typeof ev.id === 'string') return 'pet';
  if (ev.type === 'release' && wasHeld) return 'drop';
  return null;
}

module.exports = { cleanPetInput, welcomeTellFor };
