// Cat page: the friends line, "♥♥♥ Friends with Ciggy", only once a pair have bonded (no hearts, no line).
// mount({ app, cat, user }) -> null | { el, update(what), setCat(cat), destroy() }
import { h } from '../ui.mjs';
import { fondParts, fondLine } from '../../logic/friendship.mjs';

export function mount({ app, cat } = {}) {
  if (!app || !cat) return null;
  let current = cat;
  const el = h('p', { class: 'fond-line', id: 'friend-line' });
  let shown = null;   // the line as text, to rebuild nothing when it did not change
  const refresh = () => {
    const parts = fondParts(app.state.settings, app.state.cats, current), text = fondLine(app.state.settings, app.state.cats, current);
    if (text !== shown) {
      shown = text;
      // The hearts stay hidden (a screen reader would read the glyph run); the line is one image named in words, with the strength
      // ("Friends with Ciggy, 3 of 5"), so the bond is not lost to a screen reader.
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', parts.map(p => `Friends with ${p.name}, ${p.hearts.length} of 5`).join('; '));
      const nodes = [];
      parts.forEach((p, i) => nodes.push(h('span', { 'aria-hidden': 'true', text: p.hearts }), ` Friends with ${p.name}` + (i < parts.length - 1 ? '   ' : '')));
      el.replaceChildren(...nodes);
    }
    el.hidden = text === '';
  };
  refresh();
  return {
    el,
    update(what) { if (what === 'settings' || what === 'cats') refresh(); },
    setCat(c) { current = c; refresh(); },
    destroy() { el.remove(); },
  };
}
