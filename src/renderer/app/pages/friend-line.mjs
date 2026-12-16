// Cat page: the friends line, "♥♥♥ Friends with Ciggy", only once a pair have bonded (no hearts, no line).
// mount({ app, cat, user }) -> null | { el, update(what), setCat(cat), destroy() }
import { h } from '../ui.mjs';
import { fondLine } from '../../logic/friendship.mjs';

export function mount({ app, cat } = {}) {
  if (!app || !cat) return null;
  let current = cat;
  const el = h('p', { class: 'fond-line', id: 'friend-line' });
  const refresh = () => {
    const text = fondLine(app.state.settings, app.state.cats, current);
    if (el.textContent !== text) el.textContent = text;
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
