// When the overlay should let clicks through to the windows underneath.
// Only the cats themselves catch the mouse. Every path back to
// click-through is covered so it can never get stuck off.

export const HOVER_TIMEOUT = 1500;
export const INITIAL = Object.freeze({ ignoring: true, dragging: false, lastHover: 0 });

const to = (state, ignoring, patch = {}) =>
  state.ignoring === ignoring
    ? { state: { ...state, ...patch } }
    : { state: { ...state, ...patch, ignoring }, set: ignoring };

export function clickThrough(state, e) {
  switch (e.type) {
    case 'hover-cat': return to(state, false, { lastHover: e.at });
    case 'hover-none': return state.dragging ? { state } : to(state, true);
    case 'drag-start': return to(state, false, { dragging: true });
    case 'drag-end': return to(state, !e.overCat, { dragging: false });
    case 'leave': return { state: { ...state, ignoring: true, dragging: false }, set: true };
    case 'tick':
      if (!state.ignoring && !state.dragging && e.at - state.lastHover >= HOVER_TIMEOUT) return to(state, true);
      return { state };
    default: return { state };
  }
}
